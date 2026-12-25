import React from "react";
import { interpolate, spring } from "remotion";
import { misturar, rgba } from "../../cores";
import { useMarca } from "../../marca";
import { mola } from "../../motion/tokens";

export const W = 1080;
export const H = 1920;

/** O que toda peça recebe além dos campos dela: quantos quadros dura. */
export type DaPeca<T> = T & { total: number };
export type Ponto = { x: number; y: number };

export const RIGIDEZ = { apontar: 170, numero: 170, link: 140, perfil: 120, presente: 90 } as const;

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
export const noQuadro = (p: Ponto): Ponto => ({ x: (p.x / 100) * W, y: (p.y / 100) * H });
export const chegar = (frame: number, fps: number, atraso = 0, rigidez = 170) => spring({ frame: frame - atraso, fps, config: mola(rigidez) });
/** A peça some nos últimos 9 quadros dela. */
export const sair = (frame: number, total: number) => interpolate(frame, [total - 9, total], [1, 0], clamp);
/** O desfoque de movimento, pelo quanto a peça andou desde o quadro anterior. */
export const rastro = (dx: number, dy: number) => Math.min(16, Math.hypot(dx, dy) * 0.14);

/** O vermelho e o ciano que se separam por um instante, no impacto. */
export const SEPARACAO = { quente: "#ff2b4f", fria: "#22d3ee" } as const;

/** Um clarão largo e fraco na cor da marca, sem borda visível. */
export const Halo: React.FC<Ponto & { tam: number; forca: number }> = ({ x, y, tam, forca }) => {
  const { cor, corClara } = useMarca();
  if (forca <= 0) return null;
  const miolo = misturar(corClara, "#ffffff", 0.45);
  const paradas = [
    [miolo, 0.42, 0],
    [corClara, 0.33, 14],
    [corClara, 0.23, 28],
    [cor, 0.14, 44],
    [cor, 0.07, 60],
    [cor, 0.025, 78],
  ] as const;
  return (
    <div
      style={{
        position: "absolute",
        left: x - tam / 2,
        top: y - tam / 2,
        width: tam,
        height: tam,
        background: `radial-gradient(circle closest-side, ${paradas.map(([c, a, p]) => `${rgba(c, a)} ${p}%`).join(", ")}, transparent 100%)`,
        opacity: Math.min(1, forca),
        filter: "blur(40px)",
        mixBlendMode: "screen",
      }}
    />
  );
};

type DoIcone = { tam: number; cor?: string; traco?: number };
const Traco: React.FC<DoIcone & { children: React.ReactNode }> = ({ tam, cor = "#fff", traco = 2.2, children }) => (
  <svg width={tam} height={tam} viewBox="0 0 24 24" fill="none" stroke={cor} strokeWidth={traco} strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", flex: "none" }}>
    {children}
  </svg>
);

export const IconePessoa: React.FC<DoIcone> = (p) => (
  <Traco {...p}>
    <circle cx="12" cy="8.2" r="3.9" />
    <path d="M4.6 20.2c.7-4 3.6-6.1 7.4-6.1s6.7 2.1 7.4 6.1" />
  </Traco>
);
export const IconeElo: React.FC<DoIcone> = (p) => (
  <Traco {...p}>
    <path d="M10.2 13.8a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 0 0-6-6l-1.1 1.1" />
    <path d="M13.8 10.2a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 0 0 6 6l1.1-1.1" />
  </Traco>
);
export const IconeVisto: React.FC<DoIcone & { t?: number }> = ({ t = 1, ...p }) => (
  <Traco {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - t} opacity={t > 0 ? 1 : 0} />
  </Traco>
);
export const IconeOndas: React.FC<DoIcone> = (p) => (
  <Traco {...p}>
    <path d="M7.2 9.2a5.4 5.4 0 0 1 0 5.6M11.2 6.6a10 10 0 0 1 0 10.8M15.2 4a14.6 14.6 0 0 1 0 16" />
  </Traco>
);
