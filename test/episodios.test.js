'use strict';

/**
 * O episódio como unidade. Drive falso. O que se protege: o nome da pasta no padrão do canal; a etapa
 * deduzida do que existe; nunca uma SEGUNDA pasta para o mesmo número (renomeia); a "1. Editado!"
 * sempre dentro; e, o mais importante, a escrita no Drive só cria e renomeia pasta: não existe chamada
 * de apagar nem de mover neste módulo. Os casos do envio do Short estão em envio.test.js.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const os = require('node:os');

// o vídeo no ar (etapa "publicado") vem do retrato do YouTube da entrega
process.env.MOVIEIA_DIR_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-episodios-'));
const episodios = require('../src/core/episodios');
const entregas = require('../src/core/entregas');
const fatos = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'entregas', 'fatos-do-canal.json'), 'utf8'));
fatos.youtube.videos = [{ titulo: 'A MESA QUE EU FIZ COM SOBRAS DE MADEIRA 🤖', views: 3, link: 'l' }];
entregas.guardar('fatos', fatos);

test('o nome da pasta no padrão do canal: número, título, sem emoji e sem caractere que o Windows recusa', () => {
  assert.equal(episodios.nomeDaPasta('V3', 'A MESA QUE EU FIZ COM SOBRAS DE MADEIRA 🤖'), '3. A MESA QUE EU FIZ COM SOBRAS DE MADEIRA');
  assert.equal(episodios.nomeDaPasta('v12', 'Quanto sobrou? 50/50: tudo 💰'), '12. Quanto sobrou 50 50 tudo');
  assert.throws(() => episodios.nomeDaPasta('V4', '🤖'), /precisa de um título/);
  assert.throws(() => episodios.chave('quatro'), /V4/);
});

const item = (pasta, tipo = 'video') => ({ id: Math.random().toString(36), nome: 'x', tipo, pasta });
function base() {
  return {
    canalDrive: { pastaId: 'RAIZ', indice: { itens: [
      item('4. YouTube / 3. A MESA QUE EU FIZ COM SOBRAS DE MADEIRA'),
      item('4. YouTube / 3. A MESA QUE EU FIZ COM SOBRAS DE MADEIRA / 1. Editado!'),
      item('4. YouTube / 2. Montei a bancada'),
      item('1. Material Apoio / Identidade Visual', 'imagem'),
    ] } },
    canal: { pautas: { lista: [{ id: 'p1', episodio: 'V4', titulo_provisorio: 'O sistema', pergunta: '?' }] }, roteiros: { antigo: { episodio: 'V4', em: '2026-10-05', cenas: [] } }, titulos: {}, shorts: {}, analises: {} },
  };
}

test('a etapa é deduzida: publicado, gravado, roteiro — e o roteiro é achado pelo episódio', () => {
  const l = Object.fromEntries(episodios.listar(base()).map((e) => [e.episodio, e]));
  assert.equal(l.V3.etapa, 'publicado');
  assert.equal(l.V3.video.views, 3);
  assert.equal(l.V2.etapa, 'gravado');
  assert.equal(l.V4.etapa, 'roteiro', 'roteiro de uma pauta antiga do mesmo episódio conta');
  assert.equal(episodios.proximo(base()), 'V5');
});

/** Um Drive falso: guarda as pastas e TODAS as chamadas (método + url). */
function driveFalso(pastas) {
  const chamadas = [];
  let n = 0;
  const buscar = async (url, o = {}) => {
    const metodo = o.method || 'GET';
    chamadas.push(`${metodo} ${url}`);
    const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (metodo === 'POST') { const b = JSON.parse(o.body); const id = `novo${++n}`; pastas.push({ id, name: b.name, pai: b.parents[0] }); return ok({ id }); }
    if (metodo === 'PATCH') { const id = /files\/([^?]+)/.exec(url)[1]; pastas.find((p) => p.id === id).name = JSON.parse(o.body).name; return ok({ id }); }
    const q = decodeURIComponent(new URL(url).searchParams.get('q'));
    const pai = /'([^']+)' in parents/.exec(q)[1];
    const nome = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\'/g, "'");
    return ok({ files: pastas.filter((p) => p.pai === pai && (nome === undefined || p.name === nome)).map((p) => ({ id: p.id, name: p.name })) });
  };
  return { buscar, chamadas, token: async () => 'tk' };
}

test('a capa do episódio é o editado, ou o primeiro take enquanto não há editado; sem vídeo, nenhuma', () => {
  const i = (id, pasta, tipo = 'video') => ({ id, nome: id, tipo, pasta: `4. YouTube / ${pasta}` });
  const itens = [i('foto', '5. A', 'imagem'), i('take1', '5. A'), i('take2', '5. A'), i('solto', '6. B / 3. Extras'), i('t9', '7. C'), i('ed1', '7. C / 1. Editado!'), i('ed2', '7. C / 1. Editado!'), i('t10', '7. C')];
  const capa = Object.fromEntries(episodios.listar({ canal: { episodios: { V9: { titulo: 'só o título' } } }, canalDrive: { indice: { itens } } }).map((e) => [e.episodio, e.capa]));
  assert.deepStrictEqual(capa, { V5: 'take1', V6: null, V7: 'ed1', V9: null });
});

test('cria "N. TÍTULO" em 4. YouTube com a "1. Editado!" dentro; rodar de novo não duplica', async () => {
  const pastas = [{ id: 'YT', name: '4. YouTube', pai: 'RAIZ' }];
  const d = driveFalso(pastas);
  const b = base();
  episodios.definir(b, 'V4', { titulo: 'A ESTANTE ESTÁ FICANDO DO MEU JEITO 🤖' });
  const r = await episodios.criarPasta(b, 'V4', d);
  assert.equal(r.feito, 'criada');
  assert.equal(r.nome, '4. A ESTANTE ESTÁ FICANDO DO MEU JEITO');
  assert.ok(pastas.some((p) => p.name === '1. Editado!' && p.pai === r.id));
  assert.equal(b.canal.episodios.V4.pastaId, r.id);
  const antes = pastas.length;
  assert.equal((await episodios.criarPasta(b, 'V4', d)).feito, 'já existia');
  assert.equal(pastas.length, antes, 'nenhuma pasta nova');
});

test('pasta do episódio já existe com outro nome: renomeia, nunca cria a segunda', async () => {
  const pastas = [{ id: 'YT', name: '4. YouTube', pai: 'RAIZ' }, { id: 'E3', name: '3.', pai: 'YT' }];
  const d = driveFalso(pastas);
  const b = base();
  episodios.definir(b, 'V3', { titulo: 'A MESA QUE EU FIZ COM SOBRAS DE MADEIRA 🤖' });
  const r = await episodios.criarPasta(b, 'V3', d);
  assert.equal(r.feito, 'renomeada');
  assert.equal(pastas.filter((p) => p.pai === 'YT').length, 1);
  assert.equal(pastas.find((p) => p.id === 'E3').name, '3. A MESA QUE EU FIZ COM SOBRAS DE MADEIRA');
  assert.ok(d.chamadas.every((c) => /^(GET|POST|PATCH) /.test(c)), 'só lê, cria e renomeia');
});

test('sem título não cria pasta', async () => {
  await assert.rejects(episodios.criarPasta(base(), 'V9', driveFalso([{ id: 'YT', name: '4. YouTube', pai: 'RAIZ' }])), /o V9 ainda não tem título: escreva em Central → Episódios, no campo do V9/);
});
