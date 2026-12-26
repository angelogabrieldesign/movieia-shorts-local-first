'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const claude = require('./claude');
const shorts = require('./shorts');
const tempo = require('./tempo');

/**
 * O Cortes dentro do estúdio de um Short: o contexto vai junto e a pessoa só diz a intenção. Ela pede
 * falando, apontando no vídeo ou num trecho da linha do tempo; o agente devolve a MUDANÇA, e a
 * mudança passa pelas mesmas regras do app antes de entrar. Separado em dois: `conversar` só chama o
 * agente (nada grava); `aplicar` grava.
 */

const AGENTE = path.join(__dirname, '..', 'agentes', 'canal', 'cortes-estudio.md');
const CONVERSA_MAX = 8; // o que vai de volta para o agente: as últimas trocas bastam

/** As frases do trecho, com o tempo do Short — a mesma limpeza do agente Motion. */
function falaDoShort(base, sh) {
  if (!sh.legenda) return [];
  try {
    const { arquivo } = shorts.legendaDoShort(base, sh.id);
    return require('./motion').frases(JSON.parse(fs.readFileSync(arquivo, 'utf8')));
  } catch {
    return []; // sem legenda feita ainda: o agente trabalha com o take e o texto
  }
}

async function conversar(base, id, pedido, { ponto = null, trecho = null, bin = claude.acharClaude(), chamar = claude.chamarClaude } = {}) {
  if (!bin) throw new Error('não achei o Claude Code neste computador — o Cortes precisa dele');
  const texto = String(pedido || '').trim();
  if (!texto) throw new Error('escreva o que mudar');
  const sh = shorts.buscar(base, id);
  const l = shorts.linhaDoTempo(base, id);
  const contexto = {
    short: { formato: sh.formato, gancho: sh.gancho, textos: sh.textos || [], cta: sh.cta, inicio: sh.inicio, fim: sh.fim, removidos: sh.removidos || [], legenda: !!sh.legenda, motion: (sh.motion || []).map((m) => ({ tipo: m.tipo, de: m.de, ate: m.ate })) },
    take: { segundos: l.take.segundos, momentos: l.momentos },
    fala: falaDoShort(base, sh),
    conversa: (sh.conversa || []).slice(-CONVERSA_MAX).map((c) => ({ quem: c.quem, texto: c.texto })),
    pedido: texto,
    ...(ponto ? { ponto } : {}),
    ...(trecho ? { trecho } : {}),
  };
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-estudio-'));
  try {
    const r = await chamar({ bin, args: claude.argumentos(claude.lerAgente(AGENTE)), stdin: `O Short e o pedido da pessoa do canal:\n${JSON.stringify(contexto)}`, cwd: pasta });
    if (!r.ok) throw new Error(`o Cortes não respondeu: ${r.motivo}`);
    const j = claude.extrairJson(r.texto, ['resposta']);
    return { resposta: String(j.resposta || '').trim(), mudancas: j.mudancas && typeof j.mudancas === 'object' ? j.mudancas : {}, guardar_nome: j.guardar_nome || null };
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/**
 * Grava o pedido e a resposta no Short e aplica a mudança, se ela passar nas regras. A recusada
 * não entra pela metade: o Short volta ao retrato de antes e o motivo vai para a conversa.
 */
function aplicar(base, id, pedido, resultado, { ponto = null, trecho = null, em = tempo.agora() } = {}) {
  const sh = shorts.buscar(base, id);
  sh.conversa = [...(sh.conversa || []), { quem: 'voce', texto: String(pedido).trim(), em, ...(ponto ? { ponto } : {}), ...(trecho ? { trecho } : {}) }];
  const m = resultado.mudancas || {};
  const retrato = JSON.stringify({ gancho: sh.gancho, cta: sh.cta, textos: sh.textos, inicio: sh.inicio, fim: sh.fim, removidos: sh.removidos || [], motion: sh.motion, estado: sh.estado });
  let resposta = resultado.resposta || 'Pronto.';
  try {
    if (typeof m.cta === 'string' && shorts.ctaVende(m.cta)) throw new Error('a chamada nova vende — o vídeo curto não vende: ela tem que levar ao perfil');
    // o corte no meio. O agente fala em segundos DO SHORT (é como ele lê a fala); o app converte todos
    // para o take ANTES do primeiro corte, que muda a conta dos seguintes
    const partes = shorts.partesDoCorte(sh);
    const noTake = (Array.isArray(m.remover) ? m.remover : []).map((r) => ({ de: shorts.paraTake(partes, Number(r.de)), ate: shorts.paraTake(partes, Number(r.ate)) }));
    for (const r of noTake) shorts.remover(base, id, r);
    if (m.inicio !== undefined || m.fim !== undefined) {
      const { avisos } = shorts.aparar(base, id, { inicio: m.inicio, fim: m.fim });
      if (avisos.length) resposta += ` (${avisos.join('; ')})`;
    }
    const campos = {};
    for (const k of ['gancho', 'cta', 'textos']) if (m[k] !== undefined) campos[k] = m[k];
    if (Object.keys(campos).length) shorts.editar(base, id, campos);
  } catch (e) {
    Object.assign(sh, JSON.parse(retrato));
    resposta = `Não mudei nada: ${e.message}.`;
  }
  const n = resultado.guardar_nome;
  if (n?.errado && n?.certo) {
    shorts.trocarNaLegenda(base, n.errado, n.certo);
    // e já vale para a legenda deste Short (a transcrição nova também vai trazer certo)
    try {
      shorts.corrigirLegenda(shorts.legendaDoShort(base, id).arquivo, { [n.errado]: n.certo });
      sh.legendaEditadaEm = em;
    } catch {
      // sem legenda feita ainda: a lista da base já cuida da próxima
    }
  }
  sh.conversa.push({ quem: 'cortes', texto: resposta, em });
  return sh.conversa;
}

/**
 * O pedido de motion feito no estúdio vai para a mesma conversa: a pessoa vê, num lugar só, o que
 * pediu ao Cortes e ao Motion, e o Cortes sabe do motion pedido quando ler a conversa.
 */
function anotarMotion(base, id, pedido, resposta, { em = tempo.agora() } = {}) {
  const sh = shorts.buscar(base, id);
  const { texto, ponto, trecho } = pedido || {};
  sh.conversa = [
    ...(sh.conversa || []),
    { quem: 'voce', texto: `Motion: ${String(texto || 'uma peça aqui').trim()}`, em, ...(ponto ? { ponto } : {}), ...(trecho ? { trecho } : {}) },
    { quem: 'motion', texto: resposta, em },
  ];
  return sh.conversa;
}

/**
 * Salvar e enviar num clique. Exporta SÓ se o vídeo não é o de agora, passa pela conferência (as
 * regras, uma por uma) e envia. A conferência com ✗ para tudo e diz o porquê. A grade de quadros
 * continua no botão "Conferir quadros", fora do caminho: com a prévia ao vivo, a pessoa já viu o
 * Short antes de clicar.
 * As dependências vêm de fora: quem chama sabe carregar e gravar a base entre um passo e outro.
 */
async function salvarEEnviar({ precisaExportar, exportar, conferir, enviar, aoAndar = () => {} }) {
  if (precisaExportar()) {
    aoAndar('exportando');
    const r = await exportar();
    if (r.estado !== 'pronto') throw new Error(r.motivo || 'a exportação não terminou pronta');
  }
  aoAndar('conferindo as regras');
  const c = conferir();
  // só o que trava impede o envio; o que é julgamento vai como aviso
  if (!c.pode) throw new Error(`não enviei: ${c.itens.filter((i) => i.trava && !i.ok).map((i) => i.texto).join(' · ')}`);
  aoAndar('enviando ao Drive');
  const r = await enviar();
  return { ...r, avisos: c.itens.filter((i) => i.aviso && !i.ok).map((i) => i.texto) };
}

module.exports = { conversar, aplicar, anotarMotion, salvarEEnviar, falaDoShort, AGENTE };
