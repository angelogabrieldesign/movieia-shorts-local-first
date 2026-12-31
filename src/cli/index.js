#!/usr/bin/env node
'use strict';

/**
 * O MovieIA por linha de comando.
 *
 * CLI antes da tela: o núcleo funciona inteiro aqui antes de qualquer tela. Ela desenha o que estes
 * comandos já resolvem, e nunca decide nada que eles não decidam.
 */

const store = require('../core/store/base');
const google = require('../core/google');
const fs = require('node:fs');
const path = require('node:path');

/** Lê `--chave valor` e `--flag` de um vetor de argumentos. */
function opcoes(args) {
  const o = {};
  const soltos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const chave = a.slice(2);
      const proximo = args[i + 1];
      const valor = proximo === undefined || proximo.startsWith('--') ? true : proximo;
      if (valor !== true) i++;
      // a mesma chave repetida vira lista: é assim que um Short recebe vários --motivo
      if (chave in o) o[chave] = [].concat(o[chave], valor);
      else o[chave] = valor;
    } else soltos.push(a);
  }
  return { o, soltos };
}

function comBase(fn) {
  const base = store.carregar();
  const r = fn(base);
  store.salvar(base);
  return r;
}

// ── o perfil do canal ───────────────────────────────────────────────────────────────

/**
 * O que muda de uma pessoa para outra: nome do canal, quem grava, assunto, @, cores, hashtags,
 * nichos das Referências.
 *
 *   perfil                                    mostra o perfil
 *   perfil --canal "…" --criador "…" --assunto "…" --arroba @… --hashtagSerie "#…"
 *   perfil --hashtags "#a, #b" --sementes "termo, termo" --termos "palavra, palavra"
 *   perfil nicho "Nome" --buscas "a, b" --fora "c"     cria ou troca um nicho
 *   perfil nicho "Nome" --apagar
 *   perfil textos                             cria a bíblia, o estilo e os episódios para preencher
 */
function cmdPerfil(args) {
  const perfil = require('../core/perfil');
  const { o, soltos } = opcoes(args);
  if (soltos[0] === 'textos') {
    console.log('');
    for (const t of perfil.criarTextos()) console.log(`  ${t.criado ? '✓ criado   ' : '  já existia'}  ${t.arquivo}`);
    return console.log('\n  preencha com a sua história: os agentes leem estes arquivos a cada resposta\n');
  }
  if (soltos[0] === 'nicho') {
    const nome = soltos[1];
    if (!nome) throw new Error('uso: perfil nicho "Nome" --buscas "termo, termo" [--fora "in english"] | --apagar');
    const p = comBase((base) => {
      const outros = perfil.ler(base).nichos.filter((n) => n.nome.toLowerCase() !== nome.toLowerCase());
      return perfil.definir(base, { nichos: o.apagar ? outros : [...outros, { nome, buscas: o.buscas, fora: o.fora }] });
    });
    return console.log(`\n✓ ${p.nichos.length} nicho(s): ${p.nichos.map((n) => n.nome).join(', ') || 'nenhum'}\n`);
  }
  if (Object.keys(o).length) {
    const campos = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === true ? '' : v]));
    comBase((base) => perfil.definir(base, campos));
    console.log('\n✓ perfil guardado');
  }
  const p = perfil.ler(store.carregar());
  console.log('');
  for (const [k, v] of Object.entries(p)) console.log(`  ${k.padEnd(13)} ${k === 'nichos' ? v.map((n) => `${n.nome} (${n.buscas.join(', ')})`).join(' · ') || '—' : Array.isArray(v) ? v.join(', ') || '—' : v || '—'}`);
  console.log('');
}

// ── Google ──────────────────────────────────────────────────────────────────────────

/**
 * A conta do Google do MovieIA.
 *
 *   google                          se está conectado
 *   google cliente <id> <segredo>   o cliente OAuth ("Aplicativo para computador" no Google
 *                                   Cloud); fica na base
 *   google conectar                 abre o navegador para autorizar
 *   google desconectar
 */
async function cmdGoogle(args) {
  const [sub, a, b] = args;
  const dir = store.diretorioDados();
  if (sub === 'cliente') {
    if (!a || !b) throw new Error('uso: google cliente <id> <segredo>');
    const base = store.carregar();
    base.googleCliente = { clientId: a, clientSecret: b };
    store.salvar(base);
    return console.log('✓ cliente do Google guardado — agora: google conectar');
  }
  if (sub === 'conectar') {
    const c = store.carregar().googleCliente;
    if (!c?.clientId) throw new Error('falta o cliente do Google — google cliente <id> <segredo>');
    await google.conectar({ diretorioDados: dir, clientId: c.clientId, clientSecret: c.clientSecret });
    return console.log('✓ Google conectado neste computador');
  }
  if (sub === 'desconectar') {
    google.desconectar(dir);
    return console.log('✓ Google desconectado neste computador');
  }
  const e = google.estado(dir);
  console.log(e.conectado ? `\n  conectado desde ${e.conectadoEm}\n` : '\n  não conectado — google conectar\n');
}

// ── Shorts ─────────────────────────────────────────────────────────────────────────

/**
 * Os Shorts: o agente Cortes propõe o texto, a pessoa edita e aprova, e o app gera, conferindo dado
 * pessoal antes e depois do render.
 *
 *   short                              lista
 *   short <id>                         mostra
 *   short <id> --gancho "…" --cta "…"  edita o texto (--texto1 "de-ate|texto" …)
 *   short <id> aprovar                 aprova o texto
 *   short <id> legenda [n palavra]     a legenda palavra por palavra; corrige a n (--sempre: nas próximas também)
 *   short <id> tempo                   o take inteiro, os momentos e o corte
 *   short <id> aparar --inicio --fim   apara o corte (gruda na borda do momento; letreiros vão junto)
 *   short <id> censuras · liberar <n>  as caixas censuradas; libera uma (e as vizinhas do mesmo objeto)
 *   short <id> conferir                as regras, antes do Drive
 *   short <id> enviar                  salvar e enviar num clique: exporta se precisa, confere, envia
 *   short <id> drive                   envia o pronto (o vídeo e o .post.json)
 *   short <id> cortes "<pedido>"       pede a mudança ao Cortes (--t --x --y aponta; --de --ate marca o trecho)
 *   short <id> gerar                   baixa, prepara, legenda, confere, renderiza
 */
async function cmdShort(args) {
  const shorts = require('../core/shorts');
  const { o, soltos } = opcoes(args);
  const [id, acao, ...resto] = soltos;
  if (id === 'instalar-motor') {
    const r = await require('../core/motor').instalar(store.carregar(), { aoAndar: (e) => console.log(`  · ${e}`) });
    return console.log(`\n✓ motor em ${r.dir}${r.instalado ? '' : ' (mas o Remotion não apareceu: confira o npm install)'}\n`);
  }
  if (id === 'legenda') {
    // as correções da legenda: short legenda <errado> <certo>. Vale para toda exportação
    const [, errado, certo] = soltos;
    if (!errado) return console.log(`\n  ${Object.entries(store.carregar().canal?.legendaTrocas || {}).map(([e, c]) => `${e} → ${c}`).join('\n  ') || 'nenhuma troca ainda'}\n`);
    comBase((b) => shorts.trocarNaLegenda(b, errado, certo));
    return console.log(`\n✓ "${errado}" vira "${certo}" na legenda de toda exportação\n`);
  }
  if (id === 'takes') {
    // os vídeos para escolher qual vira Short: cortes --take <id>
    for (const t of shorts.takesParaEscolher(store.carregar())) console.log(`  ${t.id}  ${String(Math.round(t.segundos || 0)).padStart(5)} s  ${t.catalogado ? `${t.momentos} momentos` : 'sem catálogo'}${t.shorts ? ` · ${t.shorts} ${t.shorts > 1 ? 'vídeos curtos' : 'vídeo curto'}` : ''}  ${t.nome}  (${t.pasta})`);
    return console.log('\n  propor deste vídeo: cortes --take <id> [--pedido "o que você quer dele"]\n');
  }
  if (id === 'limpar') {
    // apaga as propostas não aceitas (as que ainda são texto); aprovado e pronto ficam
    const n = comBase((b) => shorts.limparPropostas(b));
    return console.log(`\n✓ ${n} proposta(s) apagada(s)\n`);
  }
  const base = store.carregar();
  const todos = shorts.garantir(base);
  if (!id) {
    const lista = Object.values(todos);
    if (!lista.length) return console.log('\n  nenhum vídeo curto ainda — cortes\n');
    for (const sh of lista) console.log(`  ${sh.id}  ${sh.estado.padEnd(9)} ${sh.formato.padEnd(10)} ${sh.gancho}${sh.arquivo ? `\n             ${sh.arquivo}` : ''}${sh.motivo ? `\n             ⚠ ${sh.motivo}` : ''}`);
    return console.log('');
  }
  if (acao === 'reprovar') {
    // reprova com o motivo: é o que ensina o Cortes a não repetir
    //   short <id> reprovar --motivo "corte fraco" --motivo "sem gancho" [--porque "texto livre"]
    const envio = require('../core/envio');
    //   … --refazer   reprova e recria o mesmo Short, já aprovado
    const novo = comBase((b) => { shorts.reprovar(b, id, { motivos: [].concat(o.motivo || []), texto: o.porque || '', episodio: envio.episodioDoShort(b, shorts.buscar(b, id)) }); return o.refazer ? shorts.refazer(b, id) : null; });
    if (novo) return console.log(`\n✓ reprovado e refeito como ${novo.id} — exporte: short ${novo.id} gerar\n`);
    return console.log(`\n✓ reprovado — o Cortes vai ler o motivo na próxima proposta\n  motivos prontos: ${shorts.MOTIVOS.join(' · ')}\n`);
  }
  if (acao === 'motion') {
    // o motion ligado à fala:
    //   short <id> motion                     o agente Motion escreve, lendo a fala e o vídeo
    //   short <id> motion --arquivo m.json    o motion escrito à mão
    //   short <id> motion tirar <n>           tira uma peça
    //   short <id> motion --pedido "…" [--t <s> --x <%> --y <%>] [--de <s> --ate <s>]
    //                                         uma peça num ponto (segundos do Short), as outras ficam
    if (resto[0] === 'tirar') {
      const sh = comBase((b) => shorts.tirarMotion(b, id, Number(resto[1])));
      return console.log(`\n✓ peça tirada — ${sh.motion.length} ficam · exporte: short ${id} gerar\n`);
    }
    if (!o.arquivo) {
      const pedido = o.pedido || o.t !== undefined || o.de !== undefined
        ? { texto: o.pedido || '', ponto: o.t !== undefined ? { t: Number(o.t), x: Number(o.x ?? 50), y: Number(o.y ?? 50) } : null, trecho: o.de !== undefined ? { de: Number(o.de), ate: Number(o.ate) } : null }
        : null;
      const r = await require('../core/motion').propor(base, id, { diretorioDados: store.diretorioDados(), aoAndar: (e) => console.log(`  · ${e}`), pedido });
      comBase((b) => {
        shorts.definirMotion(b, id, r.motion);
        if (pedido) require('../core/estudio').anotarMotion(b, id, pedido, `Pronto: ${r.motion.length} peça(s).`);
      });
      for (const m of r.motion) console.log(`  ${String(m.de).padStart(5)}–${String(m.ate).padEnd(5)} ${m.tipo.padEnd(9)} "${m.frase || ''}"`);
      if (r.conferencia?.notas?.length) console.log(`\n  conferido no vídeo e corrigido:\n  - ${r.conferencia.notas.join('\n  - ')}`);
      else if (r.conferencia?.pulou) console.log(`\n  ⚠ não conferido no vídeo: ${r.conferencia.pulou}`);
      return console.log(`\n✓ ${r.motion.length} peça(s) de motion — exporte: short ${id} gerar\n`);
    }
    const lista = JSON.parse(require('node:fs').readFileSync(o.arquivo, 'utf8'));
    comBase((b) => shorts.definirMotion(b, id, Array.isArray(lista) ? lista : lista.motion));
    return console.log(`\n✓ motion guardado — exporte: short ${id} gerar\n`);
  }
  if (acao === 'refazer') {
    // recria um Short JÁ reprovado (o id é o do reprovado): mesmo corte e texto, já aprovado
    const novo = comBase((b) => shorts.refazer(b, id));
    return console.log(`\n✓ refeito como ${novo.id} — exporte: short ${novo.id} gerar\n`);
  }
  if (acao === 'enviar' || acao === 'drive') {
    // salvar e enviar num clique: exporta só se precisa, confere e envia (ou troca no Drive). `drive` é o
    // mesmo envio sem exportar: só vai o que já está pronto. O .post.json vai junto.
    const envio = require('../core/envio');
    if (!google.estado(store.diretorioDados()).conectado) throw new Error('o Google não está conectado neste computador — google conectar');
    const enviar = async () => {
      const b = store.carregar();
      const e = await envio.enviarShort(b, id, { diretorioDados: store.diretorioDados() });
      // grava só o que o envio mudou, sobre a base fresca: o envio leva minutos
      const fresca = store.carregar();
      if (fresca.canal?.shorts?.[id]) { fresca.canal.shorts[id].drive = b.canal.shorts[id].drive; fresca.canal.shortsAprovados = b.canal.shortsAprovados; }
      store.salvar(fresca);
      return e;
    };
    const r = acao === 'drive' ? await enviar() : await require('../core/estudio').salvarEEnviar({
      precisaExportar: () => shorts.precisaExportar(store.carregar(), id),
      exportar: async () => {
        const usada = store.carregar();
        const g = await shorts.gerar(usada, id, { diretorioDados: store.diretorioDados(), aoAndar: (e) => console.log(`  · ${e}`) });
        const fresca = store.carregar();
        shorts.guardarExportacao(fresca, usada, g);
        store.salvar(fresca);
        return g;
      },
      conferir: () => shorts.conferencia(store.carregar(), id),
      enviar,
      aoAndar: (e) => console.log(`  · ${e}`),
    });
    return console.log(`\n✓ ${r.trocado ? 'trocado no Drive' : r.jaEstava ? 'já estava no Drive' : 'enviado'}: ${r.pasta} / ${r.nome} (+ .post.json)\n  ${r.link}\n`);
  }
  // o estúdio: linha do tempo, aparo, censuras, conferência e o Cortes
  // o corte no meio: short <id> remover --de <s> --ate <s> (segundos do take)
  //                  short <id> restaurar <n>
  if (['tempo', 'aparar', 'remover', 'restaurar'].includes(acao)) {
    if (acao !== 'tempo') {
      const r = comBase((b) => shorts.comPasso(b, id, () => (acao === 'aparar' ? shorts.aparar(b, id, { inicio: o.inicio, fim: o.fim }) : acao === 'remover' ? shorts.remover(b, id, { de: o.de, ate: o.ate }) : shorts.restaurar(b, id, Number(resto[0])))));
      console.log(`\n✓ corte ${r.short.inicio}–${r.short.fim} s do take · ${shorts.tempoTrecho(r.short)} s de vídeo curto${r.avisos.length ? `\n  ⚠ ${r.avisos.join('\n  ⚠ ')}` : ''}`);
    }
    const l = shorts.linhaDoTempo(store.carregar(), id);
    console.log(`\n  ${l.take.nome} · ${l.take.segundos} s · corte ${l.corte.inicio}–${l.corte.fim} s · ${l.corte.segundos} s de vídeo curto`);
    l.corte.removidos.forEach((r, i) => console.log(`  ✂ ${i}  ${r.de}–${r.ate} s cortado fora`));
    if (l.videoVelho) console.log(`  ⚠ o vídeo exportado é de outro corte: short ${id} gerar`);
    for (const m of l.momentos) console.log(`  ${l.corte.inicio < m.ate && l.corte.fim > m.de ? '▮' : '▯'} ${String(m.de).padStart(5)}–${String(m.ate).padEnd(5)} ${m.o_que || ''}`);
    for (const a of l.avisos) console.log(`  ⚠ ${a}`);
    return console.log(`\n  aparar: short ${id} aparar --inicio <s> --fim <s> (gruda na borda do momento a menos de ${shorts.IMA_S} s)\n  cortar no meio: short ${id} remover --de <s> --ate <s> · devolver: short ${id} restaurar <n>\n`);
  }
  if (acao === 'censuras' || acao === 'liberar') {
    if (acao === 'liberar') comBase((b) => shorts.liberarCensura(b, id, Number(resto[0])));
    const sh = shorts.buscar(store.carregar(), id);
    console.log(`\n${(sh.censuras || []).map((c, i) => `  ${i}  ${c.de.toFixed(1)}–${c.ate.toFixed(1)} s  ${c.o_que || 'dado'}`).join('\n') || '  nenhuma censura'}\n  liberadas: ${(sh.liberadas || []).length}\n  liberar: short ${id} liberar <n>\n`);
    return;
  }
  if (acao === 'conferir') {
    const c = shorts.conferencia(store.carregar(), id);
    for (const i of c.itens) console.log(`  ${i.aviso ? '!' : i.ok ? '✓' : '✗'} ${i.texto}`);
    return console.log(`\n  ${c.pode ? 'pode ir ao Drive: short ' + id + ' drive' : 'ainda não vai ao Drive'}\n`);
  }
  if (acao === 'cortes') {
    const pedido = resto.join(' ');
    const ponto = o.t !== undefined ? { t: Number(o.t), x: Number(o.x ?? 50), y: Number(o.y ?? 50) } : null;
    const trecho = o.de !== undefined ? { de: Number(o.de), ate: Number(o.ate) } : null;
    console.log('\n  o Cortes está olhando…');
    const r = await require('../core/estudio').conversar(store.carregar(), id, pedido, { ponto, trecho });
    const conversa = comBase((b) => require('../core/estudio').aplicar(b, id, pedido, r, { ponto, trecho }));
    return console.log(`\n  Cortes: ${conversa.at(-1).texto}\n`);
  }
  if (acao === 'legenda') {
    // a legenda palavra por palavra: corrigir uma delas, ligar, desligar, fazer (whisper sem exportar),
    // apagar e inserir palavra
    const [n, ...palavra] = resto;
    if (n === 'ligar' || n === 'desligar') {
      comBase((b) => shorts.definirLegenda(b, id, n === 'ligar'));
      if (n === 'desligar') return console.log(`\n✓ legenda desligada — exporte: short ${id} gerar\n`);
    } else if (n === 'fazer') {
      const b = store.carregar();
      await shorts.fazerLegenda(b, id, { diretorioDados: store.diretorioDados(), aoAndar: (e) => console.log(`  · ${e}`) });
      comBase((fresca) => shorts.definirLegenda(fresca, id, true));
    } else if (n === 'apagar') {
      comBase((b) => shorts.apagarPalavra(b, id, Number(palavra[0])));
      console.log(`\n✓ palavra ${palavra[0]} apagada`);
    } else if (n === 'inserir') {
      comBase((b) => shorts.inserirPalavra(b, id, Number(palavra[0]), palavra.slice(1).join(' ')));
      console.log(`\n✓ "${palavra.slice(1).join(' ')}" entrou depois da palavra ${palavra[0]}`);
    } else if (n !== undefined) {
      comBase((b) => shorts.corrigirPalavra(b, id, Number(n), palavra.join(' '), { sempre: !!o.sempre }));
      console.log(`\n✓ palavra ${n} corrigida${o.sempre ? ' (e guardada para as próximas transcrições)' : ''}`);
    }
    const l = shorts.legendaDoShort(store.carregar(), id);
    if (l.falta) return console.log(`\n  a legenda deste corte ainda não foi feita: short ${id} legenda fazer (whisper, sem exportar)\n`);
    console.log(`\n${l.palavras.map((p) => `  ${String(p.i).padStart(3)}  ${p.de.toFixed(1).padStart(5)} s  ${p.duvida ? '?' : ' '} ${p.texto}`).join('\n')}\n\n  ? = o whisper teve dúvida${l.desatualizado ? '\n  ⚠ a legenda mudou depois da exportação: short ' + id + ' gerar' : ''}\n  corrigir: short ${id} legenda <n> <palavra> [--sempre]\n  apagar: short ${id} legenda apagar <n> · inserir depois da <n> (-1 = no começo): short ${id} legenda inserir <n> <palavra>\n  ligar/desligar: short ${id} legenda ligar|desligar\n`);
    return;
  }
  if (acao === 'desfazer') {
    // o ⌘Z do estúdio: volta o último passo de edição deste Short
    comBase((b) => shorts.desfazer(b, id));
    return console.log(`\n✓ desfeito — ${(shorts.buscar(store.carregar(), id).desfazer || []).length} passo(s) ainda para trás\n`);
  }
  if (acao === 'aprovar') {
    comBase((b) => shorts.aprovar(b, id));
    return console.log(`\n✓ texto aprovado — gerar: short ${id} gerar\n`);
  }
  if (acao === 'gerar') {
    const sh0 = shorts.buscar(base, id);
    if (sh0.estado === 'proposta') throw new Error('aprove o texto antes: short <id> aprovar');
    const r = await shorts.gerar(base, id, { diretorioDados: store.diretorioDados(), aoAndar: (etapa) => console.log(`  · ${etapa}`) });
    // grava só este Short (e a memória da privacidade) sobre a base fresca: a geração leva minutos
    const fresca = store.carregar();
    shorts.guardarExportacao(fresca, base, r);
    store.salvar(fresca);
    if (r.estado === 'pronto') return console.log(`\n✓ pronto em ${r.rodadas} rodada(s) · ${r.censuras.length} censura(s)\n  ${r.arquivo}\n`);
    return console.log(`\n⚠ ${r.motivo}\n`);
  }
  const campos = {};
  if (o.gancho) campos.gancho = o.gancho;
  if (o.cta) campos.cta = o.cta;
  const textos = Object.keys(o).filter((k) => /^texto\d+$/.test(k)).sort();
  if (textos.length) campos.textos = textos.map((k) => { const [faixa, ...t] = String(o[k]).split('|'); const [de, ate] = faixa.split('-').map(Number); return { de, ate, texto: t.join('|') }; });
  const sh = Object.keys(campos).length ? comBase((b) => shorts.editar(b, id, campos)) : shorts.buscar(base, id);
  console.log(`\n  ${sh.id} · ${sh.estado} · ${sh.formato} · ${sh.take.nome} ${sh.inicio}–${sh.fim} s\n  gancho: ${sh.gancho}`);
  sh.textos.forEach((t, i) => console.log(`  texto${i + 1}: ${t.de}-${t.ate}|${t.texto}`));
  console.log(`  cta: ${sh.cta}\n`);
}

// ── o Cortes e o Olho ───────────────────────────────────────────────────────────────

/**
 * Os agentes da cadeia do Short: só rodam quando a pessoa manda.
 *
 *   canal olho                    cataloga os vídeos do Drive (o agente olha 5 quadros de cada um)
 *   cortes [pauta | V5]           propõe Shorts a partir do material e já exporta cada um (--so-texto: só o texto)
 *     --take <id> [--pedido "…"]  só o vídeo escolhido (a lista: short takes)
 *     --pasta viagem [--quantos 2] só os takes brutos daquela pasta
 */
async function cmdOlho() {
  const material = require('../core/material');
  const dir = store.diretorioDados();
  const base = store.carregar();
  // o link da miniatura expira em horas: o índice é refeito antes de olhar
  await material.atualizar(base, { diretorioDados: dir });
  console.log('\n  o Olho está vendo 5 quadros de cada vídeo, direto do Drive…');
  // o índice e cada lote vão para o disco na hora: nada se perde se algo travar adiante
  const guardar = () => { const f = store.carregar(); f.canalDrive = { ...(f.canalDrive || {}), indice: base.canalDrive.indice, descricoes: { ...(f.canalDrive?.descricoes || {}), ...base.canalDrive.descricoes } }; store.salvar(f); };
  guardar();
  const r = await material.olhar(base, { diretorioDados: dir, aoAndar: (e) => console.log(`  · ${e}`), aoGuardar: guardar });
  guardar();
  if (r.semLeitura?.length) console.log(`\n  ⚠ não deu para ler agora (${r.semLeitura.length}): ${r.semLeitura.join(', ')}`);
  return console.log(`\n  ${r.novas} vídeo(s) catalogado(s) agora · short takes para ver\n`);
}

async function cmdCortes(args) {
  const { o, soltos: [valor] } = opcoes(args);
  const canal = require('../core/canal');
  const shorts = require('../core/shorts');
  const dir = store.diretorioDados();
  const extra = {};
  // "cortes V3" = os 3 Shorts do episódio (da análise); senão, o valor é uma pauta
  if (valor) { if (/^v\d{1,3}$/i.test(valor)) extra.episodio = valor.toUpperCase(); else extra.pautaId = valor; }
  if (o.pasta) { extra.pasta = String(o.pasta); if (o.pedido) extra.pedido = String(o.pedido); }
  if (o.quantos) extra.quantos = Number(o.quantos);
  if (o.take) { extra.take = String(o.take); if (o.pedido) extra.pedido = String(o.pedido); }
  console.log('\n  o Cortes está trabalhando… (pode levar alguns minutos)\n');
  // a chamada leva minutos: grava sobre a base FRESCA, para não desfazer o que a tela salvou
  const r = await canal.rodar(store.carregar(), 'cortes', extra);
  if (!r.ok) throw new Error(r.motivo);
  const g = comBase((b) => canal.guardar(b, r));
  for (const sh of g) {
    console.log(`  ${sh.id}  ${sh.formato} · ${sh.take.nome} ${sh.inicio}–${sh.fim} s${sh.legenda ? ' · legenda' : ''}`);
    console.log(`    gancho: ${sh.gancho}`);
    for (const t of sh.textos) console.log(`    ${t.de}–${t.ate} s: ${t.texto}`);
    console.log(`    cta: ${sh.cta}${sh.censurar.length ? `\n    censurar: ${sh.censurar.join(', ')}` : ''}\n    ${sh.porQue}\n`);
  }
  if (o['so-texto']) return console.log('  editar: short <id> --gancho "…" · aprovar: short <id> aprovar · gerar: short <id> gerar\n');
  // o Cortes entrega o Short pronto: aprova e exporta um por vez; --so-texto para só o texto
  for (const sh of g) {
    try {
      comBase((b) => shorts.aprovar(b, sh.id));
    } catch (e) {
      console.log(`  ✗ ${sh.id} ficou como proposta: ${e.message}`);
      continue;
    }
    console.log(`  exportando ${sh.id} — ${sh.gancho}`);
    try {
      const usada = store.carregar();
      const x = await shorts.gerar(usada, sh.id, { diretorioDados: dir, aoAndar: (etapa) => console.log(`    · ${etapa}`) });
      const fresca = store.carregar();
      shorts.guardarExportacao(fresca, usada, x);
      store.salvar(fresca);
      console.log(x.estado === 'pronto' ? `  ✓ pronto: ${x.arquivo}\n    enviar: short ${sh.id} drive\n` : `  ⚠ ${x.motivo}\n`);
    } catch (e) {
      console.log(`  ✗ ${sh.id} não exportou: ${e.message}\n`);
    }
  }
}


// ── Equipe do canal ────────────────────────────────────────────────────────────────

/**
 * Os agentes do canal: só rodam quando a pessoa manda.
 *
 *   canal                         o que a equipe já entregou
 *   canal leitura                 a leitura da semana (canal × negócio)
 *   canal pauta                   2–3 pautas do próximo capítulo
 *   canal roteiro <pauta>         roteiro da pauta + teleprompter
 *   canal titulos <pauta>         títulos e thumbnails da pauta
 *   canal busca <pauta>           hashtags, título e descrição da pauta (mede a busca do YouTube)
 *   canal busca shorts            título e hashtags para os Shorts que só têm hashtag
 *   canal olho                    cataloga os vídeos do Drive (o agente olha 5 quadros de cada um)
 *   canal cortes [pauta]          propõe Shorts a partir do material e já exporta cada um (--so-texto: só o texto)
 */
async function cmdCanal(args) {
  const { o, soltos: [sub, valor] } = opcoes(args);
  const canal = require('../core/canal');
  const teleprompter = require('../core/teleprompter');
  const dir = store.diretorioDados();
  const c = canal.garantir(store.carregar());
  if (!sub) {
    if (c.leitura) console.log(`\n  Leitura (${c.leitura.em}): ${c.leitura.manchete}\n  → ${c.leitura.recomendacao.acao}`);
    for (const p of c.pautas?.lista || []) console.log(`\n  ${p.id === c.pautas.recomendada ? '★' : '·'} ${p.id}  ${p.episodio} — ${p.titulo_provisorio}${c.roteiros[p.id] ? '  [roteiro]' : ''}${c.titulos[p.id] ? '  [títulos]' : ''}`);
    console.log('');
    return;
  }
  // o Olho e o Cortes têm comando próprio: canal olho · cortes
  if (sub === 'olho' || sub === 'cortes') return sub === 'olho' ? cmdOlho(args) : cmdCortes(args.slice(1));
  const agente = { 'títulos': 'titulos' }[sub] || sub;
  if (!canal.AGENTES.includes(agente)) throw new Error(`não conheço "${sub}" — use: ${canal.AGENTES.join(', ')}`);
  const extra = {};
  if (agente === 'busca') {
    const base0 = store.carregar();
    if (valor && valor !== 'shorts') extra.pautaId = valor;
    const assunto = extra.pautaId ? canal.acharPauta(base0, valor).titulo_provisorio.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').trim() : '';
    console.log('\n  medindo a busca do YouTube… (até 8 hashtags, ~800 unidades da cota)');
    // o retrato do canal chega por arquivo (entregas.js); a chave de API é a digitada aqui
    extra.pesquisa = await require('../core/hashtags').pesquisar({ assunto, retrato: require('../core/entregas').youtube(), chave: base0.youtubeChave });
    for (const m of extra.pesquisa.medidas) console.log(`    ${m.tag.padEnd(28)} mediana ${String(m.medianaViews).padStart(7)} views · ${m.canais} canais`);
  }
  if (agente === 'roteiro' || agente === 'titulos') {
    if (!valor) throw new Error(`diga a pauta: canal ${agente} <id da pauta> (veja com: canal)`);
    extra.pautaId = valor;
  }
  console.log(`\n  ${agente} trabalhando… (pode levar alguns minutos)\n`);
  // a chamada leva minutos: carrega, espera e só então grava — e grava sobre a base FRESCA,
  // para não desfazer o que a tela tenha salvo enquanto o agente pensava
  const r = await canal.rodar(store.carregar(), agente, extra);
  if (!r.ok) throw new Error(r.motivo);
  if (r.vazio) return console.log(`  ${r.motivo}\n`);
  // a chamada leva minutos: grava sobre a base FRESCA, para não desfazer o que a tela salvou
  const base = store.carregar();
  const g = canal.guardar(base, r);
  const j = r.json;
  if (agente === 'leitura') {
    console.log(`  ${j.manchete}\n`);
    for (const f of j.fatos) console.log(`  · ${f.fato} [${f.fonte}]`);
    console.log(`\n  Canal × negócio: ${j.canal_x_negocio}\n\n  → ${j.recomendacao.acao}\n    ${j.recomendacao.por_que}${j.cuidado ? `\n\n  Cuidado: ${j.cuidado}` : ''}\n`);
  }
  if (agente === 'pauta') {
    for (const p of g.lista) {
      console.log(`  ${p.id === g.recomendada ? '★' : '·'} ${p.id}  ${p.episodio} — ${p.titulo_provisorio}\n    ${p.pergunta}  →  ${p.pergunta_seguinte}`);
      for (const x of p.prova) console.log(`      prova: ${x.fato} [${x.fonte}]`);
      console.log('');
    }
    console.log('  roteiro: canal roteiro <id>   ·   títulos: canal titulos <id>\n');
  }
  if (agente === 'roteiro') {
    const arq = teleprompter.gravar(dir, j, valor);
    console.log(`  ${j.episodio} — ${j.titulo_de_trabalho} · ${j.cenas.length} cenas · ~${Math.round(j.cenas.reduce((s, x) => s + Number(x.segundos || 0), 0) / 60)} min\n  teleprompter: ${arq}\n`);
  }
  if (agente === 'busca') {
    for (const x of j.itens) console.log(`  ${x.alvo}\n    ${x.titulo}\n    ${x.hashtags.join(' ')}\n    ${x.por_que}\n`);
  }
  if (agente === 'titulos') {
    j.titulos.forEach((t, i) => console.log(`  ${i === j.favorito ? '★' : '·'} ${t.texto}   (${t.angulo})`));
    console.log('');
    for (const t of j.thumbs) console.log(`  thumb: ${t.texto} — ${t.composicao || ''}`);
    console.log('');
  }
  store.salvar(base);
}

/**
 * A análise do corte final.
 *
 *   analisar                 os editados que estão no Drive (1. Editado!) e o que já foi analisado
 *   analisar V3              analisa o editado do V3 direto do Drive (só áudio e quadros)
 *   analisar V3 <arquivo>    analisa um arquivo do computador (o export em baixa resolução)
 *   canal cortes V3          os 3 Shorts do episódio, dos momentos da análise
 */
async function cmdAnalisar([ep, arquivo]) {
  const analise = require('../core/analise');
  const base = store.carregar();
  if (!ep) {
    const feitas = analise.garantir(base);
    for (const e of analise.editadosNoDrive(base)) console.log(`  ${e.episodio || '?'}  ${e.nome}  ${Math.round(e.segundos / 60)} min · ${e.mb} MB  ${feitas[e.episodio] ? `✓ analisado ${feitas[e.episodio].em}` : '— analisar ' + e.episodio}`);
    return console.log('');
  }
  const episodio = String(ep).toUpperCase();
  const fonte = arquivo ? { arquivo: path.resolve(arquivo), nome: path.basename(arquivo) } : analise.editadosNoDrive(base).find((e) => e.episodio === episodio);
  if (!fonte) throw new Error(`não achei o editado do ${episodio} em "1. Editado!" no Drive — rode: drive (ou passe o arquivo)`);
  if (arquivo && !fs.existsSync(fonte.arquivo)) throw new Error(`não achei o arquivo ${fonte.arquivo}`);
  console.log(`\n  analisando ${episodio}: ${fonte.nome}`);
  const r = await analise.analisar(base, episodio, fonte, { diretorioDados: store.diretorioDados(), aoAndar: (e) => console.log(`  · ${e}`) });
  const fresca = store.carregar();
  analise.guardar(fresca, r);
  store.salvar(fresca);
  const a = r.analise;
  console.log(`\n  ${a.resumo}\n\n  Responde: ${a.pergunta_que_responde}\n  Deixa:    ${a.pergunta_que_deixa}\n\n  Já explicado:`);
  for (const x of a.explicado) console.log(`    · ${x}`);
  console.log(`\n  Ritmo: ${a.ritmo?.geral || ''}`);
  for (const x of a.ritmo?.perde_energia || []) console.log(`    ↓ ${x.de}–${x.ate} s: ${x.por_que}`);
  console.log('\n  Momentos para vídeos curtos:');
  for (const m of a.momentos_shorts) console.log(`    ${m.de}–${m.ate} s [${m.tipo_gancho}] "${m.gancho}" — ${m.por_que}`);
  if ((a.dados_visiveis || []).length) { console.log('\n  ⚠ DADO PESSOAL À MOSTRA:'); for (const d of a.dados_visiveis) console.log(`    ${d.de}–${d.ate} s: ${d.o_que}`); }
  console.log(`\n  Título/thumb: ${a.titulo_thumb}\n\n  Para o próximo:`);
  for (const x of a.para_o_proximo || []) console.log(`    · ${x}`);
  console.log(`\n  3 vídeos curtos deste episódio: cortes ${episodio}\n`);
}

/**
 * Os episódios.
 *
 *   episodio                     a lista, com a etapa de cada um
 *   episodio V4 titulo <texto>   o título (vira o nome da pasta)
 *   episodio V4 pasta            cria (ou renomeia) "N. TÍTULO" na pasta Youtube, com "1. Editado!"
 *   episodio V4 falas            o que é falado em cada take bruto (só o áudio, pelo índice)
 *   episodio V4 montar [--nova]  a pré-montagem: o Montador escolhe os cortes, a prévia vai ao Drive
 */
async function cmdEpisodio([a, sub, ...resto]) {
  const episodios = require('../core/episodios');
  const dir = store.diretorioDados();
  if (!a) {
    const base = store.carregar();
    console.log('');
    for (const e of episodios.listar(base)) console.log(`  ${e.episodio.padEnd(4)} ${e.etapa.padEnd(10)} ${(e.titulo || '(sem título)').slice(0, 56).padEnd(56)}  ${e.pasta ? `pasta ✓${e.pastaDesatualizada ? ' (nome antigo)' : ''}` : 'sem pasta'}${e.temRoteiro ? ' · roteiro' : ''}${e.analisado ? ' · analisado' : ''}${e.shorts ? ` · ${e.shorts} vídeo${e.shorts > 1 ? 's curtos' : ' curto'}` : ''}${e.video ? ` · ${e.video.views} views` : ''}`);
    return console.log(`\n  próximo: ${episodios.proximo(base)}   ${episodios.podeEscrever(dir) ? '' : '(para criar pasta: google conectar)'}\n`);
  }
  const ep = episodios.chave(a);
  if (sub === 'montar') {
    // confere antes de gastar IA e rede: a prévia da pré-montagem é desenhada por outro programa
    if (!require('../core/montagem').FILMCRAFT) throw new Error('a pré-montagem precisa do filmcraft-cli (programa de terceiros, opcional): aponte com MOVIEIA_FILMCRAFT. Sem ele, use: longo '+ep+' montar');
    // a pré-montagem: o Montador escolhe os cortes, o FilmCraft faz a prévia de revisão
    const montagem = require('../core/montagem');
    const google = require('../core/google');
    const material = require('../core/material');
    // a função, não a chave: o trabalho passa de 1 h e o login do Google vence (401)
    const token = () => google.token(dir, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
    const andar = (e) => console.log(`  · ${e}`);
    // a lista guardada é reaproveitada (refazer só a prévia não chama o Montador de novo); --nova pede outra
    const guardada = store.carregar().canal?.montagens?.[ep];
    const m = guardada && !resto.includes('--nova') ? guardada : await montagem.montar(store.carregar(), ep, { diretorioDados: dir, aoAndar: andar });
    if (m !== guardada) comBase((b) => montagem.guardar(b, m));
    console.log(`\n  ${m.cortes.length} cortes · ${Math.round(m.segundos / 60 * 10) / 10} min${m.faltas.length ? ` · ${m.faltas.length} falta(s)` : ''}`);
    const saida = path.join(require('../core/shorts').projeto(store.carregar()), 'out', `pre-montagem-${ep}`);
    const r = await montagem.fazerPrevia(store.carregar(), m, { diretorioDados: dir, token, saida, aoAndar: andar });
    const d = await montagem.enviarPrevia(store.carregar(), ep, [r.previa, r.lista], { drive: episodios.clienteDrive({ diretorioDados: dir }) });
    return console.log(`\n✓ prévia: ${r.previa}\n  lista de cortes: ${r.lista}\n  projeto do FilmCraft: ${r.projeto}\n  no Drive: ${d.pasta}\n  ${d.link}\n`);
  }
  if (sub === 'falas') {
    // o que é falado em cada take bruto: só o áudio, pelo índice do vídeo; fica guardado
    const falas = require('../core/falas');
    const google = require('../core/google');
    const material = require('../core/material');
    // a função, não a chave: o trabalho passa de 1 h e o login do Google vence (401)
    const token = () => google.token(dir, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
    const ini = Date.now();
    const r = await falas.transcreverEpisodio(store.carregar(), ep, { diretorioDados: dir, token, aoAndar: (e) => console.log(`  · ${e}`) });
    const novos = r.filter((x) => !x.jaTinha);
    const mb = novos.reduce((s, x) => s + (x.baixados || 0), 0) / 1048576;
    return console.log(`\n✓ ${r.length} take(s) com fala · ${novos.length} transcrito(s) agora (${mb.toFixed(1)} MB baixados) em ${Math.round((Date.now() - ini) / 60000)} min\n`);
  }
  if (sub === 'titulo') {
    const e = comBase((base) => episodios.definir(base, ep, { titulo: resto.join(' ') }));
    return console.log(`\n✓ ${ep}: ${e.titulo}\n  a pasta: episodio ${ep} pasta\n`);
  }
  if (sub === 'pasta') {
    if (!episodios.podeEscrever(dir)) throw new Error('o Google não está conectado aqui — google conectar');
    const base = store.carregar();
    const r = await episodios.criarPasta(base, ep, { diretorioDados: dir });
    const fresca = store.carregar();
    episodios.garantir(fresca)[ep] = { ...(episodios.garantir(fresca)[ep] || {}), ...episodios.garantir(base)[ep] };
    store.salvar(fresca);
    return console.log(`\n✓ pasta ${r.feito}: ${r.nome}\n  ${r.link}\n`);
  }
  throw new Error('use: episodio | episodio V4 titulo <texto> | episodio V4 pasta | episodio V4 falas | episodio V4 montar');
}

// ── o Radar ────────────────────────────────────────────────────────────────────────

/**
 * O Radar: o que viraliza nos nichos do canal.
 *
 *   radar                 mostra o último
 *   radar atualizar       varre o YouTube (gasta cota: 100 unidades por busca) e o agente olha as thumbs
 *   radar tema "…"        avalia um tema: nota, referências de título e thumb
 */
async function cmdRadar([sub, ...resto]) {
  const radar = require('../core/radar');
  const dir = store.diretorioDados();
  const mostrarAnalise = (a) => {
    console.log(`\n  ${a.resumo}\n`);
    for (const t of a.temas || []) console.log(`  tema: ${t.tema} — ${t.por_que}`);
    for (const t of a.titulos || []) console.log(`  título: ${t.padrao} → ${t.como_usar}`);
    for (const t of a.thumbs || []) console.log(`  thumb: ${t.padrao} → ${t.como_usar}`);
    for (const i of a.ideias || []) console.log(`  ideia: ${i.ideia} (${i.encaixe})`);
    if (a.avaliacao) console.log(`\n  NOTA ${a.avaliacao.nota}/10 — ${a.avaliacao.veredito}\n  ${a.avaliacao.por_que}\n  título: ${a.avaliacao.titulo_sugerido || ''}\n  thumb: ${a.avaliacao.thumb_sugerida || ''}`);
    console.log('');
  };
  if (sub === 'atualizar') {
    const r = await radar.atualizarEGravar(store, { diretorioDados: dir, aoAndar: (e) => console.log(`  · ${e}`) });
    for (const n of r.nichos) {
      console.log(`\n  == ${n.nome} (${n.coletados} vídeos)`);
      for (const v of (n.brLongo || []).slice(0, 3)) console.log(`    BR longo ${String(v.foraDaCurva).padStart(6)}× ${v.titulo.slice(0, 70)}`);
    }
    return mostrarAnalise(r.analise);
  }
  if (sub === 'tema') {
    const tema = resto.join(' ');
    const r = await radar.avaliarTema(store.carregar(), tema, { diretorioDados: dir });
    const base = store.carregar();
    base.canal = base.canal || {};
    base.canal.radarTemas = { ...(base.canal.radarTemas || {}), [r.tema.toLowerCase()]: r };
    store.salvar(base);
    console.log(`\n  ${r.coletados} vídeos · ${r.noBrasil} no Brasil · mediana ${r.medianaViewsBrasil} views`);
    for (const v of [...(r.brLongo || []), ...(r.brCurto || [])].slice(0, 6)) console.log(`    ${String(v.foraDaCurva).padStart(6)}× ${v.titulo.slice(0, 70)}`);
    return mostrarAnalise(r.analise);
  }
  const r = store.carregar().canal?.radar;
  if (!r) return console.log('\n  o Radar ainda não rodou — radar atualizar\n');
  console.log(`\n  Radar de ${r.em}`);
  mostrarAnalise(r.analise);
}

// ── o Diretor ──────────────────────────────────────────────────────────────────────

/**
 * O Diretor do canal: conversa por episódio.
 *
 *   diretor "mensagem"            conversa geral
 *   diretor V5 "mensagem"         conversa do episódio
 *   diretor V5                    mostra a conversa
 */
async function cmdDiretor(args) {
  const diretor = require('../core/diretor');
  let [a, ...resto] = args;
  let chave = 'geral';
  if (a && /^(geral|v\d{1,3})$/i.test(a)) { chave = a; a = resto.join(' '); } else a = [a, ...resto].filter(Boolean).join(' ');
  const k = diretor.chaveDe(chave);
  if (!a) {
    const conv = diretor.garantir(store.carregar())[k];
    if (!conv) return console.log(`\n  nenhuma conversa em ${k} ainda — diretor ${k} "mensagem"\n`);
    for (const m of conv.mensagens) console.log(`\n  ${m.quem === 'ele' ? 'Você' : 'Diretor'}: ${m.texto}`);
    return console.log('');
  }
  console.log('\n  o Diretor está pensando…');
  const r = await diretor.conversar(store.carregar(), k, a, { diretorioDados: store.diretorioDados() });
  if (!r.ok) throw new Error(r.motivo);
  const base = store.carregar();
  diretor.guardar(base, r);
  store.salvar(base);
  for (const p of r.diretor.pesquisas) console.log(`  · pesquisou: ${p.tipo}${p.assunto ? ` (${p.assunto})` : ''}${p.erro ? ` — ⚠ ${p.erro}` : ''}`);
  console.log(`\n${r.diretor.texto.split('\n').map((l) => `  ${l}`).join('\n')}\n`);
  // as ações são botões do app: pela linha de comando ele mostra o que faria; quem executa é a janela
  for (const ac of r.diretor.acoes) console.log(`  [${ac.risco === 'confirmar' ? 'pede a sua confirmação' : ac.agora ? 'faria agora' : 'propõe'}] ${ac.rotulo} — na tela Diretor do app`);
  console.log('');
}


// ── a chave de API do YouTube ───────────────────────────────────────────────────

/**
 * Para o Radar e a medição de hashtags. É credencial: fica só na base deste app.
 *
 *   youtube chave <AIza…>
 */
function cmdYoutube([sub, chave]) {
  if (sub !== 'chave') throw new Error('uso: youtube chave <chave de API do YouTube>');
  const c = String(chave || '').trim();
  if (!/^AIza[\w-]{30,}$/.test(c)) throw new Error('a chave de API do YouTube começa com AIza — copie do Google Cloud');
  comBase((b) => { b.youtubeChave = c; });
  console.log('✓ chave do YouTube guardada — o Radar e a medição de hashtags já podem rodar');
}

// ── os números do negócio, de outro app (opcional) ──────────────────────────────────

/**
 * Os fatos do negócio e a métrica dos reels, que outro app escreve na raiz da pasta da marca
 * (o formato está em core/entregas.js).
 *
 *   entregas            quando chegaram
 *   entregas buscar     traz do Drive agora
 */
async function cmdEntregas([sub]) {
  const entregas = require('../core/entregas');
  if (sub === 'buscar') {
    const r = await entregas.buscar(store.carregar());
    for (const [k, v] of Object.entries(r)) console.log(`  ${k.padEnd(11)} ${v}`);
    return console.log('');
  }
  for (const k of Object.keys(entregas.ARQUIVOS)) console.log(`  ${entregas.ARQUIVOS[k].nome.padEnd(20)} ${entregas.ler(k)?.em || 'ainda não chegou — entregas buscar'}`);
  console.log('');
}

// ── o Drive da marca ────────────────────────────────────────────────────────────────

/**
 * A pasta da marca no Drive.
 *
 *   drive pasta <link>        a pasta da marca (a que tem uma "Youtube" dentro)
 *   drive                     indexa a pasta (os agentes passam a saber o que foi gravado)
 *   drive baixar <id> [pasta] baixa um arquivo (o take que vira Short)
 */
async function cmdDrive([valor, ...resto]) {
  const material = require('../core/material');
  const dir = store.diretorioDados();
  if (valor === 'pasta') {
    if (!resto[0]) throw new Error('uso: drive pasta <link da pasta>');
    const d = comBase((base) => material.definirPasta(base, resto[0]));
    return console.log(`\n✓ pasta da marca: ${d.pastaId}\n  agora: google conectar (se ainda não conectou) e drive\n`);
  }
  if (valor === 'baixar') {
    const shorts = require('../core/shorts');
    const [id, pasta = path.join(shorts.projeto(store.carregar()), 'public', 'takes')] = resto;
    const item = (store.carregar().canalDrive?.indice?.itens || []).find((i) => i.id === id);
    if (!item) throw new Error('não achei esse arquivo no índice — rode: drive');
    console.log(`\n  baixando ${item.nome}${item.mb ? ` (${item.mb} MB)` : ''}…`);
    const arq = await material.cliente({ diretorioDados: dir }).baixar(id, path.join(pasta, item.nome));
    return console.log(`  ✓ ${arq}\n`);
  }
  const base = store.carregar();
  const ind = await material.atualizar(base, { diretorioDados: dir, tudo: true });
  comBase((f) => { f.canalDrive = { ...(f.canalDrive || {}), indice: base.canalDrive.indice }; });
  const porPasta = {};
  for (const i of ind.itens) (porPasta[i.pasta || '(raiz)'] = porPasta[i.pasta || '(raiz)'] || []).push(i);
  for (const [pasta, itens] of Object.entries(porPasta)) {
    console.log(`\n  ${pasta}`);
    for (const i of itens) console.log(`    ${i.tipo.padEnd(7)} ${i.nome}${i.segundos ? `  ${Math.floor(i.segundos / 60)}:${String(i.segundos % 60).padStart(2, '0')}${i.vertical ? ' vertical' : ''}` : ''}${i.mb ? `  ${i.mb} MB` : ''}   [${i.id}]`);
  }
  console.log(`\n  ${ind.itens.length} arquivo(s) indexado(s)\n`);
}

// ── o projeto Remotion ──────────────────────────────────────────────────────────────

/**
 * O projeto Remotion (o motor de vídeo). As dependências passam de 500 MB e não entram no app: ele
 * aponta para a pasta por aqui.
 *
 *   projeto                  onde está e se está instalado
 *   projeto <pasta>          aponta para outra pasta
 */
function cmdProjeto([pasta]) {
  const shorts = require('../core/shorts');
  if (pasta) comBase((b) => shorts.definirProjeto(b, path.resolve(pasta)));
  const e = shorts.estadoProjeto(store.carregar());
  console.log(`\n  ${e.dir}\n  ${e.existe ? (e.instalado ? '✓ instalado' : '⚠ falta instalar ou atualizar — rode: short instalar-motor') : '✗ não existe'}\n`);
}

// ── o episódio longo ──────────────────────────────────────────────

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/**
 * O editor do episódio longo: os takes brutos na ordem de gravação, o que é dito palavra por palavra,
 * a limpeza, a montagem e as saídas.
 *
 *   longo V3                  os takes na ordem, a duração e o que já foi transcrito
 *   longo V3 transcrever      transcreve palavra por palavra o que falta (o áudio local, ou do Drive)
 *   longo V3 limpar           a limpeza proposta: pausas, vícios, gaguejo, retakes, e a conta de
 *                             quanto fica. --pausa, --respiro (segundos), --sugestoes, --lista
 *   longo V3 silencios        mede de novo os silêncios dos takes antigos (o limite segue o volume)
 *   longo V3 ordem roteiro    os takes na ordem das cenas do roteiro (ou: ordem gravacao)
 *   longo V3 cenas            o agente diz em que cena entra cada take e põe na ordem do roteiro
 *   longo V3 escolher         o montador (Claude) escolhe a versão de cada fala refeita e tira o
 *                             bastidor, com o motivo; entra na timeline como uma mexida
 *   longo V3 apoios           o agente põe planos de apoio (B-roll) por cima da fala
 *   longo V3 montar [--pasta] a montagem inteira pelo Claude: versões, apoios e textos + relatório
 *   longo V3 selecionar       o editor escolhe o que fica (digressão, repetição, passagem, calado longo)
 *   longo V3 gabarito [legenda.json3 | link] o vídeo publicado como gabarito, e a distância até ele
 *   longo V3 avaliar [historico] o avaliador cego: nota de 0 a 120 contra o guia de estilo do canal
 *   longo V3 textos           o agente marca os destaques e o lower third (.srt + lista)
 *   longo V3 zoom [sim|nao]   zoom nos pulos entre cortes do mesmo take (ligado por padrão)
 *   longo V3 aprovar          aprova a edição como está (a tela faz o mesmo no botão)
 *   longo V3 premiere         o XML do Premiere e a EDL da edição aprovada, em Filmes/MovieIA/V3
 *   longo V3 exportar         o pré-pronto em alta para o CapCut: --resolucao 4k|2k|1080,
 *                             --codigo h264|hevc|prores, --sem-privacidade
 *   longo V3 baixar           baixa os brutos para Filmes/MovieIA/V3/brutos, para onde o XML aponta
 */
async function cmdLongo([ep, sub, ...resto]) {
  if (!/^V\d+$/i.test(ep || '')) throw new Error('uso: longo V3 [transcrever]');
  ep = ep.toUpperCase();
  const longo = require('../core/longo');
  const dir = store.diretorioDados();
  if (sub === 'silencios') {
    // mede de novo os silêncios com o limite que acompanha o volume do take (sem refazer o whisper)
    const n = await longo.remedirSilencios(store.carregar(), ep, { diretorioDados: dir, aoAndar: (e) => console.log(`  · ${e}`) });
    return console.log(`\n✓ silêncios medidos de novo em ${n} take(s)\n`);
  }
  if (sub === 'transcrever') {
    const material = require('../core/material');
    // a função, não a chave: um episódio passa de 1 h e o login do Google vence (como nas falas)
    const token = () => google.token(dir, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
    const ini = Date.now();
    const { feitos, falhas } = await longo.transcreverEpisodio(store.carregar(), ep, { diretorioDados: dir, token, aoAndar: (e) => console.log(`  · ${e}`) });
    const novos = feitos.filter((x) => !x.jaTinha);
    console.log(`\n✓ ${feitos.length} take(s) com palavras · ${novos.length} agora, em ${Math.round((Date.now() - ini) / 1000)} s`);
    for (const f of falhas) console.log(`  ✗ ${f.nome}: ${f.motivo}`);
    return console.log('');
  }
  if (sub === 'limpar') {
    const { o } = opcoes(resto);
    const num = (v, nome) => { const n = Number(String(v).replace(',', '.')); if (!(n >= 0)) throw new Error(`--${nome} é um número de segundos (ex.: 0,6)`); return n; };
    const r = longo.limpar(store.carregar(), ep, {
      diretorioDados: dir,
      ...(o.pausa !== undefined ? { pausa: num(o.pausa, 'pausa') } : {}),
      ...(o.respiro !== undefined ? { respiro: num(o.respiro, 'respiro') } : {}),
      ...(o.sugestoes ? { sugestoes: true } : {}),
    });
    const NOME = { pausa: 'pausas', vicio: 'vícios ("hã", "é…")', gaguejo: 'gaguejos', cortada: 'palavras cortadas', retake: 'retakes (fica a última)', sugestao: '"tipo", "né"' };
    console.log(`\n  ${ep} — de ${mmss(r.bruto)} para ${mmss(r.fica)} (sai ${mmss(r.sai)})`);
    console.log(`  pausa a partir de ${String(r.opcoes.pausa).replace('.', ',')} s, respiro de ${String(r.opcoes.respiro).replace('.', ',')} s${r.opcoes.sugestoes ? ', com "tipo"/"né"' : ''}\n`);
    for (const [m, v] of Object.entries(r.porMotivo)) console.log(`  ${String(v.quantos).padStart(4)} ${NOME[m].padEnd(28)} ${mmss(v.segundos).padStart(6)}${m === 'sugestao' && !r.opcoes.sugestoes ? '  (desligado: --sugestoes liga)' : ''}`);
    if (o.lista) {
      console.log('');
      for (const c of r.cortes) console.log(`  ${c.ligado ? '✂' : '·'} ${c.nome.slice(0, 30).padEnd(30)} ${mmss(c.de).padStart(6)}  ${c.motivo.padEnd(8)} ${c.texto.slice(0, 90)}`);
    }
    if (r.semPalavras.length) console.log(`\n  ${r.semPalavras.length} take(s) ainda sem palavras entram inteiros: longo ${ep} transcrever`);
    return console.log(`\n  nada foi cortado: é a proposta, que você aprova na revisão.${o.lista ? '' : ' Para ver corte por corte: --lista'}\n`);
  }
  if (sub === 'ordem') {
    const pelo = resto[0];
    comBase((base) => longo.ajustar(base, ep, { ordem: pelo === 'gravação' ? 'gravacao' : pelo }));
    return console.log(`\n✓ ${ep} na ordem ${pelo === 'roteiro' ? 'do roteiro (longo ' + ep + ' cenas, se o agente ainda não disse as cenas)' : 'da gravação'}\n`);
  }
  if (sub === 'cenas') {
    // o agente diz a cena de cada take: quem improvisa sobre o roteiro não repete as palavras dele
    console.log(`\n  perguntando ao agente as cenas de cada take do ${ep}…`);
    const base = store.carregar();
    await longo.cenasPorIA(base, ep, { diretorioDados: dir });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    for (const t of longo.ordem(store.carregar(), ep, { diretorioDados: dir })) console.log(`  ${(t.cena ? `cena ${t.cena.n} · ${t.cena.titulo}` : '—').slice(0, 34).padEnd(34)} ${t.nome}`);
    return console.log(`\n✓ ${ep} na ordem do roteiro (longo ${ep} ordem gravacao volta)\n`);
  }
  if (sub === 'escolher') {
    // a montagem pelo Claude: qual versão de cada fala fica, e o bastidor que sai
    console.log(`\n  o montador está ouvindo as versões de cada fala do ${ep}…`);
    const base = store.carregar();
    const r = await longo.escolherVersoes(base, ep, { diretorioDados: dir });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    console.log(`\n  ${r.grupos.length} fala(s) com mais de uma versão:`);
    for (const [i, g] of r.grupos.entries()) {
      console.log(`\n  ${i + 1}. fica a ${g.fica}ª de ${g.versoes.length} — ${g.motivo}`);
      g.versoes.forEach((v, k) => console.log(`     ${k + 1 === g.fica ? '✓' : '·'} ${v.nome.slice(-12)} ${mmss(v.de)} “${v.texto.slice(0, 70)}”`));
    }
    if (r.tirar.length) console.log(`\n  bastidor que saiu:\n${r.tirar.map((x) => `     ✂ ${x.nome.slice(-12)} ${mmss(x.de)}–${mmss(x.ate)} — ${x.motivo}`).join('\n')}`);
    for (const a of r.avisos) console.log(`  ⚠ ${a}`);
    const ed = longo.edicao(store.carregar(), ep, { diretorioDados: dir });
    return console.log(`\n✓ na timeline: de ${mmss(ed.bruto)} para ${mmss(ed.fica)} (um ⌘Z na tela desfaz). Nada foi aprovado.\n`);
  }
  if (sub === 'apoios') {
    // a montagem pelo Claude: os planos de apoio por cima da fala
    console.log(`\n  o agente está escolhendo os apoios do ${ep}…`);
    const base = store.carregar();
    const r = await longo.escolherApoios(base, ep, { diretorioDados: dir });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    console.log(`\n  ${r.apoios.length} apoio(s) na segunda faixa:`);
    for (const a of longo.edicao(store.carregar(), ep, { diretorioDados: dir }).apoios) console.log(`     ${mmss(a.ini)}–${mmss(a.fim)}  ${a.fonte.nome.slice(0, 34).padEnd(34)} ${a.de}–${a.ate} s  — ${a.motivo}`);
    if (r.descartados.length) console.log(`\n  descartados (${r.descartados.length}): ${r.descartados.map((d) => d.porque).join('; ')}`);
    return console.log(`\n✓ um ⌘Z na tela desfaz. Nada foi aprovado.\n`);
  }
  if (sub === 'selecionar') {
    // a seleção: o editor escolhe o que fica (digressão, repetição, passagem, calado longo saem)
    console.log(`\n  o editor está escolhendo o que fica no ${ep}…`);
    const base = store.carregar();
    const antes = longo.edicao(base, ep, { diretorioDados: dir }).fica;
    const r = await longo.selecionar(base, ep, { diretorioDados: dir });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    console.log(`\n  a história: ${r.historia}\n`);
    for (const b of r.tirar) console.log(`  ✂ ${mmss(b.de).padStart(5)} ${b.nome.slice(-12)} ${String(b.dur).padStart(5)} s — ${b.motivo}${b.texto ? `  “${b.texto.slice(0, 60)}”` : ''}`);
    for (const b of r.encurtar) console.log(`  ⇥ ${mmss(b.de).padStart(5)} ${b.nome.slice(-12)} ${b.dur} s → ${b.manter} s — ${b.motivo}`);
    for (const a of r.avisos) console.log(`  ⚠ ${a}`);
    const d = longo.distanciaDoGabarito(store.carregar(), ep, { diretorioDados: dir });
    console.log(`\n✓ de ${mmss(antes)} para ${mmss(longo.edicao(store.carregar(), ep, { diretorioDados: dir }).fica)} (um ⌘Z na tela desfaz). Nada foi aprovado.`);
    return console.log(d ? `  contra o seu corte (${mmss(d.duracaoDele)}): do que ficou aqui, você manteve ${d.precisao}% · da sua fala, temos ${d.cobertura}%\n` : '');
  }
  if (sub === 'gabarito') {
    // o corte da pessoa como gabarito: a legenda json3 do vídeo publicado (arquivo, ou o link do
    // YouTube, se o yt-dlp estiver instalado: só a legenda, sem baixar o vídeo)
    const fs = require('node:fs');
    const os = require('node:os');
    let arq = resto[0];
    if (!arq) {
      const d = longo.distanciaDoGabarito(store.carregar(), ep, { diretorioDados: dir });
      if (!d) return console.log(`\n  o ${ep} ainda não tem gabarito: longo ${ep} gabarito <legenda.json3 | link do YouTube>\n`);
      console.log(`\n  o seu corte tem ${mmss(d.duracaoDele)}; a montagem de agora, ${mmss(d.duracaoNossa)}`);
      console.log(`  do que ficou aqui, você manteve ${d.precisao}% · da sua fala, temos ${d.cobertura}% · sobram ${mmss(d.sobra)} (${mmss(d.sobraSemFala)} sem fala)\n`);
      for (const x of d.sobras.slice(0, 15)) console.log(`  ${String(Math.round((x.ate - x.de) * 10) / 10).padStart(5)} s  ${x.nome.slice(-12)} ${mmss(x.de)}–${mmss(x.ate)}  ${x.fala ? `“${x.fala.slice(0, 80)}”` : '[sem fala]'}`);
      return console.log('');
    }
    let tmp = null;
    if (/^https?:\/\//.test(arq)) {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-legenda-'));
      require('node:child_process').execFileSync('yt-dlp', ['--no-playlist', '--skip-download', '--write-auto-subs', '--sub-langs', 'pt', '--sub-format', 'json3', '-o', path.join(tmp, 'v'), arq], { stdio: 'ignore' });
      arq = fs.readdirSync(tmp).map((f) => path.join(tmp, f)).find((f) => f.endsWith('.json3'));
      if (!arq) throw new Error('o YouTube não devolveu a legenda automática em português');
    }
    try {
      const base = store.carregar();
      const g = longo.definirGabarito(base, ep, JSON.parse(fs.readFileSync(arq, 'utf8')), { diretorioDados: dir, fonte: resto[0] });
      comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
      return console.log(`\n✓ o seu corte (${mmss(g.duracao)}) é o gabarito do ${ep}: ${Math.round((g.alinhadas / g.palavras) * 100)}% das palavras acharam o take, em ${g.segs.length} trechos. Veja: longo ${ep} gabarito\n`);
    } finally {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (sub === 'avaliar') {
    // o avaliador cego: nota de 0 a 120 contra o guia de estilo do canal, com as contas
    if (resto[0] === 'historico') {
      for (const a of longo.avaliacoes(store.carregar(), ep, { diretorioDados: dir })) console.log(`  ${a.em.slice(0, 16).replace('T', ' ')}  ${String(a.total).padStart(3)}/120${a.atual ? '  ← a edição de agora' : ''}`);
      return console.log('');
    }
    console.log(`\n  o avaliador cego está assistindo a montagem do ${ep}…`);
    const base = store.carregar();
    const a = await longo.avaliarMontagem(base, ep, { diretorioDados: dir });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    const anterior = longo.avaliacoes(store.carregar(), ep, { diretorioDados: dir })[1];
    console.log(`\n  ${a.total} de 120${anterior ? ` (antes: ${anterior.total})` : ''} — ${a.resumo}\n`);
    for (const c of [...a.criterios].sort((x, y) => x.nota - y.nota)) console.log(`  ${String(c.nota).padStart(2)}  ${c.nome.padEnd(22)} ${c.evidencia}\n      → ${c.corrigir}`);
    if (a.gabarito) console.log(`\n  contra o seu corte: ${mmss(a.gabarito.duracaoNossa)} × ${mmss(a.gabarito.duracaoDele)} seu · do que ficou aqui, você manteve ${a.gabarito.precisao}% · da sua fala, temos ${a.gabarito.cobertura}%`);
    const m = a.metricas;
    return console.log(`\n  contas: plano mediano ${m.planoMediano} s (${m.planosAte1s}% até 1 s), ${m.pausasAcimaDe08s} pausa(s) > 0,8 s, ${m.apoiosPorMinuto} apoio/min, ${m.zooms} zoom(s), fala começa em ${m.primeiraPalavra} s, cauda de ${m.caudaDepoisDaFala} s\n`);
  }
  if (sub === 'montar') {
    // a montagem inteira pelo Claude: transcreve o que faltar, escolhe as versões, põe os
    // apoios e marca os textos; grava o relatório ao lado do vídeo. Não aprova nada.
    const fs = require('node:fs');
    const { o } = opcoes(resto);
    const semPalavras = longo.edicao(store.carregar(), ep, { diretorioDados: dir }).takes.filter((t) => !t.transcrito && !t.semFala);
    if (semPalavras.length) {
      console.log(`\n  ${semPalavras.length} take(s) sem palavras: transcrevendo antes…`);
      const material = require('../core/material');
      const token = () => google.token(dir, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
      await longo.transcreverEpisodio(store.carregar(), ep, { diretorioDados: dir, token, aoAndar: (e) => console.log(`  · ${e}`) });
    }
    const base = store.carregar();
    const r = await longo.montar(base, ep, { diretorioDados: dir, aoAndar: (e) => console.log(`  · ${e}…`) });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    const md = longo.relatorioDaMontagem(r);
    const destino = o.pasta || base.canal?.longos?.[ep]?.pasta || longo.pastaDoEpisodio(ep);
    fs.mkdirSync(destino, { recursive: true });
    const arq = path.join(destino, `${ep} — montagem.md`);
    fs.writeFileSync(arq, md);
    console.log(`\n${md}`);
    return console.log(`✓ relatório em ${arq}${r.falhas.length ? `\n⚠ ${r.falhas.length} passo(s) falharam — rode de novo só o passo (longo ${ep} ${r.falhas.map((f) => (f.passo === 'versoes' ? 'escolher' : f.passo)).join(' / ')})` : ''}\n`);
  }
  if (sub === 'textos') {
    // o acabamento: onde entram os destaques e o lower third (o estilo é no editor de vídeo)
    console.log(`\n  o agente está marcando os textos do ${ep}…`);
    const base = store.carregar();
    const r = await longo.escolherTextos(base, ep, { diretorioDados: dir });
    comBase((f) => { f.canal = f.canal || {}; f.canal.longos = { ...(f.canal.longos || {}), [ep]: base.canal.longos[ep] }; });
    console.log(`\n  ${r.textos.length} texto(s):`);
    for (const x of longo.edicao(store.carregar(), ep, { diretorioDados: dir }).textos) console.log(`     ${mmss(x.ini)}  ${x.tipo === 'nome' ? 'LOWER THIRD' : 'destaque   '}  ${x.texto}${x.motivo ? `   — ${x.motivo}` : ''}`);
    if (r.descartados.length) console.log(`\n  descartados (${r.descartados.length}): ${r.descartados.map((d) => d.porque).join('; ')}`);
    return console.log(`\n✓ saem como .srt e lista com timecode junto do exportar e do premiere. Um ⌘Z na tela desfaz.\n`);
  }
  if (sub === 'zoom') {
    // o zoom nos pulos: ligado por padrão; "longo V3 zoom nao" desliga
    const ligado = !/^(n|nao|não|off|desliga)/i.test(resto[0] || 'sim');
    comBase((f) => longo.definirZoom(f, ep, ligado));
    const ed = longo.edicao(store.carregar(), ep, { diretorioDados: dir });
    return console.log(`\n✓ zoom nos pulos ${ligado ? `ligado: ${ed.pedacos.filter((p) => p.zoom).length} pedaço(s) entram mais perto` : 'desligado'}.\n`);
  }
  if (sub === 'aprovar') {
    const a = comBase((base) => longo.aprovar(base, ep, { diretorioDados: dir }));
    return console.log(`\n✓ edição aprovada: ${a.cortes} corte(s), de ${mmss(a.bruto)} para ${mmss(a.fica)} — agora: longo ${ep} premiere\n`);
  }
  if (sub === 'premiere') {
    const { o } = opcoes(resto);
    const material = require('../core/material');
    const token = () => google.token(dir, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
    const r = await longo.exportarPremiere(store.carregar(), ep, { diretorioDados: dir, token, pasta: typeof o.pasta === 'string' ? o.pasta : null, aoAndar: (e) => console.log(`  · ${e}`) });
    console.log(`\n✓ ${r.pedacos} pedaço(s), ${mmss(r.fica)}\n  XML (Premiere: Arquivo › Importar): ${r.xml}\n  EDL (reserva):                       ${r.edl}`);
    return console.log(r.faltam.length ? `\n  os brutos ainda não estão em ${r.brutos} (${r.faltam.length} arquivo(s)): longo ${ep} baixar — ou, no Premiere, "Link Media" para a pasta onde eles estão\n` : `\n  os brutos estão em ${r.brutos}\n`);
  }
  if (sub === 'exportar') {
    // o pré-pronto em alta para o CapCut: a edição aprovada, já cortada, em 4K/2K
    const { o } = opcoes(resto);
    const material = require('../core/material');
    const token = () => google.token(dir, { nome: material.NOME, comoConectar: 'conecte o Google (google conectar)' });
    const r = await longo.exportarPrePronto(store.carregar(), ep, { diretorioDados: dir, token, alvo: String(o.resolucao || '4k').toLowerCase(), codec: String(o.codigo || 'h264').toLowerCase(), privacidade: !o['sem-privacidade'], aoAndar: (e) => console.log(`  · ${e}`) });
    console.log(`\n✓ ${r.arquivo}\n  ${mmss(r.segundos)}, ${(r.mb / 1024).toFixed(1)} GB, ${r.pedacos} pedaço(s)`);
    console.log(r.momentos.length ? `  privacidade: ${r.momentos.length} momento(s) borrado(s) — ${r.momentos.map((m) => `${mmss(m.t)} ${m.o_que.join('/')}`).join(', ')}\n` : '  privacidade: nenhum dado sensível nos quadros\n');
    return;
  }
  if (sub === 'baixar') {
    const { o } = opcoes(resto);
    const material = require('../core/material');
    const r = await longo.baixarBrutos(store.carregar(), ep, { diretorioDados: dir, pasta: typeof o.pasta === 'string' ? o.pasta : null, cliente: material.cliente({ diretorioDados: dir }), aoAndar: (e) => console.log(`  · ${e}`) });
    return console.log(`\n✓ ${r.baixados} bruto(s) baixado(s) em ${r.destino}\n`);
  }
  if (sub) throw new Error('uso: longo V3 [transcrever | limpar [--pausa 0,6] [--respiro 0,2] [--sugestoes] [--lista] | aprovar | premiere [--pasta …] | baixar]');
  const lista = longo.ordem(store.carregar(), ep, { diretorioDados: dir });
  if (!lista.length) throw new Error(`o ${ep} não tem takes brutos no material do Drive (drive, para indexar)`);
  const total = lista.reduce((s, t) => s + t.segundos, 0);
  const prontos = lista.filter((t) => t.palavras !== null).length;
  console.log(`\n  ${ep} — ${lista.length} take(s), ${mmss(total)} de bruto · ${prontos} com palavras\n`);
  for (const [i, t] of lista.entries()) {
    const quando = t.gravadoEm ? new Date(t.gravadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'sem data';
    console.log(`  ${String(i + 1).padStart(3)}. ${t.cena ? `cena ${String(t.cena.n).padEnd(3)}` : ''}${quando.padEnd(20)} ${t.camera.padEnd(8)} ${mmss(t.segundos).padStart(6)}  ${t.nome}${t.palavras !== null ? `  · ${t.palavras} palavras` : t.temAudio ? '  · áudio aqui' : ''}${t.fonteDaData === 'drive' ? '  (data do Drive)' : ''}`);
  }
  console.log(prontos < lista.length ? `\n  falta transcrever ${lista.length - prontos}: longo ${ep} transcrever\n` : `\n  tudo transcrito — a limpeza proposta: longo ${ep} limpar\n`);
}

// ── hoje e o primeiro uso ─────────────────────────────────────────

const NOME_ESTACAO = { ideia: 'ideia', gerando: 'gerando', revisar: 'para revisar', enviado: 'no Drive' };
const FAZER = {
  revisar: (s) => (s.barrado ? `"${s.titulo}" foi barrado: ${s.barrado}. Ajuste o trecho no estúdio e exporte de novo (short ${s.id} gerar)` : `revise "${s.titulo}" e mande ao Drive — short ${s.id} enviar (ou abra no app)`),
  gerar: (s) => `gere o vídeo da ideia "${s.titulo}" — short ${s.id} gerar`,
  esperar: (s) => `"${s.titulo}" está exportando; espere ou escolha outro vídeo`,
  escolher: () => 'escolha um vídeo — cortes --take <id> (short takes lista os vídeos)',
};

/**
 * O que fazer hoje: o caminho (escolher → revisar → mandar pro Drive), o próximo passo, a fila e o
 * que o calendário entregue marca para hoje. O mesmo resumo que a tela "Hoje" desenha.
 */
function cmdHoje() {
  const h = require('../core/hoje').hoje(store.carregar());
  const c = h.contagem;
  console.log(`\n  hoje, ${h.dia}`);
  console.log(`  ${c.ideia} ideia(s) · ${c.gerando} gerando · ${c.revisar} para revisar · ${c.enviado} no Drive\n`);
  console.log(`  → ${FAZER[h.agora.acao](h.agora.short)}\n`);
  if (h.fila.length) {
    console.log('  a fila');
    for (const s of h.fila) console.log(`    ${s.id.padEnd(14)} ${(s.barrado ? 'barrado' : NOME_ESTACAO[s.estacao]).padEnd(13)} ${String(s.episodio || '—').padEnd(4)} ${String(s.segundos).padStart(5)} s  ${s.titulo}`);
    console.log('');
  }
  if (!h.temCalendario) console.log('  postar hoje: sem calendário (opcional)\n');
  else if (!h.postarHoje.length) console.log('  postar hoje: nada marcado no calendário\n');
  else {
    console.log('  postar hoje');
    for (const p of h.postarHoje) console.log(`    ${String(p.hora || '--:--').padEnd(6)} ${p.titulo} · ${p.redes.join(', ')}${p.falta.length ? `  ⚠ ${p.falta.join('; ')}` : ''}`);
    console.log('');
  }
  console.log(`  esta semana: ${h.semana.enviados} enviado(s) ao Drive\n`);
}

/**
 * Configurar o MovieIA: os passos do primeiro uso e o que falta.
 *
 *   configurar                 os passos (Google, pasta, YouTube, primeiro Short) e o anel
 *   configurar pular-youtube   pula a chave do YouTube (o passo opcional)
 */
const COMO_FAZER = {
  canal: 'perfil --canal "…" --criador "…" --assunto "…"',
  google: 'google cliente <id> <segredo> e depois google conectar',
  pasta: 'drive pasta <link da pasta da marca>',
  youtube: 'youtube chave <AIza…> (ou configurar pular-youtube)',
  primeiro: 'cortes --take <id> e depois short <id> enviar',
};
function cmdConfigurar([sub]) {
  const configurar = require('../core/configurar');
  if (sub === 'pular-youtube') {
    comBase((base) => configurar.pularYoutube(base));
    return console.log('\n✓ a chave do YouTube fica para depois (as Referências pedem quando precisar)\n');
  }
  if (sub) throw new Error('uso: configurar [pular-youtube]');
  const e = configurar.estado(store.carregar(), store.diretorioDados());
  console.log(`\n  Configurar o MovieIA — ${e.porcento}%\n`);
  e.passos.forEach((p, i) => console.log(`  ${p.feito ? '✓' : '·'} ${i + 1}. ${p.nome}${p.opcional ? ' (opcional)' : ''}${!p.feito ? `   ${COMO_FAZER[p.id]}` : ''}`));
  console.log(e.pronto ? '\n  tudo pronto\n' : `\n  agora: ${COMO_FAZER[e.atual]}\n`);
}

// ── versão ──────────────────────────────────────────────────────────────────────────

function cmdVersao() {
  console.log(`\n  MovieIA ${require('../../package.json').version}\n  dados em ${store.diretorioDados()}\n`);
}

const AJUDA = `
  MovieIA — o estúdio de vídeos curtos

  hoje                                     o que fazer agora, a fila e o que postar hoje
  perfil [--canal … | nicho … | textos]    quem é o canal: o app inteiro parte daqui
  configurar [pular-youtube]               o primeiro uso: canal, Google, pasta, YouTube, primeiro vídeo curto
  longo V3 [transcrever | limpar | aprovar | exportar | premiere | baixar]   o episódio longo

  drive pasta <link>                       a pasta da marca no Drive (a que tem uma "Youtube" dentro)
  drive                                    indexa o material · drive baixar <id> [pasta]
  canal olho                               o Olho cataloga os vídeos (5 quadros de cada)
  cortes [--take <id>] [--pedido "…"]      o Cortes propõe e já exporta (--so-texto: só o texto)
  short                                    os vídeos curtos · short takes · short <id> …
  short <id> enviar                        exporta se precisa, confere e envia (.mp4 + .post.json)
  short instalar-motor                     instala o motor de vídeo (uma vez, alguns minutos)
  projeto [<pasta>]                        onde está o motor · aponta para outra pasta

  diretor [V5] "mensagem"                  conversa com o Diretor (geral ou do episódio)
  canal leitura|pauta|roteiro|titulos|busca a Equipe (roteiro e títulos pedem a pauta)
  episodio [V4 titulo|pasta|falas|montar]  os episódios da série
  analisar [V5 [arquivo]]                  a análise do editado (momentos para vídeos curtos)
  radar [atualizar | tema "…"]             as referências do nicho
  entregas [buscar]                        números do canal vindos de fora (opcional; veja o guia)
  youtube chave <AIza…>                    a chave de API do YouTube (Radar e hashtags)

  google [cliente <id> <segredo> | conectar | desconectar]
  versao                                   a versão e onde estão os dados

  Os dados ficam em ${store.diretorioDados()}
`;

function cmdAjuda() {
  console.log(AJUDA);
}

const COMANDOS = {
  ajuda: cmdAjuda,
  help: cmdAjuda,
  '--help': cmdAjuda,
  '-h': cmdAjuda,
  hoje: cmdHoje,
  configurar: cmdConfigurar,
  longo: cmdLongo,
  short: cmdShort,
  shorts: cmdShort,
  cortes: cmdCortes,
  canal: cmdCanal,
  drive: cmdDrive,
  projeto: cmdProjeto,
  diretor: cmdDiretor,
  episodio: cmdEpisodio,
  episodios: cmdEpisodio,
  analisar: cmdAnalisar,
  radar: cmdRadar,
  entregas: cmdEntregas,
  youtube: cmdYoutube,
  perfil: cmdPerfil,
  google: cmdGoogle,
  versao: cmdVersao,
};

/** Devolve o código de saída — ou uma promessa dele, para os comandos assíncronos. */
function main(argv) {
  const [cmd, ...args] = argv;
  const fn = COMANDOS[cmd];
  if (!fn) {
    console.log(AJUDA);
    return cmd ? 1 : 0;
  }
  const falhou = (erro) => {
    console.error(`\n  ✗ ${erro.message}\n`);
    return 1;
  };
  try {
    const r = fn(args);
    return r && typeof r.then === 'function' ? r.then(() => 0, falhou) : 0;
  } catch (erro) {
    return falhou(erro);
  }
}

if (require.main === module) {
  Promise.resolve(main(process.argv.slice(2))).then((codigo) => process.exit(codigo));
}
module.exports = { main };
