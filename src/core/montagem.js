'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const claude = require('./claude');
const shorts = require('./shorts');
const falas = require('./falas');
const tempo = require('./tempo');

/**
 * A pré-montagem do episódio longo. O Montador lê o roteiro, a fala transcrita de cada take (`falas`)
 * e o catálogo visual do Olho, e devolve a lista de cortes. O app confere a lista, calcula a timeline
 * (fala na faixa de baixo, b-roll por cima) e faz a prévia de revisão no FilmCraft.
 *
 * A entrega é MP4 e os cortes numerados, que servem a qualquer editor (o CapCut não abre XML de
 * Premiere). A prévia de revisão é rápida de propósito: o áudio de verdade (já baixado na
 * transcrição) e UM quadro de cada corte, porque baixar o vídeo 4K de todos os takes levaria perto de
 * uma hora; o vídeo de verdade só sai depois que a pessoa aprova os cortes.
 */

const AGENTE = path.join(__dirname, '..', 'agentes', 'canal', 'montador.md');

/** O roteiro do episódio (o guardado pela Equipe do canal, ligado pelo `episodio`). */
function roteiroDoEpisodio(base, ep) {
  const r = Object.values(base.canal?.roteiros || {}).find((x) => String(x.episodio).toUpperCase() === String(ep).toUpperCase());
  if (!r?.cenas?.length) throw new Error(`o ${ep} ainda não tem roteiro no app (Equipe → Roteiro)`);
  return r;
}

/** O que o Montador recebe: o roteiro, os takes (o que se vê e o que se fala) e o estilo do canal. */
function contexto(base, ep, diretorioDados) {
  const r = roteiroDoEpisodio(base, ep);
  const takes = falas.takesDoEpisodio(base, ep).map((t) => {
    const f = falas.falaDoTake(diretorioDados, t.id);
    return { id: t.id, nome: t.nome, segundos: t.segundos, vertical: !!t.vertical, visual: { descricao: t.descricao, momentos: (t.momentos || []).map((m) => ({ de: m.de, ate: m.ate, o_que: m.o_que })) }, fala: f ? f.frases.map((x) => ({ de: x.de, ate: x.ate, texto: String(x.texto).trim() })) : null };
  });
  const semFala = takes.filter((t) => t.fala === null).length;
  return { contexto: { episodio: ep, titulo: r.titulo_de_trabalho, roteiro: { cenas: r.cenas.map((c) => ({ n: c.n, titulo: c.titulo, segundos: c.segundos, fala: c.fala, broll: c.broll })) }, takes, estilo: require('./perfil').texto('estilo.md') }, semFala };
}

/** As regras que a lista de cortes tem de passar. Devolve as falhas, em frases. */
function falhasDosCortes(j, ctx) {
  const f = [];
  if (!Array.isArray(j?.cortes) || !j.cortes.length) return ['"cortes" é uma lista com pelo menos um corte'];
  const takes = new Map(ctx.takes.map((t) => [t.id, t]));
  const cenas = new Set(ctx.roteiro.cenas.map((c) => c.n));
  j.cortes.forEach((c, i) => {
    const n = `corte ${i + 1}`;
    const t = takes.get(c.take);
    if (!cenas.has(Number(c.cena))) f.push(`${n}: a cena ${c.cena} não existe no roteiro`);
    if (!['fala', 'broll'].includes(c.papel)) f.push(`${n}: o papel é "fala" ou "broll"`);
    if (!t) return f.push(`${n}: o take "${c.take}" não está no material deste episódio`);
    if (!(Number(c.de) >= 0 && Number(c.ate) > Number(c.de) && Number(c.ate) <= (t.segundos || 0) + 0.05)) f.push(`${n}: de/até dentro do take ${t.nome} (0 a ${t.segundos} s)`);
    else if (c.papel === 'broll' && !(c.ate - c.de >= 1 && c.ate - c.de <= 8)) f.push(`${n}: o b-roll tem de 1 a 8 s (tem ${Math.round((c.ate - c.de) * 10) / 10})`);
    else if (c.papel === 'fala' && c.ate - c.de < 0.5) f.push(`${n}: fala de menos de meio segundo`);
  });
  // toda cena tem fala, ou diz em "faltas" por que não tem
  const faltas = (j.faltas || []).join(' ');
  for (const c of ctx.roteiro.cenas) if (!j.cortes.some((x) => Number(x.cena) === c.n && x.papel === 'fala') && !new RegExp(`cena ${c.n}\\b`, 'i').test(faltas)) f.push(`a cena ${c.n} (${c.titulo}) ficou sem fala: monte a fala ou diga em "faltas" por quê`);
  return f;
}

/**
 * A timeline: as falas em sequência na faixa de baixo (V1 + o áudio delas); os b-rolls de cada
 * cena por cima (V2), em sequência a partir do começo da cena, cortados no fim dela. Cena sem fala
 * vira só b-roll, na faixa de baixo, com o som do próprio b-roll.
 */
function timeline(cortes) {
  const ordem = [...cortes].map((c, i) => ({ ...c, i })).sort((a, b) => Number(a.cena) - Number(b.cena) || a.i - b.i);
  const linha = [];
  let t = 0;
  const cenas = [...new Set(ordem.map((c) => Number(c.cena)))];
  for (const n of cenas) {
    const daCena = ordem.filter((c) => Number(c.cena) === n);
    const fala = daCena.filter((c) => c.papel === 'fala');
    const broll = daCena.filter((c) => c.papel === 'broll');
    const inicio = t;
    const base = fala.length ? fala : broll;
    for (const c of base) {
      const dur = Math.round((c.ate - c.de) * 1000) / 1000;
      linha.push({ faixa: 'V1', t: Math.round(t * 1000) / 1000, dur, corte: c, som: true });
      t += dur;
    }
    if (!fala.length) continue;
    let tb = inicio;
    for (const c of broll) {
      const dur = Math.min(c.ate - c.de, t - tb);
      if (dur < 0.5) break;
      linha.push({ faixa: 'V2', t: Math.round(tb * 1000) / 1000, dur: Math.round(dur * 1000) / 1000, corte: c, som: false });
      tb += dur;
    }
  }
  return { linha, segundos: Math.round(t * 100) / 100 };
}

/** Pede a lista ao Montador; o que não passa nas regras volta uma vez, com o motivo. */
async function montar(base, ep, { diretorioDados, bin = claude.acharClaude(), chamar = claude.chamarClaude, aoAndar = () => {}, em = tempo.agora() } = {}) {
  if (!bin) throw new Error('não achei o Claude Code neste computador — o Montador precisa dele');
  const { contexto: ctx, semFala } = contexto(base, ep, diretorioDados);
  if (semFala === ctx.takes.length) throw new Error(`os takes do ${ep} ainda não foram transcritos — rode: episodio ${ep} falas`);
  const agente = claude.lerAgente(AGENTE);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-montador-'));
  try {
    let stdin = `A pré-montagem do episódio ${ep}:\n${JSON.stringify(ctx)}\n\nResponda só com o bloco json.`;
    let falhas = [];
    for (let k = 1; k <= 2; k++) {
      aoAndar(k === 1 ? 'o Montador está lendo o roteiro e os takes' : 'o Montador está corrigindo a lista');
      const r = await chamar({ bin, args: claude.argumentos(agente), stdin, cwd: pasta });
      if (!r.ok) throw new Error(`o Montador não respondeu: ${r.motivo}`);
      const j = claude.extrairJson(r.texto, ['cortes']);
      falhas = falhasDosCortes(j, ctx);
      if (!falhas.length) {
        const m = { em, episodio: ep, cortes: j.cortes.map((c) => ({ cena: Number(c.cena), papel: c.papel, take: c.take, nome: ctx.takes.find((t) => t.id === c.take).nome, de: Number(c.de), ate: Number(c.ate), texto: String(c.texto || ''), porque: String(c.porque || '') })), faltas: (j.faltas || []).map(String) };
        m.segundos = timeline(m.cortes).segundos;
        return m;
      }
      stdin += `\n\nO app recusou a lista:\n${falhas.map((x) => `- ${x}`).join('\n')}\nCorrija e responda de novo, a lista inteira, só com o bloco json.`;
    }
    throw new Error(`a lista do Montador não passou nas regras: ${falhas[0]}`);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/** Guarda a montagem no app (a lista é pequena; a mídia fica fora da base). */
function guardar(base, m) {
  base.canal = base.canal || {};
  base.canal.montagens = { ...(base.canal.montagens || {}), [m.episodio]: m };
  return m;
}

// ── a prévia de revisão: o áudio de verdade + um quadro de cada corte, no FilmCraft ─────────

const TICKS = 254016000000; // os ticks do FilmCraft por segundo (exatos para qualquer fps)
const tk = (s) => Math.round(s * TICKS);
// ferramenta de terceiros, opcional: sem ela a prévia da montagem não sai, e o resto funciona
const FILMCRAFT = process.env.MOVIEIA_FILMCRAFT || '';

/**
 * O roteiro de comandos do FilmCraft para a prévia: sequência 1920×1080 a 30 fps; o áudio de cada
 * fala (do .m4a do take) na faixa A1; o quadro de cada corte na V1 ou na V2, no tempo da timeline;
 * o áudio marcado como diálogo e nivelado em −14 LUFS; salva o projeto e exporta a prévia.
 * Os ids dos itens importados só se sabem depois do import, então este roteiro tem dois tempos:
 * `importar` (os caminhos) e `montar(ids)` (o resto, com os ids que o import devolveu).
 */
function comandosDaPrevia({ linha, quadros, audios, projeto }) {
  const importar = [
    { id: 'file.newProject', params: { name: 'pre-montagem' } },
    { id: 'file.newSequence', params: { name: 'pre-montagem', width: 1920, height: 1080, fps: 30 } },
    { id: 'file.import', params: { paths: [...quadros, ...audios.map((a) => a.arquivo)] } },
  ];
  const montarCom = (ids) => {
    const idQuadro = (k) => ids[k];
    const idAudio = (take) => ids[quadros.length + audios.findIndex((a) => a.take === take)];
    const cmds = [];
    linha.forEach((x, k) => {
      cmds.push({ id: 'timeline.place', params: { item: idQuadro(k), track: x.faixa, seconds: x.t, duration: tk(x.dur), audio: false } });
      if (x.som) cmds.push({ id: 'timeline.place', params: { item: idAudio(x.corte.take), track: 'A1', seconds: x.t, sourceIn: tk(x.corte.de), duration: tk(x.dur), video: false } });
    });
    cmds.push({ id: 'file.saveAs', params: { path: projeto } });
    return cmds;
  };
  return { importar, montarCom };
}

/** Roda comandos no FilmCraft (o `run` de JSON por linha) e devolve os resultados. */
async function filmcraft(cmds, { projeto = null, rodar = rodarBinario } = {}) {
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-fc-')), 'cmds.jsonl');
  fs.writeFileSync(arq, cmds.map((c) => JSON.stringify(c)).join('\n'));
  const saida = await rodar(FILMCRAFT, [...(projeto ? ['--project', projeto] : []), 'run', arq]);
  const res = saida.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l));
  const erro = res.find((r) => r.ok === false);
  if (erro) throw new Error(`o FilmCraft recusou ${erro.id}: ${erro.error}`);
  return res;
}

function rodarBinario(bin, args, { tempoLimite = 30 * 60 * 1000 } = {}) {
  const { execFile } = require('node:child_process');
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 64 * 1024 * 1024, timeout: tempoLimite }, (e, out, err) => (e ? reject(new Error(`${path.basename(bin)} falhou: ${String(err || e.message).trim().split('\n').slice(-3).join(' ')}`)) : resolve(out)));
  });
}

const relogio = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const seg = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

/** A lista de cortes para a pessoa ler (e conferir com a prévia), cena por cena, com o tempo da montagem. */
function listaEmTexto(m, ctx) {
  const { linha } = timeline(m.cortes);
  const titulo = (n) => ctx.roteiro.cenas.find((c) => c.n === n)?.titulo || '';
  const linhas = [`# Pré-montagem do ${m.episodio} (${relogio(m.segundos)})`, '', 'Feita pelo agente Montador a partir do roteiro, da fala transcrita dos takes e do catálogo do Olho.', ''];
  let cena = null;
  for (const x of linha) {
    if (x.corte.cena !== cena) { cena = x.corte.cena; linhas.push('', `## Cena ${cena}: ${titulo(cena)}`); }
    linhas.push(`- **${relogio(x.t)}** ${x.faixa === 'V2' ? 'b-roll por cima' : x.corte.papel === 'broll' ? 'b-roll' : 'fala'} · ${x.corte.nome} ${seg(x.corte.de)}–${seg(x.corte.ate)} s${x.corte.texto ? ` · "${x.corte.texto}"` : ''}${x.corte.porque ? ` (${x.corte.porque})` : ''}`);
  }
  if (m.faltas?.length) linhas.push('', '## O que faltou no material', ...m.faltas.map((f) => `- ${f}`));
  return `${linhas.join('\n')}\n`;
}

/**
 * A prévia de revisão: o áudio de verdade de cada fala (do .aac guardado na transcrição) e um
 * quadro de cada corte (o ffmpeg pede ao Drive só o pedaço perto daquele segundo), montados no
 * FilmCraft, com o diálogo nivelado em −14 LUFS. Sai a prévia em MP4, o projeto do FilmCraft e a
 * lista de cortes em texto, na pasta `saida`.
 */
async function fazerPrevia(base, m, { diretorioDados, token, saida, aoAndar = () => {}, rodar = shorts.rodarNode, fc = filmcraft, binario = rodarBinario } = {}) {
  const { cli, dir } = shorts.estadoProjeto(base);
  fs.mkdirSync(saida, { recursive: true });
  const { contexto: ctx } = contexto(base, m.episodio, diretorioDados);
  const { linha } = timeline(m.cortes);
  const url = (id) => `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`;
  // o som: um .mp4 só de áudio por take que tem fala na montagem
  const audios = [];
  for (const take of [...new Set(linha.filter((x) => x.som).map((x) => x.corte.take))]) {
    const aac = falas.arquivoDoAudio(diretorioDados, take);
    if (!fs.existsSync(aac)) {
      aoAndar(`o áudio de ${ctx.takes.find((t) => t.id === take)?.nome}`);
      const mb = (base.canalDrive?.indice?.itens || []).find((i) => i.id === take)?.mb || 0;
      const ar = require('./audio-remoto');
      await ar.extrairAudio({ ler: ar.leitorDoDrive(take, token), tamanho: Math.round(mb * 1048576 * 1.02) + 4096, destino: aac });
    }
    const arquivo = path.join(saida, `audio-${audios.length + 1}.mp4`);
    await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-i', aac, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', arquivo], { cwd: dir });
    audios.push({ take, arquivo });
  }
  // a imagem: um quadro do meio de cada corte, cabendo em 1920×1080; o FilmCraft centraliza (o ffmpeg
  // do Remotion não tem o filtro `pad`, que poria as faixas)
  const quadros = linha.map((_, k) => path.join(saida, `quadro-${String(k + 1).padStart(3, '0')}.jpg`));
  let feitos = 0;
  const fila = linha.map((x, k) => async () => {
    const t = x.corte.de + Math.min(1, (x.corte.ate - x.corte.de) / 2);
    await rodar([cli, 'ffmpeg', '-y', '-loglevel', 'error', '-ss', String(Math.round(t * 100) / 100), '-headers', `Authorization: Bearer ${typeof token === 'function' ? await token() : token}\r\n`, '-i', url(x.corte.take), '-frames:v', '1', '-q:v', '3', '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease', quadros[k]], { cwd: dir, tempoLimite: 5 * 60 * 1000 });
    aoAndar(`quadros: ${++feitos} de ${linha.length}`);
  });
  for (let i = 0; i < fila.length; i += 4) await Promise.all(fila.slice(i, i + 4).map((f) => f()));
  // o FilmCraft: importa, monta, nivela o diálogo e exporta
  const projeto = path.join(saida, `pre-montagem-${m.episodio}.fcproj`);
  const c = comandosDaPrevia({ linha, quadros, audios, projeto });
  aoAndar('montando no FilmCraft');
  const r1 = await fc([...c.importar, { id: 'file.saveAs', params: { path: projeto } }]);
  const ids = r1.find((x) => x.id === 'file.import').result.items;
  const r2 = await fc(c.montarCom(ids), { projeto });
  const clipsDeSom = r2.filter((x, k) => x.id === 'timeline.place' && c.montarCom(ids)[k].params.track === 'A1').flatMap((x) => x.result.clips);
  let som = null;
  if (clipsDeSom.length) {
    const r3 = await fc([{ id: 'essentialSound.setType', params: { clips: clipsDeSom, type: 'dialogue' } }, { id: 'essentialSound.autoMatch', params: { clips: clipsDeSom, target: -14 } }, { id: 'file.save', params: {} }], { projeto });
    som = r3.find((x) => x.id === 'essentialSound.autoMatch')?.result?.clips?.length || 0;
  }
  aoAndar('exportando a prévia');
  const previa = path.join(saida, `pre-montagem-${m.episodio}.mp4`);
  await binario(FILMCRAFT, ['--project', projeto, 'export', previa, '--format', 'h264', '--scale', '0.5']);
  const lista = path.join(saida, `pre-montagem-${m.episodio}.md`);
  fs.writeFileSync(lista, listaEmTexto(m, ctx));
  return { previa, projeto, lista, quadros: quadros.length, audios: audios.length, nivelados: som };
}

/**
 * A entrega no Drive: a pasta "0. Pré-montagem" dentro da pasta do episódio (ao lado de "1. Editado!"
 * e "2. Shorts"). Arquivo com o mesmo nome é trocado, não duplicado: refazer a montagem atualiza.
 */
async function enviarPrevia(base, ep, arquivos, { drive }) {
  const raiz = base.canalDrive?.pastaId;
  if (!raiz) throw new Error('falta a pasta do canal no Drive: drive pasta <link>');
  const youtube = (await drive.filhas(raiz)).find((f) => /youtube/i.test(f.name));
  if (!youtube) throw new Error('não achei uma pasta com "Youtube" no nome dentro da pasta do canal');
  const n = Number(String(ep).replace(/^v/i, ''));
  const pastaEp = (await drive.filhas(youtube.id)).find((f) => new RegExp(`^0*${n}\\.(\\s|$)`).test(f.name));
  if (!pastaEp) throw new Error(`o ${ep} não tem pasta no Drive — crie em Episódios`);
  const pasta = await drive.pasta('0. Pré-montagem', pastaEp.id);
  const ja = new Map((await drive.arquivos(pasta.id)).map((f) => [f.name, f.id]));
  const enviados = [];
  for (const arq of arquivos) {
    const nome = path.basename(arq);
    const tipo = /\.mp4$/.test(nome) ? 'video/mp4' : /\.md$/.test(nome) ? 'text/markdown' : 'application/octet-stream';
    if (ja.has(nome) && (await drive.substituir(ja.get(nome), arq, tipo))) enviados.push({ nome, trocado: true });
    else enviados.push({ nome, ...(await drive.enviar(arq, nome, pasta.id, tipo)) });
  }
  return { pasta: `${pastaEp.name} / 0. Pré-montagem`, link: `https://drive.google.com/drive/folders/${pasta.id}`, enviados };
}

module.exports = { enviarPrevia, listaEmTexto, fazerPrevia, roteiroDoEpisodio, contexto, falhasDosCortes, timeline, montar, guardar, comandosDaPrevia, filmcraft, rodarBinario, FILMCRAFT, TICKS, AGENTE };
