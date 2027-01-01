'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shorts = require('./shorts');
const falas = require('./falas');
const audioRemoto = require('./audio-remoto');

/**
 * O editor do episódio longo: os takes brutos do episódio NA ORDEM em que foram gravados, e o que é
 * dito em cada um PALAVRA POR PALAVRA, com os silêncios medidos no áudio. Em cima disso vêm a limpeza,
 * a revisão, a timeline, a montagem pelos agentes e as saídas (Premiere, MP4 para o CapCut).
 *
 * A ordem vem da data de gravação. O nome do arquivo da câmera traz a hora LOCAL
 * (DJI_20260314101500 = 14/03 10:15:00); o celular não (IMG_1234.MOV), e aí vale a data de modificação
 * que o Drive guarda, já em UTC. Tudo vira UTC, e câmera e celular entram numa linha só.
 *
 * As palavras moram ao lado da fala do take (`<dados>/falas/<id>.palavras.json`), fora da base,
 * pelo mesmo motivo: texto longo, e a base é regravada a cada mudança. O áudio é o que a fala já
 * guardou (`falas/<id>.aac`); sem ele, vem do Drive pelo índice do MP4, sem baixar o vídeo.
 *
 * O silêncio é medido no ÁUDIO (silencedetect do ffmpeg), não no buraco entre as palavras: o
 * whisper estica o fim de cada palavra até o começo da próxima, e a pausa some do texto.
 */

const SCRIPT = path.join(__dirname, 'transcrever-palavras.mjs');
// o que conta como silêncio para o ffmpeg: abaixo de −35 dB por pelo menos 0,25 s (pega o respiro
// entre frases e não pega a sílaba fraca)
const SILENCIO_DB = -35;
const SILENCIO_MIN_S = 0.25;
// e nunca acima de 18 dB abaixo da loudness do take (LUFS)
const ABAIXO_DA_LOUDNESS = 18;

const arquivoDasPalavras = (diretorioDados, id) => falas.arquivoDaFala(diretorioDados, id).replace(/\.json$/, '.palavras.json');

/** As palavras guardadas de um take, ou null. */
function palavrasDoTake(diretorioDados, id) {
  const arq = arquivoDasPalavras(diretorioDados, id);
  return fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : null;
}

/**
 * Os takes brutos do episódio: os da pasta dele, sem a pré-montagem (é um vídeo já montado) e sem o
 * take vazio: a câmera grava 0 s quando o botão é apertado duas vezes. A duração vem do índice do
 * Drive, e menos de 1 s é o take vazio (nem sempre é 0 exato).
 */
function takesDoLongo(base, ep) {
  return falas.takesDoEpisodio(base, ep).filter((t) => !/pr[ée]-?montagem/i.test(`${t.pasta} ${t.nome}`) && !(t.segundos < 1));
}

// as câmeras que põem a data no nome: DJI_20260314101500, PXL_20260314_101500123, VID_20260314_101500,
// IMG_20260314_101500, 20260314_101500, "2026-03-14 10.15.00"
const DATA_NO_NOME = [
  /(?:^|[^\d])(20\d\d)(\d\d)(\d\d)[_-]?(\d\d)(\d\d)(\d\d)/,
  /(20\d\d)-(\d\d)-(\d\d)[ _T](\d\d)[.:h-](\d\d)[.:m-](\d\d)/,
];

/**
 * Quando o take foi gravado, e de onde veio a data. O nome vence (é a câmera dizendo); senão a
 * data que o Drive guarda; senão nenhuma (o take vai para o fim, na ordem do nome).
 */
function dataDeGravacao(take, item = {}) {
  for (const re of DATA_NO_NOME) {
    const m = re.exec(take.nome || '');
    if (!m) continue;
    const [, a, me, d, h, mi, s] = m.map(Number);
    // o Date "conserta" 31/02 para 03/03 em silêncio: dia que não existe muda o mês, e é isso que se
    // confere
    if (new Date(Date.UTC(a, me - 1, d)).getUTCMonth() !== me - 1 || h > 23 || mi > 59 || s > 59) continue;
    const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`);
    return { em: dt.toISOString(), fonte: 'nome' };
  }
  if (item.modificado) return { em: new Date(item.modificado).toISOString(), fonte: 'drive' };
  return { em: null, fonte: null };
}

const camera = (nome) => (/^DJI_/i.test(nome) ? 'DJI' : /^IMG_\d+\.(mov|heic|mp4)$/i.test(nome) ? 'iPhone' : /^PXL_/i.test(nome) ? 'Pixel' : /^(VID|IMG)_\d{8}/i.test(nome) ? 'Android' : /gemini|sora|veo|runway/i.test(nome) ? 'IA' : 'outro');

/**
 * Os takes do episódio na ordem de gravação, com o que já foi transcrito de cada um. Com
 * `pelo: 'roteiro'` (ou a escolha guardada na revisão) e um roteiro no app, na ordem das cenas.
 */
function ordem(base, ep, { diretorioDados, pelo = base.canal?.longos?.[ep]?.ordem || 'gravacao' } = {}) {
  const itens = base.canalDrive?.indice?.itens || [];
  const takes = takesDoLongo(base, ep).map((t) => {
    const item = itens.find((i) => i.id === t.id) || {};
    const d = dataDeGravacao(t, item);
    const p = diretorioDados ? palavrasDoTake(diretorioDados, t.id) : null;
    return {
      id: t.id, nome: t.nome, pasta: t.pasta, segundos: t.segundos || 0, mb: item.mb || 0,
      gravadoEm: d.em, fonteDaData: d.fonte, camera: camera(t.nome),
      temAudio: !!diretorioDados && fs.existsSync(falas.arquivoDoAudio(diretorioDados, t.id)),
      palavras: p ? p.palavras.length : null,
    };
  });
  // sem data vai para o fim; empate (mesmo segundo) desempata pelo nome, que a câmera numera
  const chave = (t) => t.gravadoEm || '\uffff';
  const porData = takes.sort((a, b) => chave(a).localeCompare(chave(b)) || a.nome.localeCompare(b.nome, 'pt', { numeric: true }));
  const roteiro = pelo === 'roteiro' ? roteiroDoEpisodio(base, ep) : null;
  if (!roteiro || !diretorioDados) return porData;
  return porRoteiro(porData, roteiro, (t) => (palavrasDoTake(diretorioDados, t.id)?.palavras || []).map((p) => p.texto).join(' '), base.canal?.longos?.[ep]?.cenas?.porTake || null);
}

// ── a ordem pelo roteiro ─────────────────────────────────────────────
/*
 * Quando o episódio tem roteiro no app (Equipe → Roteiro), os takes podem seguir as CENAS em vez da
 * hora da gravação: é comum gravar fora de ordem (o fim antes do começo, a abertura por último). Sem
 * IA: cada take vai para a cena cuja fala mais se parece com o que ele diz, em pares de palavras
 * seguidas em comum, sobre os pares do take (a fala do roteiro é longa; o take é um pedaço dela).
 * Abaixo de 15% de pares em comum, o take não tem cena (b-roll, conversa fora do roteiro) e vai logo
 * depois do take gravado antes dele. Dentro da mesma cena, vale a hora da gravação (os retakes ficam
 * juntos, e a limpeza mantém o último).
 */
const PARECIDO_MIN = 0.15;
const PALAVRAS_VAZIAS = new Set(['que', 'pra', 'para', 'com', 'uma', 'umas', 'uns', 'por', 'mas', 'isso', 'esse', 'essa', 'aqui', 'ali', 'mais', 'muito', 'tá', 'né', 'tipo', 'então', 'aí', 'vou', 'vai', 'foi', 'tem', 'ter', 'era', 'sua', 'seu', 'meu', 'minha', 'dos', 'das', 'nos', 'nas', 'pelo', 'pela', 'não', 'sim', 'até', 'como', 'quando', 'gente', 'galera']);
const tokens = (texto) => String(texto).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !PALAVRAS_VAZIAS.has(w));
const pares = (texto) => { const t = tokens(texto); const out = new Set(); for (let i = 0; i + 1 < t.length; i++) out.add(`${t[i]} ${t[i + 1]}`); return out; };

/** A cena do roteiro que um texto mais lembra, ou null. */
function cenaDoTexto(texto, cenas) {
  const p = pares(texto);
  if (p.size < 2) return null;
  let melhor = null;
  for (const c of cenas) {
    const q = pares(c.fala || '');
    let comum = 0;
    for (const x of p) if (q.has(x)) comum++;
    const nota = comum / p.size;
    if (nota >= PARECIDO_MIN && (!melhor || nota > melhor.nota)) melhor = { n: c.n, titulo: c.titulo, nota: Math.round(nota * 100) / 100 };
  }
  return melhor;
}

/** O roteiro do episódio guardado pela Equipe, ou null. */
function roteiroDoEpisodio(base, ep) {
  return Object.values(base.canal?.roteiros || {}).find((r) => String(r.episodio).toUpperCase() === String(ep).toUpperCase() && r.cenas?.length) || null;
}

/** Reordena a lista (já na ordem de gravação) pelas cenas. Devolve a lista com a cena de cada take. */
function porRoteiro(lista, roteiro, textoDoTake, decididas = null) {
  let anterior = null;
  const comCena = lista.map((t, i) => {
    // a cena que o agente decidiu vence a conta por palavras (que só serve para quem lê o roteiro)
    const cena = decididas && t.id in decididas ? decididas[t.id] : cenaDoTexto(textoDoTake(t), roteiro.cenas);
    if (cena) anterior = cena;
    // sem cena: vai com a do take gravado antes (b-roll e conversa ficam onde aconteceram)
    return { ...t, cena: cena || null, cenaDaOrdem: cena?.n ?? anterior?.n ?? 0, posicao: i };
  });
  return comCena.sort((a, b) => a.cenaDaOrdem - b.cenaDaOrdem || a.posicao - b.posicao).map(({ cenaDaOrdem: _c, posicao: _p, ...t }) => t);
}

/**
 * Em que cena cada take entra, pelo agente `cenas` (Claude). Casar palavras não serve para quem
 * improvisa sobre o roteiro: a melhor nota por palavra fica entre 10% e 14%, espalhada por várias
 * cenas. O agente compara o ASSUNTO. A resposta fica guardada (base.canal.longos[ep].cenas) e a
 * ordem passa a ser a do roteiro; ele roda uma vez por episódio, não a cada desenho da tela.
 */
async function cenasPorIA(base, ep, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, em = new Date().toISOString() } = {}) {
  const claude = require('./claude');
  const roteiro = roteiroDoEpisodio(base, ep);
  if (!roteiro) throw new Error(`o ${ep} não tem roteiro no app (Equipe → Roteiro)`);
  if (!bin) throw new Error('não achei o Claude Code neste computador — ordenar pelo roteiro precisa dele');
  const takes = ordem(base, ep, { diretorioDados, pelo: 'gravacao' }).map((t) => ({ id: t.id, nome: t.nome, gravadoEm: t.gravadoEm, texto: (palavrasDoTake(diretorioDados, t.id)?.palavras || []).map((p) => p.texto).join(' ').slice(0, 1500) }));
  const entrada = { roteiro: roteiro.cenas.map((c) => ({ n: c.n, titulo: c.titulo, fala: String(c.fala || '').slice(0, 600) })), takes };
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'cenas.md'));
  const r = await chamar({ bin, args: claude.argumentos(agente), stdin: `${JSON.stringify(entrada)}\n\nResponda só com o bloco json.` });
  if (!r.ok) throw new Error(`o agente das cenas falhou: ${r.motivo}`);
  const j = claude.extrairJson(r.texto, ['takes']);
  const validas = new Map(roteiro.cenas.map((c) => [Number(c.n), c.titulo]));
  const cenas = {};
  for (const t of takes) {
    const x = (j.takes || []).find((y) => y.id === t.id);
    if (!x) throw new Error(`o agente não disse a cena de ${t.nome} — tente de novo`);
    const n = x.cena === null || x.cena === undefined ? null : Number(x.cena);
    if (n !== null && !validas.has(n)) throw new Error(`o agente pôs ${t.nome} numa cena que não existe (${x.cena})`);
    cenas[t.id] = n === null ? null : { n, titulo: validas.get(n), motivo: String(x.motivo || '').slice(0, 120) };
  }
  const e = doEpisodio(base, ep);
  e.cenas = { em, porTake: cenas };
  e.ordem = 'roteiro';
  return cenas;
}

/** Os silêncios do ffmpeg (silencedetect) a partir da saída de erro dele. */
function lerSilencios(stderr) {
  const lista = [];
  let inicio = null;
  for (const linha of String(stderr).split('\n')) {
    const a = /silence_start:\s*(-?[\d.]+)/.exec(linha);
    if (a) { inicio = Math.max(0, Number(a[1])); continue; }
    const b = /silence_end:\s*([\d.]+)/.exec(linha);
    if (b && inicio !== null) { lista.push({ de: Math.round(inicio * 1000) / 1000, ate: Math.round(Number(b[1]) * 1000) / 1000 }); inicio = null; }
  }
  return lista;
}

/**
 * Garante o áudio do take neste computador: o que a fala guardou, ou só a faixa de som pelo
 * índice do MP4 no Drive (sem baixar o vídeo).
 */
async function garantirAudio(take, { diretorioDados, token, tamanho, extrair = audioRemoto.extrairAudio, leitor = audioRemoto.leitorDoDrive, aoAndar = () => {} } = {}) {
  const aac = falas.arquivoDoAudio(diretorioDados, take.id);
  if (fs.existsSync(aac)) return aac;
  if (!token) throw new Error(`o áudio de ${take.nome} não está neste computador — conecte o Google para trazer do Drive`);
  fs.mkdirSync(path.dirname(aac), { recursive: true });
  aoAndar(`${take.nome}: só o áudio, pelo índice do vídeo`);
  await extrair({ ler: leitor(take.id, token), tamanho, destino: aac, aoAndar: (e) => aoAndar(`${take.nome}: ${e}`) });
  return aac;
}

/**
 * A loudness (LUFS, pelo loudnorm: o ffmpeg do projeto não tem o volumedetect) e os silêncios de
 * um áudio. O limite do silêncio acompanha o take: 18 dB abaixo da loudness dele, nunca acima de
 * −35. Com −35 fixo, o take gravado baixo vira silêncio inteiro: num mesmo episódio pode haver take a
 * −48 LUFS e take a −14.
 */
async function medirSilencios(audio, { cli, dir, rodar }) {
  const l = await rodar([cli, 'ffmpeg', '-hide_banner', '-nostats', '-i', audio, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { cwd: dir, comErros: true });
  const m = Number(/"input_i"\s*:\s*"(-?[\d.]+)"/.exec(l.erros || '')?.[1]);
  const lufs = Number.isFinite(m) ? m : null;
  const limite = lufs !== null ? Math.round(Math.min(SILENCIO_DB, lufs - ABAIXO_DA_LOUDNESS)) : SILENCIO_DB;
  const s = await rodar([cli, 'ffmpeg', '-hide_banner', '-nostats', '-i', audio, '-af', `silencedetect=noise=${limite}dB:d=${SILENCIO_MIN_S}`, '-f', 'null', '-'], { cwd: dir, comErros: true });
  return { lufs, limite, silencios: lerSilencios(s.erros) };
}

/**
 * Mede de novo os silêncios dos takes já transcritos com o limite antigo (fixo em −35 dB), sem
 * refazer o whisper: só o áudio que já está no computador. Segundos por take.
 */
async function remedirSilencios(base, ep, { diretorioDados, rodar = shorts.rodarNode, aoAndar = () => {} } = {}) {
  const { cli, dir, instalado } = shorts.estadoProjeto(base);
  if (!instalado) throw new Error('a medição usa o ffmpeg do motor de vídeo, que ainda não está instalado (tela Vídeos curtos, ou short instalar-motor)');
  let feitos = 0;
  for (const t of ordem(base, ep, { diretorioDados })) {
    const p = palavrasDoTake(diretorioDados, t.id);
    const aac = falas.arquivoDoAudio(diretorioDados, t.id);
    if (!p || p.silencioDb !== undefined || !fs.existsSync(aac)) continue;
    aoAndar(t.nome);
    Object.assign(p, await medirSilencios(aac, { cli, dir, rodar }));
    p.silencioDb = p.limite;
    delete p.limite;
    fs.writeFileSync(arquivoDasPalavras(diretorioDados, t.id), JSON.stringify(p));
    feitos++;
  }
  return feitos;
}

/** Transcreve um take palavra por palavra e mede os silêncios. Um take nunca é feito duas vezes. */
async function transcreverTake(base, take, { diretorioDados, rodar = shorts.rodarNode, aoAndar = () => {}, em = new Date().toISOString(), ...audio } = {}) {
  const ja = palavrasDoTake(diretorioDados, take.id);
  if (ja) return { ...ja, jaTinha: true };
  const { cli, dir, instalado } = shorts.estadoProjeto(base);
  if (!instalado) throw new Error('o editor usa o ffmpeg e o whisper do motor de vídeo, que ainda não está instalado (tela Vídeos curtos, ou short instalar-motor)');
  const aac = await garantirAudio(take, { diretorioDados, aoAndar, ...audio });
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-longo-'));
  try {
    const wav = path.join(pasta, 'audio.wav');
    const json = path.join(pasta, 'palavras.json');
    await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-i', aac, '-ar', '16000', '-ac', '1', wav], { cwd: dir });
    aoAndar(`${take.nome}: medindo os silêncios`);
    const { lufs, limite, silencios } = await medirSilencios(wav, { cli, dir, rodar });
    aoAndar(`${take.nome}: transcrevendo palavra por palavra (whisper)`);
    await rodar([SCRIPT, wav, json], { cwd: dir, tempoLimite: 60 * 60 * 1000 });
    const r = JSON.parse(fs.readFileSync(json, 'utf8'));
    const feito = { take: { id: take.id, nome: take.nome, segundos: take.segundos }, em, modelo: r.modelo || null, lufs, silencioDb: limite, palavras: r.palavras || [], silencios };
    fs.writeFileSync(arquivoDasPalavras(diretorioDados, take.id), JSON.stringify(feito));
    return feito;
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/** Transcreve, um por vez e na ordem de gravação, os takes do episódio que ainda não têm palavras. */
async function transcreverEpisodio(base, ep, opcoes = {}) {
  const lista = ordem(base, ep, opcoes);
  if (!lista.length) throw new Error(`o ${ep} não tem takes brutos no material do Drive`);
  const feitos = [];
  const falhas = [];
  for (const [k, t] of lista.entries()) {
    const aoAndar = (e) => (opcoes.aoAndar || (() => {}))(`${k + 1} de ${lista.length} · ${e}`);
    try {
      feitos.push(await transcreverTake(base, t, { ...opcoes, aoAndar, tamanho: Math.round(t.mb * 1048576 * 1.02) + 4096 }));
    } catch (e) {
      // um take sem áudio (b-roll de IA, arquivo fora do padrão) não para o episódio
      falhas.push({ nome: t.nome, motivo: e.message });
    }
  }
  return { feitos, falhas };
}

/**
 * A limpeza proposta do episódio: os takes na ordem, com as palavras e os silêncios, pelas regras de
 * `limpeza.js`. O take ainda sem palavras entra na conta do bruto sem corte nenhum, e a lista diz
 * quais são, para a pessoa saber que a conta não está completa.
 */
function limpar(base, ep, { diretorioDados, ...opcoes } = {}) {
  const lista = ordem(base, ep, { diretorioDados });
  if (!lista.length) throw new Error(`o ${ep} não tem takes brutos no material do Drive`);
  const takes = lista.map((t) => {
    const p = palavrasDoTake(diretorioDados, t.id);
    return { id: t.id, nome: t.nome, segundos: t.segundos, palavras: p?.palavras || [], silencios: p?.silencios || [], transcrito: !!p };
  });
  return { ...require('./limpeza').propor(takes, opcoes), semPalavras: takes.filter((t) => !t.transcrito).map((t) => t.nome) };
}

// ── a revisão ──────────────────────────────────────────────────────
/*
 * O que foi decidido na revisão mora na base, por episódio: as opções da limpeza (pausa, respiro,
 * "tipo"/"né"), os cortes desfeitos ou ligados à mão (pelo id do corte, que é take@segundo: sobrevive
 * a refazer a proposta com outra pausa, desde que o corte continue no mesmo lugar) e a aprovação.
 * Nada é apagado sem a pessoa aprovar: o XML e o MP4 só saem do que está aprovado.
 */
const garantirLongos = (base) => {
  base.canal = base.canal && typeof base.canal === 'object' ? base.canal : {};
  if (!base.canal.longos || typeof base.canal.longos !== 'object') base.canal.longos = {};
  return base.canal.longos;
};
const doEpisodio = (base, ep) => (garantirLongos(base)[ep] ||= { opcoes: {}, trocados: {}, aprovado: null });

/**
 * O que está por cima da fala (apoios e textos): também vai para o vídeo, e por isso faz parte do que foi
 * aprovado. Fica à parte da `assinatura`, que é só dos cortes e serve também às notas da montagem.
 */
const camadasDe = (e) => crypto.createHash('sha1').update(JSON.stringify([
  (e.apoios || []).map((a) => [a.id, a.fonte?.id, a.de, a.ate, a.ancora?.take, a.ancora?.t]),
  (e.textos || []).map((x) => [x.id, x.tipo, x.texto, x.de, x.ate, x.ancora?.take, x.ancora?.t]),
])).digest('hex');
// aprovação de antes de as camadas contarem: vale para os apoios e textos que estavam lá até a próxima mexida
const lembrarCamadas = (e) => { if (e.aprovado && !e.aprovado.camadas) e.aprovado.camadas = camadasDe(e); };

/** A edição como está agora: a proposta com as opções da pessoa e o que ela desfez/ligou por cima. */
function edicao(base, ep, { diretorioDados } = {}) {
  const e = garantirLongos(base)[ep] || { opcoes: {}, trocados: {}, aprovado: null };
  const r = limpar(base, ep, { diretorioDados, ...e.opcoes });
  const limpeza = require('./limpeza');
  for (const c of r.cortes) if (c.id in e.trocados) { c.ligado = e.trocados[c.id]; c.trocado = true; }
  const takes = ordem(base, ep, { diretorioDados }).map((t) => { const p = palavrasDoTake(diretorioDados, t.id); return { ...t, ...(p || { palavras: [], silencios: [] }), transcrito: !!p }; });
  // a timeline: depois da primeira mexida, a edição é a lista de pedaços; a conta e a aprovação seguem ela
  const linha = e.linha || null;
  const contaDaLinha = linha ? { fica: Math.round(linha.reduce((t, p) => t + (p.ate - p.de), 0) * 1000) / 1000 } : {};
  // a edição mudou depois de aprovada: a aprovação vale para os cortes daquela hora, não para estes
  const assinatura = JSON.stringify(linha ? linha.map((p) => [p.take, p.de, p.ate]) : r.cortes.filter((c) => c.ligado).map((c) => [c.take, c.de, c.ate]));
  const camadas = camadasDe(e);
  const vale = !!e.aprovado && e.aprovado.assinatura === assinatura && (!e.aprovado.camadas || e.aprovado.camadas === camadas);
  const res = {
    linha, podeDesfazer: !!(e.historico && e.historico.length), apoiosGuardados: e.apoios || [],
    // os pedaços da timeline: a lista guardada ou, antes da primeira mexida, a proposta com ids s0, s1…
    pedacos: require('./linha').posicoes(linha || require('./linha').materializar(require('./premiere').segmentos({ takes, cortes: r.cortes }))),
    ep, opcoes: r.opcoes, cortes: r.cortes, semPalavras: r.semPalavras, ordem: e.ordem || 'gravacao', temRoteiro: !!roteiroDoEpisodio(base, ep),
    // o agente já disse as cenas: na ordem da gravação os takes vêm sem elas, e a tela chamava o agente de novo
    temCenas: !!e.cenas?.porTake,
    ...limpeza.conta(takes, r.cortes),
    ...contaDaLinha,
    // o loop do whisper vai marcado como ruído (a tela mostra apagado), e o take sem fala, como tal
    takes: takes.map((t) => {
      const palavras = t.palavras || [];
      const ruido = limpeza.indicesDeLoop(palavras);
      return { id: t.id, nome: t.nome, segundos: t.segundos, camera: t.camera, gravadoEm: t.gravadoEm, cena: t.cena || null, temAudio: t.temAudio, temLeve: fs.existsSync(arquivoDoLeve(diretorioDados, t.id)), transcrito: t.transcrito, palavras: palavras.map((p, i) => (ruido.has(i) ? { ...p, ruido: true } : p)), semFala: t.transcrito && palavras.length - ruido.size < limpeza.SEM_FALA_MIN };
    }),
    aprovado: vale ? e.aprovado : null,
    aprovadoAntes: e.aprovado && !vale ? e.aprovado.em : null,
    assinatura, camadas,
  };
  /*
   * A lista de pedaços que quem olha está vendo, para o `mexer` conferir. Não serve a `assinatura`: ela é
   * da aprovação e só conta os cortes, e a ordem dos takes ou um take novo trocam os pedaços de lugar
   * sem mudar corte nenhum.
   */
  res.vista = crypto.createHash('sha1').update(JSON.stringify(res.pedacos.map((p) => [p.id, p.take, p.de, p.ate]))).digest('hex');
  // os apoios no lugar de agora da timeline
  res.apoios = apoiosNaTimeline(res.apoiosGuardados, res.pedacos).map((x) => ({ ...x, temLeve: fs.existsSync(arquivoDoLeve(diretorioDados, x.fonte.id)) }));
  // o acabamento: os textos no lugar de agora e o zoom de cada pedaço
  res.textos = apoiosNaTimeline(e.textos || [], res.pedacos);
  res.zoomLigado = !e.semZoom;
  const zooms = e.semZoom ? [] : zoomDosPedacos(res.pedacos, res.apoios);
  res.pedacos = res.pedacos.map((p, k) => ({ ...p, zoom: !!zooms[k] }));
  return res;
}

/** Desfaz (ou liga de novo) um corte. Voltar ao que a proposta dizia apaga a troca. */
function alternar(base, ep, id, { diretorioDados } = {}) {
  const c = limpar(base, ep, { diretorioDados, ...doEpisodio(base, ep).opcoes }).cortes.find((x) => x.id === id);
  if (!c) throw new Error('esse corte não está mais na proposta (a pausa ou o respiro mudaram)');
  const e = doEpisodio(base, ep);
  const agora = id in e.trocados ? e.trocados[id] : c.ligado;
  if (!agora === c.ligado) delete e.trocados[id];
  else e.trocados[id] = !agora;
  return !agora;
}

/** Liga ou desliga todos os cortes de um motivo (os filtros da tela). */
function alternarMotivo(base, ep, motivo, ligado, { diretorioDados } = {}) {
  const e = doEpisodio(base, ep);
  let n = 0;
  for (const c of limpar(base, ep, { diretorioDados, ...e.opcoes }).cortes.filter((x) => x.motivo === motivo)) {
    if (ligado === c.ligado) delete e.trocados[c.id];
    else e.trocados[c.id] = ligado;
    n++;
  }
  return n;
}

/** As opções da limpeza (pausa e respiro em segundos, "tipo"/"né"). */
function ajustar(base, ep, opcoes) {
  const e = doEpisodio(base, ep);
  for (const k of ['pausa', 'respiro']) {
    if (opcoes[k] === undefined) continue;
    const n = Number(opcoes[k]);
    if (!(n >= 0 && n <= 10)) throw new Error(`${k} é um número de segundos entre 0 e 10`);
    e.opcoes[k] = n;
  }
  if (opcoes.sugestoes !== undefined) e.opcoes.sugestoes = !!opcoes.sugestoes;
  if (opcoes.ordem !== undefined) {
    if (!['gravacao', 'roteiro'].includes(opcoes.ordem)) throw new Error('a ordem é "gravacao" ou "roteiro"');
    if (opcoes.ordem === 'roteiro' && !roteiroDoEpisodio(base, ep)) throw new Error(`o ${ep} não tem roteiro no app (Equipe → Roteiro)`);
    e.ordem = opcoes.ordem;
  }
  return e.opcoes;
}

/** A pessoa aprovou a edição: vale esta lista de cortes, e mais nenhuma. */
function aprovar(base, ep, { diretorioDados, vista, camadas, em = new Date().toISOString() } = {}) {
  const ed = edicao(base, ep, { diretorioDados });
  // um take que terminou de transcrever agora traz cortes que a tela ainda não mostrou
  if ((vista !== undefined && vista !== ed.vista) || (camadas !== undefined && camadas !== ed.camadas)) throw new Error('a edição mudou: olhe de novo antes de aprovar');
  if (ed.semPalavras.length === ed.takes.length) throw new Error('nenhum take tem palavras ainda — transcreva antes (longo V? transcrever)');
  doEpisodio(base, ep).aprovado = { em, assinatura: ed.assinatura, camadas: ed.camadas, bruto: ed.bruto, fica: ed.fica, cortes: ed.cortes.filter((c) => c.ligado).length };
  return doEpisodio(base, ep).aprovado;
}

// ── o vídeo de cada take ───────────────────────────────────────────────────────
/*
 * Tamanho, quadros por segundo e duração de cada take, para o XML do Premiere. Vêm do índice do
 * MP4 no Drive (só os bytes do índice, ~1 MB num take 4K de 50 s), e ficam guardados ao lado da fala
 * (`falas/<id>.video.json`): um take nunca é lido duas vezes.
 */
const arquivoDoVideo = (diretorioDados, id) => falas.arquivoDaFala(diretorioDados, id).replace(/\.json$/, '.video.json');
async function videoDoTake(take, { diretorioDados, token, tamanho, leitor = audioRemoto.leitorDoDrive } = {}) {
  const arq = arquivoDoVideo(diretorioDados, take.id);
  if (fs.existsSync(arq)) return JSON.parse(fs.readFileSync(arq, 'utf8'));
  if (!token) throw new Error(`o tamanho e os quadros de ${take.nome} vêm do Drive — conecte o Google`);
  const ler = leitor(take.id, token);
  const moov = await audioRemoto.acharMoov(ler, tamanho);
  if (!moov) throw new Error(`${take.nome} não tem o índice do MP4 (não é um vídeo que o app lê)`);
  const v = audioRemoto.faixaDeVideo(await ler(moov.inicio, moov.tamanho));
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.writeFileSync(arq, JSON.stringify(v));
  return v;
}

// ── a saída para o Premiere ────────────────────────────────────────────────────

/** A pasta do episódio no computador: Filmes/MovieIA/V3 no Mac, Vídeos/MovieIA/V3 no PC. */
const pastaDoEpisodio = (ep, { casa = os.homedir(), plataforma = process.platform } = {}) => path.join(casa, plataforma === 'win32' ? 'Videos' : 'Movies', 'MovieIA', ep);

/**
 * O XML do Premiere e a EDL da edição APROVADA, na pasta do episódio. Os brutos ficam (ou vão
 * ficar) em `<pasta>/brutos`, com o nome original: é para lá que o XML aponta.
 */
async function exportarPremiere(base, ep, { diretorioDados, token, pasta = null, aoAndar = () => {}, leitor } = {}) {
  const ed = edicao(base, ep, { diretorioDados });
  if (!ed.aprovado) throw new Error(ed.aprovadoAntes ? 'a edição mudou depois da aprovação — aprove de novo antes de exportar' : 'aprove a edição antes de exportar (nada sai sem você aprovar)');
  const premiere = require('./premiere');
  const destino = base.canal?.longos?.[ep]?.pasta || pasta || pastaDoEpisodio(ep);
  const brutos = path.join(destino, 'brutos');
  const itens = base.canalDrive?.indice?.itens || [];
  // os takes da fala e as fontes dos apoios, que vão na faixa V2
  const usados = [...new Set([...premiere.segmentos(ed).map((s) => s.take), ...ed.apoios.map((x) => x.fonte.id)])];
  const nomeDe = new Map(shorts.catalogo(base).map((c) => [c.id, c.nome]));
  const videos = {};
  for (const [k, id] of usados.entries()) {
    const t = ed.takes.find((x) => x.id === id) || { id, nome: nomeDe.get(id) || id };
    aoAndar(`${k + 1} de ${usados.length} · ${t.nome}: tamanho e quadros`);
    const mb = itens.find((i) => i.id === id)?.mb || 0;
    videos[id] = await videoDoTake(t, { diretorioDados, token, tamanho: Math.round(mb * 1048576 * 1.02) + 4096, ...(leitor ? { leitor } : {}) });
  }
  const titulo = `${ep} editado pelo MovieIA`;
  fs.mkdirSync(brutos, { recursive: true });
  const xml = path.join(destino, `${titulo}.xml`);
  const edl = path.join(destino, `${titulo}.edl`);
  fs.writeFileSync(xml, premiere.xml(ed, { videos, pasta: brutos, titulo }));
  fs.writeFileSync(edl, premiere.edl(ed, { videos, titulo }));
  const faltam = usados.map((id) => ed.takes.find((x) => x.id === id)?.nome || nomeDe.get(id) || id).filter((nome) => !fs.existsSync(path.join(brutos, nome)));
  const textos = gravarTextos(ed, destino, ep, premiere.taxa(Object.values(videos)[0]?.fps).real);
  return { xml, edl, brutos, pedacos: premiere.segmentos(ed).length, faltam, fica: ed.fica, textos };
}

/** Baixa os brutos do episódio para a pasta que o XML aponta (só os que faltam). */
async function baixarBrutos(base, ep, { diretorioDados, pasta = null, cliente, aoAndar = () => {} } = {}) {
  const destino = path.join(base.canal?.longos?.[ep]?.pasta || pasta || pastaDoEpisodio(ep), 'brutos');
  fs.mkdirSync(destino, { recursive: true });
  const lista = ordem(base, ep, { diretorioDados }).filter((t) => !fs.existsSync(path.join(destino, t.nome)));
  for (const [k, t] of lista.entries()) {
    aoAndar(`${k + 1} de ${lista.length} · ${t.nome} (${t.mb} MB)`);
    await cliente.baixar(t.id, path.join(destino, t.nome));
  }
  return { destino, baixados: lista.length };
}

// ── o pré-pronto em alta para o CapCut ─────────────────────────────────────────

/**
 * Exporta a edição APROVADA num MP4 (ou MOV, no ProRes) em 4K/2K, para arrastar para o editor.
 * Antes de começar: confere o disco (recusa se não cabe, e diz o que caberia) e roda a checagem de
 * privacidade nos trechos: um quadro a cada 4 s do que fica, no agente Privacidade dos Shorts; o que
 * ele achar sai borrado (meio intervalo antes e depois do quadro, com margem). Só a categoria e a
 * posição voltam: o que o agente leu não é guardado.
 */
async function exportarPrePronto(base, ep, { diretorioDados, token, alvo = '4k', codec = 'h264', privacidade = true, pasta = null, aoAndar = () => {}, bin = require('./ffmpeg').acharFfmpeg({ diretorioDados }), rodar = require('./ffmpeg').rodar, detectar = shorts.detectar, livre = null, plataforma = process.platform, leitor, previa = false, textoPng = null } = {}) {
  const exportar = require('./exportar');
  const premiere = require('./premiere');
  if (!exportar.ALVOS[alvo]) throw new Error(`a resolução é ${Object.keys(exportar.ALVOS).join(', ')}`);
  if (!exportar.CODECS[codec]) throw new Error(`o código é ${Object.keys(exportar.CODECS).join(', ')}`);
  if (!bin) throw new Error(`exportar em 2K–4K precisa do ffmpeg completo, que não está neste computador — ${require('./ffmpeg').comoInstalar(plataforma)}`);
  const ed = edicao(base, ep, { diretorioDados });
  // a prévia: para assistir antes de aprovar; o nome do arquivo diz que não é para publicar
  if (!ed.aprovado && !previa) throw new Error(ed.aprovadoAntes ? 'a edição mudou depois da aprovação — aprove de novo antes de exportar' : 'aprove a edição antes de exportar (nada sai sem você aprovar)');
  const destino = base.canal?.longos?.[ep]?.pasta || pasta || pastaDoEpisodio(ep);
  const brutos = path.join(destino, 'brutos');
  const itens = base.canalDrive?.indice?.itens || [];

  // os vídeos (tamanho, quadros, duração) e os pedaços, com o fim pela duração do arquivo
  const videos = {};
  for (const id of new Set(premiere.segmentos(ed).map((x) => x.take))) {
    const mb = itens.find((i) => i.id === id)?.mb || 0;
    videos[id] = await videoDoTake(ed.takes.find((t) => t.id === id), { diretorioDados, token, tamanho: Math.round(mb * 1048576 * 1.02) + 4096, ...(leitor ? { leitor } : {}) });
  }
  const segs = premiere.segmentos(ed).map((x) => ({ ...x, ate: Math.min(x.ate, videos[x.take].segundos || x.ate) })).filter((x) => x.ate - x.de >= premiere.MIN_PEDACO);
  const segundos = segs.reduce((t, x) => t + (x.ate - x.de), 0);
  const pesos = new Map();
  for (const x of segs) { const f = premiere.taxa(videos[x.take].fps).real; pesos.set(f, (pesos.get(f) || 0) + (x.ate - x.de)); }
  const fps = [...pesos.entries()].sort((a, b) => b[1] - a[1])[0][0];

  // o disco: os pedaços e o final existem juntos até a emenda
  const estimado = exportar.estimarMb(segundos, codec, alvo);
  const disco = exportar.cabe(estimado, livre ?? exportar.livreMb(destino));
  if (!disco.cabe) throw new Error(`não cabe: o ${exportar.CODECS[codec].nome} em ${alvo.toUpperCase()} deve ter ~${(estimado / 1024).toFixed(1)} GB e precisa de ${(disco.precisa / 1024).toFixed(1)} GB livres (há ${(disco.livre / 1024).toFixed(1)} GB). Tente HEVC ou 2K, ou libere espaço.`);

  const nomes = new Map([...shorts.catalogo(base).map((c) => [c.id, c.nome]), ...ed.takes.map((t) => [t.id, t.nome])]);
  const entrada = async (take) => {
    const local = nomes.get(take) ? path.join(brutos, nomes.get(take)) : null;
    if (local && fs.existsSync(local)) return ['-i', local];
    if (!token) throw new Error('o bruto não está no computador e o Google não está conectado');
    const chave = typeof token === 'function' ? await token() : token;
    return ['-headers', `Authorization: Bearer ${chave}\r\n`, '-i', `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(take)}?alt=media&supportsAllDrives=true`];
  };
  fs.mkdirSync(destino, { recursive: true });
  const trabalho = fs.mkdtempSync(path.join(destino, '.exportando-'));
  try {
    // a privacidade: um quadro a cada 4 s do que fica, no tempo de cada pedaço
    const censuras = new Map();
    let momentos = [];
    if (privacidade) {
      const quadros = [];
      let pos = 0;
      for (const [k, x] of segs.entries()) {
        for (let t = 0.5; t < x.ate - x.de; t += 4) {
          const arq = path.join(trabalho, `q-${k}-${t.toFixed(1)}.jpg`);
          aoAndar(`privacidade: quadro ${quadros.length + 1}`);
          await rodar(bin, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(x.de + t), ...(await entrada(x.take)), '-frames:v', '1', '-vf', 'scale=540:-2', arq]);
          if (fs.existsSync(arq)) quadros.push({ t: Math.round((pos + t) * 100) / 100, arquivo: arq, k, local: t });
        }
        pos += x.ate - x.de;
      }
      aoAndar(`privacidade: o agente está olhando ${quadros.length} quadros`);
      const achados = await detectar(quadros, trabalho);
      for (const a of achados.filter((y) => y.dados.length)) {
        const q = quadros.find((y) => Math.abs(y.t - a.t) < 0.01);
        const lista = censuras.get(q.k) || [];
        for (const d of a.dados) lista.push({ de: Math.max(0, q.local - 2), ate: q.local + 2, x: d.x - 2, y: d.y - 2, w: d.w + 4, h: d.h + 4 });
        censuras.set(q.k, lista);
        momentos.push({ t: a.t, take: nomes.get(segs[q.k].take), o_que: [...new Set(a.dados.map((d) => d.o_que))] });
      }
      for (const f of fs.readdirSync(trabalho).filter((f) => f.startsWith('q-'))) fs.rmSync(path.join(trabalho, f), { force: true }); // os quadros mostram dado: não ficam
    }
    // os apoios: o pedaço do vídeo final em que cada um cai; os com dado de cliente saem
    const posicoes = require('./linha').posicoes(segs.map((x, k) => ({ id: String(k), take: x.take, de: x.de, ate: x.ate })));
    let apoios = ed.apoios;
    const apoiosTirados = [];
    if (privacidade && apoios.length) {
      const quadrosAp = [];
      for (const [k, a] of apoios.entries()) {
        for (let t = 0.3; t < a.ate - a.de; t += 2) {
          const arq = path.join(trabalho, `q-ap-${k}-${t.toFixed(1)}.jpg`);
          await rodar(bin, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(a.de + t), ...(await entrada(a.fonte.id)), '-frames:v', '1', '-vf', 'scale=540:-2', arq]);
          if (fs.existsSync(arq)) quadrosAp.push({ t: 1000 + k * 100 + Math.round(t * 10) / 10, arquivo: arq, k });
        }
      }
      if (quadrosAp.length) {
        aoAndar(`privacidade: o agente está olhando ${quadrosAp.length} quadros dos apoios`);
        const achados = await detectar(quadrosAp, trabalho);
        const comDado = new Set(achados.filter((y) => y.dados.length).map((y) => quadrosAp.find((q) => Math.abs(q.t - y.t) < 0.01).k));
        apoios = apoios.filter((a, k) => { if (comDado.has(k)) apoiosTirados.push(a.fonte.nome); return !comDado.has(k); });
      }
      for (const f of fs.readdirSync(trabalho).filter((f) => f.startsWith('q-'))) fs.rmSync(path.join(trabalho, f), { force: true });
    }
    const apoiosDe = (x) => {
      const p = posicoes[segs.indexOf(x)];
      return apoios.filter((a) => a.ini < p.fim && a.fim > p.ini).map((a) => {
        const ini = Math.max(a.ini, p.ini);
        const fim = Math.min(a.fim, p.fim);
        return { fonte: a.fonte.id, local: ini - p.ini, dur: Math.round((fim - ini) * 1000) / 1000, srcDe: Math.round((a.de + (ini - a.ini)) * 1000) / 1000 };
      }).filter((a) => a.dur >= 0.1);
    };
    // os textos queimados (só na prévia, com `textoPng(texto, tipo, largura, altura)` → arquivo PNG):
    // na exportação de verdade eles vão no .srt, para o estilo do CapCut
    const pngs = new Map();
    if (textoPng) for (const x of ed.textos) pngs.set(x.id, await textoPng(x.texto, x.tipo, exportar.ALVOS[alvo].largura, exportar.ALVOS[alvo].altura, trabalho));
    const textosDe = (x) => {
      const p = posicoes[segs.indexOf(x)];
      return ed.textos.filter((y) => pngs.has(y.id) && y.ini < p.fim && y.fim > p.ini).map((y) => {
        const ini = Math.max(y.ini, p.ini);
        return { png: pngs.get(y.id), local: ini - p.ini, dur: Math.round((Math.min(y.fim, p.fim) - ini) * 1000) / 1000 };
      }).filter((y) => y.dur >= 0.1);
    };
    const cmds = exportar.comandos(segs, { alvo, codec, fps, censurasDe: (x) => censuras.get(segs.indexOf(x)) || [], apoiosDe, textosDe, entrada: (id) => [`__ENTRADA__${id}`], pasta: trabalho, plataforma });
    for (const [k, c] of cmds.entries()) {
      aoAndar(`exportando ${k + 1} de ${cmds.length} (${exportar.CODECS[codec].nome} ${alvo.toUpperCase()})`);
      const args = [];
      for (const a of c.args) args.push(...(a.startsWith('__ENTRADA__') ? await entrada(a.slice(11)) : [a]));
      await rodar(bin, args);
    }
    aoAndar('emendando os pedaços');
    const lista = path.join(trabalho, 'lista.txt');
    fs.writeFileSync(lista, cmds.map((c) => `file '${c.arq.replace(/'/g, "'\\''")}'`).join('\n'));
    const ext = codec === 'prores' ? 'mov' : 'mp4';
    const final = path.join(destino, previa ? `${ep} — prévia, não publicar (${alvo === '1080' ? '1080p' : alvo.toUpperCase()}).${ext}` : `${ep} pré-pronto ${alvo.toUpperCase()} ${exportar.CODECS[codec].nome}.${ext}`);
    await rodar(bin, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lista, '-c', 'copy', ...(ext === 'mp4' ? ['-movflags', '+faststart'] : []), final]);
    const textos = gravarTextos(ed, destino, ep, fps);
    return { arquivo: final, mb: Math.round(fs.statSync(final).size / 1048576), segundos: Math.round(segundos * 10) / 10, pedacos: segs.length, fps, censuras: [...censuras.values()].flat().length, momentos, apoios: apoios.length, apoiosTirados, zooms: segs.filter((x) => x.zoom).length, textos };
  } finally {
    fs.rmSync(trabalho, { recursive: true, force: true });
  }
}

// ── a timeline ─────────────────────────────────────────────────────────────────

/**
 * Uma mexida na timeline: cortar (lâmina), aparar (bordas), mover ou apagar um pedaço. Na primeira,
 * a lista nasce da proposta. A lista de antes vai para o histórico (o ⌘Z).
 *
 * `vista` é a `edicao().vista` que a tela tinha na hora da mexida. Até a primeira mexida o id do pedaço é
 * a posição (s0, s1…): se um corte foi desfeito ou uma transcrição terminou nesse meio, o mesmo id já é
 * outro pedaço, e o Delete apagava o errado. Sem `vista` (a CLI e o Diretor, que leem na hora), não confere.
 */
function mexer(base, ep, op, args = {}, { diretorioDados, vista } = {}) {
  const linha = require('./linha');
  const ed = edicao(base, ep, { diretorioDados });
  if (vista !== undefined && vista !== ed.vista) throw new Error('a edição mudou; tente de novo');
  const e = doEpisodio(base, ep);
  const atual = e.linha || linha.materializar(require('./premiere').segmentos(ed));
  if (!atual.length) throw new Error('não há pedaço nenhum na edição ainda (transcreva o episódio)');
  let nova;
  if (op === 'cortar') nova = linha.cortar(atual, args.id, args.t);
  else if (op === 'aparar') {
    const p = atual.find((x) => x.id === args.id);
    const v = p && fs.existsSync(arquivoDoVideo(diretorioDados, p.take)) ? JSON.parse(fs.readFileSync(arquivoDoVideo(diretorioDados, p.take), 'utf8')) : null;
    const duracao = v?.segundos || ed.takes.find((t) => t.id === p?.take)?.segundos || Infinity;
    nova = linha.aparar(atual, args.id, { de: args.de, ate: args.ate }, duracao);
  } else if (op === 'mover') nova = linha.mover(atual, args.id, args.para);
  else if (op === 'apagar') nova = linha.apagar(atual, args.id);
  // editar pelo texto: as palavras escolhidas saem; clicar no que saiu devolve
  else if (op === 'tirar') nova = linha.tirar(atual, args.take, args.de, args.ate);
  else if (op === 'devolver') nova = linha.devolver(atual, args.take, args.de, args.ate);
  else throw new Error(`a timeline não sabe "${op}"`);
  // a primeira mexida guarda o "antes" como a proposta (null): o ⌘Z volta para ela
  e.historico = linha.empilhar(e.historico, e.linha || null);
  e.linha = nova;
  return nova;
}

/** O ⌘Z da timeline: a lista de antes (ou de volta à proposta, se a primeira mexida foi desfeita). */
function desfazerLinha(base, ep) {
  const e = doEpisodio(base, ep);
  if (!e.historico?.length) throw new Error('nada para desfazer na timeline');
  // o "antes" da primeira mexida é null: de volta à proposta. Com os apoios, o retrato guardado é
  // { linha, apoios }
  lembrarCamadas(e);
  const antes = e.historico.pop();
  if (antes && !Array.isArray(antes)) { e.linha = antes.linha; e.apoios = antes.apoios; if (antes.textos) e.textos = antes.textos; } else e.linha = antes;
  return e.linha;
}

/** Volta à proposta da limpeza: a lista da timeline some (e o histórico junto). */
function voltarProposta(base, ep) {
  const e = doEpisodio(base, ep);
  delete e.linha;
  e.historico = [];
  return true;
}

/**
 * A onda do áudio de um take, para a timeline: 50 picos por segundo (0–255), do áudio que a fala
 * guardou. Fica ao lado da fala (falas/<id>.picos.json); um take nunca é medido duas vezes.
 */
const PICOS_POR_S = 50;
const arquivoDosPicos = (diretorioDados, id) => falas.arquivoDaFala(diretorioDados, id).replace(/\.json$/, '.picos.json');
async function picosDoTake(base, id, { diretorioDados, rodar = shorts.rodarNode } = {}) {
  const arq = arquivoDosPicos(diretorioDados, id);
  if (fs.existsSync(arq)) return JSON.parse(fs.readFileSync(arq, 'utf8'));
  const aac = falas.arquivoDoAudio(diretorioDados, id);
  if (!fs.existsSync(aac)) return null;
  const { cli, dir, instalado } = shorts.estadoProjeto(base);
  if (!instalado) return null;
  // WAV, não .raw: o ffmpeg do Remotion não tem o muxer s16le
  const tmp = path.join(os.tmpdir(), `movieia-picos-${process.pid}-${String(id).replace(/[^\w-]/g, '_')}.wav`);
  try {
    // mono, 2 kHz, 16 bits: 40 amostras por pico
    await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-i', aac, '-ac', '1', '-ar', '2000', '-c:a', 'pcm_s16le', tmp], { cwd: dir });
    const wav = fs.readFileSync(tmp);
    const dados = wav.indexOf('data');
    const buf = dados >= 0 ? wav.subarray(dados + 8) : wav.subarray(44);
    const por = 2000 / PICOS_POR_S;
    const n = Math.floor(buf.length / 2);
    const picos = [];
    for (let i = 0; i < n; i += por) {
      let m = 0;
      for (let k = i; k < Math.min(n, i + por); k++) m = Math.max(m, Math.abs(buf.readInt16LE(k * 2)));
      picos.push(Math.min(255, Math.round((m / 32768) * 255 * 1.4)));
    }
    const r = { porSegundo: PICOS_POR_S, picos };
    fs.writeFileSync(arq, JSON.stringify(r));
    return r;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * O vídeo LEVE de um take, para a timeline: 640×360, 30 quadros, ~1 Mb/s, com o áudio. O original de
 * uma câmera atual (HEVC 10 bits, 4K, perto de 100 Mb/s) é pesado demais para tocar dentro da janela,
 * ainda mais pela rede. Sai do Drive (só o arquivo daquele take) e fica ao lado da fala
 * (falas/<id>.leve.mp4, ~8 MB por minuto). O ffmpeg completo, se houver; senão, o do Remotion (que
 * tem scale e x264, e o -r faz os quadros sem o filtro fps).
 */
const arquivoDoLeve = (diretorioDados, id) => falas.arquivoDaFala(diretorioDados, id).replace(/\.json$/, '.leve.mp4');
async function leveDoTake(base, take, { diretorioDados, token, completo = require('./ffmpeg').acharFfmpeg({ diretorioDados }), rodarCompleto = require('./ffmpeg').rodar, rodar = shorts.rodarNode } = {}) {
  const arq = arquivoDoLeve(diretorioDados, take.id);
  if (fs.existsSync(arq)) return arq;
  if (!token) throw new Error('o vídeo da timeline vem do Drive — conecte o Google');
  const chave = typeof token === 'function' ? await token() : token;
  const tmp = `${arq}.parcial.mp4`;
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-headers', `Authorization: Bearer ${chave}\r\n`, '-i', `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(take.id)}?alt=media&supportsAllDrives=true`,
    '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=640:360:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '900k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', tmp];
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  try {
    if (completo) await rodarCompleto(completo, args);
    else {
      const { cli, dir, instalado } = shorts.estadoProjeto(base);
      if (!instalado) throw new Error('o vídeo da timeline precisa de um ffmpeg (o completo, ou o do motor de vídeo)');
      await rodar([cli, 'ffmpeg', ...args], { cwd: dir, tempoLimite: 60 * 60 * 1000 });
    }
    fs.renameSync(tmp, arq);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return arq;
}

/** Os vídeos leves dos takes que estão na timeline, um por vez. */
async function levesDoEpisodio(base, ep, { diretorioDados, aoAndar = () => {}, ...opcoes } = {}) {
  const ed = edicao(base, ep, { diretorioDados });
  // os takes da timeline e as fontes dos apoios
  const ids = [...new Set([...ed.pedacos.map((p) => p.take), ...ed.apoios.map((x) => x.fonte.id)])].filter((id) => !fs.existsSync(arquivoDoLeve(diretorioDados, id)));
  const catalogo = new Map(shorts.catalogo(base).map((c) => [c.id, c]));
  for (const [k, id] of ids.entries()) {
    const t = ed.takes.find((x) => x.id === id) || { id, nome: catalogo.get(id)?.nome || id };
    aoAndar(`vídeo da timeline: ${k + 1} de ${ids.length} (${t.nome})`);
    await leveDoTake(base, t, { diretorioDados, ...opcoes });
  }
  return ids.length;
}

// ── a montagem pelo Claude ────────────────────────────────────────────────────

/**
 * A escolha dos takes pelo agente "montador-longo". A limpeza fica sempre com a última versão de cada
 * fala refeita; o agente escolhe a melhor (energia, clareza, sem tropeço) e aponta o bastidor que a
 * regra não pega, sempre com o motivo. A escolha entra na timeline como UMA mexida (um ⌘Z desfaz tudo)
 * e fica guardada, para o relatório e para a pessoa conferir. Nada é aprovado: quem aprova é ela,
 * depois de ver.
 */
const TIRAR_MAX = 0.1;
async function escolherVersoes(base, ep, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, em = new Date().toISOString() } = {}) {
  const claude = require('./claude');
  const limpeza = require('./limpeza');
  const linhaJs = require('./linha');
  if (!bin) throw new Error('não achei o Claude Code neste computador — a escolha dos takes precisa dele');
  const ed = edicao(base, ep, { diretorioDados });
  const takes = ed.takes.filter((t) => t.palavras.length);
  if (!takes.length) throw new Error(`o ${ep} ainda não tem as palavras — transcreva antes (longo ${ep} transcrever)`);
  const comPalavras = takes.map((t) => ({ id: t.id, nome: t.nome, segundos: t.segundos, palavras: t.palavras, silencios: palavrasDoTake(diretorioDados, t.id)?.silencios || [] }));
  const grupos = limpeza.gruposDeVersoes(comPalavras, ed.opcoes);
  const frasesDoTake = (t) => limpeza.frases(t.palavras, t.silencios, ed.opcoes.pausa).map((idx) => ({ de: t.palavras[idx[0]].de, ate: t.palavras[idx[idx.length - 1]].ate, texto: idx.map((i) => t.palavras[i].texto).join(' ') }));
  const entrada = {
    grupos: grupos.map((g, n) => ({ n: n + 1, versoes: g.map((v) => ({ texto: v.texto, segundos: Math.round((v.ate - v.de) * 10) / 10, certeza: v.certeza, take: v.nome })) })),
    takes: comPalavras.map((t) => ({ nome: t.nome, frases: frasesDoTake(t) })),
  };
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'montador-longo.md'));
  const r = await chamar({ bin, args: claude.argumentos(agente), stdin: `${JSON.stringify(entrada)}\n\nResponda só com o bloco json.` });
  if (!r.ok) throw new Error(`o montador falhou: ${r.motivo}`);
  const j = claude.extrairJson(r.texto, ['grupos']);

  // confere a resposta antes de mexer em qualquer coisa
  const escolhas = grupos.map((g, n) => {
    const x = (j.grupos || []).find((y) => Number(y.n) === n + 1);
    if (!x) throw new Error(`o montador não escolheu a versão do grupo ${n + 1} — tente de novo`);
    const fica = Number(x.fica);
    if (!Number.isInteger(fica) || fica < 1 || fica > g.length) throw new Error(`o montador escolheu uma versão que não existe no grupo ${n + 1} (${x.fica})`);
    return { versoes: g, fica, motivo: String(x.motivo || '').slice(0, 160) };
  });
  const porNome = new Map(takes.map((t) => [t.nome, t]));
  const tirar = (j.tirar || []).map((x) => {
    const t = porNome.get(x.take);
    const de = Number(x.de);
    const ate = Number(x.ate);
    if (!t || !(ate > de) || de < 0 || ate > (t.segundos || Infinity) + 0.5) throw new Error(`o montador pediu para tirar um trecho que não existe (${x.take} ${x.de}–${x.ate})`);
    return { take: t.id, nome: t.nome, de, ate, motivo: String(x.motivo || '').slice(0, 160) };
  });
  const total = ed.pedacos.reduce((t, p) => t + (p.fim - p.ini), 0);
  if (tirar.reduce((t, x) => t + (x.ate - x.de), 0) > total * TIRAR_MAX) throw new Error('o montador quis tirar mais de 10% do episódio como bastidor — não apliquei; tente de novo');

  // aplica numa mexida só: a versão escolhida volta e a última sai; o bastidor sai
  let linha = ed.linha || linhaJs.materializar(require('./premiere').segmentos(ed));
  const avisos = [];
  const tentar = (fn, oQue) => { try { linha = fn(linha); } catch (e) { avisos.push(`${oQue}: ${e.message}`); } };
  for (const e of escolhas) {
    const ultima = e.versoes[e.versoes.length - 1];
    const escolhida = e.versoes[e.fica - 1];
    // a última já é a que a proposta deixa (tirar e devolver o mesmo trecho daria no mesmo)
    if (escolhida === ultima) continue;
    tentar((l) => linhaJs.tirar(l, ultima.take, ultima.de, ultima.ate), `tirar a última versão de "${ultima.texto.slice(0, 30)}"`);
    tentar((l) => linhaJs.devolver(l, escolhida.take, escolhida.de, escolhida.ate), `pôr a versão ${e.fica} de "${escolhida.texto.slice(0, 30)}"`);
  }
  for (const x of tirar) tentar((l) => linhaJs.tirar(l, x.take, x.de, x.ate), `tirar ${x.nome} ${x.de}–${x.ate}`);
  const ep0 = doEpisodio(base, ep);
  ep0.historico = linhaJs.empilhar(ep0.historico, ep0.linha || null);
  ep0.linha = linha;
  ep0.escolhas = { em, grupos: escolhas.map((e) => ({ fica: e.fica, motivo: e.motivo, versoes: e.versoes.map((v) => ({ take: v.take, nome: v.nome, de: v.de, ate: v.ate, texto: v.texto })) })), tirar, avisos };
  return ep0.escolhas;
}

// ── os apoios (B-roll) na segunda faixa ────────────────────────────────────────

/*
 * A segunda faixa: planos do material POR CIMA da fala, com o áudio dela embaixo. Cada apoio fica
 * preso a um ponto DA FALA (take e segundo do take), não a um segundo da timeline: se os pedaços
 * mudam, o apoio vai junto; se o ponto sai da edição, o apoio some da tela (fica guardado, e volta se
 * o ponto voltar). A fonte é qualquer vídeo que a IA já assistiu.
 */
const APOIO_MIN = 1.5;
const APOIO_MAX = 8;

/** Onde cada apoio cai na timeline de agora (os que têm o ponto fora da edição ficam de fora). */
function apoiosNaTimeline(apoios, pedacos) {
  const out = [];
  for (const a of apoios || []) {
    const p = pedacos.find((x) => x.take === a.ancora.take && a.ancora.t >= x.de - 0.01 && a.ancora.t < x.ate);
    if (!p) continue;
    const ini = Math.round((p.ini + (a.ancora.t - p.de)) * 1000) / 1000;
    out.push({ ...a, ini, fim: Math.round((ini + (a.ate - a.de)) * 1000) / 1000 });
  }
  return out.sort((x, y) => x.ini - y.ini);
}

/** A fala da edição, frase a frase, nos segundos do vídeo final (o que os agentes de acabamento leem). */
function frasesDaEdicao(ed) {
  const fala = [];
  for (const p of ed.pedacos) {
    const t = ed.takes.find((x) => x.id === p.take);
    const pal = (t?.palavras || []).filter((w) => !w.ruido && w.de >= p.de - 0.01 && w.de < p.ate);
    let atual = null;
    for (const w of pal) {
      if (!atual) atual = { inicio: p.ini + (w.de - p.de), fim: 0, texto: [] };
      atual.texto.push(w.texto);
      atual.fim = p.ini + (Math.min(w.ate, p.ate) - p.de);
      if (/[.!?…]$/.test(w.texto)) { fala.push(atual); atual = null; }
    }
    if (atual) fala.push(atual);
  }
  return fala.map((f, i) => ({ n: i + 1, inicio: Math.round(f.inicio * 10) / 10, fim: Math.round(f.fim * 10) / 10, texto: f.texto.join(' ') }));
}

/** O ponto da fala (take e segundo do take) de um segundo da timeline. */
function ancoraEm(pedacos, t) {
  const p = pedacos.find((x) => t >= x.ini && t < x.fim);
  return p ? { take: p.take, t: Math.round((p.de + (t - p.ini)) * 1000) / 1000 } : null;
}

/**
 * O agente "apoios" escolhe os planos. Entra numa mexida (o ⌘Z desfaz) e substitui os apoios que o
 * agente tinha posto antes (os que a pessoa mexeu ficam).
 */
async function escolherApoios(base, ep, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, em = new Date().toISOString() } = {}) {
  const claude = require('./claude');
  const limpeza = require('./limpeza');
  if (!bin) throw new Error('não achei o Claude Code neste computador — os apoios precisam dele');
  const ed = edicao(base, ep, { diretorioDados });
  if (!ed.pedacos.length) throw new Error(`o ${ep} ainda não tem edição — transcreva antes`);
  const frases = frasesDaEdicao(ed);
  const cortes = ed.pedacos.slice(1).map((p) => Math.round(p.ini * 10) / 10);
  const doEp = new Set(ed.takes.map((t) => t.id));
  // o trecho que já está na fala não serve de apoio: o mesmo plano apareceria duas vezes, uma por
  // cima da outra
  const naFala = (id, de, ate) => ed.pedacos.some((p) => p.take === id && Math.min(ate, p.ate) - Math.max(de, p.de) > (ate - de) * 0.3);
  const material = [];
  for (const c of shorts.catalogo(base)) {
    if (c.temDados || !c.momentos) continue;
    for (const m of c.momentos) if (!m.temDados && !naFala(c.id, m.de, m.ate)) material.push({ id: c.id, nome: c.nome, de: m.de, ate: m.ate, o_que: String(m.o_que || '').slice(0, 110), ...(doEp.has(c.id) ? { doEpisodio: true } : {}) });
  }
  material.sort((a, b) => (b.doEpisodio ? 1 : 0) - (a.doEpisodio ? 1 : 0));
  const entrada = { fala: frases, cortes, material: material.slice(0, 600) };
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'apoios.md'));
  const r = await chamar({ bin, args: claude.argumentos(agente), stdin: `${JSON.stringify(entrada)}\n\nResponda só com o bloco json.` });
  if (!r.ok) throw new Error(`o agente dos apoios falhou: ${r.motivo}`);
  const j = claude.extrairJson(r.texto, ['apoios']);
  const fontes = new Map(shorts.catalogo(base).map((c) => [c.id, c]));
  const total = ed.pedacos.length ? ed.pedacos[ed.pedacos.length - 1].fim : 0;
  const novos = [];
  const descartados = [];
  for (const x of j.apoios || []) {
    const f = fontes.get(x.id);
    const de = Number(x.de);
    const ate = Number(x.ate);
    const t = Number(x.em);
    const ancora = Number.isFinite(t) ? ancoraEm(ed.pedacos, t) : null;
    const motivo = String(x.motivo || '').slice(0, 120);
    const fora = !f ? 'o vídeo não existe no material' : f.temDados ? 'o vídeo tem dado de cliente' : !(ate - de >= APOIO_MIN && ate - de <= APOIO_MAX) ? `duração fora de ${APOIO_MIN}–${APOIO_MAX} s` : de < 0 || (f.segundos && ate > f.segundos + 0.5) ? 'o trecho passa do vídeo' : !ancora || t < 5 || t > total ? 'fora da fala (ou nos primeiros 5 s)' : naFala(f.id, de, ate) ? 'o trecho já está na fala' : novos.some((n) => Math.abs(n.em - t) < 4) ? 'encosta noutro apoio' : null;
    if (fora) { descartados.push({ ...x, porque: fora }); continue; }
    novos.push({ id: `a${novos.length}${em.replace(/\D/g, '').slice(-6)}`, fonte: { id: f.id, nome: f.nome }, de, ate, ancora, em: t, motivo, doAgente: true });
  }
  const e = doEpisodio(base, ep);
  lembrarCamadas(e);
  e.historico = require('./linha').empilhar(e.historico, retrato(e));
  e.apoios = [...(e.apoios || []).filter((a) => !a.doAgente), ...novos.map(({ em: _e, ...a }) => a)];
  return { apoios: novos, descartados };
}

/** O que o ⌘Z guarda quando mexe numa camada de cima (apoios, textos): tudo, para voltar inteiro. */
const retrato = (e) => ({ linha: e.linha || null, apoios: e.apoios || [], textos: e.textos || [] });

/** Tirar um apoio (Delete na faixa de cima). */
function tirarApoio(base, ep, id) {
  const e = doEpisodio(base, ep);
  if (!(e.apoios || []).some((a) => a.id === id)) throw new Error('esse apoio não está mais na timeline');
  lembrarCamadas(e);
  e.historico = require('./linha').empilhar(e.historico, retrato(e));
  e.apoios = e.apoios.filter((a) => a.id !== id);
  return true;
}

// ── o acabamento ───────────────────────────────────────────────────────────────

/*
 * O zoom nos pulos: quando dois pedaços seguidos são do MESMO take, a emenda é um pulo (a câmera não
 * mexeu e a pessoa "teleporta"). O jeito de sempre de esconder é alternar o enquadramento: o pedaço de
 * depois entra um pouco mais perto (exportar.ZOOM) e o seguinte volta. Troca de take zera (já é outro
 * plano). Se um apoio cobre a emenda, não precisa: o enquadramento continua igual.
 */
const { ZOOM } = require('./exportar');
function zoomDosPedacos(pedacos, apoios = []) {
  const out = [];
  pedacos.forEach((p, k) => {
    const ant = pedacos[k - 1];
    // pulo é quando saiu um trecho no meio; a lâmina sem tirar nada emenda contínuo e não pula
    const pulo = ant && ant.take === p.take && p.de - ant.ate > 0.05 && p.de - ant.ate < 60;
    const coberto = apoios.some((a) => a.ini < p.ini - 0.05 && a.fim > p.ini + 0.05);
    out.push(!ant || ant.take !== p.take ? false : pulo && !coberto ? !out[k - 1] : out[k - 1]);
  });
  return out;
}

/** Liga ou desliga o zoom nos pulos (ligado por padrão). */
function definirZoom(base, ep, ligado) {
  doEpisodio(base, ep).semZoom = !ligado;
  return !!ligado;
}

/*
 * Os textos. O app NÃO desenha o texto animado no vídeo longo: o agente marca ONDE entra cada destaque
 * e o lower third (nome), e isso sai como marcador na timeline e no XML, numa lista com timecode e num
 * .srt, para a pessoa aplicar o estilo no editor dela. Ficam presos à fala como os apoios.
 */
const TEXTO_DUR = { destaque: 3, nome: 4 };
const TEXTO_MAX = 42;

async function escolherTextos(base, ep, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, em = new Date().toISOString() } = {}) {
  const claude = require('./claude');
  if (!bin) throw new Error('não achei o Claude Code neste computador — os textos precisam dele');
  const ed = edicao(base, ep, { diretorioDados });
  if (!ed.pedacos.length) throw new Error(`o ${ep} ainda não tem edição — transcreva antes`);
  const fala = frasesDaEdicao(ed);
  const total = ed.pedacos[ed.pedacos.length - 1].fim;
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'textos.md'));
  const r = await chamar({ bin, args: claude.argumentos(agente), stdin: `${JSON.stringify({ fala, duracao: Math.round(total) })}\n\nResponda só com o bloco json.` });
  if (!r.ok) throw new Error(`o agente dos textos falhou: ${r.motivo}`);
  const j = claude.extrairJson(r.texto, ['destaques']);
  const pedidos = [...(j.nome ? [{ ...j.nome, tipo: 'nome' }] : []), ...(j.destaques || []).map((d) => ({ ...d, tipo: 'destaque' }))];
  const novos = [];
  const descartados = [];
  for (const x of pedidos) {
    const t = Number(x.em);
    const texto = String(x.texto || '').replace(/\s+/g, ' ').trim();
    const ancora = Number.isFinite(t) ? ancoraEm(ed.pedacos, t) : null;
    const fora = !texto ? 'sem texto' : texto.length > TEXTO_MAX ? `passa de ${TEXTO_MAX} letras` : !ancora || t + TEXTO_DUR[x.tipo] > total ? 'fora da fala' : x.tipo === 'nome' && t > 90 ? 'o nome entra no primeiro minuto e meio' : novos.some((n) => Math.abs(n.em - t) < 6) ? 'encosta noutro texto' : null;
    if (fora) { descartados.push({ ...x, porque: fora }); continue; }
    // o tempo de ler: 0,5 s de entrada + 0,5 s + 0,3 s por palavra, e nunca menos que o padrão do tipo
    const ler = Math.round((1 + 0.3 * texto.split(' ').length) * 10) / 10;
    novos.push({ id: `t${novos.length}${em.replace(/\D/g, '').slice(-6)}`, tipo: x.tipo, texto, ancora, de: 0, ate: Math.max(TEXTO_DUR[x.tipo], ler), em: t, motivo: String(x.motivo || '').slice(0, 120), doAgente: true });
  }
  const e = doEpisodio(base, ep);
  lembrarCamadas(e);
  e.historico = require('./linha').empilhar(e.historico, retrato(e));
  e.textos = [...(e.textos || []).filter((x) => !x.doAgente), ...novos.map(({ em: _e, ...x }) => x)];
  return { textos: novos, descartados };
}

function tirarTexto(base, ep, id) {
  const e = doEpisodio(base, ep);
  if (!(e.textos || []).some((x) => x.id === id)) throw new Error('esse texto não está mais na timeline');
  lembrarCamadas(e);
  e.historico = require('./linha').empilhar(e.historico, retrato(e));
  e.textos = e.textos.filter((x) => x.id !== id);
  return true;
}

/** Os arquivos dos textos para o CapCut: o .srt e a lista com timecode, ao lado do vídeo. */
function gravarTextos(ed, destino, ep, fps = 30) {
  const premiere = require('./premiere');
  const srt = path.join(destino, `${ep} — textos.srt`);
  const lista = path.join(destino, `${ep} — textos.txt`);
  // tirou o último texto: as listas da exportação anterior ainda o traziam, e iam para o editor
  if (!ed.textos.length) { for (const f of [srt, lista]) fs.rmSync(f, { force: true }); return null; }
  fs.mkdirSync(destino, { recursive: true });
  fs.writeFileSync(srt, premiere.srt(ed.textos));
  fs.writeFileSync(lista, premiere.listaDeTextos(ed.textos, fps, ep));
  return { srt, lista };
}

// ── a seleção ───────────────────────────────────────────────────────────

/*
 * Escolher o que fica. As versões e a limpeza mantêm quase toda a fala boa, e também o que um editor
 * cortaria: digressão, abertura repetida, reação repetida, passagem, despedida falsa e trabalho calado
 * longo. A seleção é um agente (selecao.md) que vê a montagem em blocos que a cobrem sem buraco (uma
 * frase, ou um trecho calado de mais de 3 s com o que aparece nele) e diz o que sai e o que encurta.
 * Entra numa mexida só.
 */
const SILENCIO_BLOCO = 3;
const SELECAO_FICA_MIN = 0.25; // um corte final costuma ficar com cerca de um terço do material: menos que 25% é erro do agente

/** A montagem em blocos que a cobrem inteira: as frases, e os trechos calados de mais de 3 s. */
function blocosDaEdicao(ed, base) {
  const catalogo = new Map(shorts.catalogo(base).map((c) => [c.id, c]));
  const mostra = (take, de, ate) => (catalogo.get(take)?.momentos || []).filter((m) => m.ate > de && m.de < ate).map((m) => m.o_que).join(' / ').slice(0, 160) || null;
  const blocos = [];
  for (const p of ed.pedacos) {
    const t = ed.takes.find((x) => x.id === p.take);
    const pal = (t?.palavras || []).filter((w) => !w.ruido && w.de >= p.de - 0.01 && w.de < p.ate);
    // os cortes do pedaço: o começo de cada frase e as bordas de cada silêncio longo
    const marcas = [];
    let frase = null;
    pal.forEach((w, i) => {
      const antes = i ? pal[i - 1].ate : p.de;
      if (w.de - antes > SILENCIO_BLOCO) { marcas.push({ t: antes, semFala: true }); frase = null; }
      if (!frase) { marcas.push({ t: i === 0 && w.de - p.de <= SILENCIO_BLOCO ? p.de : w.de, texto: [] }); frase = marcas[marcas.length - 1]; }
      frase.texto.push(w.texto);
      if (/[.!?…]$/.test(w.texto)) frase = null;
    });
    const ultima = pal.length ? pal[pal.length - 1].ate : p.de;
    if (!pal.length || p.ate - ultima > SILENCIO_BLOCO) marcas.push({ t: pal.length ? ultima : p.de, semFala: true });
    marcas.forEach((m, i) => {
      const de = Math.max(p.de, m.t);
      const ate = i + 1 < marcas.length ? marcas[i + 1].t : p.ate;
      if (ate - de < 0.05) return;
      blocos.push({ take: p.take, nome: t?.nome || p.take, de: Math.round(de * 100) / 100, ate: Math.round(ate * 100) / 100, inicio: Math.round((p.ini + (de - p.de)) * 10) / 10, ...(m.semFala ? { semFala: true, mostra: mostra(p.take, de, ate) } : { texto: m.texto.join(' ') }) });
    });
  }
  return blocos.map((b, i) => ({ n: i + 1, ...b, dur: Math.round((b.ate - b.de) * 10) / 10 }));
}

async function selecionar(base, ep, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, em = new Date().toISOString() } = {}) {
  const claude = require('./claude');
  const linhaJs = require('./linha');
  if (!bin) throw new Error('não achei o Claude Code neste computador — a seleção precisa dele');
  const ed = edicao(base, ep, { diretorioDados });
  if (!ed.pedacos.length) throw new Error(`o ${ep} ainda não tem edição — transcreva antes`);
  const blocos = blocosDaEdicao(ed, base);
  const entrada = {
    episodio: ep,
    bruto: Math.round(ed.bruto),
    agora: Math.round(ed.fica),
    blocos: blocos.map((b) => ({ n: b.n, take: b.nome.slice(-12), inicio: b.inicio, dur: b.dur, ...(b.semFala ? { semFala: true, mostra: b.mostra } : { texto: b.texto }) })),
    estilo: require('./perfil').texto('estilo.md'),
  };
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'selecao.md'));
  const r = await chamar({ bin, args: claude.argumentos(agente), stdin: `${JSON.stringify(entrada)}\n\nResponda só com o bloco json.` });
  if (!r.ok) throw new Error(`a seleção falhou: ${r.motivo}`);
  const j = claude.extrairJson(r.texto, ['tirar']);
  const porN = new Map(blocos.map((b) => [b.n, b]));
  const sai = [];
  for (const x of j.tirar || []) {
    const b = porN.get(Number(x.n));
    if (!b) throw new Error(`a seleção mandou tirar um bloco que não existe (${x.n}) — tente de novo`);
    sai.push({ ...b, motivo: String(x.motivo || '').slice(0, 120) });
  }
  const encurta = [];
  for (const x of j.encurtar || []) {
    const b = porN.get(Number(x.n));
    const manter = Number(x.manter);
    if (!b || !b.semFala) throw new Error(`a seleção mandou encurtar um bloco que não é trabalho calado (${x.n}) — tente de novo`);
    if (!(manter >= 2 && manter < b.dur - 0.5)) continue; // pedir para "encurtar" para mais que o bloco é ficar como está
    encurta.push({ ...b, manter, motivo: String(x.motivo || '').slice(0, 120) });
  }
  const tirado = sai.reduce((t, b) => t + b.dur, 0) + encurta.reduce((t, b) => t + (b.dur - b.manter), 0);
  if (ed.fica - tirado < ed.bruto * SELECAO_FICA_MIN) throw new Error(`a seleção quis deixar só ${Math.round(ed.fica - tirado)} s de ${Math.round(ed.bruto)} s de material (menos de 25%) — não apliquei; tente de novo`);
  let linha = ed.linha || linhaJs.materializar(require('./premiere').segmentos(ed));
  const avisos = [];
  const tentar = (fn, oQue) => { try { linha = fn(linha); } catch (e) { avisos.push(`${oQue}: ${e.message}`); } };
  for (const b of sai) tentar((l) => linhaJs.tirar(l, b.take, b.de, b.ate), `tirar o bloco ${b.n}`);
  for (const b of encurta) tentar((l) => linhaJs.tirar(l, b.take, b.de + b.manter, b.ate), `encurtar o bloco ${b.n}`);
  const e = doEpisodio(base, ep);
  e.historico = linhaJs.empilhar(e.historico, e.linha || null);
  e.linha = linha;
  e.selecao = { em, historia: String(j.historia || '').slice(0, 300), tirar: sai.map(({ n, nome, de, ate, dur, texto, motivo }) => ({ n, nome, de, ate, dur, texto, motivo })), encurtar: encurta.map(({ n, nome, de, ate, dur, manter, motivo }) => ({ n, nome, de, ate, dur, manter, motivo })), avisos };
  return e.selecao;
}

// ── o avaliador cego ────────────────────────────────────────────────────

/*
 * Para melhorar a montagem é preciso medir: um Claude que não montou dá nota de 0 a 120 contra o guia
 * de estilo do canal (estilo.md), e as contas exatas da edição vão junto, porque essas não dependem de
 * opinião. Cada nota fica guardada com a assinatura da edição, para comparar uma versão com a outra.
 */
const CRITERIOS = ['Gancho', 'Abertura enxuta', 'Ritmo de corte', 'Pausas', 'Repetição e bastidor', 'Cortes limpos', 'História', 'Apoio de prova', 'Variedade visual', 'Texto na tela', 'Final', 'Pronto para o editor de vídeo'];
const AVALIACOES_MAX = 20;
const r1 = (v) => Math.round(v * 10) / 10;

/** As contas da montagem, sem modelo: planos, apoios, pausas que sobraram, abertura e final. */
function metricasDaMontagem(ed) {
  const total = ed.pedacos.length ? ed.pedacos[ed.pedacos.length - 1].fim : 0;
  // cada troca de plano: uma emenda, e a entrada e a saída de cada apoio
  const marcas = new Set([0, total]);
  for (const p of ed.pedacos.slice(1)) marcas.add(r1(p.ini));
  for (const a of ed.apoios) { marcas.add(r1(a.ini)); marcas.add(r1(Math.min(a.fim, total))); }
  const pontos = [...marcas].filter((t) => t >= 0 && t <= total).sort((x, y) => x - y);
  const planos = pontos.slice(1).map((t, i) => t - pontos[i]).filter((d) => d > 0.05);
  const ord = [...planos].sort((x, y) => x - y);
  const mediana = ord.length ? ord[Math.floor(ord.length / 2)] : 0;
  // as palavras no tempo do vídeo final: as pausas que sobraram e onde a fala começa e acaba
  const palavras = [];
  for (const p of ed.pedacos) {
    const t = ed.takes.find((x) => x.id === p.take);
    for (const w of t?.palavras || []) if (!w.ruido && w.de >= p.de - 0.01 && w.de < p.ate) palavras.push({ de: p.ini + (w.de - p.de), ate: p.ini + (Math.min(w.ate, p.ate) - p.de) });
  }
  palavras.sort((x, y) => x.de - y.de);
  const pausas = palavras.slice(1).map((w, i) => w.de - palavras[i].ate).filter((g) => g > 0.8);
  const cobertoPorApoio = ed.apoios.reduce((s, a) => s + (Math.min(a.fim, total) - a.ini), 0);
  const min = total / 60 || 1;
  return {
    duracao: r1(total),
    bruto: r1(ed.bruto),
    aproveitado: ed.bruto ? Math.round((total / ed.bruto) * 100) : 0,
    planos: planos.length,
    planoMediano: r1(mediana),
    planosAte1s: planos.length ? Math.round((planos.filter((d) => d <= 1).length / planos.length) * 100) : 0,
    planosAte3s: planos.length ? Math.round((planos.filter((d) => d <= 3).length / planos.length) * 100) : 0,
    maiorPlano: r1(ord[ord.length - 1] || 0),
    primeiraPalavra: r1(palavras[0]?.de ?? 0),
    pausasAcimaDe08s: pausas.length,
    silencioEmPausas: r1(pausas.reduce((s, g) => s + g, 0)),
    apoiosPorMinuto: r1(ed.apoios.length / min),
    tempoComApoio: total ? Math.round((cobertoPorApoio / total) * 100) : 0,
    zooms: ed.pedacos.filter((p) => p.zoom).length,
    textosPorMinuto: r1(ed.textos.length / min),
    caudaDepoisDaFala: r1(Math.max(0, total - (palavras[palavras.length - 1]?.ate ?? total))),
  };
}

async function avaliarMontagem(base, ep, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, em = new Date().toISOString() } = {}) {
  const claude = require('./claude');
  if (!bin) throw new Error('não achei o Claude Code neste computador — o avaliador precisa dele');
  const ed = edicao(base, ep, { diretorioDados });
  if (!ed.pedacos.length) throw new Error(`o ${ep} ainda não tem edição — transcreva antes`);
  const metricas = metricasDaMontagem(ed);
  const catalogo = new Map(shorts.catalogo(base).map((c) => [c.id, c]));
  const mostra = (a) => (catalogo.get(a.fonte.id)?.momentos || []).filter((m) => m.ate > a.de && m.de < a.ate).map((m) => m.o_que).join(' / ') || catalogo.get(a.fonte.id)?.descricao || a.fonte.nome;
  // às cegas: vai o que está na tela, nunca o motivo de quem montou
  const entrada = {
    estilo: require('./perfil').texto('estilo.md'),
    metricas,
    fala: frasesDaEdicao(ed),
    emendas: ed.pedacos.slice(1).map((p, k) => ({ t: r1(p.ini), tipo: p.take === ed.pedacos[k].take ? 'pulo' : 'troca', zoom: !!p.zoom, coberta: ed.apoios.some((a) => a.ini < p.ini - 0.05 && a.fim > p.ini + 0.05) })),
    apoios: ed.apoios.map((a) => ({ inicio: r1(a.ini), fim: r1(a.fim), mostra: String(mostra(a)).slice(0, 160) })),
    textos: ed.textos.map((x) => ({ inicio: r1(x.ini), tipo: x.tipo, texto: x.texto })),
  };
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'avaliador-montagem.md'));
  const r = await chamar({ bin, args: claude.argumentos(agente), stdin: `${JSON.stringify(entrada)}\n\nResponda só com o bloco json.` });
  if (!r.ok) throw new Error(`o avaliador falhou: ${r.motivo}`);
  const j = claude.extrairJson(r.texto, ['criterios']);
  const criterios = CRITERIOS.map((nome, i) => {
    const c = (j.criterios || []).find((x) => Number(x.n) === i + 1);
    const nota = Number(c?.nota);
    if (!c || !Number.isFinite(nota) || nota < 0 || nota > 10) throw new Error(`o avaliador não deu nota de 0 a 10 ao critério ${i + 1} (${nome}) — tente de novo`);
    return { n: i + 1, nome, nota: Math.round(nota), evidencia: String(c.evidencia || '').slice(0, 300), corrigir: String(c.corrigir || '').slice(0, 300) };
  });
  // o total é a soma, conferida aqui: o modelo erra conta
  const dist = distanciaDoGabarito(base, ep, { diretorioDados });
  const avaliacao = { em, total: criterios.reduce((s, c) => s + c.nota, 0), assinatura: ed.assinatura, metricas, criterios, resumo: String(j.resumo || '').slice(0, 400), ...(dist ? { gabarito: { precisao: dist.precisao, cobertura: dist.cobertura, sobra: dist.sobra, duracaoDele: dist.duracaoDele, duracaoNossa: dist.duracaoNossa } } : {}) };
  const e = doEpisodio(base, ep);
  e.avaliacoes = [...(e.avaliacoes || []), avaliacao].slice(-AVALIACOES_MAX);
  return avaliacao;
}

/**
 * Guarda o corte da PESSOA (a legenda json3 do vídeo publicado) como gabarito do episódio: o
 * alinhamento com os takes fica na base, e a montagem passa a se medir por ele.
 */
function definirGabarito(base, ep, json3, { diretorioDados, fonte = '', em = new Date().toISOString() } = {}) {
  const gab = require('./gabarito');
  const ed = edicao(base, ep, { diretorioDados });
  const palavras = gab.palavrasDaLegenda(json3);
  if (palavras.length < 20) throw new Error('a legenda veio sem fala — confira se é a do vídeo certo');
  const r = gab.alinhar(palavras, ed.takes);
  if (r.alinhadas / r.palavras < 0.5) throw new Error(`só ${Math.round((r.alinhadas / r.palavras) * 100)}% das palavras do vídeo bateram com os takes do ${ep} — é o episódio certo? (os takes estão transcritos?)`);
  const duracao = Math.round(Math.max(...palavras.map((w) => w.t)) + 1);
  doEpisodio(base, ep).gabarito = { em, fonte, duracao, palavras: r.palavras, alinhadas: r.alinhadas, segs: r.segs };
  return doEpisodio(base, ep).gabarito;
}

/** A distância da edição de agora até o gabarito (null sem gabarito). */
function distanciaDoGabarito(base, ep, { diretorioDados } = {}) {
  const g = doEpisodio(base, ep).gabarito;
  if (!g) return null;
  const ed = edicao(base, ep, { diretorioDados });
  return { ...require('./gabarito').distancia(g, ed.pedacos, ed.takes), duracaoDele: g.duracao, duracaoNossa: Math.round(ed.fica) };
}

/** As avaliações guardadas, da mais nova para a mais velha, dizendo se ainda valem para a edição de agora. */
function avaliacoes(base, ep, { diretorioDados } = {}) {
  const ed = edicao(base, ep, { diretorioDados });
  return [...(doEpisodio(base, ep).avaliacoes || [])].reverse().map((a) => ({ ...a, atual: a.assinatura === ed.assinatura }));
}

// ── a montagem inteira ─────────────────────────────────────────────────────────

/*
 * A montagem roda os agentes em sequência (as versões, os apoios, os textos…) sobre a edição de agora,
 * para dar uma boa base a quem vai finalizar. Um passo que falha não para os outros: vai para o
 * relatório. Nada é aprovado: a aprovação continua da pessoa.
 */
async function montar(base, ep, { diretorioDados, passos = ['versoes', 'selecao', 'apoios', 'textos', 'avaliacao'], aoAndar = () => {}, ...agente } = {}) {
  const antes = edicao(base, ep, { diretorioDados });
  if (!antes.pedacos.length) throw new Error(`o ${ep} ainda não tem edição — transcreva antes`);
  const feito = {};
  const falhas = [];
  const roda = { versoes: escolherVersoes, selecao: selecionar, apoios: escolherApoios, textos: escolherTextos, avaliacao: avaliarMontagem };
  for (const p of passos) {
    aoAndar(p === 'versoes' ? 'o montador está escolhendo as versões de cada fala' : p === 'selecao' ? 'o editor está escolhendo o que fica' : p === 'apoios' ? 'o agente está escolhendo os apoios' : p === 'textos' ? 'o agente está marcando os textos' : 'o avaliador cego está dando a nota');
    try { feito[p] = await roda[p](base, ep, { diretorioDados, ...agente }); } catch (e) { falhas.push({ passo: p, motivo: e.message }); }
  }
  const depois = edicao(base, ep, { diretorioDados });
  return { ep, antes: { bruto: antes.bruto, fica: antes.fica }, depois, feito, falhas };
}

const mmssR = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** O relatório da montagem, em markdown: o que o Claude fez e por quê, e o que falta a pessoa fazer. */
function relatorioDaMontagem(r) {
  const { depois: ed, feito } = r;
  const L = [`# ${r.ep} — montagem pelo Claude`, '', `De **${mmssR(ed.bruto)}** de material para **${mmssR(ed.fica)}** de vídeo (antes da montagem: ${mmssR(r.antes.fica)}). Nada foi aprovado.`, ''];
  if (feito.versoes) {
    L.push('## As versões de cada fala', '');
    if (!feito.versoes.grupos.length) L.push('Nenhuma fala repetida.');
    feito.versoes.grupos.forEach((g, i) => L.push(`${i + 1}. fica a ${g.fica}ª de ${g.versoes.length} — ${g.motivo} (“${String(g.versoes[g.fica - 1]?.texto || '').slice(0, 70)}”)`));
    if (feito.versoes.tirar.length) L.push('', '**Bastidor que saiu:**', ...feito.versoes.tirar.map((x) => `- ${x.nome} ${mmssR(x.de)}–${mmssR(x.ate)} — ${x.motivo}`));
    L.push('');
  }
  if (feito.selecao) {
    const se = feito.selecao;
    L.push('## O que ficou (a seleção)', '', se.historia ? `A história: ${se.historia}` : '', '');
    for (const b of se.tirar) L.push(`- saiu ${b.nome.slice(-12)} ${mmssR(b.de)} (${b.dur} s) — ${b.motivo}${b.texto ? `: “${b.texto.slice(0, 70)}”` : ''}`);
    for (const b of se.encurtar) L.push(`- encurtado ${b.nome.slice(-12)} ${mmssR(b.de)}: de ${b.dur} s para ${b.manter} s — ${b.motivo}`);
    L.push('');
  }
  L.push('## Apoios (segunda faixa)', '');
  if (!ed.apoios.length) L.push('Nenhum apoio.');
  for (const a of ed.apoios) L.push(`- ${mmssR(a.ini)}–${mmssR(a.fim)} · ${a.fonte.nome} (${a.de}–${a.ate} s) — ${a.motivo}`);
  L.push('', '## Acabamento', '', `- Zoom nos pulos: ${ed.zoomLigado ? `${ed.pedacos.filter((p) => p.zoom).length} pedaço(s) entram mais perto` : 'desligado'}`);
  for (const x of ed.textos) L.push(`- ${mmssR(x.ini)} · ${x.tipo === 'nome' ? 'lower third' : 'destaque'}: “${x.texto}”${x.motivo ? ` — ${x.motivo}` : ''}`);
  if (feito.avaliacao) {
    const av = feito.avaliacao;
    L.push('', `## A nota do avaliador cego: ${av.total} de 120`, '', av.resumo, '', '| Critério | Nota | Onde | Corrigir |', '|---|---|---|---|');
    for (const c of [...av.criterios].sort((x, y) => x.nota - y.nota)) L.push(`| ${c.nome} | ${c.nota} | ${c.evidencia.replace(/\|/g, '/')} | ${c.corrigir.replace(/\|/g, '/')} |`);
    const m = av.metricas;
    L.push('', `Contas da edição: plano mediano de ${m.planoMediano} s (${m.planosAte1s}% até 1 s), ${m.pausasAcimaDe08s} pausa(s) acima de 0,8 s, ${m.apoiosPorMinuto} apoio(s)/min (${m.tempoComApoio}% do tempo), ${m.zooms} zoom(s), a fala começa em ${m.primeiraPalavra} s e o vídeo segue ${m.caudaDepoisDaFala} s depois da última palavra.`);
  }
  if (r.falhas.length) L.push('', '## O que não deu certo', '', ...r.falhas.map((f) => `- ${f.passo}: ${f.motivo}`));
  L.push('', '## Para você', '', '1. Abra **Editar o longo** no MovieIA e assista na timeline (⌘Z desfaz qualquer passo do Claude).', `2. Aprove a edição e exporte o pré-pronto (\`longo ${r.ep} exportar\`): o .srt e a lista dos textos saem ao lado do vídeo.`, '3. Termine no CapCut: estilo dos textos, música, cor.', '');
  return L.join('\n');
}

module.exports = { blocosDaEdicao, selecionar, definirGabarito, distanciaDoGabarito, CRITERIOS, metricasDaMontagem, avaliarMontagem, avaliacoes, montar, relatorioDaMontagem, APOIO_MIN, APOIO_MAX, apoiosNaTimeline, ancoraEm, escolherApoios, tirarApoio, frasesDaEdicao, ZOOM, zoomDosPedacos, definirZoom, TEXTO_DUR, escolherTextos, tirarTexto, gravarTextos, escolherVersoes, TIRAR_MAX, arquivoDoLeve, leveDoTake, levesDoEpisodio, mexer, desfazerLinha, voltarProposta, PICOS_POR_S, arquivoDosPicos, picosDoTake, exportarPrePronto, cenasPorIA, cenaDoTexto, roteiroDoEpisodio, porRoteiro, medirSilencios, remedirSilencios, pastaDoEpisodio, exportarPremiere, baixarBrutos, arquivoDoVideo, videoDoTake, edicao, alternar, alternarMotivo, ajustar, aprovar, limpar, SILENCIO_DB, SILENCIO_MIN_S, arquivoDasPalavras, palavrasDoTake, takesDoLongo, dataDeGravacao, camera, ordem, lerSilencios, garantirAudio, transcreverTake, transcreverEpisodio };
