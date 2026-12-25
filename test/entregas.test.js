'use strict';

/**
 * Os números do negócio que outro app entrega, só leitura. As fixtures são inventadas. O que se
 * protege: arquivo de outro contrato não entra; sem entrega, tudo é null (o agente não inventa); a
 * busca no Drive guarda a cópia local e não apaga a de antes quando o arquivo não está lá; e nada de
 * cliente atravessa.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-entregas-'));
const entregas = require('../src/core/entregas');

const FIX = path.join(__dirname, 'fixtures', 'entregas');
const fixture = (n) => fs.readFileSync(path.join(FIX, n), 'utf8');

test('sem entrega, tudo é null — o agente trabalha sem o bloco, não inventa', () => {
  for (const f of ['fatosDoNegocio', 'youtube', 'redes', 'calendario', 'catalogo', 'boletim', 'licoes']) assert.strictEqual(entregas[f](), null, f);
});

test('arquivo de outro contrato ou versão não entra, e o de antes fica', () => {
  entregas.guardar('fatos', fixture('fatos-do-canal.json'));
  assert.throws(() => entregas.guardar('fatos', { contrato: 'outro', versao: 1 }), /não é do contrato/);
  assert.throws(() => entregas.guardar('fatos', { ...JSON.parse(fixture('fatos-do-canal.json')), versao: 2 }), /não é do contrato/);
  assert.throws(() => entregas.guardar('desempenho', fixture('fatos-do-canal.json')), /desempenho-do-canal\.json não é do contrato/, 'um no lugar do outro');
  assert.strictEqual(entregas.fatosDoNegocio().vendas.length, 1, 'a cópia boa continua');
});

test('cópia local de outra versão (de um app antigo, por exemplo) é ignorada na leitura', () => {
  fs.mkdirSync(entregas.pasta(), { recursive: true });
  fs.writeFileSync(path.join(entregas.pasta(), 'fatos-do-canal.json'), JSON.stringify({ ...JSON.parse(fixture('fatos-do-canal.json')), versao: 2 }));
  assert.strictEqual(entregas.fatosDoNegocio(), null);
  fs.writeFileSync(path.join(entregas.pasta(), 'fatos-do-canal.json'), '{ pela metade');
  assert.strictEqual(entregas.redes(), null, 'arquivo quebrado também não');
});

test('o que foi entregue chega como saiu de lá, e o nome do cliente não atravessa', () => {
  entregas.guardar('fatos', fixture('fatos-do-canal.json'));
  entregas.guardar('desempenho', fixture('desempenho-do-canal.json'));
  assert.strictEqual(entregas.youtube().canal.inscritos, 111);
  assert.ok(entregas.redes().ligadas);
  assert.ok(Array.isArray(entregas.boletim().itens));
  assert.ok(entregas.licoes().regua);
  const tudo = fs.readdirSync(entregas.pasta()).map((f) => fs.readFileSync(path.join(entregas.pasta(), f), 'utf8')).join('');
  assert.doesNotMatch(tudo, /Maria Sigilo|99999/);
});

test('buscar no Drive: lê os dois da raiz da marca; o que não está lá não apaga a cópia de antes', async () => {
  entregas.guardar('desempenho', fixture('desempenho-do-canal.json'));
  const novo = { ...JSON.parse(fixture('fatos-do-canal.json')), em: '2026-10-27T09:00' };
  const lidos = [];
  const cliente = {
    arquivosDaRaiz: async (raiz) => (raiz === 'RAIZ' ? [{ id: 'f1', name: 'fatos-do-canal.json' }, { id: 'x', name: 'outra.json' }] : []),
    ler: async (id) => { lidos.push(id); return JSON.stringify(novo); },
  };
  const r = await entregas.buscar({ canalDrive: { pastaId: 'RAIZ' } }, { cliente });
  assert.deepStrictEqual(r, { fatos: '2026-10-27T09:00', desempenho: 'não está no Drive ainda' });
  assert.deepStrictEqual(lidos, ['f1'], 'só lê o que é do contrato');
  assert.ok(entregas.boletim(), 'o desempenho de antes continua');
  await assert.rejects(entregas.buscar({}, { cliente }), /falta a pasta da marca/);
});
