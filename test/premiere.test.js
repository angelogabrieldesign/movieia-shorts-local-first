'use strict';

/**
 * A saída para o Premiere. O que se protege:
 *  - o que FICA de cada take é o take menos os cortes ligados (o desligado fica);
 *  - 59,94/29,97 são NTSC (timebase 60/30 + ntsc TRUE), 60/30 não;
 *  - o XML: um clipe de vídeo e um de áudio por pedaço, ligados; o arquivo descrito uma vez e
 *    reaproveitado; in/out nos quadros DO ARQUIVO, start/end nos da sequência, colados um no outro;
 *    o caminho é o da pasta dos brutos, com espaço codificado; a sequência tem o tamanho e os
 *    quadros mais comuns (pesados pela duração);
 *  - a EDL: um evento por pedaço, timecode certo e o nome do arquivo no comentário;
 *  - a exportação só sai da edição aprovada.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const premiere = require('../src/core/premiere');

const edicao = {
  takes: [{ id: 'a', nome: 'DJI_0001.MP4', segundos: 10 }, { id: 'b', nome: 'IMG 1234.MOV', segundos: 5 }],
  cortes: [
    { take: 'a', de: 2, ate: 3, ligado: true },
    { take: 'a', de: 6, ate: 10, ligado: true },
    { take: 'a', de: 4, ate: 5, ligado: false },
    { take: 'b', de: 0, ate: 1, ligado: true },
  ],
};
const videos = { a: { largura: 3840, altura: 2160, fps: 59.94, segundos: 10.01 }, b: { largura: 2160, altura: 3840, fps: 60, segundos: 4.968 } };

test('o que fica: o take menos os cortes ligados', () => {
  assert.deepStrictEqual(premiere.segmentos(edicao), [
    { take: 'a', nome: 'DJI_0001.MP4', de: 0, ate: 2 },
    { take: 'a', nome: 'DJI_0001.MP4', de: 3, ate: 6 },
    { take: 'b', nome: 'IMG 1234.MOV', de: 1, ate: 5 },
  ]);
});

test('quadros: 59,94 e 29,97 são NTSC; 60 e 25 não', () => {
  assert.deepStrictEqual(premiere.taxa(59.94), { base: 60, ntsc: true, real: 60000 / 1001 });
  assert.deepStrictEqual(premiere.taxa(29.97), { base: 30, ntsc: true, real: 30000 / 1001 });
  assert.strictEqual(premiere.taxa(60).ntsc, false);
  assert.strictEqual(premiere.taxa(25).ntsc, false);
  assert.strictEqual(premiere.timecode(60 * 61 + 5, 60), '00:01:01:05');
});

test('o XML: clipes ligados, arquivo descrito uma vez, in/out do arquivo e a sequência colada', () => {
  const x = premiere.xml(edicao, { videos, pasta: '/Users/exemplo/Movies/MovieIA/V3/brutos', titulo: 'V3 editado' });
  assert.match(x, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<!DOCTYPE xmeml>\n<xmeml version="4">/);
  assert.strictEqual((x.match(/<clipitem id="v-/g) || []).length, 3);
  assert.strictEqual((x.match(/<clipitem id="a-/g) || []).length, 3);
  assert.strictEqual((x.match(/<pathurl>/g) || []).length, 2, 'cada arquivo descrito uma vez; depois, só a referência');
  assert.match(x, /<pathurl>file:\/\/localhost\/Users\/exemplo\/Movies\/MovieIA\/V3\/brutos\/IMG%201234\.MOV<\/pathurl>/);
  // a sequência: 4K deitado a 59,94 (o DJI tem 5 s de pedaço, o iPhone 3,968)
  assert.match(x, /<format><samplecharacteristics><rate><timebase>60<\/timebase><ntsc>TRUE<\/ntsc><\/rate><width>3840<\/width><height>2160<\/height>/);
  // primeiro pedaço do DJI: 0–2 s = 0–120 quadros a 59,94; segundo: 3–6 s, colado no primeiro
  assert.match(x, /<clipitem id="v-1"><name>DJI_0001\.MP4<\/name><enabled>TRUE<\/enabled><duration>600<\/duration><rate><timebase>60<\/timebase><ntsc>TRUE<\/ntsc><\/rate><start>0<\/start><end>120<\/end><in>0<\/in><out>120<\/out>/);
  assert.match(x, /<clipitem id="v-2">.*?<start>120<\/start><end>300<\/end><in>180<\/in><out>360<\/out>/);
  // o iPhone guarda os quadros DELE (60), e acaba na duração do arquivo (4,968 s), não na do índice
  assert.match(x, /<clipitem id="v-3">.*?<rate><timebase>60<\/timebase><ntsc>FALSE<\/ntsc><\/rate><start>300<\/start><end>538<\/end><in>60<\/in><out>298<\/out>/);
  assert.match(x, /<clipitem id="a-3">.*?<file id="arquivo-2"\/><sourcetrack><mediatype>audio<\/mediatype>/);
  assert.throws(() => premiere.xml(edicao, { videos: { a: videos.a }, pasta: '/x', titulo: 't' }), /falta o tamanho e os quadros de 1 take/);
});

test('a EDL: um evento por pedaço, timecode certo, o arquivo no comentário', () => {
  const e = premiere.edl(edicao, { videos, titulo: 'V3 editado' }).split('\n');
  assert.strictEqual(e[0], 'TITLE: V3 editado');
  assert.strictEqual(e[1], 'FCM: NON-DROP FRAME');
  assert.strictEqual(e[3], '001  AX       AA/V  C        00:00:00:00 00:00:02:00 00:00:00:00 00:00:02:00');
  assert.strictEqual(e[4], '* FROM CLIP NAME: DJI_0001.MP4');
  assert.strictEqual(e[6], '002  AX       AA/V  C        00:00:03:00 00:00:06:00 00:00:02:00 00:00:05:00');
  assert.strictEqual(e.filter((l) => l.startsWith('* FROM')).length, 3);
});

test('a exportação: só da edição aprovada; grava o XML e a EDL e diz que brutos faltam', async (t) => {
  const longo = require('../src/core/longo');
  const falas = require('../src/core/falas');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-pr-'));
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-ep-'));
  t.after(() => { fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(pasta, { recursive: true, force: true }); });
  const takes = [{ id: 'tA', nome: 'DJI_20250310021900_0001_D.MP4', pasta: '4. YouTube / 3. Ep', segundos: 10 }];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  const pal = 'Hoje eu vou mostrar o vaso de PETG agora.'.split(' ').map((texto, i) => ({ de: 1 + i * 0.4, ate: 1.4 + i * 0.4, texto }));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, 'tA'), JSON.stringify({ palavras: pal, silencios: [{ de: 5, ate: 10 }] }));
  fs.writeFileSync(longo.arquivoDoVideo(dados, 'tA'), JSON.stringify({ largura: 3840, altura: 2160, fps: 59.94, segundos: 10 }));
  const base = { canalDrive: { indice: { itens: [{ id: 'tA', mb: 10 }] } } };
  await assert.rejects(longo.exportarPremiere(base, 'V3', { diretorioDados: dados, pasta }), /aprove a edição antes/);
  longo.aprovar(base, 'V3', { diretorioDados: dados });
  const r = await longo.exportarPremiere(base, 'V3', { diretorioDados: dados, pasta, leitor: () => { throw new Error('não devia ir ao Drive: o vídeo já está guardado'); } });
  assert.ok(fs.readFileSync(r.xml, 'utf8').includes('<xmeml version="4">'));
  assert.ok(fs.existsSync(r.edl));
  assert.strictEqual(r.brutos, path.join(pasta, 'brutos'));
  assert.deepStrictEqual(r.faltam, ['DJI_20250310021900_0001_D.MP4']);
  assert.strictEqual(path.basename(r.xml), 'V3 editado pelo MovieIA.xml');
  assert.strictEqual(longo.pastaDoEpisodio('V3', { casa: '/c', plataforma: 'win32' }), path.join('/c', 'Videos', 'MovieIA', 'V3'));
  assert.strictEqual(longo.pastaDoEpisodio('V3', { casa: '/c', plataforma: 'darwin' }), path.join('/c', 'Movies', 'MovieIA', 'V3'));
});

test('cortes que se sobrepõem, a entrada nos quadros do arquivo e a sequência pesada pela duração', () => {
  const ed = {
    takes: [{ id: 'd', nome: 'DJI.MP4', segundos: 6 }, { id: 'i', nome: 'IMG.MOV', segundos: 200 }],
    cortes: [
      { take: 'd', de: 1, ate: 5, ligado: true },
      { take: 'd', de: 2, ate: 3, ligado: true }, // dentro do anterior: não pode reabrir 3–5
      { take: 'i', de: 0, ate: 100, ligado: true },
    ],
  };
  assert.deepStrictEqual(premiere.segmentos(ed).map((s) => [s.take, s.de, s.ate]), [['d', 0, 1], ['d', 5, 6], ['i', 100, 200]]);
  const v = { d: { largura: 3840, altura: 2160, fps: 59.94, segundos: 6 }, i: { largura: 2160, altura: 3840, fps: 60, segundos: 200 } };
  const x = premiere.xml(ed, { videos: v, pasta: '/b', titulo: 't' });
  // dois pedacinhos do DJI (2 s) contra um pedaço de 100 s do iPhone: a sequência é a do iPhone
  assert.match(x, /<format><samplecharacteristics><rate><timebase>60<\/timebase><ntsc>FALSE<\/ntsc><\/rate><width>2160<\/width><height>3840<\/height>/);
  // a entrada do iPhone em 100 s é o quadro 6000 DELE (a 59,94 seria 5994)
  assert.match(x, /<clipitem id="v-3">.*?<in>6000<\/in><out>12000<\/out>/);
});

test('o iPhone a 60 numa sequência de 59,94 entra no quadro DELE', () => {
  const ed = { takes: [{ id: 'd', nome: 'DJI.MP4', segundos: 300 }, { id: 'i', nome: 'IMG.MOV', segundos: 200 }], cortes: [{ take: 'i', de: 0, ate: 100, ligado: true }] };
  const v = { d: { largura: 3840, altura: 2160, fps: 59.94, segundos: 300 }, i: { largura: 2160, altura: 3840, fps: 60, segundos: 200 } };
  const x = premiere.xml(ed, { videos: v, pasta: '/b', titulo: 't' });
  assert.match(x, /<format><samplecharacteristics><rate><timebase>60<\/timebase><ntsc>TRUE<\/ntsc>/, 'a sequência é a do DJI (300 s)');
  assert.match(x, /<clipitem id="v-2">.*?<in>6000<\/in><out>12000<\/out>/, 'a 59,94 seria 5994');
});

test('fiapo de menos de 0,2 s entre cortes não entra (piscaria na tela)', () => {
  const ed = { takes: [{ id: 'a', nome: 'A.MP4', segundos: 10 }], cortes: [{ take: 'a', de: 0.1, ate: 4, ligado: true }, { take: 'a', de: 4.15, ate: 6, ligado: true }, { take: 'a', de: 9.85, ate: 10, ligado: true }] };
  assert.deepStrictEqual(premiere.segmentos(ed).map((s) => [s.de, s.ate]), [[6, 9.85]], '0–0,1 e 4–4,15 ficam de fora; 6–9,85 entra');
});

test('os apoios vão na faixa V2, no segundo da edição em que caem, com o arquivo deles', () => {
  const ed = { ...edicao, apoios: [{ fonte: { id: 'm', nome: 'cadeira.mov' }, de: 2, ate: 5, ini: 1, fim: 4 }] };
  const x = premiere.xml(ed, { videos: { ...videos, m: { largura: 1920, altura: 1080, fps: 30, segundos: 20 } }, pasta: '/b', titulo: 't' });
  assert.strictEqual((x.match(/<track>/g) || []).length, 3, 'V1, V2 e o áudio');
  assert.match(x, /<clipitem id="b-1"><name>cadeira\.mov<\/name>.*?<start>60<\/start><end>240<\/end><in>60<\/in><out>150<\/out><file id="arquivo-3">/);
  assert.doesNotMatch(premiere.xml(edicao, { videos, pasta: '/b', titulo: 't' }), /clipitem id="b-/, 'sem apoio, sem V2');
});

test('o acabamento no XML: o pedaço com zoom ganha a Escala 112, e os textos viram marcadores', () => {
  const ed = { ...edicao, pedacos: premiere.segmentos(edicao).map((x, k) => ({ ...x, zoom: k === 1 })), textos: [{ tipo: 'destaque', texto: '14 horas & meia', ini: 2, fim: 5 }] };
  const x = premiere.xml(ed, { videos, pasta: '/b', titulo: 't' });
  assert.strictEqual((x.match(/<parameterid>scale<\/parameterid>/g) || []).length, 1);
  assert.match(x, /<clipitem id="v-2">.*<value>112<\/value>/);
  assert.match(x, /<marker><name>14 horas &amp; meia<\/name><comment>destaque<\/comment><in>\d+<\/in><out>\d+<\/out><\/marker>/);
});
