import type { Caption } from "@remotion/captions";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { cancelRender, continueRender, delayRender, getRemotionEnvironment, staticFile } from "remotion";
import { carregarFonte } from "../fonte";
import type { ShortProps } from "../Short";
import { type Palavra, palavrasDoTrecho } from "./palavras";

const SEM_LEGENDA = "";

function enderecoDaLegenda({ video, legenda, legendaVersao }: ShortProps): string {
  if (!video || !legenda) return SEM_LEGENDA;
  const arquivo = staticFile(video.replace(/\.[^./]+$/, ".json"));
  return legendaVersao === undefined ? arquivo : `${arquivo}?v=${legendaVersao}`;
}

const semVersao = (endereco: string) => endereco.split("?v=")[0];

async function lerLegenda(endereco: string): Promise<Caption[]> {
  if (endereco === SEM_LEGENDA) return [];
  const resposta = await fetch(endereco);
  // o Remotion Studio responde a página dele, com 200, para arquivo que não existe
  if (resposta.status === 404 || resposta.headers.get("content-type")?.includes("text/html")) return [];
  if (!resposta.ok) throw new Error(`a legenda ${endereco} não abriu (${resposta.status})`);
  return resposta.json();
}

/** As palavras faladas no trecho, ou null enquanto a fonte e a legenda não chegam. */
export function useFalas(props: ShortProps): Palavra[] | null {
  const { inicio, fim } = props;
  const endereco = enderecoDaLegenda(props);
  const [lida, setLida] = useState<{ endereco: string; falas: Caption[] } | null>(null);
  // mesmo vídeo, legenda corrigida: a de antes fica até a nova chegar, senão a prévia pisca
  const falas = lida && semVersao(lida.endereco) === semVersao(endereco) ? lida.falas : null;
  const esperando = falas === null;

  // solta o render só depois que a tela com a legenda foi montada, nunca antes
  useLayoutEffect(() => {
    if (!esperando) return;
    const espera = delayRender("esperando a fonte e a legenda");
    return () => continueRender(espera);
  }, [esperando]);

  useEffect(() => {
    let vale = true;
    Promise.all([lerLegenda(endereco), carregarFonte()]).then(
      ([novas]) => {
        if (vale) setLida({ endereco, falas: novas });
      },
      (erro) => {
        if (!vale) return;
        // no vídeo final o erro para tudo; na prévia, melhor sem legenda do que tela preta
        if (getRemotionEnvironment().isRendering) cancelRender(erro);
        console.error(erro);
        setLida({ endereco, falas: [] });
      },
    );
    return () => {
      vale = false;
    };
  }, [endereco]);

  return useMemo(() => falas && palavrasDoTrecho(falas, inicio, fim), [falas, inicio, fim]);
}
