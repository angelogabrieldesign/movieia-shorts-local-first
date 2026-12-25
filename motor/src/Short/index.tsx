import { getVideoMetadata } from "@remotion/media-utils";
import React, { useMemo } from "react";
import { AbsoluteFill, type CalculateMetadataFunction, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { z } from "zod";
import { FONTE } from "../fonte";
import { Legenda, useFalas } from "../legenda";
import { BRANCO, completarMarca, MarcaProvider, marcaSchema, PRETO, useMarca } from "../marca";
import { Assinatura, ASSINATURA_S, MarcaNoCanto } from "./Assinatura";
import { CamadaDeMotion, motionSchema } from "./motion";

const caixa = z.object({ t: z.number(), x: z.number(), y: z.number(), w: z.number(), h: z.number() });

export const shortSchema = z.object({
  /** caminho relativo a public/ */
  video: z.string(),
  /** o trecho, em segundos do arquivo; `fim` 0 vai até o fim dele */
  inicio: z.number().min(0),
  fim: z.number().min(0),
  gancho: z.string(),
  /** os letreiros; o de `impacto` vai grande, no centro */
  textos: z.array(z.object({ de: z.number(), ate: z.number(), texto: z.string(), impacto: z.boolean().optional() })),
  /** a chamada do post: vem junto com o Short, mas não é desenhada */
  cta: z.string(),
  legenda: z.boolean(),
  /** o borrão sobre dado pessoal: caixas em % do quadro, em segundos do trecho */
  censuras: z.array(z.object({ de: z.number(), ate: z.number(), pontos: z.array(caixa).min(1) })).default([]),
  motion: z.array(motionSchema).default([]),
  marca: marcaSchema.optional(),
  /** os .wav que existem em public/sons, sem a extensão; som fora da lista não toca */
  sons: z.array(z.string()).optional(),
  /** muda quando a legenda é corrigida, para a prévia reler o arquivo */
  legendaVersao: z.number().optional(),
});
export type ShortProps = z.infer<typeof shortSchema>;

export const FPS = 30;
const GANCHO_S = 2.5;

export const calcularShort: CalculateMetadataFunction<ShortProps> = async ({ props }) => {
  let fim = props.fim;
  if (props.video) {
    const { durationInSeconds } = await getVideoMetadata(staticFile(props.video));
    fim = fim > 0 ? Math.min(fim, durationInSeconds) : durationInSeconds;
  }
  return { fps: FPS, durationInFrames: Math.round(Math.max(1, fim - props.inicio) * FPS) };
};

/** `topo` prende o texto por cima; `pe`, por baixo, e a segunda linha sobe. */
const Texto: React.FC<{ texto: string; tamanho: number; topo?: number; pe?: number }> = ({ texto, tamanho, topo, pe }) => (
  <AbsoluteFill style={{ justifyContent: pe === undefined ? "flex-start" : "flex-end", alignItems: "center", padding: `${topo ?? 0}px 70px ${pe ?? 0}px` }}>
    <div style={{ fontFamily: FONTE, fontWeight: 600, fontSize: tamanho, lineHeight: 1.08, letterSpacing: -1, textAlign: "center", color: BRANCO, textShadow: "0 4px 24px rgba(0,0,0,.55)" }}>
      {/* o "R$" não se separa do número na quebra de linha */}
      {texto.replace(/R\$\s+/g, "R$\u00a0")}
    </div>
  </AbsoluteFill>
);

// o letreiro se apoia em y 1470, logo acima da legenda, que começa em 1500
const Letreiro: React.FC<{ texto: string; impacto?: boolean }> = ({ texto, impacto }) => (impacto ? <Texto texto={texto} tamanho={112} topo={760} /> : <Texto texto={texto} tamanho={72} pe={450} />);

/** Dois golpes de zoom na abertura, em 0 e em 1,5 s: o movimento vem antes da leitura. */
const ZoomDeAbertura: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const primeiro = spring({ frame, fps, config: { damping: 14, stiffness: 220 }, durationInFrames: 10 });
  const segundo = spring({ frame: frame - Math.round(1.5 * fps), fps, config: { damping: 12, stiffness: 260 }, durationInFrames: 8 });
  const pulso = segundo > 0 && segundo < 1 ? Math.sin(segundo * Math.PI) : 0;
  // a mola passa do ponto: abaixo de 1, o vídeo encolheria e a borda preta apareceria
  const escala = Math.max(1, 1 + 0.18 * (1 - primeiro) + 0.06 * pulso);
  return <AbsoluteFill style={{ transform: `scale(${escala})` }}>{children}</AbsoluteFill>;
};

const Progresso: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const { cor } = useMarca();
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end" }}>
      <div style={{ height: 14, background: "rgba(255,255,255,.18)" }}>
        <div style={{ height: "100%", width: `${Math.min(100, (frame / durationInFrames) * 100)}%`, background: cor }} />
      </div>
    </AbsoluteFill>
  );
};

/** O borrão acompanha o dado: desliza de um ponto ao outro e para nas pontas. */
const Censura: React.FC<{ de: number; pontos: z.infer<typeof caixa>[] }> = ({ de, pontos }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = de + frame / fps;
  const em = (k: "x" | "y" | "w" | "h") => {
    const valor = pontos.length === 1 ? pontos[0][k] : interpolate(t, pontos.map((p) => p.t), pontos.map((p) => p[k]), { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    return `${valor}%`;
  };
  return <div style={{ position: "absolute", left: em("x"), top: em("y"), width: em("w"), height: em("h"), borderRadius: 24, background: "rgba(11,11,13,.35)", backdropFilter: "blur(56px) saturate(0.5)", WebkitBackdropFilter: "blur(56px) saturate(0.5)" }} />;
};

const SemVideo: React.FC = () => (
  <AbsoluteFill style={{ justifyContent: "center", padding: 90, fontFamily: FONTE, fontWeight: 600, fontSize: 52, lineHeight: 1.25, color: BRANCO }}>
    Escolha um vídeo: ponha o arquivo em public/takes e escreva o caminho dele em "video".
  </AbsoluteFill>
);

/**
 * O Short: um trecho de vídeo com gancho, letreiros, legenda, motion e a marca. As posições são um
 * contrato com o app, que confere por elas se um texto cobre o outro.
 */
export const Short: React.FC<ShortProps> = (props) => {
  const { video, inicio, gancho, textos = [], censuras = [], motion = [], sons = [] } = props;
  const { fps, durationInFrames } = useVideoConfig();
  const marca = useMemo(() => completarMarca(props.marca), [props.marca]);
  const falas = useFalas(props);
  const q = (s: number) => Math.round(s * fps);
  const duracao = (de: number, ate: number) => Math.max(1, q(ate - de));
  const fimDe = Math.max(0, durationInFrames - q(ASSINATURA_S));

  if (!falas) return <AbsoluteFill style={{ backgroundColor: PRETO }} />;
  return (
    <MarcaProvider value={marca}>
      <AbsoluteFill style={{ backgroundColor: PRETO }}>
        <ZoomDeAbertura>
          {video ? <OffthreadVideo src={staticFile(video)} trimBefore={q(inicio)} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <SemVideo />}
          {/* dentro do zoom: fora dele o vídeo cresce, a caixa não, e o dado escapa pela borda */}
          {censuras.map((c, i) => (
            <Sequence key={i} from={q(c.de)} durationInFrames={duracao(c.de, c.ate)}>
              <Censura de={c.de} pontos={c.pontos} />
            </Sequence>
          ))}
        </ZoomDeAbertura>
        {/* por baixo da legenda, para a fala continuar legível */}
        <CamadaDeMotion motion={motion} sons={sons} />
        <Legenda falas={falas} />
        {textos.map((t, i) => (
          <Sequence key={i} from={q(t.de)} durationInFrames={duracao(t.de, t.ate)}>
            <Letreiro texto={t.texto} impacto={t.impacto} />
          </Sequence>
        ))}
        {gancho ? (
          <Sequence durationInFrames={q(GANCHO_S)}>
            <Texto texto={gancho} tamanho={84} topo={210} />
          </Sequence>
        ) : null}
        {/* sai quando a assinatura entra: uma marca por vez na tela */}
        <Sequence durationInFrames={Math.max(1, fimDe)}>
          <MarcaNoCanto />
        </Sequence>
        <Sequence from={fimDe}>
          <Assinatura />
        </Sequence>
        <Progresso />
      </AbsoluteFill>
    </MarcaProvider>
  );
};
