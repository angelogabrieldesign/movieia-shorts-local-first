'use strict';

/**
 * A ponte da tela. A janela só alcança o que o preload lista, e cada canal precisa de quem
 * responda no processo principal. O que se protege: um canal que a tela chama e não está na ponte
 * vira botão mudo (a chamada nem sai), e um canal na ponte sem handler vira erro só no clique.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8');
const app = ler('render/app.js');
const preload = ler('preload.js');
const handlers = new Set([...(ler('main.js') + ler('shorts-ipc.js') + ler('equipe-ipc.js') + ler('longo-ipc.js')).matchAll(/(?:ipcMain\.handle|leitura|escrita)\('(\w+)'/g)].map((m) => m[1]));
const naPonte = new Set(eval(/const canais = (\[[\s\S]*?\]);/.exec(preload)[1]));
const chamados = new Set([...app.matchAll(/api\.(\w+)\(/g)].map((m) => m[1]).filter((c) => !['aoSincronizar', 'aoAtualizar', 'caminhoDoArquivo'].includes(c)));

test('todo canal que a tela chama está na ponte', () => {
  assert.deepStrictEqual([...chamados].filter((c) => !naPonte.has(c)), []);
});

test('todo canal da ponte tem quem responda no processo principal', () => {
  assert.deepStrictEqual([...naPonte].filter((c) => !handlers.has(c)), []);
});

test('a tela não chama o que o app não faz: post, calendário, TikTok, Metricool, comentários', () => {
  // estes canais são de um app que publica: o MovieIA não os tem
  const foraDaqui = [...app.matchAll(/api\.(post\w*|calendario\w*|tiktok\w*|metricool\w*|youtube(?!Chave)\w*|comunidade\w*|redator\w*)\(/g)].map((m) => m[1]);
  assert.deepStrictEqual(foraDaqui, []);
});

test('o CSS do estúdio e do seletor aponta para telas que existem', () => {
  const css = ler('render/estilo.css');
  const html = ler('render/index.html');
  const telas = [...css.matchAll(/#(tela-[a-z]+)\.foco-estudio/g)].map((m) => m[1]);
  assert.ok(telas.length, 'o título se recolhe no estúdio');
  for (const t of telas) assert.ok(html.includes(`id="${t}"`), `${t} não existe na página`);
  assert.match(css, /dialog:has\(\.tk-escolher\)\s*\{[^}]*width/, 'a janela de escolher o vídeo é larga o bastante para o botão');
});

test('o nome geral é "vídeo curto": Shorts só quando é do YouTube ou a pasta do Drive', () => {
  // serve para Shorts, Reels e TikTok: dizer só Shorts esconde as outras duas redes
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'render', 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const tela = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'render', 'app.js'), 'utf8');
  const permitido = /Shorts, Reels e TikTok|2\. Shorts|pasta Shorts da raiz|› Shorts|pasta de Shorts|(Brasil|Mundo) · Shorts|títulos dos Shorts que só têm hashtag|formato === 'curto' \? 'Short'|<i class="curto"><\/i>Short/g;
  const linhas = (t) => t.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).filter((l) => /\bShorts?\b/.test(l.replace(permitido, '')));
  assert.deepStrictEqual(linhas(html), []);
  assert.deepStrictEqual(linhas(tela), []);
  assert.match(html, /data-tela="shorts"[^\n]*Vídeos curtos/);
  assert.match(tela, /1 vídeo curto.*2 vídeos curtos.*3 vídeos curtos/);
  assert.match(tela, /vídeos curtos já feitos/);
});

test('a busca acha os vídeos curtos pelo nome de cada rede, e a descrição cita as três', () => {
  const tela = ler('render/app.js');
  const textoDoComando = eval(/const textoDoComando = (.*);\n/.exec(tela)[1]);
  for (const rede of ['shorts', 'reels', 'tiktok']) assert.ok(textoDoComando({ grupo: 'Fazer vídeos curtos', nome: 'x' }).includes(rede), rede);
  assert.ok(!textoDoComando({ grupo: 'Ir', nome: 'Diretor' }).includes('reels'));
  assert.match(tela, /semAcentos\(textoDoComando\(c\)\)\.includes\(q\)/);
  const raiz = path.join(__dirname, '..');
  assert.match(JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8')).description, /vídeos curtos.*Shorts, Reels e TikTok/);
  assert.match(fs.readFileSync(path.join(raiz, 'README.md'), 'utf8').slice(0, 400), /vídeos curtos[\s\S]*Shorts, Reels e TikTok/);
});
