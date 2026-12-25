'use strict';

/** O caminho da pasta: a pasta-mãe pode ter qualquer nome com "Youtube", e Short pronto não é material. */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');

const pastas = require('../src/core/pastas');
const falas = require('../src/core/falas');
const shorts = require('../src/core/shorts');

test('o episódio sai de qualquer pasta-mãe com "Youtube" no nome', () => {
  for (const mae of ['Youtube', '4. YouTube', 'Meus vídeos do youtube']) {
    assert.equal(pastas.episodioDaPasta(`${mae} / 03. Mesa`), 'V3', mae);
    const base = { canalDrive: { indice: { itens: [
      { id: 'a', nome: 'a.mov', tipo: 'video', segundos: 30, pasta: `${mae} / 3. Mesa` },
      { id: 'b', nome: 'b.mp4', tipo: 'video', segundos: 300, pasta: `${mae} / 3. Mesa / 1. Editado!` },
      { id: 'c', nome: 'c.mp4', tipo: 'video', segundos: 30, pasta: `${mae} / 3. Mesa / 2. Shorts` },
      { id: 'e', nome: 'e.mp4', tipo: 'video', segundos: 600, pasta: `${mae} / 3. Mesa / 1. Editado` },
      { id: 'd', nome: 'd.mov', tipo: 'video', segundos: 30, pasta: `${mae} / 13. Outra` },
    ] } } };
    assert.deepEqual(falas.takesDoEpisodio(base, 'V3').map((t) => t.id), ['a'], mae);
  }
  for (const nao of ['Youtube', 'Viagem / 3. Mesa', 'Youtube / Sem número', '']) assert.equal(pastas.episodioDaPasta(nao), null, nao);
});

test('Short pronto não volta como material, nem o da pasta da raiz', () => {
  const v = (id, pasta) => ({ id, nome: `${id}.mp4`, tipo: 'video', segundos: 30, pasta });
  const base = { canalDrive: { indice: { itens: [v('take', 'Viagem'), v('ep', 'Youtube / 1. A / 2. Shorts'), v('raiz', '8. Shorts'), v('solta', 'Shorts'), v('bruto', 'Shorts de viagem')] } } };
  assert.deepEqual(shorts.catalogo(base).map((c) => c.id), ['take', 'bruto']);
});

test('o envio e a leitura concordam sobre qual é a pasta de Shorts', async () => {
  const { pastaSemEpisodio } = require('../src/core/envio');
  const drive = (nomes) => ({ filhas: async () => nomes.map((name, i) => ({ id: `p${i}`, name })), pasta: async (nome) => ({ id: `nova ${nome}` }) });
  assert.equal((await pastaSemEpisodio(drive(['1. Artes', 'Shorts de viagem']), 'R')).nome, '2. Shorts', 'a de gravações não vira destino');
  assert.equal((await pastaSemEpisodio(drive(['1. Artes', '4. Shorts']), 'R')).id, 'p1');
});
