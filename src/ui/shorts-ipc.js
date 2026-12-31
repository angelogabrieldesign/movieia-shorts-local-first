'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { ipcMain, shell } = require('electron');

require('./botoes'); // antes de registrar qualquer canal: o Diretor aperta estes botões também

const store = require('../core/store/base');
const shorts = require('../core/shorts');
const canal = require('../core/canal');
const material = require('../core/material');
const envio = require('../core/envio');
const google = require('../core/google');

/**
 * Os canais da tela dos Shorts: a mesa, o estúdio, o Cortes, a conferência e o envio.
 *
 *  - o envio grava o .mp4 e o .post.json (`core/envio.js`); publicar fica por conta da pessoa;
 *  - "pode enviar" é ter o Google conectado e a pasta da marca configurada; o Short sem episódio
 *    também vai (para a pasta "N. Shorts" da raiz);
 *  - o boletim dos reels vem de outro app, pelo `desempenho-do-canal.json`, quando ele existe.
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

const podeEnviar = (base) => google.estado(store.diretorioDados()).conectado && !!base.canalDrive?.pastaId;
const porQueNaoEnvia = (base) => (!google.estado(store.diretorioDados()).conectado ? 'conecte o Google em Configurar' : !base.canalDrive?.pastaId ? 'falta a pasta da marca no Drive (Configurar)' : '');

// ── o player (protocolo short://) ──
/**
 * O player dos Shorts: a tela toca o vídeo por short://video/<id>. O endereço leva só o id: quem acha
 * o arquivo é o núcleo (videoDoShort), que só aceita o pronto, dentro de out/ do projeto. Nada de
 * file:// nem caminho vindo da página. `stream` e o Range abaixo são o que deixa arrastar a barra do
 * vídeo.
 */
/**
 * A miniatura de um vídeo do Drive, para escolher o take. O endereço que o índice guarda expira em
 * horas: pede um novo ao Drive, com a conexão do canal, e guarda na memória.
 */
const miniaturas = new Map();
async function servirMiniatura(base, id) {
  try {
    if (!miniaturas.has(id)) {
      const token = await require('../core/google').token(store.diretorioDados(), { nome: require('../core/material').NOME });
      const meta = await (await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=thumbnailLink&supportsAllDrives=true`, { headers: { authorization: `Bearer ${token}` } })).json();
      if (!meta.thumbnailLink || !/^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(meta.thumbnailLink)) return new Response('', { status: 404 });
      const img = await fetch(meta.thumbnailLink.replace(/=s\d+$/, '=s320'), { headers: { authorization: `Bearer ${token}` } });
      if (!img.ok) return new Response('', { status: 404 });
      miniaturas.set(id, { tipo: img.headers.get('content-type') || 'image/jpeg', bytes: Buffer.from(await img.arrayBuffer()) });
    }
    const m = miniaturas.get(id);
    return new Response(m.bytes, { headers: { 'content-type': m.tipo } });
  } catch {
    return new Response('', { status: 404 });
  }
}
// o que a prévia pede além do vídeo: a página, o pacote, a legenda, as fontes, a logo animada
const TIPOS = { '.aac': 'audio/aac', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webm': 'video/webm', '.wav': 'audio/wav', '.mp4': 'video/mp4' };
function servirShort(pedido) {
  let arq;
  try {
    // short://video/<id> é o Short exportado; short://trecho/<id> é o trecho do corte de agora;
    // short://previa/… é a prévia do Remotion e o que ela lê de public/. Só serve arquivo que o núcleo
    // aponta
    const u = new URL(pedido.url);
    const id = decodeURIComponent(u.pathname.slice(1));
    const base = store.carregar();
    if (u.hostname === 'miniatura') return servirMiniatura(base, id);
    // o áudio do take bruto, para a revisão do episódio longo; o caminho é o núcleo que monta
    if (u.hostname === 'audio') arq = require('../core/falas').arquivoDoAudio(store.diretorioDados(), id);
    // o vídeo leve do take, para a timeline do episódio longo
    else if (u.hostname === 'leve') arq = require('../core/longo').arquivoDoLeve(store.diretorioDados(), id);
    else if (u.hostname === 'previa') arq = shorts.arquivoDaPrevia(base, u.pathname);
    else arq = u.hostname === 'trecho' ? shorts.trechoDaPrevia(base, id) : shorts.videoDoShort(base, id);
    if (!arq || !fs.existsSync(arq) || !fs.statSync(arq).isFile()) throw new Error('não existe');
  } catch {
    return new Response('', { status: 404 });
  }
  const tam = fs.statSync(arq).size;
  const faixa = /bytes=(\d*)-(\d*)/.exec(pedido.headers.get('range') || '');
  const ini = faixa?.[1] ? Number(faixa[1]) : 0;
  const fim = faixa?.[2] ? Math.min(Number(faixa[2]), tam - 1) : tam - 1;
  const cabecalho = { 'content-type': TIPOS[path.extname(arq).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': String(fim - ini + 1) };
  if (faixa) cabecalho['content-range'] = `bytes ${ini}-${fim}/${tam}`;
  return new Response(Readable.toWeb(fs.createReadStream(arq, { start: ini, end: fim })), { status: faixa ? 206 : 200, headers: cabecalho });
}


// ── as falhas à vista e o Cortes ──
// O que está rodando vive só na memória: fechar o app cancela.
const equipeRodando = new Set();
// A última falha de cada agente fica à vista até a próxima tentativa dar certo. O aviso de erro da
// tela some em 6 segundos, e o agente leva mais de um minuto: quem foi fazer outra coisa voltaria para
// uma tela que "não gerou nada" sem dizer por quê.
const falhasDaEquipe = {};
const anotarFalha = (chave, erro) => { falhasDaEquipe[chave] = { em: require('../core/tempo').agora(), motivo: String(erro?.message || erro).replace(/^Error: /, '') }; };
ipcMain.handle('falhaVista', (_e, { chave } = {}) => { delete falhasDaEquipe[chave]; return true; });

async function rodarAgenteNoApp({ agente, pautaId, dias, episodio, take, pedido, quantos } = {}) {
  const chave = agente === 'roteiro' || agente === 'titulos' ? `${agente}:${pautaId}` : agente;
  if (equipeRodando.has(chave)) throw new Error('esse agente já está trabalhando — espere ele terminar');
  equipeRodando.add(chave);
  try {
    // take/pedido: a pessoa escolheu o vídeo
    // sem vídeo nem episódio, o Cortes trabalha só nas pastas da vez
    const daVez = agente === 'cortes' && !take && !episodio;
    const opcoes = { pautaId, episodio, ...(take ? { take } : {}), ...(daVez ? { daVez } : {}), ...(take || daVez ? { pedido, ...(quantos ? { quantos } : {}) } : {}) };
    const r = await canal.rodar(store.carregar(), agente, opcoes);
    if (!r.ok) throw new Error(r.motivo);
    if (r.vazio) return { vazio: true, motivo: r.motivo };
    // grava sobre a base FRESCA: o agente levou minutos, e a tela pode ter salvo outra coisa
    const base = store.carregar();
    const novos = canal.guardar(base, r);
    // do Cortes, cada proposta já é aprovada e vai para a fila de exportação; a que não passa na
    // conferência do texto (CTA vendendo, sem gancho) fica como proposta, para a pessoa ver o motivo
    const prontos = agente === 'cortes' ? novos.filter((sh) => { try { return shorts.aprovar(base, sh.id); } catch { return false; } }).map((sh) => sh.id) : [];
    store.salvar(base);
    delete falhasDaEquipe[chave];
    if (prontos.length) exportarEmFila(prontos);
    return { ok: true, exportando: prontos.length };
  } catch (erro) {
    anotarFalha(chave, erro);
    throw erro;
  } finally {
    equipeRodando.delete(chave);
  }
}

ipcMain.handle('canalRodar', (_e, dados = {}) => rodarAgenteNoApp(dados));

// ── Shorts ─────────────────────────────────────────────────────────────
// A geração leva minutos: a etapa fica só na memória (a tela pergunta de tempos em tempos) e o
// resultado é gravado na base fresca no fim.
const shortsGerando = {};
let olhoRodando = null;
leitura('shortsTakes', (base) => shorts.takesParaEscolher(base).filter((t) => material.naVez(base, t)));
leitura('shorts', (base) => {
  const cat = shorts.catalogo(base).filter((c) => material.naVez(base, c));
  return {
    lista: Object.values(shorts.garantir(base)).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm))).map(({ desfazer, ...sh }) => ({ ...sh, passos: (desfazer || []).length, segundos: shorts.tempoTrecho(sh), noDrive: envio.videoNoDrive(sh), episodio: envio.episodioDoShort(base, sh), estacao: require('../core/hoje').estacao(sh, { gerando: shortsGerando }) })),
    podeEnviar: podeEnviar(base),
    porQueNaoEnvia: porQueNaoEnvia(base),
    aprovados: (base.canal?.shortsAprovados || []).length,
    reprovados: (base.canal?.shortsReprovados || []).length,
    // os últimos que ainda dá para refazer
    paraRefazer: (base.canal?.shortsReprovados || []).filter((r) => !r.refeito).slice(-5).reverse().map((r) => ({ id: r.id, em: r.em, episodio: r.episodio, gancho: r.gancho, motivo: [...r.motivos, r.texto].filter(Boolean).join(' · ') })),
    motivos: shorts.MOTIVOS,
    projeto: shorts.estadoProjeto(base),
    material: { videos: cat.length, catalogados: cat.filter((c) => c.momentos).length, indexado: !!base.canalDrive?.indice, podeLer: podeEnviar(base), pastas: material.daVez(base) },
    gerando: { ...shortsGerando },
    olho: olhoRodando,
    pautas: (base.canal?.pautas?.lista || []).map((p) => ({ id: p.id, episodio: p.episodio, titulo: p.titulo_provisorio })),
    cortesRodando: equipeRodando.has('cortes'),
    falhas: { ...falhasDaEquipe },
    desempenho: null,
  };
});
// "Hoje": o resumo do núcleo (o mesmo do `hoje` da CLI), com o que está exportando agora (isso só
// esta memória sabe) e as pautas, para a paleta (⌘K) oferecer episódios
leitura('hoje', (base) => ({
  ...require('../core/hoje').hoje(base, { gerando: shortsGerando }),
  podeEnviar: podeEnviar(base),
  porQueNaoEnvia: porQueNaoEnvia(base),
  cortesRodando: equipeRodando.has('cortes'),
  materialCatalogado: shorts.catalogo(base).some((c) => c.momentos),
  pautas: (base.canal?.pautas?.lista || []).map((p) => ({ id: p.id, episodio: p.episodio, titulo: p.titulo_provisorio })),
}));
// cada edição do estúdio guarda o passo de antes, para o ⌘Z
escrita('shortEditar', (base, { id, campos }) => shorts.comPasso(base, id, () => shorts.editar(base, id, campos || {})));
escrita('shortDesfazer', (base, { id }) => { shorts.desfazer(base, id); return true; });
escrita('shortAprovar', (base, { id }) => shorts.aprovar(base, id));
escrita('shortDescartar', (base, { id }) => shorts.descartar(base, id));
async function exportarShort(id, { daFila = false } = {}) {
  if (shortsGerando[id] && !daFila) throw new Error('esse vídeo curto já está sendo gerado');
  shortsGerando[id] = 'começando';
  try {
    const usada = store.carregar();
    const r = await shorts.gerar(usada, id, { diretorioDados: store.diretorioDados(), aoAndar: (etapa) => (shortsGerando[id] = etapa) });
    const base = store.carregar();
    shorts.guardarExportacao(base, usada, r);
    store.salvar(base);
    delete falhasDaEquipe[`short:${id}`];
    return { estado: r.estado, motivo: r.motivo };
  } catch (erro) {
    anotarFalha(`short:${id}`, erro);
    throw erro;
  } finally {
    delete shortsGerando[id];
  }
}
ipcMain.handle('shortGerar', (_e, { id }) => exportarShort(id));
// O Cortes entrega o Short pronto, sem pedir aprovação do texto antes: as propostas entram numa fila e
// exportam uma por vez. Duas juntas disputam o Drive e a máquina
let filaDeExportar = Promise.resolve();
function exportarEmFila(ids) {
  for (const id of ids) {
    shortsGerando[id] = 'na fila para exportar';
    filaDeExportar = filaDeExportar.then(() => exportarShort(id, { daFila: true })).catch(() => {});
  }
}
// escolher as pastas da vez: navegar lê um nível só; escolher lê só as marcadas
ipcMain.handle('drivePastas', (_e, { id } = {}) => material.navegar(store.carregar(), { id, diretorioDados: store.diretorioDados() }));
ipcMain.handle('drivePastasEscolher', async (_e, { ids } = {}) => {
  if (olhoRodando) throw new Error('a IA está assistindo aos vídeos — espere terminar para trocar as pastas');
  olhoRodando = 'lendo as pastas escolhidas';
  try {
    const base = store.carregar();
    material.escolherPastas(base, ids);
    await material.atualizar(base, { diretorioDados: store.diretorioDados() });
    // sobre a base fresca: a leitura leva alguns segundos, e a tela pode ter salvo outra coisa
    const fresca = store.carregar();
    if (fresca.canalDrive?.pastaId !== base.canalDrive.pastaId) throw new Error('a pasta do Drive mudou; escolha as pastas novamente');
    fresca.canalDrive = { ...fresca.canalDrive, daVez: base.canalDrive.daVez, indice: base.canalDrive.indice };
    store.salvar(fresca);
    return fresca.canalDrive.daVez;
  } finally {
    olhoRodando = null;
  }
});
ipcMain.handle('canalOlho', async () => {
  if (olhoRodando) throw new Error('o Olho já está catalogando');
  if (!material.daVez(store.carregar()).length) throw new Error('escolha antes as pastas do Drive que você quer editar');
  olhoRodando = 'atualizando as pastas escolhidas';
  try {
    const base = store.carregar();
    await material.atualizar(base, { diretorioDados: store.diretorioDados() });
    // o índice novo e cada lote catalogado vão para o disco NA HORA: gravando só no fim, uma catalogação
    // presa não deixaria nem a lista de arquivos atualizada
    const guardar = () => {
      const fresca = store.carregar();
      if (fresca.canalDrive?.pastaId !== base.canalDrive.pastaId) throw new Error('a pasta do Drive mudou; escolha as pastas novamente');
      fresca.canalDrive = { ...fresca.canalDrive, indice: base.canalDrive.indice, descricoes: { ...(fresca.canalDrive?.descricoes || {}), ...base.canalDrive.descricoes } };
      store.salvar(fresca);
    };
    guardar();
    const r = await material.olhar(base, { diretorioDados: store.diretorioDados(), aoAndar: (e) => (olhoRodando = e), aoGuardar: guardar });
    guardar();
    return { ...r, vistos: r.novas };
  } finally {
    olhoRodando = null;
  }
});
// Só abre o que está na pasta de saída do projeto: a janela não escolhe o que o sistema abre.
// O motor de vídeo neste computador se instala com um botão
let instalandoShorts = null;
ipcMain.handle('shortsInstalarProjeto', async () => {
  if (instalandoShorts) throw new Error('já está instalando');
  instalandoShorts = 'começando';
  try {
    return await require('../core/motor').instalar(store.carregar(), { aoAndar: (e) => (instalandoShorts = e) });
  } finally {
    instalandoShorts = null;
  }
});
ipcMain.handle('shortsInstalando', () => instalandoShorts);
// faxina: apaga as propostas não aceitas (só as que ainda são texto)
escrita('shortsLimpar', (base) => shorts.limparPropostas(base));
// reprovar com o motivo: o Short sai da lista e o Cortes aprende
// `refazer`: reprova E recria o mesmo Short; a tela exporta o novo em seguida
escrita('shortReprovar', (base, { id, motivos, texto, refazer }) => {
  shorts.reprovar(base, id, { motivos, texto, episodio: envio.episodioDoShort(base, shorts.buscar(base, id)) });
  return refazer ? { refeito: shorts.refazer(base, id).id } : true;
});
escrita('shortRefazer', (base, { id }) => ({ refeito: shorts.refazer(base, id).id }));
// o agente Motion: lê a fala e o vídeo e escreve o motion; a etapa aparece no cartão
// com `pedido` (o que a pessoa quer, o ponto e/ou o trecho), o agente mexe só ali
// e o que a conferência no vídeo achou: o que o agente corrigiu, ou por que não conferiu
const resumoDoMotion = (r) => `Pronto: ${r.motion.length} peça(s) — ${r.motion.map((m) => `${m.tipo} ${m.de}–${m.ate} s`).join(', ')}.${r.conferencia?.notas?.length ? ` Conferi no vídeo e corrigi: ${r.conferencia.notas.join('; ')}.` : r.conferencia?.notas ? ' Conferi no vídeo: tudo no lugar.' : r.conferencia?.pulou ? ` (Não conferi no vídeo: ${r.conferencia.pulou}.)` : ''}`;
ipcMain.handle('shortMotion', async (_e, { id, pedido = null }) => {
  if (shortsGerando[id]) throw new Error('esse vídeo curto está ocupado — espere terminar');
  shortsGerando[id] = 'Motion: começando';
  try {
    const r = await require('../core/motion').propor(store.carregar(), id, { diretorioDados: store.diretorioDados(), aoAndar: (e) => (shortsGerando[id] = `Motion: ${e}`), pedido });
    const base = store.carregar();
    shorts.comPasso(base, id, () => shorts.definirMotion(base, id, r.motion));
    require('../core/estudio').anotarMotion(base, id, pedido || { texto: 'o motion do vídeo curto todo' }, resumoDoMotion(r));
    store.salvar(base);
    delete falhasDaEquipe[`short:${id}`];
    return { pecas: r.motion.length };
  } catch (erro) {
    anotarFalha(`short:${id}`, erro);
    throw erro;
  } finally {
    delete shortsGerando[id];
  }
});
// o Short pronto vai ao Drive com o .post.json ao lado
ipcMain.handle('shortDrive', (_e, { id }) => enviarAoDrive(id));
async function enviarAoDrive(id) {
  const dir = store.diretorioDados();
  if (!podeEnviar(store.carregar())) throw new Error(porQueNaoEnvia(store.carregar()));
  const base = store.carregar();
  const r = await envio.enviarShort(base, id, { diretorioDados: dir });
  // grava só o que o envio mudou, sobre a base fresca: o envio leva minutos
  const fresca = store.carregar();
  if (fresca.canal?.shorts?.[id]) { fresca.canal.shorts[id].drive = base.canal.shorts[id].drive; fresca.canal.shortsAprovados = base.canal.shortsAprovados; }
  store.salvar(fresca);
  return r;
}
/**
 * Salvar e enviar num clique: exporta só se o vídeo não é o de agora, confere e envia (ou troca o
 * arquivo no Drive). Roda por trás; a etapa aparece no estúdio como a exportação.
 */
ipcMain.handle('shortSalvarEnviar', async (_e, { id }) => {
  if (shortsGerando[id]) throw new Error('esse vídeo curto está ocupado — espere terminar');
  if (!podeEnviar(store.carregar())) throw new Error(porQueNaoEnvia(store.carregar()));
  shortsGerando[id] = 'Enviar: começando';
  const andar = (e) => (shortsGerando[id] = `Enviar: ${e}`);
  try {
    const r = await require('../core/estudio').salvarEEnviar({
      precisaExportar: () => shorts.precisaExportar(store.carregar(), id),
      exportar: async () => {
        const usada = store.carregar();
        const g = await shorts.gerar(usada, id, { diretorioDados: store.diretorioDados(), aoAndar: andar });
        const base = store.carregar();
        shorts.guardarExportacao(base, usada, g);
        store.salvar(base);
        return g;
      },
      conferir: () => shorts.conferencia(store.carregar(), id),
      enviar: () => enviarAoDrive(id),
      aoAndar: andar,
    });
    delete falhasDaEquipe[`short:${id}`];
    return r;
  } catch (erro) {
    anotarFalha(`short:${id}`, erro);
    throw erro;
  } finally {
    delete shortsGerando[id];
  }
});
// a prévia ao vivo: o que a tela desenha, e trazer o trecho do corte de agora
leitura('shortPrevia', (base, { id }) => shorts.previa(base, id));
// a prévia de verdade: monta o pacote se o componente do Short mudou e devolve as props do render
ipcMain.handle('shortPreviaPlayer', async (_e, { id }) => {
  const base = store.carregar();
  const versao = await shorts.garantirPrevia(base);
  return { ...shorts.propsDaPrevia(base, id), versao };
});
ipcMain.handle('shortPreparar', async (_e, { id }) => {
  if (shortsGerando[id]) return false;
  shortsGerando[id] = 'Prévia: começando';
  try {
    const base = store.carregar();
    await shorts.prepararTrecho(base, shorts.buscar(base, id), { diretorioDados: store.diretorioDados(), aoAndar: (e) => (shortsGerando[id] = `Prévia: ${e}`) });
    delete falhasDaEquipe[`short:${id}`];
    return true;
  } catch (erro) {
    anotarFalha(`short:${id}`, erro);
    throw erro;
  } finally {
    delete shortsGerando[id];
  }
});
ipcMain.handle('shortAbrir', (_e, { id, pasta }) => {
  const arquivo = shorts.videoDoShort(store.carregar(), id);
  if (pasta) return shell.showItemInFolder(arquivo);
  return shell.openPath(arquivo);
});
// o estúdio: linha do tempo, aparo, censuras, conferência e o Cortes
leitura('shortTempo', (base, { id }) => shorts.linhaDoTempo(base, id));
escrita('shortAparar', (base, { id, inicio, fim }) => shorts.comPasso(base, id, () => shorts.aparar(base, id, { inicio, fim })).avisos);
escrita('shortLiberar', (base, { id, i }) => shorts.liberarCensura(base, id, i).censuras);
ipcMain.handle('shortQuadroCensura', (_e, { id, i }) => shorts.quadroDaCensura(store.carregar(), id, i));
leitura('shortConferencia', (base, { id }) => shorts.conferencia(base, id));
ipcMain.handle('shortQuadrosConferencia', (_e, { id }) => shorts.quadrosDaConferencia(store.carregar(), id));
// o Cortes leva de 20 s a 1 min: a base é relida DEPOIS, para não pisar no que mudou enquanto ele pensava
ipcMain.handle('shortCortes', async (_e, { id, pedido, ponto, trecho }) => {
  const estudio = require('../core/estudio');
  const r = await estudio.conversar(store.carregar(), id, pedido, { ponto, trecho });
  const base = store.carregar();
  const conversa = shorts.comPasso(base, id, () => estudio.aplicar(base, id, pedido, r, { ponto, trecho }));
  store.salvar(base);
  return conversa;
});
// a legenda palavra por palavra, e corrigir uma delas
leitura('shortLegenda', (base, { id }) => shorts.legendaDoShort(base, id));
escrita('shortCorrigirPalavra', (base, { id, i, novo, sempre }) => {
  shorts.comPasso(base, id, () => shorts.corrigirPalavra(base, id, i, novo, { sempre: !!sempre }), { legenda: true });
  return shorts.legendaDoShort(base, id);
});
// a edição à mão: cortar no meio, legenda (ligar, fazer, apagar, inserir) e motion
escrita('shortRemover', (base, { id, de, ate }) => shorts.comPasso(base, id, () => shorts.remover(base, id, { de, ate })).avisos);
escrita('shortRestaurar', (base, { id, i }) => shorts.comPasso(base, id, () => shorts.restaurar(base, id, i)).avisos);
// devolve um objeto: `false` (legenda desligada) a tela leria como falha e desfaria a marcação
escrita('shortLegendaLigar', (base, { id, ligada }) => ({ legenda: shorts.comPasso(base, id, () => shorts.definirLegenda(base, id, ligada)).legenda }));
escrita('shortApagarPalavra', (base, { id, i }) => {
  shorts.comPasso(base, id, () => shorts.apagarPalavra(base, id, i), { legenda: true });
  return shorts.legendaDoShort(base, id);
});
escrita('shortInserirPalavra', (base, { id, depois, texto }) => {
  shorts.comPasso(base, id, () => shorts.inserirPalavra(base, id, depois, texto), { legenda: true });
  return shorts.legendaDoShort(base, id);
});
escrita('shortTirarMotion', (base, { id, i }) => shorts.comPasso(base, id, () => shorts.tirarMotion(base, id, i)).motion);
// o whisper sem exportar leva de 1 a alguns minutos: a etapa aparece no estúdio como a exportação
ipcMain.handle('shortLegendaFazer', async (_e, { id }) => {
  if (shortsGerando[id]) throw new Error('esse vídeo curto está ocupado — espere terminar');
  shortsGerando[id] = 'Legenda: começando';
  try {
    await shorts.fazerLegenda(store.carregar(), id, { diretorioDados: store.diretorioDados(), aoAndar: (e) => (shortsGerando[id] = `Legenda: ${e}`) });
    const base = store.carregar();
    shorts.definirLegenda(base, id, true);
    store.salvar(base);
    delete falhasDaEquipe[`short:${id}`];
    return shorts.legendaDoShort(base, id);
  } catch (erro) {
    anotarFalha(`short:${id}`, erro);
    throw erro;
  } finally {
    delete shortsGerando[id];
  }
});


// Só abre a pasta do Drive ou o vídeo publicado: a janela não escolhe para onde o sistema navega.
ipcMain.handle('abrirLink', (_e, { link }) => {
  if (!/^https:\/\/(drive\.google\.com\/drive\/folders\/[\w-]+|www\.youtube\.com\/|youtu\.be\/|www\.tiktok\.com\/)/.test(String(link))) throw new Error('link inesperado');
  return shell.openExternal(link);
});

module.exports = { servirShort, falhasDaEquipe, equipeRodando };
