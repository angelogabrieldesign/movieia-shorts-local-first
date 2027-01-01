'use strict';

/**
 * A CLI: o que a tela faz, ela faz antes. Roda num processo separado, com a pasta de dados de teste,
 * do jeito que roda no terminal.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'src', 'cli', 'index.js');
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-cli-'));
const rodar = (...args) => {
  try {
    return { ok: true, saida: execFileSync(process.execPath, [CLI, ...args], { env: { ...process.env, MOVIEIA_DIR_DADOS: DADOS }, encoding: 'utf8', stdio: 'pipe' }) };
  } catch (e) {
    return { ok: false, saida: `${e.stdout}${e.stderr}` };
  }
};

test('perfil: guarda, mostra, cria nicho e os textos do canal na pasta de dados', () => {
  assert.match(rodar('perfil').saida, /canal\s+—/);
  const r = rodar('perfil', '--canal', 'Canal de Exemplo', '--criador', 'Lia', '--assunto', 'marcenaria', '--hashtags', 'marcenaria, #madeira');
  assert.ok(r.ok, r.saida);
  assert.match(r.saida, /hashtags\s+#marcenaria, #madeira/);
  assert.match(rodar('perfil', 'nicho', 'Marcenaria', '--buscas', 'móveis, marcenaria iniciante').saida, /1 nicho/);
  assert.match(rodar('perfil', 'nicho', 'Marcenaria', '--apagar').saida, /0 nicho/);
  assert.strictEqual(rodar('perfil', '--inventado', 'x').ok, false);
  assert.match(rodar('perfil', 'textos').saida, /criado[\s\S]*biblia\.md/);
  assert.ok(fs.existsSync(path.join(DADOS, 'canal', 'biblia.md')));
  assert.match(rodar('perfil', 'textos').saida, /já existia/);
});

test('google: sem cliente, diz o que fazer; com cliente, fica na base do MovieIA', () => {
  assert.match(rodar('google').saida, /não conectado/);
  assert.match(rodar('google', 'conectar').saida, /falta o cliente do Google/);
  assert.ok(rodar('google', 'cliente', 'id-1', 'seg-1').ok);
  const base = JSON.parse(fs.readFileSync(path.join(DADOS, 'base.json'), 'utf8'));
  assert.deepStrictEqual(base.googleCliente, { clientId: 'id-1', clientSecret: 'seg-1' });
});

test('a Equipe pela CLI: agente que não existe é recusado; a chave do YouTube é conferida', () => {
  const com = rodar('canal', 'comunidade');
  assert.strictEqual(com.ok, false);
  assert.match(com.saida, /não conheço "comunidade"/);
  assert.match(rodar('entregas').saida, /fatos-do-canal\.json\s+ainda não chegou/);
  assert.strictEqual(rodar('youtube', 'chave', 'abc').ok, false);
  assert.ok(rodar('youtube', 'chave', `AIza${'x'.repeat(35)}`).ok);
  assert.match(fs.readFileSync(path.join(DADOS, 'base.json'), 'utf8'), /"youtubeChave": "AIzax/);
  assert.match(rodar('diretor', 'V9').saida, /nenhuma conversa em V9/);
});

test('versao mostra onde estão os dados; comando desconhecido sai com erro e a ajuda', () => {
  assert.match(rodar('versao').saida, new RegExp(DADOS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const ajuda = rodar('ajuda');
  assert.ok(ajuda.ok, ajuda.saida);
  assert.match(ajuda.saida, /MovieIA — o estúdio de vídeos curtos/);
  const r = rodar('nao-existe');
  assert.strictEqual(r.ok, false);
  assert.match(r.saida, /MovieIA — o estúdio de vídeos curtos/);
});

test('hoje e configurar: o que fazer agora e os passos do primeiro uso, sem tela', () => {
  const vazio = rodar('hoje');
  assert.ok(vazio.ok, vazio.saida);
  // a pasta de dados é a dos outros testes (que criam Shorts): a seta do "faça isto agora" sempre sai
  assert.match(vazio.saida, /hoje, \d{4}-\d\d-\d\d[\s\S]*→ /);
  assert.match(vazio.saida, /sem calendário/);
  const c = rodar('configurar');
  assert.ok(c.ok, c.saida);
  assert.match(c.saida, /Configurar o MovieIA — \d+%/);
  assert.match(c.saida, /4\. YouTube \(opcional\)/);
  assert.ok(rodar('configurar', 'pular-youtube').ok);
  assert.match(rodar('configurar').saida, /✓ 4\. YouTube/);
  assert.strictEqual(rodar('configurar', 'qualquer').ok, false);
});

test('longo: pede o episódio, diz quando não há takes e recusa número que não é número', () => {
  assert.match(rodar('longo').saida, /uso: longo V3/);
  assert.match(rodar('longo', 'V99').saida, /não tem takes brutos/);
  assert.match(rodar('longo', 'V99', 'limpar').saida, /não tem takes brutos/);
  assert.match(rodar('longo', 'V3', 'outra').saida, /uso: longo V3/);
});
