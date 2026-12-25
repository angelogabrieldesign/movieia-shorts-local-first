'use strict';

/**
 * A saída para o Premiere:
 *  - o XML do Final Cut 7 (xmeml v4), que o Premiere importa (Arquivo › Importar) como uma
 *    sequência com cada pedaço que fica no lugar, vídeo e áudio ligados, apontando para o arquivo
 *    ORIGINAL de cada take (nada é recodificado: o corte é refeito lá, com tudo editável);
 *  - uma EDL CMX 3600, de reserva: uma faixa só, os nomes dos arquivos em comentário.
 *
 * Só sai da edição APROVADA: nada é cortado sem a pessoa aprovar.
 *
 * O caminho de cada arquivo é a pasta dos brutos (padrão: Filmes/MovieIA/<ep>/brutos, com o nome
 * original). Se o Premiere não achar, a pessoa aponta a pasta uma vez ("Link Media") e o resto acha
 * sozinho pelo nome.
 *
 * Os quadros: 59,94 e 29,97 são "NTSC" (timebase 60/30 com ntsc TRUE); a sequência usa o tamanho e
 * os quadros mais comuns entre os takes com fala. Cada clipe guarda os quadros do PRÓPRIO arquivo
 * (um celular a 60 numa sequência de 59,94 continua certo).
 */

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const r3 = (v) => Math.round(v * 1000) / 1000;
const { ZOOM } = require('./exportar');

/**
 * O que FICA de cada take: o take inteiro menos os cortes ligados, na ordem. Pedaço menor que
 * MIN_PEDACO não entra: entre dois cortes, é um fiapo que pisca na tela (5 quadros não se ouvem).
 */
const MIN_PEDACO = 0.2;
function segmentos(edicao) {
  // o zoom nos pulos vem da edição: os pedaços dela são estes mesmos, na mesma ordem
  const comZoom = (lista) => (edicao.pedacos?.length === lista.length ? lista.map((x, k) => (edicao.pedacos[k].zoom ? { ...x, zoom: true } : x)) : lista);
  // a timeline: depois da primeira mexida, a edição é a lista de pedaços da pessoa, na ordem dela
  if (edicao.linha) {
    const nomes = new Map(edicao.takes.map((t) => [t.id, t.nome]));
    return comZoom(edicao.linha.map((p) => ({ take: p.take, nome: nomes.get(p.take) || p.take, de: p.de, ate: p.ate })));
  }
  const out = [];
  for (const t of edicao.takes) {
    const cortes = edicao.cortes.filter((c) => c.take === t.id && c.ligado).sort((a, b) => a.de - b.de);
    let p = 0;
    for (const c of cortes) {
      if (c.de - p >= MIN_PEDACO) out.push({ take: t.id, nome: t.nome, de: r3(p), ate: r3(c.de) });
      p = Math.max(p, c.ate);
    }
    if (t.segundos - p >= MIN_PEDACO) out.push({ take: t.id, nome: t.nome, de: r3(p), ate: r3(t.segundos) });
  }
  return comZoom(out);
}

/** Os quadros do arquivo como o xmeml quer: timebase inteiro e se é NTSC (×1000/1001). */
function taxa(fps) {
  const f = Number(fps) || 30;
  const base = Math.round(f);
  const ntsc = Math.abs(f - (base * 1000) / 1001) < 0.02;
  return { base, ntsc, real: ntsc ? (base * 1000) / 1001 : base };
}
const quadros = (seg, t) => Math.round(seg * t.real);

// o mais comum, pesado pela duração (um take de 2 min decide mais que dez de 3 s)
function maisComum(lista, chave) {
  const peso = new Map();
  for (const x of lista) peso.set(chave(x), (peso.get(chave(x)) || 0) + (x.peso || 1));
  return [...peso.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rate = (t) => `<rate><timebase>${t.base}</timebase><ntsc>${t.ntsc ? 'TRUE' : 'FALSE'}</ntsc></rate>`;

/**
 * O XML. `videos` diz, por id do take, { largura, altura, fps, segundos }; `pasta` é onde os brutos
 * estão (ou vão estar) no computador.
 */
function xml(edicao, { videos, pasta, titulo }) {
  const segs = segmentos(edicao);
  if (!segs.length) throw new Error('a edição não tem nenhum pedaço');
  const falta = [...new Set(segs.map((s) => s.take))].filter((id) => !videos[id]?.fps);
  if (falta.length) throw new Error(`falta o tamanho e os quadros de ${falta.length} take(s) — leia do Drive antes`);
  const comPeso = segs.map((s) => ({ ...videos[s.take], peso: s.ate - s.de }));
  const seq = taxa(maisComum(comPeso, (v) => taxa(v.fps).real));
  const [larg, alt] = String(maisComum(comPeso, (v) => `${v.largura}x${v.altura}`)).split('x').map(Number);

  const arquivos = new Map();
  let n = 0;
  const arquivo = (s) => {
    if (arquivos.has(s.take)) return `<file id="${arquivos.get(s.take)}"/>`;
    const id = `arquivo-${arquivos.size + 1}`;
    arquivos.set(s.take, id);
    const v = videos[s.take];
    const t = taxa(v.fps);
    return `<file id="${id}"><name>${esc(s.nome)}</name><pathurl>${esc(pathToFileURL(path.join(pasta, s.nome)).href.replace('file:///', 'file://localhost/'))}</pathurl>${rate(t)}<duration>${quadros(v.segundos, t)}</duration>`
      + `<media><video><samplecharacteristics><width>${v.largura}</width><height>${v.altura}</height></samplecharacteristics></video><audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio></media></file>`;
  };
  let posicao = 0;
  const vid = [];
  const aud = [];
  for (const s0 of segs) {
    n++;
    const v = videos[s0.take];
    // o fim do take pela duração DO ARQUIVO (o índice do Drive arredonda para o segundo)
    const s = { ...s0, ate: Math.min(s0.ate, v.segundos || s0.ate) };
    const t = taxa(v.fps);
    const dur = quadros(s.ate - s.de, seq);
    const comum = `<name>${esc(s.nome)}</name><enabled>TRUE</enabled><duration>${quadros(v.segundos, t)}</duration>${rate(t)}<start>${posicao}</start><end>${posicao + dur}</end><in>${quadros(s.de, t)}</in><out>${quadros(s.de, t) + quadros(s.ate - s.de, t)}</out>`;
    const liga = `<link><linkclipref>v-${n}</linkclipref><mediatype>video</mediatype></link><link><linkclipref>a-${n}</linkclipref><mediatype>audio</mediatype></link>`;
    // o zoom nos pulos vira a Escala do Movimento no Premiere, que ainda pode ser mudada lá
    const zoom = s.zoom ? `<filter><effect><name>Basic Motion</name><effectid>basic</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype><parameter><parameterid>scale</parameterid><name>Scale</name><valuemin>0</valuemin><valuemax>1000</valuemax><value>${Math.round(ZOOM * 100)}</value></parameter></effect></filter>` : '';
    vid.push(`<clipitem id="v-${n}">${comum}${arquivo(s)}${zoom}${liga}</clipitem>`);
    aud.push(`<clipitem id="a-${n}">${comum}<file id="${arquivos.get(s.take)}"/><sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>${liga}</clipitem>`);
    posicao += dur;
  }
  // os apoios na faixa V2, sem som: cada um no segundo da edição em que cai
  const apoios = (edicao.apoios || []).filter((ap) => videos[ap.fonte.id]?.fps);
  const v2 = apoios.map((ap, k) => {
    const v = videos[ap.fonte.id];
    const t = taxa(v.fps);
    const s2 = { take: ap.fonte.id, nome: ap.fonte.nome };
    return `<clipitem id="b-${k + 1}"><name>${esc(ap.fonte.nome)}</name><enabled>TRUE</enabled><duration>${quadros(v.segundos, t)}</duration>${rate(t)}<start>${quadros(ap.ini, seq)}</start><end>${quadros(ap.fim, seq)}</end><in>${quadros(ap.de, t)}</in><out>${quadros(ap.ate, t)}</out>${arquivo(s2)}</clipitem>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
<sequence id="sequencia-1">
<name>${esc(titulo)}</name>
<duration>${posicao}</duration>
${rate(seq)}
<timecode>${rate(seq)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>
${(edicao.textos || []).map((x) => `<marker><name>${esc(x.texto)}</name><comment>${x.tipo === 'nome' ? 'lower third' : 'destaque'}</comment><in>${quadros(x.ini, seq)}</in><out>${quadros(x.fim, seq)}</out></marker>`).join('\n')}
<media>
<video>
<format><samplecharacteristics>${rate(seq)}<width>${larg}</width><height>${alt}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></format>
<track>
${vid.join('\n')}
</track>${v2.length ? `\n<track>\n${v2.join('\n')}\n</track>` : ''}
</video>
<audio>
<track>
${aud.join('\n')}
</track>
</audio>
</media>
</sequence>
</xmeml>
`;
}

/** O .srt dos textos: o CapCut importa como legenda, e o estilo se troca de uma vez. */
function srt(textos) {
  const hms = (t) => {
    const ms = Math.round(t * 1000);
    const p = (v, n = 2) => String(v).padStart(n, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return textos.map((x, i) => `${i + 1}\n${hms(x.ini)} --> ${hms(x.fim)}\n${x.texto}\n`).join('\n');
}

/** A lista dos textos com o timecode do vídeo final, para conferir e aplicar à mão. */
function listaDeTextos(textos, fps, ep) {
  const t = taxa(fps);
  const linhas = [`${ep} — textos (onde entram no vídeo pré-pronto)`, ''];
  for (const x of textos) linhas.push(`${timecode(quadros(x.ini, t), t.base)}  ${x.tipo === 'nome' ? 'LOWER THIRD' : 'DESTAQUE   '}  ${x.texto}${x.motivo ? `   (${x.motivo})` : ''}`);
  return `${linhas.join('\n')}\n`;
}

/** O timecode HH:MM:SS:QQ (sem drop frame) de um número de quadros. */
function timecode(q, base) {
  const f = q % base;
  const s = Math.floor(q / base);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, f].map((x) => String(x).padStart(2, '0')).join(':');
}

/** A EDL CMX 3600, na taxa da sequência: um evento por pedaço, o arquivo no comentário. */
function edl(edicao, { videos, titulo }) {
  const segs = segmentos(edicao);
  const comPeso = segs.map((s) => ({ ...videos[s.take], peso: s.ate - s.de }));
  const seq = taxa(maisComum(comPeso, (v) => taxa(v?.fps).real));
  const linhas = [`TITLE: ${titulo.replace(/[^\x20-\x7e]/g, '')}`, 'FCM: NON-DROP FRAME', ''];
  let pos = 0;
  segs.forEach((s, i) => {
    const ini = quadros(s.de, seq);
    const dur = quadros(s.ate - s.de, seq);
    linhas.push(`${String(i + 1).padStart(3, '0')}  AX       AA/V  C        ${timecode(ini, seq.base)} ${timecode(ini + dur, seq.base)} ${timecode(pos, seq.base)} ${timecode(pos + dur, seq.base)}`);
    linhas.push(`* FROM CLIP NAME: ${s.nome}`, '');
    pos += dur;
  });
  return linhas.join('\n');
}

module.exports = { srt, listaDeTextos, MIN_PEDACO, segmentos, taxa, timecode, xml, edl };
