'use strict';

/**
 * O Cortes dentro do estúdio. O que se protege: o agente recebe o Short, o take, a fala e o pedido com
 * o ponto ou o trecho; a mudança que ele devolve passa pelas MESMAS regras do app (aparar, editar, CTA
 * que não vende) e a recusada não deixa o Short pela metade; a conversa fica guardada no Short.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const estudio = require('../src/core/estudio');

function baseDeTeste() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'estudio-'));
  fs.mkdirSync(path.join(dir, 'public', 'takes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'public', 'takes', 'IMG_1-0-36.json'), JSON.stringify([
    { text: 'Opa', startMs: 0, endMs: 400 },
    { text: ' Lya,', startMs: 400, endMs: 900 },
    { text: ' olha.', startMs: 900, endMs: 1300 },
  ]));
  return {
    projetoRemotion: dir, canal: { shorts: { s1: { id: 's1', estado: 'pronto', formato: 'Corte', legenda: true, take: { id: 'v1', nome: 'IMG_1.MOV' }, inicio: 0, fim: 36, gancho: 'Olha a reação dela', cta: 'Tá no canal', textos: [], motion: [] } } },
    canalDrive: { indice: { itens: [{ id: 'v1', nome: 'IMG_1.MOV', segundos: 43, tipo: 'video' }] }, descricoes: { v1: { momentos: [{ de: 0, ate: 26 }, { de: 27, ate: 43, o_que: 'agradece' }] } } },
  };
}

test('o Cortes recebe o Short, o take, a fala e o pedido com o ponto', async () => {
  const b = baseDeTeste();
  let recebido = null;
  const chamar = async ({ stdin }) => {
    recebido = JSON.parse(stdin.slice(stdin.indexOf('{')));
    return { ok: true, texto: '```json\n{"resposta":"Terminei no fim do take.","mudancas":{"fim":43},"guardar_nome":null}\n```' };
  };
  const r = await estudio.conversar(b, 's1', 'termina no fim da fala', { ponto: { t: 1, x: 50, y: 40 }, bin: 'claude', chamar });
  assert.equal(recebido.pedido, 'termina no fim da fala');
  assert.deepEqual(recebido.ponto, { t: 1, x: 50, y: 40 });
  assert.equal(recebido.take.momentos.length, 2);
  assert.match(recebido.fala.map((f) => f.texto).join(' '), /Opa Lya, olha\./);
  assert.deepEqual(r.mudancas, { fim: 43 });
});

test('aplicar: a mudança passa pelas regras do app, e a conversa fica no Short', () => {
  const b = baseDeTeste();
  estudio.aplicar(b, 's1', 'termina no fim da fala', { resposta: 'Terminei no fim do take.', mudancas: { fim: 42.7, gancho: 'Olha a reação dela no final' } }, { em: 't1' });
  const sh = b.canal.shorts.s1;
  assert.equal(sh.fim, 43, 'grudou na borda do momento');
  assert.equal(sh.gancho, 'Olha a reação dela no final');
  assert.equal(sh.estado, 'aprovado', 'mudou: pede exportação');
  assert.deepEqual(sh.conversa.map((c) => c.quem), ['voce', 'cortes']);
});

test('aplicar: CTA que vende e corte impossível são recusados inteiros, com o motivo na conversa', () => {
  const b = baseDeTeste();
  estudio.aplicar(b, 's1', 'põe pra comprar', { resposta: 'Pronto.', mudancas: { cta: 'Compre no link da bio', gancho: 'Novo gancho' } });
  const sh = b.canal.shorts.s1;
  assert.equal(sh.cta, 'Tá no canal');
  assert.equal(sh.gancho, 'Olha a reação dela', 'recusada não deixa pela metade');
  assert.match(sh.conversa.at(-1).texto, /vende/);
  estudio.aplicar(b, 's1', 'encurta muito', { resposta: 'Pronto.', mudancas: { inicio: 34 } });
  assert.equal(sh.inicio, 0);
  assert.match(sh.conversa.at(-1).texto, /de 5 s a 3 min/);
});

test('aplicar: "o nome dela é Lia" vira nome conhecido para as próximas transcrições', () => {
  const b = baseDeTeste();
  estudio.aplicar(b, 's1', 'o nome dela é Lia', { resposta: 'Troquei.', mudancas: {}, guardar_nome: { errado: 'Lya', certo: 'Lia' } });
  assert.deepEqual(b.canal.legendaTrocas, { Lya: 'Lia' });
  const lg = JSON.parse(fs.readFileSync(path.join(b.projetoRemotion, 'public', 'takes', 'IMG_1-0-36.json'), 'utf8'));
  assert.equal(lg[1].text, ' Lia,', 'e já corrige a legenda deste Short');
});

test('aplicar: o aparo passou mas o letreiro não — volta tudo, inclusive o corte', () => {
  const b = baseDeTeste();
  estudio.aplicar(b, 's1', 'termina no fim e põe um letreiro', { resposta: 'Pronto.', mudancas: { fim: 43, textos: [{ de: 0, ate: 99, texto: 'longo demais' }] } });
  const sh = b.canal.shorts.s1;
  assert.equal(sh.fim, 36);
  assert.equal(sh.estado, 'pronto');
  assert.match(sh.conversa.at(-1).texto, /Não mudei nada/);
});
