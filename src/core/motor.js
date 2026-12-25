'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const store = require('./store/base');

/**
 * O motor de vídeo: o projeto Remotion que corta, legenda e desenha o Short. Vem na pasta `motor/`
 * do repositório, sem as dependências (centenas de MB), que a pessoa instala com um botão.
 *
 * Rodando do código, o motor é o próprio `motor/`. No app empacotado, a pasta do aplicativo não é
 * lugar de instalar nada: o motor é copiado para `<dados>/motor` e instalado lá.
 */

const RAIZ = path.join(__dirname, '..', '..');
const DO_APP = path.join(RAIZ, 'motor');
// só o empacotador grava o versao.json: é ele que diz se isto é o app instalado ou o código
const empacotado = () => fs.existsSync(path.join(RAIZ, 'versao.json'));
// MOVIEIA_MOTOR: quem desenvolve (e os testes) aponta outro sem mexer na base
const pastaPadrao = () => process.env.MOVIEIA_MOTOR || (empacotado() ? path.join(store.diretorioDados(), 'motor') : DO_APP);

// fica na pasta do motor enquanto a instalação não chega ao fim
const PELA_METADE = '.instalacao-incompleta';

// o que a pessoa põe ou o motor gera: nunca é copiado nem substituído
const DE_FORA = new Set([PELA_METADE, 'node_modules', 'out', 'whisper.cpp', 'public/takes', 'public/canal', 'previa/previa.js']);
const levar = (rel) => { const r = rel.split(path.sep).join('/'); return !DE_FORA.has(r) && !/^public\/sons\/.*\.wav$/i.test(r) && !/(^|\/)\.DS_Store$/.test(r); };

/** Copia o código do motor de uma pasta para outra. O que é da pessoa, no destino, fica. */
function copiar(de, para) {
  fs.cpSync(de, para, { recursive: true, filter: (origem) => { const rel = path.relative(de, origem); return !rel || levar(rel); } });
}

/** O `npm install` do motor. No Windows o npm é um .cmd, que só roda pelo shell. */
function npmInstall(dir, { tempoLimite = 25 * 60 * 1000, aoAndar = () => {} } = {}) {
  const win = process.platform === 'win32';
  const env = { ...process.env };
  // aberto pelo Finder, o app não herda o PATH do terminal: o Node fica em lugares conhecidos
  if (!win) env.PATH = ['/usr/local/bin', '/opt/homebrew/bin', path.join(os.homedir(), '.local', 'bin'), env.PATH].filter(Boolean).join(':');
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    const filho = spawn(win ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { cwd: dir, env, shell: win, windowsHide: true });
    const erros = [];
    const relogio = setTimeout(() => { filho.kill(); reject(new Error('o npm install passou de 25 minutos')); }, tempoLimite);
    filho.stdout.on('data', () => aoAndar('instalando as dependências (npm install)'));
    filho.stderr.on('data', (c) => erros.push(c));
    filho.on('error', (e) => { clearTimeout(relogio); reject(new Error(e.code === 'ENOENT' ? 'não achei o npm neste computador: instale o Node.js (nodejs.org) e tente de novo' : e.message)); });
    filho.on('close', (codigo) => { clearTimeout(relogio); codigo === 0 ? resolve(true) : reject(new Error(`o npm install falhou: ${Buffer.concat(erros).toString('utf8').trim().split('\n').slice(-3).join(' ')}`)); });
  });
}

/** O whisper e o modelo, com prazo longo: em internet lenta, 1,5 GB leva horas. */
async function baixarFala(dir) {
  const script = path.join(dir, 'scripts', 'preparar-whisper.mjs');
  try {
    await require('./shorts').rodarNode([script], { cwd: dir, tempoLimite: 6 * 60 * 60 * 1000 });
  } catch (e) {
    throw new Error(`o motor foi instalado, mas o modelo de fala não: ${e.message}. Rode a instalação de novo para continuar`);
  }
}

/** Põe o motor no lugar (se ainda não está) e instala as dependências. Devolve o estado dele. */
async function instalar(base, { instalarDeps = npmInstall, prepararFala = baixarFala, aoAndar = () => {}, origem = DO_APP } = {}) {
  const shorts = require('./shorts');
  const dir = shorts.projeto(base);
  if (path.resolve(dir) !== path.resolve(origem)) {
    if (!fs.existsSync(path.join(origem, 'package.json'))) throw new Error(`não achei o motor em ${origem}`);
    // pasta ocupada por outra coisa não vira motor por engano
    const pac = path.join(dir, 'package.json');
    if (fs.existsSync(pac) && JSON.parse(fs.readFileSync(pac, 'utf8')).name !== JSON.parse(fs.readFileSync(path.join(origem, 'package.json'), 'utf8')).name) throw new Error(`a pasta ${dir} já tem outro projeto dentro`);
  }
  // antes de mexer em qualquer coisa: se cair no meio, a tela continua oferecendo a instalação
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, PELA_METADE), '');
  if (path.resolve(dir) !== path.resolve(origem)) {
    aoAndar('copiando o motor');
    copiar(origem, dir);
  }
  aoAndar('instalando as dependências (npm install): leva alguns minutos');
  await instalarDeps(dir, { aoAndar });
  aoAndar('preparando o modelo de fala (baixa 1,5 GB): pode levar bastante tempo');
  await prepararFala(dir);
  fs.rmSync(path.join(dir, PELA_METADE), { force: true });
  return shorts.estadoProjeto(base);
}

const pacoteDe = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; } };
/**
 * O motor copiado para outra pasta é o mesmo que veio com este app? Depois de atualizar o app, o motor
 * antigo ainda está lá: sem esta conta ele passaria por instalado e quebraria no meio de uma tarefa.
 * A instalação que parou no meio também não conta como pronta.
 */
function emDia(dir, origem = DO_APP) {
  if (fs.existsSync(path.join(dir, PELA_METADE))) return false;
  if (path.resolve(dir) === path.resolve(origem)) return true;
  const daqui = pacoteDe(origem);
  const dele = pacoteDe(dir);
  return !daqui || !dele || dele.name !== daqui.name || dele.version === daqui.version;
}

module.exports = { emDia, DO_APP, pastaPadrao, empacotado, copiar, levar, npmInstall, instalar };
