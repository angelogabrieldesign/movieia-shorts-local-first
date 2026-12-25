'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pastas = require('./pastas');
const shorts = require('./shorts');
const audioRemoto = require('./audio-remoto');

/**
 * O que é falado em cada take bruto. O catálogo do Olho diz o que APARECE no take, não o que é DITO;
 * para o Montador pôr a fala na ordem do roteiro, ele precisa da transcrição. Cada take vira frases
 * com tempo, e fica guardado para sempre: um take nunca é transcrito duas vezes, e o Cortes também
 * pode usar.
 *
 * Mora em `<dados>/falas/<id do take>.json`, fora da base: são textos longos, e a base é regravada
 * inteira a cada mudança.
 *
 * O áudio vem do Drive pelo índice do MP4 (`audio-remoto`), sem baixar o vídeo. Áudio que não é
 * AAC (raro) vai pelo caminho comum: o ffmpeg lendo o arquivo pela rede.
 */

const pastaDasFalas = (diretorioDados) => path.join(diretorioDados, 'falas');
const arquivoDaFala = (diretorioDados, id) => path.join(pastaDasFalas(diretorioDados), `${String(id).replace(/[^\w-]/g, '_')}.json`);
// o áudio fica junto (~4 MB por minuto): a prévia da pré-montagem é feita com ele, sem baixar de novo
const arquivoDoAudio = (diretorioDados, id) => arquivoDaFala(diretorioDados, id).replace(/\.json$/, '.aac');

/** A fala guardada de um take, ou null. */
function falaDoTake(diretorioDados, id) {
  const arq = arquivoDaFala(diretorioDados, id);
  return fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : null;
}

/** Os takes BRUTOS de um episódio (a pasta "N. Título" da Youtube, sem o editado nem os Shorts). */
function takesDoEpisodio(base, ep) {
  const alvo = `V${Number(String(ep).replace(/^v/i, ''))}`;
  return shorts.catalogo(base).filter((c) => pastas.episodioDaPasta(c.pasta) === alvo && pastas.ehBruto(c.pasta));
}

/**
 * Transcreve um take. `deps` troca as partes de fora nos testes: o áudio (extrair), a conversão
 * para wav 16 kHz e o whisper (rodar).
 */
async function transcreverTake(base, take, { diretorioDados, aoAndar = () => {}, token, extrair = audioRemoto.extrairAudio, leitor = audioRemoto.leitorDoDrive, rodar = shorts.rodarNode, tamanho, em = new Date().toISOString() } = {}) {
  const ja = falaDoTake(diretorioDados, take.id);
  if (ja) return { ...ja, jaTinha: true };
  const { cli, dir } = shorts.estadoProjeto(base);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-fala-'));
  try {
    const aac = path.join(pasta, 'audio.aac');
    const wav = path.join(pasta, 'audio.wav');
    const json = path.join(pasta, 'fala.json');
    let baixados = null;
    try {
      aoAndar(`${take.nome}: só o áudio, pelo índice do vídeo`);
      const r = await extrair({ ler: leitor(take.id, token), tamanho, destino: aac, aoAndar: (e) => aoAndar(`${take.nome}: ${e}`) });
      baixados = r.baixados;
      await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-i', aac, '-ar', '16000', '-ac', '1', wav], { cwd: dir });
    } catch (e) {
      if (!/não AAC/.test(e.message)) throw e;
      // o caminho comum: o ffmpeg lê o arquivo inteiro pela rede (mais lento, mas sempre funciona)
      aoAndar(`${take.nome}: áudio fora do padrão, lendo o arquivo inteiro`);
      const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(take.id)}?alt=media&supportsAllDrives=true`;
      await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-headers', `Authorization: Bearer ${typeof token === 'function' ? await token() : token}\r\n`, '-i', url, '-vn', '-ar', '16000', '-ac', '1', wav], { cwd: dir, tempoLimite: 60 * 60 * 1000 });
    }
    aoAndar(`${take.nome}: transcrevendo (whisper)`);
    await rodar([path.join(dir, 'scripts', 'transcrever.mjs'), wav, json], { cwd: dir, tempoLimite: 30 * 60 * 1000 });
    const frases = JSON.parse(fs.readFileSync(json, 'utf8'));
    fs.mkdirSync(pastaDasFalas(diretorioDados), { recursive: true });
    if (fs.existsSync(aac)) fs.copyFileSync(aac, arquivoDoAudio(diretorioDados, take.id));
    const fala = { take: { id: take.id, nome: take.nome, pasta: take.pasta, segundos: take.segundos }, em, baixados, frases: Array.isArray(frases) ? frases : frases.frases || [] };
    fs.mkdirSync(pastaDasFalas(diretorioDados), { recursive: true });
    fs.writeFileSync(arquivoDaFala(diretorioDados, take.id), JSON.stringify(fala, null, 2));
    return fala;
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/** Transcreve os takes do episódio que ainda não têm fala, um por vez (a cota do Drive é por minuto). */
async function transcreverEpisodio(base, ep, opcoes = {}) {
  const takes = takesDoEpisodio(base, ep);
  if (!takes.length) throw new Error(`o ${ep} não tem takes brutos no material do Drive`);
  const itens = (base.canalDrive?.indice?.itens || []);
  const feitas = [];
  for (const [k, t] of takes.entries()) {
    const mb = itens.find((i) => i.id === t.id)?.mb || 0;
    const aoAndar = (e) => (opcoes.aoAndar || (() => {}))(`${k + 1} de ${takes.length} · ${e}`);
    feitas.push(await transcreverTake(base, t, { ...opcoes, aoAndar, tamanho: Math.round(mb * 1048576 * 1.02) + 4096 }));
  }
  return feitas;
}

module.exports = { arquivoDoAudio, falaDoTake, takesDoEpisodio, transcreverTake, transcreverEpisodio, arquivoDaFala };
