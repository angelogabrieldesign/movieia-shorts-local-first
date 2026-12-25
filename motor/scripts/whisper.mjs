// A fala vira texto aqui: instala o whisper.cpp quando falta e transcreve um wav, palavra por palavra.
import { downloadWhisperModel, installWhisperCpp, toCaptions, transcribe } from "@remotion/install-whisper-cpp";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WHISPER_LANG, WHISPER_MODEL, WHISPER_PATH, WHISPER_VERSION } from "../whisper-config.mjs";

export { WHISPER_MODEL };

const EXECUTAVEL = process.platform === "win32" ? "main.exe" : "main";
const ARQUIVO_DO_MODELO = `ggml-${WHISPER_MODEL}.bin`;
const OBRA = ".obra-";

const temporarias = new Set();
const interrupcao = new AbortController();
// falhar em limpar (o antivírus segurando a pasta) não pode derrubar um resultado pronto
const apagar = (pasta) => {
  try {
    fs.rmSync(pasta, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // sobra lixo na pasta temporária, nada mais
  }
};

// no "exit" porque ele roda também quando o pacote do whisper derruba o processo sem passar pelo finally
process.on("exit", () => {
  if (!temporarias.size) return;
  process.chdir(os.homedir()); // o Windows não apaga a pasta em que o processo está
  for (const pasta of temporarias) apagar(pasta);
});
for (const [sinal, codigo] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.once(sinal, () => {
    interrupcao.abort();
    process.exit(codigo);
  });
}

/** Empresta uma pasta temporária e a apaga no fim, dê certo ou não. */
export async function comPastaTemporaria(tarefa) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "motor-"));
  temporarias.add(pasta);
  try {
    return await tarefa(pasta);
  } finally {
    apagar(pasta);
    temporarias.delete(pasta);
  }
}

/** O pacote do whisper larga arquivos no diretório atual, com nome fixo: cada tarefa ganha o seu. */
const emDiretorioProprio = (tarefa) =>
  comPastaTemporaria(async (pasta) => {
    const antes = process.cwd();
    process.chdir(pasta);
    try {
      return await tarefa();
    } finally {
      process.chdir(antes);
    }
  });

/** Grava de uma vez: quem lê nunca encontra o arquivo pela metade. */
export function gravarJson(destino, dados) {
  const provisorio = `${destino}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(provisorio, `${JSON.stringify(dados, null, 2)}\n`);
    fs.renameSync(provisorio, destino);
  } finally {
    fs.rmSync(provisorio, { force: true });
  }
}

const estaVivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

/** Apaga as obras que ficaram de um processo que já morreu; a de outro ainda rodando fica. */
function limparObrasParadas() {
  if (!fs.existsSync(WHISPER_PATH)) return;
  for (const nome of fs.readdirSync(WHISPER_PATH)) {
    if (nome.startsWith(OBRA) && !estaVivo(parseInt(nome.slice(OBRA.length), 10))) apagar(path.join(WHISPER_PATH, nome));
  }
}

function conferirFerramentas() {
  if (process.platform === "win32") return;
  const faltam = ["git", "make"].filter((nome) => spawnSync(nome, ["--version"], { stdio: "ignore" }).status !== 0);
  if (!faltam.length) return;
  const dica = process.platform === "darwin" ? " (no Mac: xcode-select --install)" : "";
  throw new Error(`para montar o whisper.cpp falta instalar: ${faltam.join(" e ")}${dica}`);
}

async function instalarPrograma(obra) {
  conferirFerramentas();
  const novo = path.join(obra, "programa");
  await emDiretorioProprio(() => installWhisperCpp({ to: novo, version: WHISPER_VERSION, printOutput: true }));
  // O executável é o sinal de "pronto", então vai por último. Copiar por cima não toca nos modelos.
  const fora = new Set([path.join(novo, EXECUTAVEL), path.join(novo, ".git")]);
  // os atalhos relativos ficam como são: virando absolutos, apontariam para a obra, que é apagada
  fs.cpSync(novo, WHISPER_PATH, { recursive: true, verbatimSymlinks: true, filter: (origem) => !fora.has(origem) });
  fs.renameSync(path.join(novo, EXECUTAVEL), path.join(WHISPER_PATH, EXECUTAVEL));
}

/** Com o arquivo já na pasta, o pacote não baixa nada: só confere o tamanho e reclama se estiver errado. */
async function modeloInteiro(pasta) {
  if (!fs.existsSync(path.join(pasta, ARQUIVO_DO_MODELO))) return false;
  try {
    await downloadWhisperModel({ model: WHISPER_MODEL, folder: pasta, printOutput: true });
    return true;
  } catch {
    return false;
  }
}

async function baixarModelo(obra) {
  await downloadWhisperModel({ model: WHISPER_MODEL, folder: obra, printOutput: true });
  if (!(await modeloInteiro(obra))) throw new Error(`o modelo ${WHISPER_MODEL} veio incompleto: confira a internet e tente de novo`);
  fs.renameSync(path.join(obra, ARQUIVO_DO_MODELO), path.join(WHISPER_PATH, ARQUIVO_DO_MODELO));
}

/** Deixa o whisper pronto para uso. O que falta é feito numa pasta de obra e só entra no lugar inteiro. */
export async function prepararWhisper() {
  // Uma instalação interrompida pode deixar a obra mesmo se outro processo já terminou tudo.
  limparObrasParadas();
  const temPrograma = fs.existsSync(path.join(WHISPER_PATH, EXECUTAVEL));
  const temModelo = await modeloInteiro(WHISPER_PATH);
  if (temPrograma && temModelo) return;

  const obra = path.join(WHISPER_PATH, `${OBRA}${process.pid}`);
  fs.mkdirSync(obra, { recursive: true });
  try {
    if (!temPrograma) await instalarPrograma(obra);
    if (!temModelo) await baixarModelo(obra);
  } finally {
    apagar(obra);
  }
}

/**
 * Transcreve um wav de 16 kHz mono, sem traduzir. O `prompt` dá o tom ao whisper (nomes, hesitações).
 * @param {string} wav
 * @param {{ prompt?: string }} [opcoes]
 * @returns {Promise<import("@remotion/captions").Caption[]>}
 */
export async function transcreverWav(wav, { prompt } = {}) {
  // absoluto: o whisper roda de dentro da pasta dele
  const inputPath = path.resolve(wav);
  if (!fs.existsSync(inputPath)) throw new Error(`não achei o áudio ${inputPath}`);
  await prepararWhisper();
  const resultado = await emDiretorioProprio(() =>
    transcribe({
      inputPath,
      whisperPath: WHISPER_PATH,
      whisperCppVersion: WHISPER_VERSION,
      model: WHISPER_MODEL,
      language: WHISPER_LANG,
      translateToEnglish: false,
      tokenLevelTimestamps: true,
      printOutput: false,
      signal: interrupcao.signal,
      // --split-on-word vai por aqui porque a opção do pacote manda um "true" solto, que o whisper toma por arquivo
      // O -m com o nome curto vence o do pacote: no Windows, o caminho inteiro quebra se a pasta da pessoa tem acento.
      additionalArgs: ["-m", ARQUIVO_DO_MODELO, "--split-on-word", ...(prompt ? ["--prompt", prompt] : [])],
    }),
  );
  return toCaptions({ whisperCppOutput: resultado }).captions;
}

/** Tira o que o whisper põe entre colchetes ("[Música de fundo]"), mesmo espalhado por várias palavras. */
export function semAnotacoes(falas) {
  const tudo = falas.map((f) => f.text).join("");
  const trechos = [...tudo.matchAll(/\[[^[\]]{0,80}\]/g)].map((m) => [m.index, m.index + m[0].length]);
  let posicao = 0;
  return falas.flatMap((f) => {
    const inicio = posicao;
    posicao += f.text.length;
    const text = f.text.split("").filter((_, i) => !trechos.some(([de, ate]) => inicio + i >= de && inicio + i < ate)).join("");
    return text.trim() ? [{ ...f, text }] : [];
  });
}

/** Roda um comando de terminal: o erro sai numa linha só, e o código de saída conta que falhou. */
export async function executar(comando) {
  try {
    await comando();
  } catch (e) {
    console.error(`Erro: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  }
}
