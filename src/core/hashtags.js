'use strict';

/**
 * Hashtags e busca do canal.
 *
 * NÃO existe dado oficial de volume de hashtag no YouTube. O app mede o que dá para medir, e o
 * agente `busca` escolhe a partir disso, sem inventar volume:
 *
 *  1. **o que as pessoas digitam**: as sugestões da caixa de busca do YouTube (endpoint público
 *     de autocompletar, NÃO é a API oficial: se mudar, a medição segue sem ele);
 *  2. **procura × concorrência**: para cada hashtag candidata, os vídeos dos últimos 90 dias que
 *     o YouTube devolve no Brasil e as views deles (Data API com a chave: 100 unidades por busca,
 *     da cota de 10 mil/dia, por isso no máximo 8 por rodada). O `totalResults` da API é
 *     estimativa do YouTube e não entra na conta;
 *  3. **o próprio canal**: as hashtags já usadas nos títulos e as views desses vídeos.
 */

const API = 'https://www.googleapis.com/youtube/v3';
const SUGESTOES = 'https://suggestqueries-clients6.youtube.com/complete/search';
const MAX_MEDIDAS = 8;

/** "mesa de jantar" → "#mesadejantar": hashtag não tem espaço; o acento fica. */
const comoHashtag = (t) => `#${String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`;

/** As hashtags que aparecem num texto (título do vídeo). */
const hashtagsDe = (t) => [...new Set((String(t || '').match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.toLowerCase()))];

/** O que as pessoas digitam no YouTube a partir de um termo. A resposta vem em latin1. */
async function sugestoes(termo, { buscar = fetch } = {}) {
  try {
    const r = await buscar(`${SUGESTOES}?${new URLSearchParams({ client: 'firefox', ds: 'yt', hl: 'pt', gl: 'br', q: termo })}`);
    if (!r.ok) return [];
    const j = JSON.parse(new TextDecoder('latin1').decode(await r.arrayBuffer()));
    return Array.isArray(j[1]) ? j[1].filter((s) => typeof s === 'string') : [];
  } catch {
    return []; // a fonte não oficial falhou: segue sem ela
  }
}

const mediana = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/**
 * Procura × concorrência de uma hashtag: os 25 vídeos mais relevantes dos últimos 90 dias no
 * Brasil, e as views deles. Mediana alta = há público assistindo a esse assunto; muitos canais
 * diferentes no topo = espaço para canal pequeno aparecer. É sinal, não garantia.
 */
async function medir(tag, { chave, buscar = fetch, agora = Date.now() } = {}) {
  if (!chave) throw new Error('falta a chave de API do YouTube (youtube chave <chave>)');
  const p = new URLSearchParams({ part: 'id', q: tag, type: 'video', regionCode: 'BR', relevanceLanguage: 'pt', maxResults: '25', publishedAfter: new Date(agora - 90 * 86400000).toISOString(), key: chave });
  const r = await buscar(`${API}/search?${p}`);
  const j = await r.json();
  if (!r.ok) throw new Error(`o YouTube recusou a busca de ${tag}: ${j.error?.message || r.status}`);
  const ids = (j.items || []).map((i) => i.id?.videoId).filter(Boolean);
  if (!ids.length) return { tag, videos: 0, medianaViews: 0, maiorViews: 0, canais: 0 };
  const v = await buscar(`${API}/videos?${new URLSearchParams({ part: 'statistics,snippet', id: ids.join(','), key: chave })}`);
  const itens = (await v.json()).items || [];
  const views = itens.map((x) => Number(x.statistics?.viewCount || 0));
  return {
    tag,
    videos: itens.length,
    medianaViews: mediana(views),
    maiorViews: Math.max(0, ...views),
    canais: new Set(itens.map((x) => x.snippet?.channelId)).size,
  };
}

/** As hashtags já usadas nos títulos do canal e como foram: views somadas e quantos vídeos. */
function doCanal(retrato) {
  const mapa = {};
  for (const v of retrato?.videos || []) {
    for (const h of hashtagsDe(v.titulo)) {
      mapa[h] = mapa[h] || { tag: h, videos: 0, views: 0 };
      mapa[h].videos++;
      mapa[h].views += v.views;
    }
  }
  return Object.values(mapa).sort((a, b) => b.views - a.views);
}

/**
 * A medição inteira para um assunto: sugestões a partir do assunto e das sementes, as candidatas
 * (o assunto, o que mais se repete nas sugestões, o que o canal já usa) e as medidas das 8
 * primeiras.
 */
async function pesquisar({ assunto = '', sementes = [], retrato, chave, buscar = fetch, agora } = {}) {
  const termos = [...new Set([assunto, ...sementes].map((t) => String(t).trim()).filter(Boolean))];
  const ditas = [];
  for (const t of termos) ditas.push(...(await sugestoes(t, { buscar })));
  // o que se repete nas sugestões é o que se digita
  const contagem = {};
  for (const s of ditas) contagem[comoHashtag(s)] = (contagem[comoHashtag(s)] || 0) + 1;
  const canal = doCanal(retrato);
  // a ordem decide quem é medido (só 8): o assunto, o que mais se digita, o que já rendeu no
  // canal, e só então as sementes. Na frente, as sementes ocupariam quase todas as medições
  const candidatas = [...new Set([
    ...(assunto ? [comoHashtag(assunto)] : []),
    ...Object.entries(contagem).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([h]) => h),
    ...canal.slice(0, 2).map((c) => c.tag),
    ...termos.map(comoHashtag),
    ...Object.entries(contagem).sort((a, b) => b[1] - a[1]).slice(4).map(([h]) => h),
  ])].filter((h) => h.length > 2 && h.length <= 30);
  const medidas = [];
  for (const tag of candidatas.slice(0, MAX_MEDIDAS)) medidas.push(await medir(tag, { chave, buscar, agora }));
  return { sugestoes: [...new Set(ditas)].slice(0, 40), candidatas, medidas, canal };
}

module.exports = { MAX_MEDIDAS, comoHashtag, hashtagsDe, sugestoes, medir, doCanal, pesquisar };
