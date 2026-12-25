'use strict';

/**
 * A base. O que se protege: gravar nunca deixa meio arquivo, os backups ficam espaçados (a tela salva a
 * cada campo que perde o foco), uma base corrompida não é sobrescrita, e uma base recortada não apaga
 * o que ficou fora do recorte.
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const store = require('../src/core/store/base');

beforeEach(() => {
  process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-store-'));
});

test('sem arquivo, abre a base vazia; gravada, volta igual e sem temporário sobrando', () => {
  assert.deepStrictEqual(store.carregar(), store.baseVazia());
  store.salvar({ ...store.baseVazia(), shorts: [{ id: 'sh_1' }] });
  assert.deepStrictEqual(store.carregar().shorts, [{ id: 'sh_1' }]);
  assert.ok(store.carregar().atualizadoEm);
  assert.deepStrictEqual(fs.readdirSync(store.diretorioDados()).filter((f) => f.endsWith('.tmp')), []);
});

test('backups espaçados: duas gravações seguidas guardam uma geração só', () => {
  store.salvar(store.baseVazia());
  store.salvar({ ...store.baseVazia(), a: 1 }); // primeiro backup: a base de antes
  store.salvar({ ...store.baseVazia(), a: 2 }); // menos de 10 min depois: não guarda
  assert.strictEqual(store.backups().length, 1);
});

test('no máximo 10 gerações: o excesso herdado é podado', () => {
  const dir = store.diretorioBackups();
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 14; i++) {
    const f = path.join(dir, `base-2026-10-${String(i + 1).padStart(2, '0')}.json`);
    fs.writeFileSync(f, '{}');
    const velho = new Date(Date.now() - 3600e3);
    fs.utimesSync(f, velho, velho);
  }
  store.salvar(store.baseVazia());
  assert.strictEqual(store.backups().length, 10);
});

test('base corrompida: erro claro, e o arquivo não é tocado', () => {
  fs.mkdirSync(store.diretorioDados(), { recursive: true });
  fs.writeFileSync(store.caminhoBase(), '{ metade');
  assert.throws(() => store.carregar(), /base corrompida.*NÃO foi alterado/s);
  assert.strictEqual(fs.readFileSync(store.caminhoBase(), 'utf8'), '{ metade');
});

test('base recortada não grava', () => {
  assert.throws(() => store.salvar({ ...store.baseVazia(), __recortada: true }), /recortada/);
  assert.ok(!fs.existsSync(store.caminhoBase()));
});

test('quem ouve é avisado depois de gravar (é por aqui que a sincronia sabe)', () => {
  let ouviu = 0;
  store.aoSalvar(() => ouviu++);
  store.salvar(store.baseVazia());
  assert.strictEqual(ouviu, 1);
});
