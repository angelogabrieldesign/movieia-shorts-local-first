'use strict';

const shorts = require('./shorts');

/**
 * O que o Diretor PODE FAZER no app.
 *
 * Cada ação é um BOTÃO que já existe no app: o Diretor não ganha poder novo, ganha a mão para
 * apertar os mesmos botões. Este arquivo diz quais, confere os parâmetros (id que existe, formato
 * válido) e classifica o risco:
 *
 *  - `livre`: segura e reversível. Se a PESSOA pediu com clareza (`executar: true`), roda na hora;
 *    se a ideia foi do Diretor, vira botão "Fazer".
 *  - `confirmar`: não tem volta, ou sai do computador (aprovar, reprovar, apagar, publicar).
 *    SEMPRE vira botão, mesmo que o modelo mande executar. Quem decide isso é o código, não o
 *    prompt: um modelo que se engana não publica nem apaga nada sozinho.
 */

const AGENTES = ['leitura', 'pauta', 'roteiro', 'titulos', 'busca', 'cortes'];
const ep = (v) => (/^V\d{1,3}$/.test(String(v || '').toUpperCase()) ? String(v).toUpperCase() : null);
const short = (base, id) => base.canal?.shorts?.[id] || null;

const CATALOGO = {
  rodar_agente: {
    risco: 'livre', onde: 'Pautas / Vídeos curtos',
    desc: '{ agente, pautaId?, episodio? } — põe um agente da equipe para trabalhar: leitura, pauta, roteiro (pede pautaId), titulos (pede pautaId), busca, cortes (episodio "V3" = os 3 vídeos curtos do episódio)',
    validar: (a, base) => [
      !AGENTES.includes(a.agente) && `o agente "${a.agente}" não existe — use ${AGENTES.join(', ')}`,
      ['roteiro', 'titulos'].includes(a.agente) && !(base.canal?.pautas?.lista || []).some((p) => p.id === a.pautaId) && `o ${a.agente} precisa do pautaId de uma pauta que existe`,
      a.episodio && !ep(a.episodio) && 'episódio é "V4", "V5"…',
    ],
    botao: (a) => ['canalRodar', { agente: a.agente, pautaId: a.pautaId || undefined, episodio: ep(a.episodio) || undefined }],
    rotulo: (a) => `Rodar o agente ${a.agente}${a.episodio ? ` no ${ep(a.episodio)}` : ''}`,
  },
  atualizar_drive: { risco: 'livre', onde: 'Vídeos curtos', desc: '{} — relê o Drive (o que foi gravado e subido desde a última vez) e cataloga os vídeos novos. Leva alguns minutos', validar: () => [], botao: () => ['canalOlho', {}], rotulo: () => 'Atualizar e catalogar o Drive' },
  varrer_referencias: { risco: 'livre', onde: 'Referências', desc: '{} — refaz a varredura de referências dos nichos do canal no YouTube (gasta cota do dia; leva minutos)', validar: () => [], botao: () => ['radarAtualizar', {}], rotulo: () => 'Varrer as referências de novo' },
  definir_titulo: {
    risco: 'livre', onde: 'Episódios',
    desc: '{ episodio, titulo } — define o título de um episódio',
    validar: (a) => [!ep(a.episodio) && 'episódio é "V4", "V5"…', !String(a.titulo || '').trim() && 'falta o título'],
    botao: (a) => ['episodioDefinir', { episodio: ep(a.episodio), titulo: String(a.titulo).trim() }],
    rotulo: (a) => `Definir o título do ${ep(a.episodio)}: "${String(a.titulo).trim().slice(0, 50)}"`,
  },
  criar_pasta: {
    risco: 'livre', onde: 'Episódios',
    desc: '{ episodio } — cria (ou renomeia) no Drive a pasta "N. TÍTULO" do episódio, com a "1. Editado!" dentro. O episódio precisa ter título',
    validar: (a) => [!ep(a.episodio) && 'episódio é "V4", "V5"…'],
    botao: (a) => ['episodioPasta', { episodio: ep(a.episodio) }],
    rotulo: (a) => `Criar a pasta do ${ep(a.episodio)} no Drive`,
  },
  analisar_episodio: {
    risco: 'livre', onde: 'Episódios',
    desc: '{ episodio } — analisa o vídeo editado do episódio que está em "1. Editado!" no Drive (ritmo, momentos para vídeo curto, dado à mostra). Leva vários minutos',
    validar: (a) => [!ep(a.episodio) && 'episódio é "V4", "V5"…'],
    botao: (a) => ['analisarEpisodio', { episodio: ep(a.episodio) }],
    rotulo: (a) => `Analisar o corte do ${ep(a.episodio)}`,
  },
  aprovar_texto_short: {
    risco: 'livre', onde: 'Vídeos curtos',
    desc: '{ shortId } — aprova o TEXTO de uma proposta de vídeo curto (ainda não gera o vídeo)',
    validar: (a, base) => [!short(base, a.shortId) ? 'esse shortId não existe' : short(base, a.shortId).estado !== 'proposta' && 'esse vídeo curto não está mais como proposta'],
    botao: (a) => ['shortAprovar', { id: a.shortId }],
    rotulo: (a, base) => `Aprovar o texto do vídeo curto "${short(base, a.shortId)?.gancho || a.shortId}"`,
  },
  exportar_short: {
    risco: 'livre', onde: 'Vídeos curtos',
    desc: '{ shortId } — exporta um vídeo curto com o texto já aprovado (confere dado pessoal; ~3 minutos)',
    validar: (a, base) => [!short(base, a.shortId) ? 'esse shortId não existe' : short(base, a.shortId).estado === 'proposta' && 'aprove o texto antes de exportar (aprovar_texto_short)'],
    botao: (a) => ['shortGerar', { id: a.shortId }],
    rotulo: (a, base) => `Exportar o vídeo curto "${short(base, a.shortId)?.gancho || a.shortId}"`,
  },
  propor_motion: {
    risco: 'agora', onde: 'Vídeos curtos',
    desc: '{ shortId } — o agente Motion lê a fala e os quadros do vídeo curto e escreve as animações ligadas ao que é dito (depois, exportar de novo)',
    validar: (a, base) => [!short(base, a.shortId) ? 'esse shortId não existe' : short(base, a.shortId).estado === 'proposta' && 'aprove o texto do vídeo curto antes do motion'],
    botao: (a) => ['shortMotion', { id: a.shortId }],
    rotulo: (a, base) => `Propor o motion de "${short(base, a.shortId)?.gancho || a.shortId}"`,
  },

  // ── daqui para baixo: sempre com a confirmação da pessoa ──
  aprovar_short: {
    risco: 'confirmar', onde: 'Vídeos curtos',
    desc: '{ shortId } — APROVA o vídeo curto pronto: envia o vídeo ao Drive (pasta do episódio / 2. Shorts), ensina o Cortes e deixa o texto do post ao lado',
    validar: (a, base) => [!short(base, a.shortId) ? 'esse shortId não existe' : short(base, a.shortId).estado !== 'pronto' && 'só se aprova vídeo curto pronto (com vídeo exportado e conferido)'],
    botao: (a) => ['shortDrive', { id: a.shortId }],
    rotulo: (a, base) => `Aprovar e enviar ao Drive: "${short(base, a.shortId)?.gancho || a.shortId}"`,
  },
  reprovar_short: {
    risco: 'confirmar', onde: 'Vídeos curtos',
    desc: `{ shortId, motivos, texto?, refazer? } — reprova um vídeo curto (ele sai da lista e o Cortes aprende). refazer: true recria o mesmo vídeo curto já aprovado, para exportar de novo com a correção. motivos, da lista: ${shorts.MOTIVOS.join(' | ')}`,
    validar: (a, base) => [!short(base, a.shortId) && 'esse shortId não existe', !(Array.isArray(a.motivos) && a.motivos.some((m) => shorts.MOTIVOS.includes(m))) && !String(a.texto || '').trim() && 'reprovar pede o motivo'],
    botao: (a) => ['shortReprovar', { id: a.shortId, motivos: a.motivos || [], texto: a.texto || '', refazer: !!a.refazer }],
    rotulo: (a, base) => `${a.refazer ? 'Reprovar e refazer' : 'Reprovar'} "${short(base, a.shortId)?.gancho || a.shortId}" (${[...(a.motivos || []), a.texto].filter(Boolean).join(', ')})`,
  },
  limpar_propostas: { risco: 'confirmar', onde: 'Vídeos curtos', desc: '{} — apaga de uma vez as propostas de vídeo curto que não foram aceitas', validar: () => [], botao: () => ['shortsLimpar', {}], rotulo: (_a, base) => `Apagar as ${Object.values(base.canal?.shorts || {}).filter((s) => s.estado === 'proposta').length} propostas não aceitas` },
};

const TIPOS = Object.keys(CATALOGO);

/** O que há de errado numa ação pedida pelo Diretor: volta para o agente corrigir. */
function falhas(a, base) {
  const c = CATALOGO[a?.tipo];
  if (!c) return [`ação "${a?.tipo}" não existe — use uma de: ${TIPOS.join(', ')}`];
  return c.validar(a, base).filter(Boolean).map((f) => `${a.tipo}: ${f}`);
}

/**
 * A ação pronta para guardar na conversa. `agora` só é verdade quando a PESSOA pediu (`executar`)
 * e a ação é livre: o risco é decidido aqui, não pelo modelo.
 */
function preparar(a, base, id) {
  const c = CATALOGO[a.tipo];
  const [botao, dados] = c.botao(a, base);
  const confirmar = c.risco === 'confirmar';
  return { id, tipo: a.tipo, risco: c.risco, onde: c.onde, rotulo: c.rotulo(a, base).slice(0, 140), botao, dados, agora: a.executar === true && !confirmar, estado: 'proposta', ...(a.agente ? { agente: a.agente } : {}), ...(a.pautaId ? { pautaId: a.pautaId } : {}) };
}

/** A lista das ações, para o prompt do Diretor. */
const manual = () => TIPOS.map((t) => `- \`${t}\` ${CATALOGO[t].desc}${CATALOGO[t].risco === 'confirmar' ? ' **[sempre com a confirmação da pessoa]**' : ''}`).join('\n');

/** O que uma ação devolveu, em uma linha — é o que aparece ao lado do "✓ feito". */
function resumoDoResultado(a, r) {
  if (!r || r === true) return '';
  if (r.vazio) return r.motivo || '';
  if (a.tipo === 'criar_pasta') return `${r.feito}: ${r.nome}`;
  if (a.tipo === 'aprovar_short') return `${r.jaEstava ? 'já estava' : 'enviado'}: ${r.pasta}`;
  if (a.tipo === 'exportar_short') return r.estado === 'pronto' ? 'vídeo pronto e conferido' : `precisa de revisão: ${r.motivo || ''}`;
  if (a.tipo === 'atualizar_drive') return r.vistos !== undefined ? `${r.vistos} vídeo(s) catalogado(s)${r.semLeitura?.length ? ` · ${r.semLeitura.length} não deu para ler agora (${r.semLeitura.slice(0, 3).join(', ')})` : ''}` : '';
  return '';
}

module.exports = { AGENTES, CATALOGO, TIPOS, falhas, preparar, manual, resumoDoResultado };
