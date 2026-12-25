import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { rgba } from "../../cores";
import { useMarca } from "../../marca";
import { chegar, clamp, type DaPeca, H, Halo, noQuadro, type Ponto, sair, SEPARACAO, W } from "./comum";

const ONDAS = 3;

/** O ponto de contato acende e as ondas saem dele. No toque, a primeira abre em duas cores. */
export const Nfc: React.FC<DaPeca<Ponto>> = ({ x, y, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { corClara } = useMarca();
  const p = noQuadro({ x, y });
  const ciclo = Math.round(0.9 * fps);
  const acende = chegar(frame, fps, 0, 200);
  const separa = interpolate(frame, [0, 10], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ opacity: sair(frame, total) }}>
      <Halo {...p} tam={760} forca={0.9 * acende * (0.8 + 0.2 * Math.sin(frame / 4))} />
      <svg width={W} height={H} style={{ position: "absolute", overflow: "visible" }}>
        {separa > 0 ? (
          <g fill="none" strokeWidth={6} opacity={separa} style={{ mixBlendMode: "screen" }}>
            <circle cx={p.x - 14 * separa} cy={p.y} r={170 - 60 * separa} stroke={SEPARACAO.quente} />
            <circle cx={p.x + 14 * separa} cy={p.y} r={170 - 60 * separa} stroke={SEPARACAO.fria} />
          </g>
        ) : null}
        <g style={{ filter: `drop-shadow(0 0 12px ${rgba(corClara, 0.9)}) drop-shadow(0 2px 6px rgba(0,0,0,.35))` }}>
          {Array.from({ length: ONDAS }, (_, k) => {
            const t = ((frame + (k * ciclo) / ONDAS) % ciclo) / ciclo;
            return <circle key={k} cx={p.x} cy={p.y} r={80 + 360 * (1 - (1 - t) ** 2)} fill="none" stroke={k === 0 ? "#fff" : corClara} strokeWidth={6 - t * 4} opacity={interpolate(t, [0, 0.12, 1], [0, 0.95, 0]) * Math.min(1, acende)} />;
          })}
          <circle cx={p.x} cy={p.y} r={Math.max(0, 16 * acende)} fill="#fff" />
        </g>
      </svg>
    </AbsoluteFill>
  );
};
