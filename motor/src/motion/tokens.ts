import { Easing } from "remotion";

/** Assenta com um quique só, quase imperceptível. 1 não quica; abaixo de 0,7 fica solto demais. */
const AMORTECIMENTO = 0.78;

/**
 * A mola das peças. A rigidez diz a rapidez (120 calmo, 170 padrão, 260 seco); o amortecimento sai
 * da conta, para todas assentarem do mesmo jeito.
 */
export const mola = (rigidez = 170, amortecimento = AMORTECIMENTO) => {
  const mass = 0.8;
  return { stiffness: rigidez, mass, damping: 2 * amortecimento * Math.sqrt(rigidez * mass) };
};

export const CURVA = {
  entra: Easing.bezier(0.16, 1, 0.3, 1),
  sai: Easing.bezier(0.7, 0, 0.84, 0),
} as const;

/**
 * Onde cada som BATE, em segundos desde o começo do arquivo. Sem entrada, vale 0: o som bate no
 * primeiro instante. Um som que cresce antes de bater (um sopro, por exemplo) pode ter o tempo
 * dele aqui, como em `whoosh: 0.25`, para começar mais cedo e bater junto com a imagem.
 */
export const PICO_DO_SOM: Record<string, number> = {};

/** Quando o som começa para bater na `marca` (s): um quadro depois da imagem, nunca antes dela. */
export const comecoDoSom = (nome: string, marca: number, fps: number) => marca - (PICO_DO_SOM[nome] ?? 0) + 1 / fps;

/** Os segundos em que a mola anda mais rápido e em que ela chega (a menos de 2% do fim). */
export function momentosDaMola(c: ReturnType<typeof mola>, fps: number) {
  const passo = 1 / (fps * 20);
  let x = 0;
  let v = 0;
  let vmax = 0;
  let maisRapido = 0;
  let chega = 0;
  for (let t = passo; t < 4; t += passo) {
    v += ((c.stiffness * (1 - x) - c.damping * v) / c.mass) * passo;
    x += v * passo;
    if (Math.abs(v) > vmax) {
      vmax = Math.abs(v);
      maisRapido = t;
    }
    if (Math.abs(x - 1) > 0.02) chega = t;
  }
  const noQuadro = (t: number) => Math.round(t * fps) / fps;
  return { maisRapido: noQuadro(maisRapido), chega: noQuadro(chega) };
}
