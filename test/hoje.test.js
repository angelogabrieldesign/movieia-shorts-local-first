'use strict';

/**
 * "Hoje" e o primeiro uso. O que se protege:
 *  - cada estado interno do Short cai na estação certa do caminho (ideia → gerando → revisar →
 *    enviado), e o que está exportando na memória do app vence o estado gravado;
 *  - "o que fazer agora" é revisar quando há o que revisar (o mais antigo primeiro), depois gerar
 *    uma ideia, depois esperar, e só então escolher um vídeo;
 *  - "Postar hoje" sai do calendário entregue, filtrado pelo dia DESTE lado;
 *  - os enviados da semana contam 7 dias, hoje incluso;
 *  - o primeiro uso: Google exige cliente E conexão, o YouTube pulado conta como feito, o anel
 *    vai de 0 a 100 e o passo da vez é o primeiro que falta.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');

process.env.MOVIEIA_HOJE = '2026-11-07T09:00';
const { estacao, hoje, postarHoje, diasAtras } = require('../src/core/hoje');
const configurar = require('../src/core/configurar');

const sh = (id, campos) => ({ id, gancho: `Short ${id}`, inicio: 10, fim: 40, criadoEm: '2026-11-01T10:00', ...campos });
const noDriveSe = (ids) => (s) => ids.includes(s.id);

function baseCom(...lista) {
  return { canal: { shorts: Object.fromEntries(lista.map((s) => [s.id, s])) } };
}

test('estação: cada estado interno cai no passo certo do caminho', () => {
  const nada = { noDrive: () => false };
  assert.strictEqual(estacao(sh('a', { estado: 'proposta' }), nada), 'ideia');
  assert.strictEqual(estacao(sh('a', { estado: 'aprovado' }), nada), 'ideia', 'aprovado parado espera o clique: não está exportando');
  assert.strictEqual(estacao(sh('a', { estado: 'gerando' }), nada), 'gerando');
  assert.strictEqual(estacao(sh('a', { estado: 'pronto', arquivo: '/x.mp4' }), nada), 'revisar');
  assert.strictEqual(estacao(sh('a', { estado: 'revisar', arquivo: null, motivo: 'dado pessoal' }), nada), 'revisar', 'a privacidade barrou: também espera a pessoa');
  assert.strictEqual(estacao(sh('a', { estado: 'pronto' }), nada), 'ideia', 'pronto sem arquivo volta a ser exportar');
  assert.strictEqual(estacao(sh('a', { estado: 'pronto', arquivo: '/x.mp4' }), { noDrive: () => true }), 'enviado');
  assert.strictEqual(estacao(sh('a', { estado: 'pronto', arquivo: '/x.mp4' }), { noDrive: () => false, gerando: { a: 'exportando' } }), 'gerando', 'o que exporta agora vence o gravado');
});

test('o que fazer agora: revisar (o mais antigo) > gerar ideia > esperar > escolher', () => {
  const calendario = null;
  const base = baseCom(
    sh('novo', { estado: 'pronto', arquivo: '/n.mp4', geradoEm: '2026-11-06T10:00' }),
    sh('velho', { estado: 'pronto', arquivo: '/v.mp4', geradoEm: '2026-11-03T10:00' }),
    sh('ideia', { estado: 'proposta' }),
    sh('fila', { estado: 'aprovado', criadoEm: '2026-11-02T10:00' }),
    sh('barrado', { estado: 'revisar', arquivo: null, motivo: 'ainda aparece dado pessoal', geradoEm: '2026-11-01T10:00' }),
  );
  const h = hoje(base, { noDrive: () => false, calendario, gerando: { fila: 'exportando' } });
  assert.deepStrictEqual(h.agora.acao, 'revisar');
  assert.strictEqual(h.agora.short.id, 'velho', 'o que espera há mais tempo vem primeiro');
  assert.deepStrictEqual(h.contagem, { ideia: 1, gerando: 1, revisar: 3, enviado: 0 });
  assert.deepStrictEqual(h.fila.map((s) => s.id), ['velho', 'novo', 'barrado', 'fila', 'ideia'], 'a fila segue o caminho; o barrado depois dos que têm vídeo');
  assert.strictEqual(h.fila[2].barrado, 'ainda aparece dado pessoal');
  assert.strictEqual(h.fila[0].barrado, null);

  assert.strictEqual(hoje(baseCom(sh('i', { estado: 'proposta' }), sh('f', { estado: 'aprovado' })), { noDrive: () => false, calendario }).agora.acao, 'gerar');
  assert.strictEqual(hoje(baseCom(sh('f', { estado: 'aprovado' })), { noDrive: () => false, calendario, gerando: { f: 'exportando' } }).agora.acao, 'esperar');
  const vazio = hoje({}, { noDrive: () => false, calendario });
  assert.deepStrictEqual(vazio.agora, { acao: 'escolher', short: null });
  assert.deepStrictEqual(vazio.fila, []);
});

test('o resumo de cada Short leva episódio, duração e se tem vídeo', () => {
  const base = baseCom(sh('a', { estado: 'pronto', arquivo: '/a.mp4', take: { pasta: 'Marca / 4. YouTube / 08. Montagem / 1. Brutos' } }));
  const [s] = hoje(base, { noDrive: () => false, calendario: null }).fila;
  assert.strictEqual(s.episodio, 'V8');
  assert.strictEqual(s.segundos, 30);
  assert.strictEqual(s.temVideo, true);
  assert.strictEqual(s.titulo, 'Short a');
});

test('postar hoje: só o que o calendário entregue marca para hoje, em ordem de hora', () => {
  const calendario = { proximos: [
    { quando: '2026-11-07T19:00', titulo: 'Verniz', redes: ['TikTok'], formato: 'Short' },
    { quando: '2026-11-08T12:00', titulo: 'Amanhã', redes: ['Instagram'], formato: 'Short' },
    { quando: '2026-11-07T12:00', titulo: 'Carimbo', redes: ['Instagram'], formato: 'Short', falta: ['Instagram: falta a capa'] },
  ] };
  assert.deepStrictEqual(postarHoje(calendario, '2026-11-07').map((p) => [p.hora, p.titulo]), [['12:00', 'Carimbo'], ['19:00', 'Verniz']]);
  assert.deepStrictEqual(postarHoje(calendario, '2026-11-07')[0].falta, ['Instagram: falta a capa']);
  assert.deepStrictEqual(postarHoje(null, '2026-11-07'), [], 'sem a entrega, nada (e a tela diz por quê)');
  const h = hoje({}, { noDrive: () => false, calendario });
  assert.strictEqual(h.dia, '2026-11-07', 'o dia é o daqui (MOVIEIA_HOJE)');
  assert.strictEqual(h.postarHoje.length, 2);
  assert.strictEqual(h.temCalendario, true);
});

test('enviados da semana: 7 dias, hoje incluso; o oitavo dia fica de fora', () => {
  assert.strictEqual(diasAtras('2026-11-07', 6), '2026-11-01');
  assert.strictEqual(diasAtras('2026-03-01', 1), '2026-02-28', 'virada de mês');
  const base = baseCom(
    sh('hoje', { estado: 'pronto', arquivo: '/1.mp4', drive: { em: '2026-11-07T08:00' } }),
    sh('limite', { estado: 'pronto', arquivo: '/2.mp4', drive: { em: '2026-11-01T23:00' } }),
    sh('fora', { estado: 'pronto', arquivo: '/3.mp4', drive: { em: '2026-10-31T23:59' } }),
  );
  const h = hoje(base, { noDrive: () => true, calendario: null });
  assert.strictEqual(h.contagem.enviado, 3);
  assert.strictEqual(h.semana.enviados, 2);
  assert.deepStrictEqual(h.semana.lista.map((s) => s.id), ['hoje', 'limite'], 'o mais recente primeiro');
});

test('primeiro uso: os cinco passos, o anel e o passo da vez', () => {
  const perfil = { canal: 'C', criador: 'P', assunto: 'A' };
  const vazio = configurar.estado({}, '/nao-importa', { conectado: false, noDrive: () => false });
  assert.deepStrictEqual(vazio.passos.map((p) => p.id), ['canal', 'google', 'pasta', 'youtube', 'primeiro']);
  assert.strictEqual(vazio.porcento, 0);
  assert.strictEqual(vazio.atual, 'canal');
  assert.strictEqual(vazio.podeEnviar, false);

  // conectado sem o cliente na base (a conexão é de outro computador) não conta
  assert.strictEqual(configurar.estado({}, '/x', { conectado: true, noDrive: () => false }).passos[1].feito, false);

  const soGoogle = configurar.estado({ perfil, googleCliente: { clientId: 'id' } }, '/x', { conectado: true, noDrive: () => false });
  assert.strictEqual(soGoogle.atual, 'pasta');
  assert.strictEqual(soGoogle.podeEnviar, false, 'sem a pasta da marca o Short não tem para onde ir');

  const base = { perfil, googleCliente: { clientId: 'id' }, canalDrive: { pastaId: 'p' } };
  const meio = configurar.estado(base, '/x', { conectado: true, noDrive: () => false });
  assert.strictEqual(meio.porcento, 60);
  assert.strictEqual(meio.atual, 'youtube');
  assert.strictEqual(meio.podeEnviar, true);

  configurar.pularYoutube(base);
  const pulou = configurar.estado(base, '/x', { conectado: true, noDrive: () => false });
  assert.strictEqual(pulou.atual, 'primeiro', 'pular a chave do YouTube conta como feito');
  assert.strictEqual(pulou.porcento, 80);

  base.canal = { shorts: { a: sh('a', { estado: 'pronto', arquivo: '/a.mp4' }) } };
  const pronto = configurar.estado(base, '/x', { conectado: true, noDrive: () => true });
  assert.strictEqual(pronto.porcento, 100);
  assert.strictEqual(pronto.atual, null);
  assert.strictEqual(pronto.pronto, true);
});
