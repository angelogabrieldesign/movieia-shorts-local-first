'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * O ffmpeg COMPLETO, para exportar o pré-pronto em 2K–4K. O que vem com o Remotion é uma versão
 * enxuta: corta e emenda, mas não tem borda (pad), sobreposição (overlay), borrão (boxblur) nem
 * quadros por segundo (fps). Sem eles não sai a censura nem o vertical numa sequência deitada.
 *
 * Onde procurar, nesta ordem: MOVIEIA_FFMPEG (quem desenvolve aponta um), a pasta de ferramentas do
 * app, e os lugares de sempre de quem instalou à mão: Homebrew no Mac, winget ou C:\ffmpeg no PC.
 * Um ffmpeg só serve se tiver os filtros que a exportação usa; senão, conta como "não achei".
 */

const FILTROS = ['pad', 'overlay', 'boxblur', 'fps', 'scale'];

function candidatos({ env = process.env, plataforma = process.platform, diretorioDados = null } = {}) {
  const exe = plataforma === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const lista = [];
  if (env.MOVIEIA_FFMPEG) lista.push(env.MOVIEIA_FFMPEG);
  if (diretorioDados) lista.push(path.join(diretorioDados, 'ferramentas', exe));
  if (plataforma === 'darwin') lista.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg');
  else if (plataforma === 'win32') {
    if (env.LOCALAPPDATA) lista.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exe));
    lista.push('C:\\ffmpeg\\bin\\ffmpeg.exe', path.join(env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin', exe));
  } else lista.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg');
  for (const p of String(env.PATH || '').split(path.delimiter).filter(Boolean)) lista.push(path.join(p, exe));
  return [...new Set(lista)];
}

/** Os filtros que faltam num ffmpeg (pela lista de `-filters`). */
function filtrosQueFaltam(saidaDeFiltros) {
  const tem = new Set(String(saidaDeFiltros).split('\n').map((l) => l.trim().split(/\s+/)[1]).filter(Boolean));
  return FILTROS.filter((f) => !tem.has(f));
}

/**
 * O primeiro ffmpeg completo que existir. `perguntar(bin)` devolve a saída de `bin -filters`
 * (troca nos testes). Guarda o achado na memória: a busca roda uma vez por sessão.
 */
let achado;
function acharFfmpeg({ perguntar = perguntarFiltros, existe = fs.existsSync, sempre = false, ...onde } = {}) {
  if (achado !== undefined && !sempre) return achado;
  achado = null;
  for (const bin of candidatos(onde)) {
    if (!existe(bin)) continue;
    try {
      if (!filtrosQueFaltam(perguntar(bin)).length) { achado = bin; break; }
    } catch { /* não roda: o próximo */ }
  }
  return achado;
}

function perguntarFiltros(bin) {
  return require('node:child_process').execFileSync(bin, ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 });
}

const COMO_INSTALAR = {
  darwin: 'instale com o Homebrew (brew install ffmpeg)',
  win32: 'instale pelo terminal do Windows (winget install ffmpeg) e abra o MovieIA de novo',
};
const comoInstalar = (plataforma = process.platform) => COMO_INSTALAR[plataforma] || 'instale o ffmpeg';

/** Roda o ffmpeg num processo à parte (a tela não trava), com prazo, e devolve a saída de erro. */
function rodar(bin, args, { tempoLimite = 6 * 60 * 60 * 1000 } = {}) {
  const { spawn } = require('node:child_process');
  return new Promise((resolve, reject) => {
    const filho = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    const erros = [];
    const relogio = setTimeout(() => filho.kill('SIGKILL'), tempoLimite);
    filho.stderr.on('data', (c) => { erros.push(c); if (erros.length > 400) erros.shift(); });
    filho.on('error', (e) => { clearTimeout(relogio); reject(new Error(`o ffmpeg não abriu: ${e.message}`)); });
    filho.on('exit', (codigo) => {
      clearTimeout(relogio);
      const txt = Buffer.concat(erros).toString('utf8');
      if (codigo === 0) resolve(txt);
      else reject(new Error(`o ffmpeg falhou: ${txt.trim().split('\n').slice(-2).join(' ')}`));
    });
  });
}

module.exports = { FILTROS, candidatos, filtrosQueFaltam, acharFfmpeg, comoInstalar, rodar };
