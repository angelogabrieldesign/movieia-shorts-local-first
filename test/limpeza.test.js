'use strict';

/**
 * A limpeza proposta do episódio longo. O que se protege, regra por regra:
 *  - a pausa acima do limite sai com o respiro (metade de cada lado); abaixo do limite fica; o
 *    silêncio da ponta do take sai inteiro, menos meio respiro;
 *  - "hã"/"ahn" e o "é…" arrastado saem; o "é" verbo fica;
 *  - gaguejo: saem as repetições de antes, fica a última;
 *  - palavra cortada ("marce-", "mar marcenaria");
 *  - retake: o recomeço, a frase que ficou no meio e a frase repetida, dentro do take e de um
 *    take para o seguinte; fica a última versão;
 *  - "tipo"/"né" saem marcados, mas desligados, e só contam no tempo se ligados;
 *  - a conta não soma duas vezes o que se sobrepõe.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const limpeza = require('../src/core/limpeza');

// palavras de 0,4 s em fila, a partir de `de`; o texto vem de uma frase
function falar(frase, de = 0, passo = 0.4) {
  return frase.split(' ').map((texto, i) => ({ de: Math.round((de + i * passo) * 1000) / 1000, ate: Math.round((de + (i + 1) * passo) * 1000) / 1000, texto, certeza: 0.9 }));
}
const take = (id, palavras, silencios = [], segundos = 60) => ({ id, nome: `${id}.MP4`, segundos, palavras, silencios });
const motivos = (r) => r.cortes.map((c) => [c.motivo, c.texto]);

test('pausa: acima do limite sai deixando o respiro; abaixo fica; a ponta do take sai inteira', () => {
  const pal = [...falar('Olá galera tudo bem.', 2), ...falar('Hoje vou mostrar.', 6)];
  const sil = [{ de: 0, ate: 2 }, { de: 3.6, ate: 6 }, { de: 4.0, ate: 4.4 }, { de: 7.2, ate: 10 }];
  const r = limpeza.propor([take('a', pal, sil, 10)], { pausa: 0.6, respiro: 0.2 });
  const pausas = r.cortes.filter((c) => c.motivo === 'pausa').map((c) => [c.de, c.ate]);
  assert.deepStrictEqual(pausas, [[0, 1.9], [3.7, 5.9], [7.3, 10]], 'começo, meio (0,1 de cada lado) e fim; a de 0,4 s fica');
  const curto = limpeza.propor([take('a', pal, sil, 10)], { pausa: 3 });
  assert.strictEqual(curto.cortes.filter((c) => c.motivo === 'pausa').length, 0, 'o limite é o que a pessoa escolheu');
});

test('vícios: "hã", "ahn" e o "é…" arrastado saem; o "é" verbo fica', () => {
  const r = limpeza.propor([take('a', falar('Então hã a marcenaria ahn é... chegou. É aqui que fica.'))]);
  assert.deepStrictEqual(r.cortes.filter((c) => c.motivo === 'vicio').map((c) => c.texto), ['hã', 'ahn', 'é...']);
});

test('gaguejo: saem as repetições de antes e fica a última', () => {
  const pal = falar('eu eu eu fiz a peça');
  const r = limpeza.propor([take('a', pal)]);
  const g = r.cortes.filter((c) => c.motivo === 'gaguejo');
  assert.deepStrictEqual(g.map((c) => [c.de, c.ate]), [[0, 0.4], [0.4, 0.8]]);
  assert.strictEqual(limpeza.unir(g).length, 1, 'os dois viram um corte só');
});

test('palavra cortada: o whisper marcou ("marce-") ou é o começo da seguinte', () => {
  const r = limpeza.propor([take('a', falar('a marce- marcenaria e a mar marcenaria nova'))]);
  assert.deepStrictEqual(r.cortes.filter((c) => c.motivo === 'cortada').map((c) => c.texto.split(' ')[0]), ['marce-', 'mar']);
  const nada = limpeza.propor([take('a', falar('o ovo é a amostra com computador pro produto'))]);
  assert.strictEqual(nada.cortes.filter((c) => c.motivo === 'cortada').length, 0, 'artigo, "com computador" e "pro produto" não são palavra cortada');
});

test('retake dentro do take: o recomeço, a frase no meio e a frase repetida — fica a última', () => {
  const pal = [
    ...falar('Hoje eu vou mostrar.', 0),
    ...falar('Hoje eu vou mostrar como montar o vaso.', 2),
    ...falar('Porque é aqui onde sai a...', 6),
    ...falar('porque isso aqui saiu da marcenaria.', 9),
  ];
  const r = limpeza.propor([take('a', pal)]);
  const retakes = r.cortes.filter((c) => c.motivo === 'retake');
  assert.strictEqual(retakes.length, 2);
  assert.match(retakes[0].texto, /^“Hoje eu vou mostrar\.” → refeita/);
  assert.match(retakes[1].texto, /^“Porque é aqui onde sai a\.\.\.”/);
  assert.deepStrictEqual([retakes[0].de, retakes[0].ate], [0, 2], 'do começo da tentativa ao começo da frase seguinte');
});

test('retake entre takes: a fala errada no take 1 e gravada de novo no take 2', () => {
  const t1 = take('t1', falar('Essa marcenaria custou dois mil reais e eu'), [], 5);
  const t2 = take('t2', falar('Essa marcenaria custou dois mil reais e já se pagou.'), [], 6);
  const r = limpeza.propor([t1, t2]);
  const rt = r.cortes.filter((c) => c.motivo === 'retake');
  assert.strictEqual(rt.length, 1);
  assert.strictEqual(rt[0].take, 't1');
  assert.deepStrictEqual([rt[0].de, rt[0].ate], [0, 3.2], 'as 8 palavras da tentativa saem');
  assert.strictEqual(r.fica, 7.8, 'a conta tira a tentativa (11 s de bruto − 3,2 s)');
});

test('o que NÃO é retake: frases diferentes, e uma palavra só igual sem reticências', () => {
  const pal = [...falar('Eu comprei a marcenaria.'), ...falar('Eu gosto de tornear vasos.', 3)];
  assert.strictEqual(limpeza.propor([take('a', pal)]).cortes.filter((c) => c.motivo === 'retake').length, 0);
  assert.strictEqual(limpeza.eRetake(['Eu', 'comprei'], ['Eu', 'gosto', 'de']), false);
  assert.strictEqual(limpeza.eRetake(['Eu', 'comprei'], ['Eu', 'comprei', 'a', 'peça']), true, 'frase curta inteira recomeçada');
});

test('"tipo" e "né" saem marcados, mas desligados — e só contam no tempo se a pessoa ligar', () => {
  const pal = falar('a peça tipo ficou linda né?');
  const r = limpeza.propor([take('a', pal, [], 3)]);
  const sug = r.cortes.filter((c) => c.motivo === 'sugestao');
  assert.deepStrictEqual(sug.map((c) => [c.texto, c.ligado]), [['tipo', false], ['né?', false]]);
  assert.strictEqual(r.fica, 3, 'desligado não tira tempo');
  const ligados = limpeza.propor([take('a', pal, [], 3)], { sugestoes: true });
  assert.ok(ligados.fica < 3);
});

test('a conta: o que se sobrepõe conta uma vez, e o resumo por motivo', () => {
  const t = take('a', [], [], 10);
  const cortes = [{ take: 'a', de: 1, ate: 3, motivo: 'pausa', segundos: 2, ligado: true }, { take: 'a', de: 2, ate: 4, motivo: 'retake', segundos: 2, ligado: true }, { take: 'a', de: 6, ate: 7, motivo: 'sugestao', segundos: 1, ligado: false }];
  const c = limpeza.conta([t], cortes);
  assert.strictEqual(c.sai, 3);
  assert.strictEqual(c.fica, 7);
  assert.deepStrictEqual(c.porMotivo.pausa, { quantos: 1, segundos: 2 });
});

test('mais casos que as regras precisam pegar (e não pegar)', () => {
  // hífen do whisper numa palavra que não é o começo da seguinte
  const r = limpeza.propor([take('a', falar('a cadei- mesa ficou boa'))]);
  assert.deepStrictEqual(r.cortes.filter((c) => c.motivo === 'cortada').map((c) => c.texto.split(' ')[0]), ['cadei-']);
  // uma palavra só, seguida de frase que começa igual, não é retake ("Pronto. Pronto, agora…")
  assert.strictEqual(limpeza.eRetake(['Pronto.'], ['Pronto,', 'agora', 'vamos']), false);
  // a frase repetida com outro começo: fica a última
  assert.strictEqual(limpeza.eRetake(['Eu', 'acho', 'que', 'essa', 'peça', 'ficou', 'linda.'], ['Sinceramente', 'eu', 'acho', 'que', 'essa', 'peça', 'ficou', 'linda', 'demais.']), true);
  assert.strictEqual(limpeza.eRetake(['Eu', 'acho', 'que', 'essa', 'peça', 'ficou', 'linda.'], ['acho', 'que', 'essa', 'peça', 'ficou', 'linda.']), true, 'enxugada também é refeita');
  assert.strictEqual(limpeza.eRetake(['Eu', 'acho', 'que', 'essa', 'peça', 'ficou', 'linda.'], ['Linda.']), false, 'uma palavra em comum não é refazer');
});

test('o loop do whisper não é gaguejo: a palavra repetida 4+ vezes sai da análise; pausa longa entre iguais é frase', () => {
  // um take sem fala, que o whisper transcreve como "de de de…", uma a cada 3 s
  const loop = Array.from({ length: 8 }, (_, i) => ({ de: i * 3, ate: i * 3 + 3, texto: 'de', certeza: 0.3 }));
  const r = limpeza.propor([take('a', loop, [], 30)]);
  assert.deepStrictEqual(r.cortes.filter((c) => ['gaguejo', 'retake'].includes(c.motivo)), [], 'nenhum gaguejo nem retake inventado');
  const rapido = limpeza.propor([take('a', falar('tá tá tá tá tá tá tá tá'), [], 5)]);
  assert.strictEqual(rapido.cortes.length, 0, 'loop rápido também: nada de 7 gaguejos inventados');
  assert.strictEqual(limpeza.semAlucinacao(falar('eu eu eu fiz')).length, 4, 'três iguais ainda é gaguejo');
  assert.strictEqual(limpeza.semAlucinacao(falar('de de de de fiz')).length, 1);
  const lento = [{ de: 0, ate: 0.3, texto: 'eu', certeza: 0.9 }, { de: 2, ate: 2.3, texto: 'eu', certeza: 0.9 }, { de: 2.3, ate: 2.6, texto: 'acho', certeza: 0.9 }];
  assert.strictEqual(limpeza.propor([take('a', lento)]).cortes.filter((c) => c.motivo === 'gaguejo').length, 0, '"eu… eu acho" com 2 s entre os dois não é gaguejo');
});

test('loop de 2 a 3 palavras ("E aí E aí…") também é ruído; take sem fala fica inteiro', () => {
  const ea = Array.from({ length: 10 }, (_, i) => i % 2 ? 'aí' : 'E').join(' ');
  assert.strictEqual(limpeza.indicesDeLoop(falar(`Eu vou falar de novo. ${ea}`)).size, 10, 'as 10 do loop, e nenhuma da frase');
  assert.strictEqual(limpeza.indicesDeLoop(falar('a peça a peça ficou boa')).size, 0, 'duas vezes é gaguejo, não loop');
  // imagem de apoio com som ambiente que o whisper "ouviu" como fala
  const iphone1 = take('i1', falar('de barulho de', 1), [{ de: 2.2, ate: 9 }], 10);
  const iphone2 = take('i2', falar('de barulho de', 1), [{ de: 2.2, ate: 9 }], 10);
  const r = limpeza.propor([iphone1, iphone2]);
  assert.deepStrictEqual(r.cortes, [], 'nem pausa nem retake: o take entra inteiro');
  assert.strictEqual(r.fica, 20);
});

test('o silêncio que começa nos primeiros 0,3 s do take sai desde o zero', () => {
  const pal = falar('Olá galera tudo bem.', 3);
  const r = limpeza.propor([take('a', pal, [{ de: 0.12, ate: 3 }], 10)]);
  assert.deepStrictEqual(r.cortes.filter((c) => c.motivo === 'pausa').map((c) => c.de), [0]);
  const tarde = limpeza.propor([take('a', pal, [{ de: 0.5, ate: 3 }], 10)]);
  assert.deepStrictEqual(tarde.cortes.filter((c) => c.motivo === 'pausa').map((c) => c.de), [0.5], 'depois de 0,3 s o começo é fala (ou som) que fica');
});

test('a pausa nunca cobre fala: o silêncio do ffmpeg por cima de palavras é recortado', () => {
  // um take gravado baixo: o ffmpeg marca 0–12,8 s como silêncio, com a fala no meio
  const pal = [...falar('Muitas vezes eu falo com a marcenaria.', 0.5, 0.3), ...falar('Eu falo com a marcenaria.', 6, 0.3)];
  const sil = [{ de: 0, ate: 12.8 }];
  const s = limpeza.silenciosSemFala(sil, pal);
  assert.ok(s.every((x) => !pal.some((p) => p.de > x.de + 0.001 && p.de < x.ate - 0.001)), 'nenhum pedaço de silêncio tem começo de palavra dentro');
  const r = limpeza.propor([take('a', pal, sil, 13)]);
  const pausas = r.cortes.filter((c) => c.motivo === 'pausa');
  assert.ok(pausas.some((c) => c.de > 2.5 && c.ate < 6), 'a pausa de verdade, entre as duas frases, sai');
  assert.ok(pausas.every((c) => !pal.some((p) => p.de >= c.de && p.de < c.ate)), 'nenhuma pausa engole palavra');
});

test('a palavra que começou ANTES do silêncio não come a pausa (o fim esticado do whisper não é fala)', () => {
  const pal = [{ de: 0, ate: 2.5, texto: 'marcenaria,' }, { de: 2.5, ate: 3, texto: 'galera' }];
  assert.deepStrictEqual(limpeza.silenciosSemFala([{ de: 0.8, ate: 2.4 }], pal), [{ de: 0.8, ate: 2.4 }]);
});

test('o fim do take vira UM corte (o ruído entre dois silêncios do fim não é fala), até o fim do arquivo', () => {
  const pal = falar('Então é isso galera até a próxima.', 1);
  const r = limpeza.propor([take('a', pal, [{ de: 4.0, ate: 5.2 }, { de: 5.4, ate: 6.5 }], 8)]);
  const fim = r.cortes.filter((c) => c.motivo === 'pausa' && c.de >= 4);
  assert.deepStrictEqual(fim.map((c) => [c.de, c.ate]), [[4.1, 6.4]], 'os dois silêncios viram um corte só; o 6,5–8 (som, não silêncio) fica');
});

test('no fim do take, o trecho com som entre dois silêncios FICA (a peça mostrada em silêncio depois da fala)', () => {
  const pal = falar('Então é isso galera até a próxima.', 1);
  // fala até ~3,8 s; silêncio 4–5; 5–8 a peça em cena (som ambiente); silêncio 8–10 (fim do take)
  const r = limpeza.propor([take('a', pal, [{ de: 4, ate: 5 }, { de: 8, ate: 10 }], 10)]);
  const pausas = r.cortes.filter((c) => c.motivo === 'pausa').map((c) => [c.de, c.ate]);
  assert.deepStrictEqual(pausas, [[4.1, 4.9], [8.1, 10]], 'o 5–8 fica');
});
