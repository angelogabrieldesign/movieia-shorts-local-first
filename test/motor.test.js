'use strict';

/**
 * A instalação do motor. O que se protege: o que é da pessoa (takes, logo, sons, dependências)
 * nunca é copiado nem substituído; a pasta de outro projeto não vira motor; e o npm roda depois.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const motor = require('../src/core/motor');
const nova = () => fs.mkdtempSync(path.join(os.tmpdir(), 'motor-'));
const por = (dir, rel, texto = 'x') => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), texto); };

test('copia o código e deixa o que é da pessoa, dos dois lados', async () => {
  const de = nova();
  const para = nova();
  por(de, 'package.json', '{"name":"motor"}');
  por(de, 'src/a.tsx', 'novo');
  por(de, 'public/fontes/f.ttf');
  for (const f of ['node_modules/x/i.js', 'out/a.mp4', 'whisper.cpp/m.bin', 'public/takes/t.mp4', 'public/canal/logo.svg', 'public/sons/meu.wav', 'previa/previa.js']) por(de, f, 'NAO VAI');
  por(para, 'src/a.tsx', 'velho');
  por(para, 'public/takes/meu.mp4', 'fica');
  por(para, 'public/canal/logo.svg', 'minha logo');
  const ordem = [];
  await motor.instalar({ projetoRemotion: para }, { origem: de, instalarDeps: async (d) => ordem.push(d === para && fs.readFileSync(path.join(para, 'src/a.tsx'), 'utf8')), prepararFala: async (d) => ordem.push(d === para && 'fala') });
  assert.deepEqual(ordem, ['novo', 'fala'], 'o npm roda na pasta certa, depois da cópia');
  assert.ok(fs.existsSync(path.join(para, 'public/fontes/f.ttf')));
  assert.equal(fs.readFileSync(path.join(para, 'public/canal/logo.svg'), 'utf8'), 'minha logo');
  assert.equal(fs.readFileSync(path.join(para, 'public/takes/meu.mp4'), 'utf8'), 'fica');
  for (const f of ['node_modules', 'out', 'whisper.cpp', 'public/takes/t.mp4', 'public/sons/meu.wav', 'previa/previa.js']) assert.ok(!fs.existsSync(path.join(para, f)), f);
});

test('pasta com outro projeto dentro é recusada, e nada muda nela', async () => {
  const de = nova();
  const para = nova();
  por(de, 'package.json', '{"name":"motor"}');
  por(para, 'package.json', '{"name":"meu-site"}');
  await assert.rejects(motor.instalar({ projetoRemotion: para }, { origem: de, instalarDeps: async () => assert.fail('não devia instalar') }), /outro projeto/);
  assert.equal(fs.readFileSync(path.join(para, 'package.json'), 'utf8'), '{"name":"meu-site"}');
});

test('motor de versão antiga, em outra pasta, não passa por instalado', () => {
  const de = nova();
  const para = nova();
  por(de, 'package.json', '{"name":"motor","version":"2.0.0"}');
  por(para, 'package.json', '{"name":"motor","version":"1.0.0"}');
  assert.equal(motor.emDia(para, de), false);
  por(para, 'package.json', '{"name":"motor","version":"2.0.0"}');
  assert.equal(motor.emDia(para, de), true);
  assert.equal(motor.emDia(de, de), true);
  por(para, 'package.json', '{"name":"motor-proprio","version":"9.0.0"}');
  assert.equal(motor.emDia(para, de), true, 'o motor que a pessoa escolheu não é cobrado');
});

test('instalação que cai no meio não passa por pronta, e a segunda tentativa resolve', async () => {
  const de = nova();
  const para = nova();
  por(de, 'package.json', '{"name":"motor","version":"1.0.0"}');
  const base = { projetoRemotion: para };
  const op = { origem: de, instalarDeps: async () => {}, prepararFala: async () => { throw new Error('sem internet'); } };
  await assert.rejects(motor.instalar(base, op), /sem internet/);
  assert.equal(motor.emDia(para, de), false, 'a versão nova já foi copiada, mas falta o modelo');
  await assert.rejects(motor.instalar(base, { ...op, instalarDeps: async () => { throw new Error('npm caiu'); } }), /npm caiu/);
  assert.equal(motor.emDia(para, de), false);
  await motor.instalar(base, { ...op, prepararFala: async () => {} });
  assert.equal(motor.emDia(para, de), true);
});
