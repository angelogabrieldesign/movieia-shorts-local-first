import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { misturar, rgba } from "../../cores";
import { FONTE } from "../../fonte";
import { useMarca } from "../../marca";
import { CURVA } from "../../motion/tokens";
import { chegar, clamp, type DaPeca, IconeElo, IconeOndas, IconeVisto, RIGIDEZ } from "./comum";

const UMA_LINHA = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

/** Uma notificação desce do topo. Em `confirma`, o ícone da esquerda vira um visto. */
export const Link: React.FC<DaPeca<{ titulo: string; endereco: string; confirma?: number }>> = ({ titulo, endereco, confirma, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { cor, corClara, sobreCor } = useMarca();
  const sobe = interpolate(frame, [total - 10, total], [0, 1], { ...clamp, easing: CURVA.sai });
  const v = chegar(frame, fps, 0, RIGIDEZ.link) - sobe;
  const noVisto = confirma === undefined ? Infinity : Math.round(confirma * fps);
  const ok = frame >= noVisto ? chegar(frame, fps, noVisto, 240) : 0;
  const visto = interpolate(frame, [noVisto === Infinity ? total + 1 : noVisto + 2, noVisto === Infinity ? total + 2 : noVisto + 10], [0, 1], clamp);
  return (
    <AbsoluteFill>
      <div
        style={{
          position: "absolute",
          left: 36,
          right: 36,
          // abaixo da marca do canto, que acaba em y 140
          top: -240 + 400 * v,
          transform: `scale(${0.92 + 0.08 * Math.min(1, v)})`,
          opacity: Math.max(0, Math.min(1, v * 1.6)),
          display: "flex",
          alignItems: "center",
          gap: 24,
          padding: "26px 30px",
          borderRadius: 54,
          background: "rgba(30,31,38,.92)",
          backdropFilter: "blur(24px)",
          boxShadow: "0 24px 60px rgba(0,0,0,.45), inset 0 0 0 1.5px rgba(255,255,255,.09)",
          fontFamily: FONTE,
          color: "#fff",
        }}
      >
        <div style={{ width: 96, height: 96, borderRadius: "50%", display: "grid", placeItems: "center", flex: "none", background: ok > 0 ? cor : "#42434e", transform: `scale(${1 + 0.1 * Math.sin(Math.min(1, ok) * Math.PI)})`, boxShadow: ok > 0 ? `0 0 ${30 * ok}px ${rgba(corClara, 0.7)}` : undefined }}>
          {ok > 0 ? <IconeVisto tam={52} traco={3} cor={sobreCor} t={visto} /> : <IconeOndas tam={50} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ ...UMA_LINHA, fontWeight: 700, fontSize: 38, lineHeight: 1.25 }}>{titulo}</div>
          <div style={{ ...UMA_LINHA, fontWeight: 600, fontSize: 32, lineHeight: 1.25, opacity: 0.68 }}>{endereco}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8, flex: "none" }}>
          <span style={{ fontSize: 26, fontWeight: 600, opacity: 0.62 }}>agora</span>
          <div style={{ width: 72, height: 72, borderRadius: 18, display: "grid", placeItems: "center", background: `linear-gradient(150deg, ${misturar(cor, "#ffffff", 0.18)}, ${misturar(cor, "#000000", 0.18)})` }}>
            <IconeElo tam={42} traco={2.4} cor={sobreCor} />
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
