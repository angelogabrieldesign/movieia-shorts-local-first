import React from "react";
import { AbsoluteFill, interpolate, random, useCurrentFrame, useVideoConfig } from "remotion";
import { luminancia, misturar, rgba } from "../../cores";
import { useMarca } from "../../marca";
import { mola, momentosDaMola } from "../../motion/tokens";
import { chegar, clamp, type DaPeca, H, Halo, noQuadro, type Ponto, rastro, RIGIDEZ, sair, W } from "./comum";

type P = readonly [number, number];
const pts = (...l: P[]) => l.map((p) => p.join(",")).join(" ");
const entre = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const desce = ([x, y]: P, d: number): P => [x, y + d];

/** O losango de cima de uma caixa vista em três quartos: esquerda, frente, direita e fundo. */
const losango = (meia: number, y: number) => {
  const d = meia * 0.4;
  return { e: [-meia, y] as P, f: [0, y + d] as P, d: [meia, y] as P, t: [0, y - d] as P };
};
const CORPO = losango(150, -6);
const TAMPA = losango(166, -34);
const ALTO = 172;
const ABA = 46;
const FITA = [0.39, 0.61] as const;

/** A faixa da fita numa face que desce da aresta a–b. */
const faixa = (a: P, b: P, alto: number) => pts(entre(a, b, FITA[0]), entre(a, b, FITA[1]), desce(entre(a, b, FITA[1]), alto), desce(entre(a, b, FITA[0]), alto));

const CONFETES = Array.from({ length: 14 }, (_, i) => {
  const r = (k: string) => random(`confete-${i}-${k}`);
  return { vx: (r("x") - 0.5) * 560, vy: -470 - r("y") * 260, atraso: r("a") * 0.12, tam: 9 + r("t") * 9, giro: (r("g") - 0.5) * 900, cor: i % 3 };
});
const FAISCAS: [number, number, number][] = [[-205, -150, 1], [212, -118, 0.8], [-186, 96, 0.7], [196, 128, 0.9], [96, -262, 0.7]];

/** Uma caixa de presente chega, assenta com peso e a tampa abre: sai luz, confete e faísca. */
export const Presente: React.FC<DaPeca<Ponto>> = ({ x, y, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { cor, corClara } = useMarca();
  const p = noQuadro({ x, y });
  const s = frame / fps;
  const abreEm = momentosDaMola(mola(RIGIDEZ.presente), fps).chega;

  const alturaNo = (f: number) => (1 - chegar(f, fps, 0, RIGIDEZ.presente)) * 230;
  const chega = chegar(frame, fps, 0, RIGIDEZ.presente);
  const borrar = frame > 0 ? rastro(0, alturaNo(frame) - alturaNo(frame - 1)) : 0;
  // abaixa antes de abrir e estica quando a tampa salta; o que perde em altura ganha em largura
  const amassa = interpolate(s, [abreEm - 0.16, abreEm - 0.03, abreEm + 0.1, abreEm + 0.3], [0, 0.075, -0.04, 0], clamp);
  const abre = chegar(frame, fps, Math.round(abreEm * fps), 150);
  const luz = Math.min(1, abre) * (0.88 + 0.12 * Math.sin(s * 3.1));
  const some = sair(frame, total);
  const sobeTampa = -74 * abre + 5 * abre * Math.sin(s * 2.3);

  const clara = luminancia(cor) > 0.55;
  const tom = { esquerda: misturar(cor, "#000000", 0.06), direita: misturar(cor, "#0b0b18", 0.3), cima: misturar(cor, "#ffffff", clara ? 0.5 : 0.2) };
  const base = clara ? "#2a2d36" : "#ffffff";
  const fita = { esquerda: base, direita: misturar(base, clara ? "#000000" : "#5a607a", 0.24), cima: misturar(base, "#ffffff", 0.12), dobra: misturar(base, clara ? "#000000" : "#5a607a", 0.42) };
  const miolo = misturar(corClara, "#ffffff", 0.72);
  const { e, f, d, t } = CORPO;
  const c = TAMPA;
  return (
    <AbsoluteFill style={{ opacity: some }}>
      <Halo {...p} tam={820} forca={0.35 * chega + 0.55 * luz} />
      <svg width={W} height={H} style={{ position: "absolute", overflow: "visible", filter: borrar > 0.5 ? `blur(${borrar}px)` : undefined }}>
        <defs>
          <linearGradient id="pr-esq" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={misturar(tom.esquerda, "#ffffff", 0.12)} /><stop offset="1" stopColor={misturar(tom.esquerda, "#000000", 0.14)} /></linearGradient>
          <linearGradient id="pr-dir" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={tom.direita} /><stop offset="1" stopColor={misturar(tom.direita, "#000000", 0.22)} /></linearGradient>
          <linearGradient id="pr-cima" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={misturar(tom.cima, "#ffffff", 0.22)} /><stop offset="1" stopColor={tom.cima} /></linearGradient>
          <linearGradient id="pr-luz" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor={miolo} stopOpacity="0.85" /><stop offset="1" stopColor={miolo} stopOpacity="0" /></linearGradient>
          <radialGradient id="pr-chao"><stop offset="0" stopColor="#000" stopOpacity="0.5" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
          <filter id="pr-suave" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="16" /></filter>
        </defs>
        <g transform={`translate(${p.x} ${p.y + 26})`}>
          <ellipse cx={0} cy={216} rx={196 * (0.6 + 0.4 * chega)} ry={34} fill="url(#pr-chao)" opacity={Math.min(1, chega)} />
          <g transform={`translate(0 ${alturaNo(frame) + 200}) rotate(${(1 - chega) * -16}) scale(${(0.35 + 0.65 * chega) * (1 + amassa * 0.8)} ${(0.35 + 0.65 * chega) * (1 - amassa)}) translate(0 -200)`} opacity={Math.max(0, Math.min(1, chega * 3))}>
            {/* o lado de dentro, que só se vê com a tampa no ar */}
            <polygon points={pts(e, f, d, t)} fill={misturar(cor, "#000000", 0.62)} />
            <polygon points={pts(e, f, d, t)} fill={miolo} opacity={luz * 0.92} />
            <polygon points={pts(e, f, desce(f, ALTO), desce(e, ALTO))} fill="url(#pr-esq)" />
            <polygon points={pts(f, d, desce(d, ALTO), desce(f, ALTO))} fill="url(#pr-dir)" />
            <polygon points={faixa(e, f, ALTO)} fill={fita.esquerda} />
            <polygon points={faixa(f, d, ALTO)} fill={fita.direita} />
            {/* a sombra que a aba faz no corpo, enquanto a tampa está perto */}
            <polygon points={pts(e, f, desce(f, 34), desce(e, 34))} fill="#000" opacity={0.2 * (1 - Math.min(1, abre))} />
            <polygon points={pts(f, d, desce(d, 34), desce(f, 34))} fill="#000" opacity={0.2 * (1 - Math.min(1, abre))} />

            <polygon points={pts(e, f, d, [215, -270], [-215, -270])} fill="url(#pr-luz)" opacity={luz * 0.8} filter="url(#pr-suave)" style={{ mixBlendMode: "screen" }} />
            {CONFETES.map((k, i) => {
              const v = s - abreEm - k.atraso;
              if (v <= 0 || v > 1.15) return null;
              return <rect key={i} x={-k.tam / 2} y={-k.tam / 3} width={k.tam} height={k.tam * 0.62} rx={2} fill={[corClara, "#ffffff", misturar(cor, "#ffffff", 0.5)][k.cor]} opacity={interpolate(v, [0, 0.08, 0.75, 1.15], [0, 1, 1, 0])} transform={`translate(${k.vx * v * 0.62} ${-20 + k.vy * v * 0.9 + 430 * v * v}) rotate(${k.giro * v})`} />;
            })}

            <g transform={`translate(${16 * abre} ${sobeTampa}) rotate(${9 * abre})`}>
              <polygon points={pts(c.e, c.f, desce(c.f, ABA), desce(c.e, ABA))} fill="url(#pr-esq)" />
              <polygon points={pts(c.f, c.d, desce(c.d, ABA), desce(c.f, ABA))} fill="url(#pr-dir)" />
              <polygon points={pts(c.e, c.f, c.d, c.t)} fill="url(#pr-cima)" />
              <polygon points={faixa(c.e, c.f, ABA)} fill={fita.esquerda} />
              <polygon points={faixa(c.f, c.d, ABA)} fill={fita.direita} />
              <polygon points={pts(entre(c.e, c.f, FITA[0]), entre(c.e, c.f, FITA[1]), entre(c.t, c.d, FITA[1]), entre(c.t, c.d, FITA[0]))} fill={fita.cima} />
              <polygon points={pts(entre(c.f, c.d, FITA[0]), entre(c.f, c.d, FITA[1]), entre(c.e, c.t, FITA[1]), entre(c.e, c.t, FITA[0]))} fill={fita.cima} />
              <polyline points={pts(c.e, c.f, c.d)} fill="none" stroke="#fff" strokeOpacity={0.28} strokeWidth={2} />
              {/* o laço balança um pouco depois da tampa */}
              <g transform={`translate(0 ${c.e[1]}) rotate(${-5 * abre + 3 * abre * Math.sin(s * 2.3 - 0.7)})`} strokeLinejoin="round">
                <path d="M -6 -8 C -34 6 -58 20 -70 44 L -48 40 L -40 58 C -30 34 -14 14 4 2 Z" fill={fita.direita} />
                <path d="M 6 -8 C 34 6 58 20 70 44 L 48 40 L 40 58 C 30 34 14 14 -4 2 Z" fill={fita.dobra} />
                <path d="M 0 -10 C -26 -66 -92 -84 -98 -46 C -102 -14 -40 -2 0 -8 Z" fill={fita.esquerda} />
                <path d="M 0 -10 C 26 -66 92 -84 98 -46 C 102 -14 40 -2 0 -8 Z" fill={fita.direita} />
                <path d="M -8 -13 C -30 -44 -70 -58 -76 -42 C -78 -26 -40 -14 -8 -13 Z" fill={fita.dobra} />
                <path d="M 8 -13 C 30 -44 70 -58 76 -42 C 78 -26 40 -14 8 -13 Z" fill={misturar(fita.dobra, "#000000", 0.16)} />
                <rect x={-17} y={-28} width={34} height={32} rx={11} fill={fita.cima} stroke={fita.dobra} strokeOpacity={0.5} strokeWidth={1.5} />
              </g>
            </g>
          </g>
          <g fill="#fff" style={{ filter: `drop-shadow(0 0 8px ${rgba(corClara, 0.9)})` }}>
            {FAISCAS.map(([dx, dy, k], i) => {
              const v = s - abreEm - i * 0.07;
              const a = v < 0 ? 0 : v < 0.25 ? v / 0.25 : 0.35 + 0.35 * (1 + Math.cos((v - 0.25) * 4.2)) * 0.93;
              const r = 28 * k * a;
              return a > 0 ? <path key={i} d={`M ${dx} ${dy - r} Q ${dx} ${dy} ${dx + r} ${dy} Q ${dx} ${dy} ${dx} ${dy + r} Q ${dx} ${dy} ${dx - r} ${dy} Q ${dx} ${dy} ${dx} ${dy - r} Z`} opacity={Math.min(1, a)} /> : null;
            })}
          </g>
        </g>
      </svg>
    </AbsoluteFill>
  );
};
