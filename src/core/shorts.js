'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const claude = require('./claude');
const material = require('./material');
const motor = require('./motor');
const pastas = require('./pastas');
const perfil = require('./perfil');
const tempo = require('./tempo');

/**
 * Os Shorts, da proposta ao MP4 conferido. O fluxo:
 *
 *   proposta (agente Cortes) → a pessoa edita e APROVA o texto → gerar:
 *     baixa o take do Drive → prepara (HEVC → H.264 vertical) → legenda (whisper) →
 *     privacidade ANTES (o agente olha quadros do take e o app censura) → render →
 *     privacidade DEPOIS (olha o Short pronto; achou dado → censura e renderiza de novo, até 3x) →
 *   pronto, ou "revisar" se ainda sobrar dado: nunca entrega com dado à mostra.
 *
 * O Remotion mora no motor (ver motor.js), com as dependências pesadas fora do app. O app o chama
 * pelo próprio Node; no Electron, é o binário do app em modo Node (ELECTRON_RUN_AS_NODE), porque
 * aberto pelo Finder o app não enxerga o npx do terminal.
 */

const FORMATOS = ['Corte', 'Letreiros'];
const TENTATIVAS_TRECHO = 2; // downloads de novo de um trecho que veio cortado, antes de desistir
const PASSO_QUADROS = 0.5; // um quadro conferido a cada meio segundo
const MARGEM = 4; // % a mais em volta de cada dado detectado: melhor sobrar do que faltar
const RODADAS = 3;

// O motor (Remotion) tem dependências pesadas e fica fora do app. `projetoRemotion` aponta para outro.
const projeto = (base) => base?.projetoRemotion || motor.pastaPadrao();
function definirProjeto(base, dir) {
  if (!path.isAbsolute(String(dir || ''))) throw new Error('o motor precisa de um caminho completo');
  base.projetoRemotion = dir;
  return dir;
}

function estadoProjeto(base) {
  const dir = projeto(base);
  const cli = path.join(dir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
  return { dir, existe: fs.existsSync(path.join(dir, 'package.json')), instalado: fs.existsSync(cli) && motor.emDia(dir), cli };
}

/** Roda um script com o Node do momento (no Electron, o próprio app em modo Node). */
// `comErros`: devolve { saida, erros }, porque o ffmpeg escreve a medição do loudnorm no stderr
function rodarNode(args, { cwd, tempoLimite = 20 * 60 * 1000, comErros = false } = {}) {
  const env = { ...process.env };
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  // O prazo mata o GRUPO inteiro. Com `execFile`, o prazo mata só o Node de fora; o ffmpeg que ele abre
  // (um neto) fica vivo segurando a saída, e a promessa nunca resolve: uma leitura de vídeo travada na
  // rede deixaria a catalogação "fazendo…" por horas.
  const grupo = process.platform !== 'win32';
  return new Promise((resolve, reject) => {
    const filho = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: grupo });
    const saida = [];
    const erros = [];
    let feito = false;
    let estourou = false;
    const matar = () => { try { if (grupo) process.kill(-filho.pid, 'SIGKILL'); else execFile('taskkill', ['/pid', String(filho.pid), '/T', '/F'], () => filho.kill('SIGKILL')); } catch { /* já saiu */ } };
    const fim = (codigo) => {
      if (feito) return;
      feito = true;
      clearTimeout(relogio);
      const stderr = Buffer.concat(erros).toString('utf8');
      if (estourou) return reject(new Error(`${path.basename(args[0])} passou de ${Math.round(tempoLimite / 1000)} s e foi interrompido`));
      if (codigo !== 0) return reject(new Error(`${path.basename(args[0])} falhou: ${String(stderr || `código ${codigo}`).trim().split('\n').slice(-3).join(' ')}`));
      resolve(comErros ? { saida: Buffer.concat(saida).toString('utf8'), erros: stderr } : Buffer.concat(saida).toString('utf8'));
    };
    const relogio = setTimeout(() => { estourou = true; matar(); setTimeout(() => fim(null), 1500); }, tempoLimite);
    filho.stdout.on('data', (c) => saida.push(c));
    filho.stderr.on('data', (c) => erros.push(c));
    filho.on('error', (e) => { feito || (feito = true, clearTimeout(relogio), reject(new Error(`${path.basename(args[0])} não abriu: ${e.message}`))); });
    // 'exit', não 'close': um neto com a saída aberta não segura mais o resultado
    filho.on('exit', (codigo) => setTimeout(() => { if (grupo) matar(); fim(codigo); }, 200));
  });
}

// ── a proposta ──────────────────────────────────────────────────────────────────────

const garantir = (base) => {
  base.canal = base.canal && typeof base.canal === 'object' ? base.canal : {};
  if (!base.canal.shorts || typeof base.canal.shorts !== 'object') base.canal.shorts = {};
  return base.canal.shorts;
};

/** Os vídeos do material com o que o agente Olho viu, para o Cortes escolher. Sem dado: só nomes. */
function catalogo(base) {
  const desc = base.canalDrive?.descricoes || {};
  return (base.canalDrive?.indice?.itens || [])
    // o que saiu daqui (as pastas de Shorts) não é material
    .filter((i) => i.tipo === 'video' && !pastas.ehDeShorts(i.pasta))
    .map((i) => ({ id: i.id, pasta: i.pasta, nome: i.nome, segundos: i.segundos, vertical: i.vertical, descricao: desc[i.id]?.descricao || null, tipo: desc[i.id]?.tipo || null, temDados: desc[i.id]?.temDados ?? null, momentos: desc[i.id]?.momentos || null }));
}

/**
 * Os vídeos para a pessoa escolher qual vira Short: o material bruto e o editado ("1. Editado!"); o
 * que já está em "2. Shorts" é Short pronto, não material. `shorts`: quantos já saíram deste take,
 * para ver o que ainda não foi aproveitado.
 */
function takesParaEscolher(base) {
  const feitos = {};
  for (const sh of Object.values(base.canal?.shorts || {})) if (sh.take?.id) feitos[sh.take.id] = (feitos[sh.take.id] || 0) + 1;
  return catalogo(base)
    // menos de 5 s não dá Short (vinhetas e logos animadas moram no meio do material)
    .filter((c) => !(c.segundos < 5))
    .map((c) => ({ id: c.id, nome: c.nome, pasta: c.pasta, segundos: c.segundos, descricao: c.descricao, momentos: (c.momentos || []).length, catalogado: !!c.descricao, editado: pastas.ehDeEditado(c.pasta), shorts: feitos[c.id] || 0 }))
    .sort((a, b) => String(a.pasta).localeCompare(String(b.pasta)) || a.nome.localeCompare(b.nome));
}

/**
 * CTA de venda: o Short não vende, o fim deixa a pessoa curiosa para entrar no perfil. Vale para a
 * proposta do agente e para o texto editado à mão.
 */
const ctaVende = (t) => /\b(adquir|compr[ae]|encomend|loja|link da bio|link na bio|pre[cç]o|r\$|garant[ae] o seu|pe[cç]a (o|j[aá])|vendo|à venda|a venda)/i.test(String(t || ''));

/** Confere uma proposta do agente contra o material. Devolve o que falhou, em frases. */
function validarProposta(p, cat, i = 0) {
  const f = [];
  const take = cat.find((c) => c.id === p.take);
  const n = `short ${i + 1}`;
  if (!FORMATOS.includes(p.formato)) f.push(`${n}: formato é ${FORMATOS.join(' ou ')}`);
  if (!take) return [...f, `${n}: o take "${p.take}" não é um vídeo do material — use o id`];
  const trecho = Number(p.fim) - Number(p.inicio);
  if (!(Number(p.inicio) >= 0) || !(trecho >= 5 && trecho <= 60)) f.push(`${n}: o trecho (fim − início) precisa ter de 5 a 60 s`);
  if (take.segundos && Number(p.fim) > take.segundos + 0.5) f.push(`${n}: o take tem ${take.segundos} s — o fim passou disso`);
  if (typeof p.gancho !== 'string' || !p.gancho.trim() || p.gancho.length > 48) f.push(`${n}: o gancho é uma frase de até ~32 caracteres`);
  if (!Array.isArray(p.textos)) f.push(`${n}: "textos" é uma lista (pode ser vazia)`);
  else p.textos.forEach((t, k) => {
    if (!(t.ate > t.de) || t.de < 0 || t.ate > trecho + 0.01) f.push(`${n}, texto ${k + 1}: de/até em segundos do trecho (0 a ${trecho})`);
    if (typeof t.texto !== 'string' || !t.texto.trim()) f.push(`${n}, texto ${k + 1}: vazio`);
  });
  f.push(...falhasDeImpacto(p.textos).map((x) => `${n}: ${x}`));
  if (typeof p.cta !== 'string' || !p.cta.trim()) f.push(`${n}: falta o "cta"`);
  else if (ctaVende(p.cta)) f.push(`${n}: o CTA está vendendo ("${p.cta}") — vídeo curto não vende: o fim deixa a pessoa curiosa para entrar no perfil`);
  if (typeof p.legenda !== 'boolean') f.push(`${n}: "legenda" é true ou false`);
  // Cena com dado é EVITADA, não censurada: o borrão fica feio. Pelo catálogo do Olho, trecho que cruza
  // um momento com dado é recusado. A censura no render continua, como rede de segurança para o que o
  // catálogo não viu.
  const comDado = (take.momentos || []).filter((m) => m.temDados && m.de < Number(p.fim) && m.ate > Number(p.inicio));
  if (comDado.length) f.push(`${n}: o trecho ${p.inicio}–${p.fim} s cruza momento com dado pessoal (${comDado.map((m) => `${m.de}–${m.ate} s`).join(', ')}) — escolha um trecho ou take sem dado`);
  else if (take.temDados && !take.momentos?.length) f.push(`${n}: esse take mostra dado pessoal e não tem linha do tempo — escolha outro take`);
  // O Short não termina no MEIO de um momento: o fim da cena (a reação, o agradecimento) ficaria de
  // fora. Termina onde o momento termina, ou antes de ele começar. A folga de 1,5 s é porque o Olho
  // marca os momentos em segundos redondos.
  const cortado = (take.momentos || []).find((m) => Number(p.fim) > m.de + 1 && Number(p.fim) < m.ate - 1.5);
  if (cortado) f.push(`${n}: o fim (${p.fim} s) corta no meio do momento ${cortado.de}–${cortado.ate} s ("${String(cortado.o_que || '').slice(0, 60)}") — o fim da fala fica de fora. Termine em ${cortado.ate} s ou até ${cortado.de} s`);
  return f;
}

/** Guarda as propostas aprovadas pelo validador como novas, à espera da pessoa. */
/**
 * Texto em cima do rosto só se for de IMPACTO: o letreiro comum fica abaixo do rosto; o marcado
 * `impacto` vai ao centro. Um por Short, e curto, senão vira uma parede de texto na cara.
 */
const IMPACTO_MAX = 24;
function falhasDeImpacto(textos) {
  const imp = (Array.isArray(textos) ? textos : []).filter((t) => t && t.impacto);
  const f = [];
  if (imp.length > 1) f.push('só UM letreiro pode ser de impacto (o único que fica em cima do rosto)');
  for (const t of imp) if (String(t.texto || '').trim().length > IMPACTO_MAX) f.push(`texto de impacto tem até ${IMPACTO_MAX} caracteres ("${String(t.texto).trim()}")`);
  return f;
}
const letreiro = (t) => ({ de: Number(t.de), ate: Number(t.ate), texto: String(t.texto).trim(), ...(t.impacto ? { impacto: true } : {}) });

function guardarPropostas(base, propostas, { pautaId = null, em = tempo.agora() } = {}) {
  const s = garantir(base);
  const cat = catalogo(base);
  const novos = [];
  for (const p of propostas) {
    const take = cat.find((c) => c.id === p.take);
    const id = `sh${Date.now().toString(36)}${novos.length}`;
    s[id] = {
      id, pautaId, criadoEm: em, estado: 'proposta',
      formato: p.formato, take: { id: take.id, nome: take.nome, pasta: take.pasta },
      inicio: Number(p.inicio), fim: Number(p.fim),
      gancho: p.gancho.trim(), textos: p.textos.map(letreiro),
      cta: p.cta.trim(), legenda: p.legenda, censurar: p.censurar || [], porQue: p.por_que || '',
      // a estrutura que o agente declarou: que gatilho abre, e onde está a virada
      tipoGancho: p.tipo_gancho || null, virada: p.virada ? { segundo: Number(p.virada.segundo), oQue: String(p.virada.o_que || '') } : null,
      // o que o agente escreveu, intocado: comparado com o que a pessoa aprova, é o que ensina o agente
      original: { gancho: p.gancho.trim(), textos: p.textos.map(letreiro), cta: p.cta.trim(), inicio: Number(p.inicio), fim: Number(p.fim) },
      censuras: [], rodadas: 0, arquivo: null, motivo: null,
    };
    novos.push(s[id]);
  }
  return novos;
}

/**
 * O teto da EDIÇÃO: 3 min, o que YouTube Shorts e Reels aceitam (o TikTok, 10). Quem edita pode
 * alongar até aí; a PROPOSTA do Cortes vai até 60 s.
 */
const MAX_CORTE_S = 180;

/** A pessoa mexe no texto antes de aprovar. Só o texto: take e trecho mudam pedindo outra proposta. */
function editar(base, id, campos) {
  const sh = buscar(base, id);
  if (sh.estado === 'gerando') throw new Error('o vídeo curto está sendo gerado — espere terminar');
  // o retrato de antes: salvar sem mudar nada NÃO pode rebaixar um Short pronto (clicar em "Salvar
  // alterações" por garantia faria o Short pedir exportação de novo)
  const retrato = () => JSON.stringify([sh.gancho, sh.cta, sh.textos, sh.inicio, sh.fim, sh.removidos || []]);
  const antes = retrato();
  // confere ANTES de mexer: edição recusada não pode deixar o Short pela metade, com o gancho trocado
  // e o resto não
  const novos = Array.isArray(campos.textos) ? campos.textos.filter((t) => String(t.texto || '').trim()).map(letreiro) : sh.textos;
  const inicio = campos.inicio !== undefined && campos.inicio !== '' ? Number(campos.inicio) : sh.inicio;
  const fim = campos.fim !== undefined && campos.fim !== '' ? Number(campos.fim) : sh.fim;
  // o pedaço cortado que ficou fora do corte novo deixa de existir
  const removidos = (Array.isArray(campos.removidos) ? campos.removidos : sh.removidos || []).filter((r) => r.ate > inicio && r.de < fim);
  const trecho = tempoTrecho({ inicio, fim, removidos });
  if (!(inicio >= 0) || !(fim > inicio) || !(trecho >= 5 && trecho <= MAX_CORTE_S)) throw new Error(`o corte precisa ter de 5 s a 3 min ${removidos.length ? '(sem os pedaços cortados)' : '(fim − início)'}`);
  const falhas = falhasDeImpacto(novos);
  if (falhas.length) throw new Error(falhas[0]);
  for (const [k, t] of novos.entries()) if (!(t.ate > t.de) || t.de < 0 || t.ate > trecho + 0.01) throw new Error(`letreiro ${k + 1}: os tempos vão de 0 a ${Math.round(trecho * 10) / 10} s (a duração do vídeo curto)`);
  for (const k of ['gancho', 'cta']) if (typeof campos[k] === 'string') sh[k] = campos[k].trim();
  sh.textos = novos;
  sh.inicio = inicio;
  sh.fim = fim;
  if (removidos.length || sh.removidos) sh.removidos = removidos;
  const mudou = retrato() !== antes;
  if (mudou && (sh.estado === 'pronto' || sh.estado === 'revisar')) sh.estado = 'aprovado'; // texto novo = vídeo curto novo
  return sh;
}

function aprovar(base, id) {
  const sh = buscar(base, id);
  if (ctaVende(sh.cta)) throw new Error('o CTA está vendendo — vídeo curto não vende: troque por algo que leve ao perfil');
  if (!sh.gancho || !(sh.fim > sh.inicio)) throw new Error('o vídeo curto precisa de gancho e de um trecho válido');
  sh.estado = 'aprovado';
  return sh;
}

/** Descartar uma proposta ou um Short: some da lista, e o MP4 (se houver) vai junto. */
function descartar(base, id) {
  const sh = buscar(base, id);
  if (sh.estado === 'gerando') throw new Error('o vídeo curto está sendo gerado — espere terminar');
  if (sh.arquivo) fs.rmSync(sh.arquivo, { force: true });
  delete garantir(base)[id];
  return true;
}

function buscar(base, id) {
  const sh = garantir(base)[id];
  if (!sh) throw new Error(`vídeo curto "${id}" não encontrado — veja com: short`);
  return sh;
}

// ── a privacidade ───────────────────────────────────────────────────────────────────

/** Extrai quadros de um vídeo nos tempos pedidos (segundos do arquivo) para `dir`. */
// a grade do agente Motion: linhas a cada 10% (amarelas, meio transparentes), a do meio mais grossa
const GRADE_W = 540;
const GRADE_H = 960;
function comGrade(rgb, w, h) {
  const px = (x, y) => {
    const i = (y * w + x) * 3;
    rgb[i] = Math.round(rgb[i] * 0.4 + 255 * 0.6);
    rgb[i + 1] = Math.round(rgb[i + 1] * 0.4 + 230 * 0.6);
    rgb[i + 2] = Math.round(rgb[i + 2] * 0.4);
  };
  for (let k = 1; k < 10; k++) {
    const grossa = k === 5 ? 2 : 1;
    for (let g = 0; g < grossa; g++) {
      const x = Math.round((k * w) / 10) + g;
      const y = Math.round((k * h) / 10) + g;
      for (let yy = 0; yy < h; yy++) px(x, yy);
      for (let xx = 0; xx < w; xx++) px(xx, y);
    }
  }
  return rgb;
}
/** Um PNG RGB mínimo (sem dependência): IHDR, IDAT com zlib, IEND. */
function png(w, h, rgb) {
  const zlib = require('node:zlib');
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const bloco = (tipo, dados) => { const t = Buffer.from(tipo); const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, dados]))); return Buffer.concat([tam, t, dados, c]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const linhas = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(linhas, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(linhas)), bloco('IEND', Buffer.alloc(0))]);
}

// `grade`: olhando só a foto, o agente Motion chuta a posição e põe a peça ao lado do objeto. Com uma
// grade de 10% em 10% desenhada no quadro, ele conta.
async function extrairQuadros(base, video, tempos, dir, { grade = false } = {}) {
  const { cli } = estadoProjeto(base);
  fs.mkdirSync(dir, { recursive: true });
  const quadros = [];
  for (const t of tempos) {
    if (grade) {
      // o ffmpeg do Remotion não tem filtro de desenho: ele entrega os pixels e a grade sai daqui
      const cru = path.join(dir, `q-${t.toFixed(2)}.rgb`);
      await rodarNode([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', '-vf', `scale=${GRADE_W}:${GRADE_H}`, '-f', 'image2', '-update', '1', '-c:v', 'rawvideo', '-pix_fmt', 'rgb24', cru], { cwd: projeto(base) });
      if (!fs.existsSync(cru)) continue;
      const arq = path.join(dir, `q-${t.toFixed(2)}.png`);
      fs.writeFileSync(arq, png(GRADE_W, GRADE_H, comGrade(fs.readFileSync(cru), GRADE_W, GRADE_H)));
      fs.rmSync(cru, { force: true });
      quadros.push({ t, arquivo: arq });
      continue;
    }
    const arq = path.join(dir, `q-${t.toFixed(2)}.jpg`);
    await rodarNode([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', '-vf', 'scale=540:-1', arq], { cwd: projeto(base) });
    if (fs.existsSync(arq)) quadros.push({ t, arquivo: arq });
  }
  return quadros;
}

/**
 * A categoria do dado, de uma lista FECHADA. O agente às vezes escreve o que leu junto ("nome: Maria
 * …"), e o que ele leu não pode ser guardado. Corte por tamanho não protege (o nome cabe); só a
 * categoria reconhecida passa, o resto vira "dado".
 */
const CATEGORIAS = ['nome', 'endereço', 'cep', 'cpf', 'cnpj', 'telefone', 'e-mail', 'rastreio', 'pedido', 'código de barras', 'qr', 'remetente', 'nota fiscal', 'tela', 'celular'];
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const categoria = (t) => CATEGORIAS.find((c) => semAcento(t).includes(semAcento(c))) || 'dado';

/**
 * O que se vê mas NÃO se censura: a TELA inteira. Um celular ou monitor em cena costuma ser o próprio
 * assunto do vídeo, e borrar a tela toda estraga o Short. O rótulo que o agente escolhe não é
 * confiável ("tela de celular" vira "tela com dados"), então tela nenhuma é censurada pelo que é.
 * Censura-se o dado que dá para LER nela, com a categoria própria (nome, telefone, pedido…), que vem
 * antes na lista.
 */
const LIBERADAS = ['tela', 'celular'];

const caixaValida = (d) => ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(Number(d[k]))) && Number(d.w) > 0 && Number(d.h) > 0;

/**
 * O agente Privacidade olha os quadros e devolve as caixas. Só posição e categoria voltam: o que
 * ele leu NÃO é guardado (a detecção lê o endereço do comprador; isso não pode virar dado na base).
 */
async function detectar(quadros, dir, { bin = claude.acharClaude(), chamar = claude.chamarClaude } = {}) {
  if (!bin) throw new Error('não achei o Claude Code neste computador — a conferência de privacidade precisa dele');
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'privacidade.md'));
  const saida = [];
  // de 12 em 12 quadros por chamada: imagem demais numa chamada só deixa o agente desatento
  for (let i = 0; i < quadros.length; i += 12) {
    const lote = quadros.slice(i, i + 12);
    const stdin = `Confira estes quadros (abra cada um com Read):\n${lote.map((q) => `- t=${q.t}: ${q.arquivo}`).join('\n')}\n\nResponda só com o bloco json.`;
    const r = await chamar({ bin, args: claude.argumentos(agente, { verImagensEm: dir }), stdin, cwd: dir });
    if (!r.ok) throw new Error(`a conferência de privacidade falhou: ${r.motivo}`);
    const j = claude.extrairJson(r.texto, ['quadros']);
    for (const q of lote) {
      const achado = (j.quadros || []).find((x) => Math.abs(Number(x.t) - q.t) < 0.01);
      // quadro que o agente não respondeu conta como NÃO conferido: é falha, não "limpo"
      if (!achado) throw new Error(`a conferência não respondeu o quadro t=${q.t} — tente de novo`);
      saida.push({ t: q.t, dados: (achado.dados || []).filter(caixaValida).map((d) => ({ o_que: categoria(d.o_que), x: +d.x, y: +d.y, w: +d.w, h: +d.h })).filter((d) => !LIBERADAS.includes(d.o_que)) });
    }
  }
  return saida;
}

const prender = (v) => Math.max(0, Math.min(100, v));

/**
 * As caixas detectadas viram censuras: cada uma vale meio passo antes e depois do quadro onde
 * apareceu (o papel se mexe entre as amostras), com margem. `desloca` converte o tempo do arquivo
 * no tempo do TRECHO (o Short começa no 0).
 */
function paraCensuras(achados, { desloca = 0, meio = PASSO_QUADROS, margem = MARGEM } = {}) {
  const c = [];
  for (const q of achados) {
    for (const d of q.dados) {
      const x = prender(d.x - margem);
      const y = prender(d.y - margem);
      const w = prender(d.x + d.w + margem) - x;
      const h = prender(d.y + d.h + margem) - y;
      const de = Math.max(0, q.t - desloca - meio);
      // a categoria vai junto: a tela mostra "nome", "pedido"… em cada caixa
      c.push({ de, ate: q.t - desloca + meio, o_que: d.o_que, pontos: [{ t: de, x, y, w, h }] });
    }
  }
  return c;
}

/**
 * Achado que cai DENTRO de uma censura já ativa naquele instante: já está borrado. Sem isto, o
 * detector acusa "tela com dados" em cima das próprias caixas borradas e o laço nunca fecha. ≥ 60% da
 * área do achado coberta conta como coberto; o resto, fora das caixas, continua sendo censurado.
 */
function jaCoberto(d, t, censuras) {
  const area = d.w * d.h;
  if (!(area > 0)) return true;
  return censuras.some((c) => {
    if (t < c.de || t > c.ate) return false;
    const p = c.pontos[0];
    const ix = Math.max(0, Math.min(d.x + d.w, p.x + p.w) - Math.max(d.x, p.x));
    const iy = Math.max(0, Math.min(d.y + d.h, p.y + p.h) - Math.max(d.y, p.y));
    return (ix * iy) / area >= 0.6;
  });
}

/**
 * O texto que o PRÓPRIO app escreveu no Short, em % da altura (as posições do componente no Remotion).
 * Sem isto, a conferência depois do render lê um nome na legenda e censura a legenda. O que o app
 * escreve não é dado vazado. O take cru, sem texto nenhum, já foi conferido inteiro antes do render,
 * então nada escapa por aqui.
 */
const FAIXAS_DE_TEXTO = { legenda: [78, 84.5], gancho: [11, 21], letreiro: [68, 76.6], impacto: [39.5, 52.5] };
function sobreTextoDoApp(d, t, sh, { dur = null, marca = null } = {}) {
  const meio = d.y + d.h / 2;
  const dentro = ([de, ate]) => meio >= de - 3 && meio <= ate + 3;
  if (sh.legenda && dentro(FAIXAS_DE_TEXTO.legenda)) return true;
  if (sh.gancho && t <= 2.5 && dentro(FAIXAS_DE_TEXTO.gancho)) return true;
  if ((sh.textos || []).some((x) => t >= x.de && t <= x.ate && dentro(FAIXAS_DE_TEXTO[x.impacto ? 'impacto' : 'letreiro']))) return true;
  // o motion também é desenho do app: o cartão é o perfil do canal e a notificação mostra o endereço
  // dele, nada lido do take
  const cx = d.x + d.w / 2;
  // a marca do canal: pequena no canto e, nos segundos finais, no meio do quadro
  if (marca && (marca.nome || marca.arroba || marca.site || marca.logo) && dur) {
    if (t >= dur - LOGO_FINAL_S) { if (meio >= 38 && meio <= 62) return true; } else if (cx >= 43 && meio <= 8.5) return true;
  }
  return (sh.motion || []).some((m) => t >= m.de && t <= m.ate && (([x0, x1, y0, y1]) => cx >= x0 && cx <= x1 && meio >= y0 && meio <= y1)(areaDoMotion(m)));
}

/**
 * O motion ligado à fala. As peças são desenhadas no Remotion (src/motion do motor); aqui o app só
 * confere o que o agente escreveu e sabe onde cada peça fica, para a privacidade não a censurar.
 */
// o numero: o valor que importa rolando como odômetro ("R$ 80", "14 horas")
const PECAS = ['apontar', 'perfil', 'nfc', 'link', 'presente', 'numero'];
const LOGO_FINAL_S = 3; // a logo animada do fim, no componente do vídeo curto
// [x0, x1, y0, y1] em % do quadro, com folga: as medidas das peças no desenho do motor
function areaDoMotion(m) {
  if (m.tipo === 'link') return [0, 100, 3, 20];
  if (m.tipo === 'perfil') return [m.x - 27, m.x + 27, m.y - 16, m.y + 14];
  if (m.tipo === 'apontar') return [m.x - 20, m.x + 25, m.y - 25, m.y + 6];
  if (m.tipo === 'presente') return [m.x - 25, m.x + 25, m.y - 25, m.y + 25];
  // a placa de um valor curto, medida no render: ~54% da largura e ~14% da altura
  if (m.tipo === 'numero') return [m.x - 30, m.x + 30, m.y - 9, m.y + 9];
  return [m.x - 22, m.x + 22, m.y - 13, m.y + 13];
}
function falhasDoMotion(lista, dur) {
  if (!Array.isArray(lista)) return ['"motion" é uma lista'];
  const f = [];
  const dentro = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
  lista.forEach((m, i) => {
    const n = `motion ${i + 1}`;
    if (!PECAS.includes(m?.tipo)) return f.push(`${n}: a peça é uma de ${PECAS.join(', ')}`);
    if (!(m.de >= 0 && m.ate > m.de + 0.6 && m.ate <= dur + 0.01)) f.push(`${n}: de/até em segundos do vídeo curto (0 a ${dur}), com pelo menos 0,6 s`);
    // os últimos 3 s são da logo animada: uma peça ali bateria nela
    else if (m.ate > dur - LOGO_FINAL_S + 0.01) f.push(`${n}: termina em ${m.ate} s, em cima da logo do fim — o motion acaba até ${Math.round((dur - LOGO_FINAL_S) * 100) / 100} s`);
    if (m.tipo !== 'link' && !(dentro(m.x) && dentro(m.y))) f.push(`${n}: x e y em % do quadro (0 a 100)`);
    if (m.tipo === 'perfil' && !(dentro(m.origem?.x) && dentro(m.origem?.y))) f.push(`${n}: o perfil precisa da "origem" (de onde sai: o objeto ou o celular)`);
    if (m.tipo === 'apontar' && !(String(m.rotulo || '').trim().length >= 2 && String(m.rotulo).length <= 22)) f.push(`${n}: o rótulo tem até 22 caracteres`);
    if (m.tipo === 'link' && !(String(m.titulo || '').trim() && String(m.endereco || '').trim())) f.push(`${n}: a notificação precisa de título e endereço`);
    if (m.tipo === 'numero' && !(/[0-9]/.test(String(m.valor || '')) && String(m.valor).trim().length <= 12)) f.push(`${n}: o número precisa de algarismo e até 12 caracteres ("R$ 80", "14 horas")`);
    if (m.tipo === 'numero' && m.rotulo !== undefined && String(m.rotulo).length > 22) f.push(`${n}: o rótulo do número tem até 22 caracteres`);
  });
  return f;
}
/** Guarda o motion de um Short (conferido); o Short pronto volta a pedir exportação. */
function definirMotion(base, id, motion) {
  const sh = buscar(base, id);
  if (sh.estado === 'gerando') throw new Error('o vídeo curto está sendo gerado — espere terminar');
  const falhas = falhasDoMotion(motion, tempoTrecho(sh));
  if (falhas.length) throw new Error(falhas[0]);
  sh.motion = motion;
  if (sh.estado === 'pronto' || sh.estado === 'revisar') sh.estado = 'aprovado';
  return sh;
}

/** Tira uma peça do motion (a `i`); as outras ficam como estão. */
function tirarMotion(base, id, i) {
  const sh = buscar(base, id);
  if (!(sh.motion || [])[Number(i)]) throw new Error(`a peça de motion ${i} não existe neste vídeo curto`);
  return definirMotion(base, id, sh.motion.filter((_, k) => k !== Number(i)));
}

/**
 * As correções da legenda: o whisper erra sempre os mesmos nomes. Corrigir só o arquivo não basta,
 * porque uma transcrição nova traria o erro de volta. A lista mora na base e vale para toda
 * exportação. A troca é da palavra INTEIRA, e a pontuação em volta fica.
 */
function corrigirLegenda(arquivo, trocas) {
  if (!trocas || !Object.keys(trocas).length || !fs.existsSync(arquivo)) return 0;
  const caps = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  let n = 0;
  for (const c of caps) {
    const novo = c.text.replace(/[\p{L}\p{N}]+/gu, (p) => (Object.hasOwn(trocas, p) ? trocas[p] : p));
    if (novo !== c.text) { c.text = novo; n++; }
  }
  if (n) fs.writeFileSync(arquivo, JSON.stringify(caps, null, 2));
  return n;
}
function trocarNaLegenda(base, errado, certo) {
  const e = String(errado || '').trim();
  const c = String(certo || '').trim();
  if (!/^[\p{L}\p{N}]+$/u.test(e) || !c) throw new Error('a troca é de uma palavra por outra (ex.: Bya → Bia)');
  base.canal = base.canal || {};
  base.canal.legendaTrocas = { ...(base.canal.legendaTrocas || {}), [e]: c };
  return base.canal.legendaTrocas;
}

/** O trecho do take no projeto Remotion; a legenda dele mora ao lado, com o mesmo nome em .json. */
// com pedaço cortado no meio, o nome diz quais: o trecho emendado é outro arquivo (e outra legenda)
const arquivoDoTrecho = (dir, sh) => {
  const sem = [...(sh.removidos || [])].filter((r) => r.ate > sh.inicio && r.de < sh.fim).sort((a, b) => a.de - b.de).map((r) => `${r.de}_${r.ate}`);
  return path.join(dir, 'public', 'takes', `${path.basename(sh.take.nome, path.extname(sh.take.nome))}-${sh.inicio}-${sh.fim}${sem.length ? `-sem-${sem.join('-')}` : ''}.mp4`);
};

/**
 * A legenda no estúdio: assistir dentro do app e corrigir clicando na palavra. A dúvida do whisper
 * vira amarelo na tela: abaixo de 40% de certeza. Isso marca ~10% das palavras, e entre elas quase
 * sempre os nomes próprios errados.
 */
const DUVIDA = 0.4;

function legendaDoShort(base, id) {
  const sh = buscar(base, id);
  if (!sh.legenda) throw new Error('este vídeo curto está sem legenda');
  const arquivo = arquivoDoTrecho(projeto(base), sh).replace(/\.mp4$/, '.json');
  // corte mudado depois da exportação = trecho novo, sem legenda ainda. Não é erro: a tela oferece
  // fazer
  if (!fs.existsSync(arquivo)) return { arquivo, palavras: [], desatualizado: false, falta: true };
  const caps = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const palavras = caps.map((c, i) => ({ i, texto: String(c.text).trim(), de: c.startMs / 1000, ate: c.endMs / 1000, certeza: c.confidence ?? 1, duvida: (c.confidence ?? 1) < DUVIDA }));
  // corrigiu depois de exportar: o vídeo ainda mostra a legenda velha
  const desatualizado = !!(sh.legendaEditadaEm && sh.geradoEm && sh.legendaEditadaEm > sh.geradoEm);
  return { arquivo, palavras, desatualizado, falta: false };
}

/**
 * Corrige a palavra `i` da legenda deste Short. Se vier só a palavra, a pontuação em volta fica
 * ("Lya," → "Lia,"); se vier com pontuação, vale o que foi escrito. `sempre` guarda a troca
 * na lista da base (trocarNaLegenda), que vale para as próximas transcrições.
 */
/** A legenda deste corte para mexer; sem ela feita, diz como fazer. */
function legendaParaEditar(base, id) {
  const { arquivo, falta } = legendaDoShort(base, id);
  if (falta) throw new Error(`faça a legenda deste corte antes (short ${id} legenda fazer, ou o botão na aba Legenda)`);
  return { arquivo, caps: JSON.parse(fs.readFileSync(arquivo, 'utf8')) };
}

function corrigirPalavra(base, id, i, novo, { sempre = false, em = tempo.agora() } = {}) {
  const sh = buscar(base, id);
  const { arquivo, caps } = legendaParaEditar(base, id);
  const c = caps[Number(i)];
  if (!c) throw new Error(`a palavra ${i} não existe nesta legenda`);
  const n = String(novo || '').trim();
  if (!n) throw new Error('a palavra nova está vazia');
  const [, espaco, antes, miolo, depois] = /^(\s*)([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(c.text);
  const comPontuacao = /^[^\p{L}\p{N}]|[^\p{L}\p{N}]$/u.test(n);
  c.text = espaco + (comPontuacao ? n : antes + n + depois);
  fs.writeFileSync(arquivo, JSON.stringify(caps, null, 2));
  if (sempre && miolo && /^[\p{L}\p{N}]+$/u.test(miolo)) trocarNaLegenda(base, miolo, n.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
  sh.legendaEditadaEm = em;
  return sh;
}

/** Apaga a palavra `i` (o whisper ouviu o que não foi dito, ou quem fala gaguejou). */
function apagarPalavra(base, id, i, { em = tempo.agora() } = {}) {
  const sh = buscar(base, id);
  const { arquivo, caps } = legendaParaEditar(base, id);
  if (!caps[Number(i)]) throw new Error(`a palavra ${i} não existe nesta legenda`);
  caps.splice(Number(i), 1);
  // a nova primeira palavra não leva o espaço da frente
  if (Number(i) === 0 && caps[0]) caps[0].text = caps[0].text.trimStart();
  fs.writeFileSync(arquivo, JSON.stringify(caps, null, 2));
  sh.legendaEditadaEm = em;
  return sh;
}

/**
 * Põe uma palavra que o whisper não ouviu DEPOIS da palavra `depois` (-1 = no começo). Ela ocupa o
 * silêncio até a próxima; sem silêncio, divide o tempo da palavra de antes ao meio.
 */
function inserirPalavra(base, id, depois, texto, { em = tempo.agora() } = {}) {
  const sh = buscar(base, id);
  const n = String(texto || '').trim();
  if (!n) throw new Error('a palavra nova está vazia');
  const { arquivo, caps } = legendaParaEditar(base, id);
  const k = Number(depois);
  if (!(k >= -1 && k < caps.length)) throw new Error(`a palavra ${depois} não existe nesta legenda`);
  const antes = caps[k] || null;
  const prox = caps[k + 1] || null;
  let de = antes ? antes.endMs : Math.max(0, (prox?.startMs ?? 0) - 400);
  let ate = prox ? prox.startMs : de + 400;
  if (ate - de < 120 && antes) {
    // sem silêncio: a de antes fica com a primeira metade do tempo dela, a nova com a segunda
    const meio = Math.round((antes.startMs + antes.endMs) / 2);
    de = meio;
    ate = antes.endMs;
    antes.endMs = meio;
  }
  if (k === -1 && prox) prox.text = ` ${prox.text.trimStart()}`;
  caps.splice(k + 1, 0, { text: k === -1 ? n : ` ${n}`, startMs: de, endMs: ate, timestampMs: Math.round((de + ate) / 2), confidence: 1 });
  fs.writeFileSync(arquivo, JSON.stringify(caps, null, 2));
  sh.legendaEditadaEm = em;
  return sh;
}

/** Liga ou desliga a legenda do Short. Mudou: o vídeo pronto precisa sair de novo. */
function definirLegenda(base, id, ligada) {
  const sh = buscar(base, id);
  if (sh.estado === 'gerando') throw new Error('o vídeo curto está sendo gerado — espere terminar');
  if (!!sh.legenda === !!ligada) return sh;
  sh.legenda = !!ligada;
  if (sh.estado === 'pronto' || sh.estado === 'revisar') sh.estado = 'aprovado';
  return sh;
}

/**
 * Faz a legenda deste corte SEM exportar: traz o trecho do Drive e roda o whisper. É o que deixa
 * corrigir a legenda depois de um aparo, antes de gastar uma exportação inteira.
 * Liga a legenda do Short. Quem chama grava na base fresca: leva de 1 a alguns minutos.
 */
async function fazerLegenda(base, id, { diretorioDados, aoAndar = () => {}, preparar = prepararTrecho } = {}) {
  const sh = buscar(base, id);
  await preparar(base, sh, { diretorioDados, aoAndar, legenda: true });
  definirLegenda(base, id, true);
  return legendaDoShort(base, id);
}

/** O vídeo que a tela toca: só o arquivo pronto, dentro de out/ do projeto (nada de caminho solto). */
function videoDoShort(base, id) {
  const sh = buscar(base, id);
  const saida = path.join(projeto(base), 'out');
  if (!sh.arquivo || path.dirname(sh.arquivo) !== saida || !fs.existsSync(sh.arquivo)) throw new Error('esse vídeo curto não tem arquivo pronto');
  return sh.arquivo;
}

// ── o estúdio: linha do tempo, aparo, censuras e conferência ────────────
//
// Selecionar a fala marca entrada e saída, e elas grudam na borda mais próxima. A borda é a do
// momento do catálogo, que o agente Olho marcou.

/** O aparo gruda na borda de um momento a menos disto (s). */
const IMA_S = 0.8;
const r2 = (v) => Math.round(v * 100) / 100;
const takeDoShort = (base, sh) => catalogo(base).find((c) => c.id === sh.take?.id) || null;
const meioDeMomento = (momentos, t) => momentos.find((m) => t > m.de + 0.01 && t < m.ate - 0.01);

/** O take inteiro, os momentos, o corte e o que vai em cima dele: o que a linha do tempo desenha. */
function linhaDoTempo(base, id) {
  const sh = buscar(base, id);
  const take = takeDoShort(base, sh);
  const momentos = take?.momentos || [];
  const avisos = [];
  const mf = meioDeMomento(momentos, sh.fim);
  if (mf) avisos.push(`o corte termina no meio do momento ${mf.de}–${mf.ate} s${mf.o_que ? ` (${mf.o_que})` : ''}: termine em ${mf.ate} s ou até ${mf.de} s`);
  const mi = meioDeMomento(momentos, sh.inicio);
  if (mi) avisos.push(`o corte começa no meio do momento ${mi.de}–${mi.ate} s`);
  // o vídeo na tela é o que foi EXPORTADO: com o corte mudado depois, a cabeça de leitura anda
  // pelo corte velho, e a tela avisa
  const exportado = sh.exportado ? { ...sh.exportado, partes: partesDoCorte(sh.exportado) } : null;
  const agora = { inicio: sh.inicio, fim: sh.fim, removidos: sh.removidos || [] };
  const videoVelho = !!sh.arquivo && (exportado ? JSON.stringify(partesDoCorte(agora)) !== JSON.stringify(exportado.partes) : sh.estado !== 'pronto');
  return { take: { nome: sh.take?.nome || '', segundos: take?.segundos ?? sh.fim }, momentos, corte: { ...agora, partes: partesDoCorte(agora), segundos: tempoTrecho(agora) }, exportado, videoVelho, gancho: sh.gancho, textos: sh.textos || [], motion: sh.motion || [], censuras: sh.censuras || [], legenda: !!sh.legenda, avisos };
}

/**
 * Apara o corte pelas bordas. Cada ponta gruda na borda de momento mais perto (até IMA_S); os
 * letreiros e o motion ficam no mesmo ponto DO TAKE (o que sai do corte sai, com aviso); o resto
 * das regras é o do `editar` (5 s a 3 min, letreiros dentro). Corte novo = trecho novo: exportar de novo.
 */
function aparar(base, id, { inicio, fim } = {}) {
  const sh = buscar(base, id);
  const take = takeDoShort(base, sh);
  const bordas = (take?.momentos || []).flatMap((m) => [m.de, m.ate]);
  const ima = (t) => {
    const perto = bordas.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), Infinity);
    return Math.abs(perto - t) <= IMA_S ? perto : Math.round(t * 10) / 10;
  };
  const ni = inicio !== undefined ? Math.max(0, ima(Number(inicio))) : sh.inicio;
  let nf = fim !== undefined ? ima(Number(fim)) : sh.fim;
  if (take?.segundos) nf = Math.min(nf, take.segundos);
  return recortar(base, id, { inicio: ni, fim: nf, removidos: sh.removidos || [] });
}

/** O corte novo (pontas e pedaços de dentro), com letreiro e motion levados pelo ponto do take. */
function recortar(base, id, novo, { devolver = null } = {}) {
  const sh = buscar(base, id);
  const velho = { inicio: sh.inicio, fim: sh.fim, removidos: sh.removidos || [] };
  const avisos = [];
  const levou = { textos: [], motion: [] };
  let textos = levarAoCorte(sh.textos, velho, novo, (x) => `o letreiro "${x.texto}"`, avisos, levou.textos);
  let motion = levarAoCorte(sh.motion, velho, novo, (x) => `o motion "${x.tipo}"`, avisos, levou.motion);
  if (devolver) {
    // o que o pedaço devolvido tinha levado volta, no mesmo ponto do take
    const pn = partesDoCorte(novo);
    const volta = (lista) => (lista || []).flatMap((x) => {
      const de = paraShort(pn, x.de);
      const ate = paraShort(pn, x.ate);
      return de === null || ate === null || !(ate > de) ? [] : [{ ...x, de, ate }];
    });
    textos = [...textos, ...volta(devolver.textos)].sort((a, b) => a.de - b.de);
    motion = [...motion, ...volta(devolver.motion)].sort((a, b) => a.de - b.de);
  }
  editar(base, id, { ...novo, textos });
  sh.motion = motion;
  avisos.push(...linhaDoTempo(base, id).avisos);
  return { short: sh, avisos, levou };
}

/**
 * Tira um pedaço de dentro do corte (segundos DO TAKE). Pedaço que encosta numa ponta é aparo, não
 * buraco: vira `aparar`. Pedaços que se encostam viram um só.
 */
const REMOVER_MIN_S = 0.3;
function remover(base, id, { de, ate } = {}) {
  const sh = buscar(base, id);
  let a = r2(Math.max(Number(de), sh.inicio));
  let b = r2(Math.min(Number(ate), sh.fim));
  if (!(b - a >= REMOVER_MIN_S)) throw new Error(`marque um pedaço de pelo menos ${String(REMOVER_MIN_S).replace('.', ',')} s dentro do corte`);
  // dentro de meio segundo da ponta: é aparar (sobraria um fiapo de vídeo antes do buraco)
  if (a <= sh.inicio + 0.5) return recortar(base, id, { inicio: b, fim: sh.fim, removidos: sh.removidos || [] });
  if (b >= sh.fim - 0.5) return recortar(base, id, { inicio: sh.inicio, fim: a, removidos: sh.removidos || [] });
  const novo = { de: a, ate: b };
  const juntos = [];
  for (const r of [...(sh.removidos || []), novo].sort((x, y) => x.de - y.de)) {
    const ultimo = juntos.at(-1);
    if (ultimo && r.de <= ultimo.ate + 0.01) {
      ultimo.ate = Math.max(ultimo.ate, r.ate);
      ultimo.levou = juntarLevou(ultimo.levou, r.levou);
      if (r === novo) ultimo.novo = true;
    } else juntos.push({ ...r, ...(r === novo ? { novo: true } : {}) });
  }
  const resultado = recortar(base, id, { inicio: sh.inicio, fim: sh.fim, removidos: juntos.map(({ novo: _n, ...r }) => r) });
  // o que caiu agora fica guardado no pedaço que o levou
  const i = juntos.findIndex((r) => r.novo);
  const alvo = sh.removidos[i];
  if (alvo && (resultado.levou.textos.length || resultado.levou.motion.length)) alvo.levou = juntarLevou(alvo.levou, resultado.levou);
  return resultado;
}
const juntarLevou = (a, b) => (a || b ? { textos: [...(a?.textos || []), ...(b?.textos || [])], motion: [...(a?.motion || []), ...(b?.motion || [])] } : undefined);

/** Devolve um pedaço cortado (o `i` da lista de removidos). */
function restaurar(base, id, i) {
  const sh = buscar(base, id);
  const lista = sh.removidos || [];
  if (!lista[Number(i)]) throw new Error(`o pedaço cortado ${i} não existe neste vídeo`);
  return recortar(base, id, { inicio: sh.inicio, fim: sh.fim, removidos: lista.filter((_, k) => k !== Number(i)) }, { devolver: lista[Number(i)].levou });
}

/**
 * A mesma caixa em quadros vizinhos: tempos que se encostam e área que se sobrepõe em 60% da menor.
 * O detector marca o mesmo nome a cada meio segundo, e cada marca vira uma censura; liberar "esta
 * caixa" vale para o objeto, não para meio segundo dele.
 */
const area = (b) => b.w * b.h;
const sobrepoe = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const mesmaCaixa = (c, l) => c.de <= l.ate + 0.01 && c.ate >= l.de - 0.01 && sobrepoe(c.pontos[0], l.pontos[0]) >= 0.6 * Math.min(area(c.pontos[0]), area(l.pontos[0]));

/**
 * Libera uma censura. Sai deste Short, fica em `liberadas` (o `gerar` não a põe de volta) e entra na
 * lista que o agente Privacidade lê como exemplo do que a pessoa libera.
 */
function liberarCensura(base, id, i, { em = tempo.agora() } = {}) {
  const sh = buscar(base, id);
  const c = (sh.censuras || [])[Number(i)];
  if (!c) throw new Error(`a censura ${i} não existe neste vídeo`);
  // o grupo: a caixa escolhida e as vizinhas que são o mesmo objeto, em cadeia
  const grupo = new Set([c]);
  for (let achou = true; achou; ) {
    achou = false;
    for (const o of sh.censuras) if (!grupo.has(o) && [...grupo].some((g) => mesmaCaixa(o, g))) { grupo.add(o); achou = true; }
  }
  sh.censuras = sh.censuras.filter((o) => !grupo.has(o));
  sh.liberadas = [...(sh.liberadas || []), ...[...grupo].map((o) => ({ ...o, em }))];
  base.canal.privacidadeLiberadas = [...(base.canal.privacidadeLiberadas || []), { o_que: c.o_que || 'dado', em, short: id }].slice(-50);
  if (sh.estado === 'pronto' || sh.estado === 'revisar') sh.estado = 'aprovado';
  return sh;
}

// palavras com maiúscula que não são nome de gente: o app não pergunta por elas
const MARCAS = new Set(['instagram', 'tiktok', 'youtube', 'whatsapp', 'google', 'iphone', 'android', 'nfc', 'pix', 'shopee', 'facebook', 'capcut']);
/** Nomes próprios da legenda: maiúscula fora do começo de frase, que a pessoa ainda não confirmou. */
function nomesProprios(palavras, confirmados = []) {
  const ja = new Set(confirmados.map((x) => x.toLowerCase()));
  const nomes = [];
  palavras.forEach((p, i) => {
    const limpa = p.texto.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (!limpa || i === 0 || !/^\p{Lu}/u.test(limpa)) return;
    if (/[.!?]$/.test(palavras[i - 1].texto)) return;
    if (MARCAS.has(limpa.toLowerCase()) || ja.has(limpa.toLowerCase()) || nomes.includes(limpa)) return;
    nomes.push(limpa);
  });
  return nomes;
}

/** A conferência antes do Drive: as regras, uma por uma. `pode` = nada que trave. */
function conferencia(base, id) {
  const sh = buscar(base, id);
  const l = linhaDoTempo(base, id);
  const itens = [];
  // O que é julgamento (o momento do catálogo do Olho, que é aproximado; o letreiro; a chamada, que vai
  // na legenda do post e não no vídeo; o nome na legenda) só AVISA. Trava só o que não pode sair: dado
  // pessoal à mostra e o vídeo que não é o de agora.
  const m = meioDeMomento(l.momentos, sh.fim);
  itens.push(m ? { ok: false, aviso: true, texto: `Termina no meio do momento ${m.de}–${m.ate} s (o catálogo é aproximado: confira na prévia)` } : { ok: true, texto: `Termina no fim de um momento (${sh.fim} s), sem cortar fala` });
  const falhas = falhasDeImpacto(sh.textos || []);
  itens.push(falhas.length ? { ok: false, aviso: true, texto: falhas[0] } : { ok: true, texto: `Texto fora do rosto: ${(sh.textos || []).filter((t) => t.impacto).length} letreiro de impacto` });
  itens.push(ctaVende(sh.cta) ? { ok: false, aviso: true, texto: `A chamada vende: "${sh.cta}"` } : { ok: true, texto: `A chamada não vende: "${sh.cta}"` });
  const ultima = (sh.relatorio || []).filter((r) => String(r.etapa).startsWith('depois')).slice(-1)[0];
  const sobrou = ultima ? ultima.achados.length : 0;
  itens.push({ ok: !sobrou && sh.estado !== 'revisar', trava: true, texto: `${(sh.censuras || []).length} censura(s); ${sobrou ? 'ainda aparece dado pessoal' : 'nenhum dado legível encontrado'}` });
  if (sh.legenda) {
    try {
      const lg = legendaDoShort(base, id);
      if (lg.falta) itens.push({ ok: false, trava: true, texto: 'A legenda deste corte ainda não foi feita: exporte de novo' });
      const nomes = nomesProprios(lg.palavras, Object.values(base.canal?.legendaTrocas || {}));
      if (nomes.length) itens.push({ ok: true, aviso: true, texto: `Nome próprio na legenda: ${nomes.join(', ')}. Está certo?` });
      if (lg.desatualizado) itens.push({ ok: false, trava: true, texto: 'A legenda mudou depois da exportação: exporte de novo' });
    } catch {
      // sem legenda feita ainda: o "exportado" abaixo já trava
    }
  }
  itens.push(sh.estado === 'pronto' && sh.arquivo ? { ok: true, trava: true, texto: 'Exportado e conferido pela privacidade' } : { ok: false, trava: true, texto: 'Ainda não está exportado' });
  return { itens, pode: itens.filter((i) => i.trava).every((i) => i.ok) };
}

/** Quadros que viram imagem para a tela; o arquivo some do disco na hora (o take mostra dado pessoal). */
async function quadrosEmImagem(base, video, tempos, { extrair = extrairQuadros } = {}) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-quadros-'));
  try {
    const qs = await extrair(base, video, tempos, pasta);
    return qs.map((q) => ({ t: q.t, imagem: `data:image/${/\.png$/i.test(q.arquivo) ? 'png' : 'jpeg'};base64,${fs.readFileSync(q.arquivo).toString('base64')}` }));
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/** O quadro de uma censura, SEM o borrão (do trecho do take), para a pessoa decidir se libera. */
async function quadroDaCensura(base, id, i, opcoes = {}) {
  const sh = buscar(base, id);
  const c = (sh.censuras || [])[Number(i)];
  if (!c) throw new Error(`a censura ${i} não existe neste vídeo`);
  const trecho = arquivoDoTrecho(projeto(base), sh);
  const video = fs.existsSync(trecho) ? trecho : sh.arquivo;
  return (await quadrosEmImagem(base, video, [r2((c.de + c.ate) / 2)], opcoes))[0] || null;
}

/** A grade da conferência: um quadro a cada 2,5 s do Short pronto (já censurado). */
async function quadrosDaConferencia(base, id, opcoes = {}) {
  const sh = buscar(base, id);
  const dur = tempoTrecho(sh);
  const tempos = [];
  for (let t = 0.5; t < dur - 0.2; t += 2.5) tempos.push(r2(t));
  return quadrosEmImagem(base, sh.arquivo, tempos, opcoes);
}

// ── gerar ───────────────────────────────────────────────────────────────────────────

/**
 * O corte no meio. Além de aparar as pontas, dá para tirar pedaços de dentro (`removidos`, em
 * segundos DO TAKE): o Short vira as partes que ficam, emendadas. Letreiro, motion e legenda são
 * contados no tempo do Short já emendado.
 */
function partesDoCorte({ inicio, fim, removidos = [] }) {
  const rs = (removidos || []).filter((r) => r.ate > inicio && r.de < fim).sort((a, b) => a.de - b.de);
  const partes = [];
  let a = Number(inicio);
  for (const r of rs) {
    if (r.de > a) partes.push([a, r.de]);
    a = Math.max(a, r.ate);
  }
  if (fim > a) partes.push([a, Number(fim)]);
  return partes;
}
const tempoTrecho = (sh) => r2(partesDoCorte(sh).reduce((s, [a, b]) => s + (b - a), 0));
/** Segundo do Short → segundo do take. */
function paraTake(partes, t) {
  let antes = 0;
  for (const [a, b] of partes) {
    if (t <= antes + (b - a) + 1e-9) return r2(a + (t - antes));
    antes += b - a;
  }
  return partes.length ? partes.at(-1)[1] : 0;
}
/**
 * Segundo do take → segundo do Short; `null` se ele foi cortado fora. `lado` decide o que fazer
 * com o segundo que caiu num pedaço cortado: "depois" pula para o começo da parte seguinte,
 * "antes" volta para o fim da anterior (é o que encolhe um letreiro que atravessa o corte).
 */
function paraShort(partes, t, lado = null) {
  let antes = 0;
  for (const [a, b] of partes) {
    if (t >= a - 1e-9 && t <= b + 1e-9) return r2(antes + (t - a));
    if (t < a) return lado === 'depois' ? r2(antes) : lado === 'antes' && antes > 0 ? r2(antes) : null;
    antes += b - a;
  }
  return lado === 'antes' && antes > 0 ? r2(antes) : null;
}
/**
 * Leva letreiros e motion do corte velho para o novo, pelo ponto DO TAKE. O que saiu das pontas
 * sai ("ficou fora do corte"); o que caiu inteiro num pedaço cortado sai também; o que atravessa
 * um pedaço cortado encolhe.
 */
function levarAoCorte(lista, velho, novo, nome, avisos, saiu = []) {
  const pv = partesDoCorte(velho);
  const pn = partesDoCorte(novo);
  return (lista || []).flatMap((x) => {
    const a = paraTake(pv, x.de);
    const b = paraTake(pv, x.ate);
    if (a < novo.inicio - 0.01 || b > novo.fim + 0.01) return avisos.push(`${nome(x)} ficou fora do corte e saiu`), [];
    const de = paraShort(pn, a, 'depois');
    const ate = paraShort(pn, b, 'antes');
    // perdeu mais da metade, ou ficou curta demais para ser lida: sai (um motion de 4 s que encolhe
    // para 0,4 s fica abaixo do mínimo, que é 0,6 s)
    if (de === null || ate === null || ate - de < Math.max(Math.min(0.7, x.ate - x.de - 0.01), (x.ate - x.de) / 2)) {
      // guardado no ponto do take: devolver o pedaço devolve a peça (o ↺ é desfazer)
      saiu.push({ ...x, de: a, ate: b });
      return avisos.push(`${nome(x)} caiu no pedaço cortado e saiu`), [];
    }
    return [{ ...x, de, ate }];
  });
}

/** A duração real de um vídeo, pelo ffprobe do Remotion. 0 se não der para medir. */
async function duracaoDe(base, arquivo) {
  const { cli, dir } = estadoProjeto(base);
  try {
    const out = await rodarNode([cli, 'ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', arquivo], { cwd: dir });
    return Number(out.trim()) || 0;
  } catch {
    return 0;
  }
}

/**
 * O som do Short em −14 LUFS, pico em −1 dBTP: o padrão do vídeo para web. Sem isto cada Short sai com
 * o volume do take, e no celular um fica baixinho do lado do outro. Duas passadas do loudnorm (EBU
 * R128): a primeira mede, a segunda aplica com os números medidos, em modo linear, sem "bombear" a
 * fala. O vídeo é copiado. Sem áudio, ou sem a medição, o arquivo fica como está (null).
 */
const LUFS = -14;
async function normalizarSom(base, arquivo, { rodar = rodarNode } = {}) {
  const { cli, dir } = estadoProjeto(base);
  // pico em −1,5: o AAC da segunda passada sobe o pico (com −1 pedido, o arquivo sai em −0,9)
  const alvo = `I=${LUFS}:TP=-1.5:LRA=11`;
  // -vn: a medição é só do som; o ffmpeg do Remotion não tem o codificador de vídeo nulo
  const m = await rodar([cli, 'ffmpeg', '-hide_banner', '-nostats', '-i', arquivo, '-vn', '-af', `loudnorm=${alvo}:print_format=json`, '-f', 'null', '-'], { cwd: dir, comErros: true, tempoLimite: 10 * 60 * 1000 });
  const json = /\{[^{}]*"input_i"[^{}]*\}/.exec(m.erros || '');
  if (!json) return null;
  const d = JSON.parse(json[0]);
  if (!Number.isFinite(Number(d.input_i)) || Number(d.input_i) < -70) return null; // silêncio: nada a normalizar
  const tmp = arquivo.replace(/\.mp4$/, '.som.mp4');
  await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-i', arquivo, '-af', `loudnorm=${alvo}:measured_I=${d.input_i}:measured_TP=${d.input_tp}:measured_LRA=${d.input_lra}:measured_thresh=${d.input_thresh}:offset=${d.target_offset}:linear=true`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', tmp], { cwd: dir, comErros: true, tempoLimite: 10 * 60 * 1000 });
  fs.renameSync(tmp, arquivo);
  return { antes: Number(d.input_i), depois: LUFS };
}

/** O trecho do take, vertical 1080×1920 H.264 30 fps, lido do Drive pelo ffmpeg do Remotion. */
/**
 * O Drive nega o download com 403 quando a cota por minuto estoura (logo depois do Olho, por
 * exemplo), e o ffmpeg pode gravar um "trecho" de poucos bytes que a legenda não lê. Por isso o trecho
 * só vale se for um vídeo de verdade; se não, espera a cota voltar e tenta de novo.
 */
const ESPERAS_DO_DRIVE_S = [30, 60];
async function trechoDoDrive(opcoes, { esperar = (s) => new Promise((ok) => setTimeout(ok, s * 1000)), baixarFn = trechoDoDriveUmaVez, duracaoFn = duracaoDe } = {}) {
  for (let i = 0; ; i++) {
    let erro = null;
    try {
      await baixarFn(opcoes);
      if (fs.statSync(opcoes.destino).size >= 64 * 1024 && (await duracaoFn(opcoes.base, opcoes.destino)) > 0) return;
      erro = new Error('o Drive não entregou o vídeo (veio um arquivo ilegível)');
    } catch (e) {
      erro = e;
    }
    fs.rmSync(opcoes.destino, { force: true });
    if (i >= ESPERAS_DO_DRIVE_S.length) throw new Error(`não deu para trazer o trecho do Drive: ${erro.message} — a cota do Drive pode ter estourado; tente de novo em alguns minutos`);
    await esperar(ESPERAS_DO_DRIVE_S[i]);
  }
}

/**
 * Uma ponte local entre o ffmpeg e o Drive. O ffmpeg pede "do byte N até o fim", e o Drive conta cada
 * pedido assim como um download do arquivo inteiro: depois do Olho e de algumas tentativas, um take
 * grande dá "downloadQuotaExceeded" e nenhum Short dele exporta. Pedaços FECHADOS continuam passando,
 * então a ponte responde ao ffmpeg buscando de 4 em 4 MB.
 */
const PEDACO_DA_PONTE = 4 * 1024 * 1024;
async function ponteDoDrive(urlDrive, token, { buscar = fetch } = {}) {
  const http = require('node:http');
  const pedir = (a, b) => buscar(urlDrive, { headers: { authorization: `Bearer ${token}`, range: `bytes=${a}-${b}` } });
  const r0 = await pedir(0, 0);
  if (r0.status !== 206) throw new Error(`o Drive respondeu ${r0.status}: ${(await r0.text()).slice(0, 200)}`);
  await r0.arrayBuffer();
  const total = Number(String(r0.headers.get('content-range') || '').split('/')[1]);
  if (!(total > 0)) throw new Error('o Drive não disse o tamanho do arquivo');
  // blocos alinhados, guardados: há take com o áudio no começo do arquivo e o vídeo mais de 100 MB
  // adiante, e o ffmpeg salta entre os dois a cada quadro. Sem guardar, cada salto rebaixaria 4 MB
  const blocos = new Map();
  const blocoDe = (k) => {
    if (!blocos.has(k)) {
      const p = pedir(k * PEDACO_DA_PONTE, Math.min(total, (k + 1) * PEDACO_DA_PONTE) - 1).then(async (r) => {
        if (r.status !== 206) throw new Error(`Drive ${r.status}`);
        return Buffer.from(await r.arrayBuffer());
      });
      p.catch(() => blocos.delete(k));
      blocos.set(k, p);
      if (blocos.size > 64) blocos.delete(blocos.keys().next().value); // até 256 MB na memória
    }
    const p = blocos.get(k);
    blocos.delete(k);
    blocos.set(k, p); // o mais usado vai para o fim: sai primeiro o que ninguém pede faz tempo
    return p;
  };
  const servidor = http.createServer(async (req, res) => {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const de = m ? Number(m[1]) : 0;
    const ate = m && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    if (de >= total) { res.writeHead(416, { 'content-range': `bytes */${total}` }); return res.end(); }
    res.writeHead(m ? 206 : 200, { 'accept-ranges': 'bytes', 'content-type': 'video/mp4', 'content-length': ate - de + 1, ...(m ? { 'content-range': `bytes ${de}-${ate}/${total}` } : {}) });
    let fechou = false;
    res.on('close', () => (fechou = true));
    try {
      for (let a = de; a <= ate && !fechou; ) {
        const k = Math.floor(a / PEDACO_DA_PONTE);
        // os 3 blocos seguintes já vêm em paralelo: um por vez, um trecho de 10 s levava 72 s
        for (let j = 1; j <= 3 && (k + j) * PEDACO_DA_PONTE <= ate; j++) blocoDe(k + j).catch(() => {});
        const bloco = await blocoDe(k);
        const fatia = bloco.subarray(a - k * PEDACO_DA_PONTE, Math.min(bloco.length, ate - k * PEDACO_DA_PONTE + 1));
        a += fatia.length;
        if (!fechou && !res.write(fatia)) await new Promise((ok) => res.once('drain', ok).once('close', ok));
      }
      res.end();
    } catch {
      res.destroy();
    }
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${servidor.address().port}/take.mp4`, fechar: () => new Promise((ok) => { servidor.closeAllConnections?.(); servidor.close(() => ok()); }) };
}

async function trechoDoDriveUmaVez({ base, sh, destino, diretorioDados }) {
  const google = require('./google');
  const { cli, dir } = estadoProjeto(base);
  const token = await google.token(diretorioDados, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
  const ponte = await ponteDoDrive(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(sh.take.id)}?alt=media&supportsAllDrives=true`, token);
  try {
    await baixarPelaPonte({ cli, dir, sh, destino, url: ponte.url });
  } finally {
    await ponte.fechar();
  }
}

async function baixarPelaPonte({ cli, dir, sh, destino, url }) {
  // grava num temporário: trecho interrompido não pode passar por pronto na próxima vez
  const tmp = destino.replace(/\.mp4$/, '.parcial.mp4');
  const partes = partesDoCorte(sh);
  // -reconnect: o Drive derruba a conexão no meio dos takes longos (alguns GB) e, sem isto, o
  // ffmpeg termina sem erro com um vídeo de poucos segundos
  const baixar = (a, b, saida) => rodarNode([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '10', '-ss', String(a), '-i', url, '-t', String(r2(b - a)),
    '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920', '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-b:a', '160k', '-movflags', '+faststart', saida], { cwd: dir, tempoLimite: 30 * 60 * 1000 });
  if (partes.length === 1) {
    await baixar(partes[0][0], partes[0][1], tmp);
  } else {
    // com pedaço cortado no meio: cada parte vem do Drive sozinha e o ffmpeg emenda.
    // Todas saem com o mesmo codec e a mesma taxa, então a emenda é cópia, sem recodificar
    const pedacos = [];
    try {
      for (const [k, [a, b]] of partes.entries()) {
        const saida = destino.replace(/\.mp4$/, `.parte${k}.parcial.mp4`);
        await baixar(a, b, saida);
        pedacos.push(saida);
      }
      const lista = destino.replace(/\.mp4$/, '.partes.txt');
      fs.writeFileSync(lista, pedacos.map((x) => `file '${x.replace(/'/g, "'\\''")}'`).join('\n'));
      pedacos.push(lista);
      await rodarNode([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lista, '-c', 'copy', '-movflags', '+faststart', tmp], { cwd: dir, tempoLimite: 10 * 60 * 1000 });
    } finally {
      for (const x of pedacos) fs.rmSync(x, { force: true });
    }
  }
  fs.renameSync(tmp, destino);
}

/**
 * O trecho do take pronto para usar: trazido do Drive (vertical), medido e, com `legenda`,
 * transcrito e corrigido. Serve ao `gerar` e ao agente Motion, que lê a fala antes de exportar.
 */
async function prepararTrecho(base, sh, { diretorioDados, aoAndar = () => {}, trechoFn = trechoDoDrive, duracaoFn = duracaoDe, proj = estadoProjeto(base), legenda = sh.legenda } = {}) {
  // Só o TRECHO do take, já vertical, lido direto do Drive: o Short usa 10–25 s de takes de até 2 GB,
  // e baixar inteiro a ~1 MB/s levaria meia hora. O arquivo do trecho começa no 0.
  const takes = path.join(proj.dir, 'public', 'takes');
  const trecho = arquivoDoTrecho(proj.dir, sh);
  let dur = tempoTrecho(sh);
  if (!fs.existsSync(trecho)) {
    aoAndar('trazendo o trecho do Drive (vertical, H.264)');
    fs.mkdirSync(takes, { recursive: true });
    await trechoFn({ base, sh, destino: trecho, diretorioDados });
  }
  const relativo = path.relative(path.join(proj.dir, 'public'), trecho).split(path.sep).join('/');
  // a duração REAL do arquivo manda: o Drive arredonda (um take "de 10 s" pode ter menos), e quadro
  // pedido depois do fim faz o ffmpeg falhar. Mas só no FIM do take, e pouco: um download que cai no
  // meio daria um Short de 2 s no lugar de 56 s, e ele iria ao Drive assim. Trecho curto demais é
  // baixado de novo; insistindo, é erro.
  const take = catalogo(base).find((c) => c.id === sh.take?.id);
  const noFimDoTake = take?.segundos && partesDoCorte(sh).at(-1)[1] >= take.segundos - 1.5;
  const folga = noFimDoTake ? 1.5 : 0.4;
  let real = await duracaoFn(base, trecho);
  for (let tentativa = 1; real > 0 && real < dur - folga; tentativa++) {
    if (tentativa > TENTATIVAS_TRECHO) throw new Error(`o trecho do take veio com ${String(Math.round(real * 10) / 10).replace('.', ',')} s de ${String(dur).replace('.', ',')} s: o Drive cortou o download no meio — tente de novo em alguns minutos`);
    aoAndar(`o trecho veio cortado (${Math.round(real * 10) / 10} s de ${dur} s): baixando de novo`);
    fs.rmSync(trecho, { force: true });
    fs.rmSync(trecho.replace(/\.mp4$/, '.json'), { force: true });
    await trechoFn({ base, sh, destino: trecho, diretorioDados });
    real = await duracaoFn(base, trecho);
  }
  if (real > 0 && real < dur) dur = Math.floor(real * 100) / 100;

  if (legenda && !fs.existsSync(trecho.replace(/\.mp4$/, '.json'))) {
    aoAndar('fazendo a legenda (whisper)');
    await rodarNode([path.join(proj.dir, 'sub.mjs'), path.relative(proj.dir, trecho)], { cwd: proj.dir, tempoLimite: 40 * 60 * 1000 });
  }
  if (legenda) corrigirLegenda(trecho.replace(/\.mp4$/, '.json'), base.canal?.legendaTrocas);

  return { trecho, relativo, dur, legendaArq: trecho.replace(/\.mp4$/, '.json') };
}

/**
 * A memória da privacidade. O que o agente viu em cada segundo DO TAKE fica guardado, por take: o
 * mesmo quadro dá a mesma resposta, então mudar letreiro, gancho, legenda ou motion não manda nada de
 * novo ao Claude, e um corte novo confere só os segundos nunca vistos. A regra (censurar sempre) não
 * muda: nenhum quadro do take sai sem ter sido conferido. Mudou o agente de privacidade (o .md ou o
 * que a pessoa libera), a memória zera: a resposta de antes pode não ser mais a de agora.
 */
function versaoDaPrivacidade() {
  const md = path.join(__dirname, '..', 'agentes', 'canal', 'privacidade.md');
  const texto = (fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : '') + LIBERADAS.join(',') + MARGEM;
  return require('node:crypto').createHash('sha1').update(texto).digest('hex').slice(0, 10);
}
function memoriaDaPrivacidade(base, sh) {
  base.canal = base.canal || {};
  const todas = (base.canal.privacidadeVista = base.canal.privacidadeVista || {});
  const chave = sh.take?.id || sh.take?.nome;
  const v = versaoDaPrivacidade();
  if (!todas[chave] || todas[chave].versao !== v) todas[chave] = { versao: v, antes: {}, depois: {} };
  return todas[chave];
}
const chaveT = (t) => (Math.round(t * 100) / 100).toFixed(2);
/** O borrão ativo num instante, para saber se o quadro pronto é o mesmo de antes. */
const borraoEm = (censuras, t) => (censuras || []).filter((c) => t >= c.de && t <= c.ate).map((c) => c.pontos.map((p) => [p.x, p.y, p.w, p.h].map((v) => Math.round(v * 10) / 10).join(',')).join(';')).sort().join('/');
/**
 * Os instantes a conferir: na grade de meio em meio segundo DO TAKE (com `desloca`), para o mesmo
 * segundo cair na mesma chave em qualquer corte. Com o corte começando num segundo cheio, são 0, 0,5,
 * 1… `comFim`: o começo de cada parte e o último quadro (0,15 s antes do fim: no segundo exato do fim
 * não existe quadro e o ffmpeg falha).
 */
function temposNaGrade(partes, dur, desloca = 0, { comFim = false } = {}) {
  const lista = [];
  const limite = dur - 0.15;
  let antes = 0;
  for (const [a, b] of partes) {
    const noShort = (tk) => Math.round((antes + (tk - a)) * 100) / 100;
    if (comFim) lista.push({ t: noShort(a), tk: a });
    for (let g = Math.floor((a - desloca) / PASSO_QUADROS + 1) * PASSO_QUADROS + desloca; g < b - 0.01; g += PASSO_QUADROS) {
      const gk = Math.round(g * 100) / 100;
      if (comFim && gk - a < 0.05) continue;
      lista.push({ t: noShort(gk), tk: gk });
    }
    antes += b - a;
  }
  const dentro = lista.filter((x) => x.t < limite - 1e-9);
  if (comFim) dentro.push({ t: Math.round(limite * 100) / 100, tk: Math.round(paraTake(partes, limite) * 100) / 100 });
  return dentro;
}

/**
 * O vídeo pronto é o Short de agora? Não, se o estado pede exportação, se o corte mudou ou se a
 * legenda foi corrigida depois (corrigir palavra não tira o Short de "pronto").
 */
function precisaExportar(base, id) {
  const sh = buscar(base, id);
  if (sh.estado !== 'pronto' || !sh.arquivo || !fs.existsSync(sh.arquivo)) return true;
  if (linhaDoTempo(base, id).videoVelho) return true;
  if (sh.exportado?.segundos !== undefined && sh.exportado.segundos < tempoTrecho(sh) - 1.5) return true;
  return !!(sh.legenda && sh.legendaEditadaEm && sh.geradoEm && sh.legendaEditadaEm > sh.geradoEm);
}

/**
 * A prévia ao vivo do estúdio: o trecho do corte de agora toca no app com gancho, letreiros, legenda,
 * borrão e motion por cima, e editar não pede exportação para ver. O borrão vem da memória da
 * privacidade (o que já foi conferido naquele segundo do take); segundo nunca visto fica sem borrão na
 * prévia e é conferido na exportação, como sempre. Só leitura.
 */
function previa(base, id) {
  const sh = buscar(base, id);
  const arquivo = arquivoDoTrecho(projeto(base), sh);
  const pronta = fs.existsSync(arquivo);
  const partes = partesDoCorte(sh);
  const segundos = tempoTrecho(sh);
  const m = base.canal?.privacidadeVista?.[sh.take?.id || sh.take?.nome];
  const valida = m && m.versao === versaoDaPrivacidade() ? m : null;
  const tempos = temposNaGrade(partes, segundos, 0, { comFim: true });
  const vistos = tempos.filter((x) => valida && Object.hasOwn(valida.antes, chaveT(x.tk)));
  const censuras = paraCensuras(vistos.map((x) => ({ t: x.t, dados: valida.antes[chaveT(x.tk)] }))).filter((c) => !(sh.liberadas || []).some((l) => mesmaCaixa(c, l)));
  let legenda = null;
  const json = arquivo.replace(/\.mp4$/, '.json');
  if (sh.legenda && fs.existsSync(json)) legenda = JSON.parse(fs.readFileSync(json, 'utf8')).map((c) => ({ texto: String(c.text).trim(), de: c.startMs / 1000, ate: c.endMs / 1000 }));
  return { pronta, versao: pronta ? Math.round(fs.statSync(arquivo).mtimeMs) : null, segundos, partes, censuras, conferido: vistos.length === tempos.length, legenda };
}

/** O trecho do corte de agora, para a prévia tocar: só de dentro de public/takes do projeto. */
function trechoDaPrevia(base, id) {
  const arquivo = arquivoDoTrecho(projeto(base), buscar(base, id));
  if (!fs.existsSync(arquivo)) throw new Error('o trecho deste corte ainda não veio do Drive');
  return arquivo;
}

// ── desfazer (o ⌘Z) ─────────────────────────
//
// Cada mudança feita no estúdio guarda antes o retrato do Short. A legenda palavra por palavra
// mora num arquivo, não na base: só vai junto no passo que mexe nela (`legenda: true`), para a
// base não carregar cópias de legenda a cada letreiro editado.

const PASSOS = 15;
const CAMPOS_DO_PASSO = ['gancho', 'cta', 'textos', 'inicio', 'fim', 'removidos', 'motion', 'legenda', 'estado', 'legendaEditadaEm'];
const retratoDoShort = (sh) => JSON.stringify(CAMPOS_DO_PASSO.map((k) => sh[k] ?? null));

function comPasso(base, id, fn, { legenda = false } = {}) {
  const sh = buscar(base, id);
  const antes = retratoDoShort(sh);
  const passo = { campos: Object.fromEntries(CAMPOS_DO_PASSO.map((k) => [k, sh[k] === undefined ? null : JSON.parse(JSON.stringify(sh[k]))])), geradoEm: sh.geradoEm || null };
  if (legenda) {
    const { arquivo, falta } = legendaDoShort(base, id);
    if (!falta) passo.legenda = { arquivo, texto: fs.readFileSync(arquivo, 'utf8') };
  }
  const r = fn();
  const mudouLegenda = passo.legenda && fs.readFileSync(passo.legenda.arquivo, 'utf8') !== passo.legenda.texto;
  if (retratoDoShort(sh) !== antes || mudouLegenda) sh.desfazer = [...(sh.desfazer || []), passo].slice(-PASSOS);
  return r;
}

function desfazer(base, id) {
  const sh = buscar(base, id);
  const passo = (sh.desfazer || []).pop();
  if (!passo) throw new Error('nada para desfazer');
  for (const [k, v] of Object.entries(passo.campos)) {
    if (v === null) delete sh[k];
    else sh[k] = v;
  }
  if (passo.legenda) fs.writeFileSync(passo.legenda.arquivo, passo.legenda.texto);
  // exportou depois daquele passo: o vídeo é outro, então "pronto" não vale mais
  if ((sh.estado === 'pronto' || sh.estado === 'revisar') && (sh.geradoEm || null) !== passo.geradoEm) sh.estado = 'aprovado';
  return sh;
}

// ── a prévia de verdade ───────────────────────────────────────────────
//
// Uma imitação em HTML por cima do vídeo não se parece com o vídeo final. O estúdio toca o MESMO
// componente do render no Player do Remotion (src/previa do motor), com as mesmas props.

/** As props que a exportação mandaria ao Remotion, para o trecho do corte de agora. */
function propsDaPrevia(base, id) {
  const sh = buscar(base, id);
  const pv = previa(base, id);
  if (!pv.pronta) return { pronta: false };
  const dir = projeto(base);
  const video = path.relative(path.join(dir, 'public'), arquivoDoTrecho(dir, sh)).split(path.sep).join('/');
  return { pronta: true, conferido: pv.conferido, props: { video, inicio: 0, fim: pv.segundos, gancho: sh.gancho, textos: sh.textos || [], cta: sh.cta, legenda: !!sh.legenda, censuras: pv.censuras, motion: sh.motion || [], ...perfil.marca(base, dir) } };
}

/**
 * O arquivo que a prévia pede (o caminho da URL): a página e o pacote vêm de previa/, o resto de
 * public/ (o trecho, a legenda, as fontes, a logo), como o staticFile do Remotion. Fora disso, nada.
 */
function arquivoDaPrevia(base, caminho) {
  const dir = projeto(base);
  let rel;
  try {
    rel = decodeURIComponent(String(caminho).split('?')[0]).replace(/^\/+/, '');
  } catch {
    return null;
  }
  if (rel === '' || rel === 'index.html') return path.join(dir, 'previa', 'index.html');
  if (rel === 'previa.js') return path.join(dir, 'previa', 'previa.js');
  const publico = path.join(dir, 'public');
  const abs = path.resolve(publico, rel);
  return abs.startsWith(publico + path.sep) ? abs : null;
}

/** O arquivo mais novo de uma pasta (em ms), para saber se o pacote da prévia ficou velho. */
function maisNovo(pasta) {
  let n = 0;
  for (const e of fs.existsSync(pasta) ? fs.readdirSync(pasta, { withFileTypes: true }) : []) {
    const abs = path.join(pasta, e.name);
    n = Math.max(n, e.isDirectory() ? maisNovo(abs) : fs.statSync(abs).mtimeMs);
  }
  return n;
}

/** Monta o pacote da prévia (esbuild, menos de 1 s) quando o código do Short mudou depois dele. */
async function garantirPrevia(base, { rodar = rodarNode } = {}) {
  const dir = projeto(base);
  const montar = path.join(dir, 'previa', 'montar.mjs');
  const js = path.join(dir, 'previa', 'previa.js');
  if (!fs.existsSync(montar)) throw new Error('o motor deste computador não tem a prévia: atualize o motor');
  if (!fs.existsSync(js) || fs.statSync(js).mtimeMs < maisNovo(path.join(dir, 'src'))) await rodar([montar], { cwd: dir, tempoLimite: 2 * 60 * 1000 });
  return Math.round(fs.statSync(js).mtimeMs);
}

/** A exportação vai para a base fresca: o Short e a memória da privacidade que ela encheu. */
function guardarExportacao(fresca, base, sh) {
  garantir(fresca)[sh.id] = sh;
  const chave = sh.take?.id || sh.take?.nome;
  const m = base.canal?.privacidadeVista?.[chave];
  if (m) fresca.canal.privacidadeVista = { ...(fresca.canal.privacidadeVista || {}), [chave]: m };
  return sh;
}

/**
 * Gera o Short aprovado, do take no Drive ao MP4 conferido. `aoAndar` recebe cada etapa (a tela
 * mostra). Devolve o Short atualizado; quem chama grava na base fresca.
 */
async function gerar(base, id, { diretorioDados, aoAndar = () => {}, detectarFn = detectar, renderFn = null, somFn = normalizarSom, extrairFn = extrairQuadros, trechoFn = trechoDoDrive, duracaoFn = duracaoDe, diagnostico = process.env.MOVIEIA_SHORTS_DIAGNOSTICO || null } = {}) {
  const sh = buscar(base, id);
  if (sh.estado === 'proposta') throw new Error('aprove o texto antes de gerar (short <id> aprovar)');
  const proj = estadoProjeto(base);
  if (!proj.existe || !proj.instalado) throw new Error(`o motor de vídeo ainda não está instalado neste computador (${proj.dir}): instale pela tela Vídeos curtos ou com "short instalar-motor"`);

  const { trecho, relativo, dur } = await prepararTrecho(base, sh, { diretorioDados, aoAndar, trechoFn, duracaoFn, proj });

  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-short-'));
  try {
    // ANTES: o take, no trecho escolhido. Só vai à conferência o segundo do take nunca visto
    // (memória da privacidade): o mesmo quadro dá a mesma resposta.
    const memoria = memoriaDaPrivacidade(base, sh);
    const partes = partesDoCorte(sh);
    const tempos = temposNaGrade(partes, dur, 0, { comFim: true });
    const faltam = tempos.filter((x) => !Object.hasOwn(memoria.antes, chaveT(x.tk)));
    aoAndar(faltam.length ? `conferindo dados pessoais no take (${faltam.length} de ${tempos.length} quadros${faltam.length < tempos.length ? ', o resto já foi visto' : ''})` : 'dados pessoais: o take inteiro já foi conferido');
    const vistosAgora = faltam.length ? await detectarFn(await extrairFn(base, trecho, faltam.map((x) => x.t), path.join(pasta, 'antes')), path.join(pasta, 'antes')) : [];
    for (const q of vistosAgora) {
      const x = faltam.find((f) => Math.abs(f.t - q.t) < 0.005);
      if (x) memoria.antes[chaveT(x.tk)] = q.dados;
    }
    const antes = tempos.map((x) => ({ t: x.t, dados: memoria.antes[chaveT(x.tk)] || [] }));
    // o que a pessoa liberou caixa por caixa no estúdio não volta a ser censurado
    sh.censuras = paraCensuras(antes).filter((c) => !(sh.liberadas || []).some((l) => mesmaCaixa(c, l)));
    // o relatório guarda ONDE e O QUÊ (categoria), nunca o que foi lido: é o que explica um "revisar"
    sh.relatorio = [{ etapa: 'antes', achados: antes.flatMap((q) => q.dados.map((d) => ({ t: q.t, ...d }))) }];

    const saida = path.join(proj.dir, 'out', `${sh.id}.mp4`);
    for (let rodada = 1; rodada <= RODADAS; rodada++) {
      sh.rodadas = rodada;
      aoAndar(`renderizando (rodada ${rodada})`);
      const props = { video: relativo, inicio: 0, fim: dur, gancho: sh.gancho, textos: sh.textos, cta: sh.cta, legenda: sh.legenda, censuras: sh.censuras, motion: sh.motion || [], ...perfil.marca(base, proj.dir) };
      const arqProps = path.join(pasta, `props-${rodada}.json`);
      fs.writeFileSync(arqProps, JSON.stringify(props));
      fs.mkdirSync(path.dirname(saida), { recursive: true });
      if (renderFn) await renderFn(props, saida);
      else await rodarNode([proj.cli, 'render', sh.formato, saida, `--props=${arqProps}`, '--log=error'], { cwd: proj.dir, tempoLimite: 30 * 60 * 1000 });

      // DEPOIS: o Short pronto, em tempos DESENCONTRADOS dos de antes (pega o que escapou entre eles)
      // o quadro do Short pronto é o do take com o borrão daquele instante: mesmo segundo do take
      // e mesmo borrão já conferidos limpos não precisam de outro olhar (o texto do app por cima
      // só cobre, nunca mostra dado, e o take cru já foi conferido inteiro antes)
      const depois = temposNaGrade(partes, dur, PASSO_QUADROS / 2);
      const chaveDepois = (x) => `${chaveT(x.tk)}|${x.t < 3 ? 'z' : ''}|${borraoEm(sh.censuras, x.t)}`;
      const olhar = depois.filter((x) => !memoria.depois[chaveDepois(x)]);
      aoAndar(olhar.length ? `conferindo o vídeo curto pronto (rodada ${rodada}, ${olhar.length} de ${depois.length} quadros)` : `vídeo pronto: nada novo a conferir (rodada ${rodada})`);
      const vistos = olhar.length ? await detectarFn(await extrairFn(base, saida, olhar.map((x) => x.t), path.join(pasta, `depois-${rodada}`)), path.join(pasta, `depois-${rodada}`)) : [];
      const filtrados = vistos.map((q) => ({ ...q, dados: q.dados.filter((d) => !jaCoberto(d, q.t, sh.censuras) && !(sh.liberadas || []).some((l) => mesmaCaixa({ de: q.t - PASSO_QUADROS / 2, ate: q.t + PASSO_QUADROS / 2, pontos: [d] }, l)) && !sobreTextoDoApp(d, q.t, sh, { dur, marca: perfil.marca(base, proj.dir).marca })) }));
      for (const q of filtrados) {
        const x = olhar.find((f) => Math.abs(f.t - q.t) < 0.005);
        if (x && !q.dados.length) memoria.depois[chaveDepois(x)] = true;
      }
      const achados = filtrados.filter((q) => q.dados.length);
      sh.relatorio.push({ etapa: `depois-${rodada}`, achados: achados.flatMap((q) => q.dados.map((d) => ({ t: q.t, ...d }))) });
      if (!achados.length) {
        // o som em −14 LUFS só no Short que vai sair (a conferência olha a imagem, não o som)
        aoAndar('ajustando o volume (−14 LUFS)');
        sh.som = await somFn(base, saida).catch(() => null);
        sh.estado = 'pronto';
        sh.arquivo = saida;
        sh.motivo = null;
        sh.geradoEm = tempo.agora();
        // o corte que este vídeo mostra (a tela compara com o de agora) e quanto ele tem de verdade: um
        // arquivo de 2 s num corte de 56 s pareceria "em dia"
        sh.exportado = { inicio: sh.inicio, fim: sh.fim, removidos: sh.removidos || [], segundos: dur };
        return sh;
      }
      sh.censuras = [...sh.censuras, ...paraCensuras(achados, { margem: MARGEM + 2 })];
    }
    // três rodadas e ainda sobrou: NÃO entrega
    sh.estado = 'revisar';
    sh.arquivo = null;
    sh.motivo = `depois de ${RODADAS} rodadas ainda aparece dado pessoal — revise o trecho ou escolha outro take`;
    fs.rmSync(saida, { force: true });
    return sh;
  } finally {
    // diagnóstico (só quem desenvolve, por variável): os quadros vão para uma pasta escolhida
    if (diagnostico) fs.cpSync(pasta, diagnostico, { recursive: true });
    // os quadros extraídos mostram dado pessoal: não ficam no disco
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

// ── a estrutura que TODO Short proposto precisa ter ────────────────────────────────

// Regra de texto o agente contorna; então a proposta DECLARA o gatilho e a virada, e o app recusa a
// que não tem. Curto demais também: 10 s não dá para abrir, segurar e virar.
const TIPOS_DE_GANCHO = ['pergunta aberta', 'número que surpreende', 'resultado antes do processo', 'contradição', 'conflito ou risco', 'comando de atenção'];
const MIN_PROPOSTA_S = 15;

function falhasDeEstrutura(p, i = 0) {
  const n = `short ${i + 1}`;
  const f = [];
  const trecho = Number(p.fim) - Number(p.inicio);
  if (trecho < MIN_PROPOSTA_S) f.push(`${n}: ${Math.round(trecho * 10) / 10} s é curto demais — o vídeo curto tem pelo menos ${MIN_PROPOSTA_S} s para abrir com o gancho, segurar e entregar a virada`);
  if (!TIPOS_DE_GANCHO.includes(p.tipo_gancho)) f.push(`${n}: "tipo_gancho" é um de: ${TIPOS_DE_GANCHO.join(' · ')}`);
  const v = p.virada;
  if (!v || typeof v.o_que !== 'string' || v.o_que.trim().length < 8 || !(Number(v.segundo) >= 0)) f.push(`${n}: falta a "virada" — { "segundo": em que segundo do vídeo curto a pergunta do gancho é respondida, "o_que": o que a pessoa ganha por ter ficado }`);
  else if (Number(v.segundo) < Math.max(4, trecho * 0.3)) f.push(`${n}: a virada aos ${v.segundo} s entrega cedo demais — quem recebe a resposta no começo não fica até o fim`);
  else if (Number(v.segundo) > trecho - 1) f.push(`${n}: a virada (${v.segundo} s) precisa acontecer DENTRO do vídeo curto (${Math.round(trecho * 10) / 10} s)`);
  return f;
}

// ── o agente aprende com o que foi reprovado ─────────────────────────────────────────

const MOTIVOS = ['corte fraco', 'curto demais', 'longo demais', 'sem gancho', 'sem virada', 'texto ruim', 'cena errada', 'não é a minha voz', 'censura errada'];
const MAX_REPROVADOS = 40;

/**
 * Reprova um Short. Ele sai da lista, e o que era fica guardado COM O MOTIVO: é o que o Cortes lê para
 * não repetir.
 */
function reprovar(base, id, { motivos = [], texto = '', em = tempo.agora(), episodio = null } = {}) {
  const sh = buscar(base, id);
  if (sh.estado === 'gerando') throw new Error('o vídeo curto está sendo gerado — espere terminar');
  const lista = [...new Set(motivos)].filter((m) => MOTIVOS.includes(m));
  const livre = String(texto || '').trim().slice(0, 300);
  if (!lista.length && !livre) throw new Error('diga o motivo — é com ele que o agente aprende');
  // takeRef, legenda e o resto: o bastante para REFAZER o Short igual
  base.canal.shortsReprovados = [...(base.canal.shortsReprovados || []), { id: sh.id, em, episodio, formato: sh.formato, take: sh.take?.nome || '', takeRef: sh.take || null, inicio: sh.inicio, fim: sh.fim, removidos: sh.removidos || [], gancho: sh.gancho, textos: sh.textos, cta: sh.cta, legenda: sh.legenda, censurar: sh.censurar || [], porQue: sh.porQue || '', pautaId: sh.pautaId || null, tipoGancho: sh.tipoGancho || null, virada: sh.virada || null, original: sh.original || null, motion: sh.motion || [], motivos: lista, texto: livre, jaTinhaVideo: !!sh.arquivo }].slice(-MAX_REPROVADOS);
  descartar(base, id);
  return base.canal.shortsReprovados;
}

/**
 * Refaz um Short reprovado: mesmo take, corte, letreiros e chamada, já aprovado. Falta só exportar, e
 * a exportação nova usa a regra corrigida. Serve para o Short bom com defeito de exportação: dá para
 * registrar a reprovação e ainda recriar.
 */
function refazer(base, idReprovado, { em = tempo.agora() } = {}) {
  const r = (base.canal?.shortsReprovados || []).find((x) => x.id === idReprovado);
  if (!r) throw new Error(`não achei o reprovado "${idReprovado}"`);
  const s = garantir(base);
  if (r.refeito && s[r.refeito]) throw new Error(`esse já foi refeito — é o vídeo curto ${r.refeito}`);
  // reprovado antigo só guardava o NOME do take: o id sai do catálogo do Drive
  const take = r.takeRef || catalogo(base).find((c) => c.nome === r.take);
  if (!take) throw new Error(`o take "${r.take}" não está mais no catálogo do Drive`);
  let id = `sh${Date.now().toString(36)}r`;
  while (s[id]) id += 'r';
  s[id] = {
    id, pautaId: r.pautaId || null, criadoEm: em, estado: 'aprovado', refeitoDe: r.id,
    formato: r.formato, take: { id: take.id, nome: take.nome, pasta: take.pasta },
    inicio: r.inicio, fim: r.fim, removidos: r.removidos || [], gancho: r.gancho, textos: r.textos, cta: r.cta,
    // os antigos não guardavam: o Corte sai com legenda
    legenda: typeof r.legenda === 'boolean' ? r.legenda : true,
    censurar: r.censurar || [], porQue: r.porQue || '', tipoGancho: r.tipoGancho || null, virada: r.virada || null,
    // o que o agente propôs de verdade, quando guardado; senão, o próprio refeito
    original: r.original || { gancho: r.gancho, textos: r.textos, cta: r.cta, inicio: r.inicio, fim: r.fim },
    motion: r.motion || [], censuras: [], rodadas: 0, arquivo: null, motivo: null,
  };
  r.refeito = id;
  return s[id];
}

/**
 * Apaga de uma vez as propostas que a pessoa não aceitou, para a lista não crescer sem fim. Só as que
 * ainda são PROPOSTA em texto: o que foi aprovado, o que está sendo gerado e o que já tem vídeo não
 * entra. Diferente de reprovar, não ensina nada ao agente: é faxina. Quem quer ensinar reprova com o
 * motivo.
 */
function limparPropostas(base) {
  const s = garantir(base);
  const ids = Object.values(s).filter((sh) => sh.estado === 'proposta').map((sh) => sh.id);
  for (const id of ids) delete s[id];
  return ids.length;
}

/** Os últimos reprovados, para o Cortes: o que era e por que não serviu. */
function reprovados(base, n = 10) {
  // o refeito fica de fora: o corte era bom, o defeito era da exportação. Não é lição para o Cortes
  return (base.canal?.shortsReprovados || []).filter((r) => !r.refeito).slice(-n).map((r) => ({ episodio: r.episodio, duracao: Math.round((r.fim - r.inicio) * 10) / 10, trecho: `${r.take} ${r.inicio}–${r.fim} s`, gancho: r.gancho, letreiros: (r.textos || []).map((t) => t.texto), motivo: [...r.motivos, r.texto].filter(Boolean).join(' · ') }));
}

// ── o agente aprende com o que foi aprovado ──────────────────────────────────────────

const MAX_APROVADOS = 40;

/**
 * Registra um Short APROVADO, e só é aprovado o que é enviado ao Drive. Guarda o que o agente propôs e
 * como a pessoa deixou; reenviar o mesmo Short troca o registro, não duplica.
 */
function registrarAprovado(base, sh, { em = tempo.agora(), episodio = null } = {}) {
  base.canal = base.canal || {};
  const final = { gancho: sh.gancho, textos: sh.textos, cta: sh.cta, inicio: sh.inicio, fim: sh.fim };
  const lista = (base.canal.shortsAprovados || []).filter((a) => a.id !== sh.id);
  lista.push({ id: sh.id, em, episodio, formato: sh.formato, legenda: sh.legenda, original: sh.original || null, final });
  base.canal.shortsAprovados = lista.slice(-MAX_APROVADOS);
  return base.canal.shortsAprovados;
}

/** O que mudou entre a proposta e o aprovado, em frases: é o que o agente lê primeiro. */
function mudancas(o, f) {
  if (!o) return ['(sem a proposta original guardada)'];
  const m = [];
  if (o.gancho !== f.gancho) m.push(`gancho reescrito: "${o.gancho}" → "${f.gancho}"`);
  if (o.textos.length !== f.textos.length) m.push(`letreiros: ${o.textos.length} → ${f.textos.length}`);
  else if (JSON.stringify(o.textos.map((t) => t.texto)) !== JSON.stringify(f.textos.map((t) => t.texto))) m.push('texto dos letreiros reescrito');
  const d = Math.round(((f.fim - f.inicio) - (o.fim - o.inicio)) * 10) / 10;
  if (d) m.push(`corte ${d < 0 ? 'encurtado' : 'alongado'} em ${Math.abs(d)} s`);
  if (o.cta !== f.cta) m.push(`chamada reescrita: "${o.cta}" → "${f.cta}"`);
  return m.length ? m : ['aprovado como você propôs'];
}

/** Os últimos aprovados, para o Cortes: o final, o original e o que mudou. */
function aprendizado(base, n = 10) {
  return (base.canal?.shortsAprovados || []).slice(-n).map((a) => ({ episodio: a.episodio, formato: a.formato, duracao: Math.round((a.final.fim - a.final.inicio) * 10) / 10, mudou: mudancas(a.original, a.final), final: { gancho: a.final.gancho, textos: a.final.textos, cta: a.final.cta }, ...(a.original ? { original: { gancho: a.original.gancho, textos: a.original.textos, cta: a.original.cta } } : {}) }));
}

module.exports = { definirProjeto, ponteDoDrive, trechoDoDrive, normalizarSom, LUFS, takesParaEscolher, comPasso, desfazer, propsDaPrevia, arquivoDaPrevia, garantirPrevia, MAX_CORTE_S, previa, trechoDaPrevia, precisaExportar, guardarExportacao, temposNaGrade, partesDoCorte, tempoTrecho, paraTake, paraShort, arquivoDoTrecho, remover, restaurar, apagarPalavra, inserirPalavra, definirLegenda, fazerLegenda, tirarMotion, linhaDoTempo, aparar, liberarCensura, conferencia, nomesProprios, quadroDaCensura, quadrosDaConferencia, IMA_S, legendaDoShort, corrigirPalavra, videoDoShort, DUVIDA, comGrade, png, prepararTrecho, PECAS, areaDoMotion, falhasDoMotion, definirMotion, corrigirLegenda, trocarNaLegenda, sobreTextoDoApp, refazer, LIBERADAS, limparPropostas, TIPOS_DE_GANCHO, MIN_PROPOSTA_S, falhasDeEstrutura, MOTIVOS, reprovar, reprovados, IMPACTO_MAX, falhasDeImpacto, registrarAprovado, mudancas, aprendizado, ctaVende, descartar, jaCoberto, CATEGORIAS, categoria, FORMATOS, PASSO_QUADROS, MARGEM, RODADAS, projeto, estadoProjeto, rodarNode, garantir, catalogo, validarProposta, guardarPropostas, editar, aprovar, buscar, extrairQuadros, detectar, paraCensuras, gerar };
