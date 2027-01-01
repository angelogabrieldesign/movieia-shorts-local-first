'use strict';

// O agente Motion: escreve o motion ligado à fala, e o app confere.

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const motion = require('../src/core/motion');
const shorts = require('../src/core/shorts');

const CAPS = [
  { text: 'Opa', startMs: 0, endMs: 990 },
  { text: ' Lia,', startMs: 990, endMs: 2080 },
  { text: ' [Música]', startMs: 2080, endMs: 2100 },
  { text: ' queria', startMs: 2100, endMs: 2330 },
  { text: ' esse', startMs: 2330, endMs: 3000 },
  { text: ' banco,', startMs: 3000, endMs: 4130 },
  { text: ' tá', startMs: 4200, endMs: 4300 },
];

test('frases: a fala vira frases com tempo, sem as anotações entre colchetes', () => {
  assert.deepEqual(motion.frases(CAPS), [
    { de: 0, ate: 2.08, texto: 'Opa Lia,' },
    { de: 2.1, ate: 4.13, texto: 'queria esse banco,' },
    { de: 4.2, ate: 4.3, texto: 'tá' },
  ]);
});

const opcoesDosQuadros = [];
function cenario(respostas) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-'));
  const legendaArq = path.join(dir, 'x.json');
  fs.writeFileSync(legendaArq, JSON.stringify(CAPS));
  const base = { canal: { shorts: { s1: { id: 's1', estado: 'pronto', gancho: 'Olha', textos: [], take: { nome: 'x' }, inicio: 0, fim: 6 } } } };
  const chamadas = [];
  const chamar = async (x) => { chamadas.push(x.stdin); return { ok: true, texto: '```json\n' + JSON.stringify(respostas[chamadas.length - 1]) + '\n```' }; };
  const opts = { bin: '/falso', chamar, conferir: null, preparar: async () => ({ trecho: 'x.mp4', dur: 12, legendaArq }), extrair: async (_b, _v, tempos, _d, o) => { opcoesDosQuadros.push(o); return tempos.map((t) => ({ t, arquivo: `q-${t}` })); } };
  return { base, chamadas, opts };
}

const BOM = { motion: [{ tipo: 'apontar', de: 2.1, ate: 4.1, x: 70, y: 70, rotulo: 'Banco dobrável', lado: 'direita', frase: 'esse banco' }] };

test('propor: o agente recebe a fala com tempos e os quadros, e o motion conferido volta', async () => {
  const { base, chamadas, opts } = cenario([BOM]);
  const r = await motion.propor(base, 's1', opts);
  assert.deepEqual(r.motion, BOM.motion);
  assert.match(chamadas[0], /2\.10–4\.13 s: queria esse banco,/);
  assert.match(chamadas[0], /t=0\.2: q-0\.2/);
  assert.doesNotMatch(chamadas[0], /Música/);
  // a grade de 10% é o que deixa o agente contar a posição (sem ela, a peça cai ao lado do objeto)
  assert.equal(opcoesDosQuadros.at(-1)?.grade, true);
  assert.match(chamadas[0], /t=1\.2: q-1\.2/, 'um quadro por segundo');
});

test('propor: o que não passa volta ao agente uma vez com o motivo; duas vezes errado é falha', async () => {
  const ruim = { motion: [{ tipo: 'explosao', de: 0, ate: 2 }] };
  const a = cenario([ruim, BOM]);
  assert.deepEqual((await motion.propor(a.base, 's1', a.opts)).motion, BOM.motion);
  assert.match(a.chamadas[1], /O app recusou o motion:\n- motion 1: a peça é uma de/);
  const b = cenario([ruim, ruim]);
  await assert.rejects(motion.propor(b.base, 's1', b.opts), /não passou na conferência: motion 1: a peça/);
  assert.equal(b.chamadas.length, 2);
});

test('propor: sem fala no trecho, não inventa motion', async () => {
  const { base, opts } = cenario([BOM]);
  fs.writeFileSync((await opts.preparar()).legendaArq, '[]');
  await assert.rejects(motion.propor(base, 's1', opts), /o motion nasce do que é dito/);
  // e a peça que o motion pede continua valendo no Short
  assert.deepEqual(shorts.falhasDoMotion(BOM.motion, 12), []);
});

test('a grade: linhas a cada 10%, e o PNG sai válido sem dependência', () => {
  const w = 20;
  const h = 40;
  const rgb = shorts.comGrade(Buffer.alloc(w * h * 3), w, h);
  const amarelo = (x, y) => rgb[(y * w + x) * 3] > 100 && rgb[(y * w + x) * 3 + 2] === 0;
  assert.equal(amarelo(2, 7), true, 'a coluna dos 10%');
  assert.equal(amarelo(9, 4), true, 'a linha dos 10%');
  assert.equal(amarelo(3, 7), false, 'entre as linhas, o quadro original');
  const arq = shorts.png(w, h, rgb);
  assert.deepEqual([...arq.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(arq.readUInt32BE(16), w);
  assert.equal(arq.readUInt32BE(20), h);
});

// ── o agente confere o próprio motion, desenhado no Short ──────────────────
// O defeito mais comum é de LUGAR: a peça ao lado do objeto. Olhar os quadros antes de pôr a peça não
// basta; é preciso olhar depois.

test('conferir: o agente vê a peça desenhada no Short e devolve a correção, que passa pelas regras', async () => {
  const corrigido = { motion: [{ ...BOM.motion[0], x: 62, y: 58 }], notas: ['o anel estava à direita do banco'] };
  const { base, chamadas, opts } = cenario([BOM, corrigido]);
  const pedidos = [];
  opts.conferir = async ({ lista }) => { pedidos.push(lista); return lista.flatMap((m, i) => [{ i, t: 2.9, momento: 'entrada', arquivo: `still-${i}-e.png` }, { i, t: 3.7, momento: 'assentada', arquivo: `still-${i}-a.png` }]); };
  const sistemas = [];
  const chamar0 = opts.chamar;
  opts.chamar = async (x) => { sistemas.push(x.args[x.args.indexOf('--system-prompt') + 1]); return chamar0(x); };
  const r = await motion.propor(base, 's1', opts);
  assert.deepEqual(pedidos[0], BOM.motion, 'renderiza o que o agente propôs');
  assert.match(chamadas[1], /peça 1 \(apontar 2\.1–4\.1 s\), entrada no segundo 2\.9: still-0-e\.png\n- peça 1 \(apontar 2\.1–4\.1 s\), assentada no segundo 3\.7: still-0-a\.png/);
  assert.match(sistemas[0], /Você é o motion designer/);
  assert.match(sistemas[1], /Você não escreveu este motion/, 'quem confere é o revisor');
  assert.deepEqual(r.motion, corrigido.motion);
  assert.deepEqual(r.conferencia.notas, ['o anel estava à direita do banco']);
});

test('conferir: correção que quebra as regras não entra; quadro que não renderiza não trava o motion', async () => {
  const quebrado = { motion: [{ ...BOM.motion[0], x: 140 }] };
  const a = cenario([BOM, quebrado]);
  a.opts.conferir = async ({ lista }) => lista.map((m, i) => ({ i, t: 2.9, arquivo: 's.png' }));
  const r = await motion.propor(a.base, 's1', a.opts);
  assert.deepEqual(r.motion, BOM.motion);
  assert.match(r.conferencia.pulou, /x e y em %/);
  const b = cenario([BOM]);
  b.opts.conferir = async () => { throw new Error('o Chrome não abriu'); };
  const r2 = await motion.propor(b.base, 's1', b.opts);
  assert.deepEqual(r2.motion, BOM.motion);
  assert.match(r2.conferencia.pulou, /o Chrome não abriu/);
});

test('o quadro de cada peça: depois da entrada da animação, dentro dela', () => {
  assert.deepEqual(motion.quadrosDaConferencia([{ de: 2, ate: 4 }, { de: 10, ate: 10.8 }]), [
    { i: 0, t: 2.8, quadro: 84, momento: 'entrada' },
    { i: 0, t: 3.6, quadro: 108, momento: 'assentada' },
    { i: 1, t: 10.36, quadro: 311, momento: 'entrada' }, // curta: só a entrada
  ]);
});

// ── a direção em números: o que o agente escreve tem de passar por régua, não por memória ──

test('direção: o texto da peça fica o tempo de ler (0,3 s por palavra + 0,5 s, mais a entrada)', () => {
  const ok = { tipo: 'apontar', de: 5, ate: 6.8, x: 50, y: 60, rotulo: 'Banco dobrável', lado: 'direita' };
  assert.deepEqual(motion.falhasDeDirecao([ok], 30), []);
  assert.match(motion.falhasDeDirecao([{ ...ok, ate: 6.3 }], 30).join(), /motion 1: o rótulo "Banco dobrável" pede 1,6 s na tela para ser lido \(tem 1,3 s\)/);
  assert.match(motion.falhasDeDirecao([{ tipo: 'link', de: 5, ate: 6.5, titulo: 'Link aberto', endereco: 'instagram.com/nome-do-canal' }], 30).join(), /pede 1,9 s/);
  assert.match(motion.falhasDeDirecao([{ ...ok, ate: 11.5 }], 30).join(), /fica 6,5 s: a peça passa de 6 s/);
});

test('direção: um herói por vez — perfil e presente não dividem a tela', () => {
  const perfil = { tipo: 'perfil', de: 5, ate: 9, x: 50, y: 40, origem: { x: 50, y: 70 } };
  const presente = { tipo: 'presente', de: 8, ate: 11, x: 50, y: 40 };
  assert.match(motion.falhasDeDirecao([perfil, presente], 30).join(), /motion 2: o presente entra em 8 s com o perfil \(motion 1\) ainda na tela/);
  assert.deepEqual(motion.falhasDeDirecao([perfil, { ...presente, de: 9.2 }], 30), []);
  // o anel pode acompanhar o herói (aponta o objeto de onde o perfil sai)
  assert.deepEqual(motion.falhasDeDirecao([perfil, { tipo: 'nfc', de: 6, ate: 8, x: 50, y: 70 }], 30), []);
});

test('direção: o gancho (topo, 0 a 2,5 s) e a faixa da legenda ficam livres', () => {
  assert.match(motion.falhasDeDirecao([{ tipo: 'link', de: 1, ate: 3.5, titulo: 'Link', endereco: 'instagram.com/nome-do-canal' }], 30).join(), /motion 1: bate no gancho \(topo, até 2,5 s\)/);
  assert.match(motion.falhasDeDirecao([{ tipo: 'apontar', de: 0.5, ate: 2.5, x: 50, y: 36, rotulo: 'Peça', lado: 'direita' }], 30).join(), /bate no gancho/);
  assert.deepEqual(motion.falhasDeDirecao([{ tipo: 'apontar', de: 0.5, ate: 2.5, x: 50, y: 60, rotulo: 'Peça', lado: 'direita' }], 30), []);
  const presente = { tipo: 'presente', de: 5, ate: 8, x: 50, y: 75 };
  assert.match(motion.falhasDeDirecao([presente], 30, { legenda: true }).join(), /motion 1: cobre a legenda \(78% a 85%\)/);
  assert.deepEqual(motion.falhasDeDirecao([presente], 30, { legenda: false }), [], 'sem legenda, a faixa está livre');
});

test('direção: o anel que vem antes e continua com o herói não conta como segundo herói', () => {
  const nfc = { tipo: 'nfc', de: 4, ate: 8, x: 50, y: 70 };
  const perfil = { tipo: 'perfil', de: 5, ate: 9, x: 50, y: 40, origem: { x: 50, y: 70 } };
  assert.deepEqual(motion.falhasDeDirecao([nfc, perfil], 30), []);
});

test('direção na proposta: o agente que quebra a régua é mandado corrigir antes de o app aceitar', async () => {
  const rapido = { motion: [{ ...BOM.motion[0], ate: 3.0 }] };
  const { base, chamadas, opts } = cenario([rapido, BOM]);
  const r = await motion.propor(base, 's1', opts);
  assert.deepEqual(r.motion, BOM.motion);
  assert.match(chamadas[1], /O app recusou o motion:\n- motion 1: o rótulo "Banco dobrável" pede 1,6 s/);
});

test('a peça numero (09/11): o valor tem algarismo e cabe na placa; conta como herói e tem o seu tempo de ler', () => {
  const n = { tipo: 'numero', de: 5, ate: 7.5, x: 50, y: 60, valor: 'R$ 80', rotulo: 'de madeira' };
  assert.deepEqual(shorts.falhasDoMotion([n], 30), []);
  assert.match(shorts.falhasDoMotion([{ ...n, valor: 'oitenta' }], 30).join(), /motion 1: o número precisa de algarismo e até 12 caracteres/);
  assert.match(shorts.falhasDoMotion([{ ...n, valor: 'R$ 1.000.000,00' }], 30).join(), /até 12 caracteres/);
  assert.match(shorts.falhasDoMotion([{ ...n, rotulo: 'um rótulo comprido demais pra placa' }], 30).join(), /o rótulo do número tem até 22/);
  assert.deepEqual(motion.falhasDeDirecao([n], 30), []);
  // "R$ 80" + "de madeira" = 4 palavras: 0,5 + 0,5 + 1,2 = 2,2 s
  assert.match(motion.falhasDeDirecao([{ ...n, ate: 6.8 }], 30).join(), /o número "R\$ 80" pede 2,2 s/);
  assert.match(motion.falhasDeDirecao([{ tipo: 'perfil', de: 4, ate: 8, x: 50, y: 30, origem: { x: 50, y: 70 } }, n], 30).join(), /o numero entra em 5 s com o perfil/);
  assert.deepEqual(shorts.areaDoMotion(n), [20, 80, 51, 69], 'a privacidade sabe onde a placa fica');
});
