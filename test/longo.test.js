'use strict';

// o fuso dos exemplos: tem de vir antes de qualquer data
process.env.TZ = 'America/Sao_Paulo';

/**
 * O editor do episódio longo: a ordem dos takes e as palavras. O que se protege:
 *  - a data de gravação: o nome da câmera (hora LOCAL, UTC−3) vence a data do Drive; o celular
 *    sem data no nome usa a do Drive; data impossível no nome não vale;
 *  - a ordem junta câmera e celular por data, o que não tem data vai para o fim, e a
 *    pré-montagem (vídeo já montado) não entra;
 *  - os silêncios lidos da saída do ffmpeg;
 *  - transcrever: usa o áudio que já está no computador, mede os silêncios, guarda as palavras
 *    fora da base e nunca refaz um take; sem áudio e sem Google, diz o que fazer; um take que
 *    falha não para o episódio.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const longo = require('../src/core/longo');
const falas = require('../src/core/falas');

const take = (nome, extra = {}) => ({ id: nome.replace(/\W/g, ''), nome, pasta: '4. YouTube / 3. Episódio', segundos: 30, ...extra });

test('data de gravação: o nome da câmera (hora local) vence o Drive; o celular usa o Drive', () => {
  assert.deepStrictEqual(longo.dataDeGravacao(take('DJI_20250314014500_0003_D.MP4'), { modificado: '2025-03-14T04:45:11.000Z' }), { em: '2025-03-14T04:45:00.000Z', fonte: 'nome' }, '01:45:00 em UTC−3 = 04:45:00 UTC');
  assert.deepStrictEqual(longo.dataDeGravacao(take('PXL_20250314_101500123.mp4')), { em: '2025-03-14T13:15:00.000Z', fonte: 'nome' });
  assert.deepStrictEqual(longo.dataDeGravacao(take('2025-03-14 10.15.00.mov')), { em: '2025-03-14T13:15:00.000Z', fonte: 'nome' });
  assert.deepStrictEqual(longo.dataDeGravacao(take('IMG_1234.MOV'), { modificado: '2025-03-10T14:14:00.000Z' }), { em: '2025-03-10T14:14:00.000Z', fonte: 'drive' });
  assert.deepStrictEqual(longo.dataDeGravacao(take('IMG_1234.MOV')), { em: null, fonte: null });
  assert.strictEqual(longo.dataDeGravacao(take('DJI_20251314014500_0003_D.MP4'), { modificado: '2025-03-14T04:45:11.000Z' }).fonte, 'drive', 'mês 13 no nome não é data');
  assert.strictEqual(longo.dataDeGravacao(take('DJI_20250231014500_0003_D.MP4'), { modificado: '2025-03-14T04:45:11.000Z' }).fonte, 'drive', '31/02 não vira 03/03 em silêncio');
  assert.strictEqual(longo.dataDeGravacao(take('DJI_20250314254500_0003_D.MP4')).fonte, null, 'hora 25 não é hora');
});

test('a câmera de cada take, pelo nome', () => {
  assert.strictEqual(longo.camera('DJI_20250314014500_0003_D.MP4'), 'DJI');
  assert.strictEqual(longo.camera('IMG_1234.MOV'), 'iPhone');
  assert.strictEqual(longo.camera('PXL_20250314_101500123.mp4'), 'Pixel');
  assert.strictEqual(longo.camera('gemini_generated_video_7b44e818.mp4'), 'IA');
});

function baseCom(takes, itens = []) {
  return {
    canalDrive: { indice: { itens: [...itens, ...takes.map((t) => ({ id: t.id, nome: t.nome, pasta: t.pasta, tipo: 'video', segundos: t.segundos, mb: 10 }))] } },
    canal: { videosCatalogados: takes },
  };
}

test('a ordem: câmera e celular por data; sem data no fim; a pré-montagem não entra', (t) => {
  const takes = [
    take('IMG_1234.MOV'),
    take('DJI_20250314014500_0003_D.MP4'),
    take('a-sem-data.mp4'),
    take('DJI_20250310021900_0001_D.MP4'),
    take('pre-montagem-V3.mp4', { pasta: '4. YouTube / 3. Episódio / 0. Pré-montagem' }),
  ];
  const base = baseCom(takes);
  base.canalDrive.indice.itens.find((i) => i.nome === 'IMG_1234.MOV').modificado = '2025-03-10T14:14:00.000Z';
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  const o = longo.ordem(base, 'V3');
  assert.deepStrictEqual(o.map((x) => x.nome), ['DJI_20250310021900_0001_D.MP4', 'IMG_1234.MOV', 'DJI_20250314014500_0003_D.MP4', 'a-sem-data.mp4']);
  assert.strictEqual(o[1].fonteDaData, 'drive');
  assert.strictEqual(o[3].gravadoEm, null);
  assert.strictEqual(o[0].mb, 10);
});

test('os silêncios saem da saída do ffmpeg (silencedetect)', () => {
  const stderr = `[silencedetect @ 0x1] silence_start: 0.695688
[silencedetect @ 0x1] silence_end: 1.014375 | silence_duration: 0.318688
size=N/A time=00:00:52
[silencedetect @ 0x1] silence_start: -0.01
[silencedetect @ 0x1] silence_end: 2.5 | silence_duration: 2.51
[silencedetect @ 0x1] silence_start: 50.93`;
  assert.deepStrictEqual(longo.lerSilencios(stderr), [{ de: 0.696, ate: 1.014 }, { de: 0, ate: 2.5 }], 'começo negativo vira 0; silêncio sem fim (o arquivo acabou) não entra');
});

function preparar(t) {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-longo-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-proj-'));
  fs.mkdirSync(path.join(proj, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'package.json'), '{}');
  fs.writeFileSync(path.join(proj, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  const chamadas = [];
  const rodar = async (args, o = {}) => {
    chamadas.push(args.map((a) => path.basename(String(a))).join(' '));
    if (args.includes('loudnorm=print_format=json')) return { saida: '', erros: '{\n\t"input_i" : "-42.30",\n\t"input_tp" : "-20.1"\n}' };
    if (args.some((x) => String(x).startsWith('silencedetect='))) { chamadas.limite = args.find((x) => String(x).startsWith('silencedetect=')); return { saida: '', erros: '[s] silence_start: 1.2\n[s] silence_end: 2.0 | silence_duration: 0.8' }; }
    if (String(args[0]).endsWith('transcrever-palavras.mjs')) fs.writeFileSync(args[2], JSON.stringify({ modelo: 'medium', palavras: [{ de: 0, ate: 0.5, texto: 'Olá', certeza: 0.9 }, { de: 2, ate: 2.4, texto: 'galera', certeza: 0.95 }] }));
    return '';
  };
  t.after(() => { fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true }); });
  return { dados, base: { projetoRemotion: proj }, chamadas, rodar };
}

test('transcrever um take: usa o áudio que já está aqui, mede o silêncio, guarda fora da base, nunca refaz', async (t) => {
  const { dados, base, chamadas, rodar } = preparar(t);
  const tk = take('DJI_20250314014500_0003_D.MP4');
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  fs.writeFileSync(falas.arquivoDoAudio(dados, tk.id), 'aac');
  const r = await longo.transcreverTake(base, tk, { diretorioDados: dados, rodar, em: '2026-11-08T10:00:00Z', extrair: () => { throw new Error('não devia baixar'); } });
  assert.deepStrictEqual(r.palavras.map((p) => p.texto), ['Olá', 'galera']);
  assert.deepStrictEqual(r.silencios, [{ de: 1.2, ate: 2 }]);
  assert.strictEqual(r.modelo, 'medium');
  assert.ok(fs.existsSync(longo.arquivoDasPalavras(dados, tk.id)), 'em falas/<id>.palavras.json, ao lado da fala');
  assert.strictEqual(chamadas.length, 4, 'wav, loudness, silêncio e whisper');
  assert.strictEqual(chamadas.limite, 'silencedetect=noise=-60dB:d=0.25', 'take baixo (−42,3 LUFS): o limite desce para −60 dB');
  assert.strictEqual(r.silencioDb, -60);
  assert.strictEqual(r.lufs, -42.3);
  assert.strictEqual(longo.palavrasDoTake(dados, tk.id).palavras.length, 2);
  const outra = await longo.transcreverTake(base, tk, { diretorioDados: dados, rodar });
  assert.strictEqual(outra.jaTinha, true);
  assert.strictEqual(chamadas.length, 4, 'o segundo pedido não roda nada');
});

test('sem o áudio aqui e sem Google: diz o que fazer; com Google, traz só o áudio do Drive', async (t) => {
  const { dados, base, rodar } = preparar(t);
  const tk = take('IMG_1234.MOV');
  await assert.rejects(longo.transcreverTake(base, tk, { diretorioDados: dados, rodar }), /não está neste computador — conecte o Google/);
  let pediu = null;
  const extrair = async ({ destino }) => { pediu = destino; fs.writeFileSync(destino, 'aac'); return { baixados: 3 }; };
  const r = await longo.transcreverTake(base, tk, { diretorioDados: dados, rodar, token: () => 'tk', leitor: () => () => null, extrair });
  assert.strictEqual(pediu, falas.arquivoDoAudio(dados, tk.id), 'o áudio fica guardado onde a fala guarda');
  assert.strictEqual(r.palavras.length, 2);
});

test('o episódio: um take que falha não para os outros', async (t) => {
  const { dados, base, rodar } = preparar(t);
  const takes = [take('DJI_20250310021900_0001_D.MP4'), take('IMG_1234.MOV')];
  Object.assign(base, baseCom(takes));
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  fs.writeFileSync(falas.arquivoDoAudio(dados, takes[0].id), 'aac');
  const r = await longo.transcreverEpisodio(base, 'V3', { diretorioDados: dados, rodar });
  assert.strictEqual(r.feitos.length, 1);
  assert.deepStrictEqual(r.falhas.map((f) => f.nome), ['IMG_1234.MOV']);
  assert.strictEqual(longo.ordem(base, 'V3', { diretorioDados: dados })[0].palavras, 2, 'a ordem diz quantas palavras cada take já tem');
});

// ── a revisão ──

function episodioPronto(t) {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-rev-'));
  t.after(() => fs.rmSync(dados, { recursive: true, force: true }));
  const takes = [take('DJI_20250310021900_0001_D.MP4', { segundos: 10 }), take('DJI_20250310022800_0002_D.MP4', { segundos: 10 })];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  const pal = (frase, de = 1) => frase.split(' ').map((texto, i) => ({ de: de + i * 0.4, ate: de + (i + 1) * 0.4, texto, certeza: 0.9 }));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[0].id), JSON.stringify({ palavras: pal('Hoje eu vou mostrar tipo o vaso.'), silencios: [{ de: 0, ate: 1 }, { de: 3.8, ate: 10 }] }));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[1].id), JSON.stringify({ palavras: pal('Hoje eu vou mostrar o vaso de PETG.'), silencios: [] }));
  return { dados, base: baseCom(takes), takes };
}

test('revisão: a edição é a proposta com o que foi desfeito por cima; voltar ao proposto apaga a troca', (t) => {
  const { dados, base } = episodioPronto(t);
  const ed = longo.edicao(base, 'V3', { diretorioDados: dados });
  assert.deepStrictEqual(ed.takes.map((x) => x.palavras.length), [7, 8], 'as palavras vêm junto, para a tela desenhar');
  const retake = ed.cortes.find((c) => c.motivo === 'retake');
  assert.ok(retake && retake.ligado, 'o take 1 é refeito no take 2');
  assert.strictEqual(longo.alternar(base, 'V3', retake.id, { diretorioDados: dados }), false, 'um clique desfaz');
  const depois = longo.edicao(base, 'V3', { diretorioDados: dados });
  assert.strictEqual(depois.cortes.find((c) => c.id === retake.id).ligado, false);
  assert.ok(depois.fica > ed.fica, 'desfeito, o tempo volta');
  assert.strictEqual(longo.alternar(base, 'V3', retake.id, { diretorioDados: dados }), true, 'outro clique liga de novo');
  assert.deepStrictEqual(base.canal.longos.V3.trocados, {}, 'de volta ao proposto, não sobra troca guardada');
  assert.throws(() => longo.alternar(base, 'V3', 'nao@existe', { diretorioDados: dados }), /não está mais na proposta/);
});

test('revisão: filtros por motivo, opções guardadas e "tipo" ligado pelo filtro', (t) => {
  const { dados, base } = episodioPronto(t);
  assert.strictEqual(longo.alternarMotivo(base, 'V3', 'sugestao', true, { diretorioDados: dados }), 1);
  assert.strictEqual(longo.edicao(base, 'V3', { diretorioDados: dados }).cortes.find((c) => c.motivo === 'sugestao').ligado, true);
  longo.alternarMotivo(base, 'V3', 'sugestao', false, { diretorioDados: dados });
  assert.deepStrictEqual(base.canal.longos.V3.trocados, {}, 'desligar de volta ao proposto não guarda nada');
  longo.ajustar(base, 'V3', { pausa: 5, respiro: 0.3 });
  const ed = longo.edicao(base, 'V3', { diretorioDados: dados });
  assert.deepStrictEqual([ed.opcoes.pausa, ed.opcoes.respiro], [5, 0.3]);
  assert.ok(ed.cortes.filter((c) => c.motivo === 'pausa').every((c) => c.segundos >= 5 - 0.3 - 0.001), 'só as pausas de 5 s ou mais');
  longo.ajustar(base, 'V3', { sugestoes: true });
  assert.strictEqual(longo.edicao(base, 'V3', { diretorioDados: dados }).cortes.find((c) => c.motivo === 'sugestao').ligado, true, '"tipo"/"né" ligados pela opção');
  assert.throws(() => longo.ajustar(base, 'V3', { pausa: -1 }), /entre 0 e 10/);
  assert.throws(() => longo.ajustar(base, 'V3', { respiro: 'x' }), /entre 0 e 10/);
});

test('revisão: aprovar vale para AQUELES cortes; mudou depois, a aprovação cai e a tela avisa', (t) => {
  const { dados, base } = episodioPronto(t);
  const a = longo.aprovar(base, 'V3', { diretorioDados: dados, em: '2026-11-08T12:00:00Z' });
  assert.strictEqual(a.em, '2026-11-08T12:00:00Z');
  assert.ok(longo.edicao(base, 'V3', { diretorioDados: dados }).aprovado);
  const c = longo.edicao(base, 'V3', { diretorioDados: dados }).cortes[0];
  longo.alternar(base, 'V3', c.id, { diretorioDados: dados });
  const ed = longo.edicao(base, 'V3', { diretorioDados: dados });
  assert.strictEqual(ed.aprovado, null);
  assert.strictEqual(ed.aprovadoAntes, '2026-11-08T12:00:00Z');
});

test('revisão: aprovar com a tela atrasada é recusado, e nada é gravado', (t) => {
  const { dados, base } = episodioPronto(t);
  const { vista } = longo.edicao(base, 'V3', { diretorioDados: dados });
  const c = longo.edicao(base, 'V3', { diretorioDados: dados }).cortes[0];
  longo.alternar(base, 'V3', c.id, { diretorioDados: dados });
  assert.throws(() => longo.aprovar(base, 'V3', { diretorioDados: dados, vista }), /olhe de novo/);
  assert.strictEqual(longo.edicao(base, 'V3', { diretorioDados: dados }).aprovado, null);
  assert.ok(longo.aprovar(base, 'V3', { diretorioDados: dados, vista: longo.edicao(base, 'V3', { diretorioDados: dados }).vista }));
});

test('revisão: sem nenhuma palavra não dá para aprovar', (t) => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-rev-'));
  t.after(() => fs.rmSync(dados, { recursive: true, force: true }));
  const takes = [take('IMG_1234.MOV')];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  assert.throws(() => longo.aprovar(baseCom(takes), 'V3', { diretorioDados: dados }), /transcreva antes/);
});

test('revisão: take transcrito sem fala é "sem fala" (entra inteiro), não "ainda sem palavras"', (t) => {
  const { dados, base, takes } = episodioPronto(t);
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[1].id), JSON.stringify({ palavras: [], silencios: [] }));
  const ed = longo.edicao(base, 'V3', { diretorioDados: dados });
  assert.deepStrictEqual(ed.takes.map((x) => [x.transcrito, x.semFala]), [[true, false], [true, true]]);
  assert.strictEqual(ed.semPalavras.length, 0, 'transcrito sem fala não conta como falta transcrever');
});

test('medir de novo os silêncios: só os takes antigos (sem o limite guardado), sem refazer o whisper', async (t) => {
  const { dados, base, chamadas, rodar } = preparar(t);
  const takes = [take('DJI_20250310021900_0001_D.MP4'), take('DJI_20250310022800_0002_D.MP4')];
  Object.assign(base, baseCom(takes));
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  for (const tk of takes) fs.writeFileSync(falas.arquivoDoAudio(dados, tk.id), 'aac');
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[0].id), JSON.stringify({ palavras: [{ de: 0, ate: 1, texto: 'oi' }], silencios: [{ de: 0, ate: 12 }] }));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[1].id), JSON.stringify({ palavras: [], silencios: [], silencioDb: -40 }));
  assert.strictEqual(await longo.remedirSilencios(base, 'V3', { diretorioDados: dados, rodar }), 1, 'o que já tem o limite novo fica');
  const p = longo.palavrasDoTake(dados, takes[0].id);
  assert.deepStrictEqual([p.silencioDb, p.lufs, p.silencios], [-60, -42.3, [{ de: 1.2, ate: 2 }]]);
  assert.deepStrictEqual(p.palavras, [{ de: 0, ate: 1, texto: 'oi' }], 'as palavras não mudam');
  assert.ok(!chamadas.some((c) => c.includes('transcrever-palavras')), 'nada de whisper');
});

// ── a ordem pelo roteiro ──

function comRoteiro(t) {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-rot-'));
  t.after(() => fs.rmSync(dados, { recursive: true, force: true }));
  // gravados fora de ordem: o fim (cena 2) às 01:00, a abertura (cena 1) às 02:00, e um b-roll às 02:05
  const takes = [take('DJI_20250314010000_0001_D.MP4'), take('DJI_20250314020000_0002_D.MP4'), take('DJI_20250314020500_0003_D.MP4')];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  const fala = (txt) => ({ palavras: txt.split(' ').map((texto, i) => ({ de: i * 0.4, ate: i * 0.4 + 0.4, texto })), silencios: [] });
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[0].id), JSON.stringify(fala('então é isso galera a marcenaria já se pagou e até o próximo vídeo')));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[1].id), JSON.stringify(fala('esse banco saiu da minha marcenaria e foi parar na mão de uma pessoa')));
  fs.writeFileSync(longo.arquivoDasPalavras(dados, takes[2].id), JSON.stringify(fala('barulho')));
  const base = baseCom(takes);
  base.canal.roteiros = { r1: { episodio: 'V3', cenas: [{ n: 1, titulo: 'ABERTURA', fala: 'Esse banco aqui saiu da minha marcenaria e foi parar na mão de uma pessoa que eu nem conheço' }, { n: 2, titulo: 'FECHAMENTO', fala: 'Então é isso: a marcenaria já se pagou. Até o próximo vídeo' }] } };
  return { dados, base, takes };
}

test('ordem pelo roteiro: as cenas mandam; dentro da cena, a gravação; o b-roll vai com o take anterior', (t) => {
  const { dados, base, takes } = comRoteiro(t);
  assert.deepStrictEqual(longo.ordem(base, 'V3', { diretorioDados: dados }).map((x) => x.id), takes.map((x) => x.id), 'sem escolher, é a gravação');
  const o = longo.ordem(base, 'V3', { diretorioDados: dados, pelo: 'roteiro' });
  assert.deepStrictEqual(o.map((x) => x.id), [takes[1].id, takes[2].id, takes[0].id], 'abertura (com o b-roll gravado depois dela) antes do fechamento');
  assert.deepStrictEqual(o.map((x) => x.cena?.n ?? null), [1, null, 2]);
  longo.ajustar(base, 'V3', { ordem: 'roteiro' });
  assert.strictEqual(longo.edicao(base, 'V3', { diretorioDados: dados }).takes[0].cena.titulo, 'ABERTURA', 'a escolha fica guardada e a edição segue');
  assert.throws(() => longo.ajustar(base, 'V3', { ordem: 'alfabetica' }), /gravacao" ou "roteiro/);
  const cenas = base.canal.roteiros.r1.cenas;
  assert.strictEqual(longo.cenaDoTexto('o banco saiu quebrado ontem depois testei outro modelo diferente agora cedo', cenas), null, '1 par em comum entre 10 (10%) não é a cena');
  assert.throws(() => longo.ajustar(baseCom(takes), 'V3', { ordem: 'roteiro' }), /não tem roteiro/);
});

test('o agente das cenas: o que ele decide vence a conta por palavras; resposta errada não passa', async (t) => {
  const { dados, base, takes } = comRoteiro(t);
  const resposta = (lista) => async ({ stdin }) => {
    assert.match(stdin, /"roteiro":\[\{"n":1,"titulo":"ABERTURA"/);
    return { ok: true, texto: `\`\`\`json\n${JSON.stringify({ takes: lista })}\n\`\`\`` };
  };
  // o agente diz o contrário das palavras: o take 1 é a abertura
  const cenas = await longo.cenasPorIA(base, 'V3', { diretorioDados: dados, bin: '/claude', chamar: resposta([{ id: takes[0].id, cena: 1, motivo: 'abre' }, { id: takes[1].id, cena: 2, motivo: 'fecha' }, { id: takes[2].id, cena: null }]) });
  assert.deepStrictEqual(cenas[takes[0].id], { n: 1, titulo: 'ABERTURA', motivo: 'abre' });
  assert.strictEqual(base.canal.longos.V3.ordem, 'roteiro');
  // de volta à ordem da gravação, a edição ainda sabe que as cenas existem: a tela não chama o agente outra vez
  longo.ajustar(base, 'V3', { ordem: 'gravacao' });
  assert.strictEqual(longo.edicao(base, 'V3', { diretorioDados: dados }).temCenas, true);
  longo.ajustar(base, 'V3', { ordem: 'roteiro' });
  assert.deepStrictEqual(longo.ordem(base, 'V3', { diretorioDados: dados }).map((x) => x.id), [takes[0].id, takes[1].id, takes[2].id]);
  await assert.rejects(longo.cenasPorIA(base, 'V3', { diretorioDados: dados, bin: '/claude', chamar: resposta([{ id: takes[0].id, cena: 9 }]) }), /cena que não existe/);
  await assert.rejects(longo.cenasPorIA(base, 'V3', { diretorioDados: dados, bin: '/claude', chamar: resposta([{ id: takes[0].id, cena: 1 }]) }), /não disse a cena/);
  await assert.rejects(longo.cenasPorIA(base, 'V3', { diretorioDados: dados, bin: null }), /Claude Code/);
});

test('o take vazio (0 s: o botão apertado duas vezes) não entra na edição', (t) => {
  const takes = [take('DJI_20250407060000_0004_D.MP4', { segundos: 0 }), take('DJI_20250407060030_0005_D.MP4', { segundos: 16 })];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  assert.deepStrictEqual(longo.ordem(baseCom(takes), 'V11').map((x) => x.nome), ['DJI_20250407060030_0005_D.MP4']);
});
