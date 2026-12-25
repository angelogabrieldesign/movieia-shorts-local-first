// Faz a legenda dos vídeos: node sub.mjs [arquivos ou pastas]. Sem nada, olha public/ inteira.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { comPastaTemporaria, executar, gravarJson, transcreverWav } from "./scripts/whisper.mjs";

const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const REMOTION = path.join(RAIZ, "node_modules", "@remotion", "cli", "remotion-cli.js");
const EXTENSOES = new Set([".mp4", ".mov", ".mkv", ".webm"]);

const ehVideo = (arquivo) => EXTENSOES.has(path.extname(arquivo).toLowerCase());
const nomeCurto = (arquivo) => (arquivo.startsWith(RAIZ + path.sep) ? path.relative(RAIZ, arquivo) : arquivo);
const legendaDe = (video) => path.join(path.dirname(video), `${path.parse(video).name}.json`);

function videosEm(pedido) {
  const alvo = path.resolve(RAIZ, pedido);
  if (!fs.existsSync(alvo)) throw new Error(`não achei ${alvo}`);
  if (fs.statSync(alvo).isDirectory()) {
    return fs
      .readdirSync(alvo, { recursive: true })
      .map((nome) => path.join(alvo, nome))
      // "._nome.mov" é a sombra que o Mac deixa em HD externo, não um vídeo
      .filter((arquivo) => ehVideo(arquivo) && !path.basename(arquivo).startsWith("._") && fs.statSync(arquivo).isFile())
      .sort();
  }
  if (!ehVideo(alvo)) throw new Error(`${nomeCurto(alvo)} não é vídeo: use ${[...EXTENSOES].join(", ")}`);
  return [alvo];
}

/** O ffmpeg que vem no Remotion. Pelo execPath, para valer também dentro do Electron e no Windows. */
function ffmpeg(argumentos) {
  return new Promise((resolve, reject) => {
    const filho = spawn(process.execPath, [REMOTION, "ffmpeg", ...argumentos], { cwd: RAIZ, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let erros = "";
    filho.stderr.setEncoding("utf8").on("data", (parte) => (erros += parte));
    filho.on("error", reject);
    filho.on("close", (codigo) => (codigo === 0 ? resolve() : reject(new Error(erros.trim() || `o ffmpeg saiu com o código ${codigo}`))));
  });
}

async function extrairAudio(video, wav) {
  try {
    // o aresample preenche o começo quando o áudio entra depois da imagem; sem ele a legenda adianta
    await ffmpeg(["-y", "-loglevel", "error", "-i", video, "-map", "0:a:0", "-af", "aresample=async=1:first_pts=0", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
  } catch (e) {
    if (/matches no streams/i.test(e.message)) throw new Error("o vídeo não tem áudio");
    throw new Error(`não consegui ler o áudio: ${e.message.split("\n").at(-1)}`);
  }
}

async function legendar(video) {
  await comPastaTemporaria(async (pasta) => {
    const wav = path.join(pasta, "fala.wav");
    await extrairAudio(video, wav);
    gravarJson(legendaDe(video), await transcreverWav(wav));
  });
}

await executar(async () => {
  const pedidos = process.argv.slice(2);
  const falhas = [];
  const videos = new Set();
  for (const pedido of pedidos.length ? pedidos : ["public"]) {
    try {
      for (const video of videosEm(pedido)) videos.add(video);
    } catch (e) {
      falhas.push(e.message);
    }
  }
  for (const video of videos) {
    if (fs.existsSync(legendaDe(video))) {
      console.log(`já tem legenda: ${nomeCurto(video)}`);
      continue;
    }
    console.log(`transcrevendo: ${nomeCurto(video)}`);
    try {
      await legendar(video);
      console.log(`pronto: ${nomeCurto(legendaDe(video))}`);
    } catch (e) {
      falhas.push(`${nomeCurto(video)}: ${e.message}`);
    }
  }
  if (falhas.length) throw new Error(falhas.join("\n"));
});
