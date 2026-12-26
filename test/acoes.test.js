'use strict';

/**
 * O que o Diretor pode fazer. O que se protege: toda ação é um botão que existe no app; o risco é
 * decidido pelo CÓDIGO (o que não tem volta ou sai do computador nunca roda sozinho, mesmo que o
 * modelo mande); id inventado não passa; ação que o app não tem (criar, agendar ou publicar post) não
 * existe; e o Diretor lê o Drive quando pede.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const acoes = require('../src/core/acoes');
const diretor = require('../src/core/diretor');

function base() {
  return {
    canal: {
      pautas: { lista: [{ id: 'p1', episodio: 'V4', titulo_provisorio: 'O sistema', pergunta: '?' }] },
      shorts: { sh1: { id: 'sh1', estado: 'proposta', gancho: 'O que vai dentro?' }, sh2: { id: 'sh2', estado: 'pronto', gancho: 'Já em 2 estados' } },
      posts: { po1: { id: 'po1', titulo: 'Banco dobrável', formato: 'short', shortId: 'sh2', redes: ['tiktok', 'youtube'], quando: '2026-10-12T18:00', textos: {}, arquivos: [] }, po2: { id: 'po2', titulo: 'Carrossel', formato: 'carrossel', redes: ['instagram'], quando: null, textos: {}, arquivos: [] } },
    },
    canalDrive: { indice: { em: '2026-10-11T10:00', itens: [{ id: 'a', pasta: '4. YouTube / 4. A ESTANTE', nome: 'IMG_1.MOV', tipo: 'video', segundos: 31.4 }, { id: 'b', pasta: '4. YouTube / 3. A MESA / 1. Editado!', nome: 'EP-3.mp4', tipo: 'video', segundos: 322 }, { id: 'c', pasta: '1. Identidade', nome: 'logo.svg', tipo: 'imagem' }] }, descricoes: { a: { descricao: 'mão montando o banco', temDados: false } } },
  };
}

test('cada ação aponta para um botão que EXISTE no app', () => {
  // os canais moram no main.js e nos módulos de canais da tela
  const main = ['main.js', 'shorts-ipc.js', 'equipe-ipc.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8')).join('\n');
  const exemplo = { agente: 'pauta', episodio: 'V4', titulo: 'x', shortId: 'sh1', postId: 'po1', formato: 'short', quando: '2026-10-12T18:00', motivos: ['corte fraco'] };
  for (const t of acoes.TIPOS) {
    const [botao] = acoes.CATALOGO[t].botao(exemplo, base());
    assert.match(main, new RegExp(`(ipcMain\\.handle|escrita|leitura)\\('${botao}'`), `${t} → ${botao}`);
  }
});

test('o risco é do código: aprovar, reprovar, apagar e publicar NUNCA rodam sozinhos', () => {
  const b = base();
  const p = (a) => acoes.preparar(a, b, 'x');
  assert.equal(p({ tipo: 'atualizar_drive', executar: true }).agora, true, 'a pessoa pediu e é segura: roda');
  assert.equal(p({ tipo: 'atualizar_drive', executar: false }).agora, false, 'ideia do Diretor: vira botão');
  assert.equal(p({ tipo: 'criar_pasta', episodio: 'v5', executar: true }).agora, true);
  for (const a of [{ tipo: 'aprovar_short', shortId: 'sh2' }, { tipo: 'reprovar_short', shortId: 'sh1', motivos: ['corte fraco'] }, { tipo: 'limpar_propostas' }]) {
    const r = p({ ...a, executar: true });
    assert.equal(r.agora, false, `${a.tipo} com executar:true ainda pede confirmação`);
    assert.equal(r.risco, 'confirmar');
  }
  assert.deepEqual(p({ tipo: 'criar_pasta', episodio: 'v5', executar: true }).dados, { episodio: 'V5' });
});

test('id inventado, estado errado e parâmetro faltando voltam como falha', () => {
  const b = base();
  const f = (a) => acoes.falhas(a, b).join(' | ');
  assert.equal(f({ tipo: 'exportar_short', shortId: 'sh2' }), '');
  assert.match(f({ tipo: 'voar' }), /ação "voar" não existe/);
  assert.match(f({ tipo: 'exportar_short', shortId: 'inventado' }), /shortId não existe/);
  assert.match(f({ tipo: 'exportar_short', shortId: 'sh1' }), /aprove o texto antes/);
  assert.match(f({ tipo: 'aprovar_short', shortId: 'sh1' }), /só se aprova vídeo curto pronto/);
  assert.match(f({ tipo: 'rodar_agente', agente: 'roteiro' }), /precisa do pautaId/);
  assert.equal(f({ tipo: 'rodar_agente', agente: 'roteiro', pautaId: 'p1' }), '');
  assert.match(f({ tipo: 'reprovar_short', shortId: 'sh1', motivos: ['porque sim'] }), /pede o motivo/);
  assert.match(diretor.validar({ resposta: 'ok', acoes: Array(5).fill({ tipo: 'atualizar_drive' }) }, b).join(), /no máximo 4/);
  // o MovieIA não publica: o Diretor não cria, agenda, escreve, apaga nem publica post
  for (const t of ['criar_post', 'agendar_post', 'escrever_post', 'apagar_post', 'publicar_post', 'atualizar_youtube', 'atualizar_tiktok']) assert.match(f({ tipo: t }), /não existe/, t);
  assert.match(f({ tipo: 'rodar_agente', agente: 'comunidade' }), /não existe/, 'os comentários não são deste app');
});

const bloco = (j) => ({ ok: true, texto: `\`\`\`json\n${JSON.stringify(j)}\n\`\`\`` });

test('o Diretor: o que a pessoa pediu sai marcado para rodar; ação com id errado é devolvida para corrigir', async () => {
  const b = base();
  const respostas = [
    bloco({ pesquisar: [], resposta: 'Mandei exportar.', acoes: [{ tipo: 'exportar_short', shortId: 'nao-existe', executar: true }] }),
    bloco({ pesquisar: [], resposta: 'Mandei exportar e deixei a aprovação para você confirmar.', acoes: [{ tipo: 'exportar_short', shortId: 'sh2', executar: true }, { tipo: 'aprovar_short', shortId: 'sh2', executar: true }, { tipo: 'rodar_agente', agente: 'pauta' }] }),
  ];
  const vistos = [];
  const r = await diretor.conversar(b, 'geral', 'exporta o short dos 2 estados', { bin: '/falso', chamar: async (x) => { vistos.push(x.stdin); return respostas.shift(); } });
  assert.equal(r.ok, true, r.motivo);
  assert.match(vistos[0], /As ações que você pode pedir/);
  assert.match(vistos[0], /`aprovar_short`.*sempre com a confirmação da pessoa/);
  assert.doesNotMatch(vistos[0], /publicar_post|criar_post/, 'o Diretor nem fica sabendo de ação de post');
  assert.match(vistos[1], /shortId não existe/, 'a 2ª tentativa recebe o que falhou');
  assert.deepEqual(r.diretor.acoes.map((a) => [a.tipo, a.agora, a.risco, a.botao]), [['exportar_short', true, 'livre', 'shortGerar'], ['aprovar_short', false, 'confirmar', 'shortDrive'], ['rodar_agente', false, 'livre', 'canalRodar']]);
});

test('o Diretor lê o Drive quando pede: por termo, e relendo a pasta se mandar atualizar', async () => {
  const b = base();
  let releu = 0;
  const executores = { atualizarDrive: async (bb) => { releu++; bb.canalDrive.indice.itens.push({ id: 'd', pasta: '4. YouTube / 4. A ESTANTE', nome: 'IMG_2.MOV', tipo: 'video', segundos: 12 }); } };
  const respostas = [bloco({ pesquisar: [{ tipo: 'ler_drive', termo: '4. A ESTANTE', atualizar: true }], resposta: 'Vou olhar o Drive.', acoes: [] }), bloco({ pesquisar: [], resposta: 'Tem dois takes na pasta do V4.', acoes: [] })];
  const vistos = [];
  const r = await diretor.conversar(b, 'V4', 'já subi os takes do V4?', { bin: '/falso', executores, chamar: async (x) => { vistos.push(x.stdin); return respostas.shift(); } });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(releu, 1);
  assert.match(vistos[1], /"total": 2/);
  assert.match(vistos[1], /IMG_2\.MOV/);
  assert.match(vistos[1], /mão montando o banco/, 'vem com o que o vídeo mostra, quando o Olho já viu');
  const pesquisado = vistos[1].slice(vistos[1].indexOf('# O que o app pesquisou'));
  assert.ok(!pesquisado.includes('logo.svg'), 'só o que casa com o termo');
});
