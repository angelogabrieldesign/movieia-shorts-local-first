'use strict';

// o zoom nos pulos: o pedaço depois de um pulo entra 12% mais perto. No 4K ainda sobra mais
// detalhe que um 1080p. Fonte única: o longo.js e o XML usam este
const ZOOM = 1.12;

const fs = require('node:fs');
const path = require('node:path');

/**
 * O PRÉ-PRONTO em alta, para terminar no CapCut. O CapCut não importa XML nem EDL, e o rascunho dele
 * é formato fechado (cifrado nas versões novas): a saída é um MP4 com os cortes já aplicados, para a
 * pessoa arrastar para o editor e terminar lá.
 *
 * Cada pedaço que fica vira um arquivo na resolução pedida (4K 3840×2160 ou 2K 2560×1440), nos quadros
 * da sequência (59,94, por exemplo), com o vertical dentro de borda preta e o borrão da censura onde a
 * checagem de privacidade apontou; depois os pedaços são emendados sem recodificar. Os trechos vêm do
 * bruto que estiver no computador ou, sem ele, direto do Drive (o ffmpeg lê só o trecho): não é
 * preciso baixar os brutos, que passam de vários GB.
 *
 * Só sai da edição APROVADA, como o XML: nada é cortado sem a pessoa aprovar.
 */

const ALVOS = { '4k': { largura: 3840, altura: 2160 }, '2k': { largura: 2560, altura: 1440 }, '1080': { largura: 1920, altura: 1080 } };

/*
 * Os códigos. A taxa é a que se usa para estimar o tamanho (e para os codificadores por hardware do
 * Mac, que trabalham por taxa): H.264 alto (o que o CapCut abre em qualquer computador), HEVC (metade
 * do tamanho) e ProRes 422 (o mais pesado e o mais leve de editar: 4K a 59,94 passa de 700 Mb/s, ~50 GB
 * para 9 min, só com disco de sobra).
 */
const CODECS = {
  h264: { mbps: { '4k': 80, '2k': 45, '1080': 25 }, nome: 'H.264' },
  hevc: { mbps: { '4k': 45, '2k': 25, '1080': 14 }, nome: 'HEVC' },
  prores: { mbps: { '4k': 710, '2k': 400, '1080': 220 }, nome: 'ProRes 422' },
};
const AUDIO_KBPS = 320;

function argsDoCodec(codec, alvo, { plataforma = process.platform } = {}) {
  const mbps = CODECS[codec].mbps[alvo];
  if (codec === 'prores') return ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le'];
  // no Mac, o codificador da Apple (rápido, 4K a 59,94 em tempo real); no PC, o x264/x265 por qualidade
  if (codec === 'hevc') return plataforma === 'darwin' ? ['-c:v', 'hevc_videotoolbox', '-b:v', `${mbps}M`, '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p'] : ['-c:v', 'libx265', '-preset', 'medium', '-crf', '18', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p'];
  return plataforma === 'darwin' ? ['-c:v', 'h264_videotoolbox', '-b:v', `${mbps}M`, '-profile:v', 'high', '-pix_fmt', 'yuv420p'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p'];
}

/** Quantos MB o arquivo final deve ter. */
const estimarMb = (segundos, codec, alvo) => Math.round(((CODECS[codec].mbps[alvo] * 1000 + AUDIO_KBPS) * segundos) / 8 / 1000);

/** Os quadros da sequência como o ffmpeg quer: 59,94 → 60000/1001. */
function quadrosDoFfmpeg(fps) {
  const base = Math.round(fps);
  return Math.abs(fps - (base * 1000) / 1001) < 0.02 ? `${base * 1000}/1001` : String(base);
}

/**
 * O filtro de um pedaço: o borrão de cada censura (na imagem ORIGINAL, em % dela, no tempo do pedaço),
 * depois caber no quadro sem distorcer, a borda preta e os quadros da sequência.
 */
function filtro({ largura, altura, fps, censuras = [], pixel = 'yuv420p', apoios = [], zoom = 1, textos = [] }) {
  const partes = [];
  let ultimo = '0:v';
  censuras.forEach((c, i) => {
    const [x, y, w, h] = [c.x, c.y, c.w, c.h].map((v) => (Math.max(0, Math.min(100, v)) / 100).toFixed(4));
    partes.push(`[${ultimo}]split[b${i}a][b${i}b]`, `[b${i}b]crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},boxblur=30:5[b${i}c]`, `[b${i}a][b${i}c]overlay=W*${x}:H*${y}:enable='between(t,${c.de.toFixed(3)},${c.ate.toFixed(3)})'[b${i}]`);
    ultimo = `b${i}`;
  });
  const quadros = quadrosDoFfmpeg(fps);
  // o zoom nos pulos: recorta o meio antes de escalar (o borrão já foi aplicado na imagem inteira)
  const perto = zoom > 1 ? `crop=trunc(iw/${zoom}/2)*2:trunc(ih/${zoom}/2)*2,` : '';
  partes.push(`[${ultimo}]${perto}scale=${largura}:${altura}:force_original_aspect_ratio=decrease,pad=${largura}:${altura}:(ow-iw)/2:(oh-ih)/2:black,fps=${quadros},format=${pixel}[${apoios.length || textos.length ? 'f0' : 'v'}]`);
  // os apoios: cada um é a entrada k+1, enche o quadro (recorta o que sobra, não põe borda) e
  // entra por cima do segundo `local` ao `local + dur` do pedaço; o áudio continua o da fala
  const camadas = apoios.length + textos.length;
  apoios.forEach((a, k) => {
    const fim = k === camadas - 1 ? 'v' : `f${k + 1}`;
    partes.push(`[${k + 1}:v]scale=${largura}:${altura}:force_original_aspect_ratio=increase,crop=${largura}:${altura},fps=${quadros},format=${pixel},setpts=PTS-STARTPTS+${a.local.toFixed(3)}/TB[a${k}]`);
    partes.push(`[f${k}][a${k}]overlay=0:0:enable='between(t,${a.local.toFixed(3)},${(a.local + a.dur).toFixed(3)})':eof_action=pass[${fim}]`);
  });
  // os textos da prévia: cada um é uma imagem do quadro inteiro, transparente fora do texto, que
  // entra no segundo certo (o ffmpeg do Mac pode vir sem drawtext). Vêm depois dos apoios
  textos.forEach((x, j) => {
    const k = apoios.length + j;
    const fim = k === camadas - 1 ? 'v' : `f${k + 1}`;
    partes.push(`[${k + 1}:v]scale=${largura}:${altura},format=rgba,setpts=PTS-STARTPTS+${x.local.toFixed(3)}/TB[t${j}]`);
    partes.push(`[f${k}][t${j}]overlay=0:0:enable='between(t,${x.local.toFixed(3)},${(x.local + x.dur).toFixed(3)})':eof_action=pass,format=${pixel}[${fim}]`);
  });
  return partes.join(';');
}

/**
 * Os comandos do ffmpeg de cada pedaço. `entrada(take)` devolve os argumentos de entrada (o arquivo do
 * computador, ou a URL do Drive com o cabeçalho de autorização).
 */
function comandos(segs, { alvo, codec, fps, censurasDe = () => [], apoiosDe = () => [], textosDe = () => [], entrada, pasta, plataforma }) {
  const { largura, altura } = ALVOS[alvo];
  const pixel = codec === 'prores' ? 'yuv422p10le' : 'yuv420p';
  return segs.map((s, k) => {
    const arq = path.join(pasta, `p${String(k).padStart(4, '0')}.${codec === 'prores' ? 'mov' : 'mp4'}`);
    const dur = Math.round((s.ate - s.de) * 1000) / 1000;
    return {
      arq,
      // o -t do pedaço vem ANTES do -i do take, como opção de entrada. Depois do -i, ele vale para o
      // próximo arquivo da linha, e o -t do apoio o substitui: o pedaço com apoio ou texto seguiria até o
      // fim do take, e o vídeo sairia minutos mais longo
      args: ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(s.de), '-t', String(dur), ...entrada(s.take),
        ...apoiosDe(s).flatMap((a) => ['-ss', String(a.srcDe), '-t', String(a.dur), ...entrada(a.fonte)]),
        ...textosDe(s).flatMap((x) => ['-loop', '1', '-t', String(x.dur), '-i', x.png]),
        '-filter_complex', filtro({ largura, altura, fps, censuras: censurasDe(s), pixel, apoios: apoiosDe(s), zoom: s.zoom ? ZOOM : 1, textos: textosDe(s) }), '-map', '[v]', '-map', '0:a?',
        ...argsDoCodec(codec, alvo, { plataforma }), '-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`, '-ar', '48000', '-ac', '2', arq],
    };
  });
}

/** O espaço livre no disco da pasta, em MB. */
function livreMb(pasta) {
  let p = pasta;
  while (!fs.existsSync(p)) p = path.dirname(p);
  const s = fs.statfsSync(p);
  return Math.floor((s.bavail * s.bsize) / 1048576);
}

/**
 * Cabe? Os pedaços e o arquivo final existem juntos até a emenda (depois os pedaços somem): precisa
 * de duas vezes o tamanho estimado, mais 1 GB de folga para o sistema.
 */
function cabe(estimado, livre) {
  const precisa = estimado * 2 + 1024;
  return { cabe: livre >= precisa, precisa, livre };
}

module.exports = { ZOOM, ALVOS, CODECS, AUDIO_KBPS, argsDoCodec, estimarMb, quadrosDoFfmpeg, filtro, comandos, livreMb, cabe };
