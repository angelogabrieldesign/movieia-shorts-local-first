'use strict';

/**
 * A análise do vídeo editado. Passos e claude falsos. O que se protege: momento de Short que cruza
 * trecho com dado é recusado; número fora da fala e dos fatos não passa; os quadros (podem mostrar
 * dado) são apagados; áudio pela metade não passa por pronto; os editados são achados pelo padrão de
 * pastas do canal.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const analise = require('../src/core/analise');

function projeto() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'an-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  return dir;
}
const resp = (j) => ({ ok: true, texto: '```json\n' + JSON.stringify(j) + '\n```' });
const FALA = [{ de: 0, ate: 8, texto: 'Vendi 4 bancos e recebi R$ 66,66.' }, { de: 8, ate: 60, texto: 'Mas será que deu lucro?' }];
const VISUAL = { takes: [{ id: 'p0', descricao: 'x', tipo: 'fala', momentos: [{ de: 0, ate: 30, o_que: 'a pessoa falando' }, { de: 30, ate: 45, o_que: 'tela de pedido', temDados: true }, { de: 45, ate: 60, o_que: 'banco na mão' }] }] };
const BOA = {
  resumo: 'As primeiras vendas.', pergunta_que_responde: 'Alguém compra?', pergunta_que_deixa: 'Mas será que deu lucro?', explicado: ['vendeu 4 bancos'],
  ritmo: { geral: 'bom', perde_energia: [] },
  momentos_shorts: [{ de: 0, ate: 12, por_que: '.', tipo_gancho: 'número', gancho: 'Vendi 4 bancos' }, { de: 12, ate: 28, por_que: '.', tipo_gancho: 'pergunta aberta', gancho: 'Deu lucro?' }, { de: 46, ate: 58, por_que: '.', tipo_gancho: 'resultado', gancho: 'Olha ele pronto' }],
  dados_visiveis: [{ de: 30, ate: 45, o_que: 'tela de pedido' }], titulo_thumb: 'bate', para_o_proximo: ['abrir pelo resultado'],
};

function cenario(respostasDoAnalista) {
  const dir = projeto();
  const trabalho = path.join(dir, 'analise', 'V3');
  let pastaQuadros;
  const fazer = {
    audio: async ({ destino }) => fs.writeFileSync(destino, 'wav'),
    transcrever: async ({ destino }) => { fs.writeFileSync(destino, JSON.stringify(FALA)); return FALA; },
    duracao: async () => 60,
    quadro: async ({ destino }) => { pastaQuadros = path.dirname(destino); fs.writeFileSync(destino, 'jpg'); return true; },
  };
  const fila = [...respostasDoAnalista];
  const chamar = async ({ stdin }) => (stdin.includes('pedaços de UM vídeo') ? resp(VISUAL) : fila.shift());
  return { base: { projetoRemotion: dir, canal: {} }, opcoes: { bin: '/f', chamar, fazer, pastaTrabalho: trabalho }, trabalho, quadros: () => pastaQuadros };
}

test('análise completa: fala + visual → o Analista; os quadros são apagados', async () => {
  const c = cenario([resp(BOA)]);
  const r = await analise.analisar(c.base, 'V3', { id: 'x', nome: 'EP-3.mp4', segundos: 60 }, c.opcoes);
  assert.equal(r.analise.pergunta_que_deixa, 'Mas será que deu lucro?');
  assert.equal(r.visual.length, 3);
  assert.ok(!fs.existsSync(c.quadros()), 'os quadros não ficam no disco');
  assert.ok(fs.existsSync(path.join(c.trabalho, 'fala.json')), 'a fala fica guardada (não transcreve duas vezes)');
});

test('momento de Short que cruza trecho com dado é recusado e volta na 2ª tentativa', async () => {
  const comDado = { ...BOA, momentos_shorts: [...BOA.momentos_shorts.slice(0, 2), { de: 28, ate: 44, por_que: '.', tipo_gancho: 'x', gancho: 'Olha o pedido' }] };
  const c = cenario([resp(comDado), resp(BOA)]);
  const r = await analise.analisar(c.base, 'V3', { id: 'x', segundos: 60 }, c.opcoes);
  assert.equal(r.analise.momentos_shorts[2].de, 46);
  assert.match(analise.validar(comDado, { segundos: 60, visual: r.visual }).join(), /cruza trecho com dado pessoal \(30–45 s\)/);
});

test('número que não está na fala nem nos fatos derruba a análise', async () => {
  const inventa = { ...BOA, resumo: 'Faturou R$ 9.999,00 no mês.' };
  const c = cenario([resp(inventa), resp(inventa)]);
  await assert.rejects(analise.analisar(c.base, 'V3', { id: 'x', segundos: 60 }, c.opcoes), /9\.999,00/);
});

test('áudio interrompido não passa por pronto', async () => {
  const c = cenario([resp(BOA)]);
  c.opcoes.fazer.audio = async ({ destino }) => { fs.writeFileSync(destino, 'metade'); throw new Error('caiu a rede'); };
  await assert.rejects(analise.analisar(c.base, 'V3', { id: 'x', segundos: 60 }, c.opcoes), /caiu a rede/);
  assert.ok(!fs.existsSync(path.join(c.trabalho, 'audio.wav')));
});

test('os editados são achados pelo padrão de pastas do canal', () => {
  const base = { canalDrive: { indice: { itens: [
    { id: 'a', nome: 'EP-3.mp4', tipo: 'video', pasta: '4. YouTube / 3. A MESA / 1. Editado!', segundos: 322 },
    { id: 'b', nome: 'take.MOV', tipo: 'video', pasta: '4. YouTube / 3. A MESA', segundos: 10 },
    { id: 'c', nome: 'v1.mp4', tipo: 'video', pasta: '4. YouTube / 01. Primeiro vídeo / 1. Editado!', segundos: 94 },
  ] } } };
  assert.deepEqual(analise.editadosNoDrive(base).map((e) => [e.id, e.episodio]).sort(), [['a', 'V3'], ['c', 'V1']]);
});
