'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');

/** O que é o app. Tudo o mais é ferramenta de quem desenvolve. */
const LEVAR = ['src', 'assets', 'package.json', 'LICENSE', 'LICENCAS-DE-TERCEIROS.md'];

/** Data, hora e o commit: `20260314-1530-abc1234`. */
function carimbo(agora = new Date()) {
  let git = '';
  try {
    git = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // cópia solta, sem git: fica só com data e hora
  }
  const n = (v) => String(v).padStart(2, '0');
  const dia = `${agora.getFullYear()}${n(agora.getMonth() + 1)}${n(agora.getDate())}`;
  return { versao: [dia, `${n(agora.getHours())}${n(agora.getMinutes())}`, git].filter(Boolean).join('-'), em: agora.toISOString() };
}

/** Prepara a pasta `app` do pacote: o package.json enxuto, o motor sem dependências e a versão. */
function montarApp(destinoApp, copiar) {
  fs.mkdirSync(destinoApp, { recursive: true });
  for (const item of LEVAR) {
    const de = path.join(RAIZ, item);
    if (fs.existsSync(de)) copiar(de, path.join(destinoApp, item));
  }
  require(path.join(RAIZ, 'src', 'core', 'motor')).copiar(path.join(RAIZ, 'motor'), path.join(destinoApp, 'motor'));
  const arq = path.join(destinoApp, 'package.json');
  const dentro = JSON.parse(fs.readFileSync(arq, 'utf8'));
  delete dentro.devDependencies;
  delete dentro.scripts;
  fs.writeFileSync(arq, `${JSON.stringify(dentro, null, 2)}\n`);
  const marca = carimbo();
  fs.writeFileSync(path.join(destinoApp, 'versao.json'), `${JSON.stringify(marca)}\n`);
  return marca;
}

module.exports = { RAIZ, LEVAR, carimbo, montarApp };
