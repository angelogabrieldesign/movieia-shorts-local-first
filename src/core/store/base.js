'use strict';

/**
 * Onde os dados do app moram.
 *
 * A base é um JSON único, gravado **fora do repositório**, na pasta de aplicação do
 * sistema. Nunca dentro do projeto, nunca em pasta sincronizada: histórico de git não se
 * apaga, e um arquivo commitado por engano continua recuperável por `git reflog` mesmo
 * depois de removido.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VERSAO_BASE = 1;
// o nome da pasta de dados é o que separa a base deste app da de qualquer outro
const NOME_APP = 'movieia-local-first';

/** Diretório de dados do sistema operacional. */
function diretorioDados() {
  if (process.env.MOVIEIA_DIR_DADOS) return process.env.MOVIEIA_DIR_DADOS; // testes
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', NOME_APP);
  }
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appdata, NOME_APP);
  }
  return path.join(os.homedir(), '.local', 'share', NOME_APP);
}

function caminhoBase() {
  return path.join(diretorioDados(), 'base.json');
}

/**
 * Base vazia: quando ainda não existe arquivo.
 *
 * Só o que é do app inteiro. Cada módulo cria a sua lista sob demanda com `garantir()`, então uma
 * base gravada antes de uma funcionalidade existir continua abrindo sem migração.
 */
function baseVazia() {
  return {
    versao: VERSAO_BASE,
    atualizadoEm: null,
  };
}

function carregar() {
  const p = caminhoBase();
  if (!fs.existsSync(p)) return baseVazia();
  let bruto;
  try {
    bruto = fs.readFileSync(p, 'utf8');
  } catch (erro) {
    throw new Error(`não consegui ler a base em ${p}: ${erro.message}`);
  }
  try {
    const base = JSON.parse(bruto);
    if (typeof base !== 'object' || base === null) {
      throw new Error('o arquivo não é um objeto JSON');
    }
    return base;
  } catch (erro) {
    throw new Error(
      `base corrompida em ${p}: ${erro.message}\n` +
        `  Backups automáticos ficam em ${diretorioBackups()}. O arquivo NÃO foi alterado.`,
    );
  }
}

/** Quantas gerações anteriores da base ficam guardadas. */
const BACKUPS = 10;

/**
 * Intervalo mínimo entre backups.
 *
 * A tela salva a cada campo que perde o foco. Sem espaçamento, as gerações se consumiriam
 * em segundos, e um estrago percebido meia hora depois não teria mais de onde voltar. Dez
 * gerações a dez minutos cobrem pelo menos uma hora e meia de trabalho.
 */
const INTERVALO_BACKUP_MS = 10 * 60 * 1000;

function diretorioBackups() {
  return path.join(diretorioDados(), 'backups');
}

/**
 * Guarda a base atual antes de sobrescrevê-la.
 *
 * O que está aqui dentro não tem de onde voltar: os Shorts aprovados e reprovados, com o
 * motivo de cada um, são o aprendizado do Cortes. O vídeo se renderiza de novo; o "por que
 * reprovei", não.
 *
 * Falhar aqui nunca impede a gravação: não ter backup é ruim, não gravar é pior.
 */
function guardarBackup() {
  const atual = caminhoBase();

  try {
    const dir = diretorioBackups();
    fs.mkdirSync(dir, { recursive: true });

    const listar = () =>
      fs
        .readdirSync(dir)
        .filter((f) => f.startsWith('base-') && f.endsWith('.json'))
        .sort();

    // A poda vem ANTES do intervalo: se ela ficasse depois, um excesso herdado de uma
    // versão anterior nunca seria removido enquanto os backups estivessem espaçados.
    const podar = () => {
      const todos = listar();
      for (const f of todos.slice(0, Math.max(0, todos.length - BACKUPS))) {
        fs.rmSync(path.join(dir, f), { force: true });
      }
    };
    podar();

    const ultimo = listar().at(-1);
    if (ultimo) {
      const idade = Date.now() - fs.statSync(path.join(dir, ultimo)).mtimeMs;
      if (idade < INTERVALO_BACKUP_MS) return null;
    }

    // Só há o que guardar se já existe uma base. A poda acima roda de qualquer jeito:
    // um excesso herdado precisa sair mesmo na primeira gravação.
    if (!fs.existsSync(atual)) return null;

    const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
    const alvo = path.join(dir, `base-${carimbo}.json`);
    fs.copyFileSync(atual, alvo);
    podar();
    return alvo;
  } catch {
    return null;
  }
}

/** Os backups disponíveis, do mais recente para o mais antigo. */
function backups() {
  const dir = diretorioBackups();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('base-') && f.endsWith('.json'))
    .sort()
    .reverse()
    .map((f) => {
      const caminho = path.join(dir, f);
      const st = fs.statSync(caminho);
      return { arquivo: f, caminho, bytes: st.size, em: st.mtime.toISOString() };
    });
}

/**
 * Grava a base de forma atômica.
 *
 * Escreve num temporário e renomeia por cima. `rename` no mesmo sistema de arquivos
 * é atômico: ou o arquivo antigo está inteiro, ou o novo está inteiro, nunca metade
 * dos dois. O temporário PRECISA ficar no mesmo diretório do destino, senão o rename
 * vira cópia e perde a atomicidade.
 *
 * O `fsync` antes do rename fecha o outro buraco: sem ele, o sistema pode tornar o
 * rename durável antes dos dados, e uma queda de energia no meio deixaria um arquivo
 * de zero byte no lugar da base inteira.
 */
function salvar(base) {
  /**
   * Salvar uma base RECORTADA apagaria o que está fora do recorte, em silêncio.
   *
   * Qualquer módulo que devolva a base filtrada (só um período, por exemplo) marca `__recortada`.
   * A marca é posta por quem recorta e conferida aqui, no único ponto por onde tudo passa: não dá
   * para depender de cada chamador lembrar de usar a base crua.
   */
  if (base && base.__recortada) {
    throw new Error(
      'tentativa de gravar uma base recortada — isso apagaria o que é ' +
        'de fora do recorte. Carregue a base crua com store.carregar() antes de salvar.',
    );
  }

  const dir = diretorioDados();
  fs.mkdirSync(dir, { recursive: true });

  const destino = caminhoBase();
  const temporario = path.join(dir, `.base.${process.pid}.tmp`);

  guardarBackup();

  const carimbadaEm = base.atualizadoEm;
  const versaoAnterior = base.versao;
  base.atualizadoEm = new Date().toISOString();
  base.versao = base.versao || VERSAO_BASE;

  let fd = null;
  try {
    fd = fs.openSync(temporario, 'w');
    fs.writeFileSync(fd, JSON.stringify(base, null, 1), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(temporario, destino);
  } catch (erro) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignora */
      }
    }
    try {
      fs.rmSync(temporario, { force: true });
    } catch {
      /* ignora */
    }
    // a gravação não aconteceu: o objeto em memória não pode dizer que aconteceu
    base.atualizadoEm = carimbadaEm;
    base.versao = versaoAnterior;
    throw new Error(`falha ao gravar a base: ${erro.message}`);
  }
  for (const fn of ouvintes) {
    try {
      fn();
    } catch {
      // quem ouve não pode desfazer uma gravação que já aconteceu
    }
  }
  return destino;
}

/**
 * Avisa depois de cada gravação: quem precisa reagir a uma mudança se inscreve aqui, sem cada tela
 * ter que lembrar de chamá-lo.
 */
const ouvintes = [];
function aoSalvar(fn) {
  ouvintes.push(fn);
}

module.exports = {
  carregar,
  salvar,
  aoSalvar,
  backups,
  diretorioBackups,
  baseVazia,
  caminhoBase,
  diretorioDados,
  VERSAO_BASE,
};
