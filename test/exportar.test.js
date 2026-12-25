'use strict';

/**
 * O pré-pronto em alta para o CapCut. O que se protege:
 *  - o ffmpeg só serve se tiver os filtros (pad, overlay, boxblur, fps, scale): o do Remotion não tem
 *    e não pode ser escolhido; a ordem de busca começa no que quem desenvolve aponta;
 *  - o filtro: o borrão de cada censura na imagem original, no tempo do pedaço; caber sem distorcer,
 *    borda preta e os quadros da sequência (59,94 = 60000/1001);
 *  - o codificador: no Mac o da Apple por taxa, no PC o x264 por qualidade; ProRes em 10 bits;
 *  - o tamanho estimado e o disco: precisa de duas vezes o arquivo + 1 GB;
 *  - a exportação: só da edição aprovada; recusa se não cabe; censura o que a privacidade achar;
 *    usa o bruto do computador quando existe e o Drive quando não; os quadros e os pedaços somem.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ffmpeg = require('../src/core/ffmpeg');
const exportar = require('../src/core/exportar');

const FILTROS_COMPLETO = ' T.. pad  V->V  Pad\n T.. overlay VV->V Overlay\n T.. boxblur V->V Blur\n ... fps V->V Fps\n T.. scale V->V Scale\n';
const FILTROS_ENXUTO = ' T.. scale V->V Scale\n T.. crop V->V Crop\n';

test('o ffmpeg completo: o enxuto não serve; a busca começa no que quem desenvolve aponta', () => {
  assert.deepStrictEqual(ffmpeg.filtrosQueFaltam(FILTROS_ENXUTO), ['pad', 'overlay', 'boxblur', 'fps']);
  assert.deepStrictEqual(ffmpeg.filtrosQueFaltam(FILTROS_COMPLETO), []);
  const lista = ffmpeg.candidatos({ env: { MOVIEIA_FFMPEG: '/meu/ffmpeg', PATH: '/x/bin' }, plataforma: 'darwin', diretorioDados: '/dados' });
  assert.deepStrictEqual(lista.slice(0, 4), ['/meu/ffmpeg', path.join('/dados', 'ferramentas', 'ffmpeg'), '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']);
  assert.ok(ffmpeg.candidatos({ env: { LOCALAPPDATA: 'C:\\L' }, plataforma: 'win32' }).some((c) => c.endsWith('ffmpeg.exe')));
  const achado = ffmpeg.acharFfmpeg({ sempre: true, env: { PATH: '' }, plataforma: 'darwin', existe: () => true, perguntar: (b) => (b === '/usr/local/bin/ffmpeg' ? FILTROS_COMPLETO : FILTROS_ENXUTO) });
  assert.strictEqual(achado, '/usr/local/bin/ffmpeg', 'o Homebrew enxuto é pulado; vale o primeiro completo');
  assert.strictEqual(ffmpeg.acharFfmpeg({ sempre: true, env: { PATH: '' }, plataforma: 'darwin', existe: () => true, perguntar: () => FILTROS_ENXUTO }), null);
  assert.match(ffmpeg.comoInstalar('win32'), /winget install ffmpeg/);
});

test('o filtro: borrão na imagem original e no tempo do pedaço; caber, borda e os quadros da sequência', () => {
  const f = exportar.filtro({ largura: 3840, altura: 2160, fps: 59.94, censuras: [{ de: 1, ate: 5, x: 10, y: 20, w: 30, h: 15 }] });
  assert.strictEqual(f, "[0:v]split[b0a][b0b];[b0b]crop=iw*0.3000:ih*0.1500:iw*0.1000:ih*0.2000,boxblur=30:5[b0c];[b0a][b0c]overlay=W*0.1000:H*0.2000:enable='between(t,1.000,5.000)'[b0];[b0]scale=3840:2160:force_original_aspect_ratio=decrease,pad=3840:2160:(ow-iw)/2:(oh-ih)/2:black,fps=60000/1001,format=yuv420p[v]");
  assert.strictEqual(exportar.filtro({ largura: 2560, altura: 1440, fps: 30 }), '[0:v]scale=2560:1440:force_original_aspect_ratio=decrease,pad=2560:1440:(ow-iw)/2:(oh-ih)/2:black,fps=30,format=yuv420p[v]');
  assert.strictEqual(exportar.quadrosDoFfmpeg(29.97), '30000/1001');
  assert.match(exportar.filtro({ largura: 100, altura: 100, fps: 30, censuras: [{ de: 0, ate: 1, x: -5, y: 98, w: 200, h: 1 }] }), /crop=iw\*1\.0000:ih\*0\.0100:iw\*0\.0000:ih\*0\.9800/, 'caixa presa dentro da imagem');
});

test('o codificador: o da Apple por taxa no Mac, x264/x265 por qualidade no PC, ProRes em 10 bits', () => {
  assert.deepStrictEqual(exportar.argsDoCodec('h264', '4k', { plataforma: 'darwin' }).slice(0, 4), ['-c:v', 'h264_videotoolbox', '-b:v', '80M']);
  assert.deepStrictEqual(exportar.argsDoCodec('h264', '4k', { plataforma: 'win32' }).slice(0, 2), ['-c:v', 'libx264']);
  assert.ok(exportar.argsDoCodec('hevc', '2k', { plataforma: 'darwin' }).includes('hvc1'), 'HEVC com a etiqueta que o Mac e o CapCut leem');
  assert.ok(exportar.argsDoCodec('prores', '4k').includes('yuv422p10le'));
});

test('o tamanho e o disco: duas vezes o arquivo + 1 GB', () => {
  assert.strictEqual(exportar.estimarMb(556, 'h264', '4k'), 5582, '9:16 em H.264 4K ≈ 5,5 GB');
  assert.ok(exportar.estimarMb(556, 'hevc', '2k') < 2000);
  assert.deepStrictEqual(exportar.cabe(5000, 12000), { cabe: true, precisa: 11024, livre: 12000 });
  assert.strictEqual(exportar.cabe(5000, 11000).cabe, false);
});

test('a exportação: aprovada, no disco, com censura, do bruto local ou do Drive, sem deixar rastro', async (t) => {
  const longo = require('../src/core/longo');
  const falas = require('../src/core/falas');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-exp-'));
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-ep-'));
  t.after(() => { fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(pasta, { recursive: true, force: true }); });
  const takes = [{ id: 'tA', nome: 'DJI_20250310021900_0001_D.MP4', pasta: '4. YouTube / 3. Ep', segundos: 10 }, { id: 'tB', nome: 'IMG_1234.MOV', pasta: '4. YouTube / 3. Ep', segundos: 5 }];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  const fala = (txt) => JSON.stringify({ palavras: txt.split(' ').map((texto, i) => ({ de: 0.5 + i * 0.4, ate: 0.9 + i * 0.4, texto })), silencios: [] });
  fs.writeFileSync(longo.arquivoDasPalavras(dados, 'tA'), fala('Hoje eu vou mostrar o vaso de PETG agora'));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, 'tB'), fala('olha a etiqueta do pedido aqui galera'));
  fs.writeFileSync(longo.arquivoDoVideo(dados, 'tA'), JSON.stringify({ largura: 3840, altura: 2160, fps: 59.94, segundos: 10 }));
  fs.writeFileSync(longo.arquivoDoVideo(dados, 'tB'), JSON.stringify({ largura: 2160, altura: 3840, fps: 60, segundos: 5 }));
  fs.mkdirSync(path.join(pasta, 'brutos'), { recursive: true });
  fs.writeFileSync(path.join(pasta, 'brutos', 'DJI_20250310021900_0001_D.MP4'), 'bruto'); // só o DJI está no computador
  const base = { canalDrive: { indice: { itens: [{ id: 'tA', mb: 10 }, { id: 'tB', mb: 5 }] } } };
  const chamadas = [];
  const quadrosNoRender = [];
  const rodar = async (_bin, args) => {
    chamadas.push(args);
    const saida = args[args.length - 1];
    // durante o render (horas no 4K), os quadros da privacidade já não podem estar no disco
    if (args.includes('-filter_complex')) quadrosNoRender.push(...fs.readdirSync(path.dirname(saida)).filter((f) => f.startsWith('q-')));
    fs.writeFileSync(saida, 'x'.repeat(2 * 1048576));
    return '';
  };
  const detectar = async (quadros) => quadros.map((q) => ({ t: q.t, dados: q.k === 1 && q.local < 1 ? [{ o_que: 'pedido', x: 10, y: 10, w: 20, h: 10 }] : [] }));
  const opc = { diretorioDados: dados, pasta, bin: '/ff', rodar, detectar, token: async () => 'TOKEN', livre: 100000, plataforma: 'darwin' };
  await assert.rejects(longo.exportarPrePronto(base, 'V3', opc), /aprove a edição antes/);
  // a prévia: sai sem aprovar, com o nome dizendo que não é para publicar, e os textos queimados
  longo.ajustar(base, 'V3', {}); // cria o episódio na base
  base.canal.longos.V3.textos = [{ id: 'x1', tipo: 'destaque', texto: 'vaso de PETG', ancora: { take: 'tA', t: 2 }, de: 0, ate: 3 }];
  const pngs = [];
  const p = await longo.exportarPrePronto(base, 'V3', { ...opc, alvo: '1080', previa: true, textoPng: async (texto, tipo, l, a, dir) => { pngs.push([texto, tipo, l, a]); return path.join(dir, 'x1.png'); } });
  assert.strictEqual(path.basename(p.arquivo), 'V3 — prévia, não publicar (1080p).mp4');
  assert.deepStrictEqual(pngs, [['vaso de PETG', 'destaque', 1920, 1080]]);
  assert.ok(chamadas.some((a) => a.includes('-filter_complex') && a.includes('-loop') && a[a.indexOf('-filter_complex') + 1].includes('[t0]')), 'o texto entra no pedaço do DJI');
  assert.ok(!longo.edicao(base, 'V3', { diretorioDados: dados }).aprovado, 'a prévia não aprova');
  delete base.canal.longos.V3.textos;
  chamadas.length = 0;
  longo.aprovar(base, 'V3', { diretorioDados: dados });
  await assert.rejects(longo.exportarPrePronto(base, 'V3', { ...opc, livre: 500 }), /não cabe: o H\.264 em 4K/);
  await assert.rejects(longo.exportarPrePronto(base, 'V3', { ...opc, bin: null }), /precisa do ffmpeg completo/);
  const r = await longo.exportarPrePronto(base, 'V3', opc);
  assert.strictEqual(path.basename(r.arquivo), 'V3 pré-pronto 4K H.264.mp4');
  assert.strictEqual(r.censuras, 1);
  assert.deepStrictEqual(r.momentos.map((m) => [m.take, m.o_que]), [['IMG_1234.MOV', ['pedido']]]);
  const pedacos = chamadas.filter((a) => a.includes('-filter_complex'));
  assert.strictEqual(pedacos.length, 2);
  assert.ok(pedacos[0].includes(path.join(pasta, 'brutos', 'DJI_20250310021900_0001_D.MP4')), 'o DJI vem do computador');
  assert.ok(pedacos[1].some((a) => /googleapis\.com\/drive\/v3\/files\/tB/.test(a)) && pedacos[1].includes('Authorization: Bearer TOKEN\r\n'), 'o iPhone vem do Drive');
  assert.match(pedacos[1][pedacos[1].indexOf('-filter_complex') + 1], /boxblur.*pad=3840:2160/, 'o vertical com borda e o borrão do pedido');
  assert.doesNotMatch(pedacos[0][pedacos[0].indexOf('-filter_complex') + 1], /boxblur/, 'o DJI sem nada a borrar');
  assert.ok(fs.existsSync(r.arquivo));
  assert.deepStrictEqual(quadrosNoRender, [], 'os quadros com dado somem antes de começar o render');
  assert.deepStrictEqual(fs.readdirSync(pasta).filter((f) => f.startsWith('.exportando')), [], 'os pedaços e os quadros somem');
});

test('os apoios: entram por cima no segundo certo do pedaço, enchendo o quadro; o áudio é o da fala', () => {
  const f = exportar.filtro({ largura: 3840, altura: 2160, fps: 59.94, apoios: [{ local: 2, dur: 3 }] });
  assert.match(f, /format=yuv420p\[f0\];\[1:v\]scale=3840:2160:force_original_aspect_ratio=increase,crop=3840:2160,fps=60000\/1001,format=yuv420p,setpts=PTS-STARTPTS\+2\.000\/TB\[a0\];\[f0\]\[a0\]overlay=0:0:enable='between\(t,2\.000,5\.000\)':eof_action=pass\[v\]$/);
  const [c] = exportar.comandos([{ take: 'T', de: 10, ate: 20 }], { alvo: '4k', codec: 'h264', fps: 59.94, apoiosDe: () => [{ fonte: 'M', local: 2, dur: 3, srcDe: 4 }], entrada: (id) => ['-i', `entrada-${id}`], pasta: '/p', plataforma: 'darwin' });
  const i = c.args.indexOf('entrada-M');
  assert.deepStrictEqual(c.args.slice(i - 5, i + 1), ['-ss', '4', '-t', '3', '-i', 'entrada-M'], 'o apoio entra do segundo dele, só a duração que cobre');
  assert.deepStrictEqual(c.args.slice(c.args.indexOf('-map'), c.args.indexOf('-map') + 4), ['-map', '[v]', '-map', '0:a?'], 'o som é só o da fala');
});

test('o zoom nos pulos: o pedaço marcado recorta o meio antes de escalar; o outro não', () => {
  assert.match(exportar.filtro({ largura: 3840, altura: 2160, fps: 30, zoom: 1.12 }), /^\[0:v\]crop=trunc\(iw\/1\.12\/2\)\*2:trunc\(ih\/1\.12\/2\)\*2,scale=3840:2160/);
  const [com, sem] = exportar.comandos([{ take: 'T', de: 0, ate: 2, zoom: true }, { take: 'T', de: 3, ate: 5 }], { alvo: '4k', codec: 'h264', fps: 30, entrada: () => ['-i', 'x'], pasta: '/p', plataforma: 'darwin' });
  assert.match(com.args.join(' '), /crop=trunc\(iw\/1\.12/);
  assert.doesNotMatch(sem.args.join(' '), /crop=/);
});

test('os textos da prévia: a imagem entra depois dos apoios, no segundo certo, e o resultado volta ao formato do vídeo', () => {
  const f = exportar.filtro({ largura: 1920, altura: 1080, fps: 30, apoios: [{ local: 0, dur: 2 }], textos: [{ local: 1, dur: 3 }] });
  assert.match(f, /\[f0\]\[a0\]overlay=.*\[f1\];\[2:v\]scale=1920:1080,format=rgba,setpts=PTS-STARTPTS\+1\.000\/TB\[t0\];\[f1\]\[t0\]overlay=0:0:enable='between\(t,1\.000,4\.000\)':eof_action=pass,format=yuv420p\[v\]$/);
  const [c] = exportar.comandos([{ take: 'T', de: 0, ate: 5 }], { alvo: '1080', codec: 'h264', fps: 30, textosDe: () => [{ png: '/t.png', local: 1, dur: 3 }], entrada: () => ['-i', 'x'], pasta: '/p', plataforma: 'darwin' });
  const i = c.args.indexOf('/t.png');
  assert.deepStrictEqual(c.args.slice(i - 5, i + 1), ['-loop', '1', '-t', '3', '-i', '/t.png']);
});

test('o pedaço sai com a duração dele, com e sem apoio e texto — no ffmpeg de verdade', (t) => {
  // o defeito que isto evita: o -t do pedaço era tomado pelo do apoio, e o vídeo saía minutos mais longo
  const { execFileSync } = require('node:child_process');
  const ff = require('../src/core/ffmpeg').acharFfmpeg({ sempre: true });
  if (!ff) return t.skip('sem ffmpeg completo neste computador');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-dur-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const take = path.join(pasta, 'take.mp4');
  const apoio = path.join(pasta, 'apoio.mp4');
  const png = path.join(pasta, 'texto.png');
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=duration=12', '-shortest', take]);
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=30:duration=8', apoio]);
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=white@0.0:size=320x180,format=rgba', '-frames:v', '1', png]);
  const casos = { sem: [[], []], apoio: [[{ fonte: 'A', local: 0.5, dur: 1, srcDe: 2 }], []], texto: [[], [{ png, local: 1, dur: 1.5 }]] };
  for (const [nome, [ap, tx]] of Object.entries(casos)) {
    const [c] = exportar.comandos([{ take: 'T', de: 2, ate: 5 }], { alvo: '1080', codec: 'h264', fps: 30, apoiosDe: () => ap, textosDe: () => tx, entrada: (id) => ['-i', id === 'T' ? take : apoio], pasta, plataforma: 'linux' });
    execFileSync(ff, c.args.map((a) => (a === c.arq ? path.join(pasta, `saida-${nome}.mp4`) : a)));
    const d = Number(execFileSync(ff.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(pasta, `saida-${nome}.mp4`)]).toString());
    assert.ok(Math.abs(d - 3) < 0.15, `${nome}: o pedaço de 3 s saiu com ${d} s`);
  }
});
