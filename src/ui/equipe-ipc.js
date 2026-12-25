'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, shell } = require('electron');

const botoes = require('./botoes');
const store = require('../core/store/base');
const shorts = require('../core/shorts');
const canal = require('../core/canal');
const analise = require('../core/analise');
const episodios = require('../core/episodios');
const radar = require('../core/radar');
const diretor = require('../core/diretor');
const teleprompter = require('../core/teleprompter');
const google = require('../core/google');
const entregas = require('../core/entregas');
const { falhasDaEquipe, equipeRodando } = require('./shorts-ipc');

/**
 * Os canais da Equipe: o Diretor, as pautas, o roteiro e o teleprompter, os títulos e a busca, a
 * leitura, o Radar, os episódios e a análise do editado.
 *
 * Este arquivo não decide nada: cada canal chama o núcleo, o mesmo que a CLI chama.
 */

function leitura(nome, fn) {
  ipcMain.handle(nome, (_e, dados = {}) => fn(store.carregar(), dados));
}

/** Registra um handler que altera a base e grava. */
function escrita(nome, fn) {
  ipcMain.handle(nome, (_e, dados = {}) => {
    const base = store.carregar();
    const r = fn(base, dados);
    store.salvar(base);
    return r;
  });
}

// ── a Equipe ──
leitura('canal', (base) => ({ ...canal.garantir(base), falhas: { ...falhasDaEquipe }, rodando: [...equipeRodando], semClaude: !require('../core/claude').acharClaude() }));

// ── a análise do vídeo editado ──
const analisando = {};
leitura('analises', (base) => ({ editados: analise.editadosNoDrive(base), feitas: analise.garantir(base), andando: { ...analisando }, projeto: shorts.estadoProjeto(base).instalado }));
ipcMain.handle('analisarEpisodio', async (_e, { episodio, arquivo }) => {
  const ep = String(episodio || '').toUpperCase();
  if (analisando[ep]) throw new Error(`o ${ep} já está sendo analisado`);
  const base = store.carregar();
  // arquivo arrastado: só vídeo, e só o que existe. A janela não escolhe qualquer caminho
  if (arquivo && (!/\.(mp4|mov|m4v|mkv|webm)$/i.test(arquivo) || !fs.existsSync(arquivo))) throw new Error('arraste um arquivo de vídeo (mp4 ou mov)');
  const fonte = arquivo ? { arquivo, nome: path.basename(arquivo) } : analise.editadosNoDrive(base).find((e) => e.episodio === ep);
  if (!fonte) throw new Error(`não achei o editado do ${ep} em "1. Editado!" no Drive`);
  analisando[ep] = 'começando';
  try {
    const r = await analise.analisar(base, ep, fonte, { diretorioDados: store.diretorioDados(), aoAndar: (e) => (analisando[ep] = e) });
    const fresca = store.carregar();
    analise.guardar(fresca, r);
    store.salvar(fresca);
    return true;
  } finally {
    delete analisando[ep];
  }
});


// ── os episódios ──
leitura('episodios', (base) => ({ lista: episodios.listar(base), proximo: episodios.proximo(base), podeEscrever: google.estado(store.diretorioDados()).conectado, temCliente: !!base.googleCliente?.clientId, temPastaMae: !!base.canalDrive?.pastaId }));
escrita('episodioDefinir', (base, { episodio, ...campos }) => episodios.definir(base, episodio, campos));
ipcMain.handle('episodioPasta', async (_e, { episodio }) => {
  const dir = store.diretorioDados();
  if (!google.estado(dir).conectado) throw new Error('conecte o Google em Configurar para criar a pasta do episódio');
  const ep = episodios.chave(episodio);
  const base = store.carregar();
  const r = await episodios.criarPasta(base, ep, { diretorioDados: dir });
  const fresca = store.carregar();
  episodios.garantir(fresca)[ep] = { ...(episodios.garantir(fresca)[ep] || {}), ...episodios.garantir(base)[ep] };
  store.salvar(fresca);
  return r;
});
// só abre pasta do Drive: a janela não escolhe qualquer endereço
ipcMain.handle('episodioAbrirPasta', (_e, { link }) => {
  if (!/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/.test(String(link))) throw new Error('link do Drive inesperado');
  return shell.openExternal(link);
});


// ── o Radar: o que viraliza no nicho; varrer e avaliar levam minutos ──
let radarAndando = null;
leitura('radar', (base) => {
  const r = base.canal?.radar || null;
  const temas = Object.values(base.canal?.radarTemas || {}).sort((a, b) => String(b.em).localeCompare(String(a.em)));
  const ids = [...(r?.nichos || []).flatMap((n) => radar.PRATELEIRAS.flatMap((k) => (n[k] || []).map((v) => v.id))), ...temas.flatMap((t) => radar.PRATELEIRAS.flatMap((k) => (t[k] || []).map((v) => v.id)))];
  return { radar: r, temas, thumbs: radar.thumbsLocais([...new Set(ids)], store.diretorioDados()), andando: radarAndando, temChave: !!base.youtubeChave };
});
ipcMain.handle('radarAtualizar', async () => {
  if (radarAndando) throw new Error('o Radar já está trabalhando');
  radarAndando = 'começando';
  try {
    await radar.atualizarEGravar(store, { diretorioDados: store.diretorioDados(), aoAndar: (e) => (radarAndando = e) });
    return true;
  } finally {
    radarAndando = null;
  }
});
ipcMain.handle('radarTema', async (_e, { tema }) => {
  if (radarAndando) throw new Error('o Radar já está trabalhando');
  radarAndando = `avaliando "${String(tema).slice(0, 40)}"`;
  try {
    const r = await radar.avaliarTema(store.carregar(), tema, { diretorioDados: store.diretorioDados() });
    const base = store.carregar();
    base.canal = base.canal || {};
    base.canal.radarTemas = { ...(base.canal.radarTemas || {}), [r.tema.toLowerCase()]: r };
    store.salvar(base);
    return true;
  } finally {
    radarAndando = null;
  }
});


// ── o Diretor: conversa por episódio; a ação proposta só roda quando a pessoa confirma ──
const diretorPensando = new Set();
// o que o Diretor está escrevendo AGORA, por conversa: a pergunta e a resposta pela metade.
// Vive só na memória; a tela lê a cada meio segundo enquanto ele responde.
const diretorAoVivo = {};
ipcMain.handle('diretorAoVivo', (_e, { chave } = {}) => diretorAoVivo[diretor.chaveDe(chave)] || null);
leitura('diretor', (base) => ({ conversas: diretor.garantir(base), aoVivo: { ...diretorAoVivo }, pensando: [...diretorPensando], semClaude: !require('../core/claude').acharClaude() }));
ipcMain.handle('diretorConversar', async (_e, { chave, texto }) => {
  const k = diretor.chaveDe(chave);
  if (diretorPensando.has(k)) throw new Error('o Diretor ainda está respondendo essa conversa');
  diretorPensando.add(k);
  diretorAoVivo[k] = { pergunta: String(texto).trim(), resposta: '', etapa: 'lendo os números' };
  try {
    const r = await diretor.conversar(store.carregar(), k, texto, { diretorioDados: store.diretorioDados(), aoEscrever: (parcial, { volta }) => {
      // numa segunda volta (pesquisa ou correção) o texto recomeça: a tela mostra o que vale agora
      diretorAoVivo[k] = { ...diretorAoVivo[k], resposta: parcial, etapa: parcial ? 'escrevendo' : volta ? 'pesquisando e conferindo' : 'pensando' };
    } });
    if (!r.ok) throw new Error(r.motivo);
    const base = store.carregar();
    diretor.guardar(base, r);
    store.salvar(base);
    // o que a PESSOA pediu com clareza já sai rodando (uma depois da outra, sem segurar a resposta);
    // o resto fica como botão. As de risco nunca vêm com `agora`: quem decide é acoes.preparar.
    (async () => { for (const a of r.diretor.acoes.filter((x) => x.agora)) await fazerAcaoDoDiretor(k, a.id).catch(() => {}); })();
    return r;
  } finally {
    diretorPensando.delete(k);
    delete diretorAoVivo[k];
  }
});
/**
 * Executa uma ação do Diretor: é o botão do app que ela nomeia. Marca o andamento na conversa
 * (rodando → feita, ou de volta a proposta com o motivo), para a tela mostrar o que aconteceu.
 */
async function fazerAcaoDoDiretor(chave, acaoId) {
  const acoes = require('../core/acoes');
  const a = diretor.acharAcao(store.carregar(), chave, acaoId);
  if (a.estado !== 'proposta') throw new Error('essa ação já foi feita');
  const marcar = (estado, motivo) => { const b = store.carregar(); diretor.marcarAcao(b, chave, acaoId, estado, motivo); store.salvar(b); };
  // conversa antiga: a ação era só "rodar agente"
  const nome = a.botao || 'canalRodar';
  const dados = a.botao ? a.dados : { agente: a.agente, pautaId: a.pautaId || undefined };
  if (!botoes[nome]) throw new Error(`o app não tem o botão "${nome}"`);
  marcar('rodando');
  try {
    const r = await botoes[nome](dados);
    marcar('feita', acoes.resumoDoResultado(a, r) || null);
    return r;
  } catch (erro) {
    marcar('proposta', String(erro.message || erro).replace(/^Error: /, ''));
    throw erro;
  }
}
ipcMain.handle('diretorAcao', (_e, { chave, acaoId }) => fazerAcaoDoDiretor(chave, acaoId));

// O teleprompter é gerado do roteiro guardado a cada abertura: não depende de um arquivo antigo.
ipcMain.handle('canalTeleprompter', (_e, { pautaId }) => {
  const r = canal.garantir(store.carregar()).roteiros[pautaId];
  if (!r) throw new Error('essa pauta ainda não tem roteiro');
  return shell.openPath(teleprompter.gravar(store.diretorioDados(), r, pautaId));
});

// ── os números do negócio, de outro app: quando chegaram, e trazer de novo ──
leitura('entregas', () => ({ fatos: entregas.ler('fatos')?.em || null, desempenho: entregas.ler('desempenho')?.em || null }));
ipcMain.handle('entregasBuscar', () => entregas.buscar(store.carregar()));
// a chave de API do YouTube (do Radar e da medição de hashtags): é credencial, digitada aqui
escrita('youtubeChave', (base, { chave }) => {
  const c = String(chave || '').trim();
  if (!/^AIza[\w-]{30,}$/.test(c)) throw new Error('a chave de API do YouTube começa com AIza — copie do Google Cloud');
  base.youtubeChave = c;
  return true;
});

module.exports = {};
