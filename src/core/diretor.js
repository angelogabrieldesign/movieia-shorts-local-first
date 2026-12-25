'use strict';

const fs = require('node:fs');
const path = require('node:path');

const canal = require('./canal');
const claude = require('./claude');
const shorts = require('./shorts');
const tempo = require('./tempo');

/**
 * O Diretor do canal: um agente com quem se conversa sobre o vídeo, que conhece o trabalho dos outros.
 *
 * Uma conversa por episódio (V4, V5…) mais a "geral", guardadas na base. A cada mensagem o
 * Diretor recebe o contexto inteiro e pode PESQUISAR sozinho (medir hashtags, avaliar um tema, ler
 * o Drive: o app executa e o chama de novo, no máximo 2 voltas). O que MUDA alguma coisa volta como
 * ação, com as regras de `acoes.js`. As travas de sempre valem: número só dos fatos.
 */

const acoes = require('./acoes');
const entregues = require('./entregas');

const PESQUISAS = ['medir_hashtags', 'avaliar_tema', 'ler_drive'];
const ACOES = acoes.TIPOS;
const AGENTES_DO_DIRETOR = acoes.AGENTES;
const HISTORICO = 16; // mensagens recentes que vão no prompt — o resto fica guardado
const VOLTAS = 2;

const garantir = (base) => {
  base.canal = base.canal && typeof base.canal === 'object' ? base.canal : {};
  if (!base.canal.conversas || typeof base.canal.conversas !== 'object') base.canal.conversas = {};
  return base.canal.conversas;
};

/** Um nome de conversa seguro: "V4", "V5", "geral". */
function chaveDe(t) {
  const c = String(t || 'geral').trim();
  if (!/^(geral|V\d{1,3})$/i.test(c)) throw new Error('a conversa é "geral" ou de um episódio (V4, V5…)');
  return c.toLowerCase() === 'geral' ? 'geral' : c.toUpperCase();
}

/** O que a equipe já entregou, resumido: o Diretor sabe o que existe sem reler tudo. */
function entregas(base) {
  const c = canal.garantir(base);
  return {
    leitura: c.leitura ? { em: c.leitura.em, manchete: c.leitura.manchete, recomendacao: c.leitura.recomendacao?.acao } : null,
    pautas: (c.pautas?.lista || []).map((p) => ({ id: p.id, episodio: p.episodio, titulo: p.titulo_provisorio, pergunta: p.pergunta, recomendada: p.id === c.pautas.recomendada, temRoteiro: !!c.roteiros[p.id], temTitulos: !!c.titulos[p.id] })),
    roteiros: Object.entries(c.roteiros || {}).map(([id, r]) => ({ pautaId: id, episodio: r.episodio, titulo: r.titulo_de_trabalho, cenas: r.cenas?.length })),
    titulos: Object.entries(c.titulos || {}).map(([id, t]) => ({ pautaId: id, titulos: (t.titulos || []).map((x) => x.texto), thumbs: (t.thumbs || []).map((x) => x.texto) })),
    busca: Object.entries(c.busca || {}).map(([alvo, b]) => ({ alvo, titulo: b.titulo, hashtags: b.hashtags })),
    shorts: Object.values(shorts.garantir(base)).map((s) => ({ id: s.id, estado: s.estado, gancho: s.gancho, cta: s.cta, take: s.take?.nome })),
  };
}

function contexto(base) {
  const ler = require('./perfil').texto;
  return {
    fatos: canal.fatos(base),
    episodios: ler('episodios.md'),
    estilo: ler('estilo.md'),
    // o catálogo vai resumido: a descrição de cada vídeo, sem a linha do tempo (o Cortes a tem)
    material: shorts.catalogo(base).filter((v) => v.descricao).map((v) => ({ pasta: v.pasta, nome: v.nome, segundos: v.segundos, descricao: v.descricao, temDados: v.temDados })),
    entregas: entregas(base),
    radar: require('./radar').resumo(base),
    analises: require('./analise').resumo(base),
    andamento: require('./episodios').resumo(base),
    // chega por arquivo (entregas.js); null quando ainda não chegou
    redes: entregues.redes(),
    calendario: entregues.calendario(),
  };
}

function montarPrompt(ctx, historico, texto, { pesquisas = [], falhas = [] } = {}) {
  const partes = [
    `# O contexto (${ctx.fatos.hoje})\n\n\`\`\`json\n${JSON.stringify({ fatos: ctx.fatos, material: ctx.material, entregas: ctx.entregas, radar: ctx.radar, analisesDosEditados: ctx.analises, andamentoDosEpisodios: ctx.andamento, redes: ctx.redes, calendarioDePosts: ctx.calendario }, null, 2)}\n\`\`\``,
    `# As ações que você pode pedir (cada uma é um botão do app)\n\n${acoes.manual()}`,
    `# Os episódios\n\n${ctx.episodios}`,
    ctx.estilo ? `# O guia de estilo de edição do canal\n\n${ctx.estilo}` : '',
    historico.length ? `# A conversa até aqui\n\n${historico.map((m) => `**${m.quem === 'ele' ? 'Pessoa do canal' : 'Diretor'}:** ${m.texto}`).join('\n\n')}` : '',
    `# A mensagem da pessoa do canal agora\n\n${texto}`,
    pesquisas.length ? `# O que o app pesquisou para você\n\n\`\`\`json\n${JSON.stringify(pesquisas, null, 2)}\n\`\`\`\n\nAgora responda de verdade (pesquisar: []).` : '',
    falhas.length ? `# A sua resposta anterior foi recusada pelo app\n\nCorrija:\n${falhas.map((f) => `- ${f}`).join('\n')}` : '',
    'Responda só com o bloco ```json no formato pedido.',
  ];
  return partes.filter(Boolean).join('\n\n');
}

function validar(j, base = {}) {
  const f = [];
  if (typeof j.resposta !== 'string' || !j.resposta.trim()) f.push('falta a "resposta"');
  for (const p of j.pesquisar || []) if (!PESQUISAS.includes(p.tipo)) f.push(`pesquisa "${p.tipo}" não existe — use ${PESQUISAS.join(' ou ')}`);
  // cada ação é um botão do app, com os parâmetros conferidos (id que existe, formato válido)
  for (const a of j.acoes || []) f.push(...acoes.falhas(a, base));
  if ((j.acoes || []).length > 4) f.push('no máximo 4 ações por resposta');
  return f;
}

/** As pesquisas que o Diretor pediu, executadas pelo app (só leitura). */
async function pesquisar(base, pedidos, { diretorioDados, executores, avaliados = [] }) {
  const saida = [];
  for (const p of pedidos.slice(0, 3)) {
    try {
      if (p.tipo === 'medir_hashtags') {
        const r = await executores.medirHashtags({ assunto: String(p.assunto || ''), retrato: entregues.youtube(), chave: base.youtubeChave, sementes: require('./perfil').ler(base).sementes });
        saida.push({ tipo: p.tipo, assunto: p.assunto, sugestoes: r.sugestoes.slice(0, 15), medidas: r.medidas, doCanal: r.canal.slice(0, 8) });
      } else if (p.tipo === 'avaliar_tema') {
        const r = await executores.avaliarTema(base, String(p.tema || p.assunto || ''), { diretorioDados });
        saida.push({ tipo: p.tipo, tema: r.tema, noBrasil: r.noBrasil, medianaViewsBrasil: r.medianaViewsBrasil, avaliacao: r.analise.avaliacao, resumo: r.analise.resumo, referencias: [...(r.brLongo || []), ...(r.brCurto || [])].slice(0, 6).map((v) => ({ id: v.id, titulo: v.titulo, views: v.views, foraDaCurva: v.foraDaCurva })) });
        avaliados.push(r);
      } else if (p.tipo === 'ler_drive') {
        // relê a pasta do Drive (se pedido) e devolve o que há, por pasta ou por nome. É leitura: nada é
        // criado nem movido.
        if (p.atualizar) await executores.atualizarDrive(base, { diretorioDados });
        const termo = String(p.termo || p.pasta || '').toLowerCase().trim();
        const itens = (base.canalDrive?.indice?.itens || []).filter((i) => !termo || `${i.pasta} ${i.nome}`.toLowerCase().includes(termo));
        const desc = base.canalDrive?.descricoes || {};
        saida.push({ tipo: p.tipo, termo, lidoEm: base.canalDrive?.indice?.em || null, total: itens.length, pastas: [...new Set(itens.map((i) => i.pasta))].slice(0, 40), arquivos: itens.slice(0, 60).map((i) => ({ pasta: i.pasta, nome: i.nome, tipo: i.tipo, ...(i.segundos ? { segundos: Math.round(i.segundos) } : {}), ...(desc[i.id]?.descricao ? { oQueMostra: desc[i.id].descricao, temDados: !!desc[i.id].temDados } : {}) })) });
      }
    } catch (erro) {
      saida.push({ tipo: p.tipo, erro: erro.message });
    }
  }
  return saida;
}

/**
 * Uma volta da conversa. NÃO grava na base (leva de segundos a minutos): devolve a mensagem da
 * pessoa e a do Diretor, para quem chama juntar na base fresca.
 */
async function conversar(base, chave, texto, { diretorioDados, bin = claude.acharClaude(), chamar = claude.chamarClaude, executores = executoresPadrao(), em = tempo.agora(), aoEscrever = null } = {}) {
  if (!bin) return { ok: false, motivo: 'não achei o Claude Code neste computador — o Diretor trabalha por ele' };
  const k = chaveDe(chave);
  if (!String(texto || '').trim()) throw new Error('escreva a mensagem');
  const conv = garantir(base)[k] || { mensagens: [] };
  const historico = conv.mensagens.slice(-HISTORICO);
  const ctx = contexto(base);
  const agente = canal.agente('diretor');
  const pesquisas = [];
  const avaliados = []; // temas que o Radar avaliou nesta volta — guardados junto com a conversa
  let falhas = [];
  let j = null;
  for (let volta = 0; volta <= VOLTAS; volta++) {
    // com `aoEscrever`, a resposta aparece enquanto é escrita: são ~20 s por resposta, e uma tela
    // parada esse tempo todo parece travada
    const stdin = montarPrompt(ctx, historico, texto, { pesquisas, falhas });
    const r = aoEscrever
      ? claude.resultadoDoFluxo(await chamar({ bin, args: claude.emFluxo(claude.argumentos(agente)), stdin, aoSaida: claude.leitorDeFluxo((t) => aoEscrever(claude.campoParcial(t, 'resposta'), { volta })) }))
      : await chamar({ bin, args: claude.argumentos(agente), stdin });
    if (!r.ok) return { ok: false, motivo: r.motivo };
    try {
      j = claude.limparTexto(claude.extrairJson(r.texto, ['resposta']));
      falhas = validar(j, base);
      // número na resposta só se estiver nos fatos, nas pesquisas ou no que a PESSOA disse na conversa
      const permitidos = canal.numerosDe(`${JSON.stringify(ctx)}\n${JSON.stringify(pesquisas)}\n${historico.map((m) => m.texto).join('\n')}\n${texto}`);
      const inventados = canal.numerosInventados(j.resposta || '', permitidos);
      if (inventados.length) falhas.push(`estes números não estão nos fatos nem nas pesquisas: ${inventados.join(', ')} — use só os que existem, ou diga que não sabe`);
    } catch (erro) {
      falhas = [erro.message];
    }
    if (falhas.length) continue; // de novo, com a lista do que falhou
    if ((j.pesquisar || []).length && volta < VOLTAS) {
      pesquisas.push(...(await pesquisar(base, j.pesquisar, { diretorioDados, executores, avaliados })));
      continue;
    }
    break;
  }
  if (falhas.length || !j) return { ok: false, motivo: `o Diretor não passou nas conferências: ${falhas.slice(0, 3).join('; ')}` };
  const id = Date.now().toString(36);
  return {
    ok: true,
    chave: k,
    temasAvaliados: avaliados,
    ele: { quem: 'ele', texto: String(texto).trim(), em },
    diretor: {
      quem: 'diretor',
      texto: j.resposta.trim(),
      em: tempo.agora(),
      pesquisas: pesquisas.map((p) => ({ tipo: p.tipo, assunto: p.assunto || p.tema || null, erro: p.erro || null })),
      acoes: (j.acoes || []).map((a, i) => acoes.preparar(a, base, `${id}-${i}`)),
    },
  };
}

/** Junta a volta na base (fresca). */
function guardar(base, r) {
  const c = garantir(base);
  c[r.chave] = c[r.chave] || { criadaEm: r.ele.em, mensagens: [] };
  c[r.chave].mensagens.push(r.ele, r.diretor);
  if (r.temasAvaliados?.length) {
    base.canal.radarTemas = base.canal.radarTemas || {};
    for (const t of r.temasAvaliados) base.canal.radarTemas[t.tema.toLowerCase()] = t;
  }
  return c[r.chave];
}

function acharAcao(base, chave, acaoId) {
  const conv = garantir(base)[chaveDe(chave)];
  const a = conv?.mensagens.flatMap((m) => m.acoes || []).find((x) => x.id === acaoId);
  if (!a) throw new Error('ação não encontrada nessa conversa');
  return a;
}

function marcarAcao(base, chave, acaoId, estado, motivo = null) {
  const a = acharAcao(base, chave, acaoId);
  a.estado = estado;
  a.motivo = motivo;
  return a;
}

function executoresPadrao() {
  return {
    medirHashtags: (o) => require('./hashtags').pesquisar(o),
    avaliarTema: (b, tema, o) => require('./radar').avaliarTema(b, tema, o),
    atualizarDrive: (b, o) => require('./material').atualizar(b, o),
  };
}

module.exports = { PESQUISAS, ACOES, AGENTES_DO_DIRETOR, garantir, chaveDe, contexto, entregas, montarPrompt, validar, conversar, guardar, acharAcao, marcarAcao };
