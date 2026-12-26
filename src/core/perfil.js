'use strict';

const fs = require('node:fs');
const path = require('node:path');

const store = require('./store/base');

/**
 * O perfil do canal: tudo que muda de uma pessoa para outra mora aqui, e não no código.
 *
 * O app vem cru. Quem usa preenche o perfil em Configurar (ou por `npm run cli -- perfil …`), e ele
 * vale para os textos dos agentes, as hashtags, os nichos das referências e a marca no fim do Short.
 * Os textos longos (a bíblia, o guia de estilo e a lista de episódios) ficam em `<dados>/canal/`,
 * fora do repositório: contam a história do canal e nunca vão para o git.
 */

const VAZIO = Object.freeze({
  canal: '', // o nome do canal
  criador: '', // o nome de quem grava, como aparece na tela
  assunto: '', // do que o canal fala, numa linha
  arroba: '', // o @ do perfil
  site: '',
  cor: '#ee2b37', // a cor da marca no vídeo curto
  corLegenda: '#ffffff', // a palavra falada na legenda (branca: sem destaque)
  logo: '', // nome do arquivo em <motor>/public/canal/
  hashtagSerie: '', // vai em todo vídeo
  hashtags: [], // as do nicho, para o texto inicial do post
  sementes: [], // os termos de onde a medição de hashtags parte
  nichos: [], // [{ id, nome, buscas: [], fora: [], }] para as Referências
  termos: [], // palavras que um vídeo precisa ter para contar como referência
});

// o que o texto dos agentes diz enquanto a pessoa não preenche
const PADRAO = { canal: 'o canal', criador: 'a pessoa do canal', assunto: 'o assunto do canal', arroba: 'o perfil do canal', site: 'o site do canal', hashtagSerie: 'a hashtag da série' };

const lista = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,\n]/)).map((x) => String(x).trim()).filter(Boolean);
const HASHTAG = /^#[\p{L}\p{N}_]+$/u;
const comCerquilha = (h) => (h.startsWith('#') ? h : `#${h}`);

const ler = (base) => ({ ...VAZIO, ...(base?.perfil || {}) });
const preenchido = (base) => { const p = ler(base); return !!(p.canal && p.criador && p.assunto); };

/** Um id curto e estável a partir do nome do nicho. */
const idDe = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'nicho';

/** Confere e grava os campos recebidos; os outros ficam como estão. */
function definir(base, campos = {}) {
  const p = ler(base);
  for (const [k, v] of Object.entries(campos)) {
    if (!(k in VAZIO)) throw new Error(`o perfil não tem o campo "${k}": são ${Object.keys(VAZIO).join(', ')}`);
    if (k === 'cor' || k === 'corLegenda') {
      if (!/^#[0-9a-f]{6}$/i.test(String(v))) throw new Error('a cor é um hexadecimal de seis dígitos, como #ee2b37');
      p[k] = String(v).toLowerCase();
    } else if (k === 'hashtagSerie' || k === 'hashtags') {
      const hs = lista(v).map(comCerquilha);
      const ruim = hs.find((h) => !HASHTAG.test(h));
      if (ruim) throw new Error(`"${ruim}" não é uma hashtag: só letras, números e _`);
      p[k] = k === 'hashtags' ? hs : hs[0] || '';
    } else if (k === 'logo') {
      // só o nome: o arquivo mora em <motor>/public/canal/, e a tela não escolhe caminho
      if (v && !/^[\w. -]+\.(svg|png|webp)$/i.test(String(v))) throw new Error('a logo é o nome de um arquivo .svg, .png ou .webp dentro de public/canal/ do motor');
      p[k] = String(v || '').trim();
    } else if (k === 'nichos') {
      if (!Array.isArray(v)) throw new Error('"nichos" é uma lista de { nome, buscas, fora }');
      const usados = new Set();
      p.nichos = v.map((n) => {
        const nome = String(n?.nome || '').trim();
        const buscas = lista(n?.buscas);
        if (!nome || !buscas.length) throw new Error('cada nicho precisa de "nome" e de pelo menos uma busca');
        let id = idDe(n.id || nome);
        for (let i = 2; usados.has(id); i++) id = `${idDe(n.id || nome)}-${i}`;
        usados.add(id);
        return { id, nome, buscas, fora: lista(n.fora) };
      });
    } else if (Array.isArray(VAZIO[k])) p[k] = lista(v);
    else p[k] = String(v ?? '').trim();
  }
  base.perfil = p;
  return p;
}

/** Troca {{canal}}, {{criador}}… num texto. Campo vazio vira a palavra genérica. */
function preencher(texto, p) {
  return String(texto).replace(/\{\{(\w+)\}\}/g, (tudo, k) => {
    if (!(k in PADRAO)) return tudo;
    return String(p?.[k] || PADRAO[k]);
  });
}

const PASTA_DOS_AGENTES = path.join(__dirname, '..', 'agentes', 'canal');
/** Os textos que a pessoa escreve sobre o canal dela. O do repositório é só o modelo em branco. */
const TEXTOS = ['biblia.md', 'estilo.md', 'episodios.md'];
const arquivoDoTexto = (nome) => path.join(store.diretorioDados(), 'canal', nome);

/** Um texto do canal: o da pessoa, se existir; senão, o modelo do repositório. */
function texto(nome) {
  const meu = TEXTOS.includes(nome) ? arquivoDoTexto(nome) : null;
  const arq = meu && fs.existsSync(meu) ? meu : path.join(PASTA_DOS_AGENTES, nome);
  return preencher(fs.readFileSync(arq, 'utf8'), ler(store.carregar()));
}

/** Copia os modelos em branco para a pasta de dados. Nunca passa por cima do que já existe. */
function criarTextos() {
  return TEXTOS.map((nome) => {
    const arq = arquivoDoTexto(nome);
    const criado = !fs.existsSync(arq);
    if (criado) {
      fs.mkdirSync(path.dirname(arq), { recursive: true });
      fs.copyFileSync(path.join(PASTA_DOS_AGENTES, nome), arq);
    }
    return { nome, arquivo: arq, criado };
  });
}

/** Os nichos das Referências: os do perfil ou, sem eles, um só, a partir do assunto. */
function nichos(base) {
  const p = ler(base);
  if (p.nichos.length) return p.nichos;
  return p.assunto ? [{ id: 'canal', nome: p.assunto.slice(0, 40), buscas: [p.assunto], fora: [] }] : [];
}

/** O que o motor desenha com a cara do canal, e os sons que existem na pasta dele. */
function marca(base, dirMotor) {
  const p = ler(base);
  const publico = path.join(dirMotor, 'public');
  const logo = p.logo && fs.existsSync(path.join(publico, 'canal', p.logo)) ? `canal/${p.logo}` : '';
  const pastaSons = path.join(publico, 'sons');
  const sons = fs.existsSync(pastaSons) ? fs.readdirSync(pastaSons).filter((f) => /\.wav$/i.test(f)).map((f) => f.replace(/\.wav$/i, '')).sort() : [];
  return { marca: { nome: p.canal, arroba: p.arroba, site: p.site, cor: p.cor, corLegenda: p.corLegenda, logo }, sons };
}

module.exports = { VAZIO, TEXTOS, ler, preenchido, definir, preencher, texto, arquivoDoTexto, criarTextos, nichos, marca, PASTA_DOS_AGENTES };
