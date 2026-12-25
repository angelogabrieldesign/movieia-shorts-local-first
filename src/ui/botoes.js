'use strict';

const { ipcMain } = require('electron');

/**
 * Os botões do app, para o Diretor apertar. Todo canal registrado com `ipcMain.handle` vira um botão
 * que o Diretor pode chamar pelo nome: a mesma função que a tela chama, nem mais nem menos. Precisa
 * ser carregado ANTES de qualquer módulo que registre canal (main.js, shorts-ipc.js, equipe-ipc.js):
 * o que foi registrado antes não entra.
 */
const botoes = {};
if (!ipcMain.__comBotoes) {
  const registrar = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (nome, fn) => { botoes[nome] = (dados) => fn(null, dados); return registrar(nome, fn); };
  ipcMain.__comBotoes = true;
}

module.exports = botoes;
