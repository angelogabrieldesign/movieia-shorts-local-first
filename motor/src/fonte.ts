import { continueRender, delayRender, staticFile } from "remotion";

export const FONTE = "Montserrat";

const PESOS = ["600", "700", "800", "900"];
let carga: Promise<void> | null = null;

/** Carrega a fonte uma vez só; quem chama de novo espera a mesma carga. */
export function carregarFonte(): Promise<void> {
  carga ??= (async () => {
    const espera = delayRender("carregando a fonte");
    await Promise.all(
      PESOS.map(async (weight) => {
        const f = new FontFace(FONTE, `url('${staticFile(`fontes/${FONTE}-${weight}.ttf`)}') format('truetype')`, { weight });
        document.fonts.add(await f.load());
      }),
    );
    continueRender(espera);
  })();
  return carga;
}
