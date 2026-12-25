'use strict';

/**
 * Hashtags e busca. O YouTube é falso. O que se protege: a sugestão em latin1 vira texto certo; a
 * medição usa os vídeos (não o totalResults estimado); no máximo 8 medições por rodada (cota); o
 * assunto e o que se digita são medidos antes das sementes; a fonte não oficial caindo não derruba a
 * pesquisa.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const hashtags = require('../src/core/hashtags');

const latin1 = (j) => ({ ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify(j), 'latin1') });
const json = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });

test('hashtag a partir do que se digita: sem espaço, com acento', () => {
  assert.equal(hashtags.comoHashtag('Mesa 2 em 1 à Mão'), '#mesa2em1àmão');
  assert.deepEqual(hashtags.hashtagsDe('Oi #DIY #formao #diy'), ['#diy', '#formao']);
});

test('sugestões em latin1 viram texto certo, e falha da fonte vira lista vazia', async () => {
  const s = await hashtags.sugestoes('restauração', { buscar: async () => latin1(['restauração', ['restauração do zero', 'restauração rústica']]) });
  assert.deepEqual(s, ['restauração do zero', 'restauração rústica']);
  assert.deepEqual(await hashtags.sugestoes('x', { buscar: async () => { throw new Error('caiu'); } }), []);
});

test('medir: mediana e canais dos vídeos, nunca o totalResults', async () => {
  const buscar = async (url) => {
    if (url.includes('/search?')) return json({ pageInfo: { totalResults: 999999 }, items: ['a', 'b', 'c'].map((id) => ({ id: { videoId: id } })) });
    return json({ items: [{ statistics: { viewCount: '100' }, snippet: { channelId: 'X' } }, { statistics: { viewCount: '900' }, snippet: { channelId: 'Y' } }, { statistics: { viewCount: '300' }, snippet: { channelId: 'X' } }] });
  };
  const m = await hashtags.medir('#restauração', { chave: 'AIza', buscar });
  assert.deepEqual(m, { tag: '#restauração', videos: 3, medianaViews: 300, maiorViews: 900, canais: 2 });
});

test('pesquisar: no máximo 8 medições, assunto e o que se digita antes das sementes', async () => {
  const medidas = [];
  const buscar = async (url) => {
    if (url.includes('suggestqueries')) return latin1(['q', ['banco dobrável personalizado', 'banco dobrável personalizado', 'restauração do zero']]);
    if (url.includes('/search?')) { medidas.push(new URL(url).searchParams.get('q')); return json({ items: [] }); }
    return json({ items: [] });
  };
  const retrato = { videos: [{ titulo: '#diy #formao', views: 1000 }] };
  const r = await hashtags.pesquisar({ assunto: 'primeira mesa', sementes: ['um', 'dois', 'três', 'quatro', 'cinco', 'seis'], retrato, chave: 'AIza', buscar });
  assert.equal(medidas.length, hashtags.MAX_MEDIDAS);
  assert.equal(medidas[0], '#primeiramesa');
  assert.equal(medidas[1], '#bancodobrávelpersonalizado', 'o que mais se repete nas sugestões vem logo depois');
  assert.ok(medidas.includes('#diy'), 'o que já rendeu no canal é medido');
  assert.equal(r.canal[0].views, 1000);
});

test('sem chave, diz como pôr', async () => {
  await assert.rejects(hashtags.medir('#x', {}), /youtube chave/);
});
