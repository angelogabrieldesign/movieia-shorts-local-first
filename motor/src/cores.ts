type Rgb = [number, number, number];

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const ehHex = (v: unknown): v is string => typeof v === "string" && HEX.test(v.trim());

const paraRgb = (hex: string): Rgb => {
  const h = hex.trim().slice(1);
  const s = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as Rgb;
};
const paraHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

export const rgba = (hex: string, alfa: number) => `rgba(${paraRgb(hex).join(",")},${alfa})`;

/** Mistura duas cores: `quanto` 0 é toda `a`, 1 é toda `b`. */
export const misturar = (a: string, b: string, quanto: number) => {
  const [x, y] = [paraRgb(a), paraRgb(b)];
  return paraHex(x.map((v, i) => v + (y[i] - v) * quanto) as Rgb);
};

/** A luminância relativa da WCAG, de 0 a 1. */
export const luminancia = (hex: string) => {
  const [r, g, b] = paraRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Clareia a cor até ela aparecer em cima de vídeo escuro. */
export const clarear = (hex: string, minimo = 0.32) => {
  let cor = hex;
  for (let k = 0; k < 1 && luminancia(cor) < minimo; k += 0.05) cor = misturar(hex, "#ffffff", k + 0.05);
  return cor;
};

/** Preto ou branco: o que se lê melhor em cima da cor. */
export const textoSobre = (hex: string) => (luminancia(hex) > 0.36 ? "#14161b" : "#ffffff");
