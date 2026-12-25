'use strict';

/**
 * O motor do claude. O que se protege: o texto do agente vai por ARQUIVO (o Windows corta a linha de
 * comando em ~32 mil caracteres, e o agente com a bíblia pode passar de 27 mil) e o arquivo some no
 * fim; o claude do npm no Windows (cli.js ao lado do claude.cmd) é achado e rodado pelo Node do app.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const claude = require('../src/core/claude');

test('o texto do agente vai por arquivo, chega inteiro, e o arquivo some depois', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-'));
  const falso = path.join(dir, 'cli.js');
  // o "claude": confere o que recebeu e devolve no formato do --output-format json
  fs.writeFileSync(falso, `const a = process.argv.slice(2); const i = a.indexOf('--system-prompt-file');
    const fs = require('fs'); const arq = a[i + 1];
    process.stdout.write(JSON.stringify({ result: JSON.stringify({ temArquivo: i >= 0, semTextoNoArg: !a.includes('--system-prompt'), tamanho: fs.readFileSync(arq, 'utf8').length, arq }) }));`);
  const grande = 'x'.repeat(40000);
  const r = await claude.chamarClaude({ bin: falso, args: claude.argumentos({ modelo: 'opus', corpo: grande }), stdin: 'oi' });
  assert.equal(r.ok, true, r.motivo);
  const j = JSON.parse(r.texto);
  assert.deepEqual([j.temArquivo, j.semTextoNoArg, j.tamanho], [true, true, 40000]);
  assert.ok(!fs.existsSync(j.arq), 'o arquivo do texto do agente é apagado');
});

test('Windows: acha o claude do npm (cli.js) pelo APPDATA e pelo PATH', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'win-'));
  const npm = path.join(raiz, 'AppData', 'Roaming', 'npm');
  const cli = path.join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(cli, '');
  assert.equal(claude.acharClaude({ env: { APPDATA: path.join(raiz, 'AppData', 'Roaming') }, home: path.join(raiz, 'casa'), plataforma: 'win32' }), cli);
  assert.equal(claude.acharClaude({ env: { PATH: npm }, home: path.join(raiz, 'casa'), plataforma: 'win32' }), cli);
  assert.equal(claude.acharClaude({ env: {}, home: path.join(raiz, 'casa'), plataforma: 'win32' }), null);
});

// ── a resposta em fluxo: mostrar o Diretor escrevendo ──

test('campo parcial: lê a "resposta" de um JSON ainda pela metade, com escapes', () => {
  const c = claude.campoParcial;
  assert.equal(c('```json\n{ "pesquisar": [], "resposta": "Posta o chave', 'resposta'), 'Posta o chave');
  assert.equal(c('{"resposta":"linha 1\\nlinha 2 \\"aspas\\" fim","acoes":[]}', 'resposta'), 'linha 1\nlinha 2 "aspas" fim');
  assert.equal(c('{"resposta":"cortou na barra\\', 'resposta'), 'cortou na barra', 'escape incompleto espera o resto');
  assert.equal(c('{"resposta":"emoji \\u00e7 ok \\u00e', 'resposta'), 'emoji ç ok ');
  assert.equal(c('{"pesquisar":[{"tipo":"x"}]', 'resposta'), '', 'o campo ainda não chegou');
});

test('fluxo: junta os pedaços mesmo cortados no meio da linha, e acha o resultado final', () => {
  const vistos = [];
  const ler = claude.leitorDeFluxo((t) => vistos.push(t));
  const ev = (text) => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
  const tudo = `${ev('{"resposta":"Oi')}\n${ev(', Márcia')}\n${JSON.stringify({ type: 'assistant', message: {} })}\n${ev('"}')}\n`;
  // corta no meio da 2ª linha: a 1ª já vale, a 2ª espera o resto chegar
  const corte = tudo.indexOf('\n') + 25;
  ler(tudo.slice(0, 40)); ler(tudo.slice(40, corte)); ler(tudo.slice(corte));
  assert.equal(vistos[0], '{"resposta":"Oi');
  assert.deepEqual(vistos.at(-1), '{"resposta":"Oi, Márcia"}');
  assert.ok(vistos.length >= 2);
  const fim = JSON.stringify({ type: 'result', is_error: false, result: 'FINAL' });
  assert.deepEqual(claude.resultadoDoFluxo({ ok: true, texto: `${tudo}${fim}\n` }), { ok: true, texto: 'FINAL' });
  assert.match(claude.resultadoDoFluxo({ ok: true, texto: tudo }).motivo, /sem entregar/);
  assert.match(claude.resultadoDoFluxo({ ok: true, texto: JSON.stringify({ type: 'result', is_error: true, result: 'limite' }) }).motivo, /erro: limite/);
  assert.deepEqual(claude.resultadoDoFluxo({ ok: false, motivo: 'x' }), { ok: false, motivo: 'x' });
  const a = claude.emFluxo(['-p', '--output-format', 'json', '--safe-mode']);
  assert.deepEqual(a, ['-p', '--safe-mode', '--output-format', 'stream-json', '--verbose', '--include-partial-messages']);
});
