'use strict';

/**
 * A limpeza proposta do episódio longo: fala errada, respiro e tropeço. Regra que vale para tudo
 * aqui: NADA é apagado. Sai uma lista de cortes, cada um com o motivo, e a pessoa aprova na revisão. É
 * texto puro sobre as palavras e os silêncios: 60 min são ~9 mil palavras, milissegundos.
 *
 * Os cortes, do mais seguro ao que mais pede o olho da pessoa:
 *   pausa    silêncio acima do limite (padrão 0,6 s). Fica um RESPIRO natural (padrão 0,2 s,
 *            metade de cada lado), senão a fala emenda e soa robótica. O silêncio antes da
 *            primeira palavra e depois da última sai inteiro, menos meio respiro.
 *   vicio    "hã", "ahn", "hum" e o "é…" arrastado. O "é" sozinho é verbo ("é aqui"): só conta
 *            com reticências ou repetido ("éé").
 *   gaguejo  a mesma palavra seguida ("eu eu eu fiz"): saem as repetições de antes e fica a
 *            última, que é a que emenda com o resto da frase.
 *   cortada  palavra que o whisper marcou cortada ("marce-") ou que é o começo da seguinte
 *            ("marce marcenaria").
 *   retake   a frase repetida ou recomeçada: fica só a ÚLTIMA versão. Vale entre takes também
 *            (errar e gravar de novo no take seguinte).
 *   sugestao "tipo", "né", "então", "aí": às vezes são da frase. Saem marcados, mas DESLIGADOS
 *            por padrão: a pessoa liga se quiser.
 */

const PADRAO = { pausa: 0.6, respiro: 0.2, sugestoes: false };
const VICIOS = new Set(['hã', 'ã', 'ahn', 'ahm', 'an', 'hum', 'humm', 'hmm', 'hm', 'uhm', 'ééé', 'éé', 'eh', 'ehh', 'aaa', 'ããã']);
const SUGESTOES = new Set(['tipo', 'né', 'então', 'aí', 'enfim']);
// o "é" só é vício arrastado ou repetido: "é aqui que…" é verbo
const E_ARRASTADO = /^[ée]h*\s*(\.\.\.|…)$/i;
const RETICENCIAS = /(\.\.\.|…|-|—)$/;
// palavras curtas que começam outras sem ser gaguejo ("com computador", "pro produto")
const CURTAS_COMUNS = new Set(['que', 'com', 'por', 'pra', 'pro', 'sem', 'mas', 'mais', 'uma', 'uns', 'sua', 'seu', 'ele', 'ela', 'isso', 'esse', 'essa', 'este', 'esta', 'aqui', 'ali', 'não', 'sim', 'até', 'foi', 'vai', 'tem', 'ter', 'são', 'era', 'meu', 'minha', 'para', 'pela', 'pelo', 'nos', 'nas', 'dos', 'das']);
const FIM_DE_FRASE = /[.!?…]$/;

const r3 = (v) => Math.round(v * 1000) / 1000;
// a palavra como se compara: minúscula, sem pontuação; o acento fica ("é" ≠ "e")
const norma = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const semAcento = (t) => norma(t).normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * O whisper às vezes "ouve" fala onde não há (música, ruído): a mesma palavra ou o mesmo trecho
 * curto em loop ("de de de…", "E aí E aí E aí…"). Uma a três palavras repetidas quatro ou mais vezes
 * em fila é isso, não gaguejo: saem da análise, e a tela mostra apagado.
 */
const LOOP_MIN = 4;
function indicesDeLoop(palavras) {
  const n = palavras.map((p) => norma(p.texto));
  const fora = new Set();
  for (let tam = 1; tam <= 3; tam++) {
    for (let i = 0; i + tam <= n.length;) {
      let reps = 1;
      while (i + (reps + 1) * tam <= n.length && n.slice(i + reps * tam, i + (reps + 1) * tam).join(' ') === n.slice(i, i + tam).join(' ')) reps++;
      if (reps >= LOOP_MIN && n.slice(i, i + tam).some(Boolean)) {
        for (let k = i; k < i + reps * tam; k++) fora.add(k);
        i += reps * tam;
      } else i++;
    }
  }
  return fora;
}
const semAlucinacao = (palavras) => { const fora = indicesDeLoop(palavras); return palavras.filter((_, i) => !fora.has(i)); };

/**
 * Take sem fala: menos que isto de palavras de verdade (depois de tirar o loop). É imagem de apoio
 * com som ambiente, que o whisper transcreve como "de barulho de", e fica INTEIRO: sem corte de pausa
 * e fora da comparação de retake, que cortaria o take todo (e a imagem junto).
 */
const SEM_FALA_MIN = 4;

/**
 * O silêncio do ffmpeg menos onde há fala. Com o take gravado baixo, o silencedetect marca a fala
 * como silêncio (até 12 s de um take de 13) e a "pausa" engoliria frases. O sinal do erro é uma
 * palavra COMEÇAR dentro do silêncio: aí sai do silêncio a fala dela, estimada em 0,15 s + 0,06 s por
 * letra (o fim que o whisper dá não serve: ele estica até a próxima palavra). A palavra que começou
 * antes do silêncio não conta: a estimativa larga comeria as pausas de verdade dos takes normais.
 */
function silenciosSemFala(silencios, palavras) {
  const out = [];
  for (const s of silencios) {
    let pedacos = [{ de: s.de, ate: s.ate }];
    for (const p of palavras) {
      if (p.de <= s.de + 0.02 || p.de >= s.ate) continue;
      const f = { de: p.de, ate: p.de + 0.15 + 0.06 * norma(p.texto).length };
      pedacos = pedacos.flatMap((x) => (f.ate <= x.de || f.de >= x.ate ? [x] : [{ de: x.de, ate: f.de }, { de: f.ate, ate: x.ate }]).filter((y) => y.ate - y.de > 0.01));
    }
    out.push(...pedacos);
  }
  return out.map((x) => ({ de: r3(x.de), ate: r3(x.ate) }));
}

/** As frases de um take: fecham na pontuação final ou num silêncio de pelo menos `pausa`. */
function frases(palavras, silencios, pausa) {
  const lista = [];
  let atual = [];
  palavras.forEach((p, i) => {
    atual.push(i);
    const prox = palavras[i + 1];
    const silencioDepois = prox && silencios.some((s) => s.ate - s.de >= pausa && s.de >= p.de - 0.05 && s.ate <= prox.ate + 0.05 && s.de < prox.de + 0.05);
    if (!prox || FIM_DE_FRASE.test(p.texto) || RETICENCIAS.test(p.texto) || silencioDepois) {
      lista.push(atual);
      atual = [];
    }
  });
  return lista;
}

// quantas palavras iguais as duas frases têm no começo
function comecoIgual(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && semAcento(a[n]) === semAcento(b[n])) n++;
  return n;
}
function parecidas(a, b) {
  const A = new Set(a.map(semAcento).filter(Boolean));
  const B = new Set(b.map(semAcento).filter(Boolean));
  if (!A.size || !B.size) return 0;
  let comum = 0;
  for (const x of A) if (B.has(x)) comum++;
  return comum / A.size;
}

/**
 * A frase A é uma tentativa que a B refaz? Três jeitos de saber:
 *  - as duas começam com as mesmas 3 palavras (ou A inteira, se for mais curta): o recomeço;
 *  - A ficou no meio (reticências, travessão) e B começa igual a ela: "onde sai a... porque";
 *  - B diz quase tudo o que A disse (80% das palavras de A): a frase repetida, mesmo enxugada.
 */
function eRetake(a, b) {
  if (a.length < 2 && !RETICENCIAS.test(a[a.length - 1] || '')) return false;
  const igual = comecoIgual(a, b);
  if (igual >= Math.min(3, a.length)) return true;
  if (RETICENCIAS.test(a[a.length - 1]) && igual >= 1) return true;
  return a.length >= 4 && parecidas(a, b) >= 0.8;
}

/** Junta intervalos que se tocam (um corte de palavra e uma pausa seguidos viram um só). */
function unir(lista) {
  const ord = [...lista].sort((x, y) => x.de - y.de);
  const out = [];
  for (const c of ord) {
    const u = out[out.length - 1];
    if (u && c.de <= u.ate + 0.001) u.ate = Math.max(u.ate, c.ate);
    else out.push({ de: c.de, ate: c.ate });
  }
  return out;
}

/**
 * Os cortes propostos de um episódio. `takes` vem na ordem de gravação, cada um com
 * { id, nome, segundos, palavras, silencios }. Devolve os cortes (com motivo e se estão ligados)
 * e a conta: quanto tem de bruto e quanto fica.
 */
function propor(takes, opcoes = {}) {
  const o = { ...PADRAO, ...opcoes };
  const meio = o.respiro / 2;
  const cortes = [];
  const add = (take, de, ate, motivo, texto, palavras = []) => {
    if (ate - de < 0.05) return;
    cortes.push({ id: `${take.id}@${r3(de)}`, take: take.id, nome: take.nome, de: r3(de), ate: r3(ate), segundos: r3(ate - de), motivo, texto, palavras, ligado: motivo !== 'sugestao' || !!o.sugestoes });
  };
  // a palavra sai do começo dela ao começo da seguinte (o whisper estica o fim até lá)
  const fimDaPalavra = (take, i) => take.palavras[i + 1]?.de ?? Math.min(take.segundos || Infinity, take.palavras[i].ate);

  // as frases de todos os takes, em ordem, para achar o retake mesmo entre um take e o seguinte
  const todas = [];
  for (let take of takes) {
    take = { ...take, palavras: semAlucinacao(take.palavras || []) };
    const pal = take.palavras;
    if (pal.length < SEM_FALA_MIN) continue;
    const sil = silenciosSemFala(take.silencios || [], pal);
    for (const idx of frases(pal, sil, o.pausa)) todas.push({ take, idx, textos: idx.map((i) => pal[i].texto) });

    // pausas (com o respiro). As pontas do take (antes da primeira palavra e depois da última) viram
    // UM corte cada: entre dois silêncios do fim só há ruído, e sairiam dois "silêncio no fim" seguidos.
    // O do começo sai desde o zero se começa nos primeiros 0,3 s: o fiapo antes dele viraria um piscar
    // de imagem no Premiere.
    const primeira = pal[0].de;
    const ultima = pal[pal.length - 1].de;
    const antes = sil.filter((s) => s.ate <= primeira + 0.05);
    const depois = sil.filter((s) => s.de >= ultima);
    if (antes.length) {
      const de = Math.min(...antes.map((s) => s.de));
      const ate = Math.max(...antes.map((s) => s.ate));
      if (ate - de >= o.pausa) add(take, de <= 0.3 ? 0 : de, ate - meio, 'pausa', `${(ate - de).toFixed(1)} s de silêncio no começo`);
    }
    // o fim: silêncios separados por menos de 1 s viram um (o ruído curto entre eles não é nada);
    // um trecho com som mais longo entre eles FICA: depois de falar, quem grava às vezes mostra a peça em
    // silêncio, e cortar tudo até o fim do take levaria essa imagem. O último bloco só vai até o fim do
    // arquivo se termina a menos de 0,5 s dele.
    const blocos = [];
    for (const s of [...depois].sort((x, y) => x.de - y.de)) {
      const u = blocos[blocos.length - 1];
      if (u && s.de - u.ate < 1) u.ate = Math.max(u.ate, s.ate);
      else blocos.push({ de: s.de, ate: s.ate });
    }
    blocos.forEach((b, k) => {
      const ultimo = k === blocos.length - 1;
      const ate = ultimo && (take.segundos || 0) - b.ate < 0.5 ? Math.max(b.ate, take.segundos || 0) : b.ate;
      if (ate - b.de < o.pausa) return;
      if (ultimo && ate >= (take.segundos || 0)) add(take, b.de + meio, ate, 'pausa', `${(ate - b.de).toFixed(1)} s de silêncio no fim`);
      else add(take, b.de + meio, ate - meio, 'pausa', `${(ate - b.de).toFixed(1)} s de pausa`);
    });
    for (const s of sil) {
      const dur = s.ate - s.de;
      if (dur < o.pausa || s.ate <= primeira + 0.05 || s.de >= ultima) continue;
      add(take, s.de + meio, s.ate - meio, 'pausa', `${dur.toFixed(1)} s de pausa`);
    }

    pal.forEach((p, i) => {
      const n = norma(p.texto);
      const prox = pal[i + 1];
      if (VICIOS.has(n) || E_ARRASTADO.test(p.texto.trim())) return add(take, p.de, fimDaPalavra(take, i), 'vicio', p.texto, [i]);
      // gaguejo é repetição RÁPIDA (até 1 s de uma à outra): "eu… eu acho" com pausa longa é frase
      if (prox && n && n === norma(prox.texto) && n.length <= 12 && prox.de - p.de <= 1) return add(take, p.de, prox.de, 'gaguejo', `${p.texto} ${prox.texto}`, [i]);
      // o começo da seguinte: 3 a 5 letras, a seguinte bem mais longa, e não uma palavra comum
      const comeco = prox && n.length >= 3 && n.length <= 5 && norma(prox.texto).length >= n.length + 3 && norma(prox.texto).startsWith(n) && !CURTAS_COMUNS.has(n) && !SUGESTOES.has(n);
      if (/-$/.test(p.texto) || comeco) return add(take, p.de, fimDaPalavra(take, i), 'cortada', `${p.texto} → ${prox?.texto || ''}`, [i]);
      if (SUGESTOES.has(n)) add(take, p.de, fimDaPalavra(take, i), 'sugestao', p.texto, [i]);
    });
  }

  // retakes: a frase sai quando uma das duas seguintes a refaz (fica a última versão boa)
  for (let k = 0; k < todas.length; k++) {
    const a = todas[k];
    const refeita = [todas[k + 1], todas[k + 2]].find((b) => b && eRetake(a.textos, b.textos));
    if (!refeita) continue;
    const pal = a.take.palavras;
    const de = pal[a.idx[0]].de;
    const ate = fimDaPalavra(a.take, a.idx[a.idx.length - 1]);
    add(a.take, de, ate, 'retake', `“${a.textos.join(' ')}” → refeita: “${refeita.textos.join(' ').slice(0, 80)}”`, a.idx);
  }

  return { opcoes: o, cortes: cortes.sort((x, y) => takes.findIndex((t) => t.id === x.take) - takes.findIndex((t) => t.id === y.take) || x.de - y.de), ...conta(takes, cortes) };
}

/**
 * As versões de cada fala: a fala e os retakes dela, em ordem, para o agente escolher qual fica (a
 * limpeza sozinha fica sempre com a última). Um grupo é uma corrente de frases em que cada uma é
 * refeita por uma das duas seguintes (a mesma regra do retake). Take sem fala e o loop do whisper
 * ficam de fora, como na proposta.
 */
function gruposDeVersoes(takes, opcoes = {}) {
  const o = { ...PADRAO, ...opcoes };
  const todas = [];
  for (const t0 of takes) {
    const take = { ...t0, palavras: semAlucinacao(t0.palavras || []) };
    if (take.palavras.length < SEM_FALA_MIN) continue;
    const sil = silenciosSemFala(take.silencios || [], take.palavras);
    for (const idx of frases(take.palavras, sil, o.pausa)) {
      const pal = take.palavras;
      const ate = pal[idx[idx.length - 1] + 1]?.de ?? Math.min(take.segundos || Infinity, pal[idx[idx.length - 1]].ate);
      todas.push({ take: take.id, nome: take.nome, de: r3(pal[idx[0]].de), ate: r3(ate), textos: idx.map((i) => pal[i].texto), certeza: Math.round((idx.reduce((s2, i) => s2 + (pal[i].certeza ?? 1), 0) / idx.length) * 100) / 100 });
    }
  }
  const grupos = [];
  const usada = new Set();
  for (let k = 0; k < todas.length; k++) {
    if (usada.has(k)) continue;
    const g = [k];
    let atual = k;
    for (;;) {
      const prox = [atual + 1, atual + 2].find((j) => j < todas.length && !usada.has(j) && eRetake(todas[atual].textos, todas[j].textos));
      if (prox === undefined) break;
      g.push(prox);
      atual = prox;
    }
    if (g.length < 2) continue;
    g.forEach((j) => usada.add(j));
    grupos.push(g.map((j) => ({ take: todas[j].take, nome: todas[j].nome, de: todas[j].de, ate: todas[j].ate, texto: todas[j].textos.join(' '), certeza: todas[j].certeza })));
  }
  return grupos;
}

/** Quanto tem de bruto e quanto fica, só com os cortes ligados (os que se sobrepõem contam uma vez). */
function conta(takes, cortes) {
  const bruto = takes.reduce((s, t) => s + (t.segundos || 0), 0);
  let sai = 0;
  for (const t of takes) for (const u of unir(cortes.filter((c) => c.take === t.id && c.ligado))) sai += u.ate - u.de;
  const porMotivo = {};
  for (const c of cortes) {
    porMotivo[c.motivo] ||= { quantos: 0, segundos: 0 };
    porMotivo[c.motivo].quantos++;
    porMotivo[c.motivo].segundos = r3(porMotivo[c.motivo].segundos + c.segundos);
  }
  return { bruto: r3(bruto), fica: r3(bruto - sai), sai: r3(sai), porMotivo };
}

module.exports = { gruposDeVersoes, silenciosSemFala, indicesDeLoop, SEM_FALA_MIN, semAlucinacao, LOOP_MIN, PADRAO, VICIOS, SUGESTOES, norma, frases, comecoIgual, eRetake, unir, propor, conta };
