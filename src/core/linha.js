'use strict';

/**
 * A timeline do episódio longo. A proposta da limpeza é o take menos os cortes ligados; a timeline
 * precisa de outra coisa: uma LISTA de pedaços, cada um um trecho de um take, na ordem em que vão
 * tocar, que a pessoa corta com a lâmina, apara pelas bordas, move e apaga.
 *
 * A proposta continua sendo o ponto de partida: na primeira mexida na timeline, a lista nasce dos
 * pedaços que a proposta deixa (`premiere.segmentos`), e daí em diante quem manda é ela. A
 * proposta (pausa, respiro, cortes desfeitos) não reescreve mais o que foi feito à mão. "Voltar à
 * proposta" apaga a lista. Cada mexida guarda a lista de antes (até 30) para o ⌘Z.
 *
 * Tudo aqui é conta sobre a lista; quem guarda é o `longo.js`.
 */

const MIN_PEDACO = 0.2;
const HISTORICO = 30;
const r3 = (v) => Math.round(v * 1000) / 1000;

let contador = 0;
const novoId = () => `p${Date.now().toString(36)}${(contador++).toString(36)}`;

/**
 * A lista a partir dos pedaços da proposta. Os ids são previsíveis (s0, s1…): a tela mostra a
 * proposta como timeline ANTES da primeira mexida, e a lâmina precisa dizer em que pedaço cortou.
 * Os pedaços que nascem das mexidas ganham ids novos.
 */
function materializar(segmentos) {
  return segmentos.map((s, i) => ({ id: `s${i}`, take: s.take, de: r3(s.de), ate: r3(s.ate) }));
}

const achar = (linha, id) => {
  const i = linha.findIndex((p) => p.id === id);
  if (i < 0) throw new Error('esse pedaço não está mais na timeline');
  return i;
};

/** A lâmina: parte o pedaço no ponto `t` (segundos DO TAKE). Os dois lados precisam de 0,2 s. */
function cortar(linha, id, t) {
  const i = achar(linha, id);
  const p = linha[i];
  const ponto = r3(Number(t));
  if (!(ponto - p.de >= MIN_PEDACO && p.ate - ponto >= MIN_PEDACO)) throw new Error('corte a pelo menos 0,2 s das bordas do pedaço');
  return [...linha.slice(0, i), { ...p, ate: ponto }, { id: novoId(), take: p.take, de: ponto, ate: p.ate }, ...linha.slice(i + 1)];
}

/**
 * Arrastar as bordas: o começo e/ou o fim do pedaço, em segundos DO TAKE. Não passa do começo nem
 * do fim do arquivo (`duracao`) e o pedaço não fica com menos de 0,2 s.
 */
function aparar(linha, id, { de, ate } = {}, duracao = Infinity) {
  const i = achar(linha, id);
  const p = linha[i];
  const nde = r3(Math.max(0, de === undefined ? p.de : Number(de)));
  const nate = r3(Math.min(duracao, ate === undefined ? p.ate : Number(ate)));
  if (!(nate - nde >= MIN_PEDACO)) throw new Error('o pedaço precisa de pelo menos 0,2 s');
  return linha.map((x, k) => (k === i ? { ...x, de: nde, ate: nate } : x));
}

/** Arrastar o pedaço para outra posição (o índice de destino na lista). */
function mover(linha, id, para) {
  const i = achar(linha, id);
  const destino = Math.max(0, Math.min(linha.length - 1, Number(para)));
  const copia = [...linha];
  const [p] = copia.splice(i, 1);
  copia.splice(destino, 0, p);
  return copia;
}

/** Apagar o pedaço (o vídeo continua no Drive: sai só da edição). */
function apagar(linha, id) {
  const i = achar(linha, id);
  if (linha.length === 1) throw new Error('a timeline precisa de pelo menos um pedaço');
  return linha.filter((_, k) => k !== i);
}

/**
 * Editar pelo texto (sem voz sintética): tirar as palavras escolhidas é tirar aquele trecho DO TAKE
 * de todo pedaço que o contém. O pedaço que tem o trecho no meio vira dois; o que tem numa ponta é
 * aparado; o que fica só com o trecho some. Sobra menor que 0,2 s também some (piscaria na tela).
 */
function tirar(linha, take, de, ate) {
  const a = r3(Number(de));
  const b = r3(Number(ate));
  if (!(b > a)) throw new Error('escolha pelo menos uma palavra');
  const out = [];
  let mexeu = false;
  for (const p of linha) {
    if (p.take !== take || p.ate <= a || p.de >= b) { out.push(p); continue; }
    mexeu = true;
    if (a - p.de >= MIN_PEDACO) out.push({ ...p, ate: a });
    if (p.ate - b >= MIN_PEDACO) out.push({ id: a - p.de >= MIN_PEDACO ? novoId() : p.id, take: p.take, de: b, ate: p.ate });
  }
  if (!mexeu) throw new Error('essas palavras já estão fora da edição');
  if (!out.length) throw new Error('a edição precisa de pelo menos um pedaço');
  return out;
}

/**
 * Devolver o que saiu: o trecho DO TAKE volta. Se encosta num pedaço do mesmo take (logo antes ou
 * logo depois), ele cresce; se não, entra um pedaço novo logo depois do último pedaço daquele take
 * que vem antes no tempo do take (ou no começo, se nenhum vem antes).
 */
function devolver(linha, take, de, ate) {
  const a = r3(Number(de));
  const b = r3(Number(ate));
  if (!(b - a >= 0.05)) throw new Error('escolha pelo menos uma palavra');
  const encosta = (x, y) => Math.abs(x - y) < 0.06;
  const antes = linha.findIndex((p) => p.take === take && encosta(p.ate, a));
  const depois = linha.findIndex((p) => p.take === take && encosta(p.de, b));
  let nova = linha.map((p) => ({ ...p }));
  if (antes >= 0 && depois >= 0 && antes + 1 === depois) {
    nova[antes].ate = nova[depois].ate;
    nova.splice(depois, 1);
  } else if (antes >= 0) nova[antes].ate = Math.max(nova[antes].ate, b);
  else if (depois >= 0) nova[depois].de = Math.min(nova[depois].de, a);
  else {
    let pos = -1;
    nova.forEach((p, i) => { if (p.take === take && p.ate <= a + 0.06) pos = i; });
    nova.splice(pos + 1, 0, { id: novoId(), take, de: a, ate: b });
  }
  return nova;
}

/** Onde cada pedaço começa e termina na timeline (segundos do vídeo final). */
function posicoes(linha) {
  let t = 0;
  return linha.map((p) => {
    const ini = t;
    t = r3(t + (p.ate - p.de));
    return { ...p, ini: r3(ini), fim: t };
  });
}

/** O pedaço e o segundo DO TAKE num ponto da timeline (para a lâmina e para o vídeo de cima). */
function noTempo(linha, t) {
  for (const p of posicoes(linha)) if (t >= p.ini && t < p.fim) return { id: p.id, take: p.take, t: r3(p.de + (t - p.ini)) };
  return null;
}

/** Guarda a lista de antes no histórico (o mais novo no fim), até 30. */
const empilhar = (historico, linha) => [...(historico || []), linha].slice(-HISTORICO);

module.exports = { MIN_PEDACO, HISTORICO, materializar, cortar, aparar, mover, apagar, tirar, devolver, posicoes, noTempo, empilhar };
