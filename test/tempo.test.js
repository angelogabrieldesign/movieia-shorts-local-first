'use strict';

// o fuso dos exemplos: tem de vir antes de qualquer data
process.env.TZ = 'America/Sao_Paulo';

/**
 * O tempo. O que se protege aqui é o motivo de ele existir: a data é a do fuso do app (UTC−3), não a de
 * Greenwich (um Short aprovado às 22h não pode ganhar a data de amanhã), e uma data impossível não
 * passa calada.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const tempo = require('../src/core/tempo');

function congelado(quando, fn) {
  process.env.MOVIEIA_HOJE = quando;
  try {
    return fn();
  } finally {
    delete process.env.MOVIEIA_HOJE;
  }
}

test('às 22h do dia 24 no fuso do app, ainda é dia 24 (em UTC já é 25)', () => {
  // o relógio real, não o congelado: confere a conta do fuso contra um instante conhecido
  const instante = new Date('2026-10-25T01:00:00Z'); // 22:00 em America/Sao_Paulo
  const dia = new Intl.DateTimeFormat('sv-SE', { timeZone: tempo.FUSO }).format(instante);
  assert.strictEqual(dia, '2026-10-24');
  assert.strictEqual(instante.toISOString().slice(0, 10), '2026-10-25', 'o defeito que o módulo evita');
  assert.strictEqual(tempo.FUSO, 'America/Sao_Paulo');
  assert.strictEqual(tempo.hora(instante), '22:00');
});

test('MOVIEIA_HOJE congela o relógio', () => {
  // uma data longe de hoje: congelar no dia em que o teste foi escrito passava sem congelar nada
  congelado('2030-03-10T22:30', () => {
    assert.strictEqual(tempo.hoje(), '2030-03-10');
    assert.strictEqual(tempo.agora(), '2030-03-10T22:30');
    assert.strictEqual(tempo.mesAtual(), '2030-03');
    assert.strictEqual(tempo.quando('2030-03-11'), 'amanhã');
    assert.strictEqual(tempo.urgencia('2030-03-09'), 'vencido');
  });
});

test('data impossível não passa: 31/02 não vira 03/03 em silêncio', () => {
  assert.throws(() => tempo.exigirData('2026-02-31'), /inexistente/);
  assert.throws(() => tempo.exigirData('2026-13-01'), /inexistente/);
  assert.throws(() => tempo.exigirData('24/10/2026'), /inválida/);
  assert.strictEqual(tempo.exigirData('2028-02-29T10:00'), '2028-02-29');
});

test('somar meses cai no último dia quando o mês não tem aquele dia; dezembro vira janeiro', () => {
  assert.strictEqual(tempo.somarMeses('2026-01-31', 1), '2026-02-28');
  assert.strictEqual(tempo.somarMeses('2026-12-15', 1), '2027-01-15');
  assert.strictEqual(tempo.mesSeguinte('2026-12'), '2027-01');
  assert.strictEqual(tempo.curta('2026-10-24'), '24/10');
  assert.strictEqual(tempo.curtaComAno('2026-10-24'), '24/10/2026');
  assert.strictEqual(tempo.mesCurto('2026-10'), 'out/26');
});
