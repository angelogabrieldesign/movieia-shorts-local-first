// As palavras de um take, para o editor: node transcrever-palavras.mjs <audio.wav> <saida.json>
// Roda com a pasta do motor como diretório atual: o whisper e as dependências dele moram lá.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// O whisper imita o jeito do prompt. Com um texto que tropeça, ele escreve os tropeços em vez de
// passar a fala a limpo, e são eles que o editor procura.
const PROMPT = 'Hum, então, é... eu ia, eu ia mostrar, ahn, mostrar a pe- a peça aqui, né? Tipo, ela, ela ficou, éé, ficou assim, ó. Não, espera, deixa eu, deixa eu falar de novo.';

const { executar, gravarJson, semAnotacoes, transcreverWav, WHISPER_MODEL } = await import(pathToFileURL(path.resolve('scripts', 'whisper.mjs')).href);

const segundos = (ms) => Math.round(ms) / 1000;

await executar(async () => {
  const [wav, saida] = process.argv.slice(2);
  if (!wav || !saida) throw new Error('uso: node transcrever-palavras.mjs <audio.wav> <saida.json>');
  const palavras = semAnotacoes(await transcreverWav(wav, { prompt: PROMPT })).map((f) => ({
    de: segundos(f.startMs),
    ate: segundos(f.endMs),
    texto: f.text.trim(),
    certeza: Math.round((f.confidence ?? 1) * 100) / 100,
  }));
  gravarJson(saida, { modelo: WHISPER_MODEL, palavras });
});
