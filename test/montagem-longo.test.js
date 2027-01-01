'use strict';

/**
 * A montagem pelo Claude. O que se protege na escolha dos takes:
 *  - as versões de cada fala saem em grupos (a fala e os retakes dela, em ordem);
 *  - a versão que o agente escolhe volta para a edição e a última sai; escolher a última não mexe;
 *  - o bastidor sai; mais de 10% do episódio como bastidor não é aplicado;
 *  - resposta errada (grupo sem escolha, versão que não existe, trecho que não existe) não mexe em nada;
 *  - tudo entra como UMA mexida: um ⌘Z volta ao que era; a escolha fica guardada com os motivos.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const longo = require('../src/core/longo');
const falas = require('../src/core/falas');
const limpeza = require('../src/core/limpeza');

const fala = (frase, de) => frase.split(' ').map((texto, i) => ({ de: Math.round((de + i * 0.4) * 1000) / 1000, ate: Math.round((de + (i + 1) * 0.4) * 1000) / 1000, texto, certeza: 0.9 }));

function episodio(t) {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-mont-'));
  t.after(() => fs.rmSync(dados, { recursive: true, force: true }));
  const takes = [{ id: 'tA', nome: 'DJI_20250407060030_0005_D.MP4', pasta: '4. YouTube / 11. Ep', segundos: 40 }];
  t.mock.method(falas, 'takesDoEpisodio', () => takes);
  fs.mkdirSync(path.join(dados, 'falas'), { recursive: true });
  // a 1ª versão é inteira e boa; a 2ª (a última) é a refeita que ficaria pela regra
  const palavras = [...fala('Essa cadeira ficou incrível de verdade.', 0), ...fala('Peraí deixa eu falar de novo.', 4), ...fala('Essa cadeira ficou incrível.', 8), ...fala('Agora vamos pintar ela inteira.', 12), ...fala('Depois eu mostro o resultado final aqui no canal pra vocês verem tudo.', 16), ...fala('E no próximo vídeo eu conto quanto custou cada parte do processo todo.', 22), ...fala('Valeu galera até a próxima e não esquece de deixar o seu comentário.', 28)];
  fs.writeFileSync(longo.arquivoDasPalavras(dados, 'tA'), JSON.stringify({ palavras, silencios: [] }));
  return { dados, base: { canalDrive: { indice: { itens: [] } } } };
}
const responde = (j) => async () => ({ ok: true, texto: `\`\`\`json\n${JSON.stringify(j)}\n\`\`\`` });

test('as versões de cada fala saem em grupos, em ordem de gravação', () => {
  const t = { id: 'a', nome: 'A', segundos: 20, palavras: [...fala('Essa cadeira ficou incrível de verdade.', 0), ...fala('Essa cadeira ficou incrível.', 8)], silencios: [] };
  const g = limpeza.gruposDeVersoes([t]);
  assert.strictEqual(g.length, 1);
  assert.deepStrictEqual(g[0].map((v) => [v.de, v.texto]), [[0, 'Essa cadeira ficou incrível de verdade.'], [8, 'Essa cadeira ficou incrível.']]);
  assert.strictEqual(g[0][0].ate, 8, 'a versão vai até o começo da fala seguinte');
});

test('a versão escolhida volta, a última sai, o bastidor sai — numa mexida só, com os motivos guardados', async (t) => {
  const { dados, base } = episodio(t);
  const antes = longo.edicao(base, 'V11', { diretorioDados: dados });
  assert.ok(antes.cortes.some((c) => c.motivo === 'retake' && c.de === 0), 'pela regra, a 1ª versão sairia');
  const r = await longo.escolherVersoes(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar: responde({ grupos: [{ n: 1, fica: 1, motivo: 'a 1ª é a frase inteira, com mais energia' }], tirar: [{ take: 'DJI_20250407060030_0005_D.MP4', de: 4, ate: 6.4, motivo: 'bastidor: pede para falar de novo' }] }) });
  assert.deepStrictEqual(r.grupos.map((g) => [g.fica, g.motivo]), [[1, 'a 1ª é a frase inteira, com mais energia']]);
  const ed = longo.edicao(base, 'V11', { diretorioDados: dados });
  const ficou = (de) => ed.pedacos.some((p) => de >= p.de && de < p.ate);
  assert.ok(ficou(0.5), 'a 1ª versão voltou');
  assert.ok(!ficou(8.5), 'a última versão saiu');
  assert.ok(!ficou(4.5), 'o bastidor saiu');
  assert.ok(ficou(12.5), 'o resto ficou');
  assert.strictEqual(base.canal.longos.V11.escolhas.tirar[0].motivo, 'bastidor: pede para falar de novo');
  longo.desfazerLinha(base, 'V11');
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).linha, null, 'um ⌘Z desfaz a montagem inteira');
});

test('escolher a última não mexe; resposta errada não mexe em nada', async (t) => {
  const { dados, base } = episodio(t);
  await longo.escolherVersoes(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar: responde({ grupos: [{ n: 1, fica: 2, motivo: 'a última' }], tirar: [] }) });
  assert.ok(!longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos.some((p) => 0.5 >= p.de && 0.5 < p.ate), 'a 1ª continua fora');
  const base2 = episodio(t).base;
  const d2 = longo.edicao(base2, 'V11', { diretorioDados: dados });
  await assert.rejects(longo.escolherVersoes(base2, 'V11', { diretorioDados: dados, bin: '/c', chamar: responde({ grupos: [] }) }), /não escolheu a versão do grupo 1/);
  await assert.rejects(longo.escolherVersoes(base2, 'V11', { diretorioDados: dados, bin: '/c', chamar: responde({ grupos: [{ n: 1, fica: 3 }] }) }), /versão que não existe/);
  await assert.rejects(longo.escolherVersoes(base2, 'V11', { diretorioDados: dados, bin: '/c', chamar: responde({ grupos: [{ n: 1, fica: 1 }], tirar: [{ take: 'OUTRO.MP4', de: 1, ate: 2 }] }) }), /trecho que não existe/);
  await assert.rejects(longo.escolherVersoes(base2, 'V11', { diretorioDados: dados, bin: '/c', chamar: responde({ grupos: [{ n: 1, fica: 1 }], tirar: [{ take: 'DJI_20250407060030_0005_D.MP4', de: 12, ate: 22 }] }) }), /mais de 10%/);
  assert.deepStrictEqual(longo.edicao(base2, 'V11', { diretorioDados: dados }).linha, d2.linha, 'nada mudou');
  await assert.rejects(longo.escolherVersoes(base2, 'V11', { diretorioDados: dados, bin: null }), /Claude Code/);
});

// ── os apoios ──

test('o apoio fica preso ao ponto da fala: anda com o pedaço, e some se o ponto sai da edição', () => {
  const pedacos = [{ take: 'a', de: 0, ate: 10, ini: 0, fim: 10 }, { take: 'b', de: 5, ate: 9, ini: 10, fim: 14 }];
  const apoios = [{ id: 'x', ancora: { take: 'b', t: 6 }, de: 2, ate: 5 }, { id: 'y', ancora: { take: 'a', t: 12 }, de: 0, ate: 2 }];
  assert.deepStrictEqual(longo.apoiosNaTimeline(apoios, pedacos).map((a) => [a.id, a.ini, a.fim]), [['x', 11, 14]], 'o y caiu fora da edição');
  const movidos = [{ take: 'b', de: 5, ate: 9, ini: 0, fim: 4 }, { take: 'a', de: 0, ate: 10, ini: 4, fim: 14 }];
  assert.deepStrictEqual(longo.apoiosNaTimeline(apoios, movidos).map((a) => a.ini), [1], 'o pedaço foi para o começo e o apoio foi junto');
  assert.deepStrictEqual(longo.ancoraEm(pedacos, 11.5), { take: 'b', t: 6.5 });
});

test('o agente dos apoios: só plano que existe, sem dado de cliente, 1,5–8 s, depois dos 5 s; ⌘Z desfaz', async (t) => {
  const { dados, base } = episodio(t);
  const shorts = require('../src/core/shorts');
  t.mock.method(shorts, 'catalogo', () => [
    { id: 'm1', nome: 'cadeira.mov', segundos: 20, temDados: false, momentos: [{ de: 2, ate: 6, o_que: 'close da cadeira pintada' }] },
    { id: 'p1', nome: 'pedido.mov', segundos: 10, temDados: true, momentos: [{ de: 0, ate: 3, o_que: 'etiqueta do pedido' }] },
    { id: 'tA', nome: 'DJI_20250407060030_0005_D.MP4', segundos: 40, temDados: false, momentos: [{ de: 12, ate: 15, o_que: 'ele fala para a câmera' }] },
  ]);
  let entrada;
  const chamar = async ({ stdin }) => {
    entrada = JSON.parse(stdin.split('\n\n')[0]);
    return { ok: true, texto: '```json\n' + JSON.stringify({ apoios: [
      { n: 3, em: 13, id: 'm1', de: 2, ate: 6, motivo: 'a fala é sobre a cadeira' },
      { n: 3, em: 14, id: 'm1', de: 2, ate: 5, motivo: 'repetido em cima' },
      { n: 1, em: 1, id: 'm1', de: 2, ate: 5, motivo: 'na abertura' },
      { n: 4, em: 20, id: 'p1', de: 0, ate: 3, motivo: 'tem dado' },
      { n: 4, em: 22, id: 'm1', de: 0, ate: 20, motivo: 'longo demais' },
      { n: 4, em: 24, id: 'nao-existe', de: 0, ate: 3, motivo: 'inventado' },
      { n: 5, em: 30, id: 'tA', de: 12, ate: 15, motivo: 'o próprio take' },
    ] }) + '\n```' };
  };
  const r = await longo.escolherApoios(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar });
  assert.ok(entrada.material.every((m) => m.id !== 'p1'), 'o vídeo com dado de cliente nem vai para o agente');
  assert.ok(entrada.material.every((m) => m.id !== 'tA'), 'o trecho que já está na fala nem vai para o agente');
  assert.ok(entrada.fala.length >= 3 && entrada.fala[0].inicio === 0);
  assert.deepStrictEqual(r.apoios.map((a) => [a.fonte.id, a.em]), [['m1', 13]]);
  assert.deepStrictEqual(r.descartados.map((d) => d.porque), ['encosta noutro apoio', 'fora da fala (ou nos primeiros 5 s)', 'o vídeo tem dado de cliente', 'duração fora de 1.5–8 s', 'o vídeo não existe no material', 'o trecho já está na fala']);
  const ed = longo.edicao(base, 'V11', { diretorioDados: dados });
  assert.deepStrictEqual(ed.apoios.map((a) => [a.ini, a.fim]), [[13, 17]]);
  longo.tirarApoio(base, 'V11', ed.apoios[0].id);
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).apoios.length, 0);
  longo.desfazerLinha(base, 'V11');
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).apoios.length, 1, '⌘Z devolve o apoio tirado');
  longo.desfazerLinha(base, 'V11');
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).apoios.length, 0, 'outro ⌘Z desfaz a escolha do agente');
  assert.throws(() => longo.tirarApoio(base, 'V11', 'nao'), /não está mais na timeline/);
  // rodar de novo troca os apoios do agente (não acumula)
  await longo.escolherApoios(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar });
  await longo.escolherApoios(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar });
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).apoios.length, 1);
});

// ── o acabamento ──

test('o zoom nos pulos: alterna dentro do mesmo take, zera na troca, e não muda onde um apoio cobre a emenda', () => {
  const p = (take, de, ate, ini) => ({ take, de, ate, ini, fim: ini + (ate - de) });
  const pedacos = [p('a', 0, 5, 0), p('a', 7, 10, 5), p('a', 12, 15, 8), p('b', 0, 4, 11), p('b', 6, 9, 15), p('a', 20, 22, 18)];
  assert.deepStrictEqual(longo.zoomDosPedacos(pedacos), [false, true, false, false, true, false]);
  // um apoio por cima da emenda dos 5 s: o pedaço 1 fica como o 0
  assert.deepStrictEqual(longo.zoomDosPedacos(pedacos, [{ ini: 4, fim: 6 }]), [false, false, true, false, true, false]);
  // voltar no tempo do take (um pedaço foi movido) não é pulo: é outro momento
  assert.deepStrictEqual(longo.zoomDosPedacos([p('a', 10, 12, 0), p('a', 0, 3, 2)]), [false, false]);
});

test('os textos: o agente marca destaque e nome; a edição os põe no lugar, e saem como .srt e lista', async (t) => {
  const { dados, base } = episodio(t);
  const chamar = async () => ({ ok: true, texto: '```json\n' + JSON.stringify({
    nome: { em: 6, texto: 'Fulana · Canal Exemplo', motivo: 'depois do oi' },
    destaques: [
      { n: 3, em: 14, texto: '14 horas de montagem', motivo: 'o número' },
      { n: 3, em: 16, texto: 'encostado', motivo: 'perto demais' },
      { n: 4, em: 20, texto: 'um texto comprido demais para caber na tela do vídeo', motivo: 'longo' },
      { n: 9, em: 9999, texto: 'fora', motivo: 'fora' },
      { n: 10, em: 22, texto: 'cola na peça antes de prender sempre', motivo: 'dica longa' },
    ] }) + '\n```' });
  const r = await longo.escolherTextos(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar });
  assert.deepStrictEqual(r.textos.map((x) => [x.tipo, x.em]), [['nome', 6], ['destaque', 14], ['destaque', 22]]);
  assert.deepStrictEqual(r.textos.map((x) => x.ate), [4, 3, 3.1], 'a dica de 7 palavras fica o tempo de ler: 1 + 0,3 × 7');
  assert.deepStrictEqual(r.descartados.map((d) => d.porque), ['encosta noutro texto', 'passa de 42 letras', 'fora da fala']);
  const ed = longo.edicao(base, 'V11', { diretorioDados: dados });
  assert.deepStrictEqual(ed.textos.map((x) => [x.ini, x.fim]), [[6, 10], [14, 17], [22, 25.1]]);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'textos-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arq = longo.gravarTextos(ed, pasta, 'V11', 30);
  assert.strictEqual(fs.readFileSync(arq.srt, 'utf8'), '1\n00:00:06,000 --> 00:00:10,000\nFulana · Canal Exemplo\n\n2\n00:00:14,000 --> 00:00:17,000\n14 horas de montagem\n\n3\n00:00:22,000 --> 00:00:25,100\ncola na peça antes de prender sempre\n');
  assert.match(fs.readFileSync(arq.lista, 'utf8'), /00:00:06:00 {2}LOWER THIRD {2}Fulana · Canal Exemplo.*\n00:00:14:00 {2}DESTAQUE {5}14 horas de montagem {3}\(o número\)/);
  longo.tirarTexto(base, 'V11', ed.textos[1].id);
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).textos.length, 2);
  longo.desfazerLinha(base, 'V11');
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).textos.length, 3, '⌘Z devolve o texto');
  fs.writeFileSync(path.join(pasta, 'meu.txt'), 'da pessoa');
  assert.strictEqual(longo.gravarTextos({ textos: [] }, pasta, 'V11'), null, 'sem texto, sem arquivo');
  assert.deepStrictEqual(fs.readdirSync(pasta), ['meu.txt'], 'as listas velhas saem; o resto da pasta fica');
});

test('a edição marca o zoom de cada pedaço, e desligar tira todos', (t) => {
  const { dados, base } = episodio(t);
  const p0 = longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos[0];
  longo.mexer(base, 'V11', 'cortar', { id: 's0', t: (p0.de + p0.ate) / 2 }, { diretorioDados: dados });
  const ed = longo.edicao(base, 'V11', { diretorioDados: dados });
  assert.deepStrictEqual(ed.pedacos.slice(0, 2).map((p) => p.zoom), [false, false], 'a lâmina sem tirar nada emenda contínuo: não é pulo');
  assert.ok(ed.zoomLigado);
  const s1 = ed.pedacos[1];
  longo.mexer(base, 'V11', 'aparar', { id: s1.id, de: s1.de + 0.3 }, { diretorioDados: dados });
  assert.strictEqual(longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos[1].zoom, true, 'aparou meio segundo: virou pulo');
  longo.definirZoom(base, 'V11', false);
  assert.ok(longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos.every((p) => p.zoom === false));
});

// ── a aprovação e as camadas ──

const comCamadas = (base) => {
  const e = { opcoes: {}, trocados: {}, aprovado: null };
  base.canal = { longos: { V11: e } };
  e.apoios = [{ id: 'a1', fonte: { id: 'm1', nome: 'x.mov' }, de: 2, ate: 6, ancora: { take: 'tA', t: 13 } }];
  e.textos = [{ id: 't1', tipo: 'destaque', texto: 'oi', ancora: { take: 'tA', t: 14 }, de: 0, ate: 3 }];
  return e;
};

test('tirar um apoio ou um texto depois de aprovar derruba a aprovação, e nada sai sem outra', async (t) => {
  for (const [tirar, id] of [['tirarApoio', 'a1'], ['tirarTexto', 't1']]) {
    const { dados, base } = episodio(t);
    const opc = { diretorioDados: dados };
    comCamadas(base);
    longo.aprovar(base, 'V11', { ...opc, em: '2026-12-01T12:00:00Z' });
    assert.ok(longo.edicao(base, 'V11', opc).aprovado);
    longo[tirar](base, 'V11', id);
    const ed = longo.edicao(base, 'V11', opc);
    assert.strictEqual(ed.aprovado, null, tirar);
    assert.strictEqual(ed.aprovadoAntes, '2026-12-01T12:00:00Z');
    await assert.rejects(longo.exportarPremiere(base, 'V11', opc), /aprove de novo/);
    await assert.rejects(longo.exportarPrePronto(base, 'V11', opc), /aprove de novo/);
    longo.desfazerLinha(base, 'V11');
    assert.ok(longo.edicao(base, 'V11', opc).aprovado, '⌘Z devolve exatamente o que foi aprovado');
    longo[tirar](base, 'V11', id);
    longo.aprovar(base, 'V11', opc);
    assert.ok(longo.edicao(base, 'V11', opc).aprovado, 'aprovar de novo vale para o que ficou');
  }
});

test('aprovação gravada antes de as camadas contarem: continua valendo, e cai na primeira mexida', (t) => {
  const { dados, base } = episodio(t);
  const opc = { diretorioDados: dados };
  const e = comCamadas(base);
  longo.aprovar(base, 'V11', opc);
  delete e.aprovado.camadas;
  assert.ok(longo.edicao(base, 'V11', opc).aprovado);
  longo.tirarTexto(base, 'V11', 't1');
  assert.strictEqual(longo.edicao(base, 'V11', opc).aprovado, null);
});

test('aprovar com apoios ou textos que a tela ainda não mostrou é recusado', (t) => {
  const { dados, base } = episodio(t);
  const opc = { diretorioDados: dados };
  const { vista, camadas } = longo.edicao(base, 'V11', opc);
  comCamadas(base);
  assert.throws(() => longo.aprovar(base, 'V11', { ...opc, vista, camadas }), /olhe de novo/);
  assert.strictEqual(longo.edicao(base, 'V11', opc).aprovado, null);
});

// ── a montagem inteira ──

test('montar roda os três agentes; um que falha não para os outros e vai para o relatório; nada é aprovado', async (t) => {
  const { dados, base } = episodio(t);
  const vistos = [];
  const chamar = async ({ stdin }) => {
    if (stdin.includes('"blocos"')) { vistos.push('selecao'); return { ok: true, texto: '```json\n{"historia":"h","tirar":[],"encurtar":[]}\n```' }; }
    if (stdin.includes('"metricas"')) { vistos.push('avaliacao'); return { ok: true, texto: '```json\n' + JSON.stringify({ criterios: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, nota: 7, evidencia: '0:01 x', corrigir: 'y' })), resumo: 'falta gancho' }) + '\n```' }; }
    if (stdin.includes('"material"')) { vistos.push('apoios'); return { ok: false, motivo: 'o Claude não respondeu' }; }
    if (stdin.includes('"duracao"')) { vistos.push('textos'); return { ok: true, texto: '```json\n{"destaques":[{"em":14,"texto":"14 horas","motivo":"o número"}]}\n```' }; }
    vistos.push('versoes');
    return { ok: true, texto: '```json\n{"grupos":[{"n":1,"fica":2,"motivo":"a inteira"}],"tirar":[]}\n```' };
  };
  const r = await longo.montar(base, 'V11', { diretorioDados: dados, bin: '/claude', chamar });
  assert.deepStrictEqual(vistos, ['versoes', 'selecao', 'apoios', 'textos', 'avaliacao']);
  assert.deepStrictEqual(r.falhas.map((f) => f.passo), ['apoios'], JSON.stringify(r.falhas));
  assert.strictEqual(r.depois.textos.length, 1);
  assert.ok(!r.depois.aprovado);
  const md = longo.relatorioDaMontagem(r);
  assert.match(md, /^# V11 — montagem pelo Claude/);
  assert.match(md, /Nada foi aprovado/);
  assert.match(md, /destaque: “14 horas” — o número/);
  assert.match(md, /## O que não deu certo\n\n- apoios: o agente dos apoios falhou: o Claude não respondeu/);
  assert.match(md, /Nenhum apoio\./);
  assert.match(md, /1\. fica a 2ª de 2 — a inteira/);
  assert.match(md, /## A nota do avaliador cego: 84 de 120\n\nfalta gancho/);
});

// ── o avaliador cego ──

test('as contas da montagem: planos, pausas que sobraram, abertura e cauda', () => {
  const pal = (de, n) => Array.from({ length: n }, (_, i) => ({ de: de + i * 0.5, ate: de + i * 0.5 + 0.4, texto: 'x' }));
  const ed = {
    bruto: 40,
    takes: [{ id: 'a', palavras: [...pal(0.5, 4), ...pal(4, 2)] }, { id: 'b', palavras: pal(0, 3) }],
    pedacos: [{ take: 'a', de: 0, ate: 5, ini: 0, fim: 5 }, { take: 'b', de: 0, ate: 3, ini: 5, fim: 8 }, { take: 'a', de: 10, ate: 10.5, ini: 8, fim: 8.5, zoom: true }],
    apoios: [{ ini: 6, fim: 7 }],
    textos: [{}],
  };
  const m = longo.metricasDaMontagem(ed);
  // planos: 0–5, 5–6, 6–7, 7–8, 8–8,5
  assert.deepStrictEqual([m.duracao, m.planos, m.planoMediano, m.planosAte1s, m.maiorPlano], [8.5, 5, 1, 80, 5]);
  assert.strictEqual(m.primeiraPalavra, 0.5);
  assert.strictEqual(m.pausasAcimaDe08s, 1, 'a pausa de 2,4 s entre 2,4 e 4 no take a');
  assert.strictEqual(m.caudaDepoisDaFala, 2.1, 'a última palavra acaba em 6,4 s (o take b); o pedaço do fim não tem fala');
  assert.deepStrictEqual([m.zooms, m.aproveitado, m.tempoComApoio], [1, 21, 12]);
});

test('o avaliador: às cegas, a soma é refeita aqui, nota fora de 0–10 é recusada, e a nota fica por versão', async (t) => {
  const { dados, base } = episodio(t);
  await longo.escolherApoios(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: async () => ({ ok: true, texto: '```json\n{"apoios":[]}\n```' }) });
  base.canal.longos.V11.apoios = [{ id: 'ap', fonte: { id: 'f', nome: 'f.mov' }, de: 0, ate: 3, ancora: { take: longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos[0].take, t: 6 }, motivo: 'MOTIVO-SECRETO' }];
  let entrada;
  const resp = (notas, total) => async ({ stdin }) => { entrada = stdin; return { ok: true, texto: '```json\n' + JSON.stringify({ criterios: notas.map((nota, i) => ({ n: i + 1, nota, evidencia: `0:0${i} ev`, corrigir: 'faça' })), total, resumo: 'r' }) + '\n```' }; };
  const a = await longo.avaliarMontagem(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 5], 999) });
  assert.strictEqual(a.total, 60, 'a soma é a nossa, não a do modelo (999)');
  assert.deepStrictEqual(a.criterios.map((c) => c.nome).slice(0, 3), ['Gancho', 'Abertura enxuta', 'Ritmo de corte']);
  assert.doesNotMatch(entrada, /MOTIVO-SECRETO/, 'o avaliador não vê o motivo de quem montou');
  assert.match(entrada, /"metricas":\{"duracao"/);
  assert.match(entrada, /# Guia de estilo de edição/);
  await assert.rejects(longo.avaliarMontagem(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp([11, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 5]) }), /critério 1 \(Gancho\)/);
  await assert.rejects(longo.avaliarMontagem(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp([1, 2, 3]) }), /critério 4/);
  let lista = longo.avaliacoes(base, 'V11', { diretorioDados: dados });
  assert.deepStrictEqual(lista.map((x) => [x.total, x.atual]), [[60, true]]);
  const p0 = longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos[0];
  longo.mexer(base, 'V11', 'cortar', { id: p0.id, t: (p0.de + p0.ate) / 2 }, { diretorioDados: dados });
  longo.mexer(base, 'V11', 'apagar', { id: longo.edicao(base, 'V11', { diretorioDados: dados }).pedacos[1].id }, { diretorioDados: dados });
  lista = longo.avaliacoes(base, 'V11', { diretorioDados: dados });
  assert.strictEqual(lista[0].atual, false, 'a edição mudou: a nota é da versão anterior');
});

// ── a seleção ──

test('os blocos cobrem a edição inteira: uma frase por bloco, e o trecho calado longo à parte', (t) => {
  const { dados, base } = episodio(t);
  const ed = longo.edicao(base, 'V11', { diretorioDados: dados });
  const blocos = longo.blocosDaEdicao(ed, base);
  const soma = blocos.reduce((s, b) => s + (b.ate - b.de), 0);
  assert.ok(Math.abs(soma - ed.fica) < 0.05, `os blocos somam ${soma}, a edição ${ed.fica}`);
  assert.ok(blocos.every((b, i) => i === 0 || b.inicio >= blocos[i - 1].inicio), 'em ordem');
  assert.ok(blocos.every((b) => (b.semFala ? !b.texto : b.texto.length)), 'ou frase, ou calado');
  // um pedaço calado inteiro vira um bloco só, sem texto
  const semFala = { pedacos: [{ take: 'x', de: 0, ate: 20, ini: 0, fim: 20 }], takes: [{ id: 'x', nome: 'x.MP4', palavras: [{ de: 1, ate: 1.4, texto: 'Olha.' }, { de: 12, ate: 12.4, texto: 'pronto.' }] }] };
  assert.deepStrictEqual(longo.blocosDaEdicao(semFala, {}).map((b) => [b.de, b.ate, b.semFala ? 'calado' : b.texto]), [[0, 1.4, 'Olha.'], [1.4, 12, 'calado'], [12, 12.4, 'pronto.'], [12.4, 20, 'calado']]);
});

test('a seleção: tira e encurta numa mexida só (⌘Z desfaz), recusa bloco que não existe e corte demais', async (t) => {
  const { dados, base } = episodio(t);
  const blocos = longo.blocosDaEdicao(longo.edicao(base, 'V11', { diretorioDados: dados }), base);
  const fala = blocos.filter((b) => !b.semFala);
  const resp = (j) => async () => ({ ok: true, texto: '```json\n' + JSON.stringify(j) + '\n```' });
  await assert.rejects(longo.selecionar(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp({ tirar: [{ n: 999 }] }) }), /bloco que não existe \(999\)/);
  await assert.rejects(longo.selecionar(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp({ tirar: [], encurtar: [{ n: fala[0].n, manter: 2 }] }) }), /não é trabalho calado/);
  await assert.rejects(longo.selecionar(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp({ tirar: blocos.slice(1).map((b) => ({ n: b.n })) }) }), /menos de 25%/);
  const antes = longo.edicao(base, 'V11', { diretorioDados: dados }).fica;
  const r = await longo.selecionar(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: resp({ historia: 'h', tirar: [{ n: fala[1].n, motivo: 'passagem' }] }) });
  assert.strictEqual(r.tirar[0].texto, fala[1].texto);
  const depois = longo.edicao(base, 'V11', { diretorioDados: dados });
  assert.ok(Math.abs(antes - depois.fica - fala[1].dur) < 0.15, `saiu ${antes - depois.fica} s, o bloco tinha ${fala[1].dur}`);
  assert.ok(!longo.blocosDaEdicao(depois, base).some((b) => b.texto === fala[1].texto), 'a frase não está mais na edição');
  longo.desfazerLinha(base, 'V11');
  assert.ok(Math.abs(longo.edicao(base, 'V11', { diretorioDados: dados }).fica - antes) < 0.01, '⌘Z volta');
});

test('a seleção encurta o trabalho calado: fica o começo do trecho, do tamanho pedido', async (t) => {
  const { dados, base } = episodio(t);
  // a fixture não mede silêncio: o fim do take (33,2 a 40 s) fica na edição, calado
  const blocos = longo.blocosDaEdicao(longo.edicao(base, 'V11', { diretorioDados: dados }), base);
  const calado = blocos.find((b) => b.semFala && b.dur > 5);
  assert.ok(calado, 'o fim calado virou bloco');
  const antes = longo.edicao(base, 'V11', { diretorioDados: dados }).fica;
  const r = await longo.selecionar(base, 'V11', { diretorioDados: dados, bin: '/c', chamar: async () => ({ ok: true, texto: '```json\n' + JSON.stringify({ tirar: [], encurtar: [{ n: calado.n, manter: 3, motivo: 'trabalho calado' }, { n: calado.n, manter: 999 }] }) + '\n```' }) });
  assert.strictEqual(r.encurtar.length, 1, 'encurtar para mais que o bloco é deixar como está');
  const depois = longo.edicao(base, 'V11', { diretorioDados: dados }).fica;
  assert.ok(Math.abs(antes - depois - (calado.dur - 3)) < 0.15, `saiu ${antes - depois} s; devia sair ${calado.dur - 3}`);
});
