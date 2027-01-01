'use strict';

/**
 * O perfil do canal: o que muda de uma pessoa para outra. O que se protege: campo inválido não
 * entra; os textos da pessoa vencem os modelos e nunca são sobrescritos; os agentes recebem o
 * perfil, não os marcadores; e o motor só recebe logo e som que existem.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-perfil-'));
const store = require('../src/core/store/base');
const perfil = require('../src/core/perfil');
const claude = require('../src/core/claude');

test('definir: confere e normaliza; o que está errado não entra e o resto fica como estava', () => {
  const b = {};
  perfil.definir(b, { canal: ' Oficina ', hashtags: 'marcenaria, #madeira', hashtagSerie: 'oficina', termos: 'a\nb', cor: '#AABBCC' });
  assert.deepEqual([b.perfil.canal, b.perfil.hashtags, b.perfil.hashtagSerie, b.perfil.termos, b.perfil.cor], ['Oficina', ['#marcenaria', '#madeira'], '#oficina', ['a', 'b'], '#aabbcc']);
  const antes = JSON.stringify(b);
  for (const ruim of [{ cor: 'azul' }, { hashtags: 'com espaço' }, { logo: '../segredo.png' }, { logo: 'x.exe' }, { inventado: 1 }, { nichos: 'x' }, { nichos: [{ nome: 'sem busca' }] }]) assert.throws(() => perfil.definir(b, ruim), undefined, JSON.stringify(ruim));
  assert.equal(JSON.stringify(b), antes);
  assert.equal(perfil.preenchido(b), false);
  perfil.definir(b, { criador: 'Lia', assunto: 'marcenaria' });
  assert.equal(perfil.preenchido(b), true);
});

test('nichos com o mesmo nome ganham ids diferentes', () => {
  const b = {};
  perfil.definir(b, { nichos: [{ nome: 'Móveis', buscas: 'x' }, { nome: 'Moveis', buscas: 'y', fora: 'z' }] });
  assert.deepEqual(b.perfil.nichos.map((n) => n.id), ['moveis', 'moveis-2']);
});

test('os agentes recebem o perfil: nenhum marcador sobra, com o perfil cheio ou vazio', () => {
  const pasta = perfil.PASTA_DOS_AGENTES;
  const todos = fs.readdirSync(pasta).filter((f) => !perfil.TEXTOS.includes(f));
  assert.ok(todos.length >= 20);
  for (const p of [{}, { canal: 'Canal de Exemplo', criador: 'Lia', assunto: 'marcenaria', arroba: 'nome do canal', site: 'seucanal.example', hashtagSerie: '#SerieDeExemplo' }]) {
    store.salvar({ ...store.carregar(), perfil: p });
    for (const f of todos) {
      const a = claude.lerAgente(path.join(pasta, f));
      assert.doesNotMatch(a.corpo, /\{\{\w+\}\}/, f);
    }
  }
  assert.match(claude.lerAgente(path.join(pasta, 'cortes.md')).corpo, /Canal de Exemplo/);
});

test('os textos do canal: valem os da pessoa, e criar de novo nunca passa por cima', () => {
  assert.ok(perfil.texto('biblia.md').length > 50, 'sem texto próprio, o modelo');
  assert.deepEqual(perfil.criarTextos().map((t) => t.criado), [true, true, true]);
  fs.writeFileSync(perfil.arquivoDoTexto('biblia.md'), 'A história de {{criador}}');
  assert.equal(perfil.texto('biblia.md'), 'A história de Lia');
  assert.deepEqual(perfil.criarTextos().map((t) => t.criado), [false, false, false]);
  assert.equal(perfil.texto('biblia.md'), 'A história de Lia');
});

test('marca: logo só se o arquivo existe; sons, os que estão na pasta', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motor-'));
  const b = { perfil: { canal: 'Oficina', logo: 'logo.svg' } };
  assert.deepEqual([perfil.marca(b, dir).marca.logo, perfil.marca(b, dir).sons], ['', []]);
  fs.mkdirSync(path.join(dir, 'public', 'canal'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'public', 'sons'));
  fs.writeFileSync(path.join(dir, 'public', 'canal', 'logo.svg'), '<svg/>');
  fs.writeFileSync(path.join(dir, 'public', 'sons', 'whoosh.wav'), '');
  fs.writeFileSync(path.join(dir, 'public', 'sons', 'LEIA-ME.md'), '');
  assert.deepEqual([perfil.marca(b, dir).marca.logo, perfil.marca(b, dir).sons], ['canal/logo.svg', ['whoosh']]);
});
