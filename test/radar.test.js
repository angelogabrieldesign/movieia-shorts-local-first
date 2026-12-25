'use strict';

/**
 * O Radar. YouTube e claude falsos. O que se protege: fora da curva = views ÷ inscritos (canal pequeno
 * conta como 1.000); português separado do resto; Brasil × Mundo e longo × curto em prateleiras;
 * análise que cita vídeo ou canal fora dos dados não passa; número inventado não passa; o link do
 * canal sai do id, não do texto do agente.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const radar = require('../src/core/radar');

const json = (j) => ({ ok: true, json: async () => j });
function youtubeFalso(videos, canais) {
  return async (url) => {
    if (url.includes('/search?')) return json({ items: videos.map((v) => ({ id: { videoId: v.id } })) });
    if (url.includes('/videos?')) return json({ items: videos });
    return json({ items: canais });
  };
}
const v = (id, { views, canal, titulo = 'Quanto eu lucrei com restauração', lang, dur = 'PT10M' }) => ({ id, snippet: { title: titulo, channelId: canal, publishedAt: '2026-09-06T00:00:00Z', defaultAudioLanguage: lang, thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hq.jpg` } } }, statistics: { viewCount: String(views), likeCount: '100', commentCount: '10' }, contentDetails: { duration: dur } });

test('fora da curva = views ÷ inscritos; canal minúsculo conta como 1.000', async () => {
  const buscar = youtubeFalso([v('a', { views: 100000, canal: 'C1', lang: 'pt' }), v('b', { views: 200000, canal: 'C2', lang: 'pt' }), v('c', { views: 50000, canal: 'C3', lang: 'pt' })],
    [{ id: 'C1', statistics: { subscriberCount: '5000' } }, { id: 'C2', statistics: { subscriberCount: '2000000' } }, { id: 'C3', statistics: { subscriberCount: '10' } }]);
  const r = await radar.coletar(['x'], { chave: 'AIza', buscar, agora: Date.parse('2026-10-06') });
  const por = Object.fromEntries(r.map((x) => [x.id, x.foraDaCurva]));
  assert.deepEqual(por, { a: 20, b: 0.1, c: 50 });
  assert.equal(radar.melhores(r, 1)[0].id, 'c');
  assert.equal(r[0].viewsPorDia, Math.round(100000 / 30));
});

test('idioma: o metadado manda; sem ele, o título decide', () => {
  assert.equal(radar.idiomaDe({ defaultAudioLanguage: 'pt-BR' }), 'pt');
  assert.equal(radar.idiomaDe({ defaultAudioLanguage: 'en' }), 'outro');
  assert.equal(radar.idiomaDe({ title: 'Quanto eu lucrei com restauração' }), 'pt');
  assert.equal(radar.idiomaDe({ title: 'I built a folding table' }), 'outro');
});

test('prateleiras: Brasil × Mundo, longo × curto', () => {
  const x = (id, idioma, formato, foraDaCurva) => ({ id, idioma, formato, foraDaCurva, viewsPorDia: 1 });
  const p = radar.prateleiras([x('1', 'pt', 'longo', 5), x('2', 'pt', 'curto', 9), x('3', 'outro', 'curto', 900), x('4', 'outro', 'longo', 3)]);
  assert.deepEqual([p.brLongo[0].id, p.brCurto[0].id, p.mundoCurto[0].id, p.mundoLongo[0].id], ['1', '2', '3', '4']);
});

test('análise que cita vídeo ou canal fora dos dados não passa; número inventado também não', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-'));
  const grupos = [{ nome: 'Marcenaria', brLongo: [{ id: 'a', titulo: 't', canal: 'Canal A', canalId: 'C1', views: 100000, foraDaCurva: 20, viewsPorDia: 3333 }], brCurto: [], mundoLongo: [], mundoCurto: [] }];
  const bom = { resumo: 'Lucro com restauração rende 20×.', temas: [{ tema: 'lucro', por_que: '.', ids: ['a'] }], titulos: [], thumbs: [], ideias: [], novidades: [], canais: [{ canal: 'Canal A', canalId: 'C1', por_que: '.', ids: ['a'] }] };
  const resp = (j) => ({ ok: true, texto: '```json\n' + JSON.stringify(j) + '\n```' });
  let n = 0;
  const seq = [resp({ ...bom, temas: [{ tema: 'x', ids: ['zzz'] }] }), resp({ ...bom, resumo: 'rende 999.999 views' }), resp(bom)];
  await assert.rejects(radar.analisar(grupos, { diretorioDados: dir, bin: '/f', chamar: async () => seq[n++] }), /não está nos dados|não passou/);
  n = 2;
  const j = await radar.analisar(grupos, { diretorioDados: dir, bin: '/f', chamar: async () => seq[n++] });
  assert.equal(j.canais[0].link, 'https://www.youtube.com/channel/C1', 'o link sai do id');
  const canalFalso = { ...bom, canais: [{ canal: 'Inventado', canalId: 'UCx', por_que: '.' }] };
  assert.match(radar.validarAnalise(canalFalso, new Set(['a']), { canais: new Set(['C1']) }).join(), /Inventado" não está nos dados/);
});

// ── texto curto + referência de fora + por nicho ──

test('texto gigante é recusado na fonte: resumo, manchete e apoio têm limite', () => {
  const ids = new Set(['a']);
  const ok = { resumo: 'curto', ideias: [{ ideia: 'manchete', como: 'uma frase', nicho: 'ia', ids: ['a'] }], titulos: [{ padrao: 'pergunta com dinheiro', modelo: 'Quanto sobrou? 🤖', exemplos: ['a'] }] };
  assert.deepEqual(radar.validarAnalise(ok, ids, { nichos: new Set(['ia']) }), []);
  assert.match(radar.validarAnalise({ ...ok, resumo: 'x'.repeat(radar.LIMITE.resumo + 1) }, ids).join(), /resumo.*máximo/);
  assert.match(radar.validarAnalise({ ...ok, ideias: [{ ideia: 'x'.repeat(radar.LIMITE.cabeca + 1), nicho: 'ia' }] }, ids).join(), /ideia 1: "ideia".*máximo/);
  assert.match(radar.validarAnalise({ ...ok, titulos: [{ padrao: 'p', modelo: 'x'.repeat(radar.LIMITE.apoio + 1) }] }, ids).join(), /"modelo".*máximo/);
});

test('ideia e novidade dizem o nicho — é por ele que a tela filtra', () => {
  const j = { resumo: 'r', ideias: [{ ideia: 'i', nicho: 'culinária' }], novidades: [{ novidade: 'n' }] };
  const f = radar.validarAnalise(j, new Set(), { nichos: new Set(['ia', 'design']) }).join();
  assert.match(f, /ideia 1: "nicho"/);
  assert.match(f, /novidade 1: "nicho"/);
  assert.deepEqual(radar.validarAnalise(j, new Set()), [], 'avaliação de tema não tem nicho');
});

test('a referência de fora é buscada em inglês, na região dos EUA; a do Brasil continua em português', async () => {
  const urls = [];
  const buscar = async (url) => { urls.push(String(url)); return json({ items: [] }); };
  await radar.coletar(['claude code'], { chave: 'k', buscar, mundo: true });
  await radar.coletar(['claude code'], { chave: 'k', buscar });
  const [fora, br] = urls.filter((u) => u.includes('/search?')).map((u) => new URL(u).searchParams);
  assert.equal(fora.get('regionCode'), 'US');
  assert.equal(fora.get('relevanceLanguage'), 'en');
  assert.equal(br.get('regionCode'), 'BR');
  assert.equal(br.get('relevanceLanguage'), 'pt');
});

test('nichos: os do perfil; sem eles, um só a partir do assunto; sem assunto, diz o que falta', async () => {
  const perfil = require('../src/core/perfil');
  assert.deepEqual(perfil.nichos({}), []);
  assert.deepEqual(perfil.nichos({ perfil: { assunto: 'marcenaria' } }), [{ id: 'canal', nome: 'marcenaria', buscas: ['marcenaria'], fora: [] }]);
  await assert.rejects(radar.varrer({ youtubeChave: 'k' }, {}), /do que o canal fala/);
  assert.equal(radar.custo([{ buscas: ['a', 'b', 'c'], fora: ['d'] }]), 600);
});

test('a coleta sobrevive à falha: análise quebrou (ou a cota acabou) → a tentativa seguinte não busca de novo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-'));
  let base = { youtubeChave: 'k', perfil: { nichos: [{ id: 'ia', nome: 'IA', buscas: ['claude'], fora: [] }, { id: 'design', nome: 'Design', buscas: ['design ia'], fora: [] }] } };
  const store = { carregar: () => JSON.parse(JSON.stringify(base)), salvar: (b) => { base = JSON.parse(JSON.stringify(b)); } };
  let buscas = 0;
  let cota = 3; // acaba no meio do segundo nicho
  const yt = youtubeFalso([v('a', { views: 90000, canal: 'c1', lang: 'pt' })], [{ id: 'c1', snippet: { title: 'Canal' }, statistics: { subscriberCount: '2000' } }]);
  const buscar = async (url) => {
    if (String(url).includes('/search?')) { buscas++; if (--cota < 0) return { ok: false, json: async () => ({ error: { message: 'Quota exceeded for quota metric' } }) }; }
    if (String(url).startsWith('https://i.ytimg.com')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
    return yt(String(url));
  };
  const agora = Date.parse('2026-10-07T12:00:00Z');
  await assert.rejects(radar.atualizarEGravar(store, { diretorioDados: dir, buscar, agora, bin: 'x', chamar: async () => ({ ok: false, motivo: 'limite' }) }), /cota de buscas do YouTube.*guardado/);
  assert.deepEqual(base.canal.radarColeta.nichos.map((n) => n.id), ['ia'], 'o nicho que terminou ficou no disco');
  assert.equal(base.canal.radar, undefined);

  // a cota voltou, mas agora é a análise que falha: os dois nichos ficam guardados
  cota = 99; buscas = 0;
  await assert.rejects(radar.atualizarEGravar(store, { diretorioDados: dir, buscar, agora: agora + 3600e3, bin: 'x', chamar: async () => ({ ok: false, motivo: 'limite' }) }), /o Radar falhou/);
  assert.equal(buscas, 2, 'só o nicho que faltava foi buscado (1 geral + 1 de longos)');
  assert.deepEqual(base.canal.radarColeta.nichos.map((n) => n.id), ['ia', 'design']);

  // terceira: a análise passa sem NENHUMA busca, e a coleta guardada some
  buscas = 0;
  const resposta = '```json\n{"resumo":"r","temas":[],"titulos":[],"thumbs":[],"ideias":[],"novidades":[],"canais":[]}\n```';
  const r = await radar.atualizarEGravar(store, { diretorioDados: dir, buscar, agora: agora + 7200e3, bin: 'x', chamar: async () => ({ ok: true, texto: resposta }) });
  assert.equal(buscas, 0);
  assert.equal(r.nichos.length, 2);
  assert.equal(base.canal.radar.analise.resumo, 'r');
  assert.equal(base.canal.radarColeta, undefined);

  // e coleta velha (mais de 12 h) não vale
  base.canal.radarColeta = { emMs: agora, nichos: r.nichos };
  assert.equal(radar.coletaFresca(base, agora + 13 * 3600e3).length, 0);
});

test('só entra vídeo que fala do assunto: vale um dos termos do perfil no título, nas tags ou na descrição', async () => {
  const termos = ['marcenaria', 'móvel', 'woodworking'];
  assert.equal(radar.doAssunto({ title: 'Meu primeiro MOVEL de pinus' }, termos), true, 'sem acento e em caixa alta também conta');
  assert.equal(radar.doAssunto({ title: 'Fiz uma mesa', tags: ['marcenaria'] }, termos), true);
  assert.equal(radar.doAssunto({ title: 'Fiz uma mesa', description: 'woodworking for beginners' }, termos), true);
  assert.equal(radar.doAssunto({ title: 'Desenho para colorir' }, termos), false);
  assert.equal(radar.doAssunto({ title: 'Desenho para colorir' }, []), true, 'sem termos, vale tudo que a busca trouxe');
  assert.equal(radar.doAssunto({ title: 'ligue 11999990000 marcenaria' }, termos), false, 'anúncio com telefone');
  assert.equal(radar.doAssunto({ title: `ligue (${['11', '99999-0000'].join(') ')} sobre marcenaria` }, termos), false, 'telefone formatado também não é referência');
  assert.equal(radar.doAssunto({ title: 'Marcenaria: comparativo 2025 2026' }, termos), true, 'dois anos seguidos não são telefone');

  const yt = youtubeFalso([v('a', { views: 90000, canal: 'c1', lang: 'pt', titulo: 'Marcenaria do zero' }), v('b', { views: 900000, canal: 'c1', lang: 'pt', titulo: 'Desenho para colorir' })], [{ id: 'c1', snippet: { title: 'Canal' }, statistics: { subscriberCount: '2000' } }]);
  const r = await radar.coletar(['x'], { chave: 'k', buscar: yt, termos });
  assert.deepEqual(r.map((x) => x.id), ['a'], 'o fora do assunto tinha 10x mais views e mesmo assim não entra');
});
