'use strict';

/**
 * O Diretor. O claude é falso. O que se protege: ele pesquisa antes de responder (e o app executa só
 * leitura); número inventado não passa; ação fora da lista não passa; a conversa é por episódio e não
 * grava sozinha; a ação proposta nasce esperando confirmação.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-diretor-'));
const diretor = require('../src/core/diretor');
const entregas = require('../src/core/entregas');

const bloco = (j) => ({ ok: true, texto: '```json\n' + JSON.stringify(j) + '\n```' });
function falso(...respostas) {
  const recebidos = [];
  return { recebidos, bin: '/falso', chamar: async ({ stdin }) => { recebidos.push(stdin); return respostas.shift() || { ok: false, motivo: 'acabou' }; } };
}
// o YouTube e os números chegam por arquivo; a chave de API é digitada em Ajustes
const base = () => ({ youtubeChave: 'AIza' });
const executores = {
  medirHashtags: async ({ assunto }) => ({ sugestoes: [`${assunto} do zero`], medidas: [{ tag: '#restauração', medianaViews: 111111, canais: 16 }], canal: [] }),
};

test('o contexto leva os números entregues; sem a entrega, os blocos vêm vazios, sem inventar', () => {
  const sem = diretor.contexto(base());
  assert.deepStrictEqual([sem.redes, sem.calendario, sem.fatos.vendas], [null, null, undefined]);
  const FIX = path.join(__dirname, 'fixtures', 'entregas');
  const f = JSON.parse(fs.readFileSync(path.join(FIX, 'fatos-do-canal.json'), 'utf8'));
  f.calendario = { proximos: [{ postId: 'po1', quando: '2026-10-28T18:00', titulo: 'Banco dobrável' }], semData: [], atrasados: [], postados: 3 };
  entregas.guardar('fatos', f);
  const com = diretor.contexto(base());
  assert.strictEqual(com.calendario.postados, 3);
  assert.ok(com.redes.ligadas.length);
  assert.strictEqual(com.fatos.vendas.length, 1);
  assert.match(diretor.montarPrompt(com, [], 'oi'), /"calendarioDePosts"[\s\S]*Banco dobrável/);
});

test('o app não lê comentários: o Diretor não pede para vê-los', () => {
  assert.ok(!diretor.PESQUISAS.includes('ver_comentarios'));
  assert.match(diretor.validar({ resposta: 'ok', pesquisar: [{ tipo: 'ver_comentarios' }] }).join(), /"ver_comentarios" não existe/);
});

test('pede hashtags: o Diretor pesquisa, o app mede, e ele responde com o número medido', async () => {
  const f = falso(
    bloco({ pesquisar: [{ tipo: 'medir_hashtags', assunto: 'restauração' }], resposta: 'Vou medir.', acoes: [] }),
    bloco({ pesquisar: [], resposta: 'Use #MeuCanal e #restauração (mediana 111.111 views).', acoes: [] }),
  );
  const r = await diretor.conversar(base(), 'V4', 'me dá hashtags pro V4', { ...f, executores });
  assert.equal(r.ok, true);
  assert.match(r.diretor.texto, /111\.111/);
  assert.match(f.recebidos[1], /O que o app pesquisou/);
  assert.equal(r.diretor.pesquisas[0].tipo, 'medir_hashtags');
});

test('número inventado volta com a lista; duas vezes, falha', async () => {
  const ruim = bloco({ pesquisar: [], resposta: 'Você faturou R$ 9.999,00.', acoes: [] });
  const f = falso(ruim, ruim, ruim);
  const r = await diretor.conversar(base(), 'geral', 'quanto faturei?', { ...f, executores });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /9\.999,00/);
});

test('número que ELE disse na conversa pode ser repetido', async () => {
  const f = falso(bloco({ pesquisar: [], resposta: 'Com R$ 1.250,00 dá para comprar mais madeira.', acoes: [] }));
  const r = await diretor.conversar(base(), 'geral', 'tenho R$ 1.250,00 para investir', { ...f, executores });
  assert.equal(r.ok, true);
});

test('ação proposta nasce esperando confirmação; agente fora da lista não passa', async () => {
  const f = falso(bloco({ pesquisar: [], resposta: 'Proponho as pautas.', acoes: [{ tipo: 'rodar_agente', agente: 'pauta', rotulo: 'Propor pautas do V5' }] }));
  const r = await diretor.conversar(base(), 'V5', 'e o V5?', { ...f, executores });
  assert.equal(r.diretor.acoes[0].estado, 'proposta');
  assert.match(diretor.validar({ resposta: 'x', acoes: [{ tipo: 'rodar_agente', agente: 'publicar' }] }).join(), /não existe/);
  assert.match(diretor.validar({ resposta: 'x', acoes: [{ tipo: 'apagar_video' }] }).join(), /não existe/);
});

test('a conversa não grava sozinha; guardar junta por episódio', async () => {
  const b = base();
  const f = falso(bloco({ pesquisar: [], resposta: 'Oi.', acoes: [] }));
  const r = await diretor.conversar(b, 'v4', 'oi', { ...f, executores });
  assert.equal(b.canal?.conversas?.V4, undefined, 'conversar não grava');
  diretor.guardar(b, r);
  assert.equal(b.canal.conversas.V4.mensagens.length, 2);
  assert.throws(() => diretor.chaveDe('V4; rm -rf'), /geral/);
});

test('sem claude no computador, diz o que fazer', async () => {
  const r = await diretor.conversar(base(), 'geral', 'oi', { bin: null });
  assert.match(r.motivo, /Claude Code/);
});
