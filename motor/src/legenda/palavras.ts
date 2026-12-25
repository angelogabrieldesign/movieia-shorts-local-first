import type { Caption } from "@remotion/captions";

/** Uma palavra falada, em segundos do Short. */
export type Palavra = { texto: string; de: number; ate: number };
export type Linha = { palavras: Palavra[]; de: number; ate: number };

const LINHA_S = 0.9;
/** silêncio que separa uma frase da outra */
const PAUSA_S = 0.35;
/** acima disto a palavra foi esticada: o whisper cola nela o silêncio de antes ou de depois */
const PALAVRA_MAX_S = 1.4;
/** quanto a palavra começa antes do instante em que o whisper a ouviu (`timestampMs`) */
const ANTES_DO_OUVIDO_S = 0.4;
/** tempo mínimo na tela, para a palavra que o whisper marcou com duração zero */
const LINHA_MIN_S = 0.2;

/** "[Música de fundo]" não é fala, e pode vir dividido em várias palavras. */
function semAnotacoes(falas: Caption[]): Caption[] {
  const tudo = falas.map((f) => f.text).join("");
  const trechos = [...tudo.matchAll(/\[[^[\]]{0,80}\]/g)].map((m) => ({ de: m.index, ate: m.index + m[0].length }));
  let posicao = 0;
  return falas.map((f) => {
    const inicio = posicao;
    posicao += f.text.length;
    const text = f.text.split("").filter((_, i) => !trechos.some((t) => inicio + i >= t.de && inicio + i < t.ate)).join("");
    return { ...f, text };
  });
}

/** Quando a palavra é dita, em segundos do arquivo, sem o silêncio que o whisper colou nela. */
function tempoDaFala({ startMs, endMs, timestampMs }: Caption): { de: number; ate: number } {
  const de = startMs / 1000;
  const ate = Math.max(de, endMs / 1000);
  if (ate - de <= PALAVRA_MAX_S) return { de, ate };
  const ouvida = timestampMs === null ? de : Math.min(ate, timestampMs / 1000);
  const comeco = Math.max(de, ouvida - ANTES_DO_OUVIDO_S);
  return { de: comeco, ate: Math.min(ate, comeco + PALAVRA_MAX_S) };
}

/** As palavras do trecho, com o tempo contado do começo dele. `fim` 0 vai até o fim do arquivo. */
export function palavrasDoTrecho(falas: Caption[], inicio: number, fim: number): Palavra[] {
  const limite = fim > 0 ? fim : Infinity;
  const palavras: Palavra[] = [];
  for (const fala of semAnotacoes(falas)) {
    const texto = fala.text.trim();
    if (!texto) continue;
    const { de, ate } = tempoDaFala(fala);
    // na borda do corte, fica a palavra que tem a maior parte dentro
    const meio = (de + ate) / 2;
    if (meio < inicio || meio >= limite) continue;
    palavras.push({ texto, de: Math.max(de, inicio) - inicio, ate: Math.min(ate, limite) - inicio });
  }
  return palavras;
}

function emFrases(palavras: Palavra[]): Palavra[][] {
  const frases: Palavra[][] = [];
  palavras.forEach((p, i) => {
    const antes = palavras[i - 1];
    if (!antes || p.de - antes.ate > PAUSA_S || /[.!?…]$/.test(antes.texto)) frases.push([]);
    frases[frases.length - 1].push(p);
  });
  return frases;
}

/**
 * Cada frase é repartida em fatias iguais de tempo, perto de 0,9 s, e a palavra vai para a fatia em que
 * o meio dela cai. Repartir a frase inteira evita a última palavra sozinha numa linha.
 */
export function emLinhas(palavras: Palavra[]): Linha[] {
  const grupos = emFrases(palavras).flatMap((frase) => {
    const comeco = frase[0].de;
    const duracao = frase[frase.length - 1].ate - comeco;
    const fatias = Math.max(1, Math.round(duracao / LINHA_S));
    const linhas: Palavra[][] = Array.from({ length: fatias }, () => []);
    for (const p of frase) {
      const fatia = duracao > 0 ? Math.floor((((p.de + p.ate) / 2 - comeco) / duracao) * fatias) : 0;
      linhas[Math.min(fatias - 1, Math.max(0, fatia))].push(p);
    }
    return linhas.filter((l) => l.length > 0);
  });

  return grupos.map((grupo, i) => {
    const de = grupo[0].de;
    const proxima = grupos[i + 1]?.[0].de ?? Infinity;
    const fala = Math.max(grupo[grupo.length - 1].ate, de + LINHA_MIN_S);
    // sem pausa até a próxima, a linha espera por ela: apagar por dois quadros pisca
    const ate = proxima - fala <= PAUSA_S ? proxima : fala;
    return { palavras: grupo, de, ate };
  });
}
