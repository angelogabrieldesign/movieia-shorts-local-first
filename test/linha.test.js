'use strict';

/**
 * A timeline do episódio longo. O que se protege:
 *  - a lâmina parte o pedaço no ponto, com 0,2 s de cada lado no mínimo, e os dois lados somam o todo;
 *  - as bordas não passam do arquivo nem deixam o pedaço com menos de 0,2 s;
 *  - mover leva o pedaço para a posição, apagar tira, e a timeline não fica vazia;
 *  - as posições e o "o que toca neste segundo" (para a lâmina e o vídeo de cima);
 *  - no app: a primeira mexida nasce da proposta; a proposta não reescreve mais o que foi feito à mão;
 *    a conta, a aprovação e o XML seguem a lista; o ⌘Z volta (até a proposta); "voltar à proposta".
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const linha = require('../src/core/linha');

const L = () => linha.materializar([{ take: 'a', de: 0, ate: 10 }, { take: 'b', de: 2, ate: 6 }]);

test('a lâmina parte no ponto, com 0,2 s de cada lado; os dois lados somam o todo', () => {
  const l = L();
  const c = linha.cortar(l, l[0].id, 4);
  assert.deepStrictEqual(c.map((p) => [p.take, p.de, p.ate]), [['a', 0, 4], ['a', 4, 10], ['b', 2, 6]]);
  assert.notStrictEqual(c[0].id, c[1].id);
  assert.strictEqual(c[0].id, l[0].id, 'o lado esquerdo continua sendo o mesmo pedaço');
  assert.throws(() => linha.cortar(l, l[0].id, 0.1), /0,2 s das bordas/);
  assert.throws(() => linha.cortar(l, l[0].id, 9.9), /0,2 s das bordas/);
  assert.throws(() => linha.cortar(l, 'nao', 4), /não está mais na timeline/);
});

test('as bordas: não passam do arquivo e o pedaço fica com pelo menos 0,2 s', () => {
  const l = L();
  assert.deepStrictEqual(linha.aparar(l, l[1].id, { de: 1, ate: 9 }, 8).map((p) => [p.de, p.ate])[1], [1, 8], 'o fim para na duração do arquivo');
  assert.deepStrictEqual(linha.aparar(l, l[1].id, { de: -3 }).map((p) => p.de)[1], 0, 'o começo para no zero');
  assert.throws(() => linha.aparar(l, l[1].id, { de: 5.9 }), /pelo menos 0,2 s/);
  assert.deepStrictEqual(l[1].de, 2, 'a lista de antes não muda (o ⌘Z depende disso)');
});

test('mover, apagar, as posições e o que toca em cada segundo', () => {
  const l = L();
  assert.deepStrictEqual(linha.mover(l, l[1].id, 0).map((p) => p.take), ['b', 'a']);
  assert.deepStrictEqual(linha.apagar(l, l[0].id).map((p) => p.take), ['b']);
  assert.throws(() => linha.apagar([l[0]], l[0].id), /pelo menos um pedaço/);
  assert.deepStrictEqual(linha.posicoes(l).map((p) => [p.ini, p.fim]), [[0, 10], [10, 14]]);
  assert.deepStrictEqual(linha.noTempo(l, 11), { id: l[1].id, take: 'b', t: 3 }, '1 s depois do começo do segundo pedaço = 3 s do take b');
  assert.strictEqual(linha.noTempo(l, 20), null);
  assert.strictEqual(linha.empilhar(Array.from({ length: 30 }, (_, i) => i), 'x').length, 30, 'o histórico guarda 30');
});

test('no app: nasce da proposta, a proposta não reescreve, a conta e o XML seguem, o ⌘Z volta', (t) => {
  const longo = require('../src/core/longo');
  const falas = require('../src/core/falas');
  const premiere = require('../src/core/premiere');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-lin-'));
  t.after(() => fs.rmSync(dados, { recursive: true, force: true }));
  const takes = [{ id: 'tA', nome: 'DJI_20250310021900_0001_D.MP4', pasta: '4. YouTube / 3. Ep', segundos: 10 }];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  fs.writeFileSync(longo.arquivoDasPalavras(dados, 'tA'), JSON.stringify({ palavras: 'Hoje eu vou mostrar o vaso de PETG agora'.split(' ').map((texto, i) => ({ de: 1 + i * 0.4, ate: 1.4 + i * 0.4, texto })), silencios: [{ de: 5, ate: 10 }] }));
  const base = { canalDrive: { indice: { itens: [] } } };
  const opc = { diretorioDados: dados };
  const antes = longo.edicao(base, 'V3', opc);
  assert.strictEqual(antes.linha, null, 'antes de mexer, é a proposta');
  assert.deepStrictEqual(antes.pedacos.map((p) => [p.id, p.de, p.ate]), [['s0', 0, 5.1]], 'a proposta já vem como timeline (o resto é o silêncio do fim)');
  // a lâmina no pedaço da proposta: a lista nasce e guarda a mexida
  longo.mexer(base, 'V3', 'cortar', { id: 's0', t: 3 }, opc);
  let ed = longo.edicao(base, 'V3', opc);
  assert.deepStrictEqual(ed.linha.map((p) => [p.de, p.ate]), [[0, 3], [3, 5.1]]);
  longo.mexer(base, 'V3', 'apagar', { id: ed.linha[1].id }, opc);
  ed = longo.edicao(base, 'V3', opc);
  assert.strictEqual(ed.fica, 3, 'a conta segue a lista');
  assert.deepStrictEqual(premiere.segmentos(ed), [{ take: 'tA', nome: 'DJI_20250310021900_0001_D.MP4', de: 0, ate: 3 }], 'o XML e o MP4 seguem a lista');
  // a proposta não reescreve: mudar a pausa não mexe na lista
  longo.ajustar(base, 'V3', { pausa: 2 });
  assert.strictEqual(longo.edicao(base, 'V3', opc).fica, 3);
  // aprovar vale para a lista; mexer depois derruba
  longo.aprovar(base, 'V3', opc);
  assert.ok(longo.edicao(base, 'V3', opc).aprovado);
  longo.mexer(base, 'V3', 'aparar', { id: ed.linha[0].id, de: 0.5 }, opc);
  assert.strictEqual(longo.edicao(base, 'V3', opc).aprovado, null);
  // o ⌘Z: desfaz o aparo, o apagar, a lâmina — e volta à proposta
  longo.desfazerLinha(base, 'V3');
  longo.desfazerLinha(base, 'V3');
  assert.strictEqual(longo.edicao(base, 'V3', opc).linha.length, 2);
  longo.desfazerLinha(base, 'V3');
  assert.strictEqual(longo.edicao(base, 'V3', opc).linha, null, 'a primeira mexida desfeita = de volta à proposta');
  assert.throws(() => longo.desfazerLinha(base, 'V3'), /nada para desfazer/);
  longo.mexer(base, 'V3', 'cortar', { id: 's0', t: 2 }, opc);
  longo.voltarProposta(base, 'V3');
  assert.strictEqual(longo.edicao(base, 'V3', opc).linha, null);
  assert.throws(() => longo.mexer(base, 'V3', 'pular', { id: 's0' }, opc), /não sabe "pular"/);
});

test('a onda: 50 picos por segundo do áudio guardado, lidos do WAV, guardados ao lado da fala', async (t) => {
  const longo = require('../src/core/longo');
  const falas = require('../src/core/falas');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-picos-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-proj-'));
  t.after(() => { fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(proj, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'package.json'), '{}');
  fs.writeFileSync(path.join(proj, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  fs.writeFileSync(falas.arquivoDoAudio(dados, 'tA'), 'aac');
  let chamadas = 0;
  // 1 s de áudio a 2 kHz: meio segundo de silêncio, meio segundo no máximo
  const rodar = async (args) => {
    chamadas++;
    const amostras = Buffer.alloc(4000);
    for (let i = 1000; i < 2000; i++) amostras.writeInt16LE(32767, i * 2);
    fs.writeFileSync(args[args.length - 1], Buffer.concat([Buffer.from('RIFF....WAVEfmt '), Buffer.alloc(20), Buffer.from('data'), Buffer.alloc(4), amostras]));
    return '';
  };
  const r = await longo.picosDoTake({ projetoRemotion: proj }, 'tA', { diretorioDados: dados, rodar });
  assert.strictEqual(r.porSegundo, 50);
  assert.strictEqual(r.picos.length, 50);
  assert.ok(r.picos.slice(0, 25).every((v) => v === 0) && r.picos.slice(25).every((v) => v === 255), 'o cabeçalho do WAV não vira pico; o silêncio é 0, o máximo é 255');
  await longo.picosDoTake({ projetoRemotion: proj }, 'tA', { diretorioDados: dados, rodar });
  assert.strictEqual(chamadas, 1, 'um take nunca é medido duas vezes');
  assert.strictEqual(await longo.picosDoTake({ projetoRemotion: proj }, 'sem-audio', { diretorioDados: dados, rodar }), null);
});

test('editar pelo texto: tirar o trecho de todo pedaço que o contém; devolver encosta ou entra no lugar', () => {
  const l = linha.materializar([{ take: 'a', de: 0, ate: 10 }, { take: 'b', de: 0, ate: 5 }, { take: 'a', de: 12, ate: 20 }]);
  // tirar 3–5 do take a: o primeiro pedaço vira dois; o do take b e o 12–20 ficam
  const t1 = linha.tirar(l, 'a', 3, 5);
  assert.deepStrictEqual(t1.map((p) => [p.take, p.de, p.ate]), [['a', 0, 3], ['a', 5, 10], ['b', 0, 5], ['a', 12, 20]]);
  assert.strictEqual(t1[0].id, l[0].id);
  // na ponta: apara; o pedaço inteiro: some; sobra de 0,1 s: some
  assert.deepStrictEqual(linha.tirar(l, 'a', 0, 2).map((p) => [p.de, p.ate])[0], [2, 10]);
  assert.deepStrictEqual(linha.tirar(l, 'b', 0, 5).map((p) => p.take), ['a', 'a']);
  assert.deepStrictEqual(linha.tirar(l, 'a', 0.1, 10).map((p) => p.take), ['b', 'a'], 'o fiapo de 0,1 s some');
  assert.throws(() => linha.tirar(l, 'a', 10.5, 11.5), /já estão fora/);
  assert.throws(() => linha.tirar(l, 'a', 3, 3), /pelo menos uma palavra/);
  // devolver: encosta nos dois lados = emenda; num lado = cresce; solto = entra depois do anterior do take
  assert.deepStrictEqual(linha.devolver(t1, 'a', 3, 5).map((p) => [p.take, p.de, p.ate]), [['a', 0, 10], ['b', 0, 5], ['a', 12, 20]], 'as duas metades voltam a ser um pedaço');
  assert.deepStrictEqual(linha.devolver(l, 'a', 10, 11).map((p) => [p.de, p.ate])[0], [0, 11]);
  assert.deepStrictEqual(linha.devolver(l, 'a', 11.5, 11.8).map((p) => [p.take, p.de, p.ate]), [['a', 0, 10], ['a', 11.5, 11.8], ['b', 0, 5], ['a', 12, 20]], 'solto: logo depois do pedaço do take que vem antes');
});

test('a mexida leva a lista que a tela via: se o id já é outro pedaço, recusa sem tocar em nada', (t) => {
  const longo = require('../src/core/longo');
  const falas = require('../src/core/falas');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-vista-'));
  t.after(() => fs.rmSync(dados, { recursive: true, force: true }));
  const takes = [{ id: 'tA', nome: 'CAM_20260102021909_0038.MP4', pasta: '4. YouTube / 3. Ep', segundos: 10 }, { id: 'tB', nome: 'CAM_20260102022909_0039.MP4', pasta: '4. YouTube / 3. Ep', segundos: 12 }];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  const transcrever = (id) => fs.writeFileSync(longo.arquivoDasPalavras(dados, id), JSON.stringify({ palavras: 'Hoje eu vou mostrar o vaso de barro agora mesmo'.split(' ').map((texto, i) => ({ de: i + (i > 4 ? 2 : 0), ate: i + 1 + (i > 4 ? 2 : 0), texto })), silencios: [{ de: 5, ate: 7 }] }));
  const opc = { diretorioDados: dados };
  const lista = (base) => longo.edicao(base, 'V3', opc).pedacos.map((p) => `${p.id}:${p.take}`);
  const recusa = (base, vista) => {
    for (const [op, args] of [['apagar', { id: 's1' }], ['aparar', { id: 's1', de: 8 }], ['mover', { id: 's1', para: 0 }], ['cortar', { id: 's1', t: 9 }], ['devolver', { take: 'tA', de: 5, ate: 7 }]]) {
      assert.throws(() => longo.mexer(base, 'V3', op, args, { ...opc, vista }), /a edição mudou; tente de novo/, op);
    }
    const ed = longo.edicao(base, 'V3', opc);
    assert.strictEqual(ed.linha, null, 'recusar não pode criar a lista editada');
    assert.strictEqual(ed.podeDesfazer, false);
  };

  // 1. o s1 estava escolhido e, antes do Delete, um corte foi desfeito
  transcrever('tA');
  const um = { canalDrive: { indice: { itens: [] } } };
  let vista = longo.edicao(um, 'V3', opc).vista;
  assert.deepStrictEqual(lista(um), ['s0:tA', 's1:tA', 's2:tB']);
  longo.alternar(um, 'V3', longo.edicao(um, 'V3', opc).cortes.find((c) => c.motivo === 'pausa').id, opc);
  assert.deepStrictEqual(lista(um), ['s0:tA', 's1:tB'], 'o s1 agora é o take inteiro seguinte');
  recusa(um, vista);

  // 2. a transcrição do take B termina com o s1 escolhido
  fs.rmSync(longo.arquivoDasPalavras(dados, 'tA'));
  const dois = { canalDrive: { indice: { itens: [] } } };
  vista = longo.edicao(dois, 'V3', opc).vista;
  assert.deepStrictEqual(lista(dois), ['s0:tA', 's1:tB']);
  transcrever('tA');
  assert.deepStrictEqual(lista(dois), ['s0:tA', 's1:tA', 's2:tB']);
  recusa(dois, vista);

  // 3. a ordem troca os pedaços de lugar sem mudar corte nenhum: a assinatura da aprovação não vê isso
  const antes = longo.edicao(dois, 'V3', opc);
  takes[0].nome = 'CAM_20260102023909_0040.MP4';
  const depois = longo.edicao(dois, 'V3', opc);
  assert.strictEqual(depois.pedacos[0].take, 'tB');
  recusa(dois, antes.vista);

  // com a lista de agora, mexe; sem dizer nenhuma (a CLI e o Diretor), também
  longo.mexer(dois, 'V3', 'apagar', { id: 's0' }, { ...opc, vista: depois.vista });
  assert.deepStrictEqual(lista(dois), ['s1:tA', 's2:tA']);
  longo.mexer(dois, 'V3', 'apagar', { id: 's1' }, opc);
  assert.deepStrictEqual(lista(dois), ['s2:tA']);
});
