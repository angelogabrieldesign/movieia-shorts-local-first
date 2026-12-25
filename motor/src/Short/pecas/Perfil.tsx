import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { misturar } from "../../cores";
import { FONTE } from "../../fonte";
import { useMarca } from "../../marca";
import { CURVA } from "../../motion/tokens";
import { chegar, clamp, type DaPeca, Halo, IconeElo, IconePessoa, IconeVisto, noQuadro, type Ponto, rastro, RIGIDEZ } from "./comum";

const L = 620;
const PAPEL = "#14161c";
const FUNDO_BOTAO = "#2c2f38";
const UMA_LINHA = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;
const BOTAO: React.CSSProperties = { flex: 1, height: 58, borderRadius: 14, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontWeight: 700, fontSize: 24 };

/** O lugar de um texto que a pessoa não preencheu. */
const Barra: React.FC<{ largura: number; altura: number }> = ({ largura, altura }) => <div style={{ width: largura, height: altura * 0.55, margin: `${altura * 0.225}px 0`, borderRadius: 99, background: "rgba(255,255,255,.13)" }} />;

/**
 * Um cartão de perfil sai da `origem`, num arco, flutua no lugar dele e volta no fim. Em `seguir`, o
 * botão é apertado e o anel da foto acende na cor da marca.
 */
export const Perfil: React.FC<DaPeca<Ponto & { origem: Ponto; seguir?: number }>> = ({ x, y, origem, seguir, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { nome, arroba, site, cor, corClara, sobreCor } = useMarca();
  const de = noQuadro(origem);
  const para = noQuadro({ x, y });
  const lugarNo = (f: number) => {
    const volta = interpolate(f, [total - 14, total], [0, 1], { ...clamp, easing: (u) => u * u });
    const t = chegar(f, fps, 0, RIGIDEZ.perfil) * (1 - volta);
    return { t, x: de.x + (para.x - de.x) * t, y: de.y + (para.y - de.y) * t - Math.sin(t * Math.PI) * 120 };
  };
  const { t, ...c } = lugarNo(frame);
  const antes = lugarNo(frame - 1);
  const borrar = rastro(c.x - antes.x, c.y - antes.y);
  const flutua = Math.sin(frame / 9) * 6;
  const escala = 0.12 + 0.88 * t;

  const noToque = seguir === undefined ? Infinity : Math.round(seguir * fps);
  const tocou = frame >= noToque;
  const seguiu = frame >= noToque + 4;
  const aperto = tocou ? Math.sin(Math.min(1, chegar(frame, fps, noToque, 260)) * Math.PI) : 0;
  const onda = tocou ? interpolate(frame - noToque, [0, 12], [0, 1], clamp) : 0;
  const acende = seguiu ? interpolate(frame - noToque - 4, [0, 14], [0, 1], { ...clamp, easing: CURVA.entra }) : 0;

  const titulo = nome || arroba.slice(1);
  const inicial = [...titulo][0]?.toLocaleUpperCase("pt-BR");
  return (
    <AbsoluteFill>
      <Halo x={c.x} y={c.y + flutua} tam={1100 * escala} forca={0.5 * t} />
      <div
        style={{
          position: "absolute",
          left: c.x - L / 2,
          top: c.y - 300 + flutua,
          width: L,
          height: 592,
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          padding: "28px 26px 0",
          borderRadius: 40,
          overflow: "hidden",
          background: PAPEL,
          boxShadow: "0 30px 80px rgba(0,0,0,.5), inset 0 0 0 1.5px rgba(255,255,255,.1)",
          fontFamily: FONTE,
          color: "#fff",
          transform: `scale(${escala}) rotate(${(1 - t) * -14}deg)`,
          opacity: Math.max(0, Math.min(1, t * 3)),
          filter: borrar > 0.5 ? `blur(${borrar}px)` : undefined,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <div style={{ position: "relative", width: 124, height: 124, flex: "none" }}>
            <svg width={124} height={124} style={{ position: "absolute", transform: "rotate(-90deg)" }}>
              <circle cx={62} cy={62} r={59} fill="none" stroke="#3a3e49" strokeWidth={5} />
              <circle cx={62} cy={62} r={59} fill="none" stroke={corClara} strokeWidth={5} strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - acende} opacity={acende > 0 ? 1 : 0} />
            </svg>
            <div style={{ position: "absolute", inset: 11, borderRadius: "50%", display: "grid", placeItems: "center", background: `linear-gradient(150deg, ${misturar(cor, "#ffffff", 0.2)}, ${misturar(cor, "#000000", 0.16)})`, color: sobreCor, fontWeight: 800, fontSize: 54, lineHeight: 1 }}>
              {inicial ?? <IconePessoa tam={58} cor={sobreCor} />}
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {titulo ? <div style={{ ...UMA_LINHA, fontWeight: 700, fontSize: 36, lineHeight: "46px" }}>{titulo}</div> : <Barra largura={300} altura={46} />}
            {arroba && nome ? <div style={{ ...UMA_LINHA, fontWeight: 500, fontSize: 27, lineHeight: "38px", opacity: 0.68 }}>{arroba}</div> : <Barra largura={190} altura={38} />}
          </div>
        </div>
        <div style={{ height: 52, flex: "none", marginTop: 12, display: "flex", alignItems: "center", gap: 10, color: corClara, fontWeight: 600, fontSize: 25 }}>
          {site ? (
            <>
              <IconeElo tam={26} cor={corClara} />
              <span style={UMA_LINHA}>{site}</span>
            </>
          ) : (
            <Barra largura={360} altura={34} />
          )}
        </div>
        <div style={{ position: "relative", flex: "none", display: "flex", gap: 10, marginTop: 12 }}>
          <div style={{ ...BOTAO, background: seguiu ? FUNDO_BOTAO : cor, color: seguiu ? "#fff" : sobreCor, transform: `scale(${1 - aperto * 0.06})` }}>
            {seguiu ? <IconeVisto tam={26} traco={3} t={acende} /> : null}
            {seguiu ? "Seguindo" : "Seguir"}
          </div>
          <div style={{ ...BOTAO, background: FUNDO_BOTAO }}>Mensagem</div>
          {onda > 0 && onda < 1 ? <div style={{ position: "absolute", left: "25%", top: "50%", width: 200 * onda, height: 200 * onda, transform: "translate(-50%, -50%)", borderRadius: "50%", background: "rgba(255,255,255,.35)", opacity: 1 - onda }} /> : null}
        </div>
        <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4, margin: "22px -26px 0" }}>
          {[0.2, 0.34, 0.12].map((tinta, i) => (
            <div key={i} style={{ background: `linear-gradient(165deg, ${misturar("#343844", cor, tinta)}, ${misturar("#22252e", cor, tinta * 0.5)})`, opacity: interpolate(frame, [10 + i * 2, 18 + i * 2], [0, 1], clamp) }} />
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
