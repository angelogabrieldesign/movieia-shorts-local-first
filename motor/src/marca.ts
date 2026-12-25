import { createContext, useContext } from "react";
import { z } from "zod";
import { clarear, ehHex, textoSobre } from "./cores";

/** A marca de quem usa, como chega nas props. Tudo é opcional. */
export const marcaSchema = z.object({
  nome: z.string().optional(),
  arroba: z.string().optional(),
  site: z.string().optional(),
  cor: z.string().optional(),
  corLegenda: z.string().optional(),
  logo: z.string().optional(),
});

export type Marca = {
  nome: string;
  arroba: string;
  site: string;
  /** a cor da barra de progresso, dos botões e dos brilhos */
  cor: string;
  /** a palavra falada na legenda; branca = sem destaque */
  corLegenda: string;
  /** caminho relativo a public/ */
  logo: string;
  /** a mesma cor, clara o bastante para um traço fino em cima do vídeo */
  corClara: string;
  /** preto ou branco: o texto que se lê em cima da cor */
  sobreCor: string;
};

export const PRETO = "#0b0b0d";
export const BRANCO = "#ffffff";
const COR_NEUTRA = "#eceef2";

const limpo = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Completa o que falta. O Player não passa pelo schema, então a conferência é aqui. */
export function completarMarca(m: z.infer<typeof marcaSchema> | null | undefined): Marca {
  const arroba = limpo(m?.arroba);
  const cor = ehHex(m?.cor) ? m.cor.trim() : COR_NEUTRA;
  return {
    nome: limpo(m?.nome),
    arroba: arroba && !arroba.startsWith("@") ? `@${arroba}` : arroba,
    site: limpo(m?.site).replace(/^https?:\/\//i, "").replace(/\/$/, ""),
    cor,
    corLegenda: ehHex(m?.corLegenda) ? m.corLegenda.trim() : BRANCO,
    logo: limpo(m?.logo).replace(/^\/+/, ""),
    corClara: clarear(cor),
    sobreCor: textoSobre(cor),
  };
}

const Contexto = createContext<Marca>(completarMarca(null));
export const MarcaProvider = Contexto.Provider;
export const useMarca = () => useContext(Contexto);
