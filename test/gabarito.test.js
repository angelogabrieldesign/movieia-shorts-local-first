'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const gab = require('../src/core/gabarito');

// os takes: cada palavra 0,5 s
const take = (id, texto, de = 0) => ({ id, nome: `${id}.MP4`, palavras: texto.split(' ').map((w, i) => ({ de: de + i * 0.5, ate: de + i * 0.5 + 0.4, texto: w })) });
const A = take('A', 'Opa galera hoje eu vou mostrar a cadeira de balcão que o cliente pediu');
const B = take('B', 'Opa galera hoje eu vou mostrar uma cadeira que eu quis testar');
const C = take('C', 'olha que linda essa cadeira galera isso é louco demais mesmo e agora vamos lixar ela de leve');
// a legenda do vídeo publicado: a abertura do A (com um erro da legenda: "balcao" vira "balcão." e "pediu" some),
// a reação do C cortada, só o "agora vamos lixar ela de leve"
const json3 = { events: [
  { tStartMs: 0, segs: [{ utf8: 'Opa galera hoje eu' }, { utf8: ' vou mostrar a cadeira', tOffsetMs: 2000 }] },
  { tStartMs: 4000, segs: [{ utf8: 'de balcão. que o cliente' }] },
  { tStartMs: 7000, segs: [{ utf8: 'e agora vamos lixar ela de leve' }] },
] };

test('a legenda do YouTube vira palavras com o segundo de cada uma', () => {
  const p = gab.palavrasDaLegenda(json3);
  assert.deepStrictEqual(p.slice(0, 5).map((x) => [x.t, x.w]), [[0, 'opa'], [0, 'galera'], [0, 'hoje'], [0, 'eu'], [2, 'vou']]);
  assert.strictEqual(p.find((x) => x.texto === 'balcão.').w, 'balcao', 'sem acento e sem pontuação, para casar com o take');
});

test('alinhar: acha o take e o trecho de cada parte do vídeo publicado, mesmo com a legenda errando', () => {
  const r = gab.alinhar(gab.palavrasDaLegenda(json3), [A, B, C]);
  assert.deepStrictEqual(r.segs.map((s) => [s.take, s.de, s.ate]), [['A', 0, 6.4], ['C', 5.5, 8.9]], 'a abertura é a do A (diz "a cadeira de balcão"), não a do B; e o "pediu", que foi cortado, não entra');
  assert.strictEqual(r.alinhadas, r.palavras, 'todas as palavras do vídeo publicado acharam o take');
});

test('a distância: do que deixamos, quanto a pessoa deixou; da fala que ela deixou, quanto tínhamos; e as sobras com a fala', () => {
  const g = gab.alinhar(gab.palavrasDaLegenda(json3), [A, B, C]);
  // a nossa montagem: as duas aberturas e o C inteiro
  const nossa = [{ take: 'A', de: 0, ate: 7 }, { take: 'B', de: 0, ate: 6 }, { take: 'C', de: 0, ate: 10 }];
  const d = gab.distancia(g, nossa, [A, B, C]);
  assert.strictEqual(d.cobertura, 100, 'tudo o que a pessoa deixou, nós tínhamos');
  assert.strictEqual(d.precisao, 43, 'de 23 s, a pessoa deixou 9,8 s');
  assert.deepStrictEqual(d.sobras.map((s) => [s.take, s.de, s.ate]), [['B', 0, 6], ['C', 0, 5.5], ['C', 8.9, 10], ['A', 6.4, 7]]);
  assert.match(d.sobras[1].fala, /^olha que linda essa cadeira/);
  assert.strictEqual(d.sobraSemFala, 1, 'o 1,1 s depois da última palavra do C');
});
