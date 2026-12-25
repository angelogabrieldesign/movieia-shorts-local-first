'use strict';

/**
 * "Hoje": a tela que abre o app dizendo o que fazer agora, para quem não sabe como o app foi feito.
 *
 * O caminho tem três estações, na língua de quem usa: escolher o vídeo → revisar → mandar pro Drive.
 * Os estados internos do Short se dobram nelas:
 *   proposta / aprovado   → ideia (falta virar vídeo: o texto existe, o vídeo não)
 *   exportando agora      → gerando (só o que está mesmo exportando: na memória do app, ou
 *                           `gerando` gravado). O "aprovado" parado NÃO é gerando: com o app
 *                           fechado nada exporta, e a tela diria "exportando" de um Short que
 *                           espera o clique
 *   pronto com vídeo      → para revisar (exportado; falta o olhar da pessoa e o envio)
 *   revisar               → para revisar, BARRADO: a privacidade achou dado pessoal em três
 *                           rodadas e apagou o vídeo (`motivo` diz o quê). Também espera a pessoa
 *   no Drive              → enviado (o vídeo do Drive é o de agora: `envio.videoNoDrive`)
 *
 * Só monta o resumo: quem decide estado é o núcleo dos Shorts, e a tela e a CLI desenham isto.
 */

const tempo = require('./tempo');
const shorts = require('./shorts');
const envio = require('./envio');
const entregas = require('./entregas');

const ESTACOES = ['ideia', 'gerando', 'revisar', 'enviado'];

function estacao(sh, { noDrive = envio.videoNoDrive, gerando = {} } = {}) {
  if (gerando[sh.id] || sh.estado === 'gerando') return 'gerando';
  if (noDrive(sh)) return 'enviado';
  if (sh.estado === 'revisar') return 'revisar';
  if (sh.estado === 'pronto' && sh.arquivo) return 'revisar';
  // proposta, aprovado, e o pronto cujo vídeo sumiu do out/: falta (re)exportar
  return 'ideia';
}

// a data (AAAA-MM-DD) de N dias atrás, no fuso do app: tempo.js não tem "somar dias"
function diasAtras(hoje, n) {
  const d = new Date(`${hoje}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * O que postar hoje, do calendário que outro app entrega (fatos-do-canal.json,
 * `calendario.proximos`). Aqui é só leitura. A entrega é uma foto de quando aquele app rodou, então o
 * "hoje" é filtrado deste lado.
 */
function postarHoje(calendario, hoje) {
  return (calendario?.proximos || [])
    .filter((p) => String(p.quando || '').slice(0, 10) === hoje)
    .sort((a, b) => String(a.quando).localeCompare(String(b.quando)))
    .map((p) => ({ hora: String(p.quando).slice(11, 16) || null, titulo: p.titulo, redes: p.redes || [], formato: p.formato, falta: p.falta || [] }));
}

function resumoDoShort(base, sh, onde) {
  return {
    id: sh.id,
    titulo: sh.gancho,
    estacao: onde,
    estado: sh.estado,
    episodio: envio.episodioDoShort(base, sh),
    segundos: Math.round(shorts.tempoTrecho(sh) * 10) / 10,
    temVideo: !!sh.arquivo,
    // barrado pela privacidade: o porquê, para a tela dizer o que fazer
    barrado: sh.estado === 'revisar' ? sh.motivo || 'a privacidade barrou este vídeo' : null,
    geradoEm: sh.geradoEm || null,
    criadoEm: sh.criadoEm || null,
    enviadoEm: sh.drive?.em || null,
  };
}

/**
 * O resumo de hoje. `gerando` é o que a tela sabe que está exportando agora (vive na memória do
 * app); `noDrive` e `calendario` entram por fora nos testes.
 */
function hoje(base, { dia = tempo.hoje(), gerando = {}, noDrive = envio.videoNoDrive, calendario = entregas.calendario() } = {}) {
  const todos = Object.values(shorts.garantir(base)).map((sh) => resumoDoShort(base, sh, estacao(sh, { noDrive, gerando })));
  const em = (e) => todos.filter((s) => s.estacao === e);
  // revisar: o que tem vídeo antes do barrado (assistir e mandar é mais rápido que refazer o
  // trecho), e entre eles o mais antigo primeiro, que é o que espera há mais tempo. O resto, o mais novo.
  const porIdade = (a, b) => (!!a.barrado - !!b.barrado) || String(a.geradoEm || a.criadoEm).localeCompare(String(b.geradoEm || b.criadoEm));
  const maisNovo = (a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm));
  const revisar = em('revisar').sort(porIdade);
  const gerandoLista = em('gerando').sort(maisNovo);
  const ideias = em('ideia').sort(maisNovo);
  const enviados = em('enviado').sort((a, b) => String(b.enviadoEm).localeCompare(String(a.enviadoEm)));
  const semana = diasAtras(dia, 6);
  const daSemana = enviados.filter((s) => String(s.enviadoEm || '').slice(0, 10) >= semana);

  // o que fazer agora: revisar vence (o trabalho já está feito, falta a pessoa); sem nada a revisar
  // e sem nada exportando, é escolher um vídeo
  let agora;
  if (revisar.length) agora = { acao: 'revisar', short: revisar[0] };
  else if (ideias.length) agora = { acao: 'gerar', short: ideias[0] };
  else if (gerandoLista.length) agora = { acao: 'esperar', short: gerandoLista[0] };
  else agora = { acao: 'escolher', short: null };

  return {
    dia,
    criador: require('./perfil').ler(base).criador,
    contagem: { ideia: ideias.length, gerando: gerandoLista.length, revisar: revisar.length, enviado: enviados.length },
    agora,
    // a fila na ordem do caminho: o que espera a pessoa primeiro, depois o que anda sozinho, depois as
    // ideias
    fila: [...revisar, ...gerandoLista, ...ideias],
    postarHoje: postarHoje(calendario, dia),
    temCalendario: !!calendario,
    semana: { enviados: daSemana.length, lista: daSemana.slice(0, 6) },
  };
}

module.exports = { ESTACOES, estacao, postarHoje, diasAtras, hoje };
