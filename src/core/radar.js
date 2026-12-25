'use strict';

const fs = require('node:fs');
const path = require('node:path');

const perfil = require('./perfil');
const tempo = require('./tempo');

/**
 * O Radar: o que está viralizando nos nichos do canal, para o Diretor e o roteirista saberem se um
 * tema tem chance, e que títulos e thumbs funcionaram.
 *
 * A coleta é da Data API do YouTube com a chave (search.list = 100 unidades por busca, da cota de 10
 * mil/dia; ver `custo`). Views sozinhas enganam (canal gigante tem views por ser gigante): o que se
 * mede é o FORA DA CURVA (views ÷ inscritos do canal) e o ritmo (views por dia no ar). As thumbs dos
 * melhores são baixadas para `<dados>/radar-thumbs/`, para o agente olhar e para a tela mostrar (a
 * página só exibe imagem local).
 */

const API = 'https://www.googleapis.com/youtube/v3';

/**
 * O vídeo fala do assunto do canal? A busca do YouTube devolve "relacionados" que não têm nada a
 * ver, e sem esta trava eles viram referência. Vale qualquer um dos termos do perfil no título, nas
 * tags ou no começo da descrição; sem termos no perfil, tudo que a busca trouxe entra.
 */
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function doAssunto(sn = {}, termos = []) {
  // anúncio com telefone no título não é referência
  if (/\d{9,}|\(\d{2}\)\s?9?\d{4}[\s.-]?\d{4}/.test(sn.title || '')) return false;
  if (!termos.length) return true;
  const texto = semAcento(`${sn.title || ''} ${(sn.tags || []).join(' ')} ${String(sn.description || '').slice(0, 400)}`);
  return termos.some((t) => texto.includes(semAcento(t)));
}
/** Quanto uma varredura gasta da cota diária (10 mil): cada busca custa 100. */
const custo = (nichos = []) => nichos.reduce((s, n) => s + (n.buscas.length + Math.min(2, n.buscas.length) + (n.fora || []).length) * 100, 0);
const DIAS = 60;
const POR_BUSCA = 15;
const MIN_VIEWS = 5000; // abaixo disso não é "viral" para referência

const num = (v) => Number(v || 0);
function segundos(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''));
  if (!m) return 0;
  const [, d = 0, h = 0, mi = 0, s = 0] = m.map((v) => Number(v || 0));
  return d * 86400 + h * 3600 + mi * 60 + s;
}

async function pedir(buscar, url) {
  const r = await buscar(url);
  const j = await r.json();
  // a cota zera à meia-noite do Pacífico (4h ou 5h em Brasília); dita em português, sem o texto da API
  if (!r.ok && /quota/i.test(j.error?.message || '')) throw new Error('a cota de buscas do YouTube de hoje acabou — volta por volta das 4h. O que já foi coletado ficou guardado: é só varrer de novo depois');
  if (!r.ok) throw new Error(`o YouTube recusou: ${j.error?.message || r.status}`);
  return j;
}

/**
 * Os vídeos de um conjunto de buscas, com os números de cada um e do canal. Sem dado de quem
 * assiste: só o que é público do vídeo.
 */
async function coletar(buscas, { chave, buscar = fetch, agora = Date.now(), dias = DIAS, porBusca = POR_BUSCA, longos = false, mundo = false, termos = [] } = {}) {
  if (!chave) throw new Error('falta a chave de API do YouTube (youtube chave <chave>)');
  const ids = new Map();
  for (const q of buscas) {
    const p = new URLSearchParams({ part: 'id', q, type: 'video', order: 'viewCount', regionCode: mundo ? 'US' : 'BR', relevanceLanguage: mundo ? 'en' : 'pt', maxResults: String(porBusca), publishedAfter: new Date(agora - dias * 86400000).toISOString(), key: chave });
    if (longos) p.set('videoDuration', 'medium');
    for (const it of (await pedir(buscar, `${API}/search?${p}`)).items || []) if (it.id?.videoId && !ids.has(it.id.videoId)) ids.set(it.id.videoId, q);
  }
  const lista = [...ids.keys()];
  const videos = [];
  for (let i = 0; i < lista.length; i += 50) {
    const j = await pedir(buscar, `${API}/videos?${new URLSearchParams({ part: 'snippet,statistics,contentDetails', id: lista.slice(i, i + 50).join(','), key: chave })}`);
    videos.push(...(j.items || []));
  }
  const canais = new Map();
  const idsCanal = [...new Set(videos.map((v) => v.snippet?.channelId).filter(Boolean))];
  for (let i = 0; i < idsCanal.length; i += 50) {
    const j = await pedir(buscar, `${API}/channels?${new URLSearchParams({ part: 'statistics,snippet', id: idsCanal.slice(i, i + 50).join(','), key: chave })}`);
    for (const c of j.items || []) canais.set(c.id, { titulo: c.snippet?.title || '', inscritos: c.statistics?.hiddenSubscriberCount ? null : num(c.statistics?.subscriberCount) });
  }
  // fora do assunto não entra: nem conta para a análise, nem aparece como referência
  return videos.filter((v) => doAssunto(v.snippet, termos)).map((v) => {
    const c = canais.get(v.snippet?.channelId) || {};
    const views = num(v.statistics?.viewCount);
    const noAr = Math.max(1, Math.round((agora - Date.parse(v.snippet?.publishedAt)) / 86400000));
    const dur = segundos(v.contentDetails?.duration);
    return {
      id: v.id,
      titulo: v.snippet?.title || '',
      canal: c.titulo || v.snippet?.channelTitle || '',
      canalId: v.snippet?.channelId || '',
      inscritos: c.inscritos ?? null,
      views,
      curtidas: num(v.statistics?.likeCount),
      comentarios: num(v.statistics?.commentCount),
      segundos: dur,
      formato: dur > 0 && dur <= 180 ? 'curto' : 'longo',
      publicadoEm: String(v.snippet?.publishedAt || '').slice(0, 10),
      diasNoAr: noAr,
      viewsPorDia: Math.round(views / noAr),
      // fora da curva: views ÷ inscritos. Canal pequeno conta como 1.000 (senão um canal de 10
      // inscritos com 2 mil views vira "200×" e ensina nada)
      foraDaCurva: Math.round((views / Math.max(c.inscritos || 0, 1000)) * 10) / 10,
      engajamento: views ? Math.round(((num(v.statistics?.likeCount) + num(v.statistics?.commentCount)) / views) * 1000) / 10 : 0,
      busca: ids.get(v.id),
      idioma: idiomaDe(v.snippet),
      thumb: v.snippet?.thumbnails?.high?.url || v.snippet?.thumbnails?.medium?.url || '',
      link: `https://youtu.be/${v.id}`,
    };
  }).filter((v) => v.views >= MIN_VIEWS);
}

/**
 * Português ou não. O filtro de região do YouTube só INFLUENCIA a busca: uma busca com região Brasil
 * ainda vem cheia de Shorts em inglês. O idioma do áudio/metadado manda; sem ele, o título decide
 * (acento ou palavra comum do português).
 */
function idiomaDe(sn = {}) {
  const l = String(sn.defaultAudioLanguage || sn.defaultLanguage || '').toLowerCase();
  if (l) return l.startsWith('pt') ? 'pt' : 'outro';
  const t = ` ${String(sn.title || '').toLowerCase()} `;
  return /[ãõçáéíóúâêô]/.test(t) || /\s(de|que|não|como|pra|para|eu|meu|minha|você|vendi|ganhei)\s/.test(t) ? 'pt' : 'outro';
}

/** Os melhores de uma lista: primeiro o fora da curva, desempate pelo ritmo. */
const melhores = (lista, n = 8) => [...lista].sort((a, b) => b.foraDaCurva - a.foraDaCurva || b.viewsPorDia - a.viewsPorDia).slice(0, n);

/**
 * As quatro prateleiras de um nicho: Brasil × Mundo, longo × curto. Episódio se decide pelo LONGO
 * do Brasil; Short pelo curto; o Mundo mostra a tendência que ainda não chegou.
 */
function prateleiras(vids, n = 5) {
  const de = (idioma, formato) => melhores(vids.filter((v) => (idioma === 'pt' ? v.idioma === 'pt' : v.idioma !== 'pt') && v.formato === formato), n);
  return { brLongo: de('pt', 'longo'), brCurto: de('pt', 'curto'), mundoLongo: de('outro', 'longo'), mundoCurto: de('outro', 'curto') };
}

const pastaThumbs = (dir) => path.join(dir, 'radar-thumbs');

/** Baixa as thumbs (só do YouTube) para o disco; devolve id → caminho. */
async function baixarThumbs(videos, dir, { buscar = fetch } = {}) {
  const pasta = pastaThumbs(dir);
  fs.mkdirSync(pasta, { recursive: true });
  const saida = {};
  for (const v of videos) {
    if (!/^https:\/\/i\.ytimg\.com\//.test(v.thumb)) continue;
    const arq = path.join(pasta, `${String(v.id).replace(/[^\w-]/g, '')}.jpg`);
    if (!fs.existsSync(arq)) {
      try {
        const r = await buscar(v.thumb);
        if (!r.ok) continue;
        fs.writeFileSync(arq, Buffer.from(await r.arrayBuffer()));
      } catch {
        continue;
      }
    }
    saida[v.id] = arq;
  }
  return saida;
}

/** As thumbs guardadas, como data URI, para a tela. */
function thumbsLocais(ids, dir) {
  const saida = {};
  for (const id of ids) {
    const arq = path.join(pastaThumbs(dir), `${String(id).replace(/[^\w-]/g, '')}.jpg`);
    if (fs.existsSync(arq)) saida[id] = `data:image/jpeg;base64,${fs.readFileSync(arq).toString('base64')}`;
  }
  return saida;
}

/** A varredura dos nichos: os melhores de cada um, com thumbs no disco. */
async function varrer(base, { diretorioDados, buscar, agora, nichos = perfil.nichos(base), aoAndar = () => {}, parcial = [], aoNicho = () => {} } = {}) {
  if (!nichos.length) throw new Error('diga antes do que o canal fala: Configurar, em "O seu canal"');
  const { termos } = perfil.ler(base);
  const saida = [];
  for (const n of nichos) {
    // o que já foi coletado hoje não se busca de novo (ver `coletaFresca`)
    const ja = parcial.find((x) => x.id === n.id && JSON.stringify(x.buscas) === JSON.stringify(n.buscas));
    if (ja) { saida.push(ja); continue; }
    aoAndar(`varrendo ${n.nome}`);
    // duas passadas: a geral (que o YouTube enche de Shorts) e só vídeos de 4–20 min. Sem a
    // segunda, quase não sobra longo para decidir episódio
    const geral = await coletar(n.buscas, { termos, chave: base.youtubeChave, buscar, agora });
    const longos = await coletar(n.buscas.slice(0, 2), { termos, chave: base.youtubeChave, buscar, agora, longos: true });
    // e a referência de fora: em inglês, só vídeo de 4–20 min (o Short estrangeiro não ensina formato)
    const fora = (n.fora || []).length ? await coletar(n.fora, { termos, chave: base.youtubeChave, buscar, agora, longos: true, mundo: true }) : [];
    const vids = [...new Map([...geral, ...longos, ...fora].map((v) => [v.id, v])).values()];
    const p = prateleiras(vids);
    await baixarThumbs(Object.values(p).flat(), diretorioDados, buscar ? { buscar } : {});
    const item = { id: n.id, nome: n.nome, buscas: n.buscas, coletados: vids.length, ...p };
    saida.push(item);
    await aoNicho(item);
  }
  return { em: tempo.agora(), nichos: saida };
}

/** A coleta para avaliar UM tema: o tema e duas variações dele. */
async function coletarTema(base, tema, { diretorioDados, buscar, agora } = {}) {
  const t = String(tema || '').trim();
  if (t.length < 3) throw new Error('diga o tema a avaliar');
  const geral = await coletar([t, `como ${t}`], { termos: perfil.ler(base).termos, chave: base.youtubeChave, buscar, agora, porBusca: 12 });
  const longos = await coletar([t], { termos: perfil.ler(base).termos, chave: base.youtubeChave, buscar, agora, porBusca: 12, longos: true });
  const vids = [...new Map([...geral, ...longos].map((v) => [v.id, v])).values()];
  const p = prateleiras(vids);
  await baixarThumbs(Object.values(p).flat(), diretorioDados, buscar ? { buscar } : {});
  const br = vids.filter((v) => v.idioma === 'pt');
  return { tema: t, coletados: vids.length, noBrasil: br.length, medianaViewsBrasil: mediana(br.map((v) => v.views)), ...p };
}

function mediana(xs) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

// ── a análise (o agente olha as thumbs) ──

const PRATELEIRAS = ['brLongo', 'brCurto', 'mundoLongo', 'mundoCurto'];

/** O que vai ao agente: os vídeos de cada prateleira, sem URL, com o caminho da thumb no disco. */
function paraOAgente(grupos, dir) {
  return grupos.map((g) => ({
    ...(g.nome ? { nicho: g.id, nome: g.nome } : { tema: g.tema }),
    ...Object.fromEntries(PRATELEIRAS.map((k) => [k, (g[k] || []).map((v) => ({ id: v.id, titulo: v.titulo, canal: v.canal, canalId: v.canalId, inscritos: v.inscritos, views: v.views, foraDaCurva: v.foraDaCurva, viewsPorDia: v.viewsPorDia, engajamento: v.engajamento, segundos: v.segundos, publicadoEm: v.publicadoEm, thumb: path.join(pastaThumbs(dir), `${v.id}.jpg`) }))])),
  }));
}

// Texto gigante ninguém lê. O limite mora AQUI, não na tela: cortar com reticências esconde a
// frase; recusar obriga o agente a escrever curto.
const LIMITE = { resumo: 220, cabeca: 90, apoio: 200 };

function validarAnalise(j, ids, { tema = false, canais = new Set(), nichos = null } = {}) {
  const f = [];
  if (typeof j.resumo !== 'string' || !j.resumo.trim()) f.push('falta o "resumo"');
  else if (j.resumo.length > LIMITE.resumo) f.push(`o "resumo" tem ${j.resumo.length} caracteres — o máximo é ${LIMITE.resumo}`);
  const curto = (lista, nome, cabeca, apoios) => (Array.isArray(lista) ? lista : []).forEach((x, i) => {
    if (typeof x[cabeca] !== 'string' || !x[cabeca].trim()) f.push(`${nome} ${i + 1}: falta "${cabeca}"`);
    else if (x[cabeca].length > LIMITE.cabeca) f.push(`${nome} ${i + 1}: "${cabeca}" tem ${x[cabeca].length} caracteres — o máximo é ${LIMITE.cabeca}`);
    for (const a of apoios) if (String(x[a] || '').length > LIMITE.apoio) f.push(`${nome} ${i + 1}: "${a}" tem ${String(x[a]).length} caracteres — o máximo é ${LIMITE.apoio}`);
  });
  curto(j.temas, 'tema', 'tema', ['por_que']);
  curto(j.titulos, 'título', 'padrao', ['como_usar', 'modelo']);
  curto(j.thumbs, 'thumb', 'padrao', ['como_usar']);
  curto(j.ideias, 'ideia', 'ideia', ['como']);
  curto(j.novidades, 'novidade', 'novidade', ['como_trazer']);
  curto(j.canais, 'canal', 'canal', ['por_que']);
  // cada ideia e novidade diz de que nicho é: é por aí que a tela filtra
  if (nichos) for (const [nome, lista] of [['ideia', j.ideias], ['novidade', j.novidades]]) (Array.isArray(lista) ? lista : []).forEach((x, i) => { if (!nichos.has(x.nicho)) f.push(`${nome} ${i + 1}: "nicho" precisa ser um de: ${[...nichos].join(', ')}`); });
  const conferir = (lista, nome) => (Array.isArray(lista) ? lista : []).forEach((x, i) => {
    for (const id of [...(x.ids || []), ...(x.exemplos || [])]) if (!ids.has(id)) f.push(`${nome} ${i + 1}: o id "${id}" não está nos dados`);
  });
  conferir(j.temas, 'tema');
  conferir(j.titulos, 'título');
  conferir(j.thumbs, 'thumb');
  conferir(j.ideias, 'ideia');
  conferir(j.novidades, 'novidade');
  // canal recomendado tem que estar nos dados (e o link sai do id, não do texto do agente)
  for (const [i, c] of (Array.isArray(j.canais) ? j.canais : []).entries()) if (!canais.has(c.canalId)) f.push(`canal ${i + 1}: "${c.canal}" não está nos dados — use o canalId`);
  if (tema) {
    const a = j.avaliacao;
    if (!a || !(a.nota >= 0 && a.nota <= 10) || typeof a.por_que !== 'string') f.push('a "avaliacao" precisa de nota (0–10) e "por_que"');
    else for (const id of [...(a.titulos_referencia || []), ...(a.thumbs_referencia || [])]) if (!ids.has(id)) f.push(`avaliação: o id "${id}" não está nos dados`);
  }
  return f;
}

/** O agente Radar olha a coleta (e as thumbs) e tira as conclusões. Uma 2ª tentativa com o que falhou. */
async function analisar(grupos, { diretorioDados, tema = null, bin, chamar } = {}) {
  const claude = require('./claude');
  const canal = require('./canal');
  bin = bin === undefined ? claude.acharClaude() : bin;
  chamar = chamar || claude.chamarClaude;
  if (!bin) throw new Error('não achei o Claude Code neste computador — o Radar precisa dele');
  const agente = canal.agente('radar');
  const dados = paraOAgente(grupos, diretorioDados);
  const todos = grupos.flatMap((g) => PRATELEIRAS.flatMap((k) => g[k] || []));
  const ids = new Set(todos.map((v) => v.id));
  const canais = new Set(todos.map((v) => v.canalId).filter(Boolean));
  const nichos = tema ? null : new Set(grupos.map((g) => g.id).filter(Boolean));
  const permitidos = canal.numerosDe(JSON.stringify(dados));
  let falhas = [];
  for (let t = 1; t <= 2; t++) {
    const stdin = [
      tema ? `# Tarefa\n\nAvalie o tema "${tema}" para o canal (preencha "avaliacao").` : '# Tarefa\n\nDiga o que está viralizando nos nichos e o que trazer para o canal.',
      `# Os dados (YouTube, últimos ${DIAS} dias) — abra as thumbs com Read\n\n\`\`\`json\n${JSON.stringify(dados, null, 2)}\n\`\`\``,
      falhas.length ? `# A resposta anterior foi recusada\n\n${falhas.map((x) => `- ${x}`).join('\n')}` : '',
      'Responda só com o bloco ```json.',
    ].filter(Boolean).join('\n\n');
    const r = await chamar({ bin, args: claude.argumentos(agente, { verImagensEm: pastaThumbs(diretorioDados) }), stdin, cwd: pastaThumbs(diretorioDados) });
    if (!r.ok) throw new Error(`o Radar falhou: ${r.motivo}`);
    let j;
    try {
      j = claude.limparTexto(claude.extrairJson(r.texto, ['resumo']));
      falhas = validarAnalise(j, ids, { tema: !!tema, canais, nichos });
      const inventados = canal.numerosInventados(JSON.stringify([j.resumo, j.temas, j.ideias, j.avaliacao, (j.titulos || []).map((t) => t.modelo)]), permitidos);
      if (inventados.length) falhas.push(`estes números não estão nos dados: ${inventados.join(', ')}`);
    } catch (erro) {
      falhas = [erro.message];
    }
    if (!falhas.length) {
      for (const c of j.canais || []) c.link = `https://www.youtube.com/channel/${c.canalId}`;
      return j;
    }
  }
  throw new Error(`a análise do Radar não passou nas conferências: ${falhas.slice(0, 3).join('; ')}`);
}

/**
 * A coleta em andamento. Uma varredura gasta boa parte da cota do dia do YouTube; se a análise falha
 * logo depois e nada foi guardado, a tentativa seguinte para na cota. Por isso cada nicho coletado é
 * guardado na hora, e por 12 horas uma nova tentativa continua de onde parou.
 */
const VALE_MS = 12 * 3600 * 1000;
function coletaFresca(base, agora = Date.now()) {
  const c = base.canal?.radarColeta;
  return c && agora - c.emMs < VALE_MS && agora >= c.emMs ? c.nichos : [];
}
function guardarColeta(base, item, agora = Date.now()) {
  base.canal = base.canal || {};
  const nichos = coletaFresca(base, agora).filter((x) => x.id !== item.id);
  base.canal.radarColeta = { emMs: nichos.length ? base.canal.radarColeta.emMs : agora, nichos: [...nichos, item] };
}

/** A varredura completa + análise, guardada em `base.canal.radar`. Quem chama grava a base. */
async function atualizar(base, opcoes = {}) {
  const v = await varrer(base, { ...opcoes, parcial: coletaFresca(base, opcoes.agora) });
  (opcoes.aoAndar || (() => {}))('o Radar está olhando as thumbs');
  const analise = await analisar(v.nichos, opcoes);
  return { em: v.em, nichos: v.nichos, analise };
}

/**
 * A varredura como os dois lados a chamam (CLI e janela): cada nicho coletado vai para o disco na
 * hora, e a coleta guardada só some quando a análise passou.
 */
async function atualizarEGravar(store, opcoes = {}) {
  const aoNicho = (item) => { const b = store.carregar(); guardarColeta(b, item, opcoes.agora); store.salvar(b); };
  const r = await atualizar(store.carregar(), { ...opcoes, aoNicho });
  const base = store.carregar();
  base.canal = base.canal || {};
  base.canal.radar = r;
  delete base.canal.radarColeta;
  store.salvar(base);
  return r;
}

/** A avaliação de um tema, guardada em `base.canal.radarTemas`. */
async function avaliarTema(base, tema, opcoes = {}) {
  const c = await coletarTema(base, tema, opcoes);
  const analise = await analisar([c], { ...opcoes, tema: c.tema });
  return { em: tempo.agora(), ...c, analise };
}

/** O Radar resumido para o Diretor e a equipe: o essencial, sem as listas inteiras. */
function resumo(base) {
  const r = base.canal?.radar;
  if (!r) return null;
  return {
    em: r.em,
    resumo: r.analise?.resumo,
    temas: r.analise?.temas?.map((t) => t.tema),
    ideias: r.analise?.ideias?.map((i) => `${i.ideia} (${i.encaixe})${i.como ? ` — ${i.como}` : ''}`),
    titulos: r.analise?.titulos?.map((t) => t.padrao),
    thumbs: r.analise?.thumbs?.map((t) => t.padrao),
    destaquesBrasil: r.nichos.flatMap((n) => (n.brLongo || []).slice(0, 3).map((v) => ({ nicho: n.nome, titulo: v.titulo, views: v.views, foraDaCurva: v.foraDaCurva }))),
    novidadesLaFora: r.analise?.novidades?.map((n) => n.novidade),
    temasAvaliados: Object.values(base.canal?.radarTemas || {}).map((t) => ({ tema: t.tema, nota: t.analise?.avaliacao?.nota, veredito: t.analise?.avaliacao?.veredito })),
  };
}

module.exports = { doAssunto, atualizarEGravar, coletaFresca, guardarColeta, LIMITE, custo, PRATELEIRAS, paraOAgente, validarAnalise, analisar, atualizar, avaliarTema, resumo, idiomaDe, prateleiras, DIAS, MIN_VIEWS, coletar, melhores, baixarThumbs, thumbsLocais, pastaThumbs, varrer, coletarTema, segundos };
