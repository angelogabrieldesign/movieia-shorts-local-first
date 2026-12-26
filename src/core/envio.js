'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const google = require('./google');
const { ehDeShorts } = require('./pastas');
const perfil = require('./perfil');
const shorts = require('./shorts');
const tempo = require('./tempo');

/**
 * O Short pronto vai para o Drive, com o texto de cada rede ao lado.
 *
 * O MovieIA não publica nem agenda. Ele deixa, ao lado do vídeo, o `<mesmo nome>.post.json` com o
 * texto de cada rede: quem publica (à mão ou por outro app) parte dele.
 *
 * As regras:
 *  - só o pronto sai, com o nome sem emoji; Short que mudou troca o conteúdo no mesmo id;
 *  - SEMPRE grava o `.post.json`: um app que lê a pasta sabe, pela falta dele, que um vídeo antigo
 *    não é post novo;
 *  - com episódio, a pasta é "Youtube/<ep>/2. Shorts"; sem episódio, uma pasta da RAIZ com
 *    "Shorts" no nome, ou a próxima "N. Shorts" livre: "2. Shorts" na raiz pode bater com outra
 *    pasta de número 2 que já exista.
 *
 * A escrita no Drive faz três coisas e só: criar pasta, enviar arquivo novo e trocar o conteúdo do
 * que o próprio app enviou. Não há chamada de apagar nem de mover: um teste confere lendo o código.
 */

const PASTA = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3';
const CONTRATO = 'shorts→calendario';
const VERSAO_CONTRATO = 1;
const SUFIXO_POST = '.post.json';
// o limite do título do YouTube
const TITULO_YOUTUBE = 100;

function clienteDrive({ diretorioDados, buscar = fetch, token = () => google.token(diretorioDados, { comoConectar: 'conecte o Google (google conectar)' }) } = {}) {
  async function pedir(url, opcoes = {}) {
    const r = await buscar(url, { ...opcoes, headers: { authorization: `Bearer ${await token()}`, ...(opcoes.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 403) throw new Error('o Drive recusou — a conta conectada pode escrever nessa pasta? (google conectar)');
    if (!r.ok) throw new Error(`o Drive respondeu ${r.status}${j.error?.message ? `: ${j.error.message}` : ''}`);
    return j;
  }
    const aspas = (t) => String(t).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return {
    async filhas(pai) {
      const p = new URLSearchParams({ q: `'${pai}' in parents and mimeType = '${PASTA}' and trashed = false`, fields: 'files(id,name)', pageSize: '200', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      return (await pedir(`${API}/files?${p}`)).files || [];
    },
    /** Acha a pasta pelo nome dentro de `pai`, ou cria. Rodar duas vezes termina no mesmo lugar. */
    async pasta(nome, pai) {
      const p = new URLSearchParams({ q: `name = '${aspas(nome)}' and '${pai}' in parents and mimeType = '${PASTA}' and trashed = false`, fields: 'files(id,name)', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      const [achou] = (await pedir(`${API}/files?${p}`)).files || [];
      if (achou) return { id: achou.id, criada: false };
      const nova = await pedir(`${API}/files?supportsAllDrives=true&fields=id`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: nome, mimeType: PASTA, parents: [pai] }) });
      return { id: nova.id, criada: true };
    },
    async arquivos(pai) {
      const p = new URLSearchParams({ q: `'${pai}' in parents and mimeType != '${PASTA}' and trashed = false`, fields: 'files(id,name,modifiedTime)', pageSize: '500', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      return (await pedir(`${API}/files?${p}`)).files || [];
    },
    /** Envia um arquivo NOVO (envio retomável do Drive: abre a sessão, depois manda os bytes). */
    async enviar(caminho, nome, pai, tipo = 'video/mp4') {
      const bytes = fs.readFileSync(caminho);
      const r = await buscar('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name', { method: 'POST', headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': tipo, 'x-upload-content-length': String(bytes.length) }, body: JSON.stringify({ name: nome, parents: [pai] }) });
      const sessao = r.headers?.get?.('location');
      if (r.status === 403) throw new Error('o Drive recusou — a conta conectada pode escrever nessa pasta? (google conectar)');
      if (!r.ok || !sessao) throw new Error(`o Drive não abriu o envio (${r.status})`);
      // o endereço da sessão vem do Google; só se manda o vídeo de volta para o Google
      if (!/^https:\/\/www\.googleapis\.com\/upload\/drive\//.test(sessao)) throw new Error('o Drive devolveu um endereço de envio inesperado');
      const f = await buscar(sessao, { method: 'PUT', headers: { 'content-type': tipo, 'content-length': String(bytes.length) }, body: bytes });
      const j = await f.json().catch(() => ({}));
      if (!f.ok || !j.id) throw new Error(`o envio ao Drive falhou (${f.status})`);
      return { id: j.id, nome: j.name || nome };
    },
    /**
     * Troca o CONTEÚDO de um arquivo que já está lá, com o mesmo id e o mesmo nome: o Short editado
     * depois de enviado substitui o antigo, em vez de virar "Nome (2).mp4".
     */
    async substituir(id, caminho, tipo = 'video/mp4') {
      const bytes = fs.readFileSync(caminho);
      const r = await buscar(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=resumable&supportsAllDrives=true&fields=id,name`, { method: 'PATCH', headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': tipo, 'x-upload-content-length': String(bytes.length) }, body: '{}' });
      const sessao = r.headers?.get?.('location');
      if (r.status === 404) return null; // apagado no Drive: quem chama envia um novo
      if (r.status === 403) throw new Error('o Drive recusou — a conta conectada pode escrever nessa pasta? (google conectar)');
      if (!r.ok || !sessao) throw new Error(`o Drive não abriu a troca do arquivo (${r.status})`);
      if (!/^https:\/\/www\.googleapis\.com\/upload\/drive\//.test(sessao)) throw new Error('o Drive devolveu um endereço de envio inesperado');
      const f = await buscar(sessao, { method: 'PUT', headers: { 'content-type': tipo, 'content-length': String(bytes.length) }, body: bytes });
      const j = await f.json().catch(() => ({}));
      if (!f.ok || !j.id) throw new Error(`a troca do arquivo no Drive falhou (${f.status})`);
      return { id: j.id, nome: j.name };
    },
    async renomear(id, nome) {
      return pedir(`${API}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id,name`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: nome }) });
    },
  };
}


// ── de onde é o Short, e para onde ele vai ────────────────────────────────────────────

/** De que episódio é o Short: pela pasta do take ("Youtube / 3. …") ou pela pauta. */
function episodioDoShort(base, sh) {
  const partes = String(sh.take?.pasta || '').split(' / ');
  const k = partes.findIndex((p) => /youtube/i.test(p));
  const m = k >= 0 && /^0*(\d{1,3})\./.exec(partes[k + 1] || '');
  if (m) return `V${Number(m[1])}`;
  const pauta = (base.canal?.pautas?.lista || []).find((p) => p.id === sh.pautaId);
  return /^V\d+$/.test(pauta?.episodio || '') ? pauta.episodio : null;
}

const nomeLimpo = (t) => String(t || '').replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * A pasta do Short sem episódio (vinheta, material solto): a da raiz chamada "Shorts" ou "N. Shorts",
 * ou uma nova com o próximo número livre: "8. Shorts" quando a raiz vai até "7. …".
 */
async function pastaSemEpisodio(drive, raiz) {
  const daRaiz = await drive.filhas(raiz);
  const ja = daRaiz.find((f) => ehDeShorts(f.name));
  if (ja) return { id: ja.id, nome: ja.name };
  const numeros = daRaiz.map((f) => /^0*(\d{1,3})\./.exec(f.name)).filter(Boolean).map((m) => Number(m[1]));
  const nome = `${Math.max(0, ...numeros) + 1}. Shorts`;
  return { id: (await drive.pasta(nome, raiz)).id, nome };
}

async function pastaDoEpisodio(drive, raiz, ep) {
  const youtube = (await drive.filhas(raiz)).find((f) => /youtube/i.test(f.name));
  if (!youtube) throw new Error('não achei uma pasta com "Youtube" no nome dentro da pasta do canal');
  const n = Number(ep.slice(1));
  const pastaEp = (await drive.filhas(youtube.id)).find((f) => new RegExp(`^0*${n}\\.(\\s|$)`).test(f.name));
  if (!pastaEp) throw new Error(`o ${ep} ainda não tem pasta no Drive — crie a pasta do episódio em Episódios`);
  const s = await drive.pasta('2. Shorts', pastaEp.id);
  return { id: s.id, nome: `${pastaEp.name} / 2. Shorts` };
}

// ── o contrato ─────────────────────────────────────────────────────────────────────────

/**
 * O `.post.json` (contrato v1). Os textos são um ponto de partida: a legenda é o CTA do Short mais as
 * hashtags do perfil, e o título do YouTube é o gancho. `sugestaoQuando` fica nulo: quem escolhe o
 * dia é a pessoa.
 */
function postJson(base, sh, { episodio = null, em = tempo.agora() } = {}) {
  const p = perfil.ler(base);
  const marca = p.canal || null;
  const hashtags = [...new Set([...p.hashtags, p.hashtagSerie])].filter(Boolean).join(' ');
  const legenda = [sh.cta, hashtags].filter(Boolean).join('\n\n');
  return {
    contrato: CONTRATO,
    versao: VERSAO_CONTRATO,
    shortId: sh.id,
    marca,
    episodio,
    titulo: sh.gancho,
    duracaoS: Math.round(shorts.tempoTrecho(sh)),
    aprovadoEm: em,
    sugestaoQuando: null,
    textos: {
      tiktok: { legenda },
      youtube: { titulo: String(sh.gancho || '').slice(0, TITULO_YOUTUBE), legenda },
      instagram: { legenda },
    },
  };
}

/** O JSON num temporário, para subir pelo mesmo envio do vídeo. Some depois. */
async function comArquivoJson(conteudo, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-post-'));
  const arq = path.join(dir, 'post.json');
  fs.writeFileSync(arq, `${JSON.stringify(conteudo, null, 2)}\n`);
  try {
    return await fn(arq);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── o envio ────────────────────────────────────────────────────────────────────────────

/**
 * O VÍDEO está no Drive na versão de agora? (gerar de novo muda o arquivo, e aí não está). É o que
 * a mesa mostra como "no Drive". Vale também para o vídeo enviado sem o .post.json.
 */
function videoNoDrive(sh) {
  if (!sh.drive?.id || !sh.arquivo || !fs.existsSync(sh.arquivo)) return false;
  return Math.round(fs.statSync(sh.arquivo).mtimeMs) === sh.drive.versao;
}

/** O PAR inteiro (vídeo + .post.json) está lá? É o que decide se o envio tem o que mandar. */
const shortNoDrive = (sh) => videoNoDrive(sh) && !!sh.drive.jsonId;

/**
 * Envia o Short pronto e o `.post.json` dele. Só o que passou na conferência de privacidade
 * ('pronto'): Short em 'revisar' pode ter dado à mostra e não sai do computador.
 *
 * Já enviado e mudou depois: troca o conteúdo dos dois arquivos, mesmo id e mesmo nome (quem edita
 * no estúdio quer o Drive com as alterações, não uma segunda cópia). Short que foi ao Drive sem o
 * `.post.json` ganha o texto agora, ao lado do vídeo de lá.
 */
async function enviarShort(base, id, { diretorioDados, buscar, token, drive: driveDado = null, em = tempo.agora() } = {}) {
  const sh = base.canal?.shorts?.[id];
  if (!sh) throw new Error('não achei esse vídeo curto');
  if (sh.estado !== 'pronto') throw new Error('só vai ao Drive o vídeo curto pronto e conferido — gere (ou revise) antes');
  if (!sh.arquivo || !fs.existsSync(sh.arquivo)) throw new Error('o arquivo do vídeo curto não está mais no computador — gere de novo');
  if (shortNoDrive(sh)) return { ...sh.drive, jaEstava: true };
  const versao = Math.round(fs.statSync(sh.arquivo).mtimeMs);
  const drive = driveDado || clienteDrive({ diretorioDados, ...(buscar ? { buscar } : {}), ...(token ? { token } : {}) });

  if (sh.drive?.id) {
    const trocado = await drive.substituir(sh.drive.id, sh.arquivo);
    if (trocado) {
      const ep = sh.drive.episodio || null;
      const conteudo = postJson(base, sh, { episodio: ep, em });
      const pastaId = sh.drive.pastaId || /folders\/([\w-]+)/.exec(sh.drive.link || '')?.[1];
      const json = await comArquivoJson(conteudo, async (arq) => (sh.drive.jsonId && (await drive.substituir(sh.drive.jsonId, arq, 'application/json'))) || drive.enviar(arq, `${sh.drive.nome.replace(/\.mp4$/i, '')}${SUFIXO_POST}`, pastaId, 'application/json'));
      shorts.registrarAprovado(base, sh, { em, episodio: ep });
      sh.drive = { ...sh.drive, jsonId: json.id, em, versao };
      return { ...sh.drive, trocado: true };
    }
  }

  const raiz = base.canalDrive?.pastaId;
  if (!raiz) throw new Error('falta a pasta da marca no Drive — drive pasta <link>');
  const ep = episodioDoShort(base, sh);
  const destino = ep ? await pastaDoEpisodio(drive, raiz, ep) : await pastaSemEpisodio(drive, raiz);
  // o nome livre vale para o par: um "X.post.json" sem o "X.mp4" também ocupa o nome
  const ocupados = new Set((await drive.arquivos(destino.id)).map((f) => f.name.replace(/\.post\.json$|\.\w+$/i, '')));
  const raizNome = nomeLimpo(sh.gancho) || `Vídeo curto ${sh.id}`;
  let nome = raizNome;
  for (let i = 2; ocupados.has(nome); i++) nome = `${raizNome} (${i})`;
  // o vídeo primeiro: quem lê a pasta ignora o .post.json que chega sem o vídeo, e o contrário também
  const video = await drive.enviar(sh.arquivo, `${nome}.mp4`, destino.id);
  const json = await comArquivoJson(postJson(base, sh, { episodio: ep, em }), (arq) => drive.enviar(arq, `${nome}${SUFIXO_POST}`, destino.id, 'application/json'));
  // enviado ao Drive = APROVADO: é daqui que o Cortes aprende
  shorts.registrarAprovado(base, sh, { em, episodio: ep });
  sh.drive = { id: video.id, nome: `${nome}.mp4`, jsonId: json.id, episodio: ep, pasta: destino.nome, pastaId: destino.id, link: `https://drive.google.com/drive/folders/${destino.id}`, em, versao };
  return sh.drive;
}

module.exports = { CONTRATO, VERSAO_CONTRATO, SUFIXO_POST, clienteDrive, episodioDoShort, nomeLimpo, pastaSemEpisodio, postJson, videoNoDrive, shortNoDrive, enviarShort };
