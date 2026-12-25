import { measureText } from "@remotion/layout-utils";
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { FONTE } from "../../fonte";
import { useMarca } from "../../marca";
import { CURVA } from "../../motion/tokens";
import { chegar, clamp, type DaPeca, Halo, noQuadro, type Ponto, RIGIDEZ, sair, SEPARACAO } from "./comum";

// em quadros: quando a primeira casa parte, a espera entre uma casa e a outra e quanto cada uma gira
const PARTE = 6;
const ESPERA = 4;
const GIRA = 22;
const TAM = 150;
const LINHA = 168;
const LARGURA_MAX = 960;
// o algarismo some aos poucos em cima e embaixo, em vez de ser cortado
const BORDAS = "linear-gradient(transparent, #000 17%, #000 83%, transparent)";

const ehDigito = (c: string) => c >= "0" && c <= "9";

/** O quadro (dentro da peça) em que a última casa para. */
export const paraEm = (valor: string) => {
  const casas = [...valor].filter(ehDigito).length;
  return PARTE + GIRA + ESPERA * Math.max(0, casas - 1);
};

/**
 * Uma casa do contador. O giro é um número contínuo: a parte inteira diz os dois algarismos que
 * aparecem, a fração diz quanto o de cima já saiu.
 */
const Casa: React.FC<{ alvo: number; ordem: number }> = ({ alvo, ordem }) => {
  const frame = useCurrentFrame();
  const inicio = PARTE + ordem * ESPERA;
  const giro = interpolate(frame, [inicio, inicio + GIRA], [0, 10 + alvo], { ...clamp, easing: CURVA.entra });
  const inteiro = Math.floor(giro);
  const fracao = giro - inteiro;
  return (
    <span style={{ position: "relative", display: "inline-block", height: LINHA }}>
      {/* segura a largura da casa; quem se vê são os dois de cima */}
      <span style={{ visibility: "hidden" }}>0</span>
      {[0, 1].map((k) => (
        <span key={k} style={{ position: "absolute", left: 0, right: 0, top: (k - fracao) * LINHA, textAlign: "center" }}>
          {(inteiro + k) % 10}
        </span>
      ))}
    </span>
  );
};

/** O número que importa, numa placa: as casas giram e param uma depois da outra. */
export const Numero: React.FC<DaPeca<Ponto & { valor: string; rotulo?: string }>> = ({ x, y, valor, rotulo, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { corClara } = useMarca();
  const p = noQuadro({ x, y });
  const entra = chegar(frame, fps, 0, RIGIDEZ.numero);
  const some = sair(frame, total);
  const depois = frame - paraEm(valor);
  const golpe = interpolate(depois, [0, 3, 6], [0, 1, 0], clamp);
  const separa = depois < 0 ? 0 : interpolate(depois, [0, 6], [10, 0], clamp);
  const largura = measureText({ fontFamily: FONTE, fontWeight: 800, fontSize: TAM, text: valor, additionalStyles: { fontVariantNumeric: "tabular-nums" } }).width + 108;
  const cabe = Math.min(1, LARGURA_MAX / largura);
  let ordem = 0;
  return (
    <AbsoluteFill>
      <Halo {...p} tam={900} forca={0.35 * Math.min(1, entra) * some} />
      <div
        style={{
          position: "absolute",
          left: p.x,
          top: p.y,
          transform: `translate(-50%, -50%) scale(${cabe * (0.9 + 0.1 * entra) * (1 + 0.08 * golpe)})`,
          opacity: Math.min(1, Math.max(0, entra) * 1.6) * some,
          padding: "26px 54px 30px 54px",
          borderRadius: 44,
          background: "rgba(16,18,24,.9)",
          backdropFilter: "blur(24px)",
          boxShadow: `${-separa}px 0 0 ${SEPARACAO.quente}, ${separa}px 0 0 ${SEPARACAO.fria}, 0 24px 60px rgba(0,0,0,.45), inset 0 0 0 1.5px rgba(255,255,255,.1)`,
          fontFamily: FONTE,
          color: "#fff",
          textAlign: "center",
          whiteSpace: "nowrap",
        }}
      >
        <div style={{ display: "inline-flex", height: LINHA, overflow: "hidden", maskImage: BORDAS, WebkitMaskImage: BORDAS, fontWeight: 800, fontSize: TAM, lineHeight: `${LINHA}px`, fontVariantNumeric: "tabular-nums" }}>
          {[...valor].map((c, i) =>
            ehDigito(c) ? (
              <Casa key={i} alvo={Number(c)} ordem={ordem++} />
            ) : (
              <span key={i} style={{ whiteSpace: "pre", fontSize: /[.,:]/.test(c) ? TAM : TAM * 0.62 }}>{c}</span>
            ),
          )}
        </div>
        {rotulo ? <div style={{ fontWeight: 600, fontSize: 44, lineHeight: 1.2, opacity: 0.72, marginTop: 4 }}>{rotulo}</div> : null}
        <div style={{ width: 96, height: 8, borderRadius: 4, margin: "18px auto 0", background: corClara, transform: `scaleX(${interpolate(depois, [-4, 8], [0, 1], { ...clamp, easing: CURVA.entra })})` }} />
      </div>
    </AbsoluteFill>
  );
};
