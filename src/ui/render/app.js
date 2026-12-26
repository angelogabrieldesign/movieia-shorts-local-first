'use strict';

/**
 * A janela do MovieIA: Hoje, a mesa e o estúdio dos Shorts, a Equipe, o episódio longo e os Ajustes.
 *
 * **Nada é calculado na tela**. Tudo vem pronto do núcleo, pela ponte; a tela decide o que mostrar e
 * em que ordem.
 */

const api = window.movieia;
const $ = (s, raiz = document) => raiz.querySelector(s);
const $$ = (s, raiz = document) => [...raiz.querySelectorAll(s)];

/** Escapa tudo que vem da base antes de virar HTML. */
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Número digitado em português → texto que `Number` entende: "22,22" → "22.22". Com
 * `type="number"`, um sistema em inglês ignora a vírgula e o campo chega vazio, sem aviso.
 */
const numeroDigitado = (v) => {
  const t = String(v ?? '').replace(/R\$|\s/g, '');
  if (!t) return '';
  if (t.includes(',')) return t.replace(/\./g, '').replace(',', '.');
  if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) return t.replace(/\./g, '');
  return t;
};

/** Erro na cara, nunca no console: o núcleo recusa coisas de propósito. */
function erro(e) {
  const caixa = $('#erro');
  // o Electron embrulha o erro do núcleo em "Error invoking remote method 'x': Error: …": fica só a frase
  caixa.textContent = String(e?.message || e).replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(Error: )+/, '');
  caixa.hidden = false;
  clearTimeout(erro.t);
  erro.t = setTimeout(() => (caixa.hidden = true), 6000);
}

async function tentar(fn) {
  try {
    return await fn();
  } catch (e) {
    erro(e);
    return null;
  }
}

const estado = { tela: 'hoje' };
// o estado das telas da Equipe
estado.conversa = 'geral';
estado.pautaAberta = null;

/** Os números como o Brasil escreve: vêm do mesmo formato.js do núcleo (window.fmt), nunca daqui. */
const { num } = window.fmt;
const inteiro = (v) => (v === null || v === undefined ? '—' : num(v, 0));
/** Texto longo vira 2 linhas com "ver mais": o conteúdo continua lá, só não grita. */
const curto = (t, linhas = 2) => (t ? `<span class="corta" style="--linhas:${linhas}" title="clique para ler inteiro">${esc(t)}</span>` : '');
function ligarCortes(raiz) {
  raiz.querySelectorAll('.corta').forEach((c) => c.addEventListener('click', (ev) => { ev.stopPropagation(); c.classList.toggle('aberto'); }));
}
// só abre YouTube e pasta do Drive: quem confere o endereço é o processo principal (abrirLink)
function ligarLinksYoutube(raiz) {
  raiz?.querySelectorAll('[data-yt-link]').forEach((b) => b.addEventListener('click', () => tentar(() => api.abrirLink({ link: b.dataset.ytLink }))));
}
function ligarCopiar(raiz) {
  raiz.querySelectorAll('[data-copiar-canal]').forEach((b) => b.addEventListener('click', async () => {
    await navigator.clipboard.writeText(b.dataset.copiarCanal);
    const antes = b.textContent;
    b.textContent = 'Copiado ✓';
    setTimeout(() => (b.textContent = antes), 1600);
  }));
}
const quandoFoi = (em) => (em ? `${em.slice(8, 10)}/${em.slice(5, 7)} · ${em.slice(11, 16)}` : '');

// ── diálogo ──

function abrirDialogo(html) {
  const d = $('#dialogo');
  d.innerHTML = html;
  d.showModal();
}
const fecharDialogo = () => $('#dialogo').close();

// ── navegação ──

const CARREGAR = { longo: () => mostrarLongo(), hoje: () => mostrarHoje(), shorts: () => mostrarShorts(), diretor: () => mostrarDiretor(), episodios: () => mostrarEpisodios(), equipe: () => mostrarEquipe(), radar: () => mostrarRadar(), ajustes: () => mostrarAjustes() };
function ir(tela) {
  estado.tela = tela;
  if (tela !== 'shorts') barraDeAcao(null);
  if (tela !== 'longo') pararLongo();
  $$('nav button[data-tela]').forEach((b) => b.classList.toggle('on', b.dataset.tela === tela));
  $$('.tela').forEach((s) => s.classList.toggle('on', s.id === `tela-${tela}`));
  CARREGAR[tela]?.();
}
$$('nav button[data-tela]').forEach((b) => b.addEventListener('click', () => ir(b.dataset.tela)));

const faixaDeFalha = (falhas, chave, quem) => (falhas?.[chave] ? `<div class="frase atencao falha-fixa"><div><b>${esc(quem)} não conseguiu (${esc(quandoFoi(falhas[chave].em))}):</b> ${esc(falhas[chave].motivo)}</div><button class="sh-x" data-falha-vista="${esc(chave)}" title="Fechar">✕</button></div>` : '');
function ligarFalhas(raiz, refazer) {
  raiz.querySelectorAll('[data-falha-vista]').forEach((b) => b.addEventListener('click', async () => { await tentar(() => api.falhaVista({ chave: b.dataset.falhaVista })); refazer(); }));
}

// ── Shorts ──

/*
 * Os Shorts: o agente escreve o TEXTO antes; a pessoa edita e aprova; só então o app gera, conferindo
 * dado pessoal antes e depois.
 */
const ESTADO_SHORT = { proposta: 'proposta', aprovado: 'aprovado', pronto: 'pronto', revisar: 'revisar' };
// as peças do motion ligado à fala, com o nome que aparece no cartão
const MOTION_NOME = { apontar: 'apontar o objeto', perfil: 'cartão do perfil', nfc: 'ondas do NFC', link: 'link aberto', presente: 'presente', numero: 'número rolando' };

async function mostrarShorts() {
  const caixa = $('#sh-caixa');
  const d = await tentar(() => api.shorts());
  if (!d || estado.tela !== 'shorts' || !caixa) return;
  const faltaCatalogo = d.material.videos - d.material.catalogados;
  const ocupado = d.olho || d.cortesRodando || Object.keys(d.gerando).length;
  if (estado.estudioShort) {
    if (d.lista.some((x) => x.id === estado.estudioShort)) {
      await mostrarEstudio(d, caixa);
      if (d.gerando[estado.estudioShort]) setTimeout(() => estado.tela === 'shorts' && mostrarShorts(), 3000);
      return;
    }
    estado.estudioShort = null; // descartado ou apagado: volta para a mesa
  }
  $('#tela-shorts')?.classList.remove('foco-estudio');
  barraDeAcao(null);

  caixa.innerHTML = `
    ${!d.projeto.instalado ? `<div class="frase atencao ep-aviso"><div>O motor de vídeo ainda não está instalado neste computador. Dá para propor e aprovar o texto; para <b>exportar o vídeo</b> e <b>analisar o corte</b>, instale ou atualize aqui (uns 2 GB, com o modelo de fala; o tempo depende da sua internet).</div><button class="btn" id="sh-instalar">Instalar neste computador</button></div>` : ''}
    ${faixaDeFalha(d.falhas, 'cortes', 'O Cortes')}
    ${d.cortesRodando ? '<div class="frase sh-escrevendo"><i class="pulso"></i><div><b>A IA está escolhendo os trechos.</b> Leva de 1 a 2 minutos; os vídeos curtos aparecem em Gerando e exportam sozinhos.</div></div>' : ''}
    <div class="sh-topo">
      <div class="sh-material">
        <div class="yt-sobre">Material do Drive</div>
        <b>${d.material.videos ? `A IA já assistiu ${d.material.catalogados} dos seus ${d.material.videos} vídeos` : 'Nenhum vídeo ainda'}</b>
        <span class="mini">${d.olho ? `assistindo: ${esc(d.olho)}…` : faltaCatalogo ? `${faltaCatalogo} ainda não assistido${faltaCatalogo > 1 ? 's' : ''} — ela só sugere trechos do que já viu` : d.material.videos ? 'ela conhece a linha do tempo de cada vídeo' : d.material.podeLer ? 'clique em “Ler o Drive” para a IA assistir os seus vídeos' : 'conecte o Google e escolha a pasta do canal em Configurar'}${d.aprovados || d.reprovados ? ` · já aprendeu com ${d.aprovados} aprovado(s) e ${d.reprovados} descartado(s)` : ''}</span>
      </div>
      <button class="btn sutil pequeno${d.olho ? ' trabalhando' : ''}" id="sh-olho"${d.olho || !d.material.podeLer ? ' disabled' : ''} title="Lê a pasta do Drive e assiste o que for novo">${d.olho ? 'assistindo…' : faltaCatalogo ? `Assistir os ${faltaCatalogo} novos` : d.material.indexado ? 'Procurar vídeos novos' : 'Ler o Drive'}</button>
      <div class="sh-propor">
        ${d.lista.some((x) => x.estado === 'proposta') ? `<button class="btn sutil pequeno" id="sh-limpar" title="Apaga as propostas em texto que você não aceitou. Os aprovados e os prontos ficam.">Limpar propostas · ${d.lista.filter((x) => x.estado === 'proposta').length}</button>` : ''}
        <button class="btn${d.cortesRodando ? ' trabalhando' : ''}" id="sh-novos"${d.cortesRodando || !d.material.catalogados ? ' disabled' : ''}>${d.cortesRodando ? 'a IA está escolhendo…' : '＋ Fazer vídeos curtos'}</button>
      </div>
    </div>
    ${!d.lista.length ? '<div class="vazio">Nenhum vídeo curto ainda. Clique em “Fazer vídeos curtos”: a IA escolhe de 1 a 3 trechos e o app já exporta cada um. Você só revisa.</div>' : mesaDosShorts(d)}
    ${boletimDosReels(d.desempenho)}
    ${d.paraRefazer.length ? `<details class="yt-porque sh-reprovados"><summary>Reprovados recentes · ${d.paraRefazer.length}</summary>${d.paraRefazer.map((r) => `<div class="linha-btn"><span><b>${esc(r.gancho)}</b> <span class="mini">${esc(r.episodio || '')} · ${esc(r.motivo)}</span></span><button class="btn sutil pequeno" data-sh="refazer" data-id="${esc(r.id)}" title="Recria com o mesmo corte e texto, já aprovado, e exporta de novo">Refazer</button></div>`).join('')}</details>` : ''}`;

  $('#sh-olho')?.addEventListener('click', async () => {
    const p = api.canalOlho();
    setTimeout(mostrarShorts, 300);
    await tentar(() => p);
    mostrarShorts();
  });
  // um botão só, que abre a paleta com as três saídas (do material, de uma pauta, escolher o vídeo)
  $('#sh-novos')?.addEventListener('click', () => abrirPaleta('Fazer vídeos curtos'));
  caixa.querySelectorAll('[data-sh]').forEach((b) => b.addEventListener('click', () => acaoShort(b.dataset.sh, b.dataset.id, b)));
  ligarMesa(caixa);
  caixa.querySelector('.sh-boletim')?.addEventListener('toggle', (e) => (estado.boletimAberto = e.target.open));
  caixa.querySelectorAll('.sh-boletim [data-yt-link]').forEach((b) => b.addEventListener('click', () => tentar(() => api.abrirLink({ link: b.dataset.ytLink }))));
  ligarFalhas(caixa, mostrarShorts);
  $('#sh-instalar')?.addEventListener('click', async (ev) => {
    const b = ev.target;
    b.disabled = true;
    const pr = api.shortsInstalarProjeto();
    const acompanhar = async () => { const e = await api.shortsInstalando().catch(() => null); if (e && b.isConnected) { b.textContent = `${e}…`; setTimeout(acompanhar, 1500); } };
    acompanhar();
    if (await tentar(() => pr)) erro('Motor de vídeo instalado — já dá para exportar aqui.');
    mostrarShorts();
  });
  $('#sh-limpar')?.addEventListener('click', async (ev) => {
    // dois cliques: o primeiro pergunta no próprio botão
    if (!ev.target.dataset.certo) { ev.target.dataset.certo = '1'; ev.target.textContent = 'Apagar as não aceitas?'; return; }
    await tentar(() => api.shortsLimpar());
    mostrarShorts();
  });
  caixa.querySelectorAll('[data-motivo]').forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
  caixa.querySelectorAll('[data-sh-add]').forEach((b) => b.addEventListener('click', () => {
    const lista = b.closest('.sh-card').querySelector('.sh-letreiros');
    lista.insertAdjacentHTML('beforeend', linhaLetreiro({ de: 0, ate: 2, texto: '' }));
  }));
  if (ocupado) setTimeout(() => estado.tela === 'shorts' && mostrarShorts(), 3000);
}

// o texto fica com a linha inteira: ao lado dos outros campos, no painel estreito do estúdio, ele
// caberia em ~10 letras
const linhaLetreiro = (t) => `<div class="sh-let"><div class="sh-let-tempo"><input inputmode="decimal" step="0.1" min="0" class="sh-de" value="${esc(t.de)}" title="começa (s do vídeo curto)"><span>–</span><input inputmode="decimal" step="0.1" min="0" class="sh-ate" value="${esc(t.ate)}" title="termina (s do vídeo curto)"><span>s</span><label class="sh-imp" title="Texto de impacto: o único que pode ficar em cima do rosto (um por vídeo curto, até 24 letras)"><input type="checkbox" class="sh-impacto"${t.impacto ? ' checked' : ''}>no rosto</label><button type="button" class="sh-x sh-let-tirar" title="Tirar este letreiro">✕</button></div><input class="sh-txt" value="${esc(t.texto)}" placeholder="texto na tela"></div>`;

function cartaoShort(sh, d) {
  const gerando = d.gerando[sh.id];
  const est = gerando ? 'gerando' : sh.estado;
  const editavel = !gerando && sh.estado !== 'gerando';
  // sem os pedaços cortados no meio: a conta é do núcleo
  const dur = Math.round((sh.segundos ?? sh.fim - sh.inicio) * 10) / 10;
  return `<article class="sh-card est-${esc(est)}">
    <div class="sh-previa"><div class="sh-tela">
      <span class="sh-gancho">${esc(sh.gancho)}</span>
      ${sh.textos[0] ? `<span class="sh-primeiro">${esc(sh.textos[0].texto)}</span>` : ''}
      <span class="sh-cta">${esc(sh.cta)}</span>
    </div></div>
    <div class="sh-corpo">
      <div class="sh-cabeca">
        <span class="sh-estado">${gerando ? 'gerando' : esc(ESTADO_SHORT[sh.estado] || sh.estado)}</span>
        <span class="yt-chip">${sh.formato === 'Letreiros' ? 'Letreiros' : 'Corte'}</span>
        <span class="mini">${esc(sh.take.nome)} · ${sh.inicio}–${sh.fim} s${sh.removidos?.length ? ` sem ${sh.removidos.length} pedaço(s)` : ''} (${dur} s)${sh.legenda ? ' · legenda' : ''}</span>
        <button class="sh-x" data-sh="descartar" data-id="${esc(sh.id)}" title="Descartar"${editavel ? '' : ' disabled'}>✕</button>
      </div>
      ${gerando ? `<div class="sh-andando"><i class="pulso"></i>${esc(gerando)}…<span class="mini">leva alguns minutos — pode usar o app enquanto isso</span></div>` : ''}
      ${!gerando ? faixaDeFalha(d.falhas, `short:${sh.id}`, 'A exportação') : ''}
      ${sh.estado === 'proposta' ? '<div class="frase" style="margin:0">Isto é a <b>proposta em texto</b>. Ajuste se quiser, clique em <b>Aprovar o texto</b> e depois em <b>Exportar o vídeo curto</b>.</div>' : ''}
      ${sh.estado === 'revisar' && !gerando ? `<div class="frase atencao">${esc(sh.motivo || 'precisa de revisão')}</div>` : ''}
      <div class="sh-campo sh-aparo"><div>Corte <span class="mini">(segundos do take — apare o começo ou o fim)</span></div>
        <div class="sh-letreiro sh-corte"><input inputmode="decimal" step="0.1" min="0" class="sh-in-inicio" value="${esc(sh.inicio)}"${editavel ? '' : ' disabled'}><span>–</span><input inputmode="decimal" step="0.1" min="0" class="sh-in-fim" value="${esc(sh.fim)}"${editavel ? '' : ' disabled'}><span>s</span><span class="mini">${dur} s de vídeo</span></div></div>
      <label class="sh-campo">Gancho (primeiros 2 s)<input class="sh-in-gancho" value="${esc(sh.gancho)}"${editavel ? '' : ' disabled'}></label>
      <div class="sh-campo"><div>Letreiros <span class="mini">(segundos do vídeo curto · ficam abaixo do rosto, menos o marcado "no rosto")</span></div>
        <div class="sh-letreiros">${sh.textos.map(linhaLetreiro).join('')}</div>
        ${editavel ? `<button class="btn sutil pequeno" data-sh-add>+ letreiro</button>` : ''}</div>
      <label class="sh-campo">Chamada · vai na legenda do post, não no vídeo<input class="sh-in-cta" value="${esc(sh.cta)}"${editavel ? '' : ' disabled'}></label>
      ${sh.censurar?.length ? `<div class="sh-censurar">🛡 censurar: ${sh.censurar.map(esc).join(' · ')}</div>` : ''}
      ${sh.porQue ? `<details class="yt-porque"><summary>Por que esse corte</summary>${esc(sh.porQue)}</details>` : ''}
      ${sh.motion?.length ? `<details class="yt-porque"><summary>Motion · ${sh.motion.length} peça(s) ligadas à fala</summary>${sh.motion.map((m) => `<div class="mini">${esc(m.de)}–${esc(m.ate)} s · <b>${esc(MOTION_NOME[m.tipo] || m.tipo)}</b>${m.frase ? ` · "${esc(m.frase)}"` : ''}</div>`).join('')}</details>` : ''}
      ${sh.arquivo && sh.estado === 'aprovado' ? '<div class="frase" style="margin:0">Você editou depois de exportar. <b>Exporte de novo</b> para o vídeo ficar igual ao texto.</div>' : ''}
      ${sh.noDrive ? '<div class="sh-pronto">★ aprovado — está no Drive, e o Cortes aprende com este</div>' : ''}
      ${sh.estado === 'pronto' ? `<div class="sh-pronto">✓ conferido em ${sh.rodadas} rodada(s) · ${sh.censuras?.length || 0} censura(s) · sem dado legível</div>` : ''}
      ${sh.tipoGancho || sh.virada ? `<div class="sh-estrutura">${sh.tipoGancho ? `<span class="yt-chip">gancho: ${esc(sh.tipoGancho)}</span>` : ''}${sh.virada ? `<span class="yt-chip">virada aos ${esc(sh.virada.segundo)} s</span><span class="mini">${esc(sh.virada.oQue)}</span>` : ''}</div>` : ''}
      <div class="sh-reprovar" hidden>
        <div class="yt-sobre">Por que não serviu? O Cortes lê isso antes da próxima proposta.</div>
        <div class="sh-motivos">${d.motivos.map((m) => `<button class="yt-chip" data-motivo="${esc(m)}">${esc(m)}</button>`).join('')}</div>
        <div class="linha-btn"><input class="sh-porque" placeholder="Com as suas palavras (opcional se marcou um motivo)"><button class="btn pequeno" data-sh="reprovar-ok" data-id="${esc(sh.id)}">Reprovar</button>${sh.estado !== 'proposta' ? `<button class="btn pequeno" data-sh="reprovar-refazer" data-id="${esc(sh.id)}" title="Registra o motivo e recria o mesmo vídeo curto (corte e texto iguais), exportando de novo com a correção">Reprovar e refazer</button>` : ''}<button class="btn sutil pequeno" data-sh="reprovar-nao" data-id="${esc(sh.id)}">Voltar</button></div>
      </div>
      <div class="linha-btn">
        ${editavel ? `<button class="btn sutil pequeno" data-sh="salvar" data-id="${esc(sh.id)}">${sh.estado === 'pronto' ? 'Salvar alterações' : 'Salvar'}</button>` : ''}
        ${editavel && sh.estado === 'proposta' ? `<button class="btn pequeno" data-sh="aprovar" data-id="${esc(sh.id)}">Aprovar o texto</button>` : ''}
        ${editavel && ['aprovado', 'revisar'].includes(sh.estado) ? `<button class="btn pequeno" data-sh="gerar" data-id="${esc(sh.id)}"${d.projeto.instalado ? '' : ' disabled'}>${sh.arquivo ? 'Exportar de novo' : 'Exportar o vídeo curto'}</button>` : ''}
        ${sh.estado === 'pronto' && !gerando ? `<button class="btn pequeno" data-sh="assistir" data-id="${esc(sh.id)}">▶ Assistir</button>${sh.noDrive ? `<button class="btn sutil pequeno" data-sh="abrir-drive" data-link="${esc(sh.drive.link)}" data-id="${esc(sh.id)}" title="${esc(sh.drive.pasta)}">✓ no Drive ↗</button>` : `<button class="btn pequeno" data-sh="drive" data-id="${esc(sh.id)}"${d.podeEnviar ? '' : ` disabled title="${esc(d.porQueNaoEnvia)}"`}>Enviar ao Drive${sh.episodio ? ` · ${esc(sh.episodio)}` : ''}</button>`}<button class="btn sutil pequeno" data-sh="pasta" data-id="${esc(sh.id)}">Mostrar na pasta</button><button class="btn sutil pequeno" data-sh="gerar" data-id="${esc(sh.id)}">Exportar de novo</button>` : ''}
        ${editavel && sh.estado !== 'proposta' ? `<button class="btn sutil pequeno" data-sh="motion" data-id="${esc(sh.id)}" title="O agente Motion lê a fala e o vídeo e escreve as animações ligadas ao que é dito. Depois, exporte de novo.">${sh.motion?.length ? 'Refazer o motion' : 'Propor motion'}</button>` : ''}
        ${editavel ? `<button class="btn sutil pequeno sh-btn-reprovar" data-sh="reprovar" data-id="${esc(sh.id)}">Reprovar</button>` : ''}
        <span class="mini sh-salvo"></span>
      </div>
    </div>
  </article>`;
}

function camposDoCartao(card) {
  return {
    gancho: card.querySelector('.sh-in-gancho').value,
    cta: card.querySelector('.sh-in-cta').value,
    // só os letreiros de verdade: a linha do corte (sh-corte) tem o mesmo desenho, mas não é um
    // letreiro. Lê-la como um quebra o Salvar e o Aprovar
    textos: [...card.querySelectorAll('.sh-letreiros .sh-let')].map((l) => ({ de: Number(numeroDigitado(l.querySelector('.sh-de').value)), ate: Number(numeroDigitado(l.querySelector('.sh-ate').value)), texto: l.querySelector('.sh-txt').value, impacto: l.querySelector('.sh-impacto').checked })),
    inicio: card.querySelector('.sh-in-inicio').value,
    fim: numeroDigitado(card.querySelector('.sh-in-fim').value),
  };
}

async function acaoShort(acao, id, botao) {
  const card = botao.closest('.sh-card');
  if (acao === 'salvar' || acao === 'aprovar') {
    if (!(await tentar(() => api.shortEditar({ id, campos: camposDoCartao(card) })))) return;
    if (acao === 'aprovar' && !(await tentar(() => api.shortAprovar({ id })))) return;
  }
  if (acao === 'reprovar' || acao === 'reprovar-nao') { card.querySelector('.sh-reprovar').hidden = acao === 'reprovar-nao'; if (acao === 'reprovar') card.querySelector('.sh-porque').focus(); return; }
  if (acao === 'reprovar-ok' || acao === 'reprovar-refazer') {
    const motivos = [...card.querySelectorAll('.sh-motivos .on')].map((b) => b.dataset.motivo);
    const r = await tentar(() => api.shortReprovar({ id, motivos, texto: card.querySelector('.sh-porque').value, refazer: acao === 'reprovar-refazer' }));
    if (!r) return;
    // o refeito já nasce aprovado: exporta na hora, com a regra corrigida
    if (r.refeito) return exportarShort(r.refeito);
  }
  if (acao === 'motion') {
    const p = api.shortMotion({ id });
    setTimeout(mostrarShorts, 300);
    await tentar(() => p);
    if (estado.tela === 'shorts') mostrarShorts();
    return;
  }
  if (acao === 'refazer') {
    const r = await tentar(() => api.shortRefazer({ id }));
    if (r?.refeito) return exportarShort(r.refeito);
    return;
  }
  if (acao === 'descartar' && !(await tentar(() => api.shortDescartar({ id })))) return;
  if (acao === 'assistir') return abrirPlayer(id);
  if (acao === 'pasta') return tentar(() => api.shortAbrir({ id, pasta: true }));
  if (acao === 'abrir-drive') return tentar(() => api.abrirLink({ link: botao.dataset.link }));
  // o que vai ao Drive vira aprovado: passa antes pela conferência
  if (acao === 'drive') return abrirConferencia(id);
  if (acao === 'gerar') return exportarShort(id);
  if (estado.tela === 'shorts') mostrarShorts();
}

/**
 * O player do Short. O vídeo exportado toca aqui dentro, e a legenda fica ao lado, palavra por
 * palavra: a que está sendo falada acende, a que o whisper ouviu com pouca certeza fica em amarelo, e
 * clicar numa palavra leva o vídeo até ela e abre a correção.
 * J volta 2 s, K pausa e L avança 2 s, como nos editores.
 */
async function abrirPlayer(id) {
  const d = await tentar(() => api.shorts());
  const sh = d?.lista.find((x) => x.id === id);
  if (!sh) return;
  abrirDialogo(`<div class="player-sh">
    <h3>${esc(sh.gancho)} <span class="mini">${esc(sh.formato)}${sh.episodio ? ` · ${esc(sh.episodio)}` : ''}</span></h3>
    <div class="pl-corpo">
      <video id="pl-video" src="${videoDoShort(sh)}" controls playsinline></video>
      <div class="pl-lado"><div class="pl-titulo">Legenda · palavra a palavra</div>${sh.legenda ? LEGENDA_HTML : '<span class="mini">Este vídeo curto está sem legenda.</span>'}</div>
    </div>
    <div class="linha-btn pl-rodape"><span class="mini">J volta · K pausa · L avança</span><span class="pl-espaco"></span>
      <button class="btn sutil pequeno" id="pl-mac">Abrir no player do computador</button><button class="btn sutil pequeno" id="pl-fechar">Fechar</button></div>
  </div>`);
  const video = $('#pl-video');
  if (sh.legenda) ligarLegenda($('.player-sh'), id, video);
  atalhosDeVideo($('#dialogo'), video);
  $('#pl-mac').addEventListener('click', () => tentar(() => api.shortAbrir({ id })));
  $('#pl-fechar').addEventListener('click', () => { video.pause(); fecharDialogo(); });
  $('#dialogo').addEventListener('close', () => video.pause(), { once: true });
}

// ── o estúdio dos Shorts ─────────────────────────────────────────────────
//
// A mesa por estado; o estúdio de um Short: o Cortes à esquerda, o vídeo no meio, à direita só o que a
// camada escolhida tem, e embaixo a linha do tempo do TAKE inteiro, com o aparo que gruda na borda do
// momento; e a conferência antes do Drive, o último olhar, porque o que vai ao Drive vira aprovado.

const REDE_CURTA = { youtube: 'YouTube', tiktok: 'TikTok' };
const VEREDITO = { 'foi bem': ['▲', 'bem'], 'foi mal': ['▼', 'mal'], 'na média': ['·', 'media'], cedo: ['…', 'cedo'], 'sem régua': ['—', 'media'] };

/**
 * O boletim dos reels: cada vídeo curto contra a mediana da própria rede. Aberto por padrão só o
 * resumo; a lista inteira fica num details, para não empurrar a mesa para baixo.
 */
function boletimDosReels(b) {
  // a métrica vem de outro app, pelo desempenho-do-canal.json: sem o arquivo, não há boletim
  if (!b || !b.itens.length) return '';
  const linha = (x) => {
    const [m, cls] = VEREDITO[x.veredito] || ['·', 'media'];
    return `<button class="sh-bol-linha v-${cls}"${x.link ? ` data-yt-link="${esc(x.link)}"` : ''} title="${esc(x.titulo)}">
      <span class="sh-bol-v">${m}</span><span class="sh-bol-rede">${REDE_CURTA[x.rede]}</span><span class="sh-bol-dia">${esc(x.publicadoEm.slice(8, 10))}/${esc(x.publicadoEm.slice(5, 7))}</span>
      <span class="sh-bol-tit">${esc(x.tituloLimpo)}${x.short ? ' <span class="chip">do app</span>' : ''}</span>
      <span class="sh-bol-num">${Number(x.views).toLocaleString('pt-BR')}</span><span class="sh-bol-forca">${x.forca === null ? '—' : `${x.forca.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}×`}</span><span class="sh-bol-eng">${String(x.engajamentoPct).replace('.', ',')}%</span>
    </button>`;
  };
  const c = b.contagem;
  return `<details class="yt-porque sh-boletim"${estado.boletimAberto ? ' open' : ''}>
    <summary>Como os reels foram · <b class="v-bem">▲ ${c['foi bem']} bem</b> · ${c['na média']} na média · <b class="v-mal">▼ ${c['foi mal']} mal</b>${c.cedo ? ` · ${c.cedo} ainda subindo` : ''}</summary>
    <p class="mini">Cada reel contra a mediana da própria rede (YouTube ${b.regua.youtube ?? '—'} · TikTok ${b.regua.tiktok ?? '—'} views, dos que têm 3 dias ou mais). ▲ é 1,5× ou mais, ▼ é 0,6× ou menos. O Cortes, a Pauta e os Títulos leem isto antes de propor.</p>
    <div class="sh-bol-cab"><span></span><span>rede</span><span>dia</span><span>título</span><span>views</span><span>força</span><span>eng.</span></div>
    ${b.itens.map(linha).join('')}
  </details>`;
}

// Os nomes na língua de quem usa, não no vocabulário do código. O terceiro item é a dica da coluna
// VAZIA: um "—" não ensina nada.
// A coluna é a ESTAÇÃO que o núcleo decide (core/hoje.js), a mesma da tela Hoje: com uma regra própria
// aqui, o Short barrado pela privacidade apareceria num lugar em cada tela.
const COLUNAS_MESA = [
  ['Ideias', (x) => x.estacao === 'ideia', 'texto pronto, falta o vídeo', 'Os trechos que a IA sugere aparecem aqui. Use “Fazer vídeos curtos”.'],
  ['Gerando', (x) => x.estacao === 'gerando', '', 'Nada exportando agora.'],
  ['Para revisar', (x) => x.estacao === 'revisar', 'assista, ajuste se quiser e mande ao Drive', 'Nada esperando você.'],
  ['No Drive', (x) => x.estacao === 'enviado', 'O que sobe para o Drive conta como aprovado, e a IA aprende com ele.', 'Nenhum enviado ainda.'],
];

const segundos = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const videoDoShort = (sh) => `short://video/${encodeURIComponent(sh.id)}?v=${encodeURIComponent(sh.geradoEm || '')}`;

/** O cartão da mesa: a capa de verdade (um quadro do próprio vídeo), o gancho e o próximo passo. */
function cartaoMesa(sh, d) {
  const gerando = d.gerando[sh.id];
  // sem os pedaços cortados no meio: a conta é do núcleo
  const dur = Math.round((sh.segundos ?? sh.fim - sh.inicio) * 10) / 10;
  const capa = sh.arquivo && sh.estado !== 'proposta'
    ? `<video class="sh-capa" src="${videoDoShort(sh)}#t=1.5" preload="metadata" muted playsinline></video><span class="sh-capa-dur">${dur} s</span>`
    : `<div class="sh-capa sh-capa-texto"><span>só texto<br>ainda sem vídeo</span></div>`;
  let passo = '';
  if (gerando) passo = `<span class="sh-andando"><i class="pulso"></i>${esc(gerando)}…</span>`;
  else if (sh.estado === 'proposta') passo = `<button class="btn pequeno" data-mini="aprovar" data-id="${esc(sh.id)}">Aprovar o texto</button>`;
  else if (['aprovado', 'revisar'].includes(sh.estado)) passo = `<button class="btn pequeno" data-mini="gerar" data-id="${esc(sh.id)}"${d.projeto.instalado ? '' : ' disabled'}>${sh.arquivo ? 'Exportar de novo' : 'Exportar'} →</button>`;
  else if (sh.estado === 'pronto' && !sh.noDrive) passo = `<button class="btn pequeno" data-mini="conferir" data-id="${esc(sh.id)}">Enviar ao Drive →</button>`;
  else if (sh.noDrive) passo = '<span class="sh-pronto">★ aprovado</span>';
  const linha = sh.estado === 'pronto' ? `${sh.episodio ? nomeEpisodio(sh.episodio) : 'sem episódio'} · ${dur} s` : sh.estado === 'revisar' ? 'barrado pela privacidade: ajuste o trecho' : `${sh.episodio ? `${nomeEpisodio(sh.episodio)} · ` : ''}${dur} s`;
  return `<article class="sh-mini est-${esc(gerando ? 'gerando' : sh.estado)}" data-estudio="${esc(sh.id)}" title="Abrir no estúdio">
    <div class="sh-capa-caixa">${capa}</div>
    <div class="sh-mini-corpo"><b>${esc(sh.gancho)}</b><span class="mini">${linha}</span><div class="sh-mini-acoes">${passo}</div></div>
  </article>`;
}

function mesaDosShorts(d) {
  return `<div class="sh-mesa">${COLUNAS_MESA.map(([titulo, filtro, nota, vazia]) => {
    const lista = d.lista.filter((x) => filtro(x, d));
    return `<section class="sh-col"><div class="sh-col-tit">${titulo} <span>${lista.length}</span></div>${lista.map((sh) => cartaoMesa(sh, d)).join('') || `<div class="sh-col-vazia">${vazia}</div>`}${nota ? `<p class="mini">${nota}</p>` : ''}</section>`;
  }).join('')}</div>`;
}

function ligarMesa(caixa) {
  caixa.querySelectorAll('.sh-mini').forEach((c) => c.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    abrirEstudio(c.dataset.estudio);
  }));
  caixa.querySelectorAll('[data-mini]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.id;
    if (b.dataset.mini === 'aprovar') { if (await tentar(() => api.shortAprovar({ id }))) mostrarShorts(); }
    if (b.dataset.mini === 'gerar') exportarShort(id);
    if (b.dataset.mini === 'conferir') abrirConferencia(id);
  }));
}

/** A altura do estúdio: até o pé da janela, menos a barra de aprovar, que cobriria a linha do tempo. */
function caberEstudio() {
  const est = document.querySelector('.est');
  if (!est) return;
  const barra = $('#barra-acao');
  // offsetTop, e não getBoundingClientRect: a barra entra deslizando, e a medida pegaria o meio do caminho
  const pe = barra && barra.offsetHeight ? window.innerHeight - barra.offsetTop + 10 : 14;
  est.style.height = `${Math.max(520, window.innerHeight - est.getBoundingClientRect().top - pe)}px`;
}

function abrirEstudio(id) {
  estado.estudioShort = id;
  estado.estudioAssinatura = null;
  estado.estudioPonto = null;
  estado.estudioTrecho = null;
  mostrarShorts();
}

/**
 * O tempo do Short ↔ o tempo do take, pelas partes do corte. Quem decide as partes é o núcleo
 * (`shorts.partesDoCorte`, que vem pronto em `linhaDoTempo`); aqui é só a régua para DESENHAR e para
 * levar o vídeo ao ponto: a janela não alcança o núcleo.
 */
function tempoNoTake(partes, t) {
  let antes = 0;
  for (const [a, b] of partes) {
    if (t <= antes + (b - a) + 1e-9) return a + (t - antes);
    antes += b - a;
  }
  return partes.length ? partes.at(-1)[1] : 0;
}
function tempoNoShort(partes, t) {
  let antes = 0;
  for (const [a, b] of partes) {
    if (t >= a - 1e-9 && t <= b + 1e-9) return antes + (t - a);
    antes += b - a;
  }
  return null;
}
const um = (v) => Math.round(v * 10) / 10;

/**
 * O que toca no meio do estúdio quando é a prévia: o Player do Remotion num iframe (short://previa),
 * com a cara de um <video> (currentTime, paused, play/pause e os eventos), para a linha do tempo, a
 * legenda e os atalhos não precisarem saber qual dos dois está tocando.
 */
function tocadorDaPrevia(iframe, props) {
  const alvo = new EventTarget();
  let t = 0;
  let tocando = false;
  const mandar = (m) => iframe.contentWindow?.postMessage(m, '*');
  const avisar = (nome, extra) => alvo.dispatchEvent(Object.assign(new Event(nome), extra || {}));
  const ouvir = (e) => {
    if (!iframe.isConnected) return window.removeEventListener('message', ouvir);
    if (e.source !== iframe.contentWindow) return;
    const m = e.data || {};
    if (m.tipo === 'pronto') { mandar({ tipo: 'props', props }); avisar('loadedmetadata'); }
    if (m.tipo === 'tempo') {
      const era = tocando;
      t = Number(m.t) || 0;
      tocando = !!m.tocando;
      if (tocando && !era) avisar('play');
      if (!tocando) avisar('seeked');
      avisar('timeupdate');
    }
    if (m.tipo === 'tecla') avisar('tecla', { tecla: m });
  };
  window.addEventListener('message', ouvir);
  return {
    previa: true,
    get currentTime() { return t; },
    set currentTime(v) { t = Math.max(0, Math.min(props.fim, Number(v) || 0)); mandar({ tipo: 'ir', t }); avisar('seeked'); },
    get paused() { return !tocando; },
    get duration() { return props.fim; },
    play() { mandar({ tipo: 'tocar' }); },
    pause() { mandar({ tipo: 'pausar' }); },
    addEventListener: (n, f, o) => alvo.addEventListener(n, f, o),
    trocarProps(p) { props = p; mandar({ tipo: 'props', props: p }); },
  };
}

/**
 * A legenda palavra por palavra, ligada ao que toca: a falada acende, a duvidosa fica em amarelo,
 * clicar leva até ela e abre a edição. Serve ao estúdio e ao player avulso. Além de corrigir, apaga e
 * insere palavra; sem a legenda deste corte, oferece fazer.
 * `paraVideo`/`doVideo` traduzem o tempo da legenda (o corte de agora) para o do vídeo na tela.
 */
async function ligarLegenda(raiz, id, video, { paraVideo = (t) => t, doVideo = (t) => t, aoMudar = () => {} } = {}) {
  const caixa = raiz.querySelector('.pl-palavras');
  const editor = raiz.querySelector('.pl-editar');
  const campo = raiz.querySelector('.pl-novo');
  const sempre = raiz.querySelector('.pl-sempre');
  const aviso = raiz.querySelector('.pl-aviso');
  const rotulo = raiz.querySelector('.pl-modo');
  let palavras = [];
  let escolhida = null;
  let modo = 'corrigir';
  const abrir = (m) => {
    modo = m;
    editor.hidden = false;
    rotulo.textContent = m === 'inserir' ? `Palavra nova ${escolhida ? `depois de "${escolhida.texto}"` : 'no começo'}` : `Corrigir "${escolhida.texto}"`;
    raiz.querySelector('.pl-salvar').textContent = m === 'inserir' ? 'Inserir' : 'Corrigir';
    raiz.querySelector('.pl-apagar').hidden = m === 'inserir';
    raiz.querySelector('.pl-depois').hidden = m === 'inserir';
    sempre.closest('label').hidden = m === 'inserir';
    campo.value = m === 'inserir' ? '' : escolhida.texto;
    // palavra com maiúscula fora do começo costuma ser nome: já sugere guardar para as próximas
    sempre.checked = m === 'corrigir' && /^[^\p{L}]*\p{Lu}/u.test(escolhida.texto) && escolhida.i > 0;
    campo.focus();
    campo.select();
  };
  const desenhar = (l) => {
    palavras = l.palavras;
    aoMudar(l);
    if (l.falta) {
      caixa.innerHTML = `<div class="frase atencao pl-falta"><div><b>A legenda deste corte ainda não foi feita.</b> O app traz o trecho do Drive e o whisper transcreve (1 a 3 minutos), sem exportar.</div><button class="btn pequeno pl-fazer">Fazer a legenda agora</button></div>`;
      caixa.querySelector('.pl-fazer').addEventListener('click', async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'fazendo…';
        const p = api.shortLegendaFazer({ id });
        setTimeout(mostrarShorts, 300);
        await tentar(() => p);
        estado.estudioAssinatura = null;
        mostrarShorts();
      });
      raiz.querySelector('.pl-comeco').hidden = true;
      aviso.innerHTML = '';
      return;
    }
    raiz.querySelector('.pl-comeco').hidden = false;
    caixa.innerHTML = palavras.map((p) => `<button class="pl-palavra${p.duvida ? ' duvida' : ''}" data-i="${p.i}" title="${p.de.toFixed(1)} s${p.duvida ? ` · ${Math.round(p.certeza * 100)}% de certeza` : ''}">${esc(p.texto)}</button>`).join(' ') || '<span class="mini">Nenhuma palavra: o trecho não tem fala.</span>';
    aviso.innerHTML = '';
    caixa.querySelectorAll('.pl-palavra').forEach((b) => b.addEventListener('click', () => {
      escolhida = palavras[Number(b.dataset.i)];
      const tv = paraVideo(escolhida.de);
      if (video && tv !== null) { video.currentTime = tv + 0.01; video.pause(); }
      abrir('corrigir');
    }));
  };
  const fechar = () => { editor.hidden = true; escolhida = null; };
  const salvar = async () => {
    if (modo === 'corrigir' && !escolhida) return;
    const l = await tentar(() => (modo === 'inserir'
      ? api.shortInserirPalavra({ id, depois: escolhida ? escolhida.i : -1, texto: campo.value })
      : api.shortCorrigirPalavra({ id, i: escolhida.i, novo: campo.value, sempre: sempre.checked })));
    if (!l) return;
    fechar();
    estado.estudioAssinatura = null;
    desenhar(l);
  };
  raiz.querySelector('.pl-salvar').addEventListener('click', salvar);
  raiz.querySelector('.pl-cancelar').addEventListener('click', fechar);
  raiz.querySelector('.pl-depois').addEventListener('click', () => abrir('inserir'));
  raiz.querySelector('.pl-comeco').addEventListener('click', () => { escolhida = null; abrir('inserir'); });
  raiz.querySelector('.pl-apagar').addEventListener('click', async () => {
    if (!escolhida) return;
    const l = await tentar(() => api.shortApagarPalavra({ id, i: escolhida.i }));
    if (!l) return;
    fechar();
    estado.estudioAssinatura = null;
    desenhar(l);
  });
  campo.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); salvar(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
  });
  const l = await api.shortLegenda({ id }).catch((e) => { caixa.innerHTML = `<span class="mini">${esc(semPrefixoIpc(e.message))}</span>`; return null; });
  if (l) desenhar(l);
  // a palavra falada acende: a cada quadro enquanto toca, e no lugar certo ao arrastar a barra
  if (!video) return;
  let ultima = null;
  const acender = () => {
    if (!caixa.isConnected) return;
    const t = doVideo(video.currentTime);
    const p = t === null ? null : palavras.find((x) => t >= x.de && t < x.ate);
    if (p?.i !== ultima) {
      caixa.querySelector('.agora')?.classList.remove('agora');
      if (p) {
        const b = caixa.querySelector(`[data-i="${p.i}"]`);
        b?.classList.add('agora');
        b?.scrollIntoView({ block: 'nearest' });
      }
      ultima = p?.i ?? null;
    }
    if (!video.paused) requestAnimationFrame(acender);
  };
  video.addEventListener('play', () => requestAnimationFrame(acender));
  video.addEventListener('seeked', acender);
}

const LEGENDA_HTML = `<div class="pl-aviso"></div>
  <div class="pl-palavras"><span class="mini">carregando…</span></div>
  <div class="pl-editar" hidden>
    <div class="mini pl-modo"></div>
    <input class="pl-novo" autocomplete="off" spellcheck="false">
    <label class="mini"><input type="checkbox" class="pl-sempre"> guardar para as próximas transcrições (nome, marca, gíria)</label>
    <div class="linha-btn"><button class="btn pequeno pl-salvar">Corrigir</button><button class="btn sutil pequeno pl-apagar" title="O whisper ouviu o que não foi dito">Apagar</button><button class="btn sutil pequeno pl-depois" title="Uma palavra que o whisper não ouviu, logo depois desta">+ palavra depois</button><button class="btn sutil pequeno pl-cancelar">Cancelar</button></div>
  </div>
  <p class="mini">Clique numa palavra para ir até ela e corrigir, apagar ou pôr outra depois. Em amarelo, as que o whisper ouviu com pouca certeza. <button class="link pl-comeco" hidden>+ palavra no começo</button></p>`;

const semPrefixoIpc = (m) => String(m).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** J volta 2 s, K pausa, L avança 2 s, como nos editores (o player avulso). */
function atalhosDeVideo(raiz, video) {
  raiz.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA'].includes(e.target.tagName) || !video) return;
    const k = e.key.toLowerCase();
    if (k === 'k') { e.preventDefault(); video.paused ? video.play() : video.pause(); }
    if (k === 'j') video.currentTime = Math.max(0, video.currentTime - 2);
    if (k === 'l') video.currentTime = Math.min(video.duration || 0, video.currentTime + 2);
  });
}

/**
 * A janela da linha do tempo. Num take de 17 min, um corte de 50 s seria um fio: por isso ela abre com
 * zoom no corte (com folga dos dois lados) e um botão mostra o take inteiro. A régua escolhe o passo
 * das marcas pela largura da janela.
 */
function janelaDoTempo(l) {
  const total = Math.max(l.take.segundos || 0, l.corte.fim);
  if (estado.estudioZoom === 'take') return { de: 0, ate: total, total };
  const folga = Math.max(4, (l.corte.fim - l.corte.inicio) * 0.15);
  return { de: Math.max(0, l.corte.inicio - folga), ate: Math.min(total, l.corte.fim + folga), total };
}
const PASSOS_DA_REGUA = [1, 2, 5, 10, 15, 30, 60, 120, 300];
const relogio = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : String(Math.round(t)));

function linhaDoTempoHtml(l) {
  const j = janelaDoTempo(l);
  const span = j.ate - j.de;
  const pc = (t) => ((Math.max(j.de, Math.min(j.ate, t)) - j.de) / span) * 100;
  const visivel = (de, ate) => ate > j.de && de < j.ate;
  const noTake = (t) => tempoNoTake(l.corte.partes, t);
  // a censura foi achada no vídeo EXPORTADO: o tempo dela é o do corte de lá
  const noTakeExportado = (t) => tempoNoTake(l.exportado?.partes || l.corte.partes, t);
  const caixa = (de, ate, classe, texto, titulo = texto, extra = '') => (visivel(de, ate) ? `<div class="${classe}" style="left:${pc(de)}%;width:${Math.max(0.4, pc(ate) - pc(de))}%" title="${esc(titulo)}"${extra}>${esc(texto)}</div>` : '');
  const passo = PASSOS_DA_REGUA.find((p) => span / p <= 12) || 600;
  const marcas = [];
  for (let t = Math.ceil(j.de / passo) * passo; t <= j.ate; t += passo) marcas.push(`<span class="et-marca" style="left:${pc(t)}%">${relogio(t)}</span>`);
  const dur = l.corte.segundos;
  const linha = (rotulo, conteudo, ir = '') => `<div class="et-linha"><div class="et-rot">${rotulo}</div><div class="et-pista${ir ? ' et-vai' : ''}">${conteudo}<i class="et-cabeca"></i></div></div>`;
  const removidos = l.corte.removidos.map((r, i) => (visivel(r.de, r.ate) ? `<div class="et-removido" style="left:${pc(r.de)}%;width:${pc(r.ate) - pc(r.de)}%" title="Cortado fora: ${r.de}–${r.ate} s do take"><button data-restaurar="${i}" title="Devolver este pedaço">↺</button></div>` : '')).join('');
  return `<div class="et" data-de="${j.de}" data-ate="${j.ate}" data-total="${j.total}">
    <div class="et-linha et-regua-linha"><div class="et-rot et-zoom"><button class="link" data-zoom="${estado.estudioZoom === 'take' ? 'corte' : 'take'}">${estado.estudioZoom === 'take' ? 'zoom no corte' : `take inteiro (${relogio(j.total)})`}</button></div><div class="et-pista et-regua" title="Clique para ir ao ponto · arraste para marcar um trecho (ou I e O)">${marcas.join('')}<i class="et-sel" hidden></i><i class="et-cabeca"></i></div></div>
    <div class="et-acoes" hidden><span class="et-acoes-txt"></span><button class="btn pequeno" data-sel="cortar">✂ Cortar fora <span class="mini">⌫</span></button><button class="btn sutil pequeno" data-sel="pedido">Usar no pedido</button><button class="btn sutil pequeno" data-sel="fechar">✕ <span class="mini">Esc</span></button></div>
    ${linha('Take', `${l.momentos.map((m) => caixa(m.de, m.ate, 'et-momento', `${m.de}–${m.ate} · ${m.o_que || ''}`)).join('')}
      <div class="et-corte" style="left:${pc(l.corte.inicio)}%;width:${pc(l.corte.fim) - pc(l.corte.inicio)}%"><i class="et-alca" data-alca="inicio" title="Arraste para aparar o começo"></i><i class="et-alca" data-alca="fim" title="Arraste para aparar o fim (pode passar da borda: a janela acompanha)"></i></div>${removidos}`)}
    ${linha('Textos', `${l.gancho ? caixa(noTake(0), noTake(Math.min(2.5, dur)), 'et-item et-gancho', l.gancho, `gancho: ${l.gancho}`, ' data-ir="texto" data-foco="gancho"') : ''}${l.textos.map((t, i) => caixa(noTake(t.de), noTake(t.ate), `et-item${t.impacto ? ' et-impacto' : ''}`, t.texto, `${t.de}–${t.ate} s · ${t.texto}`, ` data-ir="texto" data-foco="${i}"`)).join('')}`, 'texto')}
    ${linha('Legenda', l.legenda ? l.corte.partes.map(([a, b]) => caixa(a, b, 'et-item et-legenda', 'legenda', 'clique para ver e corrigir a legenda', ' data-ir="legenda"')).join('') : caixa(l.corte.inicio, l.corte.fim, 'et-item et-sem', 'sem legenda · clique para ligar', 'sem legenda', ' data-ir="legenda"'), 'legenda')}
    ${linha('Motion', l.motion.map((m, i) => caixa(noTake(m.de), noTake(m.ate), 'et-item et-motion', MOTION_NOME[m.tipo] || m.tipo, `${m.de}–${m.ate} s · ${MOTION_NOME[m.tipo] || m.tipo}${m.frase ? ` · "${m.frase}"` : ''}`, ` data-ir="motion" data-foco="${i}"`)).join('') || '<span class="et-vazio">nenhuma peça · marque um trecho e peça ✦ motion</span>', 'motion')}
    ${linha('Censuras', l.censuras.map((c) => caixa(noTakeExportado(c.de), noTakeExportado(c.ate), 'et-item et-censura', c.o_que || 'dado', c.o_que || 'dado', ' data-ir="censuras"')).join(''), 'censuras')}
  </div>`;
}

/**
 * Liga a linha do tempo. Devolve o que os atalhos usam: marcar entrada/saída no ponto que toca, cortar
 * o trecho marcado e limpar a marca.
 */
function ligarLinhaDoTempo(raiz, sh, video, l, partesVideo) {
  const et = raiz.querySelector('.et');
  if (!et) return {};
  const id = sh.id;
  const de0 = Number(et.dataset.de);
  const ate0 = Number(et.dataset.ate);
  const total = Number(et.dataset.total);
  const span = ate0 - de0;
  const { inicio, fim } = l.corte;
  const doVideo = partesVideo;
  const bordas = l.momentos.flatMap((m) => [m.de, m.ate]);
  // a alça pode passar da borda da janela (para alongar além do zoom); o resto fica dentro dela
  const tempoNo = (pista, x, { solto = false } = {}) => {
    const r = pista.getBoundingClientRect();
    const t = de0 + ((x - r.left) / r.width) * span;
    return solto ? Math.max(0, Math.min(total, t)) : Math.max(de0, Math.min(ate0, t));
  };
  const pc = (t) => ((t - de0) / span) * 100;
  const ima = (t) => {
    const perto = bordas.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), Infinity);
    return Math.abs(perto - t) <= Math.max(0.8, span / 120) ? perto : Math.round(t * 10) / 10;
  };
  const irNoTake = (t) => {
    const v = tempoNoShort(doVideo, t);
    if (video && v !== null) video.currentTime = v;
    return v !== null;
  };
  const redesenhar = () => { estado.estudioAssinatura = null; mostrarShorts(); };
  et.querySelector('[data-zoom]')?.addEventListener('click', (e) => { estado.estudioZoom = e.target.dataset.zoom; redesenhar(); });
  // a cabeça de leitura: o tempo do vídeo no tempo do take
  const cabecas = et.querySelectorAll('.et-cabeca');
  const mover = () => {
    if (!et.isConnected || !video) return;
    const tk = tempoNoTake(doVideo, video.currentTime);
    const pos = pc(tk);
    cabecas.forEach((c) => { c.style.left = `${Math.max(0, Math.min(100, pos))}%`; c.hidden = pos < 0 || pos > 100; });
    if (!video.paused) requestAnimationFrame(mover);
  };
  if (video) {
    video.addEventListener('play', () => requestAnimationFrame(mover));
    video.addEventListener('seeked', mover);
    video.addEventListener('timeupdate', mover);
    video.addEventListener('loadedmetadata', mover);
  }
  // as alças: arrastar mostra onde vai grudar; soltar apara
  const corte = et.querySelector('.et-corte');
  et.querySelectorAll('.et-alca').forEach((alca) => alca.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const pista = alca.closest('.et-pista');
    let t = alca.dataset.alca === 'inicio' ? inicio : fim;
    alca.setPointerCapture(e.pointerId);
    const andar = (ev) => {
      t = ima(tempoNo(pista, ev.clientX, { solto: true }));
      const [a, b] = alca.dataset.alca === 'inicio' ? [t, fim] : [inicio, t];
      corte.style.left = `${Math.max(0, pc(a))}%`;
      corte.style.width = `${Math.min(100, pc(b)) - Math.max(0, pc(a))}%`;
      corte.dataset.dica = `${a.toFixed(1)}–${b.toFixed(1)} s · ${(b - a).toFixed(1)} s`;
    };
    const soltar = async () => {
      alca.removeEventListener('pointermove', andar);
      if (t === (alca.dataset.alca === 'inicio' ? inicio : fim)) return;
      const avisos = await tentar(() => api.shortAparar({ id, [alca.dataset.alca]: t }));
      if (avisos?.length) erro(avisos.join(' · '));
      redesenhar();
    };
    alca.addEventListener('pointermove', andar);
    alca.addEventListener('pointerup', soltar, { once: true });
  }));
  // devolver um pedaço cortado
  et.querySelectorAll('[data-restaurar]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const avisos = await tentar(() => api.shortRestaurar({ id, i: Number(b.dataset.restaurar) }));
    if (!avisos) return;
    if (avisos.length) erro(avisos.join(' · '));
    redesenhar();
  }));
  // clicar num item leva o vídeo até ele e abre a aba onde ele se edita
  et.querySelectorAll('.et-pista [data-ir]').forEach((item) => item.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = item.getBoundingClientRect();
    irNoTake(tempoNo(item.closest('.et-pista'), r.left + 1));
    estado.estudioAba = item.dataset.ir;
    estado.estudioFoco = item.dataset.foco ?? null;
    redesenhar();
  }));
  // clicar no vazio de uma pista leva o vídeo àquele ponto
  et.querySelectorAll('.et-pista:not(.et-regua)').forEach((p) => p.addEventListener('click', (e) => {
    if (!video || e.target.closest('.et-alca, [data-ir], [data-restaurar]')) return;
    if (!irNoTake(tempoNo(p, e.clientX))) erro('Esse ponto está fora do vídeo que toca.');
  }));
  // a régua: clique leva o vídeo ao ponto; arraste marca um trecho (segundos do take)
  const regua = et.querySelector('.et-regua');
  const sel = regua.querySelector('.et-sel');
  const acoes = et.querySelector('.et-acoes');
  let marcado = null;
  const desenharSel = (a, b) => {
    sel.hidden = false;
    sel.style.left = `${pc(Math.min(a, b))}%`;
    sel.style.width = `${(Math.abs(b - a) / span) * 100}%`;
  };
  const fecharSel = () => { sel.hidden = true; acoes.hidden = true; marcado = null; };
  const marcar = (a, b) => {
    const de = um(Math.max(inicio, Math.min(a, b)));
    const ate = um(Math.min(fim, Math.max(a, b)));
    if (ate - de < 0.3) { fecharSel(); erro('Marque um trecho dentro do corte (a moldura azul).'); return; }
    marcado = { de, ate };
    desenharSel(de, ate);
    acoes.hidden = false;
    acoes.querySelector('.et-acoes-txt').textContent = `${de}–${ate} s do take · ${um(ate - de)} s`;
  };
  regua.addEventListener('pointerdown', (e) => {
    const a = tempoNo(regua, e.clientX);
    regua.setPointerCapture(e.pointerId);
    const andar = (ev) => desenharSel(a, tempoNo(regua, ev.clientX));
    regua.addEventListener('pointermove', andar);
    regua.addEventListener('pointerup', (ev) => {
      regua.removeEventListener('pointermove', andar);
      const b = tempoNo(regua, ev.clientX);
      if (Math.abs(b - a) < span / 300 + 0.05) { fecharSel(); irNoTake(a); return; }
      marcar(a, b);
    }, { once: true });
  });
  const cortar = async () => {
    if (!marcado) return false;
    const avisos = await tentar(() => api.shortRemover({ id, ...marcado }));
    if (!avisos) return true;
    if (avisos.length) erro(avisos.join(' · '));
    redesenhar();
    return true;
  };
  acoes.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sel === 'fechar' || !marcado) return fecharSel();
    if (b.dataset.sel === 'cortar') return cortar();
    // o pedido fala em segundos do Short (os da fala e dos letreiros)
    const de = tempoNoShort(l.corte.partes, marcado.de) ?? 0;
    const ate = tempoNoShort(l.corte.partes, marcado.ate) ?? l.corte.segundos;
    estado.estudioTrecho = { de: um(de), ate: um(ate) };
    desenharAlvo(raiz);
    acoes.hidden = true;
    raiz.querySelector('#est-pedido')?.focus();
  }));
  // I e O: a entrada e a saída no ponto que está tocando, como nos editores
  let entrada = null;
  const agoraNoTake = () => (video ? tempoNoTake(doVideo, video.currentTime) : inicio);
  return {
    entrada: () => { entrada = agoraNoTake(); desenharSel(entrada, entrada + span / 400); acoes.hidden = true; marcado = null; },
    saida: () => { const s = agoraNoTake(); marcar(entrada ?? inicio, s); },
    cortar,
    limpar: () => { entrada = null; fecharSel(); },
    temMarca: () => !!marcado,
  };
}

/** O alvo do pedido: o ponto clicado no vídeo e o trecho marcado na régua (segundos do Short). */
function desenharAlvo(raiz) {
  const alvo = raiz.querySelector('#est-alvo');
  if (!alvo) return;
  const p = estado.estudioPonto;
  const t = estado.estudioTrecho;
  alvo.innerHTML = `${p ? `<span class="yt-chip">① ${segundos(p.t)} · no vídeo <button data-tirar="ponto">✕</button></span>` : ''}${t ? `<span class="yt-chip">trecho ${t.de}–${t.ate} s <button data-tirar="trecho">✕</button></span>` : ''}`;
  alvo.querySelectorAll('[data-tirar]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.tirar === 'ponto') { estado.estudioPonto = null; raiz.querySelector('#est-ponto').hidden = true; } else { estado.estudioTrecho = null; }
    desenharAlvo(raiz);
  }));
}

const ABAS_ESTUDIO = [['legenda', 'Legenda'], ['texto', 'Texto'], ['motion', 'Motion'], ['censuras', 'Censuras']];
const SUGESTOES_CORTES = ['Terminar no fim da fala', 'Tirar as pausas e as gaguejadas', 'Gancho mais forte', 'Encurtar para 30 s', 'Letreiro mais curto'];
const ATALHOS = 'espaço toca · ←→ 0,1 s (⇧ 1 s) · J K L · I O marcam · ⌫ corta · ⌘Z desfaz';

async function mostrarEstudio(d, caixa) {
  const sh = d.lista.find((x) => x.id === estado.estudioShort);
  const gerando = d.gerando[sh.id];
  // a mesa se atualiza sozinha a cada 3 s enquanto algo trabalha; o estúdio só redesenha se ESTE
  // Short mudou, senão o vídeo voltaria ao começo e o pedido digitado sumiria
  const assinatura = JSON.stringify([sh, gerando || null]);
  if (assinatura === estado.estudioAssinatura && caixa.querySelector('.est')) return;
  estado.estudioAssinatura = assinatura;
  const anterior = estado.estudioTocador;
  const tempoAntes = anterior && caixa.querySelector('.est') ? anterior.currentTime : 0;
  const pedidoAntes = caixa.querySelector('#est-pedido')?.value || '';
  const l = await tentar(() => api.shortTempo({ id: sh.id }));
  if (!l) return;
  const temVideo = !!sh.arquivo && sh.estado !== 'proposta';
  // a prévia é o mesmo componente do render tocando no Player do Remotion; a 1ª vez monta o pacote
  const pv = sh.estado !== 'proposta' ? await api.shortPreviaPlayer({ id: sh.id }).catch((e) => ({ pronta: false, erro: semPrefixoIpc(e.message) })) : null;
  const modo = estado.estudioModo === 'exportado' && temVideo ? 'exportado' : pv?.pronta ? 'previa' : temVideo ? 'exportado' : 'nenhum';
  const chaveCorte = JSON.stringify([sh.id, l.corte.partes]);
  // corte sem trecho no computador: traz do Drive sozinho, uma vez por corte
  if (pv && !pv.pronta && !pv.erro && !gerando && estado.previaPedida !== chaveCorte) {
    estado.previaPedida = chaveCorte;
    const p = api.shortPreparar({ id: sh.id });
    setTimeout(mostrarShorts, 300);
    p.then(() => { estado.estudioAssinatura = null; if (estado.estudioShort === sh.id) mostrarShorts(); }).catch(() => {});
  }
  const aba = estado.estudioAba && ABAS_ESTUDIO.some(([k]) => k === estado.estudioAba) ? estado.estudioAba : sh.legenda ? 'legenda' : 'texto';
  estado.estudioAba = aba;
  const foco = estado.estudioFoco ?? null;
  estado.estudioFoco = null;
  const conversa = sh.conversa || [];
  const ocupado = !!gerando;
  const quem = { cortes: 'Cortes', motion: 'Motion', voce: 'Você' };
  const velho = modo === 'exportado' && l.videoVelho;
  const preparando = gerando && gerando.startsWith('Prévia');
  const noDrive = !!sh.drive?.id;
  const enviarHtml = sh.estado === 'proposta' ? '<button class="btn pequeno" data-est="aprovar">Aprovar o texto</button>'
    : sh.noDrive ? '<span class="sh-pronto">✓ o Drive tem esta versão</span>'
      : `<button class="btn pequeno" data-est="enviar"${ocupado || !d.projeto.instalado || !d.podeEnviar ? ` disabled title="${!d.podeEnviar ? esc(d.porQueNaoEnvia) : 'espere terminar'}"` : ''}>${noDrive ? 'Salvar e trocar no Drive' : 'Salvar e enviar ao Drive'}</button>`;
  // o estúdio fica com a tela toda: o título e as abas se recolhem; o "← Mesa" traz de volta
  $('#tela-shorts')?.classList.add('foco-estudio');
  caixa.innerHTML = `<div class="est" tabindex="-1">
    ${passosDaRevisao(sh, gerando)}
    <div class="est-topo">
      <button class="btn sutil pequeno" id="est-voltar">${estado.voltarPara === 'hoje' ? '← Hoje' : '← Mesa'}</button>
      <h3>${esc(sh.gancho)}</h3>
      <span class="mini">${sh.formato === 'Letreiros' ? 'Letreiros' : 'Corte'} · ${sh.episodio ? `${esc(sh.episodio)} · ` : ''}${um(l.corte.segundos)} s · ${gerando ? `<i class="pulso"></i> ${esc(gerando)}…` : esc(ESTADO_SHORT[sh.estado] || sh.estado)}</span>
      <span class="pl-espaco"></span>
      <button class="btn sutil pequeno" data-est="desfazer"${sh.passos && !ocupado ? '' : ' disabled'} title="Desfaz a última mudança (⌘Z)">↶ Desfazer</button>
      ${sh.estado === 'pronto' && !gerando ? '<button class="btn sutil pequeno" data-est="conferir" title="Um quadro a cada 2,5 s e as regras, antes de enviar">Conferir quadros</button>' : ''}
      ${noDrive ? '<button class="btn sutil pequeno" data-est="abrir-drive">Drive ↗</button>' : ''}
      ${sh.estado !== 'proposta' ? `<button class="btn sutil pequeno" data-est="gerar"${ocupado || !d.projeto.instalado ? ' disabled' : ''} title="Gera o MP4 sem enviar">Só exportar</button>` : ''}
      ${enviarHtml}
    </div>
    ${faixaDeFalha(d.falhas, `short:${sh.id}`, 'A exportação')}
    ${l.avisos.length ? `<div class="frase atencao est-avisos">${l.avisos.map(esc).join(' · ')}</div>` : ''}
    <div class="est-corpo">
      <aside class="est-cortes">
        <div class="est-tit">Pedir · Cortes e Motion</div>
        <div class="est-conversa" id="est-conversa">${conversa.length ? conversa.map((c) => `<div class="est-msg ${esc(c.quem)}"><b>${quem[c.quem] || esc(c.quem)}${c.ponto ? ` · no ponto ① (${segundos(c.ponto.t)})` : ''}${c.trecho ? ` · trecho ${c.trecho.de}–${c.trecho.ate} s` : ''}</b>${esc(c.texto)}</div>`).join('') : '<div class="mini">Peça com as suas palavras. Para mostrar onde, aponte no vídeo ou marque um trecho na régua.<br><br><b>Cortes</b>: corte, gancho, letreiros, tirar pedaços.<br><b>✦ Motion</b>: uma animação no ponto ou no trecho marcado.</div>'}</div>
        <div class="est-chips">${SUGESTOES_CORTES.map((x) => `<button class="yt-chip" data-sugestao="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        <div id="est-alvo" class="est-alvo"></div>
        <textarea id="est-pedido" rows="2" placeholder="O que mudar? Ex.: tira a parte em que eu gaguejo · põe o cartão do perfil aqui">${esc(pedidoAntes)}</textarea>
        <div class="linha-btn est-pedir">
          <button class="btn sutil pequeno" id="est-apontar"${modo === 'nenhum' ? ' disabled' : ''}>Apontar</button>
          <span class="pl-espaco"></span>
          <button class="btn sutil pequeno" id="est-motion"${ocupado || sh.estado === 'proposta' ? ' disabled' : ''} title="O agente Motion põe uma peça no ponto ou no trecho marcado; as outras ficam">✦ Motion</button>
          <button class="btn pequeno" id="est-enviar"${ocupado ? ' disabled' : ''}>Pedir ao Cortes</button>
        </div>
      </aside>
      <div class="est-meio">
        <div class="est-video-caixa">
          ${modo === 'previa' ? `<iframe id="est-previa" src="short://previa/index.html?v=${pv.versao}" title="Prévia do vídeo curto"></iframe>` : modo === 'exportado' ? `<video id="est-video" src="${videoDoShort(sh)}" controls playsinline></video>` : `<div class="est-sem-video">${preparando ? `<span><i class="pulso"></i> preparando a prévia<br><span class="mini">${esc(gerando.replace(/^Prévia: /, ''))}…</span></span>` : pv?.erro ? `<span class="mini">${esc(pv.erro)}</span>` : sh.estado === 'proposta' ? 'só texto<br><span class="mini">aprove o texto para ver a prévia</span>' : 'sem prévia ainda'}</div>`}
          <div class="est-mira" hidden></div>
          <i class="est-ponto" id="est-ponto" hidden>1</i>
        </div>
        <div class="est-modos">
          ${pv?.pronta ? `<button class="yt-aba${modo === 'previa' ? ' on' : ''}" data-modo="previa" title="O vídeo curto como vai sair, desenhado na hora pelo mesmo código do render">Prévia</button>` : ''}${temVideo ? `<button class="yt-aba${modo === 'exportado' ? ' on' : ''}" data-modo="exportado" title="O MP4 da última exportação">Exportado</button>` : ''}
          ${modo === 'previa' && !pv.conferido ? '<span class="mini" title="O borrão aparece na prévia depois que a privacidade confere aquele segundo do take (na 1ª exportação)">borrão: confere na exportação</span>' : ''}
          ${velho ? '<span class="mini est-velho-mini">vídeo de antes das mudanças</span>' : ''}
        </div>
      </div>
      <aside class="est-painel">
        <div class="est-abas">${ABAS_ESTUDIO.map(([k, rot]) => `<button class="yt-aba${k === aba ? ' on' : ''}" data-est-aba="${k}">${rot}${k === 'censuras' && sh.censuras?.length ? ` · ${sh.censuras.length}` : ''}${k === 'motion' && sh.motion?.length ? ` · ${sh.motion.length}` : ''}</button>`).join('')}</div>
        <div class="est-aba-corpo" id="est-aba"></div>
      </aside>
    </div>
    <div class="est-tempo">${linhaDoTempoHtml(l)}<div class="mini et-atalhos">${ATALHOS}</div></div>
  </div>`;

  const raiz = caixa.querySelector('.est');
  // a tela inteira cabe na janela, sem rolar: o estúdio ocupa do ponto onde começa até o pé da janela,
  // e o vídeo encolhe ou cresce com ela
  caberEstudio();
  if (!estado.estudioCaberLigado) { estado.estudioCaberLigado = true; window.addEventListener('resize', caberEstudio); }

  const iframe = raiz.querySelector('#est-previa');
  const elVideo = raiz.querySelector('#est-video');
  const video = iframe ? tocadorDaPrevia(iframe, pv.props) : elVideo;
  estado.estudioTocador = video;
  if (video && tempoAntes) video.addEventListener('loadedmetadata', () => (video.currentTime = Math.min(tempoAntes, video.duration || 0)), { once: true });
  // o tempo do Short de agora ↔ o tempo do que toca (a prévia é o corte de agora; o exportado, o de lá)
  const partesVideo = modo === 'previa' ? l.corte.partes : l.exportado?.partes || l.corte.partes;
  const paraVideo = (t) => tempoNoShort(partesVideo, tempoNoTake(l.corte.partes, t));
  const doVideo = (t) => tempoNoShort(l.corte.partes, tempoNoTake(partesVideo, t));
  const redesenhar = () => { estado.estudioAssinatura = null; mostrarShorts(); };
  $('#est-voltar').addEventListener('click', () => {
    estado.estudioShort = null;
    estado.estudioAssinatura = null;
    barraDeAcao(null);
    if (estado.voltarPara === 'hoje') { estado.voltarPara = null; return ir('hoje'); }
    mostrarShorts();
  });
  barraDoEstudio(sh, d, gerando, caixa);
  caberEstudio();
  const tempo = ligarLinhaDoTempo(raiz, sh, video, l, partesVideo);
  desenharAlvo(raiz);
  ligarFalhas(raiz, mostrarShorts);
  raiz.querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', () => { estado.estudioModo = b.dataset.modo; redesenhar(); }));

  // a prévia acompanha o que se digita no Texto, sem salvar e sem exportar
  let adiado = null;
  const atualizarPrevia = () => {
    if (!video?.trocarProps) return;
    clearTimeout(adiado);
    adiado = setTimeout(() => {
      const card = raiz.querySelector('#est-aba .sh-card');
      if (!card) return;
      const c = camposDoCartao(card);
      video.trocarProps({ ...pv.props, gancho: c.gancho, textos: c.textos.filter((t) => String(t.texto).trim()) });
    }, 120);
  };

  // o painel da direita: só o que a aba escolhida tem
  const corpo = raiz.querySelector('#est-aba');
  if (aba === 'legenda') {
    const fazendo = gerando && gerando.startsWith('Legenda');
    corpo.innerHTML = `<label class="est-liga"><input type="checkbox" id="est-legenda"${sh.legenda ? ' checked' : ''}${ocupado ? ' disabled' : ''}> Vídeo com legenda</label>
      ${fazendo ? `<div class="sh-andando"><i class="pulso"></i>${esc(gerando)}…</div>` : sh.legenda ? LEGENDA_HTML : '<div class="mini">Sem legenda: o vídeo sai só com o gancho e os letreiros. Ligue para a fala sair escrita embaixo.</div>'}`;
    corpo.querySelector('#est-legenda').addEventListener('change', async (e) => {
      if (await tentar(() => api.shortLegendaLigar({ id: sh.id, ligada: e.target.checked }))) redesenhar();
      else e.target.checked = !e.target.checked;
    });
    // corrigiu a palavra: a prévia relê a legenda do arquivo (o componente a busca de novo com props novas)
    if (sh.legenda && !fazendo) ligarLegenda(corpo, sh.id, video, { paraVideo, doVideo, aoMudar: () => video?.trocarProps?.({ ...pv.props, legendaVersao: Date.now() }) });
  } else if (aba === 'texto') {
    corpo.innerHTML = cartaoShort(sh, d);
    const card = corpo.querySelector('.sh-card');
    corpo.querySelectorAll('[data-sh]').forEach((b) => b.addEventListener('click', () => acaoShort(b.dataset.sh, b.dataset.id, b)));
    corpo.querySelectorAll('[data-motivo]').forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
    const lista = card.querySelector('.sh-letreiros');
    card.addEventListener('input', atualizarPrevia);
    // salva sozinho ao sair do campo. O corte vai pelo aparo, que leva os letreiros junto
    const salvo = card.querySelector('.sh-salvo');
    const salvar = async () => {
      if (await tentar(() => api.shortEditar({ id: sh.id, campos: camposDoCartao(card) }))) {
        if (salvo) { salvo.textContent = 'salvo ✓'; setTimeout(() => salvo.isConnected && (salvo.textContent = ''), 1800); }
        // o ⌘Z passa a ter este passo; a lista guarda quantos
        sh.passos = (sh.passos || 0) + 1;
        const b = raiz.querySelector('[data-est="desfazer"]');
        if (b) b.disabled = false;
      }
    };
    card.addEventListener('change', async (e) => {
      if (e.target.matches('.sh-in-inicio, .sh-in-fim')) {
        const campo = e.target.matches('.sh-in-inicio') ? 'inicio' : 'fim';
        const avisos = await tentar(() => api.shortAparar({ id: sh.id, [campo]: Number(numeroDigitado(e.target.value)) }));
        if (avisos?.length) erro(avisos.join(' · '));
        return redesenhar();
      }
      if (e.target.matches('input')) salvar();
    });
    lista.addEventListener('click', (e) => {
      const tirar = e.target.closest('.sh-let-tirar');
      if (!tirar) return;
      tirar.closest('.sh-let').remove();
      salvar();
      atualizarPrevia();
    });
    corpo.querySelectorAll('[data-sh-add]').forEach((b) => b.addEventListener('click', () => {
      // o letreiro novo nasce onde o vídeo está, com 2,5 s
      const t = video ? doVideo(video.currentTime) : 0;
      const de = um(Math.max(0, Math.min(t ?? 0, l.corte.segundos - 2.5)));
      lista.insertAdjacentHTML('beforeend', linhaLetreiro({ de, ate: um(de + 2.5), texto: '' }));
      lista.lastElementChild.querySelector('.sh-txt').focus();
    }));
    if (foco === 'gancho') card.querySelector('.sh-in-gancho')?.focus();
    else if (foco !== null) { const c = lista.querySelectorAll('.sh-let')[Number(foco)]?.querySelector('.sh-txt'); c?.focus(); c?.scrollIntoView({ block: 'center' }); }
  } else if (aba === 'motion') {
    const ms = sh.motion || [];
    const fazendo = gerando && gerando.startsWith('Motion');
    corpo.innerHTML = `${fazendo ? `<div class="sh-andando"><i class="pulso"></i>${esc(gerando)}…<span class="mini">leva de 1 a 3 minutos</span></div>` : ''}
      ${ms.length ? ms.map((m, i) => `<div class="est-mo${String(foco) === String(i) ? ' foco' : ''}"><div><b>${esc(MOTION_NOME[m.tipo] || m.tipo)}</b> <span class="mini">${esc(m.de)}–${esc(m.ate)} s</span>${m.frase ? `<div class="mini">"${esc(m.frase)}"</div>` : ''}</div><span class="pl-espaco"></span><button class="btn sutil pequeno" data-mo-ir="${i}">Ir</button><button class="btn sutil pequeno" data-mo-tirar="${i}"${ocupado ? ' disabled' : ''}>Tirar</button></div>`).join('') : '<div class="mini">Nenhuma peça de motion ainda.</div>'}
      <div class="frase"><div><b>Uma peça num ponto:</b> aponte no vídeo (ou marque o trecho na régua), escreva o que quer à esquerda (ex.: "cartão do perfil saindo do celular") e clique em <b>✦ Motion</b>. As outras peças ficam.</div></div>
      <div class="linha-btn"><button class="btn sutil pequeno" id="est-mo-todo"${ocupado || sh.estado === 'proposta' ? ' disabled' : ''} title="O agente lê a fala inteira e escreve o motion do vídeo curto todo, do zero">${ms.length ? 'Refazer o motion todo' : 'Propor o motion todo'}</button></div>`;
    corpo.querySelectorAll('[data-mo-ir]').forEach((b) => b.addEventListener('click', () => {
      const v = paraVideo(ms[Number(b.dataset.moIr)].de);
      if (video && v !== null) { video.currentTime = v; video.pause(); }
    }));
    corpo.querySelectorAll('[data-mo-tirar]').forEach((b) => b.addEventListener('click', async () => {
      if (await tentar(() => api.shortTirarMotion({ id: sh.id, i: Number(b.dataset.moTirar) }))) redesenhar();
    }));
    $('#est-mo-todo')?.addEventListener('click', () => acaoShort('motion', sh.id, $('#est-mo-todo')));
  } else {
    const cs = sh.censuras || [];
    corpo.innerHTML = `${cs.length ? cs.map((c, i) => `<div class="est-cens"><div class="est-cens-cab"><b>${esc(c.o_que || 'dado')}</b><span class="mini">${c.de.toFixed(1)}–${c.ate.toFixed(1)} s</span><span class="pl-espaco"></span><button class="btn sutil pequeno" data-cens-ver="${i}">Ver o quadro</button><button class="btn sutil pequeno" data-cens-liberar="${i}">Liberar esta</button></div><div class="est-cens-quadro" id="est-cq-${i}"></div></div>`).join('') : '<div class="mini">Nenhuma censura: nada legível apareceu no take.</div>'}
      <p class="mini">O quadro aparece SEM o borrão, para você decidir. O que você libera sai deste vídeo (com as vizinhas do mesmo objeto), não volta na próxima exportação e ensina o agente de privacidade.${sh.liberadas?.length ? ` ${sh.liberadas.length} caixa(s) liberada(s).` : ''}</p>`;
    corpo.querySelectorAll('[data-cens-ver]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = 'abrindo…';
      const q = await tentar(() => api.shortQuadroCensura({ id: sh.id, i: Number(b.dataset.censVer) }));
      b.remove();
      const c = cs[Number(b.dataset.censVer)];
      const p = c.pontos[0];
      if (q) $(`#est-cq-${b.dataset.censVer}`).innerHTML = `<div class="est-cq"><img src="${q.imagem}" alt=""><i style="left:${p.x}%;top:${p.y}%;width:${p.w}%;height:${p.h}%"></i></div>`;
    }));
    corpo.querySelectorAll('[data-cens-liberar]').forEach((b) => b.addEventListener('click', async () => {
      if (!b.dataset.certo) { b.dataset.certo = '1'; b.textContent = 'Liberar mesmo?'; return; }
      if (await tentar(() => api.shortLiberar({ id: sh.id, i: Number(b.dataset.censLiberar) }))) redesenhar();
    }));
  }
  raiz.querySelectorAll('[data-est-aba]').forEach((b) => b.addEventListener('click', () => { estado.estudioAba = b.dataset.estAba; redesenhar(); }));

  // apontar no vídeo: o próximo clique marca o ponto ① (tempo e lugar) e pausa. Uma película por
  // cima do vídeo recebe o clique: dentro do iframe da prévia, a janela não o veria
  const ponto = raiz.querySelector('#est-ponto');
  const mira = raiz.querySelector('.est-mira');
  if (estado.estudioPonto && video) Object.assign(ponto.style, { left: `${estado.estudioPonto.x}%`, top: `${estado.estudioPonto.y}%` }), (ponto.hidden = false);
  $('#est-apontar').addEventListener('click', (e) => {
    mira.hidden = false;
    e.target.textContent = 'clique no vídeo…';
  });
  mira.addEventListener('click', (e) => {
    const r = mira.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * 100);
    const y = Math.round(((e.clientY - r.top) / r.height) * 100);
    mira.hidden = true;
    $('#est-apontar').textContent = 'Apontar';
    if (!video) return;
    video.pause();
    // o vídeo pode ser de outro corte: o ponto vai no tempo do Short de agora
    const t = doVideo(video.currentTime);
    if (t === null) return erro('Esse ponto foi cortado e não está no vídeo curto.');
    estado.estudioPonto = { t: um(t), x, y };
    Object.assign(ponto.style, { left: `${x}%`, top: `${y}%` });
    ponto.hidden = false;
    desenharAlvo(raiz);
  });

  // o pedido: ao Cortes (edição) ou ao Motion (uma peça no ponto)
  raiz.querySelectorAll('[data-sugestao]').forEach((b) => b.addEventListener('click', () => { $('#est-pedido').value = b.dataset.sugestao; $('#est-pedido').focus(); }));
  const pedirAoCortes = async () => {
    const pedido = $('#est-pedido').value.trim();
    if (!pedido) return $('#est-pedido').focus();
    const botao = $('#est-enviar');
    botao.disabled = true;
    botao.textContent = 'olhando…';
    $('#est-conversa').insertAdjacentHTML('beforeend', `<div class="est-msg voce"><b>Você</b>${esc(pedido)}</div><div class="est-msg cortes pensando"><b>Cortes</b><i class="pulso"></i> lendo o vídeo curto e o take…</div>`);
    $('#est-conversa').scrollTop = 1e6;
    const r = await tentar(() => api.shortCortes({ id: sh.id, pedido, ponto: estado.estudioPonto, trecho: estado.estudioTrecho }));
    if (!r) { botao.disabled = false; botao.textContent = 'Pedir ao Cortes'; raiz.querySelector('.pensando')?.remove(); return; }
    estado.estudioPonto = null;
    estado.estudioTrecho = null;
    if (caixa.querySelector('#est-pedido')) caixa.querySelector('#est-pedido').value = '';
    redesenhar();
  };
  const pedirMotion = async () => {
    const texto = $('#est-pedido').value.trim();
    const pontoPedido = estado.estudioPonto;
    const trecho = estado.estudioTrecho;
    if (!texto && !pontoPedido && !trecho) { erro('Diga o que quer, aponte no vídeo ou marque um trecho na régua.'); return $('#est-pedido').focus(); }
    const p = api.shortMotion({ id: sh.id, pedido: { texto, ponto: pontoPedido, trecho } });
    estado.estudioPonto = null;
    estado.estudioTrecho = null;
    estado.estudioAba = 'motion';
    if (caixa.querySelector('#est-pedido')) caixa.querySelector('#est-pedido').value = '';
    setTimeout(redesenhar, 300);
    await tentar(() => p);
    if (estado.tela === 'shorts') redesenhar();
  };
  $('#est-enviar').addEventListener('click', pedirAoCortes);
  $('#est-motion').addEventListener('click', pedirMotion);
  $('#est-pedido').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); pedirAoCortes(); } });
  $('#est-conversa').scrollTop = 1e6;

  // as ações do topo
  const desfazer = async () => { if (await tentar(() => api.shortDesfazer({ id: sh.id }))) redesenhar(); };
  raiz.querySelectorAll('[data-est]').forEach((b) => b.addEventListener('click', async () => {
    const a = b.dataset.est;
    if (a === 'gerar') return exportarShort(sh.id);
    if (a === 'desfazer') return desfazer();
    if (a === 'enviar') {
      // exporta só se precisa, confere e envia, por trás; a etapa aparece no topo do estúdio
      const p = api.shortSalvarEnviar({ id: sh.id });
      setTimeout(redesenhar, 300);
      const r = await tentar(() => p);
      if (r) erro(`${r.trocado ? `Trocado no Drive: ${r.nome}` : r.jaEstava ? 'O Drive já tinha esta versão.' : `Enviado ao Drive: ${r.pasta} / ${r.nome}`}${r.avisos?.length ? ` · para olhar depois: ${r.avisos.join(' · ')}` : ''}`);
      if (estado.tela === 'shorts') redesenhar();
      return;
    }
    if (a === 'aprovar') { if (await tentar(() => api.shortAprovar({ id: sh.id }))) redesenhar(); return; }
    if (a === 'conferir') return abrirConferencia(sh.id);
    if (a === 'abrir-drive') return tentar(() => api.abrirLink({ link: sh.drive.link }));
  }));

  /*
   * Os atalhos de editor. Valem com o foco em qualquer lugar do estúdio, menos num campo de texto; com o
   * foco dentro da prévia, ela os repassa.
   */
  const tecla = (k) => {
    if (!video) return false;
    const passo = k.shift ? 1 : 0.1;
    if (k.key === ' ' || k.key === 'k' || k.key === 'K') { video.paused ? video.play() : video.pause(); return true; }
    if (k.key === 'j' || k.key === 'J') { video.currentTime = Math.max(0, video.currentTime - 2); return true; }
    if (k.key === 'l' || k.key === 'L') { video.currentTime = Math.min(video.duration || 0, video.currentTime + 2); return true; }
    if (k.key === 'ArrowLeft') { video.pause(); video.currentTime = Math.max(0, video.currentTime - passo); return true; }
    if (k.key === 'ArrowRight') { video.pause(); video.currentTime = Math.min(video.duration || 0, video.currentTime + passo); return true; }
    if (k.key === 'i' || k.key === 'I') { tempo.entrada?.(); return true; }
    if (k.key === 'o' || k.key === 'O') { tempo.saida?.(); return true; }
    if ((k.key === 'Backspace' || k.key === 'Delete') && tempo.temMarca?.()) { tempo.cortar(); return true; }
    if (k.key === 'Escape') { tempo.limpar?.(); return true; }
    return false;
  };
  const noTeclado = (e) => {
    if (!raiz.isConnected) return document.removeEventListener('keydown', noTeclado);
    if ($('#dialogo')?.open) return;
    // ⌘Z vale até com o foco num campo, desde que o campo não tenha o que desfazer dele mesmo
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) { e.preventDefault(); desfazer(); return; }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (tecla({ key: e.key, shift: e.shiftKey })) e.preventDefault();
  };
  if (estado.estudioTeclado) document.removeEventListener('keydown', estado.estudioTeclado);
  estado.estudioTeclado = noTeclado;
  document.addEventListener('keydown', noTeclado);
  video?.addEventListener?.('tecla', (e) => {
    const k = e.tecla;
    if ((k.meta || k.ctrl) && String(k.key).toLowerCase() === 'z') return desfazer();
    if (!k.meta && !k.ctrl) tecla({ key: k.key, shift: k.shift });
  });
  if (foco === null || aba !== 'texto') raiz.focus();
}

/**
 * Escolher o vídeo que vira Short. A lista do material do Drive, por episódio, com a miniatura; a
 * pessoa escolhe um, diz o que quer dele (opcional) e o Cortes propõe só dali.
 */
async function abrirEscolherTake() {
  const lista = await tentar(() => api.shortsTakes());
  if (!lista) return;
  if (!lista.length) { ir('shorts'); return erro('Nenhum vídeo lido ainda. Aqui na tela Vídeos curtos, clique em “Ler o Drive”.'); }
  const grupos = {};
  for (const t of lista) (grupos[t.pasta || 'sem pasta'] = grupos[t.pasta || 'sem pasta'] || []).push(t);
  const dur = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.round(s || 0)} s`);
  abrirDialogo(`<div class="tk-escolher">
    <h3>De qual gravação sai o vídeo curto?</h3>
    <input id="tk-busca" placeholder="Procurar pelo nome, pasta ou o que acontece no vídeo" autocomplete="off">
    <div class="tk-corpo">
      <div class="tk-lista" id="tk-lista">${Object.entries(grupos).map(([pasta, ts]) => `<section class="tk-grupo"><div class="tk-pasta">${esc(pasta.replace(/^[^/]*youtube[^/]*(\/ |$)/i, '') || 'raiz do canal')}</div><div class="tk-grade">${ts.map((t) => `<button class="tk-item${t.catalogado ? '' : ' sem'}" data-take="${esc(t.id)}" data-busca="${esc(`${t.nome} ${t.pasta} ${t.descricao || ''}`.toLowerCase())}" title="${esc(t.descricao || 'o Olho ainda não viu este vídeo')}">
        <span class="tk-capa"><img src="short://miniatura/${encodeURIComponent(t.id)}" alt="" loading="lazy" onerror="this.remove()"><span class="tk-dur">${dur(t.segundos)}</span>${t.editado ? '<span class="tk-tag">editado</span>' : ''}</span>
        <b>${esc(t.nome)}</b><span class="mini">${t.catalogado ? `${t.momentos} momento(s)` : 'sem catálogo'}${t.shorts ? ` · ${t.shorts} ${t.shorts > 1 ? 'vídeos curtos já feitos' : 'vídeo curto já feito'}` : ''}</span></button>`).join('')}</div></section>`).join('')}</div>
      <aside class="tk-lado" id="tk-lado"><div class="mini">Escolha um vídeo à esquerda.</div></aside>
    </div>
    <div class="linha-btn pl-rodape"><span class="pl-espaco"></span><button class="btn sutil pequeno" id="tk-fechar">Fechar</button></div>
  </div>`);
  $('#tk-fechar').addEventListener('click', fecharDialogo);
  $('#tk-busca').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    $$('.tk-item').forEach((b) => (b.hidden = q && !b.dataset.busca.includes(q)));
    $$('.tk-grupo').forEach((g) => (g.hidden = ![...g.querySelectorAll('.tk-item')].some((b) => !b.hidden)));
  });
  $$('.tk-item').forEach((b) => b.addEventListener('click', () => {
    $$('.tk-item.on').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    const t = lista.find((x) => x.id === b.dataset.take);
    $('#tk-lado').innerHTML = `<h4>${esc(t.nome)}</h4><div class="mini">${esc(t.pasta)} · ${dur(t.segundos)}${t.shorts ? ` · já rendeu ${t.shorts} vídeo${t.shorts > 1 ? 's curtos' : ' curto'}` : ''}</div>
      ${t.descricao ? `<p class="tk-desc">${esc(t.descricao)}</p>` : '<div class="frase atencao"><div>O Olho ainda não viu este vídeo: o Cortes precisa do catálogo dele. Na tela Vídeos curtos, clique em “Assistir” antes.</div></div>'}
      <label class="sh-campo">O que você quer dele? <span class="mini">(opcional)</span><textarea id="tk-pedido" rows="3" placeholder="Ex.: a parte em que a caixa é aberta"></textarea></label>
      <div class="linha-btn"><select id="tk-quantos"><option value="">1 a 3</option><option value="1">1 vídeo curto</option><option value="2">2 vídeos curtos</option><option value="3">3 vídeos curtos</option></select><span class="pl-espaco"></span><button class="btn" id="tk-propor"${t.catalogado ? '' : ' disabled'}>Fazer vídeos curtos com este</button></div>`;
    $('#tk-propor')?.addEventListener('click', async () => {
      const pedido = $('#tk-pedido').value.trim();
      const quantos = Number($('#tk-quantos').value) || undefined;
      fecharDialogo();
      const p = api.canalRodar({ agente: 'cortes', take: t.id, pedido: pedido || undefined, quantos });
      setTimeout(mostrarShorts, 300);
      const r = await tentar(() => p);
      if (r?.vazio) erro(r.motivo);
      mostrarShorts();
    });
  }));
}

/**
 * A conferência antes do Drive: um quadro a cada 2,5 s do Short pronto e as regras, uma por uma. O que
 * vai ao Drive vira aprovado e ensina o Cortes: este é o último olhar.
 */
async function abrirConferencia(id) {
  abrirDialogo(`<div class="conf-sh">
    <h3>Antes de enviar</h3>
    <div class="conf-itens" id="conf-itens"><span class="mini">conferindo…</span></div>
    <div class="conf-grade" id="conf-grade"><span class="mini">tirando um quadro a cada 2,5 s…</span></div>
    <div class="linha-btn pl-rodape"><span class="mini" id="conf-motivo"></span><span class="pl-espaco"></span><button class="btn sutil pequeno" id="conf-voltar">Voltar</button><button class="btn" id="conf-enviar" disabled>Enviar ao Drive</button></div>
  </div>`);
  $('#conf-voltar').addEventListener('click', fecharDialogo);
  const [c, d] = await Promise.all([tentar(() => api.shortConferencia({ id })), api.shorts().catch(() => null)]);
  if (!c || !$('#conf-itens')) return;
  const sh = d?.lista.find((x) => x.id === id);
  $('#conf-itens').innerHTML = c.itens.map((i) => `<div class="conf-item ${i.aviso ? 'aviso' : i.ok ? 'ok' : 'falha'}"><b>${i.aviso ? '!' : i.ok ? '✓' : '✗'}</b>${esc(i.texto)}</div>`).join('');
  const motivo = !c.pode ? 'falta resolver o que está marcado com ✗' : !d?.podeEnviar ? d?.porQueNaoEnvia || 'conecte o Google em Ajustes' : '';
  const botao = $('#conf-enviar');
  botao.textContent = `Enviar ao Drive${sh?.episodio ? ` · ${sh.episodio} / 2. Shorts` : ' · pasta Shorts da raiz'} (+ texto do post)`;
  botao.disabled = !!motivo;
  $('#conf-motivo').textContent = motivo;
  botao.addEventListener('click', async () => {
    botao.disabled = true;
    botao.textContent = 'enviando…';
    const ok = await tentar(() => api.shortDrive({ id }));
    if (!ok) { botao.disabled = false; botao.textContent = 'Enviar ao Drive'; return; }
    fecharDialogo();
    estado.estudioAssinatura = null;
    mostrarShorts();
  });
  const quadros = await api.shortQuadrosConferencia({ id }).catch((e) => { $('#conf-grade').innerHTML = `<span class="mini">${esc(semPrefixoIpc(e.message))}</span>`; return null; });
  if (quadros && $('#conf-grade')) $('#conf-grade').innerHTML = quadros.map((q) => `<figure><img src="${q.imagem}" alt=""><figcaption>${segundos(q.t)}</figcaption></figure>`).join('');
}

async function exportarShort(id) {
  const p = api.shortGerar({ id });
  setTimeout(mostrarShorts, 300);
  const r = await tentar(() => p);
  if (r?.estado === 'revisar') erro(r.motivo);
  if (estado.tela === 'shorts') mostrarShorts();
}


// ── a Equipe: o Diretor, os episódios, o Radar e as pautas ──

// ── o Diretor ──

/*
 * A conversa com o Diretor. Uma conversa por episódio + a geral. Ele responde com o contexto inteiro,
 * pesquisa sozinho (hashtags, temas, Drive) e propõe ações que só rodam quando a pessoa confirma no
 * botão.
 */

/** O texto do Diretor com **negrito** e listas, escapado ANTES, para nada virar HTML. */
function textoDoDiretor(t) {
  return esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .split(/\n/)
    .map((l) => (/^\s*-\s+/.test(l) ? `<li>${l.replace(/^\s*-\s+/, '')}</li>` : l ? `<p>${l}</p>` : ''))
    .join('')
    .replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
}

async function mostrarDiretor() {
  const caixa = $(`#caixa-${estado.tela}`);
  const d = await tentar(() => api.diretor());
  if (!d || estado.tela !== 'diretor' || !caixa) return;
  const chaves = ['geral', ...Object.keys(d.conversas).filter((k) => k !== 'geral').sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))];
  if (!chaves.includes(estado.conversa)) chaves.push(estado.conversa);
  const conv = d.conversas[estado.conversa] || { mensagens: [] };
  const pensando = d.pensando.includes(estado.conversa);
  const sugestoes = ['O que eu gravo agora?', 'Me dá hashtags pro próximo vídeo', 'Esse título ou outro?', 'Como está o canal essa semana?'];

  caixa.innerHTML = `
    ${d.semClaude ? '<div class="frase atencao">O Diretor trabalha pelo Claude Code deste computador — instale e faça login uma vez (claude).</div>' : ''}
    <div class="dir">
      <aside class="dir-lado">
        <div class="yt-sobre">Conversas</div>
        ${chaves.map((k) => `<button class="dir-conv${k === estado.conversa ? ' on' : ''}" data-conv="${esc(k)}">${k === 'geral' ? 'Geral' : `Episódio ${esc(k)}`}<span>${(d.conversas[k]?.mensagens.length || 0) / 2 | 0}</span></button>`).join('')}
        <div class="dir-novo"><input id="dir-ep" placeholder="V5" maxlength="4"><button class="btn sutil pequeno" id="dir-abrir">Abrir</button></div>
      </aside>
      <section class="dir-chat">
        <div class="dir-msgs" id="dir-msgs">
          ${!conv.mensagens.length ? `<div class="dir-vazio"><div class="yt-play"></div><h3>Fala com o Diretor${estado.conversa === 'geral' ? '' : ` do ${esc(estado.conversa)}`}</h3>
            <p>Ele conhece a série, o seu estilo e o material do Drive, e chama a equipe quando precisa.</p>
            <div class="dir-sugestoes">${sugestoes.map((x) => `<button class="yt-chip" data-sugestao="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>` : ''}
          ${conv.mensagens.map((m) => `<div class="dir-msg ${m.quem}">
            ${m.quem === 'diretor' && m.pesquisas?.length ? `<div class="dir-pesq">${m.pesquisas.map((p) => `🔎 ${p.tipo === 'medir_hashtags' ? `mediu hashtags: ${esc(p.assunto || '')}` : 'leu os comentários'}${p.erro ? ' ⚠' : ''}`).join(' · ')}</div>` : ''}
            <div class="dir-bolha">${m.quem === 'diretor' ? textoDoDiretor(m.texto) : esc(m.texto)}</div>
            ${(m.acoes || []).map((a) => `<div class="dir-acao est-${esc(a.estado)}${a.risco === 'confirmar' ? ' risco' : ''}"><span>${esc(a.rotulo)}</span>${
              a.estado === 'proposta' ? (a.agora && !a.motivo ? '<span class="mini">começando…</span>' : `<button class="btn pequeno" data-acao="${esc(a.id)}">${a.risco === 'confirmar' ? 'Confirmar' : a.motivo ? 'Tentar de novo' : 'Fazer'}</button>`)
              : a.estado === 'rodando' ? '<span class="mini dir-rodando"><i class="pulso"></i>fazendo…</span>'
              : `<span class="mini">✓ feito${a.motivo ? ` — ${esc(a.motivo)}` : ''}${a.onde ? ` · veja em ${esc(a.onde)}` : ''}</span>`}${a.estado === 'proposta' && a.motivo ? `<span class="mini dir-falha">⚠ não deu: ${esc(a.motivo)}</span>` : ''}</div>`).join('')}
          </div>`).join('')}
          ${pensando ? `${d.aoVivo?.[estado.conversa]?.pergunta ? `<div class="dir-msg ele"><div class="dir-bolha">${esc(d.aoVivo[estado.conversa].pergunta)}</div></div>` : ''}
            <div class="dir-msg diretor"><div class="dir-bolha" id="dir-ao-vivo">${d.aoVivo?.[estado.conversa]?.resposta ? textoDoDiretor(d.aoVivo[estado.conversa].resposta) : `<span class="dir-pensando"><i></i><i></i><i></i> ${esc(d.aoVivo?.[estado.conversa]?.etapa || 'pensando')}…</span>`}</div></div>` : ''}
        </div>
        <form class="dir-escrever" id="dir-form">
          <textarea id="dir-texto" rows="2" placeholder="Fala com o Diretor… (Enter envia, Shift+Enter quebra a linha)"${pensando ? ' disabled' : ''}></textarea>
          <button class="btn" type="submit"${pensando || d.semClaude ? ' disabled' : ''}>Enviar</button>
        </form>
      </section>
    </div>`;

  if (estado.dirRascunho) { $('#dir-texto').value = estado.dirRascunho; estado.dirRascunho = ''; $('#dir-texto').focus(); }
  const msgs = $('#dir-msgs');
  msgs.scrollTop = msgs.scrollHeight;
  caixa.querySelectorAll('[data-conv]').forEach((b) => b.addEventListener('click', () => { estado.conversa = b.dataset.conv; mostrarDiretor(); }));
  $('#dir-abrir').addEventListener('click', () => {
    const v = $('#dir-ep').value.trim().toUpperCase().replace(/^(\d)/, 'V$1');
    if (!/^V\d{1,3}$/.test(v)) return erro('escreva o episódio assim: V5');
    estado.conversa = v;
    mostrarDiretor();
  });
  const enviar = async (texto) => {
    if (!texto.trim()) return;
    const chave = estado.conversa;
    const p = api.diretorConversar({ chave, texto });
    setTimeout(() => estado.tela === 'diretor' && mostrarDiretor(), 200);
    await tentar(() => p);
    if (estado.tela === 'diretor') mostrarDiretor();
  };
  $('#dir-form').addEventListener('submit', (ev) => { ev.preventDefault(); enviar($('#dir-texto').value); });
  $('#dir-texto').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); enviar(ev.target.value); } });
  caixa.querySelectorAll('[data-sugestao]').forEach((b) => b.addEventListener('click', () => enviar(b.dataset.sugestao)));
  caixa.querySelectorAll('[data-acao]').forEach((b) => b.addEventListener('click', async () => {
    const p = api.diretorAcao({ chave: estado.conversa, acaoId: b.dataset.acao });
    setTimeout(mostrarDiretor, 200);
    await tentar(() => p);
    mostrarDiretor();
  }));
  // enquanto ele responde: a bolha é atualizada sozinha a cada 400 ms com o que já foi escrito, sem
  // redesenhar a tela (redesenhar a cada pedaço apagaria o que a pessoa estivesse digitando)
  if (pensando) {
    const chave = estado.conversa;
    const bolha = $('#dir-ao-vivo');
    let antes = '';
    const acompanhar = async () => {
      if (estado.tela !== 'diretor' || estado.conversa !== chave || !bolha.isConnected) return;
      const v = await api.diretorAoVivo({ chave }).catch(() => null);
      if (!v) return mostrarDiretor(); // terminou: a tela inteira, já com a resposta guardada e as ações
      if (v.resposta && v.resposta !== antes) {
        antes = v.resposta;
        const colado = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 60;
        bolha.innerHTML = textoDoDiretor(v.resposta);
        if (colado) msgs.scrollTop = msgs.scrollHeight;
      } else if (!v.resposta) bolha.innerHTML = `<span class="dir-pensando"><i></i><i></i><i></i> ${esc(v.etapa || 'pensando')}…</span>`;
      setTimeout(acompanhar, 400);
    };
    setTimeout(acompanhar, 400);
  } else if (conv.mensagens.some((m) => (m.acoes || []).some((a) => a.estado === 'rodando' || (a.estado === 'proposta' && a.agora && !a.motivo)))) setTimeout(() => estado.tela === 'diretor' && mostrarDiretor(), 2500);
}

// ── o Radar ──

/*
 * O Radar: o que viraliza nos nichos do canal, com as thumbs e os títulos que performaram fora da
 * curva. É referência (não cópia) para o Diretor, o roteirista e a pessoa, com o que vem de fora do
 * Brasil e os canais que vale seguir.
 */
estado.radarNicho = 0;
const PRATELEIRA = { brLongo: 'Brasil · vídeos', brCurto: 'Brasil · Shorts', mundoLongo: 'Mundo · vídeos', mundoCurto: 'Mundo · Shorts' };
const mil = (n) => (n >= 1e6 ? `${num(n / 1e6, 1)} mi` : n >= 1e3 ? `${num(n / 1e3, 0)} mil` : inteiro(n));

function cartaoRef(v, thumbs) {
  return `<article class="rd-ref" data-yt-link="${esc(`https://youtu.be/${v.id}`)}" title="Abrir no YouTube">
    <div class="rd-thumb">${thumbs[v.id] ? `<img src="${thumbs[v.id]}" alt="">` : ''}<span class="rd-curva">${num(v.foraDaCurva, v.foraDaCurva >= 10 ? 0 : 1)}× o canal</span></div>
    <div class="rd-titulo">${esc(v.titulo)}</div>
    <div class="mini">${esc(v.canal)} · ${mil(v.views)} views · ${mil(v.viewsPorDia)}/dia</div>
  </article>`;
}

/*
 * Os episódios: cada vídeo com tudo dele num lugar (título, pasta do Drive, roteiro, títulos, análise,
 * Shorts). A etapa é deduzida do que existe; ninguém marca nada.
 */
const ETAPAS_EP = [['pauta', 'Pauta'], ['roteiro', 'Roteiro'], ['gravado', 'Gravado'], ['editado', 'Editado'], ['publicado', 'No ar']];
estado.epAberto = null;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/**
 * A análise do corte em UMA linha do tempo: onde o vídeo perde energia, onde estão os Shorts e onde
 * aparece dado. O texto longo fica a um clique.
 */
function analiseCompacta(a) {
  const x = a.analise;
  const perde = x.ritmo?.perde_energia || [];
  const dados = x.dados_visiveis || [];
  const dur = Math.max(1, a.fonte?.segundos || 0, ...[...perde, ...x.momentos_shorts, ...dados].map((t) => Number(t.ate) || 0));
  const faixa = (lista, classe, texto) => lista.map((t) => `<i class="${classe}" style="left:${((t.de / dur) * 100).toFixed(2)}%;width:${Math.max(0.6, ((t.ate - t.de) / dur) * 100).toFixed(2)}%" title="${esc(`${mmss(t.de)}–${mmss(t.ate)} · ${texto(t)}`)}"></i>`).join('');
  const parado = perde.reduce((s, t) => s + (t.ate - t.de), 0);
  return `<div class="an2">
    <div class="an2-nums">
      <div><b>${mmss(dur)}</b><span>duração</span></div>
      <div><b class="${parado / dur > 0.3 ? 'yt-desce' : ''}">${Math.round((parado / dur) * 100)}%</b><span>do vídeo perde energia</span></div>
      <div><b>${x.momentos_shorts.length}</b><span>momentos para vídeo curto</span></div>
      <div><b class="${dados.length ? 'yt-desce' : 'yt-sobe'}">${dados.length}</b><span>trecho(s) com dado à mostra</span></div>
    </div>
    <div class="an2-tempo">
      <div class="an2-trilho"><span>Curtos</span><div>${faixa(x.momentos_shorts, 'sh', (t) => t.gancho)}</div></div>
      <div class="an2-trilho"><span>Perde energia</span><div>${faixa(perde, 'pe', (t) => t.por_que)}</div></div>
      <div class="an2-trilho"><span>Dado à mostra</span><div>${faixa(dados, 'da', (t) => t.o_que)}</div></div>
      <div class="an2-eixo"><span></span><div>${[0, 0.25, 0.5, 0.75, 1].map((f) => `<em style="left:${f * 100}%">${mmss(dur * f)}</em>`).join('')}</div></div>
    </div>
    <div class="an2-tres">
      <div><div class="yt-sobre">Momentos para vídeo curto</div>${x.momentos_shorts.map((m) => `<div class="an2-item"><span class="yt-chip">${mmss(m.de)}</span><b>${esc(m.gancho)}</b></div>`).join('')}
        <button class="btn pequeno" style="margin-top:10px" data-shorts-do="${esc(a.episodio)}"${a.fonte?.id ? '' : ' disabled title="os vídeos curtos saem do vídeo que está no Drive"'}>Gerar os 3 vídeos curtos</button></div>
      <div><div class="yt-sobre">Onde perde energia</div>${perde.map((p) => `<div class="an2-item"><span class="yt-chip">${mmss(p.de)}</span>${curto(p.por_que, 2)}</div>`).join('') || '<span class="mini">nenhum trecho</span>'}</div>
      <div><div class="yt-sobre">Levar para o próximo</div>${(x.para_o_proximo || []).map((p) => `<div class="an2-item">${curto(p, 2)}</div>`).join('')}</div>
    </div>
    <details class="an2-mais"><summary>Resumo, o que já ficou explicado e título/thumb</summary>
      <p>${esc(x.resumo)}</p><div class="yt-sobre">Deixa para o próximo</div><p>${esc(x.pergunta_que_deixa)}</p>
      <div class="yt-sobre">Já ficou explicado (não repetir)</div><ul>${x.explicado.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
      <div class="yt-sobre">Título e thumb</div><p>${esc(x.titulo_thumb || '')}</p></details>
  </div>`;
}

async function mostrarEpisodios() {
  const caixa = $(`#caixa-${estado.tela}`);
  const d = await tentar(() => api.episodios());
  if (!d || estado.tela !== 'episodios' || !caixa) return;
  const an = (await tentar(() => api.analises())) || { editados: [], feitas: {}, andando: {}, projeto: false };

  const cartao = (e) => {
    const em = ETAPAS_EP.findIndex(([k]) => k === e.etapa);
    const feita = an.feitas[e.episodio];
    const andando = an.andando[e.episodio];
    const noDrive = an.editados.some((x) => x.episodio === e.episodio);
    const tem = [e.pasta?.takes ? `${e.pasta.takes} takes` : '', e.titulos.length ? `${e.titulos.length} títulos` : '', e.hashtags.length ? 'hashtags' : '', e.shorts ? `${e.shorts} vídeo${e.shorts > 1 ? 's curtos' : ' curto'}` : '', e.video ? `${mil(e.video.views)} views` : ''].filter(Boolean);
    // sem título não há pasta (o título é o nome dela no Drive): diz onde escrever
    const pasta = !e.titulo ? '<span class="mini ep-falta">← escreva o título para criar a pasta no Drive</span>'
      : !e.pasta ? `<button class="btn pequeno" data-ep-pasta="${esc(e.episodio)}"${d.podeEscrever ? '' : ' disabled'}>Criar pasta no Drive</button>`
      : e.pastaDesatualizada ? `<button class="btn pequeno" data-ep-pasta="${esc(e.episodio)}"${d.podeEscrever ? '' : ' disabled'} title="hoje: ${esc(e.pasta.nome)}">Renomear a pasta</button>`
      : e.pastaLink ? `<button class="btn sutil pequeno" data-ep-abrir="${esc(e.pastaLink)}">Pasta ↗</button>` : '';
    const corte = andando ? `<span class="an-andando"><i class="pulso"></i>${esc(andando)}…</span>`
      : feita ? `<button class="btn ${estado.epAberto === e.episodio ? '' : 'sutil '}pequeno" data-ep-ver="${esc(e.episodio)}">${estado.epAberto === e.episodio ? 'Fechar a análise' : 'Ver a análise'}</button>`
      : noDrive ? `<button class="btn pequeno" data-analisar="${esc(e.episodio)}"${an.projeto ? '' : ' disabled'}>Analisar o corte</button>` : '';
    return `<article class="ep${e.etapa === 'publicado' ? ' no-ar' : ''}" data-ep-solta="${esc(e.episodio)}">
      <div class="ep-num">${esc(e.episodio)}</div>
      <div class="ep-corpo">
        <div class="ep-linha1"><input class="ep-titulo" data-ep-titulo="${esc(e.episodio)}" value="${esc(e.titulo)}" placeholder="Escreva o título do ${esc(e.episodio)}…">
          <div class="ep-trilha">${ETAPAS_EP.map(([k, rot], i) => `<span class="${i < em ? 'feita' : i === em ? 'agora' : ''}" title="${rot}">${i === em ? rot : ''}</span>`).join('')}</div></div>
        ${!e.titulo && (e.titulos.length || e.pauta?.titulo) ? `<div class="ep-sugestoes"><span class="yt-sobre">Usar</span>${[...new Set([e.pauta?.titulo, ...e.titulos].filter(Boolean))].slice(0, 4).map((t) => `<button class="yt-chip" data-ep-usar="${esc(e.episodio)}" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
        <div class="ep-pe"><div class="ep-tem">${tem.map((t) => `<span class="yt-chip">${esc(t)}</span>`).join('')}</div>
          <div class="ep-acoes">${corte}${pasta}
            ${e.pauta || e.pautaDoRoteiro ? `<button class="btn sutil pequeno" data-ep-pauta="${esc(e.pautaDoRoteiro || e.pauta.id)}">${e.temRoteiro ? 'Roteiro' : 'Pauta'}</button>` : ''}
            <button class="btn sutil pequeno" data-ep-diretor="${esc(e.episodio)}">Diretor${e.conversa ? ` · ${e.conversa}` : ''}</button></div></div>
        ${feita && estado.epAberto === e.episodio ? analiseCompacta(feita) : ''}
      </div></article>`;
  };

  caixa.innerHTML = `
    ${!d.podeEscrever ? `<div class="frase ep-aviso"><div><b>Para o app criar a pasta do episódio no Drive</b>, conecte o Google em Ajustes (uma vez). O app só <b>cria e renomeia pasta</b>.</div><button class="btn" id="ep-conectar">Ir aos Ajustes</button></div>` : ''}
    <div class="ep-barra"><span class="mini">Arraste o vídeo editado (baixa resolução) em cima de um episódio para analisar o corte.</span>
      <button class="btn pequeno" id="ep-novo">+ ${esc(d.proximo)}</button></div>
    <div class="ep-lista">${d.lista.map(cartao).join('') || '<div class="vazio">Nenhum episódio ainda.</div>'}</div>`;

  const salvarTitulo = async (episodio, titulo) => { if (await tentar(() => api.episodioDefinir({ episodio, titulo }))) mostrarEpisodios(); };
  caixa.querySelectorAll('[data-ep-titulo]').forEach((i) => {
    const antes = i.value;
    i.addEventListener('keydown', (ev) => ev.key === 'Enter' && i.blur());
    i.addEventListener('blur', () => { const t = i.value.trim(); if (t && t !== antes) salvarTitulo(i.dataset.epTitulo, t); else i.value = antes; });
  });
  caixa.querySelectorAll('[data-ep-usar]').forEach((b) => b.addEventListener('click', () => salvarTitulo(b.dataset.epUsar, b.dataset.t)));
  caixa.querySelectorAll('[data-ep-pasta]').forEach((b) => b.addEventListener('click', async () => {
    const ep = b.dataset.epPasta;
    const campo = caixa.querySelector(`[data-ep-titulo="${ep}"]`);
    const digitado = campo?.value.trim() || '';
    b.disabled = true;
    b.textContent = 'criando…';
    // o título digitado e ainda não salvo vai primeiro: o clique chega antes do salvar do campo,
    // e o app diria "defina o título" com o título escrito na tela
    if (digitado && digitado !== campo.defaultValue.trim() && !(await tentar(() => api.episodioDefinir({ episodio: ep, titulo: digitado })))) return mostrarEpisodios();
    if (!digitado && campo) { campo.focus(); campo.classList.add('falta'); erro(`Escreva o título do ${ep} aqui: ele vira o nome da pasta no Drive.`); b.disabled = false; b.textContent = 'Criar pasta no Drive'; return; }
    await tentar(() => api.episodioPasta({ episodio: ep }));
    mostrarEpisodios();
  }));
  caixa.querySelectorAll('[data-ep-abrir]').forEach((b) => b.addEventListener('click', () => tentar(() => api.abrirLink({ link: b.dataset.epAbrir }))));
  caixa.querySelectorAll('[data-ep-diretor]').forEach((b) => b.addEventListener('click', () => { estado.conversa = b.dataset.epDiretor; ir('diretor'); }));
  caixa.querySelectorAll('[data-ep-pauta]').forEach((b) => b.addEventListener('click', () => { estado.pautaAberta = b.dataset.epPauta; ir('equipe'); }));
  caixa.querySelectorAll('[data-ep-ver]').forEach((b) => b.addEventListener('click', () => { estado.epAberto = estado.epAberto === b.dataset.epVer ? null : b.dataset.epVer; mostrarEpisodios(); }));
  $('#ep-conectar')?.addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    ev.target.textContent = 'aguardando o navegador…';
    // a conexão do Google é uma só, e já escreve: conecta-se em Ajustes
    ir('ajustes');
  });
  $('#ep-novo').addEventListener('click', () => {
    // o cartão novo nasce só na tela; vira episódio quando o título é escrito
    if ($('#ep-rascunho')) return $('#ep-rascunho input').focus();
    $('.ep-lista').insertAdjacentHTML('afterbegin', `<article class="ep" id="ep-rascunho"><div class="ep-num">${esc(d.proximo)}</div><div class="ep-corpo"><input class="ep-titulo" placeholder="O título do ${esc(d.proximo)} — Enter para guardar"></div></article>`);
    const i = $('#ep-rascunho input');
    i.focus();
    i.addEventListener('keydown', (ev) => ev.key === 'Enter' && i.blur());
    i.addEventListener('blur', () => (i.value.trim() ? salvarTitulo(d.proximo, i.value.trim()) : $('#ep-rascunho').remove()));
  });

  // a análise do corte: pelo botão (do Drive) ou soltando o arquivo em cima do episódio
  const analisarEp = async (episodio, arquivo) => {
    const p = api.analisarEpisodio({ episodio, arquivo });
    setTimeout(mostrarEpisodios, 300);
    if (await tentar(() => p)) estado.epAberto = episodio;
    if (estado.tela === 'episodios') mostrarEpisodios();
  };
  caixa.querySelectorAll('[data-analisar]').forEach((b) => b.addEventListener('click', () => analisarEp(b.dataset.analisar)));
  caixa.querySelectorAll('[data-ep-solta]').forEach((c) => {
    c.addEventListener('dragover', (ev) => { ev.preventDefault(); c.classList.add('sobre'); });
    c.addEventListener('dragleave', () => c.classList.remove('sobre'));
    c.addEventListener('drop', (ev) => {
      ev.preventDefault();
      c.classList.remove('sobre');
      const f = ev.dataTransfer.files[0];
      if (f) analisarEp(c.dataset.epSolta, api.caminhoDoArquivo(f));
    });
  });
  caixa.querySelectorAll('[data-shorts-do]').forEach((b) => b.addEventListener('click', async () => {
    const p = api.canalRodar({ agente: 'cortes', episodio: b.dataset.shortsDo });
    b.disabled = true;
    b.textContent = 'o Cortes está escrevendo…';
    // deu certo ou não, vai para a aba Shorts: é lá que ficam as propostas, ou o motivo da falha
    await tentar(() => p);
    ir('shorts');
  }));
  ligarCortes(caixa);
  if (Object.keys(an.andando).length) setTimeout(() => estado.tela === 'episodios' && mostrarEpisodios(), 4000);
}

/*
 * Referências. Um nicho por vez. Cada bloco responde uma pergunta: o que eu faço com isso? quem está
 * fora da curva? que título serve de modelo? O texto longo é cortado na fonte (radar.validarAnalise
 * recusa).
 */
estado.radarNicho = null;
estado.radarOnde = 'br';

async function mostrarRadar() {
  const caixa = $(`#caixa-${estado.tela}`);
  const d = await tentar(() => api.radar());
  if (!d || estado.tela !== 'radar' || !caixa) return;
  const r = d.radar;
  const a = r?.analise || {};
  const nichos = r ? r.nichos : [];
  const nicho = nichos.find((n) => n.id === estado.radarNicho) || nichos[0];
  const videos = new Map((r?.nichos || []).flatMap((n) => Object.keys(PRATELEIRA).flatMap((k) => (n[k] || []).map((v) => [v.id, { ...v, nicho: n.id }]))));
  // análise antiga não dizia o nicho: descobre pelo vídeo de referência
  const doNicho = (x) => (x.nicho ? x.nicho === nicho.id : (x.ids || []).some((id) => videos.get(id)?.nicho === nicho.id));
  const onde = estado.radarOnde;
  const lista = nicho ? [...(nicho[`${onde}Longo`] || []), ...(nicho[`${onde}Curto`] || [])].sort((x, y) => y.foraDaCurva - x.foraDaCurva).slice(0, 8) : [];
  const maior = Math.max(1, ...lista.map((v) => v.foraDaCurva));
  const usar = nicho ? [...(a.ideias || []).filter(doNicho).map((i) => ({ cabeca: i.ideia, apoio: i.como, chip: i.encaixe, ids: i.ids })), ...(a.novidades || []).filter(doNicho).map((n) => ({ cabeca: n.novidade, apoio: n.como_trazer, chip: 'de fora', fora: true, ids: n.ids }))] : [];
  const mini = (id) => (d.thumbs[id] ? `<img src="${d.thumbs[id]}" alt="" data-yt-link="${esc(`https://youtu.be/${id}`)}" title="${esc(videos.get(id)?.titulo || 'Abrir no YouTube')}">` : '');

  caixa.innerHTML = `
    <div class="rf-topo">
      <div class="rf-nichos">${nichos.map((n) => `<button class="${n === nicho ? 'on' : ''}" data-rd-nicho="${esc(n.id)}">${esc(n.nome)}</button>`).join('')}</div>
      <div class="rf-acoes"><span class="mini">${d.andando ? `<i class="pulso"></i> ${esc(d.andando)}…` : r ? `varrido ${quandoFoi(r.em)}` : ''}</span>
        <button class="btn sutil pequeno" id="rd-atualizar"${d.andando || !d.temChave ? ' disabled' : ''}>${r ? 'Varrer de novo' : 'Varrer agora'}</button></div>
    </div>

    ${!r ? '<div class="vazio">Clique em "Varrer agora": o app busca os vídeos fora da curva nos seus nichos, olha as thumbs e diz o que dá para usar.</div>' : `
    <div class="rf-resumo">${curto(a.resumo, 2)}</div>

    <section class="rf-secao">
      <div class="rf-cabeca"><h3>Para usar agora</h3><span class="mini">${usar.length} ideia(s) em ${esc(nicho.nome)}</span></div>
      ${usar.length ? `<div class="rf-usar">${usar.map((u) => `<article class="rf-ideia${u.fora ? ' fora' : ''}">
        <div class="rf-ideia-thumb">${mini((u.ids || [])[0])}</div>
        <div class="rf-ideia-corpo"><span class="yt-chip">${esc(u.chip || '')}</span>
          <b>${curto(u.cabeca, 2)}</b>${u.apoio ? `<p>${curto(u.apoio, 2)}</p>` : ''}
          <div class="linha-btn"><button class="btn pequeno" data-rf-diretor="${esc(u.cabeca)}">Levar ao Diretor</button>
            ${(u.ids || [])[0] ? `<button class="btn sutil pequeno" data-yt-link="${esc(`https://youtu.be/${u.ids[0]}`)}">Ver a referência</button>` : ''}</div>
        </div></article>`).join('')}</div>` : '<div class="mini">Nada marcado para este nicho nesta varredura.</div>'}
    </section>

    <section class="rf-secao">
      <div class="rf-cabeca"><h3>Quem está fora da curva</h3>
        <div class="rf-onde"><button class="${onde === 'br' ? 'on' : ''}" data-rd-onde="br">Brasil</button><button class="${onde === 'mundo' ? 'on' : ''}" data-rd-onde="mundo">Lá fora</button></div></div>
      ${lista.length ? `<div class="rf-ranking">${lista.map((v) => `<div class="rf-linha" data-yt-link="${esc(v.link)}" title="Abrir no YouTube">
        <div class="rf-linha-thumb">${d.thumbs[v.id] ? `<img src="${d.thumbs[v.id]}" alt="">` : ''}</div>
        <div class="rf-linha-meio"><div class="rf-linha-titulo">${esc(v.titulo)}</div>
          <div class="cn-barra${v.formato === 'curto' ? ' curto' : ''}"><i style="width:${Math.max(2, (v.foraDaCurva / maior) * 100).toFixed(1)}%"></i></div>
          <div class="mini">${esc(v.canal)} · ${v.inscritos === null ? 'inscritos ocultos' : `${mil(v.inscritos)} inscritos`} · ${v.formato === 'curto' ? 'Short' : `${Math.round(v.segundos / 60)} min`}</div></div>
        <div class="rf-linha-num"><b>${num(v.foraDaCurva, v.foraDaCurva >= 10 ? 0 : 1)}×</b><span>${mil(v.views)} views</span></div>
        <button class="btn sutil pequeno" data-copiar-canal="${esc(v.titulo)}" data-parar>Copiar título</button>
      </div>`).join('')}</div>
      <div class="cn-legenda"><span><i></i>vídeo</span><span><i class="curto"></i>Short</span><span class="mini">× = views ÷ inscritos do canal: quanto o vídeo passou do tamanho de quem postou</span></div>`
      : `<div class="mini">Nenhum vídeo ${onde === 'br' ? 'em português' : 'de fora'} passou do corte neste nicho. Veja ${onde === 'br' ? '"Lá fora"' : '"Brasil"'}.</div>`}
    </section>

    <div class="rf-duas">
      <section class="rf-secao">
        <div class="rf-cabeca"><h3>Títulos que funcionam</h3></div>
        ${(a.titulos || []).map((t) => `<div class="rf-padrao"><div class="yt-sobre">${esc(t.padrao)}</div>
          ${t.modelo ? `<div class="rf-modelo"><span>${esc(t.modelo)}</span><button class="btn sutil pequeno" data-copiar-canal="${esc(t.modelo)}">Copiar</button></div>` : ''}
          <div class="mini">${curto(t.como_usar, 2)}</div></div>`).join('')}
      </section>
      <section class="rf-secao">
        <div class="rf-cabeca"><h3>Thumbs que funcionam</h3></div>
        ${(a.thumbs || []).map((t) => `<div class="rf-padrao rf-thumbs"><div class="rf-thumbs-imgs">${(t.exemplos || []).slice(0, 2).map(mini).join('')}</div>
          <div><b>${curto(t.padrao, 2)}</b><div class="mini">${curto(t.como_usar, 2)}</div></div></div>`).join('')}
      </section>
    </div>

    <section class="rf-secao">
      <div class="rf-cabeca"><h3>Canais para seguir</h3></div>
      <div class="rf-canais">${(a.canais || []).map((c) => `<button class="rf-canal" data-yt-link="${esc(c.link)}" title="Abrir o canal"><b>${esc(c.canal)}</b><span>${curto(c.por_que, 2)}</span></button>`).join('')}</div>
    </section>`}

    <section class="rf-secao">
      <div class="rf-cabeca"><h3>Vale gravar sobre isso?</h3>
        <div class="rf-avaliar"><input id="rd-tema" placeholder="ex.: como montar uma mesa de jantar"><button class="btn pequeno" id="rd-avaliar"${d.andando || !d.temChave ? ' disabled' : ''}>Avaliar</button></div></div>
      ${d.temas.map((t) => {
        const av = t.analise?.avaliacao || {};
        const n = Math.round(av.nota || 0);
        return `<details class="rf-tema"><summary><span class="rd-nota n${n >= 7 ? 'boa' : n >= 5 ? 'media' : 'fraca'}">${esc(av.nota ?? '—')}</span><b>${esc(t.tema)}</b><span class="yt-chip">${esc(av.veredito || '')}</span></summary>
          <p>${esc(av.por_que || '')}</p>
          ${av.titulo_sugerido ? `<div class="rf-modelo"><span>${esc(av.titulo_sugerido)}</span><button class="btn sutil pequeno" data-copiar-canal="${esc(av.titulo_sugerido)}">Copiar</button></div>` : ''}
          ${av.thumb_sugerida ? `<div class="mini">Thumb: ${esc(av.thumb_sugerida)}</div>` : ''}</details>`;
      }).join('') || '<div class="mini">Escreva um tema: o app mede a procura e a concorrência no YouTube e dá uma nota de 0 a 10.</div>'}
    </section>`;

  $('#rd-atualizar').addEventListener('click', async () => {
    const p = api.radarAtualizar();
    setTimeout(mostrarRadar, 300);
    await tentar(() => p);
    mostrarRadar();
  });
  const avaliar = async () => {
    const tema = $('#rd-tema').value.trim();
    if (tema.length < 3) return erro('diga o tema a avaliar');
    const p = api.radarTema({ tema });
    setTimeout(mostrarRadar, 300);
    await tentar(() => p);
    mostrarRadar();
  };
  $('#rd-avaliar').addEventListener('click', avaliar);
  $('#rd-tema').addEventListener('keydown', (e) => e.key === 'Enter' && avaliar());
  caixa.querySelectorAll('[data-rd-nicho]').forEach((b) => b.addEventListener('click', () => { estado.radarNicho = b.dataset.rdNicho; mostrarRadar(); }));
  caixa.querySelectorAll('[data-rd-onde]').forEach((b) => b.addEventListener('click', () => { estado.radarOnde = b.dataset.rdOnde; mostrarRadar(); }));
  caixa.querySelectorAll('[data-parar]').forEach((b) => b.addEventListener('click', (ev) => ev.stopPropagation()));
  // a ideia vai para a conversa geral já escrita: é só apertar Enter (ou mudar o texto)
  caixa.querySelectorAll('[data-rf-diretor]').forEach((b) => b.addEventListener('click', () => {
    estado.dirRascunho = `Quero usar esta referência no canal: "${b.dataset.rfDiretor}". Em qual episódio encaixa e o que eu gravo?`;
    estado.conversa = 'geral';
    ir('diretor');
  }));
  ligarCopiar(caixa);
  ligarLinksYoutube(caixa);
  ligarCortes(caixa);
  if (d.andando) setTimeout(() => estado.tela === 'radar' && mostrarRadar(), 3000);
}

/** A última falha de um agente, à vista até dar certo ou ser fechada (o aviso comum some em 6 s). */
// ── a Equipe do canal ──

/*
 * Os agentes que cruzam o canal com o negócio e entregam o trabalho pronto. Só rodam no botão. Cada um
 * leva de segundos a alguns minutos; a escalação mostra quem está trabalhando, e a aba se redesenha
 * quando ele termina.
 */
const EQUIPE = [
  { agente: 'leitura', nome: 'Leitura', papel: 'os números do canal, se você os trouxer', sigla: 'Le' },
  { agente: 'pauta', nome: 'Pauta', papel: 'o próximo capítulo da série', sigla: 'Pa' },
  { agente: 'roteiro', nome: 'Roteiro', papel: 'cenas, fala e teleprompter', sigla: 'Ro', porPauta: true },
  { agente: 'titulos', nome: 'Títulos', papel: 'títulos com emoji e thumbs', sigla: 'Ti', porPauta: true },
  { agente: 'busca', nome: 'Busca', papel: 'hashtags e título que atraem', sigla: 'Bu', porPauta: true },
  { agente: 'cortes', nome: 'Cortes', papel: 'propõe os trechos (tela Vídeos curtos)', sigla: 'Sh', porPauta: true },
];
// "Refazer" sozinho é ambíguo: no cartão da pauta ficariam dois lado a lado
const REFAZER = { leitura: 'Refazer', pauta: 'Novas pautas', comunidade: 'Sugerir de novo', roteiro: 'Refazer roteiro', titulos: 'Refazer títulos', busca: 'Medir de novo', cortes: 'Propor de novo' };

async function chamarAgente(agente, extra = {}) {
  const promessa = api.canalRodar({ agente, ...extra });
  // redesenha já com o agente "trabalhando" (o main marca antes de começar)
  setTimeout(() => CARREGAR[estado.tela]?.(), 150);
  const r = await tentar(() => promessa);
  if (r?.vazio) erro(r.motivo);
  CARREGAR[estado.tela]?.();
}

function botaoAgente(c, agente, rotulo, { pautaId, classe = 'btn', jaTem = false } = {}) {
  const chave = pautaId ? `${agente}:${pautaId}` : agente;
  const ocupado = c.rodando.includes(chave);
  return `<button class="${classe}${ocupado ? ' trabalhando' : ''}" data-agente="${agente}"${pautaId ? ` data-pauta="${esc(pautaId)}"` : ''}${ocupado || c.semClaude ? ' disabled' : ''}>${ocupado ? 'trabalhando…' : jaTem ? REFAZER[agente] : rotulo}</button>`;
}

/** Quando cada agente entregou pela última vez: é o que a escalação mostra. */
function ultimaEntrega(c, agente) {
  if (agente === 'leitura') return c.leitura?.em;
  if (agente === 'pauta') return c.pautas?.em;
  const onde = { comunidade: 'respostas', roteiro: 'roteiros', titulos: 'titulos', busca: 'busca', cortes: 'shorts' }[agente];
  const datas = Object.values(c[onde] || {});
  return datas.map((x) => x.em).sort().pop();
}

const fonte = (f) => `<span class="yt-fonte">${esc(f)}</span>`;

/*
 * A análise do vídeo editado: do Drive (1. Editado!) ou arrastado. O que ela descobre vai para o
 * Diretor e o roteirista, e dá os 3 Shorts do episódio.
 */
async function mostrarEquipe() {
  const caixa = $(`#caixa-${estado.tela}`);
  const c = await tentar(() => api.canal());
  if (!c || estado.tela !== 'equipe' || !caixa) return;
  const l = c.leitura;
  const pautas = c.pautas?.lista || [];
  if (!estado.pautaAberta || !pautas.some((p) => p.id === estado.pautaAberta)) estado.pautaAberta = c.pautas?.recomendada || pautas[0]?.id || null;
  const aberta = pautas.find((p) => p.id === estado.pautaAberta);

  caixa.innerHTML = `
    ${c.semClaude ? '<div class="frase atencao">A equipe trabalha pelo Claude Code instalado neste computador (a sua assinatura, sem chave de API). Instale e faça login uma vez no terminal: <b>claude</b>.</div>' : ''}
    <div class="yt-equipe">
      <section class="yt-leitura">
        <div class="yt-sobre">Leitura da semana${l ? ` · ${quandoFoi(l.em)}` : ''}</div>
        ${l ? `
          <h2 class="yt-manchete">${esc(l.manchete)}</h2>
          <div class="yt-acao"><div class="yt-sobre">A única coisa a fazer</div><div class="yt-acao-texto">${esc(l.recomendacao.acao)}</div><div class="yt-acao-porque">${esc(l.recomendacao.por_que)}</div></div>
          <ol class="yt-fatos">${l.fatos.map((f) => `<li><span>${esc(f.fato)}</span>${fonte(f.fonte)}</li>`).join('')}</ol>
          <div class="yt-cruzamento"><div class="yt-sobre">Canal × negócio</div>${esc(l.canal_x_negocio)}</div>
          ${l.cuidado ? `<div class="yt-cuidado"><b>Cuidado ao concluir:</b> ${esc(l.cuidado)}</div>` : ''}`
        : `<h2 class="yt-manchete apagada">O que o canal está dizendo sobre o negócio?</h2>
           <p class="yt-texto">A Leitura olha os números do canal e devolve o que aconteceu e a única coisa a fazer. Ela precisa do arquivo de números (opcional, em Configurar).</p>
           ${botaoAgente(c, 'leitura', 'Fazer a leitura')}`}
      </section>

      <aside class="yt-escalacao">
        <div class="yt-sobre">Sua equipe</div>
        ${EQUIPE.map((m) => {
          const ocupado = c.rodando.some((k) => k === m.agente || k.startsWith(`${m.agente}:`));
          const em = ultimaEntrega(c, m.agente);
          return `<div class="yt-membro${ocupado ? ' ocupado' : ''}">
            <div class="yt-sigla">${m.sigla}</div>
            <div class="yt-membro-txt"><b>${m.nome}</b><span>${m.papel}</span></div>
            <div class="yt-membro-estado">${ocupado ? '<i class="pulso"></i>trabalhando' : em ? `<i class="ok"></i>${quandoFoi(em)}` : '<i></i>ainda não'}</div>
            ${m.porPauta ? '' : botaoAgente(c, m.agente, 'Rodar', { jaTem: !!em, classe: 'btn sutil pequeno' })}
          </div>`;
        }).join('')}
        <div class="mini yt-escalacao-nota">Roteiro, Títulos e Busca trabalham a partir de uma pauta (a Busca também conserta os títulos dos Shorts que só têm hashtag). Ninguém publica nada: você revisa e decide.</div>
      </aside>
    </div>

    <section class="yt-capitulo">
      <div class="yt-secao-topo"><div><div class="yt-sobre">Próximo capítulo${c.pautas ? ` · ${quandoFoi(c.pautas.em)}` : ''}</div><h3>As pautas da equipe</h3></div>
        ${pautas.length ? botaoAgente(c, 'pauta', 'Propor pautas', { jaTem: true, classe: 'btn sutil pequeno' }) : ''}</div>
      ${pautas.length ? `
        <div class="yt-pautas">${pautas.map((p) => `<button class="yt-pauta${p.id === estado.pautaAberta ? ' on' : ''}" data-abrir-pauta="${esc(p.id)}">
          <span class="yt-pauta-ep">${esc(p.episodio)}${p.id === c.pautas.recomendada ? ' · recomendada' : ''}</span>
          <b>${esc(p.titulo_provisorio)}</b><span class="yt-pauta-q">${esc(p.pergunta)}</span>
          <span class="yt-pauta-tem">${c.roteiros[p.id] ? '<i>roteiro</i>' : ''}${c.titulos[p.id] ? '<i>títulos</i>' : ''}</span></button>`).join('')}</div>
        ${aberta ? detalhePauta(c, aberta) : ''}`
      : `<div class="yt-vazio-pauta"><p class="yt-texto">2 ou 3 pautas para o próximo episódio da série, com a prova tirada do app. Aprovada, vira roteiro com teleprompter e títulos.</p>${botaoAgente(c, 'pauta', 'Propor pautas')}</div>`}
    </section>`;

  $$('[data-agente]').forEach((b) => b.addEventListener('click', () => chamarAgente(b.dataset.agente, { pautaId: b.dataset.pauta })));
  $$('[data-abrir-pauta]').forEach((b) => b.addEventListener('click', () => { estado.pautaAberta = b.dataset.abrirPauta; mostrarEquipe(); }));
  $$('[data-teleprompter]').forEach((b) => b.addEventListener('click', () => tentar(() => api.canalTeleprompter({ pautaId: b.dataset.teleprompter }))));
  $$('[data-ver-roteiro]').forEach((b) => b.addEventListener('click', () => {
    const d = document.getElementById('yt-roteiro');
    d.hidden = !d.hidden;
    b.textContent = d.hidden ? 'Ler o roteiro' : 'Fechar o roteiro';
  }));
  ligarCopiar(caixa);
  // se algum agente ainda está trabalhando, confere de novo daqui a pouco
  if (c.rodando.length) setTimeout(() => estado.tela === 'equipe' && mostrarEquipe(), 4000);
}

/** O que a Busca entregou: título, hashtags em chips (a ordem importa: as 3 primeiras aparecem), descrição e o porquê. */
function blocoBusca(b) {
  const tudo = `${b.titulo}\n\n${b.descricao}`;
  return `<div class="yt-busca">
    <div class="yt-busca-titulo"><span>${esc(b.titulo)}</span><button class="btn sutil pequeno" data-copiar-canal="${esc(b.titulo)}">Copiar título</button></div>
    <div class="yt-tags">${b.hashtags.map((h, i) => `<span class="yt-tag${i < 3 ? ' visivel' : ''}">${esc(h)}</span>`).join('')}<button class="btn sutil pequeno" data-copiar-canal="${esc(b.hashtags.join(' '))}">Copiar hashtags</button></div>
    <div class="yt-busca-desc">${esc(b.descricao)}</div>
    <div class="linha-btn"><button class="btn pequeno" data-copiar-canal="${esc(tudo)}">Copiar título + descrição</button></div>
    <details class="yt-porque"><summary>Por que essas</summary>${esc(b.porQue)}</details>
  </div>`;
}

function detalhePauta(c, p) {
  const rot = c.roteiros[p.id];
  const tit = c.titulos[p.id];
  const id = esc(p.id);
  const minutos = rot ? Math.round(rot.cenas.reduce((s, x) => s + Number(x.segundos || 0), 0) / 60) : 0;
  return `<div class="yt-detalhe">
    <div class="yt-detalhe-esq">
      <div class="yt-pergunta"><span class="yt-sobre">A pergunta do episódio</span>${esc(p.pergunta)}</div>
      <div class="yt-gancho"><span class="yt-sobre">Deixa para o próximo</span>${esc(p.pergunta_seguinte)}</div>
      <p class="yt-texto">${esc(p.por_que_agora)}</p>
      <div class="yt-sobre">A prova (do app)</div>
      <ul class="yt-provas">${p.prova.map((x) => `<li><span>${esc(x.fato)}</span>${fonte(x.fonte)}</li>`).join('')}</ul>
    </div>
    <div class="yt-detalhe-dir">
      <div class="yt-sobre">Gravar de B-roll</div>
      <ul class="yt-broll">${p.broll.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
      ${p.short ? `<div class="yt-short"><div class="yt-sobre">O vídeo curto que sai daqui</div>${esc(p.short)}</div>` : ''}
    </div>

    <div class="yt-entregas">
      <div class="yt-entrega">
        <div class="yt-entrega-topo"><div><div class="yt-sobre">Roteiro</div><b>${rot ? `${esc(rot.titulo_de_trabalho)}` : 'Ainda não escrito'}</b>${rot ? `<span class="mini"> · ${rot.cenas.length} cenas · ~${minutos} min</span>` : ''}</div>
          <div class="linha-btn">${rot ? `<button class="btn pequeno" data-teleprompter="${id}">▶ Teleprompter</button><button class="btn sutil pequeno" data-ver-roteiro>Ler o roteiro</button>` : ''}${botaoAgente(c, 'roteiro', 'Escrever roteiro', { pautaId: p.id, jaTem: !!rot, classe: rot ? 'btn sutil pequeno' : 'btn pequeno' })}</div></div>
        ${rot ? `<div id="yt-roteiro" class="yt-roteiro" hidden>${rot.cenas.map((x) => `<div class="yt-cena"><div class="yt-cena-n">${esc(x.n ?? '')}</div><div><b>${esc(x.titulo)}</b> <span class="mini">${esc(x.segundos)} s</span><div class="yt-cena-fala">${esc(x.fala)}</div>${x.broll ? `<div class="yt-cena-broll">${esc(x.broll)}</div>` : ''}</div></div>`).join('')}</div>` : ''}
      </div>

      <div class="yt-entrega">
        <div class="yt-entrega-topo"><div><div class="yt-sobre">Títulos e thumbnail</div><b>${tit ? 'Escolha o seu' : 'Ainda não feitos'}</b></div>
          ${botaoAgente(c, 'titulos', 'Criar títulos e thumbs', { pautaId: p.id, jaTem: !!tit, classe: tit ? 'btn sutil pequeno' : 'btn pequeno' })}</div>
        ${tit ? `
          <div class="yt-titulos">${tit.titulos.map((t, i) => `<div class="yt-titulo${i === tit.favorito ? ' favorito' : ''}"><span class="yt-titulo-txt">${esc(t.texto)}</span><span class="yt-chip">${esc(t.angulo || '')}</span><button class="btn sutil pequeno" data-copiar-canal="${esc(t.texto)}">Copiar</button></div>`).join('')}</div>
          <div class="yt-thumbs">${tit.thumbs.map((t) => `<figure class="yt-thumb"><div class="yt-thumb-tela"><span>${esc(t.texto)}</span></div><figcaption>${esc(t.composicao || '')}</figcaption></figure>`).join('')}</div>` : ''}
      </div>

      <div class="yt-entrega">
        <div class="yt-entrega-topo"><div><div class="yt-sobre">Hashtags e busca</div><b>${c.busca?.[p.id] ? 'Medidas na busca do YouTube' : 'Ainda não medidas'}</b></div>
          ${botaoAgente(c, 'busca', 'Medir e sugerir', { pautaId: p.id, jaTem: !!c.busca?.[p.id], classe: c.busca?.[p.id] ? 'btn sutil pequeno' : 'btn pequeno' })}</div>
        ${c.busca?.[p.id] ? blocoBusca(c.busca[p.id]) : '<div class="mini" style="margin-top:8px">Mede no YouTube o que as pessoas digitam e quanto cada hashtag rende no Brasil, e escolhe 3 a 5 com o número que justifica. ~800 unidades da cota diária (de 10 mil).</div>'}
      </div>
    </div>
  </div>`;
}


// ── ajustes ─────────────────────────────────────────────────────────────────────────

/**
 * O que a CLI configura, com botão: quem usa o app instalado não tem terminal (google
 * cliente/conectar, drive pasta, projeto).
 */
async function mostrarAjustes() {
  mostrarConfigurar();
  const caixa = $('#ajustes-conteudo');
  const [a, e3] = await Promise.all([tentar(() => api.ajustes()), tentar(() => api.entregas())]);
  if (!a || !e3 || estado.tela !== 'ajustes') return;
  const p = a.perfil;
  const nichos = p.nichos.map((n) => `${n.nome}: ${n.buscas.join(', ')}${n.fora.length ? ` | ${n.fora.join(', ')}` : ''}`).join('\n');
  caixa.innerHTML = `
    <div class="aj-bloco">
      <h3>O seu canal</h3>
      <div class="mini">É daqui que a equipe de agentes sabe para quem trabalha. Fica só neste computador.</div>
      <div class="aj-campos">
        <label>Nome do canal<input data-pf="canal" value="${esc(p.canal)}"></label>
        <label>Quem grava<input data-pf="criador" value="${esc(p.criador)}"></label>
        <label class="largo">Do que o canal fala<input data-pf="assunto" value="${esc(p.assunto)}" placeholder="ex.: marcenaria para iniciantes"></label>
        <label>@ do perfil<input data-pf="arroba" value="${esc(p.arroba)}"></label>
        <label>Site<input data-pf="site" value="${esc(p.site)}"></label>
        <label>Cor da marca<input data-pf="cor" value="${esc(p.cor)}" spellcheck="false"></label>
        <label>Cor da palavra falada<input data-pf="corLegenda" value="${esc(p.corLegenda)}" spellcheck="false"></label>
        <label class="largo">Logo<input data-pf="logo" value="${esc(p.logo)}" placeholder="logo.svg (em motor/public/canal)" spellcheck="false"></label>
        <label>Hashtag da série<input data-pf="hashtagSerie" value="${esc(p.hashtagSerie)}" placeholder="#meucanal"></label>
        <label>Hashtags do nicho<input data-pf="hashtags" value="${esc(p.hashtags.join(', '))}"></label>
        <label class="largo">Nichos das Referências, um por linha<textarea id="pf-nichos" rows="3" placeholder="Marcenaria: móveis sob medida, marcenaria iniciante | woodworking for beginners">${esc(nichos)}</textarea></label>
        <label class="largo">Palavras que um vídeo precisa ter para contar como referência<input data-pf="termos" value="${esc(p.termos.join(', '))}" placeholder="vazio: vale tudo que a busca trouxer"></label>
      </div>
      <div class="linha-btn"><button class="btn" id="pf-ok">Guardar</button><button class="btn sutil" id="pf-textos">${a.textos.every((x) => x.criado) ? 'Abrir os textos do canal' : 'Criar os textos do canal'}</button></div>
      <div class="mini">Os textos do canal são três arquivos: a bíblia (a história e as regras), o estilo de edição e os episódios. Quanto mais completos, melhor a equipe escreve.</div>
    </div>
    <div class="aj-bloco">
      <h3>Google</h3>
      <div class="mini">${a.google.conectado ? `Conectado neste computador desde ${esc(quandoFoi(a.google.conectadoEm))}. É por ele que o vídeo curto vai ao Drive.` : 'Não conectado neste computador. Sem ele o vídeo curto não vai ao Drive.'}</div>
      ${a.temCliente ? '' : `<div class="linha-btn"><input id="aj-cliente-id" placeholder="ID do cliente OAuth" autocomplete="off"><input id="aj-cliente-segredo" placeholder="segredo" autocomplete="off"><button class="btn sutil" id="aj-cliente">Guardar</button></div>`}
      <div class="linha-btn"><button class="btn" id="aj-google"${a.temCliente ? '' : ' disabled'}>${a.google.conectado ? 'Conectar de novo' : 'Conectar o Google'}</button></div>
    </div>
    <div class="aj-bloco">
      <h3>Pasta do canal no Drive</h3>
      <div class="mini">A pasta do canal, com uma pasta “Youtube” dentro e uma por episódio. ${a.pasta ? `Agora: ${esc(a.pasta)}` : 'Ainda não configurada.'}</div>
      <div class="linha-btn"><input id="aj-pasta" placeholder="link da pasta (…/drive/folders/…)" value="${esc(a.pasta || '')}"><button class="btn sutil" id="aj-pasta-ok">Guardar</button></div>
    </div>
    <div class="aj-bloco">
      <h3>Números do canal (opcional)</h3>
      <div class="mini">Se outro programa seu deixar os números do canal na raiz da pasta, a equipe pensa com eles. O formato está no GUIA-DA-IA.md. ${e3.fatos ? `Números de ${esc(quandoFoi(e3.fatos))}` : 'Nenhum número recebido'}${e3.desempenho ? ` · métrica de ${esc(quandoFoi(e3.desempenho))}` : ''}.</div>
      <div class="linha-btn"><button class="btn sutil" id="aj-numeros">Trazer do Drive agora</button></div>
    </div>
    <div class="aj-bloco">
      <h3>Chave de API do YouTube</h3>
      <div class="mini">Para as Referências e a medição de hashtags. É sua e fica neste computador. ${a.temChaveYoutube ? 'Guardada.' : 'Ainda não guardada.'}</div>
      <div class="linha-btn"><input id="aj-yt" placeholder="AIza…" autocomplete="off" spellcheck="false"><button class="btn sutil" id="aj-yt-ok">Guardar</button></div>
    </div>
    <div class="aj-bloco">
      <h3>Motor de vídeo</h3>
      <div class="mini">${esc(a.projeto.dir)} · ${a.projeto.existe ? (a.projeto.instalado ? 'instalado' : 'falta instalar: use o botão na tela Vídeos curtos') : 'falta instalar: use o botão na tela Vídeos curtos'}</div>
    </div>`;
  $('#pf-ok').addEventListener('click', async () => {
    const campos = Object.fromEntries($$('[data-pf]', caixa).map((c) => [c.dataset.pf, c.value]));
    // "Nome: busca, busca | in english" → um nicho por linha
    campos.nichos = $('#pf-nichos').value.split('\n').filter((l) => l.trim()).map((l) => {
      const k = l.indexOf(':');
      const [buscas, fora = ''] = (k < 0 ? l : l.slice(k + 1)).split('|');
      return { nome: (k < 0 ? l : l.slice(0, k)).trim(), buscas, fora };
    });
    if (await tentar(() => api.perfilDefinir({ campos }))) { erro('Canal guardado.'); estado.passoConfigurar = null; mostrarAjustes(); }
  });
  $('#pf-textos').addEventListener('click', async () => { if (await tentar(() => api.perfilTextos())) mostrarAjustes(); });
  $('#aj-cliente')?.addEventListener('click', async () => {
    if (await tentar(() => api.googleCliente({ clientId: $('#aj-cliente-id').value, clientSecret: $('#aj-cliente-segredo').value }))) mostrarAjustes();
  });
  $('#aj-google').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    ev.target.textContent = 'autorize no navegador…';
    await tentar(() => api.googleConectar());
    mostrarAjustes();
  });
  $('#aj-pasta-ok').addEventListener('click', async () => { if (await tentar(() => api.drivePasta({ link: $('#aj-pasta').value }))) { erro('Pasta do canal guardada.'); mostrarAjustes(); } });
  $('#aj-numeros').addEventListener('click', async (ev) => { ev.target.disabled = true; ev.target.textContent = 'trazendo…'; await tentar(() => api.entregasBuscar()); mostrarAjustes(); });
  $('#aj-yt-ok').addEventListener('click', async () => { if (await tentar(() => api.youtubeChave({ chave: $('#aj-yt').value }))) { erro('Chave do YouTube guardada.'); mostrarAjustes(); } });
}

// ── Hoje ──────────────────────────────────────────────────────────

/*
 * A tela que abre o app dizendo o que fazer agora: o caminho em três estações (escolher → revisar →
 * mandar pro Drive), o "faça isto agora", a fila com miniaturas grandes, o que postar hoje e os
 * enviados da semana. Quem decide a estação de cada Short é o núcleo (core/hoje.js), o mesmo do `hoje`
 * da CLI.
 */
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function diaPorExtenso(dia) {
  const [a, m, d] = dia.split('-').map(Number);
  return `${DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]} · ${d} de ${MESES[m - 1]}`;
}
const saudacao = () => { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };
const nomeEpisodio = (ep) => (ep ? `Episódio ${String(ep).replace(/^V/, '')}` : 'sem episódio');

// a miniatura: o próprio vídeo exportado, parado em 1,5 s; sem vídeo, o título no lugar
function miniaturaHoje(s, { selo = '', classe = '' } = {}) {
  const fundo = s.temVideo
    ? `<video src="short://video/${encodeURIComponent(s.id)}?v=${encodeURIComponent(s.geradoEm || '')}#t=1.5" preload="metadata" muted playsinline></video>`
    : `<div class="hj-sem-video"><span>${esc(s.titulo)}</span></div>`;
  return `<div class="hj-thumb ${classe}">${fundo}${selo}${s.segundos ? `<span class="hj-dur">${segundos(s.segundos)}</span>` : ''}</div>`;
}
const SELO = {
  revisar: (s) => (s.barrado ? '<span class="hj-selo barrado">Barrado</span>' : '<span class="hj-selo vez">Revisar</span>'),
  gerando: () => '<span class="hj-selo">Gerando…</span>',
  ideia: () => '<span class="hj-selo ideia">Ideia da IA</span>',
  enviado: () => '<span class="hj-selo ok">✓ No Drive</span>',
};
const LEGENDA_FILA = { revisar: (s) => (s.barrado ? 'a privacidade barrou: ajuste o trecho' : 'pronto para você ver'), gerando: () => 'exportando agora', ideia: () => 'clique para gerar o vídeo', enviado: () => 'no Drive' };

async function mostrarHoje() {
  const caixa = $('#hoje-caixa');
  const h = await tentar(() => api.hoje());
  if (!h || estado.tela !== 'hoje' || !caixa) return;
  estado.hoje = h;
  atualizarContador(h);
  const c = h.contagem;
  const a = h.agora;
  const estacao = (n, nome, sub, chave, agoraTambem) => `<button class="hj-estacao${agoraTambem ? ' agora' : ''}${n === 1 && c.revisar + c.gerando + c.ideia + c.enviado > 0 ? ' feita' : ''}" data-hj-estacao="${chave}"><span class="hj-num">${n}</span><span><b>${nome}</b><small>${sub}</small></span>${agoraTambem ? '<span class="hj-tag">Agora</span>' : ''}</button>`;
  const cartaoAgora = () => {
    if (a.acao === 'escolher') {
      return `<div class="hj-agora bloco"><div class="hj-agora-vazio"><div class="hj-mais">+</div></div><div>
        <div class="yt-sobre hj-sobre">Faça isto agora</div>
        <h2 class="hj-titulo">Escolha um vídeo</h2>
        <p>A IA assiste o episódio, acha os melhores trechos e monta os vídeos curtos, com legenda e o texto para Shorts, Reels e TikTok. Você só revisa.</p>
        <div class="linha-btn"><button class="btn grande-hj" data-hj="escolher">Fazer vídeos curtos</button></div></div></div>`;
    }
    const s = a.short;
    const texto = {
      revisar: s.barrado ? ['Ajuste', `A privacidade barrou o vídeo: ${s.barrado}. Abra no estúdio, ajuste o trecho e exporte de novo.`, 'Abrir no estúdio'] : ['Revise', `A IA cortou este trecho${s.episodio ? ` do ${nomeEpisodio(s.episodio)}` : ''}, colocou a legenda e escreveu o texto para as três redes. Falta você assistir e aprovar.`, 'Assistir e revisar'],
      gerar: ['Gere', 'O texto está pronto; falta o vídeo. A exportação leva alguns minutos e roda sozinha: dá para fazer outra coisa enquanto isso.', 'Gerar o vídeo'],
      esperar: ['Aguarde', 'Este vídeo está exportando agora. Ele aparece aqui para revisar quando terminar.', 'Abrir no estúdio'],
    }[a.acao];
    return `<div class="hj-agora bloco">${miniaturaHoje(s, { selo: a.acao === 'revisar' && !s.barrado ? '<span class="hj-selo vez">Sua vez</span>' : SELO[s.estacao](s), classe: 'grande' })}<div>
      <div class="yt-sobre hj-sobre">Faça isto agora</div>
      <h2 class="hj-titulo">${texto[0]} “${esc(s.titulo)}”</h2>
      <p>${esc(texto[1])}</p>
      <div class="hj-meta"><div><b>${segundos(s.segundos)}</b>duração</div><div><b>${esc(nomeEpisodio(s.episodio))}</b>de onde veio</div><div><b>3 redes</b>Shorts, Reels e TikTok</div></div>
      <div class="linha-btn"><button class="btn grande-hj" data-hj="agora" data-id="${esc(s.id)}"${a.acao === 'gerar' && !estado.projetoInstalado ? '' : ''}>${texto[2]}</button></div></div></div>`;
  };
  const fila = h.fila.map((s) => `<button class="hj-item" data-hj-short="${esc(s.id)}" data-estacao="${esc(s.estacao)}">${miniaturaHoje(s, { selo: SELO[s.estacao](s) })}<b>${esc(s.titulo)}</b><small>${esc(nomeEpisodio(s.episodio))} · ${esc(LEGENDA_FILA[s.estacao](s))}</small></button>`).join('');
  const postar = h.postarHoje.length ? h.postarHoje.map((p) => `<div class="hj-hora"><span class="h">${esc(p.hora || '--:--')}</span><div><b>${esc(p.titulo)}</b><small>${esc(p.redes.join(', '))}</small></div><span class="hj-hora-estado${p.falta.length ? '' : ' ok'}">${p.falta.length ? esc(p.falta.join(' · ')) : '✓ pronto'}</span></div>`).join('')
      : '<div class="mini">Nada marcado para hoje.</div>';
  caixa.innerHTML = `
    <div class="hj-cabeca">
      <div>
        <div class="yt-sobre hj-sobre">${esc(diaPorExtenso(h.dia))}</div>
        <h1>${saudacao()}${h.criador ? `, ${esc(h.criador.split(' ')[0])}` : ''}.<br><em>${c.revisar ? `${c.revisar} vídeo${c.revisar > 1 ? 's curtos esperam' : ' curto espera'} você.` : c.gerando ? 'Tem vídeo exportando.' : 'Bora fazer o próximo?'}</em></h1>
        <div class="traco-titulo"></div>
      </div>
      <button class="btn grande-hj" data-hj="escolher">＋ Fazer vídeos curtos</button>
    </div>
    ${!h.podeEnviar ? `<div class="frase atencao hj-aviso"><div><b>Ainda não dá para mandar ao Drive:</b> ${esc(h.porQueNaoEnvia)}.</div><button class="btn pequeno" data-hj="configurar">Configurar</button></div>` : ''}
    ${h.cortesRodando ? '<div class="frase sh-escrevendo"><i class="pulso"></i><div><b>A IA está escolhendo os trechos.</b> Leva de 1 a 2 minutos; os vídeos curtos aparecem na fila e exportam sozinhos.</div></div>' : ''}
    <div class="hj-caminho">
      ${estacao(1, 'Escolher o vídeo', c.ideia ? `${c.ideia} ideia${c.ideia > 1 ? 's' : ''} esperando vídeo` : 'a IA acha os trechos', 'escolher', a.acao === 'escolher' || a.acao === 'gerar')}
      <span class="hj-seta">→</span>
      ${estacao(2, 'Revisar', c.revisar ? `${c.revisar} para você ver` : c.gerando ? `${c.gerando} exportando` : 'nada esperando', 'revisar', a.acao === 'revisar')}
      <span class="hj-seta">→</span>
      ${estacao(3, 'Mandar pro Drive', `${c.enviado} já enviado${c.enviado === 1 ? '' : 's'}`, 'enviados', false)}
    </div>
    ${cartaoAgora()}
    ${h.fila.length ? `<div class="hj-secao"><div class="hj-secao-topo"><h2 class="secao">A fila</h2><small class="mini">clique em qualquer um para abrir</small></div>
      <div class="hj-fila">${fila}<button class="hj-novo" data-hj="escolher"><span class="hj-mais">+</span>Escolha outro vídeo e a IA acha mais trechos</button></div></div>` : ''}
    <div class="hj-baixo">
      ${h.temCalendario ? `<div class="bloco"><h3>Postar hoje</h3>${postar}</div>` : ''}
      <div class="bloco"><h3>Enviados esta semana <small class="mini"><a href="#" data-hj-estacao="enviados">ver todos →</a></small></h3>
        <div class="hj-numeros"><div><b>${h.semana.enviados}</b>esta semana</div><div><b>${c.enviado}</b>no total</div></div>
        <div class="hj-enviados">${h.semana.lista.map((s) => miniaturaHoje(s)).join('') || '<div class="mini">Nenhum ainda esta semana.</div>'}</div></div>
    </div>`;

  caixa.querySelectorAll('[data-hj]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const o = b.dataset.hj;
    if (o === 'escolher') return abrirPaleta('Fazer vídeos curtos');
    if (o === 'configurar') return ir('ajustes');
    if (o === 'agora') return abrirDaFila(a.short);
  }));
  caixa.querySelectorAll('[data-hj-estacao]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const o = b.dataset.hjEstacao;
    if (o === 'escolher') return abrirPaleta('Fazer vídeos curtos');
    if (o === 'revisar') { const s = h.fila.find((x) => x.estacao === 'revisar'); return s ? abrirDaFila(s) : null; }
    if (o === 'enviados') return ir('shorts');
  }));
  caixa.querySelectorAll('[data-hj-short]').forEach((b) => b.addEventListener('click', () => abrirDaFila(h.fila.find((x) => x.id === b.dataset.hjShort))));
  if (c.gerando || h.cortesRodando) setTimeout(() => estado.tela === 'hoje' && mostrarHoje(), 4000);
}

/** Abre o Short no passo certo: revisar e o que exporta vão ao estúdio; a ideia vira vídeo. */
async function abrirDaFila(s) {
  if (!s) return;
  if (s.estacao === 'ideia') {
    if (s.estado === 'proposta' && !(await tentar(() => api.shortAprovar({ id: s.id })))) return;
    exportarShort(s.id);
    erro(`Gerando o vídeo de “${s.titulo}”: aparece na fila quando ficar pronto.`);
    return setTimeout(mostrarHoje, 400);
  }
  estado.voltarPara = 'hoje';
  // o estúdio marcado ANTES de ir: a tela Shorts desenha uma vez só, já no estúdio
  Object.assign(estado, { estudioShort: s.id, estudioAssinatura: null, estudioPonto: null, estudioTrecho: null });
  ir('shorts');
}

function atualizarContador(h) {
  const n = $('#nav-contador');
  if (!n) return;
  n.hidden = !h.contagem.revisar;
  n.textContent = h.contagem.revisar;
}

// ── a revisão no estúdio: os passos e a decisão fixa embaixo ──

function passosDaRevisao(sh, gerando) {
  const noDrive = !!sh.noDrive;
  const temVideo = !!sh.arquivo && sh.estado === 'pronto';
  const p = (n, nome, como) => `<span class="rv-p ${como}"><i>${como === 'feito' ? '✓' : n}</i>${nome}</span>`;
  return `<div class="rv-passos">${p(1, 'Escolher', 'feito')}<span class="rv-traco feito"></span>${p(2, 'Revisar', noDrive ? 'feito' : 'agora')}<span class="rv-traco${noDrive ? ' feito' : ''}"></span>${p(3, 'Mandar pro Drive', noDrive ? 'feito' : temVideo && !gerando ? '' : 'longe')}</div>`;
}

/** A barra de baixo: o que decidir agora sobre este Short, sempre à vista. `null` esconde. */
function barraDeAcao(html) {
  const b = $('#barra-acao');
  if (!b) return;
  b.hidden = !html;
  b.innerHTML = html || '';
  document.body.classList.toggle('com-barra', !!html);
}
function barraDoEstudio(sh, d, gerando, caixa) {
  const clicar = (sel) => caixa.querySelector(sel)?.click();
  let info;
  let botoes;
  if (gerando) {
    info = `<i class="pulso"></i> <b>${esc(gerando)}…</b> Dá para sair daqui: o vídeo aparece em Hoje quando ficar pronto.`;
    botoes = '';
  } else if (sh.estado === 'proposta') {
    info = '<b>O texto é uma proposta.</b> Aprove para virar vídeo.';
    botoes = '<button class="btn" data-barra="aprovar">Aprovar o texto</button>';
  } else if (sh.noDrive) {
    info = `<b>✓ No Drive.</b> ${sh.drive?.pasta ? `Em ${esc(sh.drive.pasta)}; ` : ''}o texto do post está ao lado do vídeo.`;
    botoes = '<button class="btn sutil" data-barra="drive">Abrir no Drive ↗</button>';
  } else if (sh.estado === 'pronto' && sh.arquivo) {
    info = d.podeEnviar ? `<b>Tudo certo?</b> O vídeo vai para ${sh.episodio ? `${esc(nomeEpisodio(sh.episodio))} › Shorts` : 'a pasta de Shorts'} no Drive, com o texto do post ao lado.` : `<b>Ainda não dá para mandar:</b> ${esc(d.porQueNaoEnvia)}.`;
    botoes = `<button class="btn sutil" data-barra="descartar">Descartar</button><button class="btn" data-barra="enviar"${d.podeEnviar && d.projeto.instalado ? '' : ' disabled'}>Aprovar e mandar pro Drive</button>`;
  } else {
    info = sh.estado === 'revisar' ? `<b>Barrado pela privacidade.</b> ${esc(sh.motivo || '')}` : '<b>Falta o vídeo.</b> Exporte para revisar.';
    botoes = `<button class="btn sutil" data-barra="descartar">Descartar</button><button class="btn" data-barra="gerar"${d.projeto.instalado ? '' : ' disabled'}>Exportar</button>`;
  }
  barraDeAcao(`<span class="barra-info">${info}</span><span class="barra-botoes">${botoes}</span>`);
  $$('#barra-acao [data-barra]').forEach((b) => b.addEventListener('click', async () => {
    const o = b.dataset.barra;
    if (o === 'enviar') return clicar('[data-est="enviar"]');
    if (o === 'aprovar') return clicar('[data-est="aprovar"]');
    if (o === 'gerar') return exportarShort(sh.id);
    if (o === 'drive') return tentar(() => api.abrirLink({ link: sh.drive.link }));
    if (o === 'descartar') {
      // dois cliques: o primeiro pergunta no próprio botão
      if (!b.dataset.certo) { b.dataset.certo = '1'; b.textContent = 'Descartar mesmo?'; return; }
      if (await tentar(() => api.shortDescartar({ id: sh.id }))) {
        estado.estudioShort = null;
        barraDeAcao(null);
        if (estado.voltarPara === 'hoje') { estado.voltarPara = null; return ir('hoje'); }
        mostrarShorts();
      }
    }
  }));
}

// ── a paleta de comandos (⌘K no Mac, Ctrl+K no PC) ──

/*
 * Pedir em vez de procurar o botão. "Fazer Shorts novos" abre a paleta já filtrada: a IA escolhe do
 * material, de uma pauta, ou a pessoa escolhe o vídeo. As ações são as mesmas dos botões das telas; a
 * paleta não decide nada.
 */
const MAC = /Mac/.test(navigator.platform);
/** Onde a busca procura. Quem digita o nome da rede (shorts, reels, tiktok) também acha os vídeos curtos. */
const textoDoComando = (c) => { const t = `${c.grupo} ${c.nome} ${c.sub || ''}`; return /vídeos curtos/i.test(t) ? `${t} shorts reels tiktok` : t; };
function comandosDaPaleta() {
  const h = estado.hoje;
  const lista = [
    { grupo: 'Fazer vídeos curtos', icone: '🎬', nome: 'Fazer vídeos curtos do material', sub: 'a IA escolhe os melhores trechos', fazer: () => rodarCortes() },
    { grupo: 'Fazer vídeos curtos', icone: '📂', nome: 'Escolher o vídeo do Drive', sub: 'você escolhe; a IA corta só dele', fazer: () => { ir('shorts'); abrirEscolherTake(); } },
    // o episódio da pauta às vezes traz anotação ("V5 [confirmar numeração…]"): na paleta, só o V5
    ...(h?.pautas || []).slice(0, 6).map((p) => {
      const ep = /^V\d+/.exec(p.episodio || '')?.[0];
      const titulo = String(p.titulo || '').toLowerCase().replace(/^./, (c) => c.toUpperCase());
      return { grupo: 'Fazer vídeos curtos', icone: '🎬', nome: ep ? `Fazer vídeos curtos do ${nomeEpisodio(ep)}` : 'Fazer vídeos curtos de uma pauta', sub: titulo.length > 60 ? `${titulo.slice(0, 58)}…` : titulo, fazer: () => rodarCortes(p.id) };
    }),
  ];
  const proximo = h?.fila?.find((s) => s.estacao === 'revisar');
  if (proximo) lista.push({ grupo: 'Ir', icone: '▶️', nome: `Revisar “${proximo.titulo}”`, sub: 'o próximo da fila', fazer: () => abrirDaFila(proximo) });
  lista.push(
    { grupo: 'Ir', icone: '🏠', nome: 'Hoje', fazer: () => ir('hoje') },
    { grupo: 'Ir', icone: '🎞️', nome: 'Vídeos curtos (todos)', fazer: () => ir('shorts') },
    { grupo: 'Ir', icone: '✨', nome: 'Perguntar ao Diretor', fazer: () => ir('diretor') },
    { grupo: 'Ir', icone: '📺', nome: 'Episódios', fazer: () => ir('episodios') },
    { grupo: 'Ir', icone: '🎬', nome: 'Editar o episódio longo', sub: 'na ordem, sem pausas, vícios e retakes', fazer: () => ir('longo') },
    { grupo: 'Ir', icone: '📝', nome: 'Pautas e roteiros', fazer: () => ir('equipe') },
    { grupo: 'Ir', icone: '🎯', nome: 'Referências', fazer: () => ir('radar') },
    { grupo: 'Ir', icone: '⚙️', nome: 'Configurar', fazer: () => ir('ajustes') },
  );
  return lista;
}
async function rodarCortes(pautaId) {
  const p = api.canalRodar({ agente: 'cortes', pautaId });
  erro('A IA está escolhendo os trechos (1 a 2 minutos). Os vídeos curtos aparecem em Hoje e exportam sozinhos.');
  if (estado.tela === 'hoje') setTimeout(mostrarHoje, 400);
  const r = await tentar(() => p);
  if (r?.vazio) erro(r.motivo);
  if (estado.tela === 'hoje') mostrarHoje();
}
async function abrirPaleta(filtro = '') {
  const dlg = $('#paleta');
  if (!dlg || dlg.open) return;
  if (!estado.hoje) estado.hoje = await api.hoje().catch(() => null);
  const todos = comandosDaPaleta();
  let marcado = 0;
  let visiveis = [];
  dlg.innerHTML = `<input id="paleta-busca" placeholder="O que você quer fazer?" autocomplete="off" spellcheck="false" value="${esc(filtro)}"><div id="paleta-lista"></div><div class="paleta-pe mini">↑↓ escolhe · ↵ faz · esc fecha</div>`;
  const busca = $('#paleta-busca');
  const desenhar = () => {
    const q = semAcentos(busca.value.trim());
    visiveis = todos.filter((c) => !q || semAcentos(textoDoComando(c)).includes(q));
    marcado = Math.min(marcado, Math.max(0, visiveis.length - 1));
    let grupo = '';
    $('#paleta-lista').innerHTML = visiveis.map((c, i) => `${c.grupo !== grupo ? `<div class="paleta-grupo">${esc((grupo = c.grupo))}</div>` : ''}<button class="paleta-item${i === marcado ? ' on' : ''}" data-i="${i}"><span>${c.icone}</span><span>${esc(c.nome)}${c.sub ? ` <small>· ${esc(c.sub)}</small>` : ''}</span>${i === marcado ? '<kbd>↵</kbd>' : ''}</button>`).join('') || '<div class="mini paleta-nada">Nada com esse nome.</div>';
    $$('#paleta-lista .paleta-item').forEach((b) => b.addEventListener('click', () => fazer(Number(b.dataset.i))));
  };
  const fazer = (i) => { const c = visiveis[i]; if (!c) return; dlg.close(); c.fazer(); };
  busca.addEventListener('input', () => { marcado = 0; desenhar(); });
  busca.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); marcado = Math.min(visiveis.length - 1, marcado + 1); desenhar(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); marcado = Math.max(0, marcado - 1); desenhar(); }
    if (e.key === 'Enter') { e.preventDefault(); fazer(marcado); }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }, { once: true });
  desenhar();
  dlg.showModal();
  busca.focus();
  busca.setSelectionRange(busca.value.length, busca.value.length);
}
const semAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
document.addEventListener('keydown', (e) => {
  if ((MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); abrirPaleta(); }
});
$('#barra-comando')?.addEventListener('click', () => abrirPaleta());
$('#barra-comando')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirPaleta(); } });
if ($('#atalho-comando')) $('#atalho-comando').textContent = MAC ? '⌘K' : 'Ctrl K';

// ── Configurar o MovieIA: o primeiro uso ──

/*
 * Os passos com o anel que enche. O estado vem do núcleo (core/configurar.js, o mesmo do
 * `configurar` da CLI); cada passo usa o canal que os Ajustes usam. Os ajustes completos ficam
 * embaixo, para o que o primeiro uso não cobre.
 */
const PASSO_TEXTO = {
  canal: { sobre: 'Passo 1', titulo: 'Primeiro, <em>o seu canal.</em>', texto: 'Três respostas bastam para começar. O resto (cores, hashtags, referências) fica aqui embaixo.' },
  google: { sobre: 'Passo 2', titulo: 'Agora, <em>conecte o Google.</em>', texto: 'É por ele que o app lê os seus vídeos e manda os vídeos curtos ao Drive. O MovieIA nunca apaga nem move arquivo seu.', ajuda: 'Você cria o seu próprio cliente em Google Cloud › APIs e serviços › Credenciais, do tipo “App para computador”. O passo a passo está no GUIA-DA-IA.md.' },
  pasta: { sobre: 'Passo 3', titulo: 'Onde moram <em>os vídeos?</em>', texto: 'Cole o link da pasta do canal no Drive. Dentro dela, uma pasta “Youtube” com uma pasta por episódio.' },
  youtube: { sobre: 'Passo 4 · opcional', titulo: 'Quer ver <em>o que viraliza?</em>', texto: 'Com a sua chave do YouTube, a tela Referências mostra o que está bombando no nicho. Dá para fazer depois.' },
  primeiro: { sobre: 'Último passo', titulo: 'Agora, <em>o primeiro vídeo curto.</em>', texto: 'Escolha um vídeo. A IA assiste, acha os melhores trechos e monta os vídeos curtos. Você revisa e manda ao Drive.' },
};
async function mostrarConfigurar() {
  const caixa = $('#configurar-caixa');
  const [e, a] = await Promise.all([tentar(() => api.configurar()), tentar(() => api.ajustes())]);
  if (!e || !a || estado.tela !== 'ajustes' || !caixa) return;
  const ver = estado.passoConfigurar && e.passos.some((p) => p.id === estado.passoConfigurar) ? estado.passoConfigurar : e.atual;
  const volta = 2 * Math.PI * 150;
  const corpo = () => {
    if (!ver) return `<div class="cf-etapa"><div class="yt-sobre hj-sobre">Tudo pronto</div><h1>O MovieIA está <em>configurado.</em></h1><p>Canal, Google, pasta e o primeiro vídeo curto no Drive. Os ajustes ficam aqui embaixo, se precisar mudar algo.</p><div class="linha-btn"><button class="btn grande-hj" data-cf="hoje">Ir para Hoje</button></div></div>`;
    const t = PASSO_TEXTO[ver];
    const feito = e.passos.find((p) => p.id === ver).feito;
    let campos = '';
    if (ver === 'canal') campos = `<div class="cf-campos"><input id="cf-canal" placeholder="Nome do canal" value="${esc(a.perfil.canal)}"><input id="cf-criador" placeholder="Quem grava" value="${esc(a.perfil.criador)}"><input id="cf-assunto" placeholder="Do que o canal fala" value="${esc(a.perfil.assunto)}"></div><div class="linha-btn"><button class="btn grande-hj" data-cf="canal">Guardar</button></div>`;
    if (ver === 'google') {
      campos = a.temCliente
        ? `<div class="linha-btn"><button class="btn grande-hj" data-cf="conectar">${a.google.conectado ? 'Conectar de novo' : 'Conectar com o Google'}</button></div>`
        : `<div class="cf-campos"><input id="cf-id" placeholder="ID do cliente" autocomplete="off" spellcheck="false"><input id="cf-segredo" placeholder="Segredo do cliente" autocomplete="off" spellcheck="false"></div><div class="linha-btn"><button class="btn grande-hj" data-cf="cliente">Guardar e conectar</button></div>`;
    }
    if (ver === 'pasta') campos = `<div class="cf-campos"><input id="cf-pasta" placeholder="drive.google.com/drive/folders/…" value="${esc(a.pasta || '')}" spellcheck="false"></div><div class="linha-btn"><button class="btn grande-hj" data-cf="pasta">Usar esta pasta</button></div>`;
    if (ver === 'youtube') campos = `<div class="cf-campos"><input id="cf-yt" placeholder="Chave da API (AIza…)" autocomplete="off" spellcheck="false"></div><div class="linha-btn"><button class="btn grande-hj" data-cf="yt">Guardar</button><button class="btn sutil" data-cf="pular">Pular por agora</button></div>`;
    if (ver === 'primeiro') campos = `<div class="linha-btn"><button class="btn grande-hj" data-cf="escolher"${e.podeEnviar ? '' : ' disabled title="falta o Google e a pasta"'}>Escolher o vídeo</button></div>`;
    return `<div class="cf-etapa"><div class="yt-sobre hj-sobre">${t.sobre}${feito ? ' · ✓ feito' : ''}</div><h1>${t.titulo}</h1><p>${t.texto}</p>${campos}${t.ajuda ? `<div class="mini cf-ajuda">${t.ajuda}</div>` : ''}</div>`;
  };
  caixa.innerHTML = `<div class="cf">
    <div class="cf-anel"><svg viewBox="0 0 320 320"><circle class="fundo" cx="160" cy="160" r="150"/><circle class="frente" cx="160" cy="160" r="150" style="stroke-dasharray:${volta};stroke-dashoffset:${volta * (1 - e.porcento / 100)}"/></svg><div class="cf-meio"><b>${e.porcento}%</b><small>configurado</small></div></div>
    <div>
      <div class="cf-marcos">${e.passos.map((p, i) => `<button class="cf-marco${p.id === ver ? ' on' : ''}${p.feito ? ' feito' : ''}" data-cf-passo="${p.id}">${p.feito ? '✓' : String(i + 1).padStart(2, '0')} ${esc(p.nome)}</button>`).join('')}</div>
      ${corpo()}
    </div>
  </div>`;
  const depois = () => { estado.passoConfigurar = null; mostrarAjustes(); };
  caixa.querySelectorAll('[data-cf-passo]').forEach((b) => b.addEventListener('click', () => { estado.passoConfigurar = b.dataset.cfPasso; mostrarConfigurar(); }));
  caixa.querySelectorAll('[data-cf]').forEach((b) => b.addEventListener('click', async () => {
    const o = b.dataset.cf;
    if (o === 'hoje') return ir('hoje');
    if (o === 'escolher') { ir('hoje'); return abrirPaleta('Fazer vídeos curtos'); }
    if (o === 'canal') { if (await tentar(() => api.perfilDefinir({ campos: { canal: $('#cf-canal').value, criador: $('#cf-criador').value, assunto: $('#cf-assunto').value } }))) depois(); return; }
    if (o === 'pular') { if (await tentar(() => api.configurarPularYoutube())) depois(); return; }
    if (o === 'yt') { if (await tentar(() => api.youtubeChave({ chave: $('#cf-yt').value }))) depois(); return; }
    if (o === 'pasta') { if (await tentar(() => api.drivePasta({ link: $('#cf-pasta').value }))) depois(); return; }
    if (o === 'cliente' && !(await tentar(() => api.googleCliente({ clientId: $('#cf-id').value, clientSecret: $('#cf-segredo').value })))) return;
    if (o === 'cliente' || o === 'conectar') {
      b.disabled = true;
      b.textContent = 'autorize no navegador…';
      await tentar(() => api.googleConectar());
      depois();
    }
  }));
}

// ── Editar o longo ────────────────────────────────────────────────

/*
 * A revisão do episódio longo. Como no estúdio dos Shorts, o TEXTO FALADO é a linha do tempo: os takes
 * na ordem de gravação, palavra por palavra; o que a limpeza propõe cortar aparece riscado, na cor
 * do motivo, e um clique desfaz (outro clique liga de novo). Clicar numa palavra que fica toca dali;
 * a prévia pula os cortes ligados. Nada vale antes de a pessoa aprovar. A proposta e a conta são do
 * núcleo (core/longo.js + limpeza.js), o mesmo do `longo V3 limpar`.
 */
const MOTIVO_LONGO = {
  pausa: ['Pausas', 'silêncio acima do limite (fica o respiro)'],
  vicio: ['Vícios', '“hã”, “ahn”, o “é…” arrastado'],
  gaguejo: ['Gaguejos', 'a mesma palavra seguida; fica a última'],
  cortada: ['Palavras cortadas', 'começou e não terminou'],
  retake: ['Retakes', 'a frase refeita; fica a última versão'],
  sugestao: ['“tipo”, “né”', 'às vezes são da frase: desligados até você ligar'],
};
const mmssLongo = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const virgula = (n) => String(n).replace('.', ',');
// um <video> só: toca o vídeo leve do take ou, sem ele, só o áudio
const audioLongo = document.createElement('video');
audioLongo.preload = 'auto';
audioLongo.playsInline = true;
function pararLongo() { audioLongo.pause(); estado.longoTocando = null; }

async function mostrarLongo() {
  const caixa = $('#longo-caixa');
  const eps = await tentar(() => api.longoEpisodios());
  if (!eps || estado.tela !== 'longo' || !caixa) return;
  if (!eps.length) {
    caixa.innerHTML = '<h1>Editar o episódio longo</h1><div class="traco-titulo"></div><div class="vazio" style="margin-top:24px">Nenhum episódio com gravações ainda. No Drive, elas ficam em “Youtube › N. Título”, soltas dentro da pasta do episódio. Já estão lá? Na tela Vídeos curtos, clique em “Ler o Drive”.</div>';
    return;
  }
  if (!estado.longoEp || !eps.some((e) => e.ep === estado.longoEp)) estado.longoEp = (eps.find((e) => e.comPalavras) || eps[eps.length - 1]).ep;
  const ep = estado.longoEp;
  const d = await tentar(() => api.longoEdicao({ ep }));
  if (!d || estado.tela !== 'longo' || estado.longoEp !== ep) return;
  estado.longoDados = d;
  const porMotivo = {};
  for (const c of d.cortes) {
    porMotivo[c.motivo] ||= { todos: 0, ligados: 0, seg: 0 };
    porMotivo[c.motivo].todos++;
    if (c.ligado) { porMotivo[c.motivo].ligados++; porMotivo[c.motivo].seg += c.segundos; }
  }
  const semPalavras = d.semPalavras.length;
  const scroll = $('main').scrollTop;
  caixa.innerHTML = `
    <div class="hj-cabeca">
      <div>
        <div class="yt-sobre hj-sobre">Editar o episódio longo · ${esc(ep)}</div>
        <h1>De ${mmssLongo(d.bruto)} <em>para ${mmssLongo(d.fica)}</em></h1>
        <div class="traco-titulo"></div>
      </div>
      <div class="lg-aprovar">${d.aprovado ? `<span class="lg-ok">✓ Aprovada em ${esc(quandoFoi(d.aprovado.em))}</span><button class="btn sutil" id="lg-premiere" title="Para o Premiere: a sequência com os cortes, apontando para os originais">XML do Premiere</button><select id="lg-alvo" title="Resolução"><option value="4k">4K</option><option value="2k">2K</option><option value="1080">1080p</option></select><select id="lg-codec" title="Código"><option value="h264">H.264</option><option value="hevc">HEVC (menor)</option><option value="prores">ProRes (pesado)</option></select><button class="btn grande-hj" id="lg-exportar" title="O vídeo já cortado, em alta, para arrastar para o CapCut. Os trechos vêm do Drive; a privacidade é conferida antes">Exportar para o CapCut</button>` : `${d.aprovadoAntes ? '<span class="mini">mudou depois da aprovação</span>' : ''}<button class="btn grande-hj" id="lg-aprovar"${semPalavras === d.takes.length ? ' disabled' : ''}>Aprovar a edição</button>`}</div>
    </div>
    <div class="lg-eps">${eps.map((e) => `<button class="lg-ep${e.ep === ep ? ' on' : ''}" data-lg-ep="${esc(e.ep)}"><b>${esc(e.ep)}</b><small>${e.takes} takes · ${mmssLongo(e.segundos)}${e.comPalavras < e.takes ? ` · ${e.comPalavras} transcritos` : ''}${e.aprovado ? ' · ✓' : ''}</small></button>`).join('')}</div>
    ${d.transcrevendo ? `<div class="frase sh-escrevendo"><i class="pulso"></i><div><b>Trabalhando:</b> ${esc(d.transcrevendo)}… Dá para mexer no resto enquanto isso.</div></div>`
      : semPalavras ? `<div class="frase atencao hj-aviso"><div><b>${semPalavras} de ${d.takes.length} take${semPalavras > 1 ? 's' : ''} ainda sem as palavras.</b> Eles entram inteiros, sem corte, até serem transcritos (o áudio vem do Drive, sem baixar o vídeo).</div><button class="btn pequeno" id="lg-transcrever">Transcrever ${semPalavras}</button></div>` : ''}
    <div class="lg-controles bloco">
      <div class="lg-filtros">${Object.entries(MOTIVO_LONGO).filter(([m]) => porMotivo[m]).map(([m, [nome, dica]]) => {
        const p = porMotivo[m];
        const tudo = p.ligados === p.todos;
        return `<button class="lg-filtro m-${m}${p.ligados ? ' on' : ''}" data-lg-motivo="${m}" data-ligar="${tudo ? '0' : '1'}" title="${esc(dica)} — clique para ${tudo ? 'desligar' : 'ligar'} todos"><i></i><b>${nome}</b><small>${p.ligados}/${p.todos}${p.seg ? ` · ${mmssLongo(p.seg)}` : ''}</small></button>`;
      }).join('') || '<span class="mini">Nada para cortar ainda.</span>'}</div>
      <div class="lg-ajustes">
        ${d.temRoteiro ? `<div class="lg-ordem"><span>Ordem</span><button class="${d.ordem !== 'roteiro' ? 'on' : ''}" data-lg-ordem="gravacao">da gravação</button><button class="${d.ordem === 'roteiro' ? 'on' : ''}" data-lg-ordem="roteiro" title="o agente diz em que cena do roteiro entra cada take (uns 30 s, uma vez)">do roteiro</button></div>` : ''}
        <label>Pausa a partir de <b id="lg-pausa-v">${virgula(d.opcoes.pausa)} s</b><input type="range" id="lg-pausa" min="0.3" max="2" step="0.1" value="${d.opcoes.pausa}"></label>
        <label>Respiro que fica <b id="lg-respiro-v">${virgula(d.opcoes.respiro)} s</b><input type="range" id="lg-respiro" min="0" max="0.5" step="0.05" value="${d.opcoes.respiro}"></label>
      </div>
    </div>
    ${timelineHtml(d)}
    <div class="lg-corpo">
      <div class="lg-texto" id="lg-texto">${d.linha ? '<div class="frase lg-aviso-linha"><div><b>Editando pela timeline.</b> O texto mostra o que ficou; o que você tirou aparece apagado. A proposta automática (pausa, respiro, cortes) fica parada até você voltar a ela.</div></div>' : ''}${d.takes.map((t, i) => takeLongoHtml(t, i, d)).join('')}</div>
      <aside class="lg-player bloco">
        <div class="yt-sobre">Como usar</div>
        <div class="lg-legenda">${Object.entries(MOTIVO_LONGO).map(([m, [nome]]) => `<span class="m-${m}"><i></i>${nome}</span>`).join('')}</div>
        <p class="mini">${d.linha ? 'Escolha palavras com o mouse e aperte Delete para tirar do vídeo; clique no que saiu (apagado) para devolver. Clique numa palavra para tocar dali. Na timeline: arraste as bordas, arraste o bloco para mudar de lugar, B corta no ponto, Delete apaga, ⌘Z desfaz.' : 'Riscado sai; clique para desfazer. Pontilhado foi desfeito (ou é sugestão): clique para cortar. Escolha palavras com o mouse e aperte Delete para tirar do vídeo. Clique numa palavra para tocar dali. Na timeline: B corta, Delete apaga, arraste bordas e blocos.'} Espaço toca e pausa.</p>
      </aside>
    </div>`;
  $('main').scrollTop = scroll;

  caixa.querySelectorAll('[data-lg-ep]').forEach((b) => b.addEventListener('click', () => { pararLongo(); Object.assign(estado, { longoEp: b.dataset.lgEp, longoT: 0, longoSel: null, longoZoom: null, longoScroll: undefined }); mostrarLongo(); }));
  $('#lg-aprovar')?.addEventListener('click', async () => { if (await tentar(() => api.longoAprovar({ ep }))) { erro('Edição aprovada. Agora dá para gerar o XML do Premiere.'); mostrarLongo(); } });
  $('#lg-premiere')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const p = api.longoPremiere({ ep });
    setTimeout(mostrarLongo, 400);
    const r = await tentar(() => p);
    if (r) erro(`XML pronto (${r.pedacos} pedaços, ${mmssLongo(r.fica)}). No Premiere: Arquivo › Importar.${r.faltam.length ? ` Os brutos ainda não estão na pasta: use “Baixar os brutos” ou o “Link Media” do Premiere.` : ''}`);
    if (estado.tela === 'longo') mostrarLongo();
  });
  $('#lg-exportar')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const p = api.longoExportar({ ep, alvo: $('#lg-alvo').value, codec: $('#lg-codec').value });
    setTimeout(mostrarLongo, 400);
    const r = await tentar(() => p);
    if (r) erro(`Pré-pronto exportado (${mmssLongo(r.segundos)}, ${(r.mb / 1024).toFixed(1)} GB). Arraste para o CapCut.${r.momentos.length ? ` Borrado: ${r.momentos.length} momento(s) com dado sensível.` : ' Nenhum dado sensível nos quadros.'}`);
    if (estado.tela === 'longo') mostrarLongo();
  });
  $('#lg-transcrever')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const p = api.longoTranscrever({ ep });
    setTimeout(mostrarLongo, 400);
    const r = await tentar(() => p);
    if (r?.falhas?.length) erro(`${r.falhas.length} take(s) não transcreveram: ${r.falhas.map((f) => `${f.nome} (${f.motivo})`).join(' · ')}`);
    if (estado.tela === 'longo') mostrarLongo();
  });
  caixa.querySelectorAll('[data-lg-motivo]').forEach((b) => b.addEventListener('click', async () => {
    if (await tentar(() => api.longoMotivo({ ep, motivo: b.dataset.lgMotivo, ligado: b.dataset.ligar === '1' }))) mostrarLongo();
  }));
  caixa.querySelectorAll('[data-lg-ordem]').forEach((b) => b.addEventListener('click', async () => {
    const pelo = b.dataset.lgOrdem;
    if (pelo === 'roteiro' && !d.takes.some((t) => t.cena)) {
      // a primeira vez, o agente diz as cenas (e já põe na ordem do roteiro)
      const p = api.longoCenas({ ep });
      setTimeout(mostrarLongo, 400);
      if (await tentar(() => p)) erro('Os takes estão na ordem do roteiro. Cada um mostra a cena em que entra.');
      return mostrarLongo();
    }
    if (await tentar(() => api.longoAjustar({ ep, opcoes: { ordem: pelo } }))) mostrarLongo();
  }));
  for (const k of ['pausa', 'respiro']) {
    const r = $(`#lg-${k}`);
    r.addEventListener('input', () => { $(`#lg-${k}-v`).textContent = `${virgula(r.value)} s`; });
    r.addEventListener('change', async () => { if (await tentar(() => api.longoAjustar({ ep, opcoes: { [k]: Number(r.value) } }))) mostrarLongo(); });
  }
  $('#lg-texto').addEventListener('click', async (e) => {
    if (!getSelection().isCollapsed) return; // arrastando para escolher palavras, não é clique
    const w = e.target.closest('[data-corte]');
    if (w && !d.linha) { if (await tentar(() => api.longoAlternar({ ep, id: w.dataset.corte }))) mostrarLongo(); return; }
    const fora = e.target.closest('.fora-da-linha');
    if (fora) {
      // devolve o trecho seguido que saiu junto (até a palavra que ficou, dos dois lados)
      let a = fora;
      let b = fora;
      while (a.previousElementSibling?.classList.contains('fora-da-linha')) a = a.previousElementSibling;
      while (b.nextElementSibling?.classList.contains('fora-da-linha')) b = b.nextElementSibling;
      const take = d.takes[Number(fora.dataset.i)].id;
      if (await tentar(() => api.longoMexer({ ep, op: 'devolver', args: { take, de: Number(a.dataset.de), ate: Number(b.dataset.ate) } }))) mostrarLongo();
      return;
    }
    const p = e.target.closest('[data-de]');
    if (!p || p.classList.contains('cortada')) return;
    // a palavra toca onde ela está NA EDIÇÃO; fora da edição, não toca
    const take = d.takes[Number(p.dataset.i)].id;
    const t = Number(p.dataset.de);
    const pd = d.pedacos.find((x) => x.take === take && t >= x.de - 0.01 && t < x.ate);
    if (pd) tocarEm(pd.ini + (t - pd.de));
    else erro('Esse trecho está fora da edição.');
  });
  ligarTimeline(caixa, d);
  if (d.transcrevendo) setTimeout(() => estado.tela === 'longo' && mostrarLongo(), 3000);
}

/** Um take: o cabeçalho e as palavras, com os cortes riscados e as pausas como marcas no texto. */
function takeLongoHtml(t, i, d) {
  const cortes = d.cortes.filter((c) => c.take === t.id);
  const quando = t.gravadoEm ? new Date(t.gravadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const cab = `<div class="lg-take-cab"><b>${i + 1}</b>${t.cena ? `<em class="lg-cena" title="${esc(t.cena.motivo || '')}">Cena ${t.cena.n} · ${esc(t.cena.titulo)}</em>` : ''}<span>${esc(t.nome)}</span><small>${esc(t.camera)} · ${mmssLongo(t.segundos)}${quando ? ` · ${esc(quando)}` : ''}</small></div>`;
  if (t.transcrito && !t.palavras.length) return `<section class="lg-take sem-fala">${cab}<div class="mini lg-sem-fala">Sem fala (som ambiente ou imagem de apoio): entra inteiro.</div></section>`;
  if (!t.palavras.length) return `<section class="lg-take vazio-take">${cab}<div class="mini">${t.temAudio ? 'Ainda sem as palavras: transcreva para ver a fala.' : 'Ainda sem as palavras (o áudio vem do Drive ao transcrever). Sem fala, entra inteiro.'}</div></section>`;
  const semFala = t.semFala ? '<div class="mini lg-sem-fala">Sem fala (som ambiente ou imagem de apoio): entra inteiro. O que o whisper “ouviu” aparece apagado.</div>' : '';
  const pausas = cortes.filter((c) => c.motivo === 'pausa');
  const outros = cortes.filter((c) => c.motivo !== 'pausa');
  let html = '';
  let k = 0;
  const marcaPausa = (c) => `<button class="lg-pausa${c.ligado ? ' ligado' : ''}" data-corte="${esc(c.id)}" title="${esc(c.texto)} — clique para ${c.ligado ? 'manter' : 'cortar'}">⏸ ${virgula(Math.round((c.segundos + d.opcoes.respiro) * 10) / 10)} s</button> `;
  t.palavras.forEach((p, j) => {
    while (!d.linha && k < pausas.length && pausas[k].de < p.de) html += marcaPausa(pausas[k++]);
    const meio = (p.de + Math.min(p.ate, t.palavras[j + 1]?.de ?? p.ate)) / 2;
    // o trecho da palavra: do começo dela ao começo da seguinte (o whisper estica o fim até lá)
    const trecho = `data-i="${i}" data-de="${p.de}" data-ate="${t.palavras[j + 1]?.de ?? p.ate}"`;
    const c = outros.find((x) => meio >= x.de && meio < x.ate);
    if (p.ruido || t.semFala) { html += `<span class="lg-w lg-ruido" title="ruído: o whisper ouviu fala onde não há">${esc(p.texto)}</span> `; return; }
    if (d.linha) {
      const dentro = d.pedacos.some((x) => x.take === t.id && meio >= x.de && meio < x.ate);
      html += dentro ? `<span class="lg-w" ${trecho}>${esc(p.texto)}</span> ` : `<span class="lg-w fora-da-linha" ${trecho} title="fora da edição — clique para devolver">${esc(p.texto)}</span> `;
      return;
    }
    html += c
      ? `<span class="lg-w ${c.ligado ? 'cortada' : 'desfeita'} m-${c.motivo}" data-corte="${esc(c.id)}" ${trecho} title="${esc(MOTIVO_LONGO[c.motivo][0])}: ${esc(c.texto)} — clique para ${c.ligado ? 'desfazer' : 'cortar'}">${esc(p.texto)}</span> `
      : `<span class="lg-w" ${trecho}>${esc(p.texto)}</span> `;
  });
  while (!d.linha && k < pausas.length) html += marcaPausa(pausas[k++]);
  return `<section class="lg-take${t.semFala ? ' sem-fala' : ''}" data-take="${esc(t.id)}">${cab}${semFala}<p>${html}</p></section>`;
}

// ── a timeline ──
/*
 * Os pedaços da edição como blocos numa régua de tempo, com a onda do áudio, e o vídeo leve em cima.
 * Arrastar as bordas apara, arrastar o bloco muda de lugar, B corta no ponto da agulha, Delete apaga,
 * ⌘Z desfaz. Quem guarda e decide é o núcleo (core/linha.js, longo.mexer); aqui é só desenho e arrasto.
 */
const CORES_TAKE = 6;
function timelineHtml(d) {
  const total = d.pedacos.length ? d.pedacos[d.pedacos.length - 1].fim : 0;
  if (!total) return '';
  const z = estado.longoZoom || Math.max(1, Math.min(60, Math.floor(1100 / total)));
  estado.longoZoom = z;
  const indice = new Map(d.takes.map((t, i) => [t.id, i]));
  const faltaLeve = [...new Set(d.pedacos.map((p) => p.take))].some((id) => !d.takes.find((t) => t.id === id)?.temLeve) || d.apoios.some((a) => !a.temLeve);
  const passo = z < 3 ? 30 : z < 8 ? 10 : z < 20 ? 5 : 1;
  const marcas = [];
  for (let t = 0; t <= total; t += passo) marcas.push(`<span style="left:${t * z}px">${mmssLongo(t)}</span>`);
  const blocos = d.pedacos.map((p) => {
    const i = indice.get(p.take) ?? 0;
    return `<div class="lg-bloco c${i % CORES_TAKE}${estado.longoSel === p.id ? ' sel' : ''}" data-id="${esc(p.id)}" style="left:${p.ini * z}px;width:${Math.max(2, (p.fim - p.ini) * z)}px" title="${esc(d.takes[i]?.nome || '')} · ${virgula(Math.round((p.fim - p.ini) * 10) / 10)} s"><canvas></canvas><span>${i + 1}</span>${p.zoom ? '<b class="lg-z" title="Entra mais perto: esconde o pulo do corte (acabamento)">zoom</b>' : ''}<i class="lg-borda e" data-borda="de"></i><i class="lg-borda d" data-borda="ate"></i></div>`;
  }).join('');
  // as camadas de cima (apoios e textos) empurram a trilha da fala para baixo
  const topo = 28 + (d.textos.length ? 24 : 0);
  const trilhaTop = topo + (d.apoios.length ? 44 : 2);
  return `<div class="lg-timeline bloco">
    <div class="lg-tl-topo">
      <div class="lg-monitor" id="lg-monitor"><div class="lg-sem-video">${faltaLeve ? 'Este take ainda não tem o vídeo: toca só o áudio.' : ''}</div></div>
      <div class="lg-tl-ferramentas">
        <div class="lg-tempo"><b id="lg-t">${mmssLongo(estado.longoT || 0)}</b> / ${mmssLongo(total)}</div>
        <div class="linha-btn">
          <button class="btn" id="lg-tocar">▶ Tocar</button>
          <button class="btn sutil" id="lg-lamina" title="Corta o pedaço no ponto da agulha (tecla B)">✂ Lâmina</button>
          <button class="btn sutil" id="lg-apagar" title="Apaga o pedaço escolhido (Delete)"${estado.longoSel ? '' : ' disabled'}>Apagar</button>
          <button class="btn sutil" id="lg-desfazer" title="⌘Z / Ctrl+Z"${d.podeDesfazer ? '' : ' disabled'}>↶ Desfazer</button>
          ${d.linha ? '<button class="btn sutil" id="lg-proposta" title="Joga fora o que você fez na timeline e volta à proposta automática">Voltar à proposta</button>' : ''}
        </div>
        <label class="lg-acab"><input type="checkbox" id="lg-zoom-pulos"${d.zoomLigado ? ' checked' : ''}> Zoom nos pulos <small>(${d.pedacos.filter((p) => p.zoom).length})</small></label>
        <label class="lg-zoom">Zoom <input type="range" id="lg-zoom" min="1" max="60" step="1" value="${z}"></label>
        ${faltaLeve ? '<button class="btn sutil pequeno" id="lg-leves" title="Uma versão leve de cada take (360p), feita do Drive, para ver o vídeo aqui. Leva alguns minutos, em segundo plano">Preparar o vídeo da timeline</button>' : ''}
      </div>
    </div>
    <div class="lg-tl" id="lg-tl"><div class="lg-tl-dentro" style="width:${total * z + 40}px;height:${trilhaTop + 74}px"><div class="lg-regua" id="lg-regua">${marcas.join('')}</div>${d.textos.length ? `<div class="lg-trilha-textos">${d.textos.map((x) => `<div class="lg-texto ${x.tipo}${estado.longoSelTexto === x.id ? ' sel' : ''}" data-texto="${esc(x.id)}" style="left:${x.ini * z}px;width:${Math.max(2, (x.fim - x.ini) * z)}px" title="${x.tipo === 'nome' ? 'Lower third' : 'Destaque'}: ${esc(x.texto)}${x.motivo ? ` · ${esc(x.motivo)}` : ''}"><span>${esc(x.texto)}</span></div>`).join('')}</div>` : ''}${d.apoios.length ? `<div class="lg-trilha-apoios" style="top:${topo}px">${d.apoios.map((a) => `<div class="lg-apoio${estado.longoSelApoio === a.id ? ' sel' : ''}" data-apoio="${esc(a.id)}" style="left:${a.ini * z}px;width:${Math.max(2, (a.fim - a.ini) * z)}px" title="${esc(a.fonte.nome)} · ${esc(a.motivo || '')}"><span>${esc(a.motivo || a.fonte.nome)}</span></div>`).join('')}</div>` : ''}<div class="lg-trilha" id="lg-trilha" style="top:${trilhaTop}px">${blocos}</div><div class="lg-agulha" id="lg-agulha" style="left:${(estado.longoT || 0) * z}px"></div></div></div>
  </div>`;
}

function ligarTimeline(caixa, d) {
  const ep = d.ep;
  const tl = $('#lg-tl');
  if (!tl) return;
  const z = estado.longoZoom;
  if (estado.longoScroll !== undefined) tl.scrollLeft = estado.longoScroll;
  tl.addEventListener('scroll', () => { estado.longoScroll = tl.scrollLeft; });
  $('#lg-monitor').appendChild(audioLongo);
  audioLongo.classList.toggle('so-audio', !d.takes.some((t) => t.temLeve));
  const mexer = async (op, args) => { if (await tentar(() => api.longoMexer({ ep, op, args }))) mostrarLongo(); };
  $('#lg-tocar').addEventListener('click', () => (estado.longoTocando && !audioLongo.paused ? audioLongo.pause() : tocarEm(estado.longoT || 0)));
  $('#lg-lamina').addEventListener('click', () => lamina(d));
  $('#lg-zoom-pulos').addEventListener('change', (e) => tentar(() => api.longoZoom({ ep, ligado: e.target.checked })).then(() => mostrarLongo()));
  $('#lg-apagar').addEventListener('click', () => estado.longoSel && mexer('apagar', { id: estado.longoSel }));
  $('#lg-desfazer').addEventListener('click', async () => { if (await tentar(() => api.longoDesfazer({ ep }))) mostrarLongo(); });
  $('#lg-proposta')?.addEventListener('click', async (e) => {
    if (!e.target.dataset.certo) { e.target.dataset.certo = '1'; e.target.textContent = 'Jogar fora o que fiz?'; return; }
    if (await tentar(() => api.longoProposta({ ep }))) mostrarLongo();
  });
  $('#lg-zoom').addEventListener('change', (e) => { estado.longoZoom = Number(e.target.value); mostrarLongo(); });
  $('#lg-leves')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const p = api.longoLeves({ ep });
    setTimeout(mostrarLongo, 400);
    if (await tentar(() => p)) erro('O vídeo da timeline está pronto.');
    if (estado.tela === 'longo') mostrarLongo();
  });
  // clicar na régua ou num ponto vazio leva a agulha até ali
  $('#lg-regua').addEventListener('mousedown', (e) => buscarNa(e, tl, z));
  // a onda de cada bloco (os picos vêm do núcleo uma vez por episódio)
  desenharOndas(d);
  // os apoios: clique escolhe (e leva a agulha); Delete tira; ⌘Z devolve
  $('#lg-monitor').appendChild(videoApoio);
  $('#lg-monitor').appendChild(textoNoMonitor);
  for (const b of caixa.querySelectorAll('.lg-apoio')) b.addEventListener('mousedown', (e) => {
    e.preventDefault();
    estado.longoSelApoio = b.dataset.apoio;
    estado.longoSel = null;
    estado.longoSelTexto = null;
    caixa.querySelectorAll('.lg-texto.sel, .lg-apoio.sel, .lg-bloco.sel').forEach((x) => x.classList.remove('sel'));
    b.classList.add('sel');
    const a = d.apoios.find((x) => x.id === b.dataset.apoio);
    if (a) tocarEm(a.ini, false);
  });
  // os textos: clique escolhe e leva a agulha; Delete tira
  for (const b of caixa.querySelectorAll('.lg-texto')) b.addEventListener('mousedown', (e) => {
    e.preventDefault();
    Object.assign(estado, { longoSelTexto: b.dataset.texto, longoSelApoio: null, longoSel: null });
    caixa.querySelectorAll('.lg-texto.sel, .lg-apoio.sel, .lg-bloco.sel').forEach((x) => x.classList.remove('sel'));
    b.classList.add('sel');
    const x = d.textos.find((y) => y.id === b.dataset.texto);
    if (x) tocarEm(x.ini, false);
  });

  // os blocos: clique escolhe e leva a agulha; arrastar move; arrastar a borda apara
  for (const b of caixa.querySelectorAll('.lg-bloco')) {
    b.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const p = d.pedacos.find((x) => x.id === b.dataset.id);
      const borda = e.target.dataset.borda;
      const x0 = e.clientX;
      const esq = p.ini * z;
      const larg = (p.fim - p.ini) * z;
      let dx = 0;
      const mover = (ev) => {
        dx = ev.clientX - x0;
        if (borda === 'de') { b.style.left = `${esq + Math.min(dx, larg - 4)}px`; b.style.width = `${Math.max(4, larg - dx)}px`; }
        else if (borda === 'ate') b.style.width = `${Math.max(4, larg + dx)}px`;
        else if (Math.abs(dx) > 3) { b.classList.add('arrastando'); b.style.transform = `translateX(${dx}px)`; }
      };
      const soltar = () => {
        document.removeEventListener('mousemove', mover);
        document.removeEventListener('mouseup', soltar);
        if (borda === 'de' && Math.abs(dx) > 1) return mexer('aparar', { id: p.id, de: p.de + dx / z });
        if (borda === 'ate' && Math.abs(dx) > 1) return mexer('aparar', { id: p.id, ate: p.ate + dx / z });
        if (!borda && Math.abs(dx) > 3) {
          // o novo lugar: quantos blocos têm o meio antes do meio do bloco solto
          const meio = (p.ini + p.fim) / 2 + dx / z;
          const para = d.pedacos.filter((x) => x.id !== p.id && (x.ini + x.fim) / 2 < meio).length;
          return mexer('mover', { id: p.id, para });
        }
        // clique: escolhe o bloco e leva a agulha até o ponto
        estado.longoSel = p.id;
        caixa.querySelectorAll('.lg-bloco.sel').forEach((x) => x.classList.remove('sel'));
        b.classList.add('sel');
        $('#lg-apagar').disabled = false;
        const r = tl.querySelector('.lg-tl-dentro').getBoundingClientRect();
        tocarEm((e.clientX - r.left) / z, false);
      };
      document.addEventListener('mousemove', mover);
      document.addEventListener('mouseup', soltar);
    });
  }
}

function buscarNa(e, tl, z) {
  const r = tl.querySelector('.lg-tl-dentro').getBoundingClientRect();
  tocarEm(Math.max(0, (e.clientX - r.left) / z), !audioLongo.paused);
}

/** A lâmina: corta o pedaço que está debaixo da agulha, no ponto dela. */
function lamina(d) {
  const t = estado.longoT || 0;
  const p = d.pedacos.find((x) => t > x.ini && t < x.fim);
  if (!p) return erro('Leve a agulha para dentro de um pedaço para cortar.');
  tentar(() => api.longoMexer({ ep: d.ep, op: 'cortar', args: { id: p.id, t: p.de + (t - p.ini) } })).then((r) => r && mostrarLongo());
}

async function desenharOndas(d) {
  estado.longoPicos ||= {};
  const chave = d.ep;
  if (!estado.longoPicos[chave]) estado.longoPicos[chave] = await api.longoPicos({ ep: d.ep }).catch(() => ({}));
  const picos = estado.longoPicos[chave];
  if (estado.tela !== 'longo' || estado.longoEp !== chave) return;
  for (const b of document.querySelectorAll('.lg-bloco')) {
    const p = d.pedacos.find((x) => x.id === b.dataset.id);
    const pk = picos[p?.take];
    const cv = b.querySelector('canvas');
    if (!pk || !cv) continue;
    const w = cv.width = Math.max(1, Math.round(b.clientWidth));
    const h = cv.height = Math.round(b.clientHeight);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    // a altura pela maior do take: a fala costuma chegar a ~1/3 do máximo, e a onda sairia achatada
    pk.topo ||= Math.max(1, ...pk.picos);
    const ini = p.de * pk.porSegundo;
    const por = ((p.ate - p.de) * pk.porSegundo) / w;
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.floor(ini + x * por); k < Math.floor(ini + (x + 1) * por) + 1; k++) m = Math.max(m, pk.picos[k] || 0);
      const a = Math.max(1, (m / pk.topo) * (h - 6));
      ctx.fillRect(x, (h - a) / 2, 1, a);
    }
  }
}

/** Toca a edição a partir do segundo `t` do vídeo final (o pedaço certo, no ponto certo do take). */
function tocarEm(t, tocar = true) {
  const d = estado.longoDados;
  if (!d?.pedacos?.length) return;
  const p = d.pedacos.find((x) => t >= x.ini && t < x.fim) || (t >= d.pedacos[d.pedacos.length - 1].fim ? null : d.pedacos[0]);
  if (!p) { audioLongo.pause(); return; }
  const take = d.takes.find((x) => x.id === p.take);
  const src = take?.temLeve ? `short://leve/${encodeURIComponent(p.take)}` : `short://audio/${encodeURIComponent(p.take)}`;
  estado.longoTocando = { pid: p.id, id: p.take };
  estado.longoT = t;
  // o aviso "sem o vídeo" só quando o take que toca não tem o vídeo leve
  const aviso = document.querySelector('.lg-sem-video');
  if (aviso) aviso.hidden = !!take?.temLeve;
  audioLongo.classList.toggle('so-audio', !take?.temLeve);
  const no = p.de + (t - p.ini);
  const comecar = () => { audioLongo.currentTime = no; if (tocar) audioLongo.play().catch(() => {}); };
  if (audioLongo.dataset.src !== src) {
    audioLongo.dataset.src = src;
    audioLongo.src = src;
    audioLongo.addEventListener('loadedmetadata', comecar, { once: true });
  } else comecar();
  moverAgulha(t);
}

// o apoio toca por cima do monitor, mudo, no segundo certo da fonte
const videoApoio = document.createElement('video');
videoApoio.className = 'lg-video-apoio';
videoApoio.muted = true;
videoApoio.playsInline = true;
function mostrarApoio(t) {
  const a = estado.longoDados?.apoios?.find((x) => t >= x.ini && t < x.fim && x.temLeve);
  if (!a) { if (!videoApoio.hidden) { videoApoio.pause(); videoApoio.hidden = true; } return; }
  const src = `short://leve/${encodeURIComponent(a.fonte.id)}`;
  const no = a.de + (t - a.ini);
  videoApoio.hidden = false;
  if (videoApoio.dataset.src !== src) { videoApoio.dataset.src = src; videoApoio.src = src; videoApoio.addEventListener('loadedmetadata', () => { videoApoio.currentTime = no; }, { once: true }); }
  else if (Math.abs(videoApoio.currentTime - no) > 0.3) videoApoio.currentTime = no;
  if (!audioLongo.paused && videoApoio.paused) videoApoio.play().catch(() => {});
  if (audioLongo.paused && !videoApoio.paused) videoApoio.pause();
}

// o acabamento na prévia: o pedaço com zoom entra mais perto, e o texto aparece por cima
// (só como marcação: o estilo é aplicado no editor de vídeo)
const textoNoMonitor = document.createElement('div');
textoNoMonitor.className = 'lg-texto-monitor';
function mostrarAcabamento(t) {
  const d = estado.longoDados;
  const p = d?.pedacos?.find((x) => t >= x.ini && t < x.fim);
  audioLongo.style.transform = p?.zoom ? `scale(${ZOOM_PREVIA})` : '';
  const x = d?.textos?.find((y) => t >= y.ini && t < y.fim);
  textoNoMonitor.hidden = !x;
  if (x) { textoNoMonitor.textContent = x.texto; textoNoMonitor.className = `lg-texto-monitor ${x.tipo}`; }
}
const ZOOM_PREVIA = 1.12; // o exportar.ZOOM do núcleo

function moverAgulha(t) {
  mostrarApoio(t);
  mostrarAcabamento(t);
  const a = $('#lg-agulha');
  if (a) a.style.left = `${t * (estado.longoZoom || 1)}px`;
  const tt = $('#lg-t');
  if (tt) tt.textContent = mmssLongo(t);
}

audioLongo.addEventListener('timeupdate', () => {
  const d = estado.longoDados;
  const tc = estado.longoTocando;
  if (!d || !tc || estado.tela !== 'longo') return;
  const p = d.pedacos.find((x) => x.id === tc.pid);
  if (!p) return;
  const ct = audioLongo.currentTime;
  // fim do pedaço: o próximo pedaço da edição (pode ser outro take, ou outro trecho do mesmo)
  if (ct >= p.ate - 0.03) { if (!audioLongo.paused) tocarEm(p.fim + 0.001); return; }
  const t = p.ini + Math.max(0, ct - p.de);
  estado.longoT = t;
  moverAgulha(t);
  const tl = $('#lg-tl');
  if (tl && !audioLongo.paused) {
    const x = t * estado.longoZoom;
    if (x < tl.scrollLeft + 40 || x > tl.scrollLeft + tl.clientWidth - 40) tl.scrollLeft = x - tl.clientWidth / 3;
  }
  // a palavra da vez acende no texto
  const caixa = document.querySelector(`.lg-take[data-take="${CSS.escape(tc.id)}"]`);
  if (!caixa) return;
  caixa.closest('.lg-texto').querySelector('.lg-w.agora')?.classList.remove('agora');
  let atual = null;
  for (const w of caixa.querySelectorAll('.lg-w[data-de]')) { if (Number(w.dataset.de) <= ct) atual = w; else break; }
  if (atual) {
    atual.classList.add('agora');
    const r = atual.getBoundingClientRect();
    if (!audioLongo.paused && (r.top < 120 || r.bottom > innerHeight - 120)) atual.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
});
audioLongo.addEventListener('ended', () => { const tc = estado.longoTocando; const p = estado.longoDados?.pedacos.find((x) => x.id === tc?.pid); if (p && estado.tela === 'longo') tocarEm(p.fim + 0.001); });

/*
 * Editar pelo texto: as palavras escolhidas com o mouse saem do vídeo no Delete. A escolha pode
 * pegar mais de um take: cada trecho seguido de um take vira uma mexida (o ⌘Z desfaz uma por vez).
 */
function palavrasEscolhidas() {
  const sel = getSelection();
  if (sel.isCollapsed || !sel.rangeCount) return [];
  const caixa = $('#lg-texto');
  if (!caixa || !caixa.contains(sel.anchorNode)) return [];
  const r = sel.getRangeAt(0);
  return [...caixa.querySelectorAll('.lg-w[data-de]:not(.fora-da-linha)')].filter((w) => r.intersectsNode(w));
}
async function tirarPalavras(d) {
  const ws = palavrasEscolhidas();
  const grupos = [];
  for (const w of ws) {
    const take = d.takes[Number(w.dataset.i)].id;
    const g = grupos[grupos.length - 1];
    if (g && g.take === take && Math.abs(g.ate - Number(w.dataset.de)) < 0.06) g.ate = Number(w.dataset.ate);
    else grupos.push({ take, de: Number(w.dataset.de), ate: Number(w.dataset.ate) });
  }
  getSelection().removeAllRanges();
  for (const g of grupos) if (!(await tentar(() => api.longoMexer({ ep: d.ep, op: 'tirar', args: g })))) break;
  mostrarLongo();
}

// as teclas da timeline: espaço toca/pausa, B corta, Delete apaga, ⌘Z/Ctrl+Z desfaz
document.addEventListener('keydown', (e) => {
  if (estado.tela !== 'longo' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  const d = estado.longoDados;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    if (estado.longoTocando && !audioLongo.paused) audioLongo.pause();
    else tocarEm(estado.longoT || 0);
  } else if ((e.key === 'b' || e.key === 'B') && !e.metaKey && !e.ctrlKey && d) { e.preventDefault(); lamina(d); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && d && palavrasEscolhidas().length) {
    e.preventDefault();
    tirarPalavras(d);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && estado.longoSelTexto && d) {
    e.preventDefault();
    tentar(() => api.longoTirarTexto({ ep: d.ep, id: estado.longoSelTexto })).then((r) => { if (r) { estado.longoSelTexto = null; mostrarLongo(); } });
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && estado.longoSelApoio && d) {
    e.preventDefault();
    tentar(() => api.longoTirarApoio({ ep: d.ep, id: estado.longoSelApoio })).then((r) => { if (r) { estado.longoSelApoio = null; mostrarLongo(); } });
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && estado.longoSel && d) {
    e.preventDefault();
    tentar(() => api.longoMexer({ ep: d.ep, op: 'apagar', args: { id: estado.longoSel } })).then((r) => { if (r) { estado.longoSel = null; mostrarLongo(); } });
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && d?.podeDesfazer) {
    e.preventDefault();
    tentar(() => api.longoDesfazer({ ep: d.ep })).then((r) => r && mostrarLongo());
  }
});

// ── começo ──

api.versao().then((v) => { $('#versao').textContent = `MovieIA ${v.versao}`; });
// quem abre pela primeira vez cai em Configurar; com o canal preenchido, em Hoje
api.ajustes().then((a) => ir(a.perfil.canal ? 'hoje' : 'ajustes'), () => ir('hoje'));
