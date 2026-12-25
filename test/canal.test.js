'use strict';

/**
 * A Equipe do canal. O claude é falso: um `chamar` que devolve a resposta que o teste quiser. O que
 * se testa é o que o app manda ao agente e o que ele aceita de volta. Os fatos do negócio e o YouTube
 * chegam pelo fatos-do-canal.json (uma fixture inventada).
 *
 * O que se protege: número inventado não passa; título sem emoji não passa; a 2ª tentativa
 * leva a lista do que falhou; o cliente não vai ao agente; cada agente guarda no lugar certo.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-canal-'));
const entregas = require('../src/core/entregas');
const FIXTURE = path.join(__dirname, 'fixtures', 'entregas');
/** A entrega chegou: copia a fixture para a cópia local, com uma mudança opcional. */
function entregar(mudar = () => {}) {
  const f = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'fatos-do-canal.json'), 'utf8'));
  mudar(f);
  entregas.guardar('fatos', f);
  entregas.guardar('desempenho', fs.readFileSync(path.join(FIXTURE, 'desempenho-do-canal.json'), 'utf8'));
}
entregar();

const canal = require('../src/core/canal');
const claude = require('../src/core/claude');
const teleprompter = require('../src/core/teleprompter');

/** rodar + guardar na mesma base, como a CLI e a tela fazem. */
async function rodarEGuardar(b, nome, opcoes) {
  const r = await canal.rodar(b, nome, opcoes);
  if (r.ok && !r.vazio) canal.guardar(b, r);
  return r;
}

const bloco = (j) => ({ ok: true, texto: `\`\`\`json\n${JSON.stringify(j)}\n\`\`\`` });

/** Um claude falso que responde em ordem e guarda o que recebeu. */
function falso(...respostas) {
  const recebidos = [];
  const chamar = async ({ stdin, args }) => {
    recebidos.push({ stdin, args });
    return respostas.shift() || { ok: false, motivo: 'acabou' };
  };
  return { chamar, recebidos, bin: '/falso/claude' };
}

// os fatos do negócio e o YouTube vêm da entrega; a base não os tem
const base = () => ({});

const LEITURA = {
  manchete: 'Um Short carregou o mês',
  fatos: [
    { fato: 'O Short do banco teve 22.222 views', fonte: 'youtube' },
    { fato: '11.111 views em 28 dias', fonte: 'youtube' },
    { fato: '111 inscritos', fonte: 'youtube' },
  ],
  canal_x_negocio: 'Ainda não dá para dizer',
  recomendacao: { acao: 'Gravar outro Short de produto', por_que: 'foi o que funcionou' },
  cuidado: '',
};

test('os fatos levam as vendas entregues, sem o nome do cliente', () => {
  const b = base();
  const f = canal.fatos(b, { hoje: '2026-10-06' });
  assert.equal(f.vendas.length, 1, 'a venda entrou nos fatos');
  assert.equal(f.vendas[0].recebido, 11.11);
  assert.ok(!JSON.stringify(f).includes('99999'), 'nem o contato');
  assert.equal(f.youtube.canal.inscritos, 111);
  assert.ok(!JSON.stringify(f).includes('Maria Sigilo'));
  assert.ok(Array.isArray(f.vendas));
  assert.ok('falta' in f.payback);
});

test('número em pt-BR, com milhar ou centavos, é reconhecido', () => {
  const v = canal.numerosDe('R$ 5.555,55 · 11.111 views · 10,20 · 5555.55').map((x) => x.v);
  assert.deepEqual(v, [5555.55, 11111, 10.2, 5555.55]);
});

test('número inventado é apontado; os pequenos (dia, contagem) não', () => {
  const ok = canal.numerosDe('{"views":22222,"total":10.2,"falta":5488.89}');
  assert.deepEqual(canal.numerosInventados('22.222 views, R$ 10,20, falta R$ 5.488,89, dia 30, 3 vendas', ok), []);
  assert.deepEqual(canal.numerosInventados('lucro de R$ 40,00 e 1.500 views', ok), ['40,00', '1.500']);
});

test('leitura com números dos fatos passa e é guardada', async () => {
  const b = base();
  const f = falso(bloco(LEITURA));
  const r = await rodarEGuardar(b, 'leitura', { chamar: f.chamar, bin: f.bin, hoje: '2026-10-06' });
  assert.equal(r.ok, true);
  assert.equal(b.canal.leitura.manchete, 'Um Short carregou o mês');
  assert.match(f.recebidos[0].stdin, /"views": 11111/);
  assert.ok(f.recebidos[0].args.includes('--safe-mode'), 'sem o CLAUDE.md global da pessoa');
});

test('número que não está nos fatos derruba e volta na 2ª tentativa com a lista', async () => {
  const b = base();
  const inventado = { ...LEITURA, fatos: [...LEITURA.fatos, { fato: 'vendeu R$ 1.234,56', fonte: 'vendas' }] };
  const f = falso(bloco(inventado), bloco(LEITURA));
  const r = await rodarEGuardar(b, 'leitura', { chamar: f.chamar, bin: f.bin, hoje: '2026-10-06' });
  assert.equal(r.ok, true);
  assert.equal(r.tentativas, 2);
  assert.match(f.recebidos[1].stdin, /1\.234,56/);
  assert.match(f.recebidos[1].stdin, /não estão nos fatos/);
});

test('duas vezes inventando: erro, e nada é guardado', async () => {
  const b = base();
  const ruim = bloco({ ...LEITURA, manchete: 'faturou R$ 9.999,00' });
  const f = falso(ruim, ruim);
  const r = await rodarEGuardar(b, 'leitura', { chamar: f.chamar, bin: f.bin });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /9\.999,00/);
  assert.equal(b.canal?.leitura, undefined, "nada gravado");
});

test('sem claude no computador, diz o que fazer', async () => {
  const r = await canal.rodar(base(), 'leitura', { bin: null });
  assert.match(r.motivo, /Claude Code/);
});

test('títulos: todos com emoji no fim e thumb que não repete o título', () => {
  const t = (texto) => ({ texto, angulo: 'curiosidade', por_que: '.' });
  const bom = { titulos: [t('A 🤖'), t('B 💰'), t('C 🏆'), t('D 🔥'), t('E ✅')], favorito: 0, thumbs: [{ texto: 'DEU CERTO?' }, { texto: 'SOBROU?' }, { texto: 'E AGORA' }] };
  assert.deepEqual(canal.VALIDAR.titulos(bom), []);
  const semEmoji = { ...bom, titulos: [t('Sem emoji'), ...bom.titulos.slice(1)] };
  assert.match(canal.VALIDAR.titulos(semEmoji).join(), /título 1 não termina com emoji/);
  const repete = { ...bom, titulos: [t('Deu certo? 🤖'), ...bom.titulos.slice(1)] };
  assert.match(canal.VALIDAR.titulos(repete).join(), /thumb 1 repete o título/);
});

const PAUTA = (id) => ({ id, episodio: 'V5', titulo_provisorio: 'Quanto sobrou', pergunta: 'Sobrou?', pergunta_seguinte: 'E agora?', por_que_agora: 'gancho do V4', prova: [{ fato: '111 inscritos', fonte: 'youtube' }], broll: ['tela do payback'], short: '' });

test('pauta ganha id único, e roteiro e títulos ficam presos a ela', async () => {
  const b = base();
  const f = falso(
    bloco({ pautas: [PAUTA('p1'), PAUTA('p2')], recomendada: 'p1' }),
    bloco({ episodio: 'V5', titulo_de_trabalho: 'Sobrou', cenas: [1, 2, 3].map((n) => ({ n, titulo: `C${n}`, segundos: 20, fala: 'Olha isso…', broll: 'app' })), checklist_final: ['microfone'] }),
  );
  await rodarEGuardar(b, 'pauta', { chamar: f.chamar, bin: f.bin });
  const [p1] = b.canal.pautas.lista;
  assert.match(p1.id, /^p1-/);
  assert.equal(b.canal.pautas.recomendada, p1.id);
  await rodarEGuardar(b, 'roteiro', { pautaId: p1.id, chamar: f.chamar, bin: f.bin });
  assert.equal(b.canal.roteiros[p1.id].pauta.pergunta, 'Sobrou?');
  assert.match(f.recebidos[1].stdin, /A pauta aprovada/);
});

test('roteiro que abre com "hoje eu vou mostrar" é recusado', () => {
  const cenas = [{ titulo: 'A', segundos: 10, fala: 'Hoje eu vou mostrar o app' }, { titulo: 'B', segundos: 10, fala: 'x' }, { titulo: 'C', segundos: 10, fala: 'y' }];
  assert.match(canal.VALIDAR.roteiro({ titulo_de_trabalho: 't', cenas }).join(), /abrir mostrando o resultado/);
});

test('roteiro de pauta que não existe diz o que fazer', async () => {
  await assert.rejects(canal.rodar(base(), 'roteiro', { pautaId: 'nada', bin: '/x' }), /rode a pauta primeiro/);
});

test('todos os agentes carregam, com a bíblia no fim', () => {
  for (const nome of canal.AGENTES) {
    const a = canal.agente(nome);
    assert.equal(a.nome, nome);
    assert.match(a.corpo, /A bíblia do canal/);
    assert.ok(['opus', 'sonnet'].includes(a.modelo));
  }
});

test('extrairJson fica com o último bloco completo', () => {
  const t = '```json\n{"exemplo":1}\n```\n texto \n```json\n{"manchete":"x"}\n```';
  assert.equal(claude.extrairJson(t, ['manchete']).manchete, 'x');
});

test('teleprompter: fala com </script> não quebra a página', () => {
  const h = teleprompter.html({ episodio: 'V5', titulo_de_trabalho: 'T', cenas: [{ n: 1, titulo: 'A', segundos: 5, fala: 'oi </script><b>', broll: '' }], checklist_final: [] });
  assert.equal((h.match(/<\/script>/g) || []).length, 1);
  assert.match(h, /localStorage/);
});

const PESQUISA = { sugestoes: ['restauração do zero'], candidatas: ['#restauração', '#bancodobrável'], medidas: [{ tag: '#restauração', videos: 25, medianaViews: 1200, maiorViews: 90000, canais: 20 }], canal: [{ tag: '#formao', videos: 6, views: 6000 }] };

test('busca: conserta os Shorts que só têm hashtag, com hashtags medidas', async () => {
  const b = base();
  entregar((f) => f.youtube.videos.push({ id: 'h1', titulo: '#diy #formao', publicadoEm: '2026-09-17T00:00:00Z', duracao: 52, curto: true, views: 1111, curtidas: 11, comentarios: 2 }));
  b.perfil = { hashtagSerie: '#MeuCanal' };
  const item = { alvo: 'h1', titulo: 'O banco dobrável que eu montei 🤖', hashtags: ['#MeuCanal', '#restauração', '#formao'], descricao: 'Montei. #restauração', por_que: '#restauração tem mediana 1.200' };
  const f = falso(bloco({ itens: [item] }));
  const r = await rodarEGuardar(b, 'busca', { pesquisa: PESQUISA, chamar: f.chamar, bin: f.bin });
  assert.equal(r.ok, true);
  assert.deepEqual(b.canal.busca.h1.hashtags, item.hashtags);
  assert.match(f.recebidos[0].stdin, /"titulo_atual": "#diy #formao"/);
  assert.ok(!f.recebidos[0].stdin.includes('"id": "a"'), 'vídeo com título não é alvo');
  entregar();
});

test('busca: hashtag inventada, título sem emoji ou só hashtag não passam', () => {
  const e = { serie: '#MeuCanal', alvos: [{ id: 'h1' }], permitidas: new Set(['#meucanal', '#restauração', '#formao', '#diy']) };
  const base1 = { alvo: 'h1', titulo: 'Bom título 🤖', hashtags: ['#MeuCanal', '#restauração', '#formao'], descricao: 'd', por_que: 'p' };
  assert.deepEqual(canal.VALIDAR.busca({ itens: [base1] }, e), []);
  assert.match(canal.VALIDAR.busca({ itens: [{ ...base1, hashtags: ['#MeuCanal', '#formao', '#viralizei'] }] }, e).join(), /#viralizei" não foi medida/);
  assert.match(canal.VALIDAR.busca({ itens: [{ ...base1, hashtags: ['#restauração', '#formao', '#diy'] }] }, e).join(), /falta #MeuCanal/);
  assert.match(canal.VALIDAR.busca({ itens: [{ ...base1, titulo: 'Sem emoji' }] }, e).join(), /terminar com emoji/);
  assert.match(canal.VALIDAR.busca({ itens: [{ ...base1, titulo: '#diy #formao 🤖' }] }, e).join(), /só hashtag/);
  assert.deepEqual(canal.VALIDAR.busca({ itens: [{ ...base1, hashtags: ['#restauração', '#formao', '#diy'] }] }, { ...e, serie: '' }), [], 'sem hashtag de série no perfil, nada a cobrar');
  assert.match(canal.VALIDAR.busca({ itens: [] }, e).join(), /faltou o item do alvo h1/);
});

test('busca sem Short para consertar não chama o claude', async () => {
  const f = falso();
  const r = await canal.rodar(base(), 'busca', { pesquisa: PESQUISA, chamar: f.chamar, bin: f.bin });
  assert.equal(r.vazio, true);
  assert.equal(f.recebidos.length, 0);
});
