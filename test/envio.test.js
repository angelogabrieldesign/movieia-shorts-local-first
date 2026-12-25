'use strict';

/**
 * O envio do Short com o texto de cada rede. Drive falso, guardando também o conteúdo do que sobe.
 *
 * O que se protege: SEMPRE vai o `.post.json` ao lado do vídeo, no formato v1; a pasta com episódio é
 * "4. YouTube/<ep>/2. Shorts"; sem episódio, a da raiz com "Shorts" no nome ou a próxima "N. Shorts"
 * livre; reenviar troca os dois arquivos
 * no mesmo id; só o Short pronto sai; e a escrita no Drive não sabe apagar nem mover.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.MOVIEIA_HOJE = '2026-10-24T18:40';
const envio = require('../src/core/envio');

/** Um Drive falso: pastas, arquivos (com o conteúdo) e TODAS as chamadas (método + url). */
function driveFalso(pastas, arquivos = []) {
  const chamadas = [];
  let n = 0;
  let pendente = null;
  const ok = (j, extra = {}) => ({ ok: true, status: 200, json: async () => j, ...extra });
  const buscar = async (url, o = {}) => {
    const u = String(url);
    const metodo = o.method || 'GET';
    chamadas.push(`${metodo} ${u}`);
    if (u.includes('/upload/drive/v3/files?uploadType=resumable')) {
      const b = JSON.parse(o.body);
      pendente = { name: b.name, pai: b.parents[0], tipo: o.headers['x-upload-content-type'] };
      return ok({}, { headers: { get: () => 'https://www.googleapis.com/upload/drive/v3/files?upload_id=X' } });
    }
    const troca = /\/upload\/drive\/v3\/files\/([^?]+)\?uploadType=resumable/.exec(u);
    if (troca) {
      const alvo = decodeURIComponent(troca[1]);
      if (!arquivos.some((x) => x.id === alvo)) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
      pendente = { troca: alvo };
      return ok({}, { headers: { get: () => 'https://www.googleapis.com/upload/drive/v3/files?upload_id=Y' } });
    }
    if (metodo === 'PUT') {
      const conteudo = Buffer.from(o.body).toString('utf8');
      if (pendente.troca) {
        const a = arquivos.find((x) => x.id === pendente.troca);
        Object.assign(a, { conteudo, trocas: (a.trocas || 0) + 1 });
        return ok({ id: a.id, name: a.name });
      }
      const id = `arq${++n}`;
      arquivos.push({ id, name: pendente.name, pai: pendente.pai, tipo: pendente.tipo, conteudo });
      return ok({ id, name: pendente.name });
    }
    if (metodo === 'POST') {
      const b = JSON.parse(o.body);
      const id = `pasta${++n}`;
      pastas.push({ id, name: b.name, pai: b.parents[0] });
      return ok({ id });
    }
    const q = new URL(u).searchParams.get('q') || '';
    const pai = /'([^']+)' in parents/.exec(q)[1];
    if (q.includes("mimeType != '")) return ok({ files: arquivos.filter((a) => a.pai === pai).map((a) => ({ id: a.id, name: a.name })) });
    const nome = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\'/g, "'");
    return ok({ files: pastas.filter((p) => p.pai === pai && (nome === undefined || p.name === nome)).map((p) => ({ id: p.id, name: p.name })) });
  };
  return { buscar, chamadas, token: async () => 'tk', pastas, arquivos };
}

function baseComShort({ estado = 'pronto', pasta = '4. YouTube / 3. A MESA / 1. Editado!' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-envio-'));
  const arquivo = path.join(dir, 'sh1.mp4');
  fs.writeFileSync(arquivo, 'video');
  return {
    perfil: { canal: 'Meu Canal', hashtags: ['#restauracao', '#marcenaria'], hashtagSerie: '#MeuCanal' },
    canalDrive: { pastaId: 'RAIZ' },
    canal: { shorts: { sh1: { id: 'sh1', estado, arquivo, gancho: 'Será que aguenta o peso? 🤖', textos: [], cta: 'Tá no perfil', inicio: 12, fim: 54, formato: 'Corte', legenda: false, take: { id: 't', nome: 'EP-3.mp4', pasta } } } },
  };
}

const RAIZ_DO_DRIVE = () => [{ id: 'C2', name: '1. Artes', pai: 'RAIZ' }, { id: 'YT', name: '4. YouTube', pai: 'RAIZ' }, { id: 'P7', name: '5. Capas', pai: 'RAIZ' }, { id: 'E3', name: '3. A MESA', pai: 'YT' }];
const lerPost = (d) => JSON.parse(d.arquivos.find((a) => a.name.endsWith('.post.json')).conteudo);

test('com episódio: vídeo e .post.json lado a lado em "4. YouTube/<ep>/2. Shorts", no contrato v1', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  const b = baseComShort();
  const r = await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });

  const pastaShorts = d.pastas.find((p) => p.name === '2. Shorts');
  assert.equal(pastaShorts.pai, 'E3', 'dentro da pasta do episódio certo');
  assert.deepEqual(d.arquivos.map((a) => [a.name, a.pai, a.tipo]), [
    ['Será que aguenta o peso.mp4', pastaShorts.id, 'video/mp4'],
    ['Será que aguenta o peso.post.json', pastaShorts.id, 'application/json'],
  ]);
  // o mesmo nome base nos dois: é assim que quem lê a pasta junta o par
  assert.deepEqual(lerPost(d), {
    contrato: 'shorts→calendario',
    versao: 1,
    shortId: 'sh1',
    marca: 'Meu Canal',
    episodio: 'V3',
    titulo: 'Será que aguenta o peso? 🤖',
    duracaoS: 42,
    aprovadoEm: '2026-10-24T18:40',
    sugestaoQuando: null,
    textos: {
      tiktok: { legenda: 'Tá no perfil\n\n#restauracao #marcenaria #MeuCanal' },
      youtube: { titulo: 'Será que aguenta o peso? 🤖', legenda: 'Tá no perfil\n\n#restauracao #marcenaria #MeuCanal' },
      instagram: { legenda: 'Tá no perfil\n\n#restauracao #marcenaria #MeuCanal' },
    },
  });
  assert.equal(r.episodio, 'V3');
  assert.ok(r.jsonId, 'guarda o id do .post.json, para o reenvio trocar o mesmo');
  // enviado ao Drive = APROVADO: entra no que o Cortes aprende
  assert.deepEqual(b.canal.shortsAprovados.map((a) => [a.id, a.episodio]), [['sh1', 'V3']]);
  assert.equal(b.canal.posts, undefined, 'o MovieIA não cria post: publicar não é deste app');
});

test('sem episódio: a pasta da raiz com "Shorts" no nome, e nunca "2. Shorts" na raiz', async () => {
  // a raiz deste Drive vai até o 5: a pasta nova é a "6. Shorts"
  const d = driveFalso(RAIZ_DO_DRIVE());
  await envio.enviarShort(baseComShort({ pasta: 'Quintal / brutos' }), 'sh1', { drive: envio.clienteDrive(d) });
  const nova = d.pastas.find((p) => /shorts/i.test(p.name));
  assert.deepEqual([nova.name, nova.pai], ['6. Shorts', 'RAIZ']);
  assert.ok(!d.pastas.some((p) => p.name === '2. Shorts'));
  assert.equal(lerPost(d).episodio, null);
  assert.deepEqual(d.arquivos.map((a) => a.pai), [nova.id, nova.id]);

  // já existe uma pasta de Shorts na raiz: usa ela, não cria outra
  const d2 = driveFalso([...RAIZ_DO_DRIVE(), { id: 'SH8', name: '6. Shorts', pai: 'RAIZ' }]);
  await envio.enviarShort(baseComShort({ pasta: 'Quintal' }), 'sh1', { drive: envio.clienteDrive(d2) });
  assert.equal(d2.pastas.filter((p) => /shorts/i.test(p.name)).length, 1);
  assert.deepEqual(d2.arquivos.map((a) => a.pai), ['SH8', 'SH8']);
});

test('nome repetido na pasta: o par inteiro ganha "(2)" — vídeo e .post.json com o mesmo nome base', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  d.pastas.push({ id: 'SH', name: '2. Shorts', pai: 'E3' });
  d.arquivos.push({ id: 'velho', name: 'Será que aguenta o peso.mp4', pai: 'SH' });
  await envio.enviarShort(baseComShort(), 'sh1', { drive: envio.clienteDrive(d) });
  assert.deepEqual(d.arquivos.slice(1).map((a) => a.name), ['Será que aguenta o peso (2).mp4', 'Será que aguenta o peso (2).post.json']);
});

test('repetir não envia de novo; versão nova troca os DOIS arquivos no mesmo id', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  const b = baseComShort();
  await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });
  assert.equal((await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) })).jaEstava, true);
  assert.equal(d.arquivos.length, 2);

  const sh = b.canal.shorts.sh1;
  fs.writeFileSync(sh.arquivo, 'video editado');
  fs.utimesSync(sh.arquivo, new Date(), new Date(Date.now() + 5000));
  sh.cta = 'Olha no perfil';
  const r = await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });
  assert.equal(r.trocado, true);
  assert.deepEqual(d.arquivos.map((a) => [a.name, a.trocas]), [['Será que aguenta o peso.mp4', 1], ['Será que aguenta o peso.post.json', 1]]);
  assert.equal(d.arquivos[0].conteudo, 'video editado');
  assert.match(lerPost(d).textos.tiktok.legenda, /^Olha no perfil/);
  assert.equal(envio.shortNoDrive(sh), true);
  // o aprendizado do Cortes fica com o texto que foi de verdade (o "final" é o do último envio)
  assert.deepEqual(b.canal.shortsAprovados.map((x) => [x.id, x.final.cta]), [['sh1', 'Olha no perfil']]);
});

test('Short enviado sem o .post.json: ao reenviar, ganha o .post.json ao lado do vídeo de lá', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  d.pastas.push({ id: 'SH', name: '2. Shorts', pai: 'E3' });
  d.arquivos.push({ id: 'antigo', name: 'Será que aguenta o peso.mp4', pai: 'SH' });
  const b = baseComShort();
  // um registro antigo: sem jsonId e sem pastaId
  b.canal.shorts.sh1.drive = { id: 'antigo', nome: 'Será que aguenta o peso.mp4', episodio: 'V3', pasta: '3. A MESA / 2. Shorts', link: 'https://drive.google.com/drive/folders/SH', em: '2026-10-20T10:00', versao: 1 };
  const r = await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });
  assert.equal(r.trocado, true);
  assert.deepEqual(d.arquivos.map((a) => [a.name, a.pai]), [['Será que aguenta o peso.mp4', 'SH'], ['Será que aguenta o peso.post.json', 'SH']]);
  assert.equal(lerPost(d).episodio, 'V3');
  assert.equal(b.canal.shorts.sh1.drive.jsonId, d.arquivos[1].id, 'o próximo reenvio troca este, não cria outro');
  assert.equal(envio.shortNoDrive(b.canal.shorts.sh1), true);
});

test('Short sem o .post.json e com o vídeo IGUAL ao de lá: ainda assim não "já está", falta o .post.json', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  d.pastas.push({ id: 'SH', name: '2. Shorts', pai: 'E3' });
  d.arquivos.push({ id: 'antigo', name: 'Será que aguenta o peso.mp4', pai: 'SH' });
  const b = baseComShort();
  const sh = b.canal.shorts.sh1;
  sh.drive = { id: 'antigo', nome: 'Será que aguenta o peso.mp4', episodio: 'V3', link: 'https://drive.google.com/drive/folders/SH', versao: Math.round(fs.statSync(sh.arquivo).mtimeMs) };
  assert.equal(envio.shortNoDrive(sh), false);
  // para a mesa ele ESTÁ no Drive (o vídeo de lá é o de agora)
  assert.equal(envio.videoNoDrive(sh), true);
  const r = await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });
  assert.equal(r.jaEstava, undefined);
  assert.ok(d.arquivos.some((a) => a.name === 'Será que aguenta o peso.post.json'));
});

test('o Short foi apagado no Drive: a troca não acha o arquivo e envia um par novo', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  const b = baseComShort();
  await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });
  d.arquivos.length = 0;
  fs.utimesSync(b.canal.shorts.sh1.arquivo, new Date(), new Date(Date.now() + 5000));
  const r = await envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) });
  assert.equal(r.trocado, undefined);
  assert.deepEqual(d.arquivos.map((a) => a.name), ['Será que aguenta o peso.mp4', 'Será que aguenta o peso.post.json']);
});

test('Short que não passou na conferência de privacidade NÃO sai do computador', async () => {
  const d = driveFalso(RAIZ_DO_DRIVE());
  const b = baseComShort({ estado: 'revisar' });
  await assert.rejects(envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) }), /pronto e conferido/);
  assert.equal(d.chamadas.length, 0, 'nem chegou a falar com o Drive');
  assert.equal(b.canal.shortsAprovados, undefined, 'e não conta como aprovado');
});

test('episódio sem pasta no Drive: avisa, não cria pasta solta; sem a pasta da marca, diz como configurar', async () => {
  const d = driveFalso([{ id: 'YT', name: '4. YouTube', pai: 'RAIZ' }]);
  await assert.rejects(envio.enviarShort(baseComShort(), 'sh1', { drive: envio.clienteDrive(d) }), /o V3 ainda não tem pasta/);
  assert.equal(d.pastas.length, 1);
  const b = baseComShort();
  delete b.canalDrive;
  await assert.rejects(envio.enviarShort(b, 'sh1', { drive: envio.clienteDrive(d) }), /drive pasta <link>/);
});

test('a escrita no Drive não sabe apagar nem mover: não há DELETE, lixeira nem troca de pasta no código', () => {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'envio.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/DELETE|trashed\s*:|trashed":|addParents|removeParents|\/trash/i.test(codigo));
  // POST = criar pasta e abrir o envio; PATCH = abrir a troca do conteúdo; PUT = os bytes
  assert.deepEqual([...new Set([...codigo.matchAll(/method: '(\w+)'/g)].map((m) => m[1]))].sort(), ['PATCH', 'POST', 'PUT']);
});
