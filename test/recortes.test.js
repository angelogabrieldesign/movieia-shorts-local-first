'use strict';

/**
 * As fronteiras do app com o que vem de fora:
 *
 *  - o projeto Remotion por configuração (`projetoRemotion`), com o motor do app como padrão;
 *  - o `canal`: a Equipe de produção, com vendas, redes, calendário e métrica chegando por arquivo, e
 *    nada disso quando o arquivo não existe.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');

const shorts = require('../src/core/shorts');
const canal = require('../src/core/canal');

test('o motor: a configuração vence; senão, o de MOVIEIA_MOTOR ou o que vem com o app', () => {
  assert.strictEqual(shorts.projeto({}), process.env.MOVIEIA_MOTOR);
  const antes = process.env.MOVIEIA_MOTOR;
  delete process.env.MOVIEIA_MOTOR;
  assert.strictEqual(shorts.projeto({}), path.join(__dirname, '..', 'motor'));
  process.env.MOVIEIA_MOTOR = antes;
  const b = {};
  const alvo = path.resolve(os.tmpdir(), 'outro-motor');
  shorts.definirProjeto(b, alvo);
  assert.strictEqual(shorts.projeto(b), alvo);
  assert.throws(() => shorts.definirProjeto(b, 'relativo/pasta'), /caminho completo/);
});

test('canal: a Equipe de produção roda aqui; comunidade e Redator não existem', async () => {
  assert.deepStrictEqual(canal.AGENTES, ['leitura', 'pauta', 'roteiro', 'titulos', 'busca', 'cortes']);
  for (const nome of ['comunidade', 'redator']) {
    await assert.rejects(canal.rodar({}, nome, { bin: '/falso', chamar: async () => ({ ok: true, texto: '{}' }) }), new RegExp(`"${nome}" não existe aqui`));
    assert.strictEqual(canal.VALIDAR[nome], undefined);
  }
  assert.throws(() => canal.guardar({}, { nome: 'comunidade', json: {} }), /não sei guardar/);
});

test('canal: sem a entrega, os fatos são só o material; com ela, vêm as vendas', () => {
  const fs = require('node:fs');
  const entregas = require('../src/core/entregas');
  process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-recortes-'));
  const sem = canal.fatos({ canalDrive: { indice: { itens: [] } } }, { hoje: '2026-10-24' });
  assert.deepStrictEqual(Object.keys(sem).sort(), ['hoje', 'material']);
  const e = canal.entradaBase({}, { hoje: '2026-10-24' });
  assert.deepStrictEqual([e.redes, e.calendario, e.desempenho], [null, null, null]);
  assert.doesNotMatch(canal.montarPrompt('cortes', { ...e, catalogo: [] }), /calendário de posts|métrica dos reels|As redes do canal/);

  const FIX = path.join(__dirname, 'fixtures', 'entregas');
  entregas.guardar('fatos', fs.readFileSync(path.join(FIX, 'fatos-do-canal.json'), 'utf8'));
  entregas.guardar('desempenho', fs.readFileSync(path.join(FIX, 'desempenho-do-canal.json'), 'utf8'));
  const com = canal.fatos({}, { hoje: '2026-10-24' });
  assert.strictEqual(com.vendas.length, 1);
  assert.strictEqual(com.hoje, '2026-10-24', 'o hoje é o daqui, não o da entrega');
  const e2 = canal.entradaBase({}, { hoje: '2026-10-24' });
  assert.match(canal.montarPrompt('cortes', { ...e2, catalogo: [] }), /As redes do canal[\s\S]*métrica dos reels/);
});
