'use strict';

const { ipcMain, shell } = require('electron');

const { episodioDaPasta } = require('../core/pastas');
const store = require('../core/store/base');
const longo = require('../core/longo');
const google = require('../core/google');
const material = require('../core/material');

/**
 * Os canais do editor do episódio longo: a edição, o clique que desfaz, os filtros, a pausa e o
 * respiro, a aprovação e a transcrição. Cada canal chama o núcleo (`longo`), o mesmo da CLI
 * (`longo V3 …`); a tela não decide nada.
 *
 * A transcrição leva minutos (o whisper roda num processo à parte, a tela não trava): o andamento
 * fica só nesta memória e a tela pergunta de tempos em tempos, como a exportação dos Shorts.
 */

const dir = () => store.diretorioDados();
const transcrevendo = {};

function escrita(nome, fn) {
  ipcMain.handle(nome, (_e, dados = {}) => {
    const base = store.carregar();
    const r = fn(base, dados);
    store.salvar(base);
    return r;
  });
}

// o ✓ da lista: a aprovação ainda vale? Montar a edição custa ~0,1 s por episódio, e a tela pergunta a cada
// 3 s enquanto algo anda; só refaz a conta quando algo do episódio mudou
const contas = new Map();
function aindaAprovado(base, ep, takes) {
  const e = base.canal?.longos?.[ep];
  if (!e?.aprovado) return false;
  const chave = JSON.stringify([e, takes, longo.roteiroDoEpisodio(base, ep), takes.map((t) => longo.palavrasDoTake(dir(), t.id))]);
  if (contas.get(ep)?.chave !== chave) contas.set(ep, { chave, vale: !!longo.edicao(base, ep, { diretorioDados: dir() }).aprovado });
  return contas.get(ep).vale;
}

// os episódios que têm takes brutos, com quanto já foi transcrito (a escolha no topo da tela)
ipcMain.handle('longoEpisodios', () => {
  const base = store.carregar();
  const eps = new Set();
  for (const c of (base.canalDrive?.indice?.itens || [])) {
    const ep = episodioDaPasta(c.pasta);
    if (ep && c.tipo === 'video') eps.add(ep);
  }
  return [...eps].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((ep) => {
    const o = longo.ordem(base, ep, { diretorioDados: dir() });
    return { ep, takes: o.length, comPalavras: o.filter((t) => t.palavras !== null).length, segundos: o.reduce((s, t) => s + t.segundos, 0), aprovado: aindaAprovado(base, ep, o) };
  }).filter((e) => e.takes);
});
ipcMain.handle('longoEdicao', (_e, { ep }) => ({ ...longo.edicao(store.carregar(), ep, { diretorioDados: dir() }), transcrevendo: transcrevendo[ep] || null }));
escrita('longoAlternar', (base, { ep, id }) => longo.alternar(base, ep, id, { diretorioDados: dir() }));
escrita('longoMotivo', (base, { ep, motivo, ligado }) => longo.alternarMotivo(base, ep, motivo, !!ligado, { diretorioDados: dir() }));
escrita('longoAjustar', (base, { ep, opcoes }) => longo.ajustar(base, ep, opcoes || {}));
escrita('longoAprovar', (base, { ep, vista, camadas }) => longo.aprovar(base, ep, { diretorioDados: dir(), vista, camadas }));

ipcMain.handle('longoTranscrever', async (_e, { ep }) => {
  if (transcrevendo[ep]) throw new Error('esse episódio já está sendo transcrito');
  transcrevendo[ep] = 'começando';
  try {
    const conectado = google.estado(dir()).conectado;
    const token = conectado ? () => google.token(dir(), { nome: material.NOME, comoConectar: 'conecte o Google em Configurar' }) : null;
    return await longo.transcreverEpisodio(store.carregar(), ep, { diretorioDados: dir(), token, aoAndar: (e) => (transcrevendo[ep] = e) });
  } finally {
    delete transcrevendo[ep];
  }
});

// a ordem pelo roteiro: o agente diz a cena de cada take; leva ~30 s, roda à parte
ipcMain.handle('longoCenas', async (_e, { ep }) => {
  if (transcrevendo[ep]) throw new Error('espere o que está rodando terminar');
  transcrevendo[ep] = 'o agente está vendo em que cena entra cada take';
  try {
    const base = store.carregar();
    const r = await longo.cenasPorIA(base, ep, { diretorioDados: dir() });
    // grava sobre a base FRESCA: o agente levou segundos, e a tela pode ter salvo outra coisa
    const fresca = store.carregar();
    fresca.canal = fresca.canal || {};
    fresca.canal.longos = { ...(fresca.canal.longos || {}), [ep]: { ...(fresca.canal.longos?.[ep] || {}), cenas: base.canal.longos[ep].cenas, ordem: 'roteiro' } };
    store.salvar(fresca);
    return r;
  } finally {
    delete transcrevendo[ep];
  }
});

// a saída para o Premiere: o XML e a EDL da edição aprovada, e os brutos na pasta para onde o
// XML aponta. O Finder (ou o Explorer) abre na pasta, com o XML selecionado.
const tokenSeConectado = () => (google.estado(dir()).conectado ? () => google.token(dir(), { nome: material.NOME, comoConectar: 'conecte o Google em Configurar' }) : null);
ipcMain.handle('longoPremiere', async (_e, { ep }) => {
  if (transcrevendo[ep]) throw new Error('espere a transcrição terminar');
  transcrevendo[ep] = 'lendo o tamanho e os quadros dos takes';
  try {
    const r = await longo.exportarPremiere(store.carregar(), ep, { diretorioDados: dir(), token: tokenSeConectado(), aoAndar: (e) => (transcrevendo[ep] = e) });
    shell.showItemInFolder(r.xml);
    return r;
  } finally {
    delete transcrevendo[ep];
  }
});
// o pré-pronto em alta para o CapCut: leva de minutos a horas, num processo à parte; o Finder
// abre com o arquivo no fim
ipcMain.handle('longoExportar', async (_e, { ep, alvo, codec }) => {
  if (transcrevendo[ep]) throw new Error('espere o que está rodando terminar');
  transcrevendo[ep] = 'preparando a exportação';
  try {
    const r = await longo.exportarPrePronto(store.carregar(), ep, { diretorioDados: dir(), token: tokenSeConectado(), alvo, codec, aoAndar: (e) => (transcrevendo[ep] = e) });
    shell.showItemInFolder(r.arquivo);
    return r;
  } finally {
    delete transcrevendo[ep];
  }
});
// a timeline: as mexidas (lâmina, bordas, mover, apagar), o ⌘Z, voltar à proposta, a onda e
// o vídeo leve de cada take
escrita('longoMexer', (base, { ep, op, args, vista }) => longo.mexer(base, ep, op, args || {}, { diretorioDados: dir(), vista }));
// devolve sempre um objeto: "de volta à proposta" é null, e null na tela é erro
escrita('longoDesfazer', (base, { ep }) => ({ linha: longo.desfazerLinha(base, ep) }));
escrita('longoProposta', (base, { ep }) => longo.voltarProposta(base, ep));
escrita('longoTirarTexto', (base, { ep, id }) => longo.tirarTexto(base, ep, id));
escrita('longoZoom', (base, { ep, ligado }) => longo.definirZoom(base, ep, ligado));
escrita('longoTirarApoio', (base, { ep, id }) => longo.tirarApoio(base, ep, id));
ipcMain.handle('longoPicos', async (_e, { ep }) => {
  const base = store.carregar();
  const ed = longo.edicao(base, ep, { diretorioDados: dir() });
  const out = {};
  for (const id of new Set(ed.pedacos.map((p) => p.take))) out[id] = await longo.picosDoTake(base, id, { diretorioDados: dir() });
  return out;
});
ipcMain.handle('longoLeves', async (_e, { ep }) => {
  if (transcrevendo[ep]) throw new Error('espere o que está rodando terminar');
  transcrevendo[ep] = 'preparando o vídeo da timeline';
  try {
    return await longo.levesDoEpisodio(store.carregar(), ep, { diretorioDados: dir(), token: tokenSeConectado(), aoAndar: (e) => (transcrevendo[ep] = e) });
  } finally {
    delete transcrevendo[ep];
  }
});
ipcMain.handle('longoBaixar', async (_e, { ep }) => {
  if (transcrevendo[ep]) throw new Error('espere o que está rodando terminar');
  transcrevendo[ep] = 'baixando os brutos';
  try {
    return await longo.baixarBrutos(store.carregar(), ep, { diretorioDados: dir(), cliente: material.cliente({ diretorioDados: dir() }), aoAndar: (e) => (transcrevendo[ep] = `baixando os brutos · ${e}`) });
  } finally {
    delete transcrevendo[ep];
  }
});

// o áudio do take (short://audio/<id>) é servido em shorts-ipc.servirShort, junto do resto do short://
module.exports = { transcrevendo };
