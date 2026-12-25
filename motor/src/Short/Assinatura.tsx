import { fitText } from "@remotion/layout-utils";
import React, { useState } from "react";
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { rgba } from "../cores";
import { FONTE } from "../fonte";
import { BRANCO, useMarca } from "../marca";
import { CURVA, mola } from "../motion/tokens";

export const ASSINATURA_S = 3;

const SOMBRA = "0 3px 18px rgba(0,0,0,.6)";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const caber = (text: string, fontWeight: number, largura: number, maximo: number) => Math.min(maximo, fitText({ fontFamily: FONTE, fontWeight, text, withinWidth: largura }).fontSize);

/** A marca pequena no canto. A notificação do motion começa em y 160: aqui nada passa de 140. */
export const MarcaNoCanto: React.FC = () => {
  const { logo, nome, arroba } = useMarca();
  const [semLogo, setSemLogo] = useState(false);
  const texto = arroba || nome;
  return (
    <AbsoluteFill style={{ padding: 54, alignItems: "flex-end" }}>
      {logo && !semLogo ? (
        <Img src={staticFile(logo)} onError={() => setSemLogo(true)} style={{ width: 220, height: 84, objectFit: "contain", objectPosition: "right top", opacity: 0.92, filter: "drop-shadow(0 2px 10px rgba(0,0,0,.35))" }} />
      ) : texto ? (
        <div style={{ fontFamily: FONTE, fontWeight: 700, fontSize: caber(texto, 700, 560, 34), lineHeight: "44px", color: BRANCO, opacity: 0.92, whiteSpace: "nowrap", textShadow: SOMBRA }}>{texto}</div>
      ) : null}
    </AbsoluteFill>
  );
};

/** Uma linha que sobe de trás de uma borda invisível. */
const Sobe: React.FC<{ t: number; children: React.ReactNode; style: React.CSSProperties }> = ({ t, children, style }) => (
  // a folga embaixo é para o corte não comer o "g" e o "ç"
  <div style={{ overflow: "hidden", padding: "0 24px .18em", marginBottom: "-.18em", whiteSpace: "nowrap", ...style }}>
    <div style={{ transform: `translateY(${(1 - t) * 115}%)` }}>{children}</div>
  </div>
);

/** A marca assina os últimos segundos, com o vídeo ainda andando por baixo. */
export const Assinatura: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { logo, nome, arroba, site, corClara } = useMarca();
  const [semLogo, setSemLogo] = useState(false);
  const comLogo = !!logo && !semLogo;
  const titulo = nome || arroba || site;
  const linha = [arroba, site].find((v) => v && v !== titulo) ?? "";
  if (!comLogo && !titulo) return null;
  // nome comprido quebra em duas linhas em vez de encolher até sumir
  const cheio = caber(titulo || " ", 800, 820, 128);
  const tamanho = Math.max(76, cheio);

  const total = Math.round(ASSINATURA_S * fps);
  const some = interpolate(frame, [total - 8, total - 1], [1, 0], clamp);
  const chega = spring({ frame: frame - 2, fps, config: mola(110) });
  const entra = (de: number, dura: number) => interpolate(frame, [de, de + dura], [0, 1], { ...clamp, easing: CURVA.entra });
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", opacity: some }}>
      {/* escurece só o meio, para a marca ser lida em cima de cena clara */}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse 72% 34% at 50% 50%, rgba(6,7,10,.62), rgba(6,7,10,.38) 48%, transparent)", opacity: entra(0, 14) }} />
      {comLogo ? (
        <div style={{ position: "relative", width: 560, height: 560, opacity: entra(0, 10), transform: `scale(${0.82 + 0.18 * chega})` }}>
          <Img src={staticFile(logo)} onError={() => setSemLogo(true)} style={{ width: "100%", height: "100%", objectFit: "contain", filter: "drop-shadow(0 10px 34px rgba(0,0,0,.45))" }} />
        </div>
      ) : (
        <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", fontFamily: FONTE, color: BRANCO, textShadow: SOMBRA }}>
          <Sobe t={entra(2, 20)} style={{ fontWeight: 800, fontSize: tamanho, lineHeight: 1.12, letterSpacing: "-.02em", ...(cheio < 76 ? { maxWidth: 900, whiteSpace: "normal", textAlign: "center", textWrap: "balance", overflowWrap: "anywhere" } : {}) }}>{titulo}</Sobe>
          <div style={{ width: 150 * entra(10, 18), height: 8, borderRadius: 4, margin: "26px 0 22px", background: corClara, boxShadow: `0 0 26px ${rgba(corClara, 0.55)}` }} />
          {linha ? <Sobe t={entra(14, 20)} style={{ fontWeight: 600, fontSize: caber(linha, 600, 820, 48), lineHeight: 1.2 }}>{linha}</Sobe> : null}
        </div>
      )}
    </AbsoluteFill>
  );
};
