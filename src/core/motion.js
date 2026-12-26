'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const claude = require('./claude');
const shorts = require('./shorts');

/**
 * O agente Motion: lê a fala do trecho, com os tempos, olha quadros do vídeo e escreve as peças de
 * animação. O app confere com as regras de `shorts.falhasDoMotion`; o que não passa volta ao agente
 * UMA vez, com o motivo.
 */

// um quadro por segundo: com 1,5 s o objeto se mexia entre um quadro e outro e o agente errava o lugar
const PASSO_S = 1;
const TENTATIVAS = 2;

/** A fala em frases com tempo: a mesma limpeza do Remotion (some "[…]"). */
function frases(caps) {
  let dentro = false;
  const limpas = caps.filter((c) => {
    const abre = c.text.includes('[');
    const fecha = c.text.includes(']');
    const pula = dentro || abre;
    if (abre) dentro = true;
    if (fecha) dentro = false;
    return !pula && !fecha;
  });
  const saida = [];
  let atual = null;
  for (const c of limpas) {
    if (!atual) atual = { de: c.startMs / 1000, ate: c.endMs / 1000, texto: '' };
    atual.texto += c.text;
    atual.ate = c.endMs / 1000;
    // a frase fecha na pontuação, ou quando passa de 2,5 s (o whisper às vezes não pontua)
    if (/[.,?!]$/.test(c.text.trim()) || atual.ate - atual.de > 2.5) {
      saida.push({ ...atual, texto: atual.texto.trim() });
      atual = null;
    }
  }
  if (atual && atual.texto.trim()) saida.push({ ...atual, texto: atual.texto.trim() });
  return saida.map((f) => ({ de: Math.round(f.de * 100) / 100, ate: Math.round(f.ate * 100) / 100, texto: f.texto }));
}

/**
 * O pedido da pessoa num ponto: o que ela quer, o ponto clicado no vídeo e/ou o trecho marcado na
 * régua, em segundos do Short. Vai junto o motion de agora: o agente devolve a lista inteira, e o que
 * não foi pedido para mexer fica igual.
 */
function textoDoPedido(pedido, motionAtual) {
  if (!pedido) return [];
  const { texto, ponto, trecho } = pedido;
  return [
    '',
    'PEDIDO DA PESSOA, NESTE PONTO DO SHORT (mexa só aqui):',
    `- o pedido: "${String(texto || 'uma peça de motion que ilustre o que é dito aqui').trim()}"`,
    ponto ? `- o ponto clicado: aos ${ponto.t} s, em x ${ponto.x}%, y ${ponto.y}% do quadro` : '',
    trecho ? `- o trecho marcado: de ${trecho.de} a ${trecho.ate} s` : '',
    motionAtual.length ? `- o motion de agora (devolva estas peças como estão, salvo se o pedido for sobre elas): ${motionAtual.map((m) => `${m.tipo} ${m.de}–${m.ate} s${m.x !== undefined ? ` em x ${m.x}%, y ${m.y}%` : ''}`).join(' · ')}` : '- o Short ainda não tem motion',
    '- o pedido da pessoa vale mais que a regra 1 ("sem frase, sem peça"); as outras regras continuam valendo',
  ].filter(Boolean);
}

/**
 * A conferência do próprio motion. O defeito mais comum é de LUGAR (o anel ao lado do objeto, o
 * rótulo em cima de outra coisa): o agente olha os quadros antes de pôr a peça, e ninguém olharia
 * depois. Então o app desenha cada peça no Short (o mesmo componente do render) e um agente confere a
 * folha de contato: só está pronto quando a prova diz que funciona.
 */
const FPS = 30;
/*
 * Os quadros de cada peça: a ENTRADA (passada a animação, até 0,8 s, ainda dentro dela) e a peça
 * ASSENTADA (a 80% dela, antes da saída). Um quadro só não vê o objeto que anda (o anel certo na
 * entrada e fora do lugar um segundo depois) nem se o texto parado dá para ler. Peça curta (< 1,2 s)
 * fica com um.
 */
function quadrosDaConferencia(lista) {
  return lista.flatMap((m, i) => {
    const dur = m.ate - m.de;
    const t1 = Math.round((m.de + Math.min(0.8, dur * 0.45)) * 100) / 100;
    const t2 = Math.round((m.de + dur * 0.8) * 100) / 100;
    return [{ i, t: t1, quadro: Math.round(t1 * FPS), momento: 'entrada' }, ...(dur >= 1.2 ? [{ i, t: t2, quadro: Math.round(t2 * FPS), momento: 'assentada' }] : [])];
  });
}

/** Renderiza no componente do Short (remotion still, a mesma CLI do render) o quadro de cada peça. */
async function conferirNoVideo({ base, sh, lista, trecho, dur, pasta, rodar = shorts.rodarNode }) {
  const proj = shorts.estadoProjeto(base);
  const video = path.relative(path.join(proj.dir, 'public'), trecho).split(path.sep).join('/');
  const props = path.join(pasta, 'props-conferencia.json');
  fs.writeFileSync(props, JSON.stringify({ video, inicio: 0, fim: dur, gancho: sh.gancho || '', textos: sh.textos || [], cta: sh.cta || '', legenda: !!sh.legenda, censuras: [], motion: lista, ...require('./perfil').marca(base, proj.dir) }));
  const saida = [];
  for (const q of quadrosDaConferencia(lista)) {
    const arquivo = path.join(pasta, `peca-${q.i + 1}-${q.momento}.jpeg`);
    // um por vez: stills 3D em paralelo falham
    await rodar([proj.cli, 'still', sh.formato || 'Corte', arquivo, `--props=${props}`, `--frame=${q.quadro}`, '--scale=0.5', '--image-format=jpeg', '--log=error'], { cwd: proj.dir, tempoLimite: 5 * 60 * 1000 });
    saida.push({ i: q.i, t: q.t, momento: q.momento, arquivo });
  }
  return saida;
}

async function propor(base, id, { diretorioDados, aoAndar = () => {}, bin = claude.acharClaude(), chamar = claude.chamarClaude, preparar = shorts.prepararTrecho, extrair = shorts.extrairQuadros, pedido = null, conferir = conferirNoVideo } = {}) {
  if (!bin) throw new Error('não achei o Claude Code neste computador — o agente Motion precisa dele');
  const sh = shorts.buscar(base, id);
  // a fala é a matéria-prima: transcreve mesmo se o Short sair sem legenda
  const { trecho, dur, legendaArq } = await preparar(base, sh, { diretorioDados, aoAndar, legenda: true });
  const falas = fs.existsSync(legendaArq) ? frases(JSON.parse(fs.readFileSync(legendaArq, 'utf8'))) : [];
  if (!falas.length) throw new Error('não há fala neste trecho — o motion nasce do que é dito');

  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-motion-'));
  try {
    aoAndar('olhando o vídeo');
    const tempos = [];
    for (let t = 0.2; t < dur - 0.15; t += PASSO_S) tempos.push(Math.round(t * 100) / 100);
    const quadros = await extrair(base, trecho, tempos, pasta, { grade: true });
    const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'motion.md'));
    let stdin = [
      `O Short tem ${dur} s. Gancho (0 a 2,5 s, no topo): "${sh.gancho}".`,
      sh.textos?.length ? `Letreiros já no vídeo: ${sh.textos.map((t) => `${t.de}–${t.ate} s "${t.texto}"`).join(' · ')}.` : '',
      '',
      'A fala, com os tempos (segundos do Short):',
      ...falas.map((f) => `- ${f.de.toFixed(2)}–${f.ate.toFixed(2)} s: ${f.texto}`),
      '',
      'Os quadros do vídeo, um por segundo, com a GRADE amarela de 10% em 10% (abra cada um com Read):',
      ...quadros.map((q) => `- t=${q.t}: ${q.arquivo}`),
      ...textoDoPedido(pedido, sh.motion || []),
      '',
      'Responda só com o bloco json.',
    ].filter((l) => l !== null).join('\n');
    let ultimo = [];
    for (let k = 1; k <= TENTATIVAS; k++) {
      aoAndar(k === 1 ? 'escrevendo o motion' : 'corrigindo o motion');
      const r = await chamar({ bin, args: claude.argumentos(agente, { verImagensEm: pasta }), stdin, cwd: pasta });
      if (!r.ok) throw new Error(`o agente Motion falhou: ${r.motivo}`);
      const lista = claude.extrairJson(r.texto, ['motion']).motion;
      ultimo = [...shorts.falhasDoMotion(lista, dur), ...(Array.isArray(lista) ? falhasDeDirecao(lista, dur, { legenda: !!sh.legenda }) : [])];
      if (!ultimo.length) return conferir ? conferirELevar({ base, sh, lista, trecho, dur, pasta, falas, conferir, chamar, bin, aoAndar }) : { motion: lista, falas };
      stdin += `\n\nO app recusou o motion:\n${ultimo.map((f) => `- ${f}`).join('\n')}\nCorrija e responda de novo, só com o bloco json.`;
    }
    throw new Error(`o motion do agente não passou na conferência: ${ultimo[0]}`);
  } finally {
    // os quadros mostram pessoas: não ficam no disco
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/**
 * Desenha, mostra ao agente e aceita a correção se ela passar nas regras. Quadro que não renderiza
 * ou correção recusada não travam: fica o motion que já tinha passado, e o motivo vai junto.
 */
async function conferirELevar({ base, sh, lista, trecho, dur, pasta, falas, conferir, chamar, bin, aoAndar }) {
  // quem confere é o revisor, não quem escreveu: o autor tende a aprovar o que fez
  const revisor = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'motion-revisor.md'));
  if (!lista.length) return { motion: lista, falas };
  let stills;
  try {
    aoAndar('desenhando o motion no vídeo curto para conferir');
    stills = await conferir({ base, sh, lista, trecho, dur, pasta });
  } catch (e) {
    return { motion: lista, falas, conferencia: { pulou: `não deu para desenhar os quadros: ${e.message}` } };
  }
  aoAndar('conferindo o motion desenhado');
  const stdin = [
    'CONFERÊNCIA: o app desenhou no Short o motion que outro agente escreveu. Abra cada imagem com Read e confira peça por peça:',
    ...stills.map((q) => `- peça ${q.i + 1} (${lista[q.i].tipo} ${lista[q.i].de}–${lista[q.i].ate} s), ${q.momento ? `${q.momento} ` : ''}no segundo ${q.t}: ${q.arquivo}`),
    '',
    `O motion de agora:\n${JSON.stringify({ motion: lista })}`,
    '',
    'Para cada peça: o anel do `apontar` e as ondas do `nfc` estão EM CIMA do objeto (não ao lado, não no fundo, não no corpo)? O `perfil` e o `presente` estão sem cobrir rosto? O rótulo está legível e dentro do quadro? Algo bate no gancho, no letreiro ou na legenda?',
    'Corrija só o que está errado (mova x/y, ou tire a peça se o objeto não está à vista) e devolva a lista INTEIRA. Se tudo está certo, devolva igual.',
    'Responda só com o bloco json: {"motion": [...], "notas": ["o que mudou e por quê"]}',
  ].join('\n');
  const r = await chamar({ bin, args: claude.argumentos(revisor, { verImagensEm: pasta }), stdin, cwd: pasta });
  if (!r.ok) return { motion: lista, falas, conferencia: { pulou: `o agente não respondeu a conferência: ${r.motivo}` } };
  let j;
  try {
    j = claude.extrairJson(r.texto, ['motion']);
  } catch (e) {
    return { motion: lista, falas, conferencia: { pulou: `a conferência veio sem o json: ${e.message}` } };
  }
  const f = [...shorts.falhasDoMotion(j.motion, dur), ...(Array.isArray(j.motion) ? falhasDeDirecao(j.motion, dur, { legenda: !!sh.legenda }) : [])];
  if (f.length) return { motion: lista, falas, conferencia: { pulou: `a correção não passou nas regras (${f[0]})` } };
  return { motion: j.motion, falas, conferencia: { notas: Array.isArray(j.notas) ? j.notas.map(String) : [] } };
}

/*
 * A direção em números. As regras de lugar e de tempo no texto do agente (motion.md) não bastam: o
 * agente esquece. Aqui elas viram conta, e o agente corrige antes de o app aceitar. A leitura pede
 * 0,3 s por palavra + 0,5 s; é um herói por cena; a informação assenta e fica; o que não dá para ler
 * sai. Só vale para o que o AGENTE escreve: o que a pessoa ajusta à mão no estúdio passa só pelas
 * regras de formato (shorts.falhasDoMotion).
 */
const LEITURA_POR_PALAVRA = 0.3;
const LEITURA_BASE = 0.5;
const ENTRADA_S = 0.5; // a animação de entrada, antes de o texto ficar parado para ler
const PECA_MAX_S = 6;
const HEROIS = ['perfil', 'presente', 'numero'];
const GANCHO = { ate: 2.5, faixa: [11, 21] };
const LEGENDA = [78, 85];
const virgula = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
const palavras = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;

/** A faixa vertical (em % do quadro) que cada peça ocupa, pelo desenho dela no Short. */
function faixa(m) {
  if (m.tipo === 'link') return [3, 20];
  if (m.tipo === 'apontar') return [m.y - 20, m.y + 3]; // o rótulo sobe ~17% acima do anel
  if (m.tipo === 'nfc') return [m.y - 6, m.y + 6];
  if (m.tipo === 'numero') return [m.y - 8, m.y + 8]; // a placa tem ~14% de altura
  return [m.y - 12.5, m.y + 12.5]; // perfil (~25% de altura) e presente (~25% em volta)
}
const cruza = ([a, b], [c, d]) => a < d && c < b;

function falhasDeDirecao(lista, dur, { legenda = false } = {}) {
  const f = [];
  lista.forEach((m, i) => {
    const n = `motion ${i + 1}`;
    const fica = m.ate - m.de;
    const texto = m.tipo === 'apontar' ? `o rótulo "${m.rotulo}"` : m.tipo === 'link' ? `a notificação "${m.titulo}"` : m.tipo === 'numero' ? `o número "${m.valor}"` : null;
    const ler = m.tipo === 'apontar' ? palavras(m.rotulo) : m.tipo === 'link' ? palavras(m.titulo) + 1 : m.tipo === 'numero' ? palavras(m.valor) + palavras(m.rotulo) : 0;
    const precisa = ler ? ENTRADA_S + LEITURA_BASE + LEITURA_POR_PALAVRA * ler : 0;
    if (texto && fica < precisa - 0.01) f.push(`${n}: ${texto} pede ${virgula(precisa)} s na tela para ser lido (tem ${virgula(fica)} s)`);
    if (fica > PECA_MAX_S + 0.01) f.push(`${n}: fica ${virgula(fica)} s: a peça passa de ${PECA_MAX_S} s e vira papel de parede`);
    if (m.de < GANCHO.ate && cruza(faixa(m), GANCHO.faixa)) f.push(`${n}: bate no gancho (topo, até 2,5 s) — desça a peça ou comece depois de 2,5 s`);
    if (legenda && HEROIS.includes(m.tipo) && cruza(faixa(m), LEGENDA)) f.push(`${n}: cobre a legenda (78% a 85%) — suba a peça`);
    if (HEROIS.includes(m.tipo)) {
      const k = lista.findIndex((o, j) => j < i && HEROIS.includes(o.tipo) && o.de < m.ate && m.de < o.ate - 0.05);
      if (k >= 0) f.push(`${n}: o ${m.tipo} entra em ${virgula(m.de)} s com o ${lista[k].tipo} (motion ${k + 1}) ainda na tela — um herói por vez`);
    }
  });
  return f;
}

module.exports = { falhasDeDirecao, frases, propor, PASSO_S, quadrosDaConferencia, conferirNoVideo };
