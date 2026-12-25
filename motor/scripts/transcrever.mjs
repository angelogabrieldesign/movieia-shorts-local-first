// A fala em frases: node scripts/transcrever.mjs <audio.wav> <saida.json> → [{ de, ate, texto }]
import { executar, gravarJson, semAnotacoes, transcreverWav } from "./whisper.mjs";

const PAUSA_MS = 800;
const FRASE_MAX_MS = 12_000;
const PALAVRA_MAX_MS = 1400;
const ANTES_DO_OUVIDO_MS = 400;
const FIM_DE_FRASE = /[.!?…]["'”’»)]*$/;

const segundos = (ms) => Math.round(ms / 100) / 10;

/** O whisper cola o silêncio na palavra vizinha. Sem descolar, a pausa entre as frases some. */
function semSilencio(fala) {
  const { startMs, endMs, timestampMs } = fala;
  if (endMs - startMs <= PALAVRA_MAX_MS) return fala;
  const inicio = Math.max(startMs, Math.min(endMs, timestampMs ?? startMs) - ANTES_DO_OUVIDO_MS);
  return { ...fala, startMs: inicio, endMs: Math.min(endMs, inicio + PALAVRA_MAX_MS) };
}

function emFrases(falas) {
  const frases = [];
  let aberta = null;
  for (const { text, startMs, endMs } of falas.map(semSilencio)) {
    if (aberta && (startMs - aberta.fim > PAUSA_MS || endMs - aberta.inicio > FRASE_MAX_MS)) aberta = null;
    if (!aberta) frases.push((aberta = { inicio: startMs, fim: endMs, texto: "" }));
    aberta.texto += text;
    aberta.fim = Math.max(aberta.fim, endMs);
    if (FIM_DE_FRASE.test(text.trim())) aberta = null;
  }
  return frases.map((f) => ({ de: segundos(f.inicio), ate: segundos(f.fim), texto: f.texto.trim() }));
}

await executar(async () => {
  const [wav, saida] = process.argv.slice(2);
  if (!wav || !saida) throw new Error("uso: node scripts/transcrever.mjs <audio.wav> <saida.json>");
  gravarJson(saida, emFrases(semAnotacoes(await transcreverWav(wav))));
});
