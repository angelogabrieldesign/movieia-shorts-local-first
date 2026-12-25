'use strict';

/**
 * O corte da PESSOA como gabarito. O vídeo que ela editou e publicou é a resposta certa: alinhando as
 * palavras dele (a legenda automática do YouTube, com o tempo de cada palavra) com as palavras dos
 * takes brutos (que o app já transcreveu), sai que trecho de que take ficou, e em que ordem. Daí a
 * montagem se mede pela distância até esse corte, régua melhor que qualquer nota de modelo.
 *
 * A medida separa dois defeitos: o que falta (a pessoa manteve e a montagem cortou) e o que sobra (a
 * montagem manteve e a pessoa cortou). São consertos diferentes.
 */

const norm = (w) => String(w).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const ANCORA = 3; // palavras seguidas iguais para começar um trecho
const MIN_TRECHO = 4; // palavras: abaixo disso é coincidência ("olha isso aqui")

/** As palavras de uma legenda json3 do YouTube, com o segundo em que cada uma entra. */
function palavrasDaLegenda(json3) {
  const out = [];
  for (const ev of json3.events || []) {
    for (const sg of ev.segs || []) {
      const t = ((ev.tStartMs || 0) + (sg.tOffsetMs || 0)) / 1000;
      for (const w of String(sg.utf8 || '').split(/\s+/).filter(Boolean)) if (norm(w)) out.push({ t, w: norm(w), texto: w });
    }
  }
  return out;
}

/**
 * Alinha o vídeo publicado com os takes: cada trecho é um pedaço contínuo de um take que aparece no
 * vídeo. A legenda automática erra e junta palavras, então cada trecho tolera 2 tropeços.
 */
function alinhar(final, takes) {
  const bruto = [];
  for (const tk of takes) for (const w of tk.palavras || []) if (norm(w.texto)) bruto.push({ take: tk.id, de: w.de, ate: w.ate, w: norm(w.texto) });
  const indice = new Map();
  bruto.forEach((b, i) => {
    if (i + ANCORA > bruto.length) return;
    const k = bruto.slice(i, i + ANCORA).map((x) => x.w).join(' ');
    if (!indice.has(k)) indice.set(k, []);
    indice.get(k).push(i);
  });
  const corridas = [];
  for (let i = 0; i + ANCORA <= final.length; i++) {
    const k = final.slice(i, i + ANCORA).map((x) => x.w).join(' ');
    for (const r of indice.get(k) || []) {
      let a = i;
      let b = r;
      let erros = 0;
      let n = 0;
      // o trecho termina na última palavra que BATEU: o tropeço tolerado no fim não entra nele
      let ultA = i;
      let ultB = r;
      while (a < final.length && b < bruto.length && bruto[b].take === bruto[r].take) {
        if (final[a].w === bruto[b].w) { n++; ultA = a; ultB = b; a++; b++; continue; }
        if (erros >= 2) break;
        erros++;
        if (final[a + 1]?.w === bruto[b].w) a++;
        else if (final[a].w === bruto[b + 1]?.w) b++;
        else { a++; b++; }
      }
      if (n >= MIN_TRECHO) corridas.push({ fi: i, ff: ultA, bi: r, bf: ultB, n });
    }
  }
  // cobre o vídeo com os trechos mais longos primeiro, sem um passar por cima do outro
  corridas.sort((x, y) => y.n - x.n);
  const usada = new Array(final.length).fill(false);
  const escolhidas = [];
  for (const c of corridas) {
    let livre = 0;
    for (let i = c.fi; i <= c.ff; i++) if (!usada[i]) livre++;
    if (livre < Math.max(MIN_TRECHO, (c.ff - c.fi + 1) * 0.7)) continue;
    for (let i = c.fi; i <= c.ff; i++) usada[i] = true;
    escolhidas.push(c);
  }
  escolhidas.sort((x, y) => x.fi - y.fi);
  const r2 = (v) => Math.round(v * 100) / 100;
  const segs = escolhidas.map((c) => ({ emDele: r2(final[c.fi].t), take: bruto[c.bi].take, de: r2(bruto[c.bi].de), ate: r2(bruto[c.bf].ate), texto: final.slice(c.fi, c.ff + 1).map((x) => x.texto).join(' ').slice(0, 200) }));
  return { segs, palavras: final.length, alinhadas: usada.filter(Boolean).length };
}

const porTake = (lista) => {
  const m = new Map();
  for (const s of lista) { if (!m.has(s.take)) m.set(s.take, []); m.get(s.take).push([s.de, s.ate]); }
  return m;
};
const soma = (iv) => iv.reduce((s, [a, b]) => s + (b - a), 0);
const comum = (A, B) => { let s = 0; for (const [a, b] of A) for (const [c, d] of B) s += Math.max(0, Math.min(b, d) - Math.max(a, c)); return s; };
/** O que está em A e não em B (trechos de mais de 0,5 s). */
function menos(A, B) {
  const out = [];
  for (const [a, b] of A) {
    let cur = [[a, b]];
    for (const [c, d] of B) cur = cur.flatMap(([x, y]) => (d <= x || c >= y ? [[x, y]] : [...(c > x ? [[x, c]] : []), ...(d < y ? [[d, y]] : [])]));
    out.push(...cur);
  }
  return out.filter(([x, y]) => y - x > 0.5);
}

/**
 * A distância da montagem (os pedaços da edição) até o corte da pessoa: `precisao` (do que deixamos,
 * quanto ela também deixou), `cobertura` (da fala que ela deixou, quanto nós tínhamos) e as `sobras`
 * (o que deixamos e ela cortou), da maior para a menor, com a fala de cada uma.
 */
function distancia(gabarito, pedacos, takes) {
  const D = porTake(gabarito.segs);
  const N = porTake(pedacos);
  let tD = 0;
  let tN = 0;
  let tC = 0;
  for (const id of new Set([...D.keys(), ...N.keys()])) {
    const a = D.get(id) || [];
    const b = N.get(id) || [];
    tD += soma(a);
    tN += soma(b);
    tC += comum(a, b);
  }
  const sobras = [];
  for (const [id, b] of N) {
    const tk = takes.find((t) => t.id === id);
    for (const [x, y] of menos(b, D.get(id) || [])) {
      const fala = (tk?.palavras || []).filter((w) => !w.ruido && w.de >= x && w.de < y).map((w) => w.texto).join(' ');
      sobras.push({ take: id, nome: tk?.nome || id, de: Math.round(x * 10) / 10, ate: Math.round(y * 10) / 10, fala });
    }
  }
  sobras.sort((p, q) => q.ate - q.de - (p.ate - p.de));
  const pc = (v) => Math.round(v * 100);
  return {
    precisao: tN ? pc(tC / tN) : 0,
    cobertura: tD ? pc(tC / tD) : 0,
    falaDele: Math.round(tD),
    nossa: Math.round(tN),
    sobra: Math.round(tN - tC),
    sobraSemFala: Math.round(sobras.filter((s) => !s.fala).reduce((s, x) => s + (x.ate - x.de), 0)),
    sobras,
  };
}

module.exports = { norm, palavrasDaLegenda, alinhar, distancia, menos };
