'use strict';

/**
 * O guarda que impede dado de entrar no git.
 *
 * Histórico de git não se apaga: um arquivo commitado por engano continua recuperável por
 * `git reflog`. Aqui o risco é a base com o aprendizado dos Shorts, o token do Google e
 * vídeo com dado de cliente ainda sem censura.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const hook = require('../scripts/pre-commit.js');

const barra = (f) => assert.ok(hook.caminhoProibido(f), `deveria barrar: ${f}`);
const passa = (f) => assert.strictEqual(hook.caminhoProibido(f), null, `deveria passar: ${f}`);

test('barra o que é dado', () => {
  barra('dados/base.json');
  barra('backups/base-2026-10-24.json');
  barra('base.json');
  barra('google.json');
  barra('drive-canal.json');
  barra('falas/V5-take1.json');
  barra('out/sh_abc.mp4');
  barra('o banco.mp4');
  barra('take.wav');
  barra('o banco.post.json');
  barra('.env');
  barra('quadro-censura.jpg');
  barra('assets/designer/quadros/take.png');
  barra('docs/ux/prints/v5-hoje.png');
});

test('deixa passar o que é código e documentação', () => {
  passa('src/core/shorts.js');
  passa('test/shorts.test.js');
  passa('GUIA-DA-IA.md');
  passa('package.json');
  passa('assets/icone.png');
  passa('assets/designer/fundo-topografico.png');
});

test('as fixtures de teste passam — são código, não dado', () => {
  passa('test/fixtures/short.post.json');
});

test('pega dado real dentro de arquivo com nome inocente', () => {
  const { PADROES } = hook;
  const casa = (texto) => PADROES.some((p) => p.re.test(texto));

  assert.ok(casa('{"shorts": [{"id":"sh_1","titulo":"O banco"}]}'), 'uma base com Shorts');
  assert.ok(casa('{"shortsReprovados": [ { "motivo": "x" } ]}'), 'o aprendizado');
  assert.ok(casa('{"refreshToken": "1//0gAbCdEf"}'), 'um token do Google');

  assert.ok(!casa('{"shorts": []}'), 'estrutura vazia não é dado');
  assert.ok(!casa('const shorts = require("./shorts");'), 'o código que manipula Shorts não é dado');
});

test('o hook não se acusa, nem acusa os testes que simulam os padrões', () => {
  const problemas = hook.examinar(['scripts/pre-commit.js', 'test/protecao-dados.test.js']);
  assert.deepStrictEqual(problemas, [], 'quem declara os padrões não pode ser pego por eles');
});

test('o texto do agente Cortes mostra o formato da resposta e não é dado; um .json com o mesmo conteúdo é', () => {
  // o cortes.md tem `"shorts": [{` como exemplo para o modelo, e não pode ser barrado
  assert.deepStrictEqual(hook.examinar(['src/agentes/canal/cortes.md']), []);
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-hook-'));
  const antes = process.cwd();
  process.chdir(dir);
  try {
    fs.mkdirSync('src/agentes', { recursive: true });
    fs.writeFileSync('src/agentes/exportado.json', '{"shorts": [{"id":"sh_1"}]}');
    fs.writeFileSync('src/agentes/exemplo.md', '{"shorts": [{"id":"sh_1"}]}');
    assert.strictEqual(hook.examinar(['src/agentes/exportado.json']).length, 1, 'só o .md dos agentes é isento');
    assert.deepStrictEqual(hook.examinar(['src/agentes/exemplo.md']), []);
  } finally {
    process.chdir(antes);
  }
});

test('examinar aponta o arquivo E o motivo, em português', () => {
  const [p] = hook.examinar(['dados/base.json']);
  assert.strictEqual(p.arquivo, 'dados/base.json');
  assert.match(p.motivo, /dado/);
});
