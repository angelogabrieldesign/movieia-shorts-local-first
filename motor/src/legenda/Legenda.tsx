import { fitText } from "@remotion/layout-utils";
import React, { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { FONTE } from "../fonte";
import { BRANCO, useMarca } from "../marca";
import { emLinhas, type Linha, type Palavra } from "./palavras";

// O app confere se um texto cobre o outro contando com a legenda entre 78% e 84,5% da altura.
const PE = 300;
const TAMANHO = 58;
const PESO = 600;
const LARGURA = 0.88;

const LinhaFalada: React.FC<{ linha: Linha; agora: number }> = ({ linha, agora }) => {
  const { width } = useVideoConfig();
  const { corLegenda } = useMarca();
  const texto = linha.palavras.map((p) => p.texto).join(" ");
  const fontSize = useMemo(() => Math.min(TAMANHO, fitText({ text: texto, withinWidth: width * LARGURA, fontFamily: FONTE, fontWeight: PESO }).fontSize), [texto, width]);
  const falada = linha.palavras.findLastIndex((p) => p.de <= agora);

  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: PE }}>
      <div style={{ fontFamily: FONTE, fontWeight: PESO, fontSize, lineHeight: 1.2, whiteSpace: "pre", color: BRANCO, textShadow: "0 3px 18px rgba(0,0,0,.6)" }}>
        {linha.palavras.map((p, i) => (
          <React.Fragment key={i}>
            {i > 0 ? " " : null}
            <span style={i === falada ? { color: corLegenda } : undefined}>{p.texto}</span>
          </React.Fragment>
        ))}
      </div>
    </AbsoluteFill>
  );
};

/** A legenda: uma linha curta por vez, com a palavra falada em destaque. */
export const Legenda: React.FC<{ falas: Palavra[] }> = ({ falas }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const linhas = useMemo(() => emLinhas(falas), [falas]);
  const agora = frame / fps;
  const linha = linhas.findLast((l) => l.de <= agora);
  return linha && agora < linha.ate ? <LinhaFalada linha={linha} agora={agora} /> : null;
};
