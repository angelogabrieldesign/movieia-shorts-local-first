import React from "react";
import { Composition } from "remotion";
import { calcularShort, FPS, Short, shortSchema, type ShortProps } from "./Short";

const VAZIO: ShortProps = { video: "", inicio: 0, fim: 8, gancho: "", textos: [], cta: "", legenda: true, censuras: [], motion: [], marca: {}, sons: [] };

// os dois formatos são o mesmo desenho: o que muda são as props que o app escreve
const FORMATOS: Record<string, ShortProps> = {
  Corte: { ...VAZIO, gancho: "O gancho entra aqui" },
  Letreiros: { ...VAZIO, legenda: false, gancho: "O gancho entra aqui", textos: [{ de: 2.6, ate: 5, texto: "O letreiro entra aqui" }] },
};

export const RemotionRoot: React.FC = () => (
  <>
    {Object.entries(FORMATOS).map(([id, props]) => (
      <Composition key={id} id={id} component={Short} schema={shortSchema} calculateMetadata={calcularShort} defaultProps={props} width={1080} height={1920} fps={FPS} durationInFrames={8 * FPS} />
    ))}
  </>
);
