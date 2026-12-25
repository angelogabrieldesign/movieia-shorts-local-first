'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');

/**
 * A conta do Google do MovieIA: é por ela que o Short vai para a pasta "2. Shorts" do Drive.
 *
 * Fluxo de aplicativo instalado com PKCE: o app abre o navegador, a pessoa aprova, e o Google devolve
 * o código para um servidor que vive alguns segundos em 127.0.0.1. O token fica em
 * `<dados>/google.json`, modo 600, fora do repositório e fora da base: cada computador conecta a sua
 * vez. O cliente OAuth (id e segredo) é de quem usa, criado no Google Cloud, e mora na base.
 *
 * O escopo é o Drive inteiro, porque as pastas dos vídeos já existem e não foram criadas pelo app.
 * Com a tela de consentimento em "Teste", o Google expira a autorização em 7 dias: o erro diz para
 * conectar de novo.
 */

const AUTORIZAR = 'https://accounts.google.com/o/oauth2/v2/auth';
const TROCAR = 'https://oauth2.googleapis.com/token';
// as pastas "Youtube/<ep>/2. Shorts" já existem no Drive da pessoa, e `drive.file` só alcança o
// que o app criou
const ESCOPOS = ['https://www.googleapis.com/auth/drive'];
const ESCOPO = ESCOPOS.join(' ');
const API = 'https://www.googleapis.com/drive/v3';

// `nome` separa as contas: um arquivo por conexão, para desconectar uma não derrubar a outra.
// 'google' é a do Drive.
const NOME_PADRAO = 'google';
const arquivo = (diretorioDados, nome = NOME_PADRAO) => path.join(diretorioDados, `${nome}.json`);

function ler(diretorioDados, nome) {
  const f = arquivo(diretorioDados, nome);
  if (!fs.existsSync(f)) return null;
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

function gravar(diretorioDados, dados, nome) {
  fs.writeFileSync(arquivo(diretorioDados, nome), `${JSON.stringify(dados, null, 2)}\n`, { mode: 0o600 });
  return dados;
}

const base64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Conecta a conta. `clientId`/`clientSecret` vêm do cliente OAuth que a pessoa cria uma vez no
 * Google Cloud (tipo "Aplicativo para computador").
 *
 * `abrirNavegador` e `esperar` são injetáveis para o teste não precisar de navegador nem de
 * internet: o que se testa aqui é a montagem do endereço e o que fica gravado.
 */
async function conectar({ diretorioDados, clientId, clientSecret, escopos = ESCOPOS, nome, abrirNavegador = padraoAbrir, aoReceberCodigo = esperarCodigo }) {
  if (!clientId || !clientSecret) throw new Error('faltou o ID e o segredo do cliente OAuth (crie um "Aplicativo para computador" no Google Cloud)');

  // PKCE: o código só serve para quem começou a conversa.
  const verificador = base64url(crypto.randomBytes(48));
  const desafio = base64url(crypto.createHash('sha256').update(verificador).digest());

  const { porta, aguardar, fechar } = await aoReceberCodigo();
  const redirecionar = `http://127.0.0.1:${porta}/retorno`;
  const endereco = `${AUTORIZAR}?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirecionar,
    response_type: 'code',
    scope: escopos.join(' '),
    code_challenge: desafio,
    code_challenge_method: 'S256',
    // Sem isto não vem refresh_token, e a pessoa teria que autorizar a cada hora.
    access_type: 'offline',
    prompt: 'consent',
  })}`;

  try {
    await abrirNavegador(endereco);
    const codigo = await aguardar();
    const resposta = await fetch(TROCAR, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: codigo, client_id: clientId, client_secret: clientSecret, redirect_uri: redirecionar, grant_type: 'authorization_code', code_verifier: verificador }),
    });
    const dados = await resposta.json();
    if (!resposta.ok) throw new Error(`o Google recusou a autorização: ${dados.error_description || dados.error || resposta.status}`);
    return gravar(diretorioDados, {
      clientId,
      clientSecret,
      refreshToken: dados.refresh_token,
      accessToken: dados.access_token,
      expiraEm: Date.now() + (dados.expires_in || 3600) * 1000,
      // O que foi REALMENTE autorizado: o Google pode conceder menos do que foi pedido, e é
      // isso que decide se dá para criar as pastas do projeto.
      escopo: dados.scope || '',
      conectadoEm: new Date().toISOString(),
    }, nome);
  } finally {
    fechar();
  }
}

/** O servidor que recebe o retorno do Google, vivo só durante a autorização. */
function esperarCodigo() {
  return new Promise((resolve) => {
    let entregar;
    const promessa = new Promise((r, rejeitar) => {
      entregar = { r, rejeitar };
    });
    const servidor = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/retorno') {
        res.writeHead(404);
        res.end();
        return;
      }
      const codigo = url.searchParams.get('code');
      const erro = url.searchParams.get('error');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<meta charset="utf-8"><body style="font:16px/1.6 system-ui;padding:60px;text-align:center">
         <h2>${codigo ? 'Pronto! Pode fechar esta aba.' : 'Autorização cancelada.'}</h2>
         <p>${codigo ? 'O app já está conectado à sua conta.' : 'Volte ao app e tente de novo.'}</p></body>`,
      );
      if (codigo) entregar.r(codigo);
      else entregar.rejeitar(new Error(`o Google devolveu: ${erro || 'sem código'}`));
    });
    servidor.listen(0, '127.0.0.1', () => {
      resolve({
        porta: servidor.address().port,
        aguardar: () => promessa,
        fechar: () => servidor.close(),
      });
    });
  });
}

function padraoAbrir(endereco) {
  if (process.platform === 'darwin') return new Promise((r) => execFile('open', [endereco], () => r()));
  // no Windows o navegador abre pelo start do cmd
  if (process.platform === 'win32') return new Promise((r) => execFile('cmd', ['/c', 'start', '', endereco.replace(/&/g, '^&')], () => r()));
  // no Linux, o xdg-open; sem ele, o endereço fica no terminal para a pessoa abrir
  return new Promise((r) => execFile('xdg-open', [endereco], (erro) => { if (erro) console.log(`\n  abra no navegador:\n  ${endereco}\n`); r(); }));
}

/** O token válido do momento. Renova sozinho quando venceu, para não reautorizar toda hora. */
async function token(diretorioDados, { agora = Date.now(), nome, comoConectar = 'conecte o Google (google conectar)', buscar = fetch } = {}) {
  const dados = ler(diretorioDados, nome);
  if (!dados || !dados.refreshToken) throw new Error(`a conta ainda não está conectada — ${comoConectar}`);
  if (dados.accessToken && dados.expiraEm - 60000 > agora) return dados.accessToken;

  const resposta = await buscar(TROCAR, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: dados.clientId, client_secret: dados.clientSecret, refresh_token: dados.refreshToken, grant_type: 'refresh_token' }),
  });
  const novo = await resposta.json();
  if (!resposta.ok) {
    // Acontece quando a tela de consentimento está em "Teste": o Google expira o refresh em
    // 7 dias. A mensagem diz o que fazer, em vez de deixar o erro cru do Google aparecer.
    throw new Error(`o acesso expirou (${novo.error || resposta.status}) — ${comoConectar}`);
  }
  gravar(diretorioDados, { ...dados, accessToken: novo.access_token, expiraEm: agora + (novo.expires_in || 3600) * 1000, escopo: novo.scope || dados.escopo || '' }, nome);
  return novo.access_token;
}


function estado(diretorioDados, nome) {
  const dados = ler(diretorioDados, nome);
  if (!dados || !dados.refreshToken) return { conectado: false };
  return { conectado: true, conectadoEm: dados.conectadoEm };
}

function desconectar(diretorioDados, nome) {
  const f = arquivo(diretorioDados, nome);
  if (fs.existsSync(f)) fs.rmSync(f);
  return true;
}

module.exports = { NOME_PADRAO, ESCOPO, ESCOPOS, API, arquivo, ler, gravar, conectar, token, estado, desconectar, esperarCodigo };
