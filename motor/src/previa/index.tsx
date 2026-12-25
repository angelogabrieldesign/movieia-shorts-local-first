import { Player, type PlayerRef } from "@remotion/player";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FPS, Short, type ShortProps } from "../Short";

/**
 * A prévia dentro do app: o mesmo Short do render, tocando em tempo real num iframe.
 *
 * Chegam: { tipo: "props", props } · { tipo: "ir", t } · { tipo: "tocar" | "pausar" | "alternar" }
 * Saem:   { tipo: "pronto" } · { tipo: "tempo", t, tocando } · { tipo: "tecla", … }
 */
const avisar = (m: object) => window.parent.postMessage(m, "*");
const EVENTOS = ["frameupdate", "play", "pause", "seeked"] as const;

const Previa: React.FC = () => {
  const [props, setProps] = useState<ShortProps | null>(null);
  const ref = useRef<PlayerRef>(null);

  useEffect(() => {
    const ouvir = (e: MessageEvent) => {
      const m = e.data || {};
      if (m.tipo === "props") setProps(m.props);
      if (m.tipo === "ir") ref.current?.seekTo(Math.max(0, Math.round(Number(m.t) * FPS)));
      if (m.tipo === "tocar") ref.current?.play();
      if (m.tipo === "pausar") ref.current?.pause();
      if (m.tipo === "alternar") ref.current?.toggle();
    };
    // com o foco aqui dentro, os atalhos do app continuam valendo
    const tecla = (e: KeyboardEvent) => {
      avisar({ tipo: "tecla", key: e.key, code: e.code, shift: e.shiftKey, meta: e.metaKey, ctrl: e.ctrlKey });
      if (e.key === " ") e.preventDefault();
    };
    window.addEventListener("message", ouvir);
    window.addEventListener("keydown", tecla);
    avisar({ tipo: "pronto" });
    return () => {
      window.removeEventListener("message", ouvir);
      window.removeEventListener("keydown", tecla);
    };
  }, []);

  const temProps = props !== null;
  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const tempo = () => avisar({ tipo: "tempo", t: p.getCurrentFrame() / FPS, tocando: p.isPlaying() });
    for (const e of EVENTOS) p.addEventListener(e, tempo);
    return () => {
      for (const e of EVENTOS) p.removeEventListener(e, tempo);
    };
  }, [temProps]);

  if (!props) return null;
  return (
    <Player
      ref={ref}
      component={Short}
      inputProps={props}
      durationInFrames={Math.max(1, Math.round(props.fim * FPS))}
      fps={FPS}
      compositionWidth={1080}
      compositionHeight={1920}
      style={{ width: "100%", height: "100%" }}
      controls
      // o espaço e o clique são do app: tocar vem por mensagem, clicar aponta um lugar no quadro
      spaceKeyToPlayOrPause={false}
      clickToPlay={false}
      doubleClickToFullscreen={false}
    />
  );
};

createRoot(document.getElementById("previa")!).render(<Previa />);
