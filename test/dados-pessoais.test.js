'use strict';

/**
 * O guarda da versão aberta: nenhum arquivo versionado pode levar dado de uma pessoa. Os padrões
 * são de FORMA (caminho de usuário, e-mail, chave, id do Drive, telefone, CPF), para o teste não
 * virar a lista do que ele quer esconder.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const PULAR = new Set(['.git', 'node_modules', 'whisper.cpp', 'out', 'takes', 'canal-da-pessoa']);

/** Os arquivos do git; numa cópia sem git, os da pasta. */
function arquivos() {
  if (fs.existsSync(path.join(RAIZ, '.git'))) {
    return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: RAIZ, encoding: 'utf8' }).split('\0').filter((f) => f && fs.existsSync(path.join(RAIZ, f)));
  }
  const saida = [];
  const andar = (dir) => {
    for (const e of fs.readdirSync(path.join(RAIZ, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (PULAR.has(e.name)) continue;
      if (e.isDirectory()) andar(rel);
      else saida.push(rel);
    }
  };
  andar('');
  return saida;
}

const PADROES = [
  { nome: 'caminho da pasta de uma pessoa', re: /(?:\/Users\/|\/home\/|C:\\+Users\\+)(?!exemplo\b|voc[eê]\b|<)[A-Za-z0-9._-]+/g },
  { nome: 'e-mail', re: /[A-Za-z0-9._%+-]+@(?!example\.|exemplo\.|x\.)[A-Za-z0-9-]+\.(?:com|net|org|br|io|dev)\b/g },
  { nome: 'chave de API do Google', re: /AIza[A-Za-z0-9_-]{35}/g },
  { nome: 'cliente OAuth do Google', re: /\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com|GOCSPX-[A-Za-z0-9_-]{10,}/g },
  { nome: 'token', re: /\b(?:sk-[A-Za-z0-9-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|ya29\.[A-Za-z0-9_-]{20,}|1\/\/0[A-Za-z0-9_-]{30,})/g },
  { nome: 'chave privada', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { nome: 'id de arquivo do Drive', re: /(?<![A-Za-z0-9_/+=-])1(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{32}(?![A-Za-z0-9_/+=-])/g },
  { nome: 'canal do YouTube', re: /(?<![A-Za-z0-9])UC[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g },
  { nome: 'id de banco ou conta (UUID)', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi },
  { nome: 'CPF ou CNPJ', re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g },
  { nome: 'telefone', re: /\(\d{2}\) ?9?\d{4}-\d{4}\b|\+55 ?\d{2} ?9?\d{4}-?\d{4}\b/g },
  // exemplo com @ ou endereço de perfil pode ser a conta de alguém; com hífen, o Instagram não aceita
  { nome: 'perfil de rede social', re: /["'“]@(?!remotion\b)[A-Za-z0-9_.]{3,30}["'”]|instagram\.com\/(?!angelogabrieldesigner\b)[A-Za-z0-9_.]{2,30}(?![A-Za-z0-9_.-])/g },
];

// os do npm têm e-mail de mantenedor e hash; binário não se lê como texto
const TEXTO = /\.(?:js|mjs|cjs|ts|tsx|json|jsonc|md|html|css|svg|txt|yml|yaml|sql)$|^(?:LICENSE|\.gitignore)$/;
const FORA = /(?:^|\/)package-lock\.json$|(?:^|\/)OFL\.txt$/;

function achar(texto) {
  return PADROES.flatMap((p) => (texto.match(p.re) || []).map((v) => ({ nome: p.nome, valor: v })));
}

test('nenhum arquivo versionado leva dado de uma pessoa', () => {
  const lista = arquivos();
  assert.ok(lista.length > 80, `só ${lista.length} arquivos: a varredura não está vendo o repositório`);
  const achados = lista
    .filter((f) => TEXTO.test(f) && !FORA.test(f) && f !== 'test/dados-pessoais.test.js')
    .flatMap((f) => achar(fs.readFileSync(path.join(RAIZ, f), 'utf8')).map((a) => `${f}: ${a.nome} (${a.valor.slice(0, 6)}…)`));
  assert.deepStrictEqual(achados, []);
});

test('os padrões pegam o que precisam pegar', () => {
  const iscas = [
    '/Users/' + 'fulana/Projetos', 'C:\\Users\\' + 'fulana', 'fulana' + '@gmail.com', 'AIza' + 'a'.repeat(35),
    '123456789012-' + 'abcdefghij0123456789abcd' + '.apps.googleusercontent.com', 'ghp_' + 'a1'.repeat(18),
    '1' + 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY', 'UC' + 'aB3dE5fG7hJ9kL1mN3pQ5r',
    '23ce6959-dea1-47ec-8f71-' + 'f52539d5c7f0', '111.222.333-' + '44', '(11) 9' + '1234-5678', "'@" + "fulana'", 'instagram.com/' + 'fulana',
  ];
  for (const i of iscas) assert.ok(achar(i).length, `passou: ${i}`);
  for (const bom of ['/Users/exemplo/x', 'nome@example.com', 'instagram.com/nome-do-canal', 'AIza…', "'AIza'", 'ID_DE_EXEMPLO_0000000000000000001']) assert.deepStrictEqual(achar(bom), [], bom);
});

test('só vai no repositório a mídia do próprio app', () => {
  const midia = arquivos().filter((f) => /\.(?:mp4|mov|webm|m4v|wav|mp3|m4a|aac|jpg|jpeg|heic|png|webp|pdf|stl|3mf|ttf|otf|woff2?)$/i.test(f));
  const pode = /^(?:assets\/icone\.png|assets\/designer\/[\w-]+\.png|test\/fixtures\/mp4\/[\w-]+\.(?:mp4|aac)|src\/ui\/render\/fontes\/(?:figtree-[46]00|unbounded-var)\.woff2|motor\/public\/fontes\/Montserrat-\d00\.ttf)$/;
  assert.deepStrictEqual(midia.filter((f) => !pode.test(f)), []);
});

/** O xmlns do SVG tem cara de endereço, mas é só o nome do formato: ninguém o visita. */
const semNamespace = (t) => t.replace(/xmlns=\\?"http:\/\/www\.w3\.org\/2000\/svg\\?"/g, '');

test('o app não fala com servidor de ninguém: só Google e YouTube', () => {
  const dir = path.join(RAIZ, 'src');
  const hosts = new Set();
  const andar = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) andar(f);
      else if (/\.(?:js|mjs|html)$/.test(e.name)) for (const m of semNamespace(fs.readFileSync(f, 'utf8')).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.add(m[1].toLowerCase());
    }
  };
  andar(dir);
  assert.match(semNamespace('<svg xmlns="http://www.w3.org/2000/svg"><use href="http://www.w3.org/x"/>'), /w3\.org\/x/, 'só o namespace é perdoado, não o endereço');
  const pode = /^(?:127\.0\.0\.1|localhost|youtu\.be|(?:[\w-]+\.)*(?:googleapis|google|youtube|ytimg)\.com)$/;
  assert.deepStrictEqual([...hosts].filter((h) => !pode.test(h)), []);
});

test('o .gitignore barra tudo que o app gera e o que a pessoa põe', { skip: fs.existsSync(path.join(RAIZ, '.git')) ? false : 'esta pasta não é um repositório git' }, () => {
  const ignorado = (f) => { try { execFileSync('git', ['check-ignore', '-q', '--no-index', f], { cwd: RAIZ, stdio: 'ignore' }); return true; } catch { return false; } };
  const gerados = ['base.json', 'base-2026.json', 'base.json.tmp', 'google.json', 'backups/b.json', 'canal/biblia.md', 'falas/t.json', 'falas/t.palavras.json', 'falas/t.aac', 'entregas/fatos-do-canal.json', 'radar-thumbs/a.jpg', 'V3/brutos/take.mov', 'V3/V3 — textos.srt', 'V3/V3.edl', 'V3/V3.xml', 'V3-p1-teleprompter.html', 'Nome.post.json', 'parte.parcial.mp4', 'motor/out/sh.mp4', 'motor/public/takes/a.mp4', 'motor/public/takes/a.json', 'motor/public/canal/logo.svg', 'motor/public/sons/a.wav', 'motor/whisper.cpp/m.bin', 'motor/previa/previa.js', 'motor/node_modules/x', 'node_modules'];
  assert.deepStrictEqual(gerados.filter((f) => !ignorado(f)), []);
  assert.deepStrictEqual(arquivos().filter((f) => !f.startsWith('test/fixtures/') && ignorado(f)), [], 'e nada do próprio app é barrado');
});
