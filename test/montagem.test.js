'use strict';

/**
 * A pré-montagem do episódio longo. O que se protege: a lista do Montador passa pelas regras (take do
 * episódio, segundos que existem, b-roll de 1 a 8 s, toda cena com fala ou com o motivo); a timeline
 * põe as falas em sequência e os b-rolls por cima, sem passar do fim da cena; o FilmCraft recebe o
 * áudio de verdade de cada fala no tempo certo.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');

const montagem = require('../src/core/montagem');

const CTX = {
  roteiro: { cenas: [{ n: 1, titulo: 'ABERTURA' }, { n: 2, titulo: 'ONDE A GENTE PAROU' }] },
  takes: [{ id: 'a', nome: 'DJI_1.MP4', segundos: 74 }, { id: 'b', nome: 'IMG_1.MOV', segundos: 10 }],
};

test('regras da lista: take do episódio, segundos que existem, b-roll de 1 a 8 s, cena sem fala explicada', () => {
  const boa = { cortes: [{ cena: 1, papel: 'fala', take: 'a', de: 2, ate: 9 }, { cena: 1, papel: 'broll', take: 'b', de: 1, ate: 4 }, { cena: 2, papel: 'fala', take: 'a', de: 20, ate: 30 }] };
  assert.deepEqual(montagem.falhasDosCortes(boa, CTX), []);
  const ruim = { cortes: [{ cena: 1, papel: 'fala', take: 'z', de: 0, ate: 3 }, { cena: 1, papel: 'fala', take: 'a', de: 70, ate: 80 }, { cena: 1, papel: 'broll', take: 'b', de: 0, ate: 9.5 }, { cena: 7, papel: 'fala', take: 'a', de: 1, ate: 2 }] };
  const f = montagem.falhasDosCortes(ruim, CTX).join(' | ');
  assert.match(f, /"z" não está no material/);
  assert.match(f, /dentro do take DJI_1\.MP4 \(0 a 74 s\)/);
  assert.match(f, /b-roll tem de 1 a 8 s/);
  assert.match(f, /a cena 7 não existe/);
  assert.match(f, /a cena 2 \(ONDE A GENTE PAROU\) ficou sem fala/);
  // a cena sem fala, com o motivo em "faltas", passa
  assert.deepEqual(montagem.falhasDosCortes({ cortes: [boa.cortes[0]], faltas: ['cena 2: o trecho do V2 não está no material'] }, CTX), []);
});

test('timeline: falas em sequência; b-roll por cima, a partir do começo da cena, cortado no fim dela', () => {
  const { linha, segundos } = montagem.timeline([
    { cena: 1, papel: 'broll', take: 'b', de: 0, ate: 6 },
    { cena: 1, papel: 'fala', take: 'a', de: 10, ate: 14 },
    { cena: 1, papel: 'broll', take: 'b', de: 6, ate: 9 },
    { cena: 2, papel: 'fala', take: 'a', de: 20, ate: 25 },
  ]);
  assert.equal(segundos, 9);
  assert.deepEqual(linha.map((x) => [x.faixa, x.t, x.dur, x.som]), [['V1', 0, 4, true], ['V2', 0, 4, false], ['V1', 4, 5, true]]);
});

test('cena só de b-roll vai na faixa de baixo, com o som dela', () => {
  const { linha } = montagem.timeline([{ cena: 1, papel: 'broll', take: 'b', de: 0, ate: 3 }, { cena: 2, papel: 'fala', take: 'a', de: 0, ate: 2 }]);
  assert.deepEqual(linha.map((x) => [x.faixa, x.t, x.dur, x.som]), [['V1', 0, 3, true], ['V1', 3, 2, true]]);
});

test('FilmCraft: o quadro de cada corte no tempo da timeline e o áudio da fala do ponto certo do take', () => {
  const { linha } = montagem.timeline([{ cena: 1, papel: 'fala', take: 'a', de: 10, ate: 14 }, { cena: 1, papel: 'broll', take: 'b', de: 1, ate: 3 }]);
  const { importar, montarCom } = montagem.comandosDaPrevia({ linha, quadros: ['/q0.jpg', '/q1.jpg'], audios: [{ take: 'a', arquivo: '/a.m4a' }], projeto: '/p.fcproj' });
  assert.deepEqual(importar[2].params.paths, ['/q0.jpg', '/q1.jpg', '/a.m4a']);
  const cmds = montarCom([20, 21, 22]);
  const T = montagem.TICKS;
  assert.deepEqual(cmds[0].params, { item: 20, track: 'V1', seconds: 0, duration: 4 * T, audio: false });
  assert.deepEqual(cmds[1].params, { item: 22, track: 'A1', seconds: 0, sourceIn: 10 * T, duration: 4 * T, video: false });
  assert.deepEqual(cmds[2].params, { item: 21, track: 'V2', seconds: 0, duration: 2 * T, audio: false });
  assert.equal(cmds.at(-1).id, 'file.saveAs');
});

test('a lista em texto: cena por cena, com o tempo da montagem, o take, os segundos e o que faltou', () => {
  const m = { episodio: 'V3', segundos: 9, cortes: [{ cena: 1, papel: 'fala', take: 'a', nome: 'DJI_1.MP4', de: 10, ate: 14, texto: 'Esse banco aqui', porque: 'a tomada completa' }, { cena: 1, papel: 'broll', take: 'b', nome: 'IMG_1.MOV', de: 1, ate: 3, texto: 'a placa' }, { cena: 2, papel: 'fala', take: 'a', nome: 'DJI_1.MP4', de: 20, ate: 25 }], faltas: ['cena 2: sem o trecho do V2'] };
  const t = montagem.listaEmTexto(m, CTX);
  assert.match(t, /# Pré-montagem do V3 \(0:09\)/);
  assert.match(t, /## Cena 1: ABERTURA\n- \*\*0:00\*\* fala · DJI_1\.MP4 10–14 s · "Esse banco aqui" \(a tomada completa\)/);
  assert.match(t, /- \*\*0:00\*\* b-roll por cima · IMG_1\.MOV 1–3 s/);
  assert.match(t, /## Cena 2: ONDE A GENTE PAROU\n- \*\*0:04\*\* fala/);
  assert.match(t, /## O que faltou no material\n- cena 2: sem o trecho do V2/);
});

test('a entrega vai para "0. Pré-montagem" do episódio; refazer troca o arquivo em vez de duplicar', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-'));
  const mp4 = path.join(dir, 'pre-montagem-V3.mp4');
  fs.writeFileSync(mp4, 'v');
  const pastas = { RAIZ: [{ id: 'YT', name: '4. YouTube' }], YT: [{ id: 'E3', name: '3. A MESA' }, { id: 'E13', name: '13. OUTRO' }] };
  const arquivos = {};
  const chamadas = [];
  const drive = {
    filhas: async (pai) => pastas[pai] || [],
    pasta: async (nome, pai) => { chamadas.push(`pasta ${nome} em ${pai}`); return { id: 'PM' }; },
    arquivos: async (pai) => arquivos[pai] || [],
    enviar: async (_a, nome, pai) => { arquivos[pai] = [...(arquivos[pai] || []), { id: 'f1', name: nome }]; chamadas.push(`enviar ${nome}`); return { id: 'f1' }; },
    substituir: async (id) => { chamadas.push(`trocar ${id}`); return { id }; },
  };
  const b = { canalDrive: { pastaId: 'RAIZ' } };
  const r = await montagem.enviarPrevia(b, 'V3', [mp4], { drive });
  assert.equal(r.pasta, '3. A MESA / 0. Pré-montagem');
  await montagem.enviarPrevia(b, 'V3', [mp4], { drive });
  assert.deepEqual(chamadas, ['pasta 0. Pré-montagem em E3', 'enviar pre-montagem-V3.mp4', 'pasta 0. Pré-montagem em E3', 'trocar f1']);
});
