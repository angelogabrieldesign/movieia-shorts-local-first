'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, nativeTheme, shell, protocol } = require('electron');

/**
 * O player dos Shorts toca por short://video/<id>. Precisa ser registrado antes de o app ficar
 * pronto; quem serve é `shorts-ipc.servirShort`, que só entrega arquivo que o núcleo aponta. Nada de
 * file:// nem caminho vindo da página.
 */
protocol.registerSchemesAsPrivileged([{ scheme: 'short', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);

const store = require('../core/store/base');
const google = require('../core/google');
const material = require('../core/material');
const perfil = require('../core/perfil');
const shorts = require('../core/shorts');
// os botões primeiro: todo canal registrado depois vira botão que o Diretor pode apertar
require('./botoes');
const { servirShort } = require('./shorts-ipc');
require('./equipe-ipc');
require('./longo-ipc');

/**
 * O processo principal: a ponte entre a janela e o núcleo.
 *
 * Ele **não decide nada**. Cada handler chama a função do núcleo que a CLI também chama. Os
 * canais dos Shorts moram em `shorts-ipc.js`; os da Equipe, em `equipe-ipc.js`; os do episódio longo,
 * em `longo-ipc.js`.
 */

const ID = 'app.movieia.local-first';
const NOME = 'MovieIA';

let janela = null;

/**
 * O nome antes de qualquer janela: sem `setName`, o macOS mostra "Electron" no Dock e no menu
 * quando o app roda pelo `npm run dev` (no pacote, quem manda é o Info.plist).
 */
app.setName(NOME);

/** O ícone, se existir. Sem arquivo, fica o do Electron. */
function icone() {
  const arquivo = path.join(__dirname, '..', '..', 'assets', 'icone.png');
  return fs.existsSync(arquivo) ? arquivo : null;
}

function criarJanela() {
  // abre no escuro
  nativeTheme.themeSource = 'dark';

  janela = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    title: NOME,
    show: false,
    ...(process.platform === 'darwin' ? {} : (() => { const a = icone(); return a ? { icon: a } : {}; })()),
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#08080a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // No Windows a barra de tarefas procura o ícone pelo atalho, que na primeira abertura ainda
  // não existe: o app apareceria com o ícone do Electron. A janela diz qual é.
  if (process.platform === 'win32' && app.isPackaged) {
    const ico = path.join(process.resourcesPath, 'app', 'assets', 'icone.ico');
    if (fs.existsSync(ico)) {
      janela.setAppDetails({ appId: ID, appIconPath: ico, appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: NOME });
    }
  }

  // Erro na janela vira erro no terminal quando se está conferindo: uma tela que quebra em
  // silêncio parece uma tela vazia.
  if (process.env.MOVIEIA_RETRATO) {
    janela.webContents.on('console-message', (e) => {
      if (e.level === 'error' || e.level === 'warning') process.stdout.write(`[janela] ${e.message}\n`);
    });
  }

  janela.loadFile(path.join(__dirname, 'render', 'index.html'));
  // no retrato a janela não aparece: o capturePage desenha a janela escondida do mesmo jeito
  janela.once('ready-to-show', () => { if (!process.env.MOVIEIA_RETRATO) janela.show(); });

  /**
   * Retrato da janela (`MOVIEIA_RETRATO=<arquivo.png>`), para conferir que a tela DESENHA, não
   * só que o processo subiu: uma tela em branco sobe igualzinho.
   */
  if (process.env.MOVIEIA_RETRATO) {
    janela.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 1500));
      // MOVIEIA_RETRATO_JS: um trecho que roda na janela antes do retrato (abrir o estúdio, um
      // diálogo): é como se confere uma tela que só existe depois de um clique
      if (process.env.MOVIEIA_RETRATO_JS) {
        await janela.webContents.executeJavaScript(process.env.MOVIEIA_RETRATO_JS);
        await new Promise((r) => setTimeout(r, 2500));
      }
      const img = await janela.webContents.capturePage();
      fs.writeFileSync(process.env.MOVIEIA_RETRATO, img.toPNG());
      app.quit();
    });
  }
}

ipcMain.handle('versao', () => {
  let versao = 'dev';
  try {
    versao = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'versao.json'), 'utf8')).versao;
  } catch {
    // rodando do código: só o pacote traz o versao.json
  }
  return { versao, dados: store.diretorioDados() };
});

// ── ajustes: o Google, a pasta da marca e o projeto Remotion ────────────────────────
// Quem usa o app instalado não tem terminal: tudo que a CLI configura (google cliente/conectar,
// drive pasta, projeto) precisa ter o seu botão aqui.

ipcMain.handle('ajustes', () => {
  const base = store.carregar();
  return {
    google: google.estado(store.diretorioDados()),
    temCliente: !!base.googleCliente?.clientId,
    pasta: base.canalDrive?.link || null,
    projeto: shorts.estadoProjeto(base),
    temChaveYoutube: !!base.youtubeChave,
    perfil: perfil.ler(base),
    textos: perfil.TEXTOS.map((nome) => ({ nome, criado: fs.existsSync(perfil.arquivoDoTexto(nome)) })),
  };
});
// o primeiro uso: os passos e o anel, os mesmos do `configurar` da CLI
ipcMain.handle('configurar', () => require('../core/configurar').estado(store.carregar(), store.diretorioDados()));
// o perfil do canal: o que muda de uma pessoa para outra
ipcMain.handle('perfilDefinir', (_e, { campos } = {}) => {
  const base = store.carregar();
  const p = perfil.definir(base, campos || {});
  store.salvar(base);
  return p;
});
// cria os modelos (bíblia, estilo, episódios) na pasta de dados e abre a pasta para a pessoa escrever
ipcMain.handle('perfilTextos', async () => {
  perfil.criarTextos();
  const erro = await shell.openPath(path.dirname(perfil.arquivoDoTexto(perfil.TEXTOS[0])));
  if (erro) throw new Error(erro);
  return true;
});
ipcMain.handle('configurarPularYoutube', () => {
  const base = store.carregar();
  require('../core/configurar').pularYoutube(base);
  store.salvar(base);
  return true;
});
ipcMain.handle('googleCliente', (_e, { clientId, clientSecret } = {}) => {
  if (!String(clientId || '').trim() || !String(clientSecret || '').trim()) throw new Error('cole o ID e o segredo do cliente do Google');
  const base = store.carregar();
  base.googleCliente = { clientId: String(clientId).trim(), clientSecret: String(clientSecret).trim() };
  store.salvar(base);
  return true;
});
ipcMain.handle('googleConectar', async () => {
  const c = store.carregar().googleCliente;
  if (!c?.clientId) throw new Error('falta o cliente do Google — cole o ID e o segredo antes');
  await google.conectar({ diretorioDados: store.diretorioDados(), clientId: c.clientId, clientSecret: c.clientSecret });
  return google.estado(store.diretorioDados());
});
ipcMain.handle('drivePasta', (_e, { link } = {}) => {
  const base = store.carregar();
  const d = material.definirPasta(base, link);
  store.salvar(base);
  return d.link;
});
ipcMain.handle('projetoDefinir', (_e, { dir } = {}) => {
  const base = store.carregar();
  shorts.definirProjeto(base, dir);
  store.salvar(base);
  return shorts.estadoProjeto(base);
});

// ── Windows: ícone e atalhos ─────────

if (process.platform === 'win32') {
  // sem isto o Windows agrupa a janela sob o ícone genérico do Electron na barra de tarefas
  app.setAppUserModelId(ID);
}

/**
 * Na primeira abertura no Windows, os atalhos na Área de Trabalho e no menu Iniciar. Uma vez
 * só: se a pessoa apagar o atalho, o app não insiste.
 */
function criarAtalhosNoWindows() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const marca = path.join(store.diretorioDados(), 'atalhos-criados');
  if (fs.existsSync(marca)) return;
  const ico = path.join(process.resourcesPath, 'app', 'assets', 'icone.ico');
  const opcoes = { target: process.execPath, icon: fs.existsSync(ico) ? ico : process.execPath, iconIndex: 0, appUserModelId: ID, description: NOME };
  const lugares = [
    path.join(app.getPath('desktop'), `${NOME}.lnk`),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${NOME}.lnk`),
  ];
  for (const l of lugares) {
    try {
      shell.writeShortcutLink(l, 'create', opcoes);
    } catch (erro) {
      console.error('[atalho]', erro.message);
    }
  }
  fs.mkdirSync(path.dirname(marca), { recursive: true });
  fs.writeFileSync(marca, new Date().toISOString());
}

app.whenReady().then(() => {
  protocol.handle('short', servirShort);
  const arte = icone();
  if (arte && process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setIcon(arte);
    } catch {
      // ícone é enfeite: se a imagem não carregar, o app abre do mesmo jeito
    }
  }
  criarJanela();
  criarAtalhosNoWindows();
});

app.on('window-all-closed', () => app.quit());
