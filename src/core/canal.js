'use strict';

const fs = require('node:fs');
const path = require('node:path');

const claude = require('./claude');
const entregas = require('./entregas');
const material = require('./material');
const pastas = require('./pastas');
const perfil = require('./perfil');
const shorts = require('./shorts');
const tempo = require('./tempo');

/**
 * A Equipe do canal: os agentes que trabalham dentro do app (leitura da semana, pauta, roteiro,
 * títulos, busca e cortes). O que nenhum Analytics faz é CRUZAR o canal com o negócio e com a
 * história da série, e entregar o trabalho pronto.
 *
 * Só rodam no botão. O texto dos agentes mora em `src/agentes/canal/`; a bíblia, o estilo e os
 * episódios são os que a pessoa escreveu (ver perfil.js). Os fatos do negócio (vendas, retorno,
 * YouTube), as redes, o calendário e a métrica dos reels chegam por arquivo, só leitura, quando
 * outro app os entrega (ver entregas.js).
 *
 * A regra que este módulo CONFERE, não só pede: **número que não está nos fatos não passa**.
 * Modelo que obedece 99 vezes erra na centésima, e a centésima é um número falso falado num vídeo.
 */

const PASTA = path.join(__dirname, '..', 'agentes', 'canal');
const AGENTES = ['leitura', 'pauta', 'roteiro', 'titulos', 'busca', 'cortes'];
const FONTES = ['youtube', 'vendas', 'ganhos', 'payback', 'episodios'];

const lerTexto = perfil.texto;

/** O agente com a bíblia do canal no fim do system prompt: todos falam a partir dela. */
function agente(nome) {
  // o Diretor também é um agente (conversa), mas não um da lista do `canal <agente>`
  if (![...AGENTES, 'diretor', 'radar', 'analista'].includes(nome)) throw new Error(`agente "${nome}" não existe — são: ${AGENTES.join(', ')}`);
  const a = claude.lerAgente(path.join(PASTA, `${nome}.md`));
  return { ...a, corpo: `${a.corpo}\n\n---\n\n# A bíblia do canal (referência, escrita por quem faz o canal)\n\n${lerTexto('biblia.md')}` };
}

// ── os fatos ─────────────────────────────────────────────────────────────────────────

/**
 * Tudo que os agentes podem afirmar, tirado da base. As vendas vão SEM o cliente: o agente não
 * precisa do nome para pensar o canal.
 */
function fatos(base, { hoje = tempo.hoje() } = {}) {
  // os fatos do negócio são os que chegaram em fatos-do-canal.json; sem o arquivo, o agente trabalha
  // só com o material, e número de venda não passa na conferência
  const doNegocio = entregas.fatosDoNegocio();
  return {
    ...(doNegocio || {}),
    hoje,
    // o que já foi gravado (pastas e nomes do Drive do canal): sem isto o agente adivinha pelo título
    material: material.paraAgente(base),
  };
}

// ── a autenticidade, conferida ───────────────────────────────────────────────────────

/** Um número escrito em pt-BR ("5.555,55", "11.111", "10,20") ou como o JSON escreve ("5555.55"). */
function valorDe(token) {
  const t = token.replace(/[.,]$/, '');
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''));
  return Number(t);
}
const numerosDe = (texto) => (String(texto).match(/\d[\d.,]*/g) || []).map((t) => ({ t: t.replace(/[.,]$/, ''), v: valorDe(t) })).filter((x) => Number.isFinite(x.v));

/**
 * Os números do texto que não estão nos fatos. Fica de fora inteiro menor que 100 (dia, mês,
 * "3 vendas", "86%", "0:14"): conferir esses daria alarme falso a toda frase. Valor com centavos
 * ou de 100 para cima tem que existir nos fatos (ou na bíblia e nos episódios, escritos pela pessoa).
 */
function numerosInventados(texto, permitidos) {
  const ok = permitidos.map((x) => x.v);
  return [...new Set(numerosDe(texto)
    .filter((x) => x.t.includes(',') || /\.\d{1,2}$/.test(x.t) || x.v >= 100)
    .filter((x) => !ok.some((v) => Math.abs(v - x.v) < 0.005))
    .map((x) => x.t))];
}

const textoDe = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(textoDe).join('\n') : v && typeof v === 'object' ? Object.values(v).map(textoDe).join('\n') : '');
const str = (v) => typeof v === 'string' && v.trim().length > 0;
const EMOJI_NO_FIM = /\p{Extended_Pictographic}️?\s*$/u;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();

/** As travas de cada agente. Devolve o que falhou, em frases: é o que volta para a 2ª tentativa. */
const VALIDAR = {
  leitura(j) {
    const f = [];
    if (!str(j.manchete)) f.push('falta "manchete"');
    if (!Array.isArray(j.fatos) || j.fatos.length < 3 || j.fatos.length > 6) f.push('"fatos" precisa ter de 3 a 6 itens');
    else j.fatos.forEach((x, i) => { if (!str(x.fato) || !FONTES.includes(x.fonte)) f.push(`fato ${i + 1} sem texto ou com fonte fora de: ${FONTES.join(', ')}`); });
    if (!str(j.canal_x_negocio)) f.push('falta "canal_x_negocio"');
    if (!str(j.recomendacao?.acao) || !str(j.recomendacao?.por_que)) f.push('a "recomendacao" precisa de "acao" e "por_que"');
    return f;
  },
  pauta(j) {
    const f = [];
    if (!Array.isArray(j.pautas) || j.pautas.length < 2 || j.pautas.length > 3) return ['"pautas" precisa ter 2 ou 3 itens'];
    j.pautas.forEach((p, i) => {
      for (const k of ['id', 'episodio', 'titulo_provisorio', 'pergunta', 'pergunta_seguinte', 'por_que_agora']) if (!str(p[k])) f.push(`pauta ${i + 1}: falta "${k}"`);
      if (!Array.isArray(p.prova) || !p.prova.length) f.push(`pauta ${i + 1}: falta a "prova"`);
      else p.prova.forEach((x, k) => { if (!str(x.fato) || !FONTES.includes(x.fonte)) f.push(`pauta ${i + 1}, prova ${k + 1}: sem texto ou com fonte fora de: ${FONTES.join(', ')}`); });
      if (!Array.isArray(p.broll) || !p.broll.length) f.push(`pauta ${i + 1}: falta o "broll"`);
    });
    if (!j.pautas.some((p) => p.id === j.recomendada)) f.push('"recomendada" não é o id de nenhuma pauta');
    return f;
  },
  roteiro(j) {
    const f = [];
    if (!str(j.titulo_de_trabalho)) f.push('falta "titulo_de_trabalho"');
    if (!Array.isArray(j.cenas) || j.cenas.length < 3) return [...f, '"cenas" precisa ter pelo menos 3 cenas'];
    j.cenas.forEach((c, i) => {
      if (!str(c.titulo) || !str(c.fala)) f.push(`cena ${i + 1}: falta "titulo" ou "fala"`);
      if (!(Number(c.segundos) > 0)) f.push(`cena ${i + 1}: "segundos" precisa ser um número maior que zero`);
    });
    if (/^\s*hoje,? eu vou mostrar/i.test(j.cenas[0].fala || '')) f.push('a abertura começa com "hoje eu vou mostrar" — a bíblia manda abrir mostrando o resultado');
    return f;
  },
  titulos(j) {
    const f = [];
    if (!Array.isArray(j.titulos) || j.titulos.length !== 5) f.push('"titulos" precisa ter 5 itens');
    else j.titulos.forEach((t, i) => { if (!str(t.texto) || !EMOJI_NO_FIM.test(t.texto)) f.push(`título ${i + 1} não termina com emoji (regra do canal)`); });
    if (!Number.isInteger(j.favorito) || !j.titulos?.[j.favorito]) f.push('"favorito" precisa ser o índice de um dos títulos (0 a 4)');
    if (!Array.isArray(j.thumbs) || j.thumbs.length !== 3) f.push('"thumbs" precisa ter 3 itens');
    else {
      const titulos = (j.titulos || []).map((t) => norm(t.texto));
      j.thumbs.forEach((t, i) => {
        const n = norm(t.texto);
        if (!n || n.split(' ').length > 5) f.push(`thumb ${i + 1}: de 1 a 5 palavras`);
        else if (titulos.some((x) => x.includes(n))) f.push(`thumb ${i + 1} repete o título — a thumbnail completa, não repete`);
      });
    }
    return f;
  },
};

/** Hashtag como o app grava e compara: minúscula, sem o espaço que o agente deixe escapar. */
const tagNorm = (h) => String(h || '').trim().toLowerCase();

VALIDAR.busca = (j, e) => {
  const f = [];
  if (!Array.isArray(j.itens)) return ['falta "itens" (lista)'];
  const ids = new Set(j.itens.map((x) => x && x.alvo));
  for (const a of e.alvos) if (!ids.has(a.id)) f.push(`faltou o item do alvo ${a.id}`);
  for (const x of j.itens) {
    if (!Array.isArray(x.hashtags) || x.hashtags.length < 3 || x.hashtags.length > 5) f.push(`${x.alvo}: são de 3 a 5 hashtags`);
    // a hashtag da série, quando o perfil tem uma, vai em todo vídeo
    else if (e.serie && !x.hashtags.some((h) => tagNorm(h) === tagNorm(e.serie))) f.push(`${x.alvo}: falta ${e.serie} — a hashtag da série vai sempre`);
    else for (const h of x.hashtags) {
      if (!/^#[\p{L}\p{N}_]+$/u.test(h)) f.push(`${x.alvo}: "${h}" não é hashtag (começa com # e não tem espaço)`);
      else if (!e.permitidas.has(tagNorm(h))) f.push(`${x.alvo}: "${h}" não foi medida nem sugerida pelo YouTube — use só as das medidas, das sugestões ou do canal`);
    }
    if (!str(x.titulo) || !EMOJI_NO_FIM.test(x.titulo)) f.push(`${x.alvo}: o título precisa terminar com emoji (regra do canal)`);
    else if (/^\s*(#[\p{L}\p{N}_]+\s*)+$/u.test(x.titulo.replace(/\p{Extended_Pictographic}\uFE0F?/gu, ''))) f.push(`${x.alvo}: o título não pode ser só hashtag`);
    if (!str(x.descricao)) f.push(`${x.alvo}: falta a descrição`);
    if (!str(x.por_que)) f.push(`${x.alvo}: falta o "por_que"`);
  }
  return f;
};

VALIDAR.cortes = (j, e) => {
  if (!Array.isArray(j.shorts) || j.shorts.length < 1 || j.shorts.length > 3) return ['"shorts" precisa ter de 1 a 3 itens'];
  if (e.quantos && j.shorts.length !== e.quantos) return [`pedido: ${e.quantos} vídeo${e.quantos > 1 ? 's curtos' : ' curto'} — vieram ${j.shorts.length}`];
  const f = j.shorts.flatMap((p, i) => [...shorts.validarProposta(p, e.catalogo, i), ...shorts.falhasDeEstrutura(p, i)]);
  // vários Shorts do mesmo material: cada um abre de um jeito (senão são três vezes o mesmo vídeo)
  const tipos = j.shorts.map((p) => p.tipo_gancho);
  if (new Set(tipos).size !== tipos.length) f.push(`os vídeos curtos precisam de tipos de gancho DIFERENTES (vieram: ${tipos.join(', ')})`);
  // o trecho que a pessoa já reprovou não volta
  for (const [i, p] of j.shorts.entries()) {
    const take = e.catalogo.find((c) => c.id === p.take);
    const igual = (e.reprovadosCrus || []).find((r) => r.take === take?.nome && Math.abs(r.inicio - Number(p.inicio)) < 2 && Math.abs(r.fim - Number(p.fim)) < 2);
    // nem o trecho que já virou Short: numa segunda rodada o agente tende a repetir o mesmo
    const ja = (e.existentes || []).find((x) => x.takeId === p.take && Math.min(x.fim, Number(p.fim)) - Math.max(x.inicio, Number(p.inicio)) > 0.5 * Math.min(x.fim - x.inicio, Number(p.fim) - Number(p.inicio)));
    if (ja) f.push(`short ${i + 1}: esse trecho já virou vídeo curto ("${ja.gancho}", ${ja.take} ${ja.inicio}–${ja.fim} s) — escolha outro momento`);
    if (igual) f.push(`short ${i + 1}: a pessoa do canal JÁ REPROVOU esse mesmo trecho (${igual.take} ${igual.inicio}–${igual.fim} s: ${[...igual.motivos, igual.texto].filter(Boolean).join(' · ')}) — escolha outro momento`);
  }
  if (e.doEpisodio) {
    if (j.shorts.length !== 3) f.push('são 3 vídeos curtos do episódio');
    j.shorts.forEach((p, i) => { if (p.take !== e.doEpisodio.take) f.push(`short ${i + 1}: o take é o vídeo editado do episódio ("${e.doEpisodio.take}")`); });
  }
  return f;
};

/** Os Shorts publicados só com hashtags no lugar do título: o primeiro conserto da busca. */
const soHashtags = (t) => /^\s*(#[\p{L}\p{N}_]+\s*)+$/u.test(String(t || ''));
function shortsSemTitulo() {
  return (entregas.youtube()?.videos || []).filter((v) => soHashtags(v.titulo)).map((v) => ({ id: v.id, tipo: 'short', titulo_atual: v.titulo, views: v.views, segundos: v.duracao, publicadoEm: v.publicadoEm.slice(0, 10) }));
}

// ── o prompt e a chamada ─────────────────────────────────────────────────────────────

const TAREFA = {
  leitura: 'Faça a leitura desta semana: o canal cruzado com o negócio, e a única coisa a fazer.',
  pauta: 'Proponha 2 ou 3 pautas para o próximo capítulo da série.',
  roteiro: 'Escreva o roteiro do episódio desta pauta aprovada.',
  titulos: 'Proponha os títulos e as thumbnails do episódio desta pauta.',
  busca: 'Escolha hashtags, título e descrição para cada alvo abaixo, a partir do que o app mediu na busca do YouTube.',
  cortes: 'Proponha de 1 a 3 Shorts a partir do material abaixo. É só o texto: a pessoa do canal aprova antes do render.',
};

// o Cortes entrega o Short pronto: o app aprova e exporta cada proposta na hora
const PRONTO_PARA_PUBLICAR = 'O app exporta cada Short logo em seguida, sem ninguém revisar o texto antes: cada um tem de sair pronto para publicar.';
function montarPrompt(nome, e, { falhas = [] } = {}) {
  const tarefa = nome === 'cortes' && e.take
    ? `Proponha ${e.quantos ? `exatamente ${e.quantos}` : 'de 1 a 3'} Short(s) SÓ do vídeo "${e.take}", que a pessoa do canal escolheu.${e.pedido ? ` O que ela quer deste vídeo: "${e.pedido}". Isso manda mais que a sua preferência: siga o pedido e use os momentos do catálogo para achar o trecho.` : ''} ${PRONTO_PARA_PUBLICAR}`
    : nome === 'cortes' && (e.quantos || e.pasta) ? `Proponha ${e.quantos ? `exatamente ${e.quantos} Short(s)` : 'de 1 a 3 Shorts'} a partir do material abaixo${e.pasta ? ` (só o material da pasta "${e.pasta}")` : ''}.${e.pedido ? ` O que a pessoa do canal quer deste material: "${e.pedido}". Isso manda mais que a sua preferência: siga o pedido e use os momentos do catálogo para achar cada trecho.` : ''} ${PRONTO_PARA_PUBLICAR}` : TAREFA[nome];
  const partes = [
    `# Tarefa\n\n${tarefa}`,
    `# Os fatos (em ${e.fatos.hoje} — a ÚNICA fonte de números)\n\n\`\`\`json\n${JSON.stringify(e.fatos, null, 2)}\n\`\`\``,
    `# Os episódios (o que já foi publicado e o que está em aberto)\n\n${e.episodios}`,
  ];
  // toda a equipe enxerga as redes ligadas, não só o Diretor
  if (e.redes?.ligadas?.length) partes.push(`# As redes do canal (${e.redes.ligadas.join(' + ')}) — os números, o que mais rendeu e o que o público diz\n\nUse como evidência: o que já deu certo em uma rede é pista para a outra, e pergunta do público é pauta. \`instagram: null\` e as redes em \`naoLigadas\` não têm dado — não suponha nada sobre elas.\n\n\`\`\`json\n${JSON.stringify(e.redes, null, 2)}\n\`\`\``);
  if (e.calendario && ['pauta', 'cortes', 'redator', 'leitura'].includes(nome)) partes.push(`# O calendário de posts do canal (o que vem, o que falta e o que atrasou)\n\n\`\`\`json\n${JSON.stringify(e.calendario, null, 2)}\n\`\`\``);
  // a métrica dos reels: o que foi bem e o que foi mal, medido. É a base para repetir ou evitar
  if (e.desempenho && ['pauta', 'cortes', 'titulos', 'redator', 'leitura'].includes(nome)) partes.push(`# A métrica dos reels publicados: o que FOI BEM e o que FOI MAL\n\nA força é views ÷ a mediana da mesma rede (${e.desempenho.regua.como}). Use como evidência: repita o que os que foram bem têm em comum (assunto, primeiro segundo, duração, título) e evite o padrão dos que foram mal. Os de \`aindaCedo\` estão subindo, não julgue. As regras do canal continuam acima da métrica: se um vídeo que vendia foi bem, o Short continua sem vender.\n\n\`\`\`json\n${JSON.stringify(e.desempenho, null, 2)}\n\`\`\``);
  if (e.exemplos?.length) partes.push(`# Como a pessoa do canal respondeu de verdade (imite: tamanho, pontuação, gírias, emoji)\n\n\`\`\`json\n${JSON.stringify(e.exemplos, null, 2)}\n\`\`\``);
  if (e.aprovados?.length) partes.push(`# Os Shorts que a pessoa do canal APROVOU (só conta o que foi enviado ao Drive)\n\n\`original\` é o que você propôs; \`final\` é como ficou depois da edição dela. **Aprenda o padrão**: escreva já do jeito do \`final\` (tamanho do gancho, quantos letreiros, onde ficam, duração).\n\n\`\`\`json\n${JSON.stringify(e.aprovados, null, 2)}\n\`\`\``);
  const doMaterial = (e.existentes || []).filter((x) => (e.catalogo || []).some((c) => c.id === x.takeId));
  if (nome === 'cortes' && doMaterial.length) partes.push(`# Trechos deste material que JÁ viraram Short\n\nNão repita nenhum (nem metade dele): escolha outros momentos.\n\n\`\`\`json\n${JSON.stringify(doMaterial.map(({ takeId, ...x }) => x), null, 2)}\n\`\`\``);
  if (e.reprovados?.length) partes.push(`# Os Shorts que a pessoa do canal REPROVOU, e por quê\n\n**Não repita.** Cada motivo é uma regra para as próximas propostas — se o motivo foi "sem gancho", o seu próximo gancho precisa ser muito mais forte; se foi "curto demais", escolha um momento com começo, meio e virada. O mesmo trecho não volta.\n\n\`\`\`json\n${JSON.stringify(e.reprovados, null, 2)}\n\`\`\``);
  if (e.comentarios) partes.push(`# Comentários sem resposta\n\n\`\`\`json\n${JSON.stringify(e.comentarios, null, 2)}\n\`\`\``);
  if (e.pesquisa) partes.push(`# O que o app mediu na busca do YouTube\n\n\`\`\`json\n${JSON.stringify(e.pesquisa, null, 2)}\n\`\`\``);
  if (e.radar && ['pauta', 'titulos', 'roteiro', 'cortes'].includes(nome)) partes.push(`# O Radar — o que está viralizando no nicho (referência, não cópia)\n\n\`\`\`json\n${JSON.stringify(e.radar, null, 2)}\n\`\`\``);
  if (e.analises?.length && ['pauta', 'roteiro', 'titulos', 'cortes'].includes(nome)) partes.push(`# O que os episódios JÁ EDITADOS ensinam (não repetir o que já foi explicado)\n\n\`\`\`json\n${JSON.stringify(e.analises, null, 2)}\n\`\`\``);
  if (e.doEpisodio) partes.push(`# Os momentos fortes do episódio ${e.doEpisodio.episodio} (da análise do vídeo editado)\n\nFaça **3 Shorts deste episódio**, cada um de um momento abaixo, com TIPOS DE GANCHO DIFERENTES. O take é o vídeo editado: \`"take": "${e.doEpisodio.take}"\`, com \`inicio\`/\`fim\` do momento (pode aparar 1–2 s). \`legenda: false\` (o vídeo editado já tem o texto dele na tela).\n\n\`\`\`json\n${JSON.stringify(e.doEpisodio.momentos, null, 2)}\n\`\`\``);
  if (e.catalogo) partes.push(`# O material de vídeo (catálogo do Drive)\n\n\`\`\`json\n${JSON.stringify(e.catalogo, null, 2)}\n\`\`\``);
  if (e.estilo) partes.push(`# O guia de estilo de edição do canal\n\n${e.estilo}`);
  if (e.roteiro) partes.push(`# O roteiro do episódio\n\n\`\`\`json\n${JSON.stringify(e.roteiro, null, 2)}\n\`\`\``);
  if (e.post) partes.push(`# O post\n\n\`\`\`json\n${JSON.stringify(e.post, null, 2)}\n\`\`\``);
  if (e.alvos) partes.push(`# Os alvos\n\n\`\`\`json\n${JSON.stringify(e.alvos, null, 2)}\n\`\`\``);
  if (e.pauta) partes.push(`# A pauta aprovada\n\n\`\`\`json\n${JSON.stringify(e.pauta, null, 2)}\n\`\`\``);
  if (falhas.length) partes.push(`# A sua resposta anterior foi recusada pelo app\n\nCorrija TODOS estes pontos e devolva o JSON completo de novo:\n${falhas.map((x) => `- ${x}`).join('\n')}`);
  partes.push('Responda só com o bloco ```json no formato pedido.');
  return partes.join('\n\n');
}

/**
 * Chama, extrai, confere; falhou a conferência, UMA nova tentativa com a lista do que falhou.
 * Falha do próprio claude (tempo, sem login) não repete: só dobraria a espera.
 */
async function trabalhar(nome, e, { bin = claude.acharClaude(), chamar = claude.chamarClaude, tempoLimite } = {}) {
  if (!bin) return { ok: false, motivo: 'não achei o Claude Code neste computador — instale o Claude Code e faça login (claude) para a equipe trabalhar' };
  const a = agente(nome);
  const permitidos = numerosDe(`${JSON.stringify(e.fatos)}\n${e.episodios}\n${lerTexto('biblia.md')}\n${JSON.stringify(e.comentarios || '')}\n${JSON.stringify(e.pauta || '')}\n${JSON.stringify(e.pesquisa || '')}\n${JSON.stringify(e.alvos || '')}\n${JSON.stringify(e.catalogo || '')}\n${JSON.stringify(e.radar || '')}\n${JSON.stringify(e.redes || '')}\n${JSON.stringify(e.desempenho || '')}\n${JSON.stringify(e.post || '')}`);
  let falhas = [];
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    const r = await chamar({ bin, args: claude.argumentos(a), stdin: montarPrompt(nome, e, { falhas }), ...(tempoLimite ? { tempoLimite } : {}) });
    if (!r.ok) return { ok: false, motivo: r.motivo || 'o claude falhou sem dizer o motivo' };
    let json;
    try {
      json = claude.limparTexto(claude.extrairJson(r.texto));
      falhas = VALIDAR[nome](json, e);
      // no Cortes, tempo de corte (7.5) é número de edição, não fato: confere-se só o que vai à tela
      const conferido = nome === 'cortes' ? textoDe((json.shorts || []).map((x) => [x.gancho, x.cta, (x.textos || []).map((t) => t.texto), x.por_que])) : textoDe(json);
      const inventados = numerosInventados(conferido, permitidos);
      if (inventados.length) falhas.push(`estes números não estão nos fatos do app: ${inventados.join(', ')} — use só os números como aparecem nos fatos, sem conta nova; se precisar de um que não está lá, escreva [confirmar]`);
    } catch (erro) {
      falhas = [erro.message];
    }
    if (!falhas.length) return { ok: true, tentativas: tentativa, json };
  }
  return { ok: false, falhas, motivo: `a resposta não passou nas conferências do app duas vezes: ${falhas.slice(0, 4).join('; ')}` };
}

// ── cada agente, com o que entra e onde guarda ───────────────────────────────────────

const garantir = (base) => {
  base.canal = base.canal && typeof base.canal === 'object' ? base.canal : {};
  for (const k of ['roteiros', 'titulos', 'busca']) if (!base.canal[k] || typeof base.canal[k] !== 'object') base.canal[k] = {};
  return base.canal;
};

// redes, calendário e métrica chegam por arquivo (entregas.js); null quando ainda não chegaram
const entradaBase = (base, opcoes) => ({ fatos: fatos(base, opcoes), episodios: lerTexto('episodios.md'), radar: require('./radar').resumo(base), analises: require('./analise').resumo(base), redes: entregas.redes(), calendario: entregas.calendario(), desempenho: entregas.licoes() });

function acharPauta(base, id) {
  const p = (garantir(base).pautas?.lista || []).find((x) => x.id === id) || Object.values(base.canal.roteiros).map((r) => r.pauta).find((x) => x && x.id === id);
  if (!p) throw new Error(`pauta "${id}" não encontrada — rode a pauta primeiro (canal pauta)`);
  return p;
}

/**
 * Roda um agente a partir da base, SEM gravar nela: a chamada leva minutos, e quem chama grava
 * o resultado (`guardar`) na base fresca. Senão desfaria o que a tela salvou nesse meio-tempo.
 */
async function rodar(base, nome, { pautaId, pesquisa, episodio, pasta, daVez, quantos, take, pedido, ...opcoes } = {}) {
  if (!AGENTES.includes(nome)) throw new Error(`agente "${nome}" não existe aqui — são: ${AGENTES.join(', ')}`);
  const e = entradaBase(base, opcoes);
  if (nome === 'cortes') {
    e.catalogo = shorts.catalogo(base);
    if (!e.catalogo.length) throw new Error('o app ainda não leu a pasta do Drive: na tela Vídeos curtos, clique em "Escolher as pastas" (ou rode o comando drive)');
    if (!e.catalogo.some((c) => c.descricao)) throw new Error('a IA ainda não assistiu os vídeos: na tela Vídeos curtos, clique em "Assistir" (ou rode canal olho)');
    // "faça Shorts do material da viagem": só os takes BRUTOS daquela pasta. O editado tem o caminho
    // dele (canal cortes V5), e "2. Shorts" é o que já saiu daqui, não é material
    if (pasta) {
      const alvo = norm(pasta);
      e.catalogo = e.catalogo.filter((c) => norm(c.pasta).includes(alvo) && !pastas.ehDeEditado(c.pasta));
      if (!e.catalogo.length) throw new Error(`nenhum vídeo do material numa pasta com "${pasta}"`);
      e.pasta = pasta;
      // o que a pessoa quer daquele material, nas palavras dela
      if (String(pedido || '').trim()) e.pedido = String(pedido).trim();
    }
    // as pastas da vez: a IA corta só do que a pessoa escolheu, nunca do Drive inteiro. O que já saiu do
    // app não é material (o catálogo já o tira), e o editado só entra se a própria pasta dele foi marcada
    if (daVez && !take) {
      const material = require('./material');
      const escolhidas = material.daVez(base);
      if (!escolhidas.length) throw new Error('escolha antes as pastas do Drive que você quer editar');
      const editadoMarcado = escolhidas.some((p) => pastas.ehDeEditado(p.caminho));
      e.catalogo = e.catalogo.filter((c) => material.naVez(base, c) && (editadoMarcado || !pastas.ehDeEditado(c.pasta)));
      if (!e.catalogo.some((c) => c.descricao)) throw new Error('a IA ainda não assistiu nenhum vídeo dessas pastas — use “Assistir” antes');
      e.pasta = escolhidas.map((p) => p.caminho).join(' + ');
      if (String(pedido || '').trim()) e.pedido = String(pedido).trim();
    }
    // a pessoa escolhe o vídeo: o Cortes vê só aquele take, e o que ela disse que quer dele
    if (take) {
      const c = e.catalogo.find((x) => x.id === take);
      if (!c) throw new Error('não achei esse vídeo no material do Drive — atualize o índice');
      if (!c.descricao) throw new Error(`o Olho ainda não viu "${c.nome}" — catalogue o material antes`);
      e.catalogo = [c];
      e.take = c.nome;
      if (String(pedido || '').trim()) e.pedido = String(pedido).trim();
    }
    if (quantos !== undefined) {
      if (!(Number.isInteger(quantos) && quantos >= 1 && quantos <= 3)) throw new Error('o Cortes propõe de 1 a 3 por vez');
      e.quantos = quantos;
    }
    e.estilo = lerTexto('estilo.md');
    if (pautaId) {
      e.pauta = acharPauta(base, pautaId);
      if (base.canal?.roteiros?.[pautaId]) e.roteiro = { cenas: base.canal.roteiros[pautaId].cenas };
    }
    e.aprovados = shorts.aprendizado(base);
    e.reprovados = shorts.reprovados(base);
    e.reprovadosCrus = base.canal?.shortsReprovados || [];
    e.existentes = Object.values(base.canal?.shorts || {}).filter((x) => x.take?.id).map((x) => ({ takeId: x.take.id, take: x.take.nome, inicio: x.inicio, fim: x.fim, gancho: x.gancho }));
    // 1 vídeo → 3 Shorts: os momentos vêm da análise do vídeo editado
    if (episodio) {
      const a = base.canal?.analises?.[episodio];
      if (!a) throw new Error(`o ${episodio} ainda não foi analisado — analisar ${episodio}`);
      if (!a.fonte?.id || !e.catalogo.some((c) => c.id === a.fonte.id)) throw new Error('os vídeos curtos do episódio saem do vídeo editado que está no Drive (1. Editado!) — indexe o Drive e analise de lá');
      e.doEpisodio = { episodio, take: a.fonte.id, momentos: a.analise.momentos_shorts };
      // No editado, o Olho vê poucos quadros e marca blocos longos (5 quadros em 17 min dão blocos de
      // 200 s): a regra "o fim fecha um momento" recusaria todo corte. A linha do tempo que vale é a da
      // ANÁLISE (que ouviu a fala inteira): os momentos dos Shorts e os trechos com dado pessoal.
      const daAnalise = [
        ...a.analise.momentos_shorts.map((m) => ({ de: Number(m.de), ate: Number(m.ate), o_que: m.gancho, temDados: false })),
        ...(a.analise.dados_visiveis || []).map((d) => ({ de: Number(d.de), ate: Number(d.ate), o_que: d.o_que, temDados: true })),
      ];
      e.catalogo = e.catalogo.map((c) => (c.id === a.fonte.id ? { ...c, momentos: daAnalise } : c));
    }
  }
  if (nome === 'busca') {
    // `pesquisa` vem de hashtags.pesquisar (rede): quem chama mede; aqui só se monta e confere
    if (!pesquisa) throw new Error('a busca precisa da medição do YouTube (hashtags.pesquisar)');
    e.pesquisa = pesquisa;
    e.serie = perfil.ler(base).hashtagSerie;
    e.permitidas = new Set([e.serie, ...pesquisa.candidatas, ...pesquisa.medidas.map((m) => m.tag), ...pesquisa.canal.map((c) => c.tag), ...pesquisa.sugestoes.map((x) => `#${String(x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`)].map(tagNorm));
    if (pautaId) {
      const p = acharPauta(base, pautaId);
      e.alvos = [{ id: pautaId, tipo: 'episodio', episodio: p.episodio, titulo_provisorio: p.titulo_provisorio, pergunta: p.pergunta }];
    } else e.alvos = shortsSemTitulo();
    if (!e.alvos.length) return { ok: true, vazio: true, motivo: 'nenhum vídeo curto sem título para consertar' };
  }
  if (nome === 'roteiro' || nome === 'titulos') e.pauta = acharPauta(base, pautaId);
  const r = await trabalhar(nome, e, opcoes);
  return r.ok ? { ok: true, nome, tentativas: r.tentativas, json: r.json, pautaId, pauta: e.pauta || null } : r;
}

/** Grava na base o que `rodar` devolveu, e devolve o que ficou guardado. */
function guardar(base, r, { em = tempo.agora() } = {}) {
  const c = garantir(base);
  const j = r.json;
  if (r.nome === 'leitura') return (c.leitura = { ...j, em });
  if (r.nome === 'pauta') {
    // id único por rodada: roteiro e títulos ficam presos à pauta que os gerou, mesmo depois
    // de uma rodada nova de pautas reaproveitar o "p1"
    const sufixo = Date.now().toString(36);
    return (c.pautas = { em, lista: j.pautas.map((p) => ({ ...p, id: `${p.id}-${sufixo}` })), recomendada: `${j.recomendada}-${sufixo}` });
  }
  if (r.nome === 'roteiro') return (c.roteiros[r.pautaId] = { ...j, pauta: r.pauta, em });
  if (r.nome === 'titulos') return (c.titulos[r.pautaId] = { ...j, em });
  if (r.nome === 'cortes') return shorts.guardarPropostas(base, r.json.shorts, { pautaId: r.pautaId || null, em });
  if (r.nome === 'busca') {
    for (const x of j.itens) c.busca[x.alvo] = { titulo: x.titulo, hashtags: x.hashtags, descricao: x.descricao, porQue: x.por_que, em };
    return c.busca;
  }
  throw new Error(`não sei guardar "${r.nome}"`);
}

module.exports = { entradaBase, shortsSemTitulo, AGENTES, FONTES, PASTA, agente, fatos, numerosDe, numerosInventados, VALIDAR, montarPrompt, trabalhar, rodar, guardar, garantir, acharPauta };
