'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const canal = require('./canal');
const claude = require('./claude');
const google = require('./google');
const material = require('./material');
const shorts = require('./shorts');
const tempo = require('./tempo');

/**
 * A análise do vídeo EDITADO: o Diretor e o Cortes passam a saber o que há no vídeo pronto, e dele
 * saem os 3 Shorts do episódio.
 *
 * O vídeo vem da pasta `1. Editado!` do Drive (o app lê direto: só o ÁUDIO e alguns QUADROS, sem
 * baixar o arquivo) ou de um arquivo do computador (arrastado). A fala é transcrita no próprio
 * computador (whisper); os quadros viram uma linha do tempo visual (agente Olho); o Analista junta
 * tudo. O resultado alimenta o próximo roteiro e o Cortes.
 */

const A_CADA = 6; // um quadro a cada 6 s
const MAX_QUADROS = 60;
const JANELA = 5; // quadros por pedaço que o Olho descreve de uma vez

const garantir = (base) => {
  base.canal = base.canal && typeof base.canal === 'object' ? base.canal : {};
  if (!base.canal.analises || typeof base.canal.analises !== 'object') base.canal.analises = {};
  return base.canal.analises;
};

/** Os vídeos editados que existem no Drive: os que moram numa pasta "1. Editado!". */
function editadosNoDrive(base) {
  return (base.canalDrive?.indice?.itens || [])
    .filter((i) => i.tipo === 'video' && /^1\.\s*editado!?$/i.test(String(i.pasta).split(' / ').slice(-1)[0] || ''))
    .map((i) => {
      const pasta = String(i.pasta).split(' / ').slice(-2)[0] || '';
      const n = /^0*(\d+)\./.exec(pasta);
      return { id: i.id, nome: i.nome, pasta, episodio: n ? `V${Number(n[1])}` : null, segundos: i.segundos, mb: i.mb, modificado: i.modificado };
    })
    .sort((a, b) => String(b.modificado).localeCompare(String(a.modificado)));
}

/** A entrada do ffmpeg: o arquivo local, ou o do Drive com o cabeçalho de autorização. */
async function entradaFfmpeg(fonte, diretorioDados) {
  if (fonte.arquivo) return ['-i', fonte.arquivo];
  const token = await google.token(diretorioDados, { nome: material.NOME, comoConectar: 'conecte o Drive do canal (google conectar)' });
  return ['-headers', `Authorization: Bearer ${token}\r\n`, '-i', `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fonte.id)}?alt=media&supportsAllDrives=true`];
}

const passos = {
  /** Só o áudio (16 kHz mono) — é o que o whisper precisa. Do Drive, lê o arquivo sem guardar o vídeo. */
  async audio({ base, fonte, destino, diretorioDados }) {
    const { cli, dir } = shorts.estadoProjeto(base);
    await shorts.rodarNode([cli, 'ffmpeg', '-y', '-loglevel', 'error', ...(await entradaFfmpeg(fonte, diretorioDados)), '-vn', '-ar', '16000', '-ac', '1', destino], { cwd: dir, tempoLimite: 90 * 60 * 1000 });
  },
  async transcrever({ base, wav, destino }) {
    const { dir } = shorts.estadoProjeto(base);
    await shorts.rodarNode([path.join(dir, 'scripts', 'transcrever.mjs'), wav, destino], { cwd: dir, tempoLimite: 60 * 60 * 1000 });
    return JSON.parse(fs.readFileSync(destino, 'utf8'));
  },
  async duracao({ base, fonte, wav }) {
    if (fonte.segundos) return fonte.segundos;
    const { cli, dir } = shorts.estadoProjeto(base);
    const out = await shorts.rodarNode([cli, 'ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', wav], { cwd: dir });
    return Math.floor(Number(out.trim()) || 0);
  },
  async quadro({ base, fonte, t, destino, diretorioDados }) {
    const { cli, dir } = shorts.estadoProjeto(base);
    const entrada = await entradaFfmpeg(fonte, diretorioDados);
    // -ss ANTES do -i: pula direto para o tempo (do Drive, sem ler o que vem antes)
    await shorts.rodarNode([cli, 'ffmpeg', '-y', '-loglevel', 'error', ...entrada.slice(0, -2), '-ss', String(t), ...entrada.slice(-2), '-frames:v', '1', '-vf', 'scale=480:-1', destino], { cwd: dir, tempoLimite: 3 * 60 * 1000 });
    return fs.existsSync(destino);
  },
};

async function emParalelo(lista, n, fn) {
  const saida = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => {
    while (i < lista.length) {
      const k = i++;
      saida[k] = await fn(lista[k]);
    }
  }));
  return saida;
}

/** A linha do tempo visual: o Olho descreve o vídeo em pedaços, a partir dos quadros. */
async function linhaVisual(quadros, pasta, { bin, chamar }) {
  const agente = claude.lerAgente(path.join(canal.PASTA, 'olho.md'));
  const momentos = [];
  for (let i = 0; i < quadros.length; i += JANELA * 3) {
    const lote = [];
    for (let k = i; k < Math.min(i + JANELA * 3, quadros.length); k += JANELA) lote.push(quadros.slice(k, k + JANELA));
    const stdin = `Estes são pedaços de UM vídeo editado. Trate cada pedaço como um "take" e descreva os momentos dele (os tempos são os segundos do vídeo). Abra cada quadro com Read.\n${lote.map((qs, k) => `\n## id=p${i + k} · de ${qs[0].t} s a ${qs[qs.length - 1].t} s\n${qs.map((q) => `- ${q.t} s: ${q.arquivo}`).join('\n')}`).join('\n')}\n\nResponda só com o bloco json.`;
    const r = await chamar({ bin, args: claude.argumentos(agente, { verImagensEm: pasta }), stdin, cwd: pasta });
    if (!r.ok) throw new Error(`o Olho falhou na análise: ${r.motivo}`);
    for (const t of claude.extrairJson(r.texto, ['takes']).takes || []) {
      for (const m of t.momentos || []) if (Number.isFinite(+m.de) && +m.ate > +m.de && typeof m.o_que === 'string') momentos.push({ de: +m.de, ate: +m.ate, o_que: m.o_que.trim().slice(0, 160), temDados: m.temDados === true });
    }
  }
  return momentos.sort((a, b) => a.de - b.de);
}

function validar(j, { segundos, visual }) {
  const f = [];
  for (const k of ['resumo', 'pergunta_que_responde', 'pergunta_que_deixa']) if (typeof j[k] !== 'string' || !j[k].trim()) f.push(`falta "${k}"`);
  if (!Array.isArray(j.explicado) || !j.explicado.length) f.push('falta a lista "explicado"');
  const ms = Array.isArray(j.momentos_shorts) ? j.momentos_shorts : [];
  if (ms.length < 3 || ms.length > 6) f.push('"momentos_shorts" precisa ter de 3 a 6 trechos');
  ms.forEach((m, i) => {
    const d = Number(m.ate) - Number(m.de);
    if (!(Number(m.de) >= 0) || !(d >= 6 && d <= 45) || Number(m.ate) > segundos + 1) f.push(`momento ${i + 1}: de/até em segundos do vídeo, com 6 a 45 s`);
    if (typeof m.gancho !== 'string' || !m.gancho.trim()) f.push(`momento ${i + 1}: falta o gancho`);
    // cena com dado é evitada, não censurada: momento de Short não pode cruzar trecho com dado
    const cruza = visual.filter((v) => v.temDados && v.de < Number(m.ate) && v.ate > Number(m.de));
    if (cruza.length) f.push(`momento ${i + 1}: cruza trecho com dado pessoal (${cruza.map((v) => `${v.de}–${v.ate} s`).join(', ')}) — escolha outro trecho`);
  });
  return f;
}

/**
 * Analisa um vídeo editado. Devolve a análise SEM gravar na base (leva minutos); quem chama grava.
 * `fonte` = `{ id, nome, segundos }` (Drive) ou `{ arquivo }` (computador).
 */
async function analisar(base, episodio, fonte, { diretorioDados, bin = claude.acharClaude(), chamar = claude.chamarClaude, aoAndar = () => {}, fazer = passos, pastaTrabalho } = {}) {
  if (!/^V\d{1,3}$/.test(String(episodio))) throw new Error('diga o episódio assim: V3');
  if (!bin) throw new Error('não achei o Claude Code neste computador — a análise precisa dele');
  if (!shorts.estadoProjeto(base).instalado) throw new Error('a análise usa o ffmpeg e o whisper do motor de vídeo, que ainda não está instalado (tela Vídeos curtos, ou short instalar-motor)');
  const trabalho = pastaTrabalho || path.join(shorts.projeto(base), 'analise', episodio);
  fs.mkdirSync(trabalho, { recursive: true });
  const wav = path.join(trabalho, 'audio.wav');
  const falaArq = path.join(trabalho, 'fala.json');

  if (!fs.existsSync(falaArq)) {
    if (!fs.existsSync(wav)) {
      aoAndar(fonte.arquivo ? 'separando o áudio' : 'lendo o áudio direto do Drive (o mais demorado)');
      const tmp = `${wav}.parcial.wav`;
      await fazer.audio({ base, fonte, destino: tmp, diretorioDados });
      fs.renameSync(tmp, wav); // áudio interrompido não passa por pronto
    }
    aoAndar('transcrevendo a fala (whisper)');
  }
  const fala = fs.existsSync(falaArq) ? JSON.parse(fs.readFileSync(falaArq, 'utf8')) : await fazer.transcrever({ base, wav, destino: falaArq });
  const segundos = await fazer.duracao({ base, fonte, wav });

  // os quadros: espalhados, no máximo 60 — numa pasta temporária, apagada no fim (podem mostrar dado)
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-analise-'));
  let visual;
  try {
    aoAndar('olhando os quadros do vídeo');
    const passo = Math.max(A_CADA, Math.ceil(segundos / MAX_QUADROS));
    const tempos = [];
    for (let t = Math.min(2, segundos / 2); t < segundos - 0.5; t += passo) tempos.push(Math.round(t));
    const ok = await emParalelo(tempos, 4, (t) => fazer.quadro({ base, fonte, t, destino: path.join(pasta, `q-${t}.jpg`), diretorioDados }).catch(() => false));
    const quadros = tempos.filter((_, k) => ok[k]).map((t) => ({ t, arquivo: path.join(pasta, `q-${t}.jpg`) }));
    if (!quadros.length) throw new Error('não consegui tirar quadros do vídeo');
    visual = await linhaVisual(quadros, pasta, { bin, chamar });
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }

  aoAndar('o Analista está assistindo');
  const agente = canal.agente('analista');
  // os números das redes chegam por arquivo, de outro app (ver entregas.js)
  const e = { fatos: canal.fatos(base), radar: require('./radar').resumo(base), redes: require('./entregas').redes() };
  const ler = require('./perfil').texto;
  const permitidos = canal.numerosDe(`${JSON.stringify(fala)}\n${JSON.stringify(e)}\n${JSON.stringify(visual)}\n${ler('episodios.md')}\n${ler('biblia.md')}`);
  let falhas = [];
  for (let t = 1; t <= 2; t++) {
    const stdin = [
      `# Tarefa\n\nAnalise o corte final do episódio ${episodio} (${segundos} s).`,
      `# A fala (whisper — pode ter palavra errada)\n\n${fala.map((f) => `[${f.de}–${f.ate}] ${f.texto}`).join('\n')}`,
      `# O que aparece na imagem\n\n${visual.map((v) => `[${v.de}–${v.ate}]${v.temDados ? ' ⚠ DADO' : ''} ${v.o_que}`).join('\n')}`,
      `# Os fatos do app, o Radar e as redes do canal\n\n\`\`\`json\n${JSON.stringify(e, null, 2)}\n\`\`\``,
      `# Os episódios\n\n${ler('episodios.md')}`,
      `# O guia de estilo do canal\n\n${ler('estilo.md')}`,
      falhas.length ? `# A resposta anterior foi recusada\n\n${falhas.map((x) => `- ${x}`).join('\n')}` : '',
      'Responda só com o bloco ```json.',
    ].filter(Boolean).join('\n\n');
    const r = await chamar({ bin, args: claude.argumentos(agente), stdin });
    if (!r.ok) throw new Error(`o Analista falhou: ${r.motivo}`);
    let j;
    try {
      j = claude.limparTexto(claude.extrairJson(r.texto, ['resumo']));
      falhas = validar(j, { segundos, visual });
      // os tempos (de/até) são do vídeo, não fatos: confere-se o texto
      const texto = JSON.stringify([j.resumo, j.pergunta_que_responde, j.pergunta_que_deixa, j.explicado, j.ritmo?.geral, (j.momentos_shorts || []).map((m) => [m.por_que, m.gancho]), j.titulo_thumb, j.para_o_proximo]);
      const inventados = canal.numerosInventados(texto, permitidos);
      if (inventados.length) falhas.push(`estes números não estão na fala nem nos fatos: ${inventados.join(', ')}`);
    } catch (erro) {
      falhas = [erro.message];
    }
    if (!falhas.length) return { episodio, em: tempo.agora(), fonte: { id: fonte.id || null, nome: fonte.nome || path.basename(fonte.arquivo || ''), arquivo: fonte.arquivo || null }, segundos, frases: fala.length, visual, analise: j };
  }
  throw new Error(`a análise não passou nas conferências: ${falhas.slice(0, 3).join('; ')}`);
}

function guardar(base, r) {
  garantir(base)[r.episodio] = r;
  return r;
}

/** O que as análises ensinam, resumido: vai para o Diretor e para o roteirista (não repetir!). */
function resumo(base) {
  return Object.values(garantir(base)).map((a) => ({ episodio: a.episodio, em: a.em, resumo: a.analise.resumo, pergunta_que_deixa: a.analise.pergunta_que_deixa, explicado: a.analise.explicado, para_o_proximo: a.analise.para_o_proximo, dados_visiveis: (a.analise.dados_visiveis || []).length }));
}

module.exports = { A_CADA, MAX_QUADROS, garantir, editadosNoDrive, passos, linhaVisual, validar, analisar, guardar, resumo };
