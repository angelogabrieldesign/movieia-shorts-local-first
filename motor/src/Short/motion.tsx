import React from "react";
import { Html5Audio, Sequence, staticFile, useVideoConfig } from "remotion";
import { z } from "zod";
import { comecoDoSom, mola, momentosDaMola } from "../motion/tokens";
import { Apontar } from "./pecas/Apontar";
import { RIGIDEZ } from "./pecas/comum";
import { Link } from "./pecas/Link";
import { Nfc } from "./pecas/Nfc";
import { Numero, paraEm } from "./pecas/Numero";
import { Perfil } from "./pecas/Perfil";
import { Presente } from "./pecas/Presente";

/**
 * O motion do Short: cada peça ilustra uma frase, no tempo dela. `de` e `ate` são segundos do Short;
 * `x` e `y`, % do quadro; `seguir` e `confirma`, segundos dentro da peça.
 *
 * O app sabe a área que cada peça ocupa e confere se ela cobre outro texto: mudar a medida de uma
 * peça pede mudar a área dela lá também.
 */
const tempo = { de: z.number(), ate: z.number() };
const ponto = { x: z.number(), y: z.number() };
export const motionSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("apontar"), ...tempo, ...ponto, rotulo: z.string(), lado: z.enum(["esquerda", "direita"]).default("esquerda") }),
  z.object({ tipo: z.literal("perfil"), ...tempo, ...ponto, origem: z.object(ponto), seguir: z.number().optional() }),
  z.object({ tipo: z.literal("nfc"), ...tempo, ...ponto }),
  z.object({ tipo: z.literal("link"), ...tempo, titulo: z.string(), endereco: z.string(), confirma: z.number().optional() }),
  z.object({ tipo: z.literal("numero"), ...tempo, ...ponto, valor: z.string(), rotulo: z.string().optional() }),
  z.object({ tipo: z.literal("presente"), ...tempo, ...ponto }),
]);
export type Motion = z.infer<typeof motionSchema>;

type Som = { nome: string; marca: number; volume: number };

/** Os sons da peça, no instante (s, dentro dela) em que cada um tem de bater. Baixos: a fala manda. */
function sonsDa(m: Motion, fps: number): Som[] {
  const em = (rigidez: number) => momentosDaMola(mola(rigidez), fps);
  const som = (nome: string, marca: number | undefined, volume: number): Som[] => (marca === undefined ? [] : [{ nome, marca, volume }]);
  switch (m.tipo) {
    case "apontar":
      return som("whoosh-curto", em(RIGIDEZ.apontar).maisRapido, 0.18);
    case "perfil":
      return [...som("whoosh", em(RIGIDEZ.perfil).maisRapido, 0.22), ...som("clique", m.seguir, 0.5)];
    case "nfc":
      return [...som("toque", 0, 0.45), ...som("impacto-leve", 0, 0.18)];
    case "link":
      return [...som("notificacao", em(RIGIDEZ.link).maisRapido, 0.4), ...som("toque", m.confirma, 0.25)];
    case "numero":
      return [...som("whoosh-curto", em(RIGIDEZ.numero).maisRapido, 0.16), ...som("impacto-leve", paraEm(m.valor) / fps, 0.22)];
    case "presente":
      return [...som("whoosh", em(RIGIDEZ.presente).maisRapido, 0.22), ...som("brilho", em(RIGIDEZ.presente).chega, 0.35)];
  }
}

const Peca: React.FC<{ m: Motion; total: number }> = ({ m, total }) => {
  switch (m.tipo) {
    case "apontar":
      return <Apontar {...m} total={total} />;
    case "perfil":
      return <Perfil {...m} total={total} />;
    case "nfc":
      return <Nfc {...m} total={total} />;
    case "link":
      return <Link {...m} total={total} />;
    case "numero":
      return <Numero {...m} total={total} />;
    case "presente":
      return <Presente {...m} total={total} />;
  }
};

export const CamadaDeMotion: React.FC<{ motion: Motion[]; sons: string[] }> = ({ motion, sons }) => {
  const { fps } = useVideoConfig();
  return (
    <>
      {/* fora da peça: o som que cresce antes de bater começa antes dela e não pode ser cortado */}
      {motion.flatMap((m, i) =>
        sonsDa(m, fps)
          .filter((s) => sons.includes(s.nome))
          .map((s, k) => (
            <Sequence key={`s${i}-${k}`} from={Math.max(0, Math.round((m.de + comecoDoSom(s.nome, s.marca, fps)) * fps))} layout="none">
              <Html5Audio src={staticFile(`sons/${s.nome}.wav`)} volume={s.volume} />
            </Sequence>
          )),
      )}
      {motion.map((m, i) => {
        const total = Math.max(1, Math.round((m.ate - m.de) * fps));
        return (
          <Sequence key={`m${i}`} from={Math.round(m.de * fps)} durationInFrames={total} layout="none">
            <Peca m={m} total={total} />
          </Sequence>
        );
      })}
    </>
  );
};
