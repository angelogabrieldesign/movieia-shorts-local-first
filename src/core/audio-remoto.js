'use strict';

/**
 * Só o áudio de um vídeo do Drive, sem baixar o vídeo. Para transcrever os takes brutos, o caminho
 * óbvio (ffmpeg -vn pela rede) lê o arquivo INTEIRO: no MP4 o áudio vem intercalado com o vídeo.
 * Um episódio pode ter mais de 10 GB de takes em 4K; a 2,5 MB/s, isso é mais de uma hora para tirar
 * um áudio que é ~0,2% do arquivo.
 *
 * O MP4 tem um índice (a caixa `moov`) que diz onde está cada pedaço de áudio. Aqui: acha o índice
 * (lendo só os cabeçalhos das caixas de topo), lê a faixa de som dele, pede ao Drive SÓ os pedaços
 * de áudio (pedidos parciais, `Range`) e remonta o AAC num arquivo .aac (ADTS), que o ffmpeg e o
 * whisper leem.
 *
 * Sem dependência: o MP4 é lido à mão, só o necessário (hdlr, mdhd, stsd/esds, stsz, stsc, stco/co64).
 */

/** Lê os cabeçalhos das caixas de topo até achar o `moov`. `ler(inicio, n)` devolve um Buffer. */
async function acharMoov(ler, tamanho) {
  let pos = 0;
  for (let k = 0; k < 64 && pos < tamanho; k++) {
    const h = await ler(pos, 16);
    if (h.length < 8) break;
    let tam = h.readUInt32BE(0);
    const tipo = h.toString('latin1', 4, 8);
    if (tam === 1) tam = Number(h.readBigUInt64BE(8));
    if (tam === 0) tam = tamanho - pos; // vai até o fim do arquivo
    if (tipo === 'moov') return { inicio: pos, tamanho: tam };
    if (tam < 8) break;
    pos += tam;
  }
  throw new Error('não achei o índice (moov) do vídeo');
}

/** As caixas filhas de um trecho de buffer: [{ tipo, ini, fim }] (ini = começo do conteúdo). */
function filhas(buf, de = 0, ate = buf.length) {
  const out = [];
  let p = de;
  while (p + 8 <= ate) {
    let tam = buf.readUInt32BE(p);
    const tipo = buf.toString('latin1', p + 4, p + 8);
    let cab = 8;
    if (tam === 1) { tam = Number(buf.readBigUInt64BE(p + 8)); cab = 16; }
    if (tam === 0) tam = ate - p;
    if (tam < cab || p + tam > ate) break;
    out.push({ tipo, ini: p + cab, fim: p + tam });
    p += tam;
  }
  return out;
}
const filha = (buf, caixa, tipo) => filhas(buf, caixa.ini, caixa.fim).find((c) => c.tipo === tipo);
const caminho = (buf, caixa, tipos) => tipos.reduce((c, t) => (c ? filha(buf, c, t) : null), caixa);

/** O AudioSpecificConfig do AAC, de dentro do esds (os descritores MPEG-4, com tamanho variável). */
function configDoAac(buf, esds) {
  let p = esds.ini + 4; // versão e flags
  const tamanhoDesc = () => {
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const b = buf[p++];
      n = (n << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return n;
  };
  while (p < esds.fim) {
    const tag = buf[p++];
    const n = tamanhoDesc();
    if (tag === 0x03) { p += 3; continue; } // ES_Descriptor: id (2) + flags (1); os filhos vêm dentro
    if (tag === 0x04) { p += 13; continue; } // DecoderConfigDescriptor: os 13 bytes fixos, depois o 0x05
    if (tag === 0x05) return buf.subarray(p, p + n); // DecoderSpecificInfo = o AudioSpecificConfig
    p += n;
  }
  throw new Error('o áudio AAC veio sem a configuração (esds)');
}

/** A faixa de som do índice: o codec, a configuração e onde está cada amostra (byte e tamanho). */
function faixaDeSom(moov) {
  const raiz = { ini: 8, fim: moov.length };
  for (const trak of filhas(moov, raiz.ini, raiz.fim).filter((c) => c.tipo === 'trak')) {
    const mdia = filha(moov, trak, 'mdia');
    const hdlr = mdia && filha(moov, mdia, 'hdlr');
    if (!hdlr || moov.toString('latin1', hdlr.ini + 8, hdlr.ini + 12) !== 'soun') continue;
    const mdhd = filha(moov, mdia, 'mdhd');
    const v = moov[mdhd.ini];
    const escala = v === 1 ? moov.readUInt32BE(mdhd.ini + 20) : moov.readUInt32BE(mdhd.ini + 12);
    const stbl = caminho(moov, mdia, ['minf', 'stbl']);
    const stsd = filha(moov, stbl, 'stsd');
    const entrada = filhas(moov, stsd.ini + 8, stsd.fim)[0];
    const codec = entrada.tipo;
    if (codec !== 'mp4a') return { codec };
    // a entrada de áudio tem 28 bytes fixos (36 na versão 1 do QuickTime) antes das caixas filhas
    const versao = moov.readUInt16BE(entrada.ini + 8);
    const fixos = versao === 1 ? 44 : versao === 2 ? 64 : 28;
    const esds = filhas(moov, entrada.ini + fixos, entrada.fim).find((c) => c.tipo === 'esds')
      || filhas(moov, entrada.ini + fixos, entrada.fim).flatMap((c) => (c.tipo === 'wave' ? filhas(moov, c.ini, c.fim) : [])).find((c) => c.tipo === 'esds');
    if (!esds) throw new Error('o áudio AAC veio sem a configuração (esds)');
    const asc = configDoAac(moov, esds);
    // os tamanhos das amostras
    const stsz = filha(moov, stbl, 'stsz');
    const fixo = moov.readUInt32BE(stsz.ini + 4);
    const n = moov.readUInt32BE(stsz.ini + 8);
    const tamanhos = new Array(n);
    for (let i = 0; i < n; i++) tamanhos[i] = fixo || moov.readUInt32BE(stsz.ini + 12 + i * 4);
    // onde começa cada pedaço (chunk)
    const stco = filha(moov, stbl, 'stco');
    const co64 = filha(moov, stbl, 'co64');
    const pedacos = [];
    if (stco) { const k = moov.readUInt32BE(stco.ini + 4); for (let i = 0; i < k; i++) pedacos.push(moov.readUInt32BE(stco.ini + 8 + i * 4)); }
    else { const k = moov.readUInt32BE(co64.ini + 4); for (let i = 0; i < k; i++) pedacos.push(Number(moov.readBigUInt64BE(co64.ini + 8 + i * 8))); }
    // quantas amostras em cada pedaço (stsc, em faixas)
    const stsc = filha(moov, stbl, 'stsc');
    const ks = moov.readUInt32BE(stsc.ini + 4);
    const faixas = [];
    for (let i = 0; i < ks; i++) faixas.push({ primeiro: moov.readUInt32BE(stsc.ini + 8 + i * 12), amostras: moov.readUInt32BE(stsc.ini + 12 + i * 12) });
    const amostras = [];
    let s = 0;
    for (let c = 0; c < pedacos.length; c++) {
      const f = faixas.filter((x) => x.primeiro <= c + 1).at(-1);
      let off = pedacos[c];
      for (let j = 0; j < f.amostras && s < n; j++, s++) {
        amostras.push({ off, tam: tamanhos[s] });
        off += tamanhos[s];
      }
    }
    return { codec, asc, escala, amostras, pedacos: pedacos.length };
  }
  return { codec: null };
}

/**
 * Junta as amostras em pedidos ao Drive: as que se encostam (ou quase, até `folga` bytes de vídeo
 * no meio) viram um pedido só. Menos pedidos, um pouco mais de bytes.
 */
function pedidos(amostras, folga = 64 * 1024, maximo = Infinity) {
  const out = [];
  for (const a of amostras) {
    const u = out.at(-1);
    if (u && a.off >= u.fim && a.off - u.fim <= folga && a.off + a.tam - u.ini <= maximo) u.fim = a.off + a.tam;
    else out.push({ ini: a.off, fim: a.off + a.tam });
  }
  return out;
}

/**
 * Pedacinhos ou blocos. Um take 4K de câmera intercala um pedacinho de áudio a cada quadro: 1:18 de
 * vídeo (1 GB) são 3.639 pedidos de ~1,2 KB, 173 s. Cada pedido ao Drive espera ~0,6 s, e o Drive
 * não aceita vários trechos num pedido só (501). Baixar o arquivo em blocos grandes (até 8 MB, em
 * paralelo) traz o vídeo junto, mas numa conexão rápida (21 MB/s) sai bem mais rápido; numa lenta
 * (2,5 MB/s), não. O app estima os dois e fica com o menor:
 * pedacinhos = pedidos × espera ÷ paralelo; blocos = bytes ÷ banda + pedidos × espera ÷ paralelo.
 * A banda vem de um bloco de 8 MB (um de 2 MB mede de menos: a conexão ainda está acelerando).
 */
const PEDIDO_MAX = 8 * 1048576;
const FOLGA_FINA = 64 * 1024;
function escolherPlano(amostras, { banda, espera, paralelo }) {
  const fino = pedidos(amostras, FOLGA_FINA);
  const grosso = pedidos(amostras, PEDIDO_MAX, PEDIDO_MAX);
  const bytes = (l) => l.reduce((s, x) => s + (x.fim - x.ini), 0);
  const tFino = (fino.length * espera) / paralelo;
  const tGrosso = bytes(grosso) / banda + (grosso.length * espera) / paralelo;
  // sem medição a conta dá NaN, e NaN < x é falso: fica o caminho de sempre (pedacinhos)
  return tGrosso < tFino ? { lista: grosso, plano: 'blocos', estimado: tGrosso } : { lista: fino, plano: 'pedacinhos', estimado: tFino };
}

/** Mede a espera de um pedido (1 byte) e a banda (um bloco de 8 MB) no próprio arquivo. */
async function medirRede(ler, tamanho) {
  const n = Math.min(PEDIDO_MAX, Math.max(1, Math.floor(tamanho / 4)));
  const meio = Math.max(0, Math.floor(tamanho / 2) - n);
  const t0 = Date.now();
  await ler(meio, 1);
  const espera = (Date.now() - t0) / 1000;
  const t1 = Date.now();
  await ler(meio, n);
  const t = (Date.now() - t1) / 1000;
  return { espera, banda: n / Math.max(0.05, t - espera) };
}

/** O cabeçalho ADTS de um quadro AAC (7 bytes), a partir do AudioSpecificConfig. */
function cabecalhoAdts(asc, tamanho) {
  const perfil = (asc[0] >> 3) - 1; // AAC-LC = 2 → 1
  const freq = ((asc[0] & 0x07) << 1) | (asc[1] >> 7);
  const canais = (asc[1] >> 3) & 0x0f;
  const total = tamanho + 7;
  return Buffer.from([0xff, 0xf1, ((perfil & 3) << 6) | ((freq & 0x0f) << 2) | ((canais >> 2) & 1), ((canais & 3) << 6) | ((total >> 11) & 3), (total >> 3) & 0xff, ((total & 7) << 5) | 0x1f, 0xfc]);
}

/**
 * O áudio inteiro do vídeo num .aac (ADTS), baixando só o índice e os pedaços de som.
 * `ler(inicio, n)`: os bytes do arquivo (no Drive, um pedido com Range). `paralelo`: pedidos ao
 * mesmo tempo. Devolve os números, para a tela mostrar quanto se poupou.
 */
async function extrairAudio({ ler, tamanho, destino, paralelo = 12, aoAndar = () => {}, medir = medirRede }) {
  const m = await acharMoov(ler, tamanho);
  const moov = await ler(m.inicio, m.tamanho);
  const f = faixaDeSom(moov);
  if (!f.codec) throw new Error('o vídeo não tem áudio');
  if (f.codec !== 'mp4a') throw new Error(`o áudio é ${f.codec}, não AAC: este vídeo vai pelo caminho comum`);
  // poucos pedaços (o áudio do celular vem em blocos grandes): nem vale medir a rede
  let escolha = { lista: pedidos(f.amostras, FOLGA_FINA), plano: 'pedacinhos' };
  if (escolha.lista.length > 200) escolha = escolherPlano(f.amostras, { ...(await medir(ler, tamanho)), paralelo });
  const lista = escolha.lista;
  aoAndar(escolha.plano === 'blocos' ? `o áudio vem em ${lista.length} blocos (a rede está rápida)` : `${lista.length} pedaços de áudio`);
  const partes = new Array(lista.length);
  let feitos = 0;
  let proximo = 0;
  const trabalhador = async () => {
    while (proximo < lista.length) {
      const k = proximo++;
      partes[k] = await ler(lista[k].ini, lista[k].fim - lista[k].ini);
      if (++feitos % 50 === 0) aoAndar(`${feitos} de ${lista.length} pedaços de áudio`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(paralelo, lista.length) }, trabalhador));
  // remonta: cada amostra sai do pedido que a contém, com o cabeçalho ADTS na frente
  const saida = [];
  let k = 0;
  for (const a of f.amostras) {
    while (lista[k].fim < a.off + a.tam) k++;
    const p = partes[k].subarray(a.off - lista[k].ini, a.off - lista[k].ini + a.tam);
    saida.push(cabecalhoAdts(f.asc, a.tam), p);
  }
  require('node:fs').writeFileSync(destino, Buffer.concat(saida));
  const baixados = lista.reduce((s, x) => s + (x.fim - x.ini), 0) + m.tamanho;
  return { amostras: f.amostras.length, pedidos: lista.length, plano: escolha.plano, baixados, tamanho, segundos: (f.amostras.length * 1024) / (f.escala || 48000) };
}

/** O leitor de um arquivo do Drive por partes (Range), com a conexão do canal. */
/**
 * O leitor de um arquivo do Drive por partes (Range), com a conexão do canal. O limite aqui é a
 * COTA de pedidos por minuto do projeto no Google (um take 4K de 74 s são 2.317 pedidos de 1,2 KB;
 * com 48 ao mesmo tempo o Drive responde 403 "Units per minute per user"): na cota, espera e tenta
 * de novo, em vez de falhar. `esperar` existe para o teste não dormir.
 */
function leitorDoDrive(id, token, buscar = fetch, { esperar = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`;
  return async (inicio, n) => {
    for (let tentativa = 1; ; tentativa++) {
      let r;
      try {
        // `token` pode ser a função que renova o login: a transcrição de um episódio passa de 1 h, e o
        // login vence no meio (401)
        const chave = typeof token === 'function' ? await token() : token;
        r = await buscar(url, { headers: { authorization: `Bearer ${chave}`, range: `bytes=${inicio}-${inicio + n - 1}` } });
      } catch (e) {
        if (tentativa >= 4) throw e; // a conexão cai às vezes no meio dos arquivos grandes
        await esperar(1000 * tentativa);
        continue;
      }
      if (r.status === 206 || r.status === 200) return Buffer.from(await r.arrayBuffer());
      const texto = await r.text().catch(() => '');
      if (r.status === 401 && typeof token === 'function' && tentativa < 3) continue; // a função traz a chave nova
      const cota = r.status === 429 || (r.status === 403 && /quota|rate/i.test(texto));
      if (!cota || tentativa >= 12) throw new Error(`o Drive respondeu ${r.status}${cota ? ' (cota de pedidos por minuto): tente de novo em alguns minutos' : ''}`);
      await esperar(Math.min(60000, 5000 * tentativa));
    }
  };
}

/**
 * A faixa de VÍDEO do índice, para o XML do Premiere: o tamanho que aparece na tela (o celular em pé
 * grava 1920×1080 com a matriz girada 90°: aqui já sai 1080×1920), quadros por segundo (escala do
 * mdhd ÷ a duração de amostra mais comum do stts) e a duração. E a data de criação do arquivo
 * (mvhd, segundos desde 1904): a do iPhone é a hora da gravação.
 */
const DE_1904_A_1970 = 2082844800;
function faixaDeVideo(moov) {
  const raiz = { ini: 8, fim: moov.length };
  const mvhd = filhas(moov, raiz.ini, raiz.fim).find((c) => c.tipo === 'mvhd');
  let criadoEm = null;
  if (mvhd) {
    const seg = moov[mvhd.ini] === 1 ? Number(moov.readBigUInt64BE(mvhd.ini + 4)) : moov.readUInt32BE(mvhd.ini + 4);
    if (seg > DE_1904_A_1970) criadoEm = new Date((seg - DE_1904_A_1970) * 1000).toISOString();
  }
  for (const trak of filhas(moov, raiz.ini, raiz.fim).filter((c) => c.tipo === 'trak')) {
    const mdia = filha(moov, trak, 'mdia');
    const hdlr = mdia && filha(moov, mdia, 'hdlr');
    if (!hdlr || moov.toString('latin1', hdlr.ini + 8, hdlr.ini + 12) !== 'vide') continue;
    const tkhd = filha(moov, trak, 'tkhd');
    const v1 = moov[tkhd.ini] === 1;
    const matriz = tkhd.ini + (v1 ? 52 : 40);
    const [a, b] = [moov.readInt32BE(matriz), moov.readInt32BE(matriz + 4)];
    let largura = moov.readUInt32BE(tkhd.ini + (v1 ? 88 : 76)) >>> 16;
    let altura = moov.readUInt32BE(tkhd.ini + (v1 ? 92 : 80)) >>> 16;
    const girado = a === 0 && Math.abs(b) === 0x10000; // 90° ou 270°
    if (girado) [largura, altura] = [altura, largura];
    const mdhd = filha(moov, mdia, 'mdhd');
    const vm = moov[mdhd.ini] === 1;
    const escala = moov.readUInt32BE(mdhd.ini + (vm ? 20 : 12));
    const dur = vm ? Number(moov.readBigUInt64BE(mdhd.ini + 24)) : moov.readUInt32BE(mdhd.ini + 16);
    const stts = caminho(moov, mdia, ['minf', 'stbl', 'stts']);
    let delta = 0;
    let mais = 0;
    for (let i = 0, n = moov.readUInt32BE(stts.ini + 4); i < n; i++) {
      const qtd = moov.readUInt32BE(stts.ini + 8 + i * 8);
      if (qtd > mais) { mais = qtd; delta = moov.readUInt32BE(stts.ini + 12 + i * 8); }
    }
    return { largura, altura, girado, fps: delta ? Math.round((escala / delta) * 1000) / 1000 : null, segundos: Math.round((dur / escala) * 1000) / 1000, criadoEm };
  }
  return { largura: null, altura: null, fps: null, segundos: null, criadoEm };
}

module.exports = { escolherPlano, medirRede, PEDIDO_MAX, faixaDeVideo, acharMoov, faixaDeSom, pedidos, cabecalhoAdts, extrairAudio, leitorDoDrive, filhas };
