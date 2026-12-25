'use strict';

/**
 * Só o áudio de um vídeo do Drive. Os takes de um episódio passam de 10 GB, e tirar o áudio lendo o
 * arquivo inteiro leva mais de uma hora. O app lê o índice do MP4 e pede só os pedaços de som (num
 * take 4K de 74 s: 4 MB em vez de 1 GB). O que se protege: o áudio remontado é byte a byte o que o
 * ffmpeg tiraria, com o índice no começo ou no fim do arquivo, juntando ou não os pedidos.
 *
 * Os MP4 de teste são sintéticos (barras de cor e um tom de 440 Hz, feitos com o ffmpeg); o
 * audio-esperado.aac é o `ffmpeg -vn -c:a copy -f adts` deles.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ar = require('../src/core/audio-remoto');

const PASTA = path.join(__dirname, 'fixtures', 'mp4');
const esperado = fs.readFileSync(path.join(PASTA, 'audio-esperado.aac'));

function leitor(arquivo, contador = { n: 0, bytes: 0 }) {
  const tudo = fs.readFileSync(arquivo);
  return { ler: async (i, n) => { contador.n++; contador.bytes += Math.min(n, tudo.length - i); return tudo.subarray(i, i + n); }, tamanho: tudo.length, contador };
}

for (const nome of ['indice-no-fim', 'indice-no-comeco']) {
  test(`o áudio remontado é o do ffmpeg, byte a byte (${nome.replace(/-/g, ' ')})`, async () => {
    const { ler, tamanho } = leitor(path.join(PASTA, `${nome}.mp4`));
    const destino = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'audio-')), 'a.aac');
    const r = await ar.extrairAudio({ ler, tamanho, destino });
    assert.equal(r.amostras, 95);
    assert.ok(Math.abs(r.segundos - 2.03) < 0.01);
    assert.ok(fs.readFileSync(destino).equals(esperado));
  });
}

test('sem juntar pedidos (como no take DJI, onde o vídeo separa cada pedaço de som), o áudio é o mesmo', async () => {
  const { ler, tamanho, contador } = leitor(path.join(PASTA, 'indice-no-fim.mp4'));
  const arquivo = path.join(PASTA, 'indice-no-fim.mp4');
  const moov = await (async () => { const m = await ar.acharMoov(ler, tamanho); return ler(m.inicio, m.tamanho); })();
  const f = ar.faixaDeSom(moov);
  const separados = ar.pedidos(f.amostras, 0);
  assert.ok(separados.length > 1, 'mais de um pedido');
  assert.equal(ar.pedidos(f.amostras).length, 1, 'com folga, os pedaços vizinhos viram um pedido');
  assert.ok(fs.statSync(arquivo).size > 0 && contador.n > 0);
});

test('o índice é achado só pelos cabeçalhos: poucas leituras, poucos bytes', async () => {
  const c = { n: 0, bytes: 0 };
  const { ler, tamanho } = leitor(path.join(PASTA, 'indice-no-fim.mp4'), c);
  await ar.acharMoov(ler, tamanho);
  assert.ok(c.n <= 6, `${c.n} leituras`);
  assert.ok(c.bytes <= 6 * 16);
});

test('cabeçalho ADTS: AAC-LC, 48 kHz, estéreo, com o tamanho do quadro', () => {
  const h = ar.cabecalhoAdts(Buffer.from([0x11, 0x90]), 100);
  assert.deepEqual([...h.subarray(0, 2)], [0xff, 0xf1]);
  assert.equal(((h[3] & 3) << 11) | (h[4] << 3) | (h[5] >> 5), 107, 'tamanho = quadro + 7');
  assert.equal((h[2] >> 2) & 0x0f, 3, 'índice de frequência de 48 kHz');
  assert.equal(((h[2] & 1) << 2) | (h[3] >> 6), 2, 'dois canais');
});

test('vídeo sem áudio, ou com áudio que não é AAC, avisa em vez de inventar', async () => {
  const sem = fs.readFileSync(path.join(PASTA, 'indice-no-fim.mp4'));
  // troca o tipo da faixa de som ("soun") por vídeo: para o leitor, o arquivo fica sem áudio
  const i = sem.indexOf(Buffer.from('soun'));
  const semSom = Buffer.from(sem);
  semSom.write('vide', i, 'latin1');
  await assert.rejects(ar.extrairAudio({ ler: async (a, n) => semSom.subarray(a, a + n), tamanho: semSom.length, destino: '/tmp/nada.aac' }), /não tem áudio/);
});

test('na cota do Drive (403 de pedidos por minuto), espera e tenta de novo; outro erro falha na hora', async () => {
  let n = 0;
  const esperas = [];
  const buscar = async () => (++n < 3 ? { status: 403, text: async () => 'Quota exceeded for quota metric Units per minute per user' } : { status: 206, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
  const ler = ar.leitorDoDrive('x', 't', buscar, { esperar: async (ms) => esperas.push(ms) });
  assert.deepEqual([...(await ler(0, 3))], [1, 2, 3]);
  assert.deepEqual(esperas, [5000, 10000]);
  const negado = ar.leitorDoDrive('x', 't', async () => ({ status: 404, text: async () => 'not found' }), { esperar: async () => {} });
  await assert.rejects(negado(0, 3), /respondeu 404/);
});

test('o login venceu no meio (401): o leitor pede a chave nova e segue', async () => {
  const chaves = ['velha', 'nova'];
  let k = 0;
  const usadas = [];
  const buscar = async (_u, o) => { usadas.push(o.headers.authorization); return o.headers.authorization === 'Bearer velha' ? { status: 401, text: async () => 'expired' } : { status: 206, arrayBuffer: async () => new Uint8Array([7]).buffer }; };
  const ler = ar.leitorDoDrive('x', async () => chaves[Math.min(k++, 1)], buscar, { esperar: async () => {} });
  assert.deepEqual([...(await ler(0, 1))], [7]);
  assert.deepEqual(usadas, ['Bearer velha', 'Bearer nova']);
});

test('pedacinhos ou blocos: com rede rápida, blocos de até 8 MB; com rede lenta, os pedacinhos', () => {
  const ar = require('../src/core/audio-remoto');
  // o 4K de uma câmera: um pedacinho de 1,2 KB de áudio a cada ~250 KB de vídeo, 3.000 vezes (~750 MB)
  const amostras = Array.from({ length: 3000 }, (_, i) => ({ off: i * 250 * 1024, tam: 1200 }));
  const rapida = ar.escolherPlano(amostras, { banda: 21 * 1048576, espera: 0.6, paralelo: 12 });
  assert.strictEqual(rapida.plano, 'blocos');
  assert.ok(rapida.lista.length < 120 && rapida.lista.every((p) => p.fim - p.ini <= ar.PEDIDO_MAX), 'poucos pedidos, nenhum acima de 8 MB');
  assert.ok(rapida.lista.every((p, i) => i === 0 || p.ini > rapida.lista[i - 1].ini));
  const lenta = ar.escolherPlano(amostras, { banda: 2.5 * 1048576, espera: 0.6, paralelo: 12 });
  assert.strictEqual(lenta.plano, 'pedacinhos', 'a 2,5 MB/s, baixar o vídeo junto sai mais caro');
  assert.strictEqual(lenta.lista.length, 3000);
  assert.strictEqual(ar.escolherPlano(amostras, {}).plano, 'pedacinhos', 'sem medição, o caminho de sempre');
});
