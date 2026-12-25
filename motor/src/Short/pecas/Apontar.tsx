import { measureText } from "@remotion/layout-utils";
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { FONTE } from "../../fonte";
import { useMarca } from "../../marca";
import { CURVA } from "../../motion/tokens";
import { chegar, clamp, type DaPeca, H, Halo, noQuadro, type Ponto, RIGIDEZ, sair, W } from "./comum";

const RAIO = 70;
const LETRA = { fontFamily: FONTE, fontWeight: 700, fontSize: 50 } as const;
const MARGEM = 60;

/** Um anel no objeto, uma linha que sobe dele e o nome na ponta. */
export const Apontar: React.FC<DaPeca<Ponto & { rotulo: string; lado?: "esquerda" | "direita" }>> = ({ x, y, rotulo, lado, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { corClara } = useMarca();
  const p = noQuadro({ x, y });
  const ponta = { x: p.x + (lado === "direita" ? 50 : -50), y: p.y - 330 };
  const anel = chegar(frame, fps, 0, RIGIDEZ.apontar);
  const traco = interpolate(frame, [3, 13], [0, 1], { ...clamp, easing: CURVA.entra });
  const nome = chegar(frame, fps, 9, 220);
  // centrado na ponta da linha, sem sair do quadro
  const largura = measureText({ ...LETRA, text: rotulo }).width + 58;
  const esquerda = Math.min(W - MARGEM - largura, Math.max(MARGEM, ponta.x - largura / 2));
  return (
    <AbsoluteFill style={{ opacity: sair(frame, total) }}>
      <Halo {...p} tam={420} forca={0.55 * anel} />
      <svg width={W} height={H} style={{ position: "absolute", filter: "drop-shadow(0 2px 8px rgba(0,0,0,.45))" }}>
        <defs>
          <linearGradient id="apontar-linha" gradientUnits="userSpaceOnUse" x1={p.x} y1={p.y} x2={ponta.x} y2={ponta.y}>
            <stop offset="0" stopColor={corClara} />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
        </defs>
        <circle cx={p.x} cy={p.y} r={RAIO * anel * (1 + Math.sin(frame / 5) * 0.04)} fill="none" stroke="#fff" strokeWidth={4.5} />
        <circle cx={p.x} cy={p.y} r={RAIO * anel + 26 * traco} fill="none" stroke={corClara} strokeWidth={2.5} opacity={1 - traco * 0.7} />
        <path d={`M ${p.x} ${p.y - RAIO - 4} L ${ponta.x} ${ponta.y}`} fill="none" stroke="url(#apontar-linha)" strokeWidth={4.5} strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - traco} opacity={traco > 0 ? 1 : 0} />
        <circle cx={ponta.x} cy={ponta.y} r={Math.max(0, 9 * nome)} fill="#fff" />
      </svg>
      <div style={{ position: "absolute", left: esquerda, top: ponta.y - 104, width: largura, display: "flex", justifyContent: "center", opacity: Math.min(1, nome), transform: `translateY(${(1 - nome) * 30}px) scale(${0.9 + nome * 0.1})` }}>
        <div style={{ ...LETRA, padding: "10px 26px 12px", borderRadius: 999, background: "rgba(8,10,14,.62)", backdropFilter: "blur(14px)", border: "1.5px solid rgba(255,255,255,.16)", color: "#fff", whiteSpace: "nowrap" }}>{rotulo}</div>
      </div>
    </AbsoluteFill>
  );
};
