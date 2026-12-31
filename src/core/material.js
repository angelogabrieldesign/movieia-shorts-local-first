'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const google = require('./google');
const { ehDeShorts } = require('./pastas');
const tempo = require('./tempo');

/**
 * O material do canal no Drive: a pasta com os takes gravados, as thumbs e o que mais se usa nos
 * vídeos. Este módulo só LÊ.
 *
 * O índice (nomes, pastas, tamanhos) vai para a base: os agentes passam a saber o que foi
 * gravado, em vez de adivinhar pelo título do vídeo. O arquivo em si só é baixado quando um Short
 * vai ser renderizado.
 */

// UMA conexão com o Google: o envio do Short PRECISA escrever na "2. Shorts", e duas conexões na
// mesma conta seriam dois logins sem proteger nada a mais. O que continua garantido é o que o envio
// faz: só cria pasta e arquivo e troca o conteúdo do que o próprio app enviou. Nunca apaga nem move
// (o teste do envio confere lendo o código).
const NOME = google.NOME_PADRAO;
const ESCOPOS = google.ESCOPOS;
const API = 'https://www.googleapis.com/drive/v3';
const PASTA = 'application/vnd.google-apps.folder';
const COMO_CONECTAR = 'conecte o Google (google conectar)';
/**
 * Pastas que NUNCA entram no índice: "Nota Fiscal" costuma ter CPF, nome e endereço de comprador;
 * "Documentos", os pessoais. O índice vai aos agentes; dado de terceiro e documento não vão. A pessoa
 * pode mudar a lista (`base.canalDrive.fora`); o padrão protege.
 */
const FORA_PADRAO = ['nota fiscal', 'documentos'];
const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Até onde descer nas subpastas: episódio → takes cabe em 3 níveis; mais que 5 costuma ser sobra antiga. */
const PROFUNDIDADE = 5;

function conectar({ diretorioDados, clientId, clientSecret, abrirNavegador }) {
  return google.conectar({ diretorioDados, clientId, clientSecret, escopos: ESCOPOS, nome: NOME, ...(abrirNavegador ? { abrirNavegador } : {}) });
}
const estado = (diretorioDados) => google.estado(diretorioDados, NOME);

/** O id da pasta a partir do link ("…/drive/folders/<id>?usp=…"). */
function idDaPasta(link) {
  const t = String(link || '').trim();
  const m = /\/folders\/([\w-]{10,})/.exec(t) || /[?&]id=([\w-]{10,})/.exec(t) || /^([\w-]{20,})$/.exec(t);
  if (!m) throw new Error('não reconheci o link da pasta — copie o link da pasta do Drive (…/drive/folders/…)');
  return m[1];
}

function definirPasta(base, link) {
  const pastaId = idDaPasta(link);
  // Uma seleção vale só dentro da raiz em que foi feita. Ao trocar a raiz, mantê-la faria o
  // próximo índice ler uma pasta da configuração anterior. O índice sai junto: a leitura por pasta
  // conserva o que está fora das escolhidas, e os vídeos da raiz antiga nunca mais sairiam da tela.
  const daOutraRaiz = base.canalDrive?.pastaId && base.canalDrive.pastaId !== pastaId;
  base.canalDrive = { ...(base.canalDrive || {}), pastaId, link: String(link).trim(), ...(daOutraRaiz ? { daVez: [] } : {}) };
  if (daOutraRaiz) delete base.canalDrive.indice;
  return base.canalDrive;
}

/** O que é cada arquivo, para o agente e para a tela. */
function tipoDe(mime, nome) {
  if (/^video\//.test(mime) || /\.(mp4|mov|mkv|webm|m4v)$/i.test(nome)) return 'video';
  if (/^image\//.test(mime) || /\.(png|jpe?g|webp|psd|heic)$/i.test(nome)) return 'imagem';
  if (/^audio\//.test(mime) || /\.(wav|mp3|m4a|aac)$/i.test(nome)) return 'audio';
  if (/\.(prproj|aep)$/i.test(nome)) return 'projeto';
  return 'outro';
}

function cliente({ diretorioDados, buscar = fetch, token = () => google.token(diretorioDados, { nome: NOME, comoConectar: COMO_CONECTAR }) } = {}) {
  async function listar(pastaId, { soPastas = false } = {}) {
    const itens = [];
    let pagina = '';
    do {
      const p = new URLSearchParams({ q: `'${pastaId}' in parents and trashed = false${soPastas ? ` and mimeType = '${PASTA}'` : ''}`, fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink,videoMediaMetadata(durationMillis,width,height))', pageSize: '200', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      if (pagina) p.set('pageToken', pagina);
      const r = await buscar(`${API}/files?${p}`, { headers: { authorization: `Bearer ${await token()}` } });
      const j = await r.json();
      if (r.status === 404) throw new Error('o Drive não achou a pasta — a conta conectada tem acesso a ela? Conecte com a conta dona da pasta');
      if (!r.ok) throw new Error(`o Drive respondeu ${r.status}${j.error?.message ? `: ${j.error.message}` : ''}`);
      itens.push(...(j.files || []));
      pagina = j.nextPageToken || '';
    } while (pagina);
    return itens;
  }

  return {
    /** O índice da pasta inteira, descendo nas subpastas. `caminho` é onde o arquivo mora. */
    async indexar(pastaId, { fora = FORA_PADRAO, caminho: inicio = [] } = {}) {
      const saida = [];
      const pulou = [];
      async function descer(id, caminho, nivel) {
        for (const f of await listar(id)) {
          if (f.mimeType === PASTA) {
            if (fora.some((x) => normal(f.name).includes(normal(x)))) {
              pulou.push([...caminho, f.name].join(' / '));
              continue;
            }
            if (nivel < PROFUNDIDADE) await descer(f.id, [...caminho, f.name], nivel + 1);
            continue;
          }
          const v = f.videoMediaMetadata || {};
          saida.push({
            id: f.id,
            nome: f.name,
            pasta: caminho.join(' / '),
            tipo: tipoDe(f.mimeType, f.name),
            mb: f.size ? Math.round((Number(f.size) / 1e6) * 10) / 10 : null,
            segundos: v.durationMillis ? Math.round(Number(v.durationMillis) / 1000) : null,
            vertical: v.width && v.height ? Number(v.height) > Number(v.width) : null,
            modificado: f.modifiedTime || '',
            // a miniatura que o próprio Drive gera: é por ela que o agente Olho vê o vídeo sem
            // baixar GBs de take. O link expira: vale até o próximo índice.
            miniatura: f.thumbnailLink || null,
          });
        }
      }
      await descer(pastaId, inicio, inicio.length);
      saida.pulou = pulou;
      return saida;
    },

    /** Só as pastas de um nível, em ordem: o que aparece ao navegar para escolher as da vez. */
    async pastas(id, { fora = FORA_PADRAO } = {}) {
      return (await listar(id, { soPastas: true }))
        .filter((f) => !fora.some((x) => normal(f.name).includes(normal(x))))
        .map((f) => ({ id: f.id, nome: f.name }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
    },

    /** A miniatura de um vídeo (o link do Drive pede o mesmo login). */
    async miniatura(url, destino) {
      const r = await buscar(url, { headers: { authorization: `Bearer ${await token()}` } });
      if (!r.ok) return false;
      fs.writeFileSync(destino, Buffer.from(await r.arrayBuffer()));
      return true;
    },

    /** Baixa um arquivo para `destino`, em fluxo (take de vídeo passa de 1 GB: nada na memória). */
    async baixar(id, destino) {
      const r = await buscar(`${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { headers: { authorization: `Bearer ${await token()}` } });
      if (!r.ok) throw new Error(`o Drive não entregou o arquivo (${r.status})`);
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      // grava num temporário e renomeia: download interrompido não deixa arquivo pela metade
      const tmp = `${destino}.baixando`;
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
      fs.renameSync(tmp, destino);
      return destino;
    },
  };
}

/**
 * As pastas da vez: a pessoa escolhe quais quer editar agora, uma ou mais, para o app não ter de ler
 * sempre o Drive inteiro. `canalDrive.daVez` = [{ id, caminho }]. Com elas escolhidas, o app só lê,
 * assiste e corta o que está dentro delas; o resto do índice fica como estava. Sem nenhuma, vale o
 * Drive inteiro (a linha de comando); a tela pede a escolha antes.
 */
const dentroDe = (pasta, caminho) => pasta === caminho || String(pasta || '').startsWith(`${caminho} / `);
const daVez = (base) => base.canalDrive?.daVez || [];
const naVez = (base, item) => !daVez(base).length || daVez(base).some((p) => dentroDe(item.pasta, p.caminho));

// o caminho de cada pasta que o Drive já mostrou: a tela só devolve ids, e id que não veio daqui não entra
const vistas = new Map();

/** Um nível do Drive para escolher, com o que o app já sabe de cada pasta. Sem `id`, a raiz da marca. */
async function navegar(base, { id, diretorioDados, buscar, token } = {}) {
  const raiz = base.canalDrive?.pastaId;
  if (!raiz) throw new Error('falta a pasta da marca no Drive (Configurar)');
  if (!vistas.has(raiz)) vistas.set(raiz, new Map());
  const pastasVistas = vistas.get(raiz);
  const aqui = id || raiz;
  if (aqui !== raiz && !pastasVistas.has(aqui)) throw new Error('abra a pasta a partir do começo');
  const caminho = aqui === raiz ? [] : pastasVistas.get(aqui);
  const lista = await cliente({ diretorioDados, ...(buscar ? { buscar } : {}), ...(token ? { token } : {}) }).pastas(aqui, { fora: base.canalDrive.fora || FORA_PADRAO });
  // o que já saiu do app não é material: contado aqui, a pasta nunca chegaria a "todos assistidos"
  const videos = (base.canalDrive.indice?.itens || []).filter((i) => i.tipo === 'video' && !ehDeShorts(i.pasta));
  return lista.map((p) => {
    const c = [...caminho, p.nome];
    pastasVistas.set(p.id, c);
    const dela = videos.filter((v) => dentroDe(v.pasta, c.join(' / ')));
    return { ...p, caminho: c.join(' / '), videos: dela.length, assistidos: dela.filter((v) => base.canalDrive.descricoes?.[v.id]?.momentos).length };
  });
}

/** Guarda as escolhidas. Pasta dentro de outra escolhida já está coberta por ela. */
function escolherPastas(base, ids) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw new Error('escolha as pastas novamente');
  const antes = new Map(daVez(base).map((p) => [p.id, p.caminho]));
  const novas = [...new Set(ids)].map((id) => {
    const caminho = vistas.get(base.canalDrive?.pastaId)?.get(id)?.join(' / ') || antes.get(id);
    if (!caminho) throw new Error('não reconheci uma das pastas — escolha de novo');
    return { id, caminho };
  });
  if (!novas.length) throw new Error('escolha pelo menos uma pasta');
  base.canalDrive.daVez = novas.filter((p) => !novas.some((q) => q.id !== p.id && dentroDe(p.caminho, q.caminho)));
  return base.canalDrive.daVez;
}

/**
 * Indexa e guarda na base. Devolve o índice. Com pastas da vez, lê só elas e troca no índice só o que é
 * delas; `tudo` relê o Drive inteiro.
 */
async function atualizar(base, { diretorioDados, buscar, token, tudo = false } = {}) {
  if (!base.canalDrive?.pastaId) throw new Error('falta a pasta da marca no Drive — drive pasta <link da pasta>');
  const c = cliente({ diretorioDados, ...(buscar ? { buscar } : {}), ...(token ? { token } : {}) });
  const fora = base.canalDrive.fora || FORA_PADRAO;
  const escolhidas = tudo ? [] : daVez(base);
  if (!escolhidas.length) {
    const itens = await c.indexar(base.canalDrive.pastaId, { fora });
    base.canalDrive.indice = { em: tempo.agora(), itens: [...itens], pulou: itens.pulou };
    return base.canalDrive.indice;
  }
  const novos = [];
  for (const p of escolhidas) novos.push(...await c.indexar(p.id, { fora, caminho: p.caminho.split(' / ') }));
  // o arquivo que mudou de pasta não pode ficar duas vezes
  const ids = new Set(novos.map((i) => i.id));
  const resto = (base.canalDrive.indice?.itens || []).filter((i) => !naVez(base, i) && !ids.has(i.id));
  base.canalDrive.indice = { em: tempo.agora(), itens: [...resto, ...novos], pulou: base.canalDrive.indice?.pulou || [] };
  return base.canalDrive.indice;
}

const TIPOS_TAKE = ['fala', 'produto', 'processo', 'pedido', 'tela', 'outro'];

/**
 * O agente Olho cataloga os vídeos que ainda não têm descrição. UMA miniatura engana (uma caminhada
 * com um pacote na mão parece uma cena de pacote), então são 5 quadros espalhados por vídeo, lidos
 * DIRETO do Drive pelo ffmpeg do Remotion, pulando para cada tempo (o Drive aceita leitura por
 * partes): nada de baixar GBs de take. Sai uma linha do tempo.
 * A pasta de quadros é apagada no fim: quadro pode mostrar dado de comprador.
 */
const QUADROS_POR_TAKE = 5;

// Um quadro lido do Drive leva poucos segundos. Passou disso, a leitura travou (vídeo que o Drive
// ainda está processando, ou a rede caiu): desiste desse quadro em vez de segurar a catalogação.
const PRAZO_QUADRO_MS = 75 * 1000;

async function quadroRemoto({ shorts, base, id, t, destino, token }) {
  const { cli, dir } = shorts.estadoProjeto(base);
  await shorts.rodarNode([cli, 'ffmpeg', '-loglevel', 'error', '-headers', `Authorization: Bearer ${token}\r\n`, '-ss', String(t), '-i', `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, '-frames:v', '1', '-vf', 'scale=480:-1', '-y', destino], { cwd: dir, tempoLimite: PRAZO_QUADRO_MS });
  return fs.existsSync(destino);
}

/** Roda `fn` sobre a lista, `n` de cada vez. */
async function emParalelo(lista, n, fn) {
  const saida = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => {
    while (i < lista.length) {
      const k = i++;
      saida[k] = await fn(lista[k]);
    }
  }));
  return saida;
}

async function olhar(base, { diretorioDados, bin = require('./claude').acharClaude(), chamar = require('./claude').chamarClaude, token, limite = 40, extrair = quadroRemoto, aoAndar = () => {}, aoGuardar = () => {} } = {}) {
  const claude = require('./claude');
  const shorts = require('./shorts');
  if (!bin) throw new Error('não achei o Claude Code neste computador — o Olho precisa dele');
  if (!shorts.estadoProjeto(base).instalado) throw new Error('o Olho usa o ffmpeg do motor de vídeo, que ainda não está instalado (tela Vídeos curtos, ou short instalar-motor)');
  base.canalDrive.descricoes = base.canalDrive.descricoes || {};
  // a descrição feita só pela miniatura não tem `momentos`: é refeita
  const faltam = (base.canalDrive.indice?.itens || []).filter((i) => i.tipo === 'video' && !ehDeShorts(i.pasta) && i.segundos && naVez(base, i) && !base.canalDrive.descricoes[i.id]?.momentos).slice(0, limite);
  if (!faltam.length) return { novas: 0 };
  const tk = token || (await google.token(diretorioDados, { nome: NOME, comoConectar: COMO_CONECTAR }));
  const agente = claude.lerAgente(path.join(__dirname, '..', 'agentes', 'canal', 'olho.md'));
  const pasta = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'movieia-olho-'));
  let novas = 0;
  const semLeitura = [];
  try {
    // de 3 em 3 vídeos por chamada (15 quadros): mais que isso o agente se perde nos quadros
    for (let i = 0; i < faltam.length; i += 3) {
      const lote = faltam.slice(i, i + 3);
      aoAndar(`olhando ${i + 1}–${i + lote.length} de ${faltam.length}`);
      const pedidos = lote.flatMap((v) => Array.from({ length: QUADROS_POR_TAKE }, (_, k) => {
        const t = Math.round(((k + 0.5) / QUADROS_POR_TAKE) * v.segundos * 10) / 10;
        return { v, t, destino: path.join(pasta, `${v.id}-${t}.jpg`) };
      }));
      const ok = await emParalelo(pedidos, 4, (p) => extrair({ shorts, base, id: p.v.id, t: p.t, destino: p.destino, token: tk }).catch(() => false));
      const vistos = pedidos.filter((_, k) => ok[k]);
      // vídeo de que não saiu NENHUM quadro: anota e segue, para ele não segurar os outros
      for (const v of lote) if (!vistos.some((p) => p.v.id === v.id)) semLeitura.push(v.nome);
      if (!vistos.length) continue;
      const stdin = `Catalogue estes vídeos. Abra cada quadro com Read.\n${lote.map((v) => `\n## id=${v.id} · ${v.pasta} / ${v.nome} · ${v.segundos} s${v.vertical ? ', vertical' : ''}\n${vistos.filter((p) => p.v.id === v.id).map((p) => `- ${p.t} s: ${p.destino}`).join('\n')}`).join('\n')}\n\nResponda só com o bloco json.`;
      const r = await chamar({ bin, args: claude.argumentos(agente, { verImagensEm: pasta }), stdin, cwd: pasta });
      if (!r.ok) throw new Error(`o Olho falhou: ${r.motivo}`);
      const j = claude.extrairJson(r.texto, ['takes']);
      for (const t of j.takes || []) {
        const v = lote.find((x) => x.id === t.id);
        if (!v || typeof t.descricao !== 'string' || !t.descricao.trim()) continue;
        const momentos = (Array.isArray(t.momentos) ? t.momentos : [])
          .filter((m) => Number.isFinite(+m.de) && Number.isFinite(+m.ate) && +m.ate > +m.de && typeof m.o_que === 'string')
          .map((m) => ({ de: Math.max(0, +m.de), ate: Math.min(v.segundos, +m.ate), o_que: m.o_que.trim().slice(0, 140), temDados: m.temDados === true }));
        base.canalDrive.descricoes[t.id] = {
          descricao: t.descricao.trim().slice(0, 160),
          tipo: TIPOS_TAKE.includes(t.tipo) ? t.tipo : 'outro',
          temDados: t.temDados === true || momentos.some((m) => m.temDados),
          momentos,
          em: tempo.agora(),
        };
        novas++;
      }
      // cada lote pronto já vai para o disco: se algo falhar adiante, o que foi visto não se perde
      await aoGuardar(base.canalDrive.descricoes);
    }
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
  return { novas, semLeitura };
}

/**
 * O material resumido para os agentes: por pasta, os nomes (sem id). É o suficiente para saber o
 * que foi gravado de cada episódio, sem encher o prompt.
 */
function paraAgente(base) {
  const itens = base.canalDrive?.indice?.itens || [];
  if (!itens.length) return null;
  const porPasta = {};
  for (const i of itens) (porPasta[i.pasta || '(raiz)'] = porPasta[i.pasta || '(raiz)'] || []).push(`${i.nome}${i.segundos ? ` (${i.segundos} s${i.vertical ? ', vertical' : ''})` : ''}`);
  return { atualizadoEm: base.canalDrive.indice.em, pastas: porPasta };
}

module.exports = { PRAZO_QUADRO_MS, olhar, TIPOS_TAKE, FORA_PADRAO, NOME, ESCOPOS, conectar, estado, idDaPasta, definirPasta, daVez, naVez, navegar, escolherPastas, tipoDe, cliente, atualizar, paraAgente };
