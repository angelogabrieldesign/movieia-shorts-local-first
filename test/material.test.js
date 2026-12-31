'use strict';

/**
 * O material do canal no Drive. O Drive é falso. O que se protege: o índice desce nas subpastas e diz
 * onde cada arquivo mora; o download não deixa arquivo pela metade; os agentes recebem nomes, não ids.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const material = require('../src/core/material');

const json = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });

test('no MovieIA, a conexão do material é a mesma do envio (uma só)', () => {
  // o envio precisa escrever, e dois logins na mesma conta não protegeriam nada: o que protege é o
  // envio nunca apagar nem mover
  assert.equal(material.NOME, 'google');
  assert.deepEqual(material.ESCOPOS, ['https://www.googleapis.com/auth/drive']);
});

test('o link da pasta vira o id', () => {
  assert.equal(material.idDaPasta('https://drive.google.com/drive/folders/ID_DE_EXEMPLO_0000000000000000001?usp=share_link'), 'ID_DE_EXEMPLO_0000000000000000001');
  assert.throws(() => material.idDaPasta('https://youtube.com'), /não reconheci/);
});

test('o índice desce nas subpastas e marca o tipo e o vertical', async () => {
  const pastas = {
    raiz: [{ id: 'p3', name: 'V3', mimeType: 'application/vnd.google-apps.folder' }, { id: 'f0', name: 'logo.png', mimeType: 'image/png', size: '2000000' }],
    p3: [{ id: 'f1', name: 'take 2.mov', mimeType: 'video/quicktime', size: '850000000', videoMediaMetadata: { durationMillis: '95000', width: 1080, height: 1920 } }, { id: 'f2', name: 'thumb.psd', mimeType: 'application/octet-stream' }],
  };
  const buscar = async (url) => json({ files: pastas[/'([\w]+)' in parents/.exec(decodeURIComponent(url.replace(/\+/g, ' ')))[1]] || [] });
  const base = { canalDrive: { pastaId: 'raiz' } };
  const ind = await material.atualizar(base, { buscar, token: async () => 'tk' });
  const take = ind.itens.find((i) => i.id === 'f1');
  assert.deepEqual([take.pasta, take.tipo, take.segundos, take.vertical, take.mb], ['V3', 'video', 95, true, 850]);
  assert.equal(ind.itens.find((i) => i.id === 'f2').tipo, 'imagem');
  const ag = material.paraAgente(base);
  assert.deepEqual(ag.pastas.V3, ['take 2.mov (95 s, vertical)', 'thumb.psd']);
  assert.ok(!JSON.stringify(ag).includes('f1'), 'o agente recebe nomes, não ids');
});

test('download vai inteiro ou não vai', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mat-'));
  const destino = path.join(dir, 'takes', 'take.mov');
  const ok = async () => ({ ok: true, body: new Response('conteudo do take').body });
  await material.cliente({ buscar: ok, token: async () => 'tk' }).baixar('f1', destino);
  assert.equal(fs.readFileSync(destino, 'utf8'), 'conteudo do take');
  assert.ok(!fs.existsSync(`${destino}.baixando`));
  const falha = async () => ({ ok: false, status: 403 });
  await assert.rejects(material.cliente({ buscar: falha, token: async () => 'tk' }).baixar('f1', path.join(dir, 'x.mov')), /403/);
  assert.ok(!fs.existsSync(path.join(dir, 'x.mov')));
});

test('sem pasta definida, diz o comando', async () => {
  await assert.rejects(material.atualizar({}, {}), /drive pasta <link/);
});

test('Nota Fiscal e Documentos ficam fora do índice (dado de comprador)', async () => {
  const pastas = {
    raiz: [
      { id: 'nf', name: '2. Nota Fiscal', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'doc', name: '3. Documentos', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'cr', name: '1. Artes', mimeType: 'application/vnd.google-apps.folder' },
    ],
    nf: [{ id: 'x', name: 'NF 1 - Maria Sigilo.pdf', mimeType: 'application/pdf' }],
    doc: [{ id: 'y', name: 'CNPJ.pdf', mimeType: 'application/pdf' }],
    cr: [{ id: 'z', name: 'logo.svg', mimeType: 'image/svg+xml' }],
  };
  const pedidos = [];
  const buscar = async (url) => {
    const id = /'([\w]+)' in parents/.exec(decodeURIComponent(url.replace(/\+/g, ' ')))[1];
    pedidos.push(id);
    return json({ files: pastas[id] || [] });
  };
  const base = { canalDrive: { pastaId: 'raiz' } };
  const ind = await material.atualizar(base, { buscar, token: async () => 'tk' });
  assert.deepEqual(ind.itens.map((i) => i.nome), ['logo.svg']);
  assert.ok(!pedidos.includes('nf') && !pedidos.includes('doc'), 'nem abre a pasta');
  assert.deepEqual(ind.pulou, ['2. Nota Fiscal', '3. Documentos']);
  assert.ok(!JSON.stringify(base).includes('Maria Sigilo'));
});

test('Olho v2: 5 quadros espalhados por vídeo, linha do tempo, e a pasta de quadros some', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olho-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  const base = { projetoRemotion: dir, canal: {}, canalDrive: { indice: { itens: [{ id: 'v1', nome: 'IMG.MOV', pasta: '3.', tipo: 'video', segundos: 10 }] } } };
  const tempos = [];
  let pastaVista;
  const extrair = async ({ t, destino }) => { tempos.push(t); pastaVista = path.dirname(destino); fs.writeFileSync(destino, 'jpg'); return true; };
  const resposta = { takes: [{ id: 'v1', descricao: 'caminhada até os Correios e pacote na mão', tipo: 'pedido', temDados: false, momentos: [{ de: 0, ate: 6, o_que: 'rua e fachada', temDados: false }, { de: 6, ate: 12, o_que: 'pacote com etiqueta', temDados: true }] }] };
  const chamar = async ({ stdin }) => { assert.match(stdin, /- 5 s: /); return { ok: true, texto: '```json\n' + JSON.stringify(resposta) + '\n```' }; };
  const r = await material.olhar(base, { bin: '/falso', chamar, token: 'tk', extrair });
  assert.equal(r.novas, 1);
  assert.deepEqual(tempos, [1, 3, 5, 7, 9], '5 quadros espalhados, no meio de cada quinto');
  const d = base.canalDrive.descricoes.v1;
  assert.equal(d.temDados, true, 'um trecho com dado marca o vídeo inteiro');
  assert.equal(d.momentos[1].ate, 10, 'o trecho não passa da duração do vídeo');
  assert.ok(!fs.existsSync(pastaVista), 'os quadros (podem mostrar dado) são apagados');
});

// ── a catalogação não fica presa numa leitura de vídeo que travou ──

test('prazo de verdade: o processo que abre um NETO preso é interrompido, e o neto morre junto', { skip: process.platform === 'win32' && 'grupo de processos é do Unix' }, async () => {
  const shorts = require('../src/core/shorts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neto-'));
  const marca = `neto-preso-${Date.now()}`;
  const f = path.join(dir, 'pai.js');
  // o caso real: o Node de fora abre o ffmpeg, que trava segurando a saída
  fs.writeFileSync(f, `const { spawn } = require('child_process'); spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000) // ${marca}'], { stdio: 'inherit' }); setTimeout(() => {}, 60000);`);
  const t = Date.now();
  await assert.rejects(shorts.rodarNode([f], { tempoLimite: 1200 }), /passou de \d+ s e foi interrompido/);
  assert.ok(Date.now() - t < 6000, 'não ficou esperando o neto');
  await new Promise((r) => setTimeout(r, 400));
  const vivos = require('node:child_process').execSync(`pgrep -f ${marca} || true`).toString().trim();
  assert.equal(vivos, '', 'o neto não fica vivo para trás');
  assert.equal((await shorts.rodarNode(['-e', 'console.log(42)'])).trim(), '42');
  await assert.rejects(shorts.rodarNode(['-e', 'process.exit(3)']), /falhou/);
});

test('o Olho: vídeo de que não sai quadro é anotado e não segura os outros; cada lote é gravado', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olho-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'));
  fs.mkdirSync(path.join(proj, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  fs.writeFileSync(path.join(proj, 'package.json'), '{}');
  const v = (id) => ({ id, nome: `${id}.MOV`, pasta: '4. YouTube / 5.', tipo: 'video', segundos: 10, vertical: true });
  const base = { projetoRemotion: proj, canal: {}, canalDrive: { indice: { itens: ['a', 'travado', 'b', 'c'].map(v) }, descricoes: {} } };
  const gravacoes = [];
  const r = await material.olhar(base, {
    diretorioDados: dir, bin: '/falso', token: 'tk',
    // o vídeo "travado" nunca entrega quadro (o prazo estourou); os outros entregam
    extrair: async ({ id, destino }) => { if (id === 'travado') throw new Error('passou do prazo'); fs.writeFileSync(destino, 'jpg'); return true; },
    chamar: async ({ stdin }) => ({ ok: true, texto: '```json\n' + JSON.stringify({ takes: ['a', 'b', 'c'].filter((id) => stdin.includes(`id=${id} `)).map((id) => ({ id, descricao: `vídeo ${id}`, tipo: 'produto', temDados: false, momentos: [{ de: 0, ate: 5, o_que: 'mão montando' }] })) }) + '\n```' }),
    aoGuardar: (d) => gravacoes.push(Object.keys(d).length),
  });
  assert.equal(r.novas, 3);
  assert.deepEqual(r.semLeitura, ['travado.MOV']);
  assert.deepEqual(Object.keys(base.canalDrive.descricoes).sort(), ['a', 'b', 'c']);
  assert.deepEqual(gravacoes, [2, 3], 'gravou depois de cada lote, não só no fim');
});

// ── as pastas da vez ──

const DIR = 'application/vnd.google-apps.folder';
const video = (id, name) => ({ id, name, mimeType: 'video/mp4', videoMediaMetadata: { durationMillis: '30000' } });
function driveFalso() {
  const arvore = {
    raizvez: [{ id: 'yt', name: '4. YouTube', mimeType: DIR }, { id: 'nf', name: 'Nota Fiscal', mimeType: DIR }, video('solto', 'solto.mp4')],
    yt: [{ id: 'gr', name: '13. Fornada', mimeType: DIR }, { id: 'gr2', name: '13. Fornada 2', mimeType: DIR }, { id: 'pr', name: '5. Quintal', mimeType: DIR }],
    gr: [video('g1', 'g1.mp4'), { id: 'grd', name: 'drone', mimeType: DIR }], grd: [video('g2', 'g2.mp4')], gr2: [video('x1', 'x1.mp4')], pr: [video('p1', 'p1.mp4')], nf: [video('segredo', 'nota.mp4')],
  };
  const lidas = [];
  const buscar = async (url) => {
    const q = decodeURIComponent(url.replace(/\+/g, ' '));
    const id = /'(\w+)' in parents/.exec(q)[1];
    lidas.push(id);
    return json({ files: (arvore[id] || []).filter((f) => !/mimeType = /.test(q) || f.mimeType === DIR) });
  };
  return { arvore, lidas, opcoes: { buscar, token: async () => 'tk' } };
}

test('pastas da vez: navegar mostra um nível, sem as pastas protegidas; só vale id que o Drive mostrou', async () => {
  const { lidas, opcoes } = driveFalso();
  const base = { canalDrive: { pastaId: 'raizvez' } };
  await assert.rejects(material.navegar(base, { id: 'nuncavisto', ...opcoes }), /a partir do começo/);
  assert.deepEqual((await material.navegar(base, opcoes)).map((p) => p.nome), ['4. YouTube']);
  assert.deepEqual(lidas, ['raizvez'], 'um nível, uma pergunta');
  assert.throws(() => material.escolherPastas(base, ['nf']), /não reconheci/);
  assert.throws(() => material.escolherPastas(base, []), /pelo menos uma/);
  await material.navegar(base, { id: 'yt', ...opcoes });
  assert.deepEqual(material.escolherPastas(base, ['yt', 'gr']).map((p) => p.id), ['yt'], 'a de cima cobre a de dentro');
  assert.deepEqual(material.escolherPastas(base, ['gr', 'gr2']).map((p) => p.id), ['gr', 'gr2'], 'nome parecido não é estar dentro');
});

test('pastas da vez: atualizar lê só as escolhidas e não mexe no resto do índice', async () => {
  const { arvore, lidas, opcoes } = driveFalso();
  const base = { canalDrive: { pastaId: 'raizvez' } };
  await material.atualizar(base, opcoes);
  assert.equal(base.canalDrive.indice.itens.length, 5);
  await material.navegar(base, opcoes); await material.navegar(base, { id: 'yt', ...opcoes });
  material.escolherPastas(base, ['gr']);
  arvore.gr = [video('g3', 'novo.mp4'), video('p1', 'p1.mp4')]; // o g1 saiu, o p1 veio do quintal
  lidas.length = 0;
  await material.atualizar(base, opcoes);
  assert.deepEqual(lidas, ['gr'], 'não leu o Drive inteiro');
  const itens = base.canalDrive.indice.itens;
  assert.deepEqual(itens.map((i) => i.id).sort(), ['g3', 'p1', 'solto', 'x1']);
  assert.equal(itens.find((i) => i.id === 'g3').pasta, '4. YouTube / 13. Fornada', 'o caminho continua inteiro');
  assert.deepEqual(itens.filter((i) => material.naVez(base, i)).map((i) => i.id).sort(), ['g3', 'p1']);
  lidas.length = 0;
  await material.atualizar(base, { ...opcoes, tudo: true });
  assert.ok(lidas.includes('raizvez') && lidas.includes('pr'));
});

test('pastas da vez: o que já saiu do app não conta como vídeo por assistir', async () => {
  const { opcoes } = driveFalso();
  const v = (id, pasta) => ({ id, nome: id, tipo: 'video', segundos: 30, pasta });
  const base = { canalDrive: { pastaId: 'raizvez', indice: { itens: [v('a', '4. YouTube / 5. Quintal'), v('b', '4. YouTube / 5. Quintal / 2. Shorts')] }, descricoes: { a: { momentos: [] } } } };
  const [yt] = await material.navegar(base, opcoes);
  assert.deepEqual([yt.videos, yt.assistidos], [1, 1]);
});

test('trocar a pasta da marca esquece as pastas da vez da marca anterior', () => {
  const base = { canalDrive: { pastaId: 'raizantiga1234567890', daVez: [{ id: 'a', caminho: 'A' }], indice: { itens: [{ id: 'v' }] }, descricoes: { v: {} } } };
  material.definirPasta(base, 'raizantiga1234567890');
  assert.equal(base.canalDrive.daVez.length, 1);
  assert.equal(base.canalDrive.indice.itens.length, 1);
  material.definirPasta(base, 'raiznova12345678901234');
  assert.deepEqual(base.canalDrive.daVez, []);
  assert.equal(base.canalDrive.indice, undefined, 'os vídeos da raiz antiga não ficam na tela');
  assert.ok(base.canalDrive.descricoes.v, 'o que a IA já assistiu fica: vai por id');
});

test('pastas vistas em outra raiz não podem ser abertas ou escolhidas', async () => {
  const { opcoes } = driveFalso();
  const antiga = { canalDrive: { pastaId: 'raizvez' } };
  await material.navegar(antiga, opcoes);
  const nova = { canalDrive: { pastaId: 'outraraiz' } };
  await assert.rejects(material.navegar(nova, { id: 'yt', ...opcoes }), /a partir do começo/);
  assert.throws(() => material.escolherPastas(nova, ['yt']), /não reconheci/);
  assert.throws(() => material.escolherPastas(nova, 'yt'), /pastas/);
});

test('uma pasta compartilhada entre raízes mantém o caminho de cada raiz', async () => {
  const pastas = {
    raizA: [{ id: 'raizB', name: 'B' }],
    raizB: [{ id: 'comum', name: 'Comum' }],
    comum: [{ id: 'filha', name: 'Filha' }],
  };
  const buscar = async (url) => json({ files: pastas[/'(\w+)' in parents/.exec(decodeURIComponent(url.replace(/\+/g, ' ')))[1]] || [] });
  const opcoes = { buscar, token: async () => 'tk' };
  const a = { canalDrive: { pastaId: 'raizA' } };
  const b = { canalDrive: { pastaId: 'raizB' } };
  await material.navegar(a, opcoes);
  await material.navegar(a, { ...opcoes, id: 'raizB' });
  await material.navegar(b, opcoes);
  assert.equal((await material.navegar(a, { ...opcoes, id: 'comum' }))[0].caminho, 'B / Comum / Filha');
  assert.equal(material.escolherPastas(a, ['comum'])[0].caminho, 'B / Comum');
  assert.equal(material.escolherPastas(b, ['comum'])[0].caminho, 'Comum');
});
