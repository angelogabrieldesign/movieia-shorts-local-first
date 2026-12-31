'use strict';

const fs = require('node:fs');

const google = require('./google');
const material = require('./material');
const tempo = require('./tempo');
const entregas = require('./entregas');

/**
 * O episódio como unidade: cada um (V1, V2…) junta título, pasta do Drive, pauta, roteiro,
 * títulos/thumb, hashtags, análise do editado e Shorts. A ETAPA é deduzida do que existe, e ninguém
 * precisa marcar nada: pauta → roteiro → gravado → editado → publicado. Os vídeos no ar (para a
 * etapa "publicado") vêm do retrato do YouTube, quando ele é entregue (ver entregas.js).
 *
 * Com o título definido, o app cria a pasta do vídeo no Drive, com a numeração, o título e uma
 * "1. Editado!" dentro.
 *
 * A escrita no Drive faz DUAS coisas e só: criar pasta e renomear pasta. O envio do Short pronto mora
 * em `envio.js`. Não há chamada de apagar nem de mover neste arquivo, e um teste confere isso lendo
 * o código.
 */

const ETAPAS = ['ideia', 'pauta', 'roteiro', 'gravado', 'editado', 'publicado'];
const API = 'https://www.googleapis.com/drive/v3';
const PASTA = 'application/vnd.google-apps.folder';
const ESCOPO_ESCRITA = 'https://www.googleapis.com/auth/drive';

const garantir = (base) => {
  base.canal = base.canal && typeof base.canal === 'object' ? base.canal : {};
  if (!base.canal.episodios || typeof base.canal.episodios !== 'object') base.canal.episodios = {};
  return base.canal.episodios;
};

function chave(ep) {
  const m = /^v?(\d{1,3})$/i.exec(String(ep || '').trim());
  if (!m) throw new Error('diga o episódio assim: V4');
  return `V${Number(m[1])}`;
}

/** O nome da pasta no padrão do canal: "4. TÍTULO SEM EMOJI". */
function nomeDaPasta(ep, titulo) {
  const limpo = String(titulo || '')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, '')
    .replace(/[\\/:*?"<>|]/g, ' ') // o Drive aceita, mas o Windows não: a pasta pode ser baixada num PC
    .replace(/\s+/g, ' ')
    .trim();
  if (!limpo) throw new Error('o episódio precisa de um título para a pasta');
  return `${Number(chave(ep).slice(1))}. ${limpo}`;
}

const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** As pastas de episódio que já existem no índice do Drive: "Youtube / N. Título". */
function pastasNoDrive(base) {
  const saida = {};
  for (const i of base.canalDrive?.indice?.itens || []) {
    const partes = String(i.pasta || '').split(' / ');
    const k = partes.findIndex((p) => /youtube/i.test(p));
    const nome = k >= 0 ? partes[k + 1] : null;
    const m = nome && /^0*(\d{1,3})\.\s*(.*)$/.exec(nome);
    if (!m) continue;
    const ep = `V${Number(m[1])}`;
    saida[ep] = saida[ep] || { nome, titulo: m[2].trim(), takes: 0, editado: false, capa: null };
    if (i.tipo === 'video') {
      // a capa do episódio na tela: um quadro do editado, ou do primeiro take enquanto ele não existe
      if (/^1\.\s*editado!?$/i.test(partes[k + 2] || '')) { if (!saida[ep].editado) saida[ep].capa = i.id; saida[ep].editado = true; }
      else if (partes.length === k + 2) { saida[ep].takes++; saida[ep].capa = saida[ep].capa || i.id; }
    }
  }
  return saida;
}

/**
 * Todos os episódios, com a etapa deduzida. Junta o que a pessoa definiu (título, pasta) com o que o
 * app já sabe: pastas do Drive, pautas, roteiros, títulos, hashtags, análises, Shorts, YouTube.
 */
function listar(base) {
  const meus = garantir(base);
  const drive = pastasNoDrive(base);
  const c = base.canal || {};
  const pautas = c.pautas?.lista || [];
  const videos = entregas.youtube()?.videos || [];
  const todos = new Set([...Object.keys(meus), ...Object.keys(drive), ...pautas.map((p) => p.episodio).filter((e) => /^V\d+$/.test(e || '')), ...Object.keys(c.analises || {})]);
  return [...todos]
    .map((ep) => {
      const m = meus[ep] || {};
      const d = drive[ep] || null;
      const titulo = m.titulo || d?.titulo || '';
      const pauta = pautas.find((p) => p.id === m.pautaId) || pautas.filter((p) => p.episodio === ep).pop() || null;
      // roteiro e títulos pelo EPISÓDIO, não só pela pauta de agora: uma rodada nova de pautas troca
      // os ids, e o roteiro ficaria "sumido", preso à pauta antiga
      const doEp = (mapa) => Object.entries(mapa || {}).filter(([id, v]) => (pauta && id === pauta.id) || v.episodio === ep || v.pauta?.episodio === ep).sort((a, b) => String(a[1].em).localeCompare(String(b[1].em))).pop();
      const roteiro = doEp(c.roteiros)?.[1] || null;
      const idTitulos = pauta && c.titulos?.[pauta.id] ? pauta.id : doEp(c.roteiros)?.[0];
      const tit = idTitulos ? c.titulos?.[idTitulos] : null;
      const noAr = titulo ? videos.find((v) => normal(v.titulo) === normal(titulo) || (normal(titulo).length > 12 && normal(v.titulo).includes(normal(titulo)))) : null;
      const etapa = noAr ? 'publicado' : d?.editado ? 'editado' : d?.takes ? 'gravado' : roteiro ? 'roteiro' : pauta ? 'pauta' : 'ideia';
      return {
        episodio: ep,
        numero: Number(ep.slice(1)),
        titulo,
        etapa,
        // pasta recém-criada está vazia, e o índice só conhece pasta que tem arquivo: vale o registro
        pasta: d ? { nome: d.nome, takes: d.takes, editado: d.editado } : m.pastaId ? { nome: m.pastaNome || '', takes: 0, editado: false } : null,
        capa: d?.capa || null,
        // a pasta existe mas o nome não bate com o título de agora: oferecer renomear
        pastaDesatualizada: !!(m.titulo && (d || m.pastaId) && normal(m.pastaNome || d?.nome) !== normal(nomeDaPasta(ep, m.titulo))),
        pastaId: m.pastaId || null,
        pastaLink: m.pastaLink || null,
        pauta: pauta ? { id: pauta.id, titulo: pauta.titulo_provisorio, pergunta: pauta.pergunta } : null,
        temRoteiro: !!roteiro,
        titulos: tit ? tit.titulos.map((t) => t.texto) : [],
        thumbs: tit ? tit.thumbs.map((t) => t.texto) : [],
        pautaDoRoteiro: doEp(c.roteiros)?.[0] || null,
        hashtags: (pauta && c.busca?.[pauta.id]?.hashtags) || m.hashtags || [],
        thumb: m.thumb || '',
        analisado: !!c.analises?.[ep],
        shorts: Object.values(c.shorts || {}).filter((s) => (pauta && s.pautaId === pauta.id) || (c.analises?.[ep]?.fonte?.id && s.take?.id === c.analises[ep].fonte.id)).length,
        video: noAr ? { views: noAr.views, link: noAr.link } : null,
        conversa: (c.conversas?.[ep]?.mensagens.length || 0) / 2 | 0,
      };
    })
    .sort((a, b) => b.numero - a.numero);
}

/** O próximo número de episódio: um depois do maior que existe. */
const proximo = (base) => `V${Math.max(0, ...listar(base).map((e) => e.numero)) + 1}`;

function definir(base, ep, campos, { em = tempo.agora() } = {}) {
  const k = chave(ep);
  const e = (garantir(base)[k] = garantir(base)[k] || { criadoEm: em });
  if (campos.titulo !== undefined) {
    const t = String(campos.titulo).trim();
    if (!t) throw new Error('o título não pode ficar vazio');
    e.titulo = t;
  }
  if (campos.thumb !== undefined) e.thumb = String(campos.thumb).trim();
  if (campos.pautaId !== undefined) e.pautaId = campos.pautaId || null;
  if (Array.isArray(campos.hashtags)) e.hashtags = campos.hashtags.map((h) => String(h).trim()).filter(Boolean);
  e.mudadoEm = em;
  return e;
}

// ── a pasta no Drive (escrita: só criar e renomear pasta) ──────────────────────────────

/** A conexão do Drive do canal já tem permissão de escrita? (a antiga é só leitura) */
function podeEscrever(diretorioDados) {
  const d = google.ler(diretorioDados, material.NOME);
  return !!d?.refreshToken && String(d.escopo || '').split(/\s+/).includes(ESCOPO_ESCRITA);
}

// Um cliente do Drive só no app: o do envio.
const { clienteDrive } = require('./envio');

/**
 * Cria (ou renomeia) a pasta do episódio em "Youtube", com a "1. Editado!" dentro. Nunca cria uma
 * segunda: se já existe pasta com o número do episódio, renomeia essa.
 */
async function criarPasta(base, ep, { diretorioDados, buscar, token } = {}) {
  const k = chave(ep);
  const e = listar(base).find((x) => x.episodio === k);
  const titulo = garantir(base)[k]?.titulo || e?.titulo;
  // o título é o nome da pasta no Drive: sem ele não há pasta. A mensagem diz onde escrever
  if (!titulo) throw new Error(`o ${k} ainda não tem título: escreva em Central → Episódios, no campo do ${k} (ele vira o nome da pasta no Drive)`);
  const raiz = base.canalDrive?.pastaId;
  if (!raiz) throw new Error('falta a pasta do canal no Drive: drive pasta <link>');
  const drive = clienteDrive({ diretorioDados, ...(buscar ? { buscar } : {}), ...(token ? { token } : {}) });
  const youtube = (await drive.filhas(raiz)).find((f) => /youtube/i.test(f.name));
  if (!youtube) throw new Error('não achei uma pasta com "Youtube" no nome dentro da pasta do canal');
  const nome = nomeDaPasta(k, titulo);
  const n = Number(k.slice(1));
  const existente = (await drive.filhas(youtube.id)).find((f) => new RegExp(`^0*${n}\\.(\\s|$)`).test(f.name));
  let id;
  let feito;
  if (existente) {
    id = existente.id;
    if (existente.name !== nome) {
      await drive.renomear(id, nome);
      feito = 'renomeada';
    } else feito = 'já existia';
  } else {
    id = (await drive.pasta(nome, youtube.id)).id;
    feito = 'criada';
  }
  await drive.pasta('1. Editado!', id);
  const reg = (garantir(base)[k] = garantir(base)[k] || { criadoEm: tempo.agora() });
  reg.titulo = reg.titulo || titulo;
  reg.pastaId = id;
  reg.pastaNome = nome;
  reg.pastaLink = `https://drive.google.com/drive/folders/${id}`;
  return { episodio: k, nome, id, link: reg.pastaLink, feito };
}

// O envio do Short pronto mora em `envio.js`, que grava o .mp4 e o .post.json.
const { episodioDoShort, shortNoDrive } = require('./envio');

/** O que o Diretor recebe: onde cada episódio está, sem os detalhes. */
const resumo = (base) => listar(base).map((e) => ({ episodio: e.episodio, titulo: e.titulo, etapa: e.etapa, temPasta: !!e.pasta, temRoteiro: e.temRoteiro, analisado: e.analisado, shorts: e.shorts, views: e.video?.views }));

module.exports = { episodioDoShort, shortNoDrive, resumo, ETAPAS, ESCOPO_ESCRITA, garantir, chave, nomeDaPasta, pastasNoDrive, listar, proximo, definir, podeEscrever, clienteDrive, criarPasta };
