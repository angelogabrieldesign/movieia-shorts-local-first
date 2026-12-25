'use strict';

/**
 * O que é falado em cada take bruto, para o Montador pôr a fala na ordem do roteiro. O que se protege:
 * só os takes brutos do episódio; o take já transcrito não é refeito; o caminho é áudio pelo índice →
 * wav 16 kHz → whisper; áudio fora do AAC vai pelo caminho comum.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const falas = require('../src/core/falas');

function base() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falas-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  return {
    projetoRemotion: dir, canal: {},
    canalDrive: {
      indice: { itens: [
        { id: 'a', nome: 'DJI_1.MP4', tipo: 'video', segundos: 74, mb: 1000, pasta: '4. YouTube / 3. A MESA' },
        { id: 'b', nome: 'IMG_1.MOV', tipo: 'video', segundos: 10, mb: 60, pasta: '4. YouTube / 3. A MESA' },
        { id: 'e', nome: 'VD.mp4', tipo: 'video', segundos: 322, mb: 900, pasta: '4. YouTube / 3. A MESA / 1. Editado!' },
        { id: 's', nome: 'Short.mp4', tipo: 'video', segundos: 30, mb: 40, pasta: '4. YouTube / 3. A MESA / 2. Shorts' },
        { id: 'x', nome: 'OUTRO.MP4', tipo: 'video', segundos: 30, mb: 40, pasta: '4. YouTube / 13. OUTRO' },
      ] },
      descricoes: {},
    },
  };
}

// os de fora, fingidos: o áudio (extrair), o ffmpeg e o whisper (rodar)
function fingidos(chamadas) {
  return {
    token: 't',
    leitor: () => async () => Buffer.alloc(0),
    extrair: async ({ destino }) => { chamadas.push('audio'); fs.writeFileSync(destino, 'aac'); return { baixados: 4000000 }; },
    rodar: async (args) => {
      chamadas.push(args.some((a) => /transcrever\.mjs$/.test(a)) ? 'whisper' : 'ffmpeg');
      if (args.some((a) => /transcrever\.mjs$/.test(a))) fs.writeFileSync(args.at(-1), JSON.stringify([{ de: 0.5, ate: 2, texto: 'Esse banco aqui' }]));
      return '';
    },
  };
}

test('os takes do episódio: só os brutos da pasta do episódio, sem o editado nem os Shorts', () => {
  assert.deepEqual(falas.takesDoEpisodio(base(), 'V3').map((t) => t.id), ['a', 'b']);
});

test('transcrever o episódio: áudio pelo índice → wav → whisper, e o take já feito não é refeito', async () => {
  const b = base();
  const diretorioDados = fs.mkdtempSync(path.join(os.tmpdir(), 'dados-'));
  const chamadas = [];
  const r = await falas.transcreverEpisodio(b, 'V3', { diretorioDados, ...fingidos(chamadas) });
  assert.deepEqual(chamadas, ['audio', 'ffmpeg', 'whisper', 'audio', 'ffmpeg', 'whisper']);
  assert.equal(r[0].frases[0].texto, 'Esse banco aqui');
  assert.equal(fs.readFileSync(falas.arquivoDoAudio(diretorioDados, 'a'), 'utf8'), 'aac', 'o áudio fica guardado para a prévia');
  assert.deepEqual(falas.falaDoTake(diretorioDados, 'a').take, { id: 'a', nome: 'DJI_1.MP4', pasta: '4. YouTube / 3. A MESA', segundos: 74 });
  chamadas.length = 0;
  const de2 = await falas.transcreverEpisodio(b, 'V3', { diretorioDados, ...fingidos(chamadas) });
  assert.deepEqual(chamadas, [], 'já tinha: nada de novo');
  assert.equal(de2[0].jaTinha, true);
});

test('áudio que não é AAC vai pelo caminho comum (o ffmpeg lendo pela rede)', async () => {
  const b = base();
  const diretorioDados = fs.mkdtempSync(path.join(os.tmpdir(), 'dados-'));
  const chamadas = [];
  const f = fingidos(chamadas);
  f.extrair = async () => { throw new Error('o áudio é lpcm, não AAC: este vídeo vai pelo caminho comum'); };
  const comum = [];
  const rodar = f.rodar;
  f.rodar = async (args, o) => { if (args.includes('-headers')) comum.push(args.find((a) => /googleapis/.test(a))); return rodar(args, o); };
  await falas.transcreverTake(b, falas.takesDoEpisodio(b, 'V3')[0], { diretorioDados, ...f });
  assert.equal(comum.length, 1);
  assert.match(comum[0], /files\/a\?alt=media/);
});

test('episódio sem takes avisa', async () => {
  await assert.rejects(falas.transcreverEpisodio(base(), 'V9', { diretorioDados: os.tmpdir() }), /não tem takes brutos/);
});
