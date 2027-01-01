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

const CARREGAR = { longo: () => mostrarLongo(), hoje: () => mostrarHoje(), shorts: () => mostrarShorts(), diretor: () => mostrarDiretor({ chegando: true }), episodios: () => mostrarEpisodios(), equipe: () => mostrarEquipe(), radar: () => mostrarRadar(), ajustes: () => mostrarAjustes() };
function ir(tela) {
  if (estado.tela === 'hoje' && tela !== 'hoje') { limparHoje(); estado.hojeRolagem = null; }
  // Não deixe um relógio da mesa pendurado depois de sair dela: além de trabalho inútil,
  // ele poderia redesenhar a tela caso a pessoa voltasse antes do próximo ciclo.
  if (tela !== 'shorts') { clearTimeout(estado.relogioShorts); estado.estudioTocador?.pause?.(); }
  estado.tela = tela;
  if (tela !== 'shorts') barraDeAcao(null);
  if (tela !== 'longo') pararLongo();
  $$('header [data-tela]').forEach((b) => {
    b.classList.toggle('on', b.dataset.tela === tela);
    if (b.dataset.tela === tela) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $$('.tela').forEach((s) => s.classList.toggle('on', s.id === `tela-${tela}`));
  CARREGAR[tela]?.();
}
$$('header [data-tela]').forEach((b) => b.addEventListener('click', () => ir(b.dataset.tela)));

const faixaDeFalha = (falhas, chave, quem) => (falhas?.[chave] ? `<div class="ro-falha falha-fixa" role="alert"><div><b>!</b><p><b>${esc(quem)} não conseguiu (${esc(quandoFoi(falhas[chave].em))}):</b> ${esc(falhas[chave].motivo)}</p><button type="button" class="btn pequeno" data-falha-vista="${esc(chave)}" title="Fechar" aria-label="Fechar este aviso">✕</button></div></div>` : '');
function ligarFalhas(raiz, refazer) {
  raiz.querySelectorAll('[data-falha-vista]').forEach((b) => b.addEventListener('click', async () => { await tentar(() => api.falhaVista({ chave: b.dataset.falhaVista })); refazer(); }));
}

// ── o que Diretor, Episódios e Pautas usam ──

/* desenhados aqui: a fonte do app não tem estes sinais, e o Windows punha no lugar um emoji colorido */
const ICONES = {
  lupa: '<circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/>',
  aviso: '<path d="M10 3 18 17H2z"/><path d="M10 8.5v3.5M10 14.6v.1"/>',
  tocar: '<path fill="currentColor" d="M6 4v12l10-6z"/>',
  fora: '<path d="M8 4h8v8M16 4 5 15"/>',
  pausar: '<path d="M7 4v12M13 4v12"/>',
  lamina: '<circle cx="5.5" cy="15" r="2.5"/><circle cx="14.5" cy="15" r="2.5"/><path d="M7 13 14 3M13 13 6 3"/>',
  desfazer: '<path d="M4 8h8a4 4 0 0 1 0 8H8M7.5 4 3.5 8l4 4"/>',
};
const icone = (nome) => `<svg class="ro-ic" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONES[nome]}</svg>`;

/** Como achar de novo, depois de redesenhar, o mesmo campo ou botão: pelo id, ou pelos data-* que a tela já usa. */
const enderecoDe = (el) => (el.id ? `#${CSS.escape(el.id)}` : Object.entries(el.dataset || {}).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(String(v))}"]`).join('') || null);

/**
 * Troca o conteúdo da tela sem apagar o que é da pessoa: o que está digitado e ainda não foi salvo, o foco
 * com o cursor e as dobras abertas. Estas telas se redesenham sozinhas enquanto a IA trabalha; antes,
 * o título pela metade sumia a cada 4 s. `trocando` avisa os campos que saíram da tela porque ela foi
 * redesenhada, e não porque a pessoa terminou: sem isso, o "sair do campo" salvava o título pela metade.
 */
function trocarSemPerder(caixa, html) {
  const foco = caixa.contains(document.activeElement) ? document.activeElement : null;
  const ondeFoco = foco && enderecoDe(foco);
  const cursor = foco && typeof foco.selectionStart === 'number' ? [foco.selectionStart, foco.selectionEnd] : null;
  const digitados = $$('input, textarea', caixa).filter((c) => c.value !== c.defaultValue).map((c) => [enderecoDe(c), c.value]).filter(([onde]) => onde);
  const abertas = $$('details[open], .eo-dobra[aria-expanded="true"]', caixa).map(enderecoDe).filter(Boolean);
  caixa.trocando = true;
  caixa.innerHTML = html;
  caixa.trocando = false;
  for (const [onde, valor] of digitados) { const c = $(onde, caixa); if (c) c.value = valor; }
  for (const onde of abertas) { const c = $(onde, caixa); if (c) { if ('open' in c) c.open = true; else c.setAttribute('aria-expanded', 'true'); } }
  // o foco só volta para o MESMO lugar: cair no botão seguinte faria o 2º Enter apertar outra coisa.
  // E é conforto: se falhar, a tela ainda precisa ligar os cliques, que vêm depois daqui
  try {
    const alvo = ondeFoco && $(ondeFoco, caixa);
    alvo?.focus({ preventScroll: true });
    if (alvo && cursor) alvo.setSelectionRange(...cursor);
  } catch { /* sem o foco de volta */ }
}

/** O relógio de uma tela que se atualiza sozinha: um por tela, e só enquanto ela está aberta. */
function marcarRelogio(chave, mostrar, ms) {
  const { tela } = estado;
  clearTimeout(estado[chave]);
  estado[chave] = setTimeout(() => estado.tela === tela && mostrar({ relogio: true }), ms);
}

/**
 * A leitura falhou. Com a tela já desenhada, tenta de novo daqui a pouco: antes, uma falha só parava o
 * relógio para sempre, e o "trabalhando…" ficava ali depois de o trabalho ter terminado.
 */
function leituraFalhou(caixa, titulo, mostrar, { relogio, assinatura, ms }) {
  if (!caixa.dataset.pronta) return telaSemResposta(caixa, titulo, mostrar);
  estado[assinatura] = null;
  marcarRelogio(relogio, mostrar, ms);
}

/** A tela não abriu: diz isso no lugar dela. Se já havia conteúdo, ele fica, e o aviso do pé basta. */
function telaSemResposta(caixa, titulo, refazer) {
  if (!caixa || caixa.dataset.pronta) return;
  caixa.innerHTML = `<div class="ro-faixa"><h1>${titulo}</h1></div><div class="ro-vazio" role="alert">${pet('triste')}<div><h2>Esta tela não abriu.</h2><p>O app não conseguiu ler os dados dela. O que já estava guardado continua guardado.</p><button type="button" class="btn" data-de-novo>Tentar de novo</button></div></div>`;
  $('[data-de-novo]', caixa).addEventListener('click', refazer);
}

// ── Shorts ──

/*
 * Os Shorts: o agente escreve o TEXTO antes; a pessoa edita e aprova; só então o app gera, conferindo
 * dado pessoal antes e depois.
 */
const ESTADO_SHORT = { proposta: 'proposta', aprovado: 'aprovado', pronto: 'pronto', revisar: 'revisar' };
// as peças do motion ligado à fala, com o nome que aparece no cartão
const MOTION_NOME = { apontar: 'apontar o objeto', perfil: 'cartão do perfil', nfc: 'ondas do NFC', link: 'link aberto', presente: 'presente', numero: 'número rolando' };

/** Um relógio só: antes, cada desenho da mesa e do estúdio deixava o seu correndo. */
function voltarAosShorts(ms = 3000) {
  clearTimeout(estado.relogioShorts);
  estado.relogioShorts = setTimeout(() => estado.tela === 'shorts' && mostrarShorts({ relogio: true }), ms);
}

const rolagemDasFitas = (caixa) => Object.fromEntries($$('[data-fita]', caixa).map((f) => [f.dataset.fita, f.scrollLeft]));

async function mostrarShorts({ relogio = false } = {}) {
  const caixa = $('#sh-caixa');
  const d = await tentar(() => api.shorts());
  if (!d || estado.tela !== 'shorts' || !caixa) return;
  const faltaCatalogo = d.material.videos - d.material.catalogados;
  const ocupado = d.olho || d.cortesRodando || Object.keys(d.gerando).length;
  if (estado.estudioShort) {
    if (d.lista.some((x) => x.id === estado.estudioShort)) {
      estado.mesaAssinatura = null;
      await mostrarEstudio(d, caixa);
      if (d.gerando[estado.estudioShort]) voltarAosShorts();
      return;
    }
    estado.estudioShort = null; // descartado ou apagado: volta para a mesa
  }
  $('#tela-shorts')?.classList.remove('foco-estudio');
  barraDeAcao(null);
  if (ocupado) voltarAosShorts(); else clearTimeout(estado.relogioShorts);

  // a volta do relógio só redesenha se algo mudou: com a mesa cheia, trocar tudo a cada 3 s recarregava
  // todos os vídeos e tirava o foco e a rolagem de onde estavam
  const assinatura = JSON.stringify(d);
  if (relogio && estado.mesaAssinatura === assinatura && caixa.querySelector('.ro-faixa')) return;
  estado.mesaAssinatura = assinatura;
  const rolagens = estado.mesaRolagem?.fitas || rolagemDasFitas(caixa);
  const focado = caixa.contains(document.activeElement) ? document.activeElement : null;
  // o foco volta para o MESMO botão; se ele sumiu, para o cartão, que não responde ao Enter. Cair na ação
  // seguinte fazia o 2º Enter em "Aprovar o texto" exportar
  const cartaoFocado = focado?.closest('[data-estudio]')?.dataset.estudio;
  const qualFoco = !focado ? null : focado.id ? `#${focado.id}`
    : focado.dataset.mini ? `[data-mini="${focado.dataset.mini}"][data-id="${CSS.escape(focado.dataset.id)}"]`
      : focado.dataset.sh ? `[data-sh="${focado.dataset.sh}"][data-id="${CSS.escape(focado.dataset.id)}"]`
        : focado.matches('.ms-abre') ? `.ms-abre[data-id="${CSS.escape(focado.dataset.id)}"]`
          : focado.matches('summary') ? `.${focado.parentElement.classList[focado.parentElement.classList.length - 1]} > summary` : null;

  const propostas = d.lista.filter((x) => x.estado === 'proposta').length;
  caixa.innerHTML = `
    <div class="ro-faixa"><h1>Vídeos curtos</h1><div class="ro-acoes">
      ${propostas ? `<button type="button" class="btn preto" id="sh-limpar" title="Apaga as propostas em texto que você não aceitou. Os aprovados e os prontos ficam.">Limpar propostas · ${propostas}</button>` : ''}
      <button type="button" class="btn${d.cortesRodando ? ' trabalhando' : ''}" id="sh-novos"${d.cortesRodando ? ' disabled' : ''}>${d.cortesRodando ? 'a IA está escolhendo…' : '＋ Fazer vídeos curtos'}</button>
    </div></div>
    <div class="ms-avisos">
      ${!d.projeto.instalado ? '<div class="ro-nota"><p>O motor de vídeo ainda não está instalado neste computador. Dá para propor e aprovar o texto; para <b>exportar o vídeo</b> e <b>analisar o corte</b>, instale ou atualize aqui (uns 2 GB, com o modelo de fala; o tempo depende da sua internet).</p><button type="button" class="btn" id="sh-instalar">Instalar neste computador</button></div>' : ''}
      ${faixaDeFalha(d.falhas, 'cortes', 'O Cortes')}
      ${d.cortesRodando ? '<div class="ro-nota"><i class="pulso"></i><p><b>A IA está escolhendo os trechos.</b> Leva de 1 a 2 minutos; os vídeos curtos aparecem em Gerando e exportam sozinhos.</p></div>' : ''}
    </div>
    <div class="ms-material">
${d.material.pastas.length ? `<p><b>Pastas da vez</b> ${esc(d.material.pastas.map((p) => nomeDaPasta(p.caminho)).join(' · '))}<small>${d.olho ? `${esc(d.olho)}…` : faltaCatalogo ? `a IA já assistiu ${d.material.catalogados} dos ${d.material.videos} vídeos delas; só corta do que já viu` : `${d.material.videos} vídeo${d.material.videos === 1 ? '' : 's'}, todos assistidos`}${d.aprovados || d.reprovados ? ` · já aprendeu com ${d.aprovados} aprovado(s) e ${d.reprovados} descartado(s)` : ''}</small></p>
      <div class="ms-botoes"><button type="button" class="btn sutil" id="sh-pastas"${d.olho ? ' disabled' : ''}>Trocar as pastas</button><button type="button" class="btn sutil${d.olho ? ' trabalhando' : ''}" id="sh-olho"${d.olho ? ' disabled' : ''} title="Lê de novo as pastas da vez e assiste o que for novo">${d.olho ? 'assistindo…' : faltaCatalogo ? textoAssistir(faltaCatalogo) : 'Procurar vídeos novos'}</button></div>` : `<p><b>Material do Drive</b> Nenhuma pasta escolhida<small>${d.material.podeLer ? 'o app só lê as pastas que você marcar, uma ou mais' : 'conecte o Google e escolha a pasta do canal em Configurar'}</small></p>
      ${d.material.podeLer ? '<button type="button" class="btn sutil" id="sh-pastas">Escolher as pastas</button>' : '<button type="button" class="btn sutil" id="sh-configurar">Configurar</button>'}`}
    </div>
    ${!d.lista.length ? `<div class="ro-vazio">${pet('dormindo')}<div><h2>Nenhum vídeo curto ainda.</h2><p>Escolha a pasta do Drive e a IA corta de 1 a 3 vídeos curtos só dela; o app já exporta cada um. Você só revisa.</p></div></div>` : mesaDosShorts(d)}
    <div class="ms-pe">
      ${d.paraRefazer.length ? `<details class="ms-reprovados"${estado.reprovadosFechado ? '' : ' open'}><summary>Reprovados recentes · ${d.paraRefazer.length}</summary><ul>${d.paraRefazer.map((r) => `<li><p><b>${esc(r.gancho || SEM_TITULO)}</b> ${esc([r.episodio && nomeEpisodio(r.episodio), r.motivo].filter(Boolean).join(' · '))}</p><button type="button" class="btn sutil pequeno" data-sh="refazer" data-id="${esc(r.id)}" title="Recria com o mesmo corte e texto, já aprovado, e exporta de novo">Refazer</button></li>`).join('')}</ul></details>` : ''}
      ${boletimDosReels(d.desempenho)}
    </div>`;

  $$('[data-fita]', caixa).forEach((f) => (f.scrollLeft = rolagens[f.dataset.fita] || 0));
  const alvoFoco = (qualFoco && caixa.querySelector(qualFoco)) || (cartaoFocado && caixa.querySelector(`[data-estudio="${CSS.escape(cartaoFocado)}"]`));
  alvoFoco?.focus({ preventScroll: true });
  if (estado.mesaRolagem) { $('main').scrollTop = estado.mesaRolagem.pagina; caixa.querySelector(`.ms-abre[data-id="${CSS.escape(estado.mesaRolagem.id)}"]`)?.focus({ preventScroll: true }); estado.mesaRolagem = null; }
  $('#sh-olho')?.addEventListener('click', async () => {
    const p = api.canalOlho();
    setTimeout(mostrarShorts, 300);
    await tentar(() => p);
    mostrarShorts();
  });
  // a pasta quem escolhe é a pessoa; a IA só corta dentro dela
  $('#sh-novos')?.addEventListener('click', () => abrirPastas());
  $('#sh-configurar')?.addEventListener('click', () => ir('ajustes'));
  $('#sh-pastas')?.addEventListener('click', () => abrirPastas());
  caixa.querySelectorAll('[data-sh]').forEach((b) => b.addEventListener('click', () => acaoShort(b.dataset.sh, b.dataset.id, b)));
  ligarMesa(caixa);
  caixa.querySelector('.ms-reprovados')?.addEventListener('toggle', (e) => (estado.reprovadosFechado = !e.target.open));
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
}

// o texto fica com a coluna que sobra: dividindo o painel estreito do estúdio com os outros campos por
// igual, ele caberia em ~10 letras
const linhaLetreiro = (t) => `<div class="sh-let"><input inputmode="decimal" class="sh-de" value="${esc(t.de)}" aria-label="Começa (s do vídeo curto)" title="começa (s do vídeo curto)"><input inputmode="decimal" class="sh-ate" value="${esc(t.ate)}" aria-label="Termina (s do vídeo curto)" title="termina (s do vídeo curto)"><input class="sh-txt" value="${esc(t.texto)}" aria-label="Texto na tela" placeholder="texto na tela"><label class="sh-imp" title="Texto de impacto: o único que pode ficar em cima do rosto (um por vídeo curto, até 24 letras)"><input type="checkbox" class="sh-impacto"${t.impacto ? ' checked' : ''}>no rosto</label><button type="button" class="es-x sh-let-tirar" title="Tirar este letreiro" aria-label="Tirar este letreiro">✕</button></div>`;

function cartaoShort(sh, d) {
  const gerando = d.gerando[sh.id];
  const est = gerando ? 'gerando' : sh.estado;
  const editavel = !gerando && sh.estado !== 'gerando';
  // sem os pedaços cortados no meio: a conta é do núcleo
  const dur = Math.round((sh.segundos ?? sh.fim - sh.inicio) * 10) / 10;
  return `<article class="sh-card est-${esc(est)}">
    <div class="sh-corpo">
      <div class="sh-cabeca">
        <span class="hj-selo${gerando || sh.estado === 'revisar' ? ' ambar' : ''}">${gerando ? 'gerando' : esc(ESTADO_SHORT[sh.estado] || sh.estado)}</span>
        <span class="hj-selo preto">${sh.formato === 'Letreiros' ? 'Letreiros' : 'Corte'}</span>
        <span class="mini">${esc(sh.take.nome)} · ${sh.inicio}–${sh.fim} s${sh.removidos?.length ? ` sem ${sh.removidos.length} pedaço(s)` : ''} (${dur} s)${sh.legenda ? ' · legenda' : ''}</span>
        <button type="button" class="es-x" data-sh="descartar" data-id="${esc(sh.id)}" title="Descartar" aria-label="Descartar"${editavel ? '' : ' disabled'}>✕</button>
      </div>
      ${gerando ? `<div class="sh-andando"><i class="pulso"></i>${esc(gerando)}…<span class="mini">leva alguns minutos — pode usar o app enquanto isso</span></div>` : ''}
      ${sh.estado === 'proposta' ? '<div class="ro-nota"><p>Isto é a <b>proposta em texto</b>. Ajuste se quiser, clique em <b>Aprovar o texto</b> e depois em <b>Exportar o vídeo curto</b>.</p></div>' : ''}
      ${sh.estado === 'revisar' && !gerando ? `<div class="ro-nota es-barrado"><p>${esc(sh.motivo || 'precisa de revisão')}</p></div>` : ''}
      <label class="sh-campo">Gancho (primeiros 2 s)<input class="sh-in-gancho" value="${esc(sh.gancho)}"${editavel ? '' : ' disabled'}></label>
      <div class="sh-campo sh-aparo"><div>Corte <span class="mini">(segundos do take — apare o começo ou o fim)</span></div>
        <div class="sh-letreiro sh-corte"><input inputmode="decimal" step="0.1" min="0" class="sh-in-inicio" value="${esc(sh.inicio)}"${editavel ? '' : ' disabled'}><span>–</span><input inputmode="decimal" step="0.1" min="0" class="sh-in-fim" value="${esc(sh.fim)}"${editavel ? '' : ' disabled'}><span>s</span><span class="mini">${dur} s de vídeo</span></div></div>
      <div class="sh-campo"><div>Letreiros <span class="mini">(segundos do vídeo curto · ficam abaixo do rosto, menos o marcado "no rosto")</span></div>
        <div class="sh-letreiros">${sh.textos.map(linhaLetreiro).join('')}</div>
        ${editavel ? `<button class="btn sutil pequeno" data-sh-add>+ letreiro</button>` : ''}</div>
      <label class="sh-campo">Chamada · vai na legenda do post, não no vídeo<input class="sh-in-cta" value="${esc(sh.cta)}"${editavel ? '' : ' disabled'}></label>
      ${sh.censurar?.length ? `<div class="sh-censurar">censurar: ${sh.censurar.map(esc).join(' · ')}</div>` : ''}
      ${sh.porQue ? `<details class="yt-porque"><summary>Por que esse corte</summary>${esc(sh.porQue)}</details>` : ''}
      ${sh.motion?.length ? `<details class="yt-porque"><summary>Motion · ${sh.motion.length} peça(s) ligadas à fala</summary>${sh.motion.map((m) => `<div class="mini">${esc(m.de)}–${esc(m.ate)} s · <b>${esc(MOTION_NOME[m.tipo] || m.tipo)}</b>${m.frase ? ` · "${esc(m.frase)}"` : ''}</div>`).join('')}</details>` : ''}
      ${sh.arquivo && sh.estado === 'aprovado' ? '<div class="ro-nota"><p>Você editou depois de exportar. <b>Exporte de novo</b> para o vídeo ficar igual ao texto.</p></div>' : ''}
      ${sh.noDrive ? '<div class="sh-pronto">★ aprovado — está no Drive, e o Cortes aprende com este</div>' : ''}
      ${sh.estado === 'pronto' ? `<div class="sh-pronto">✓ conferido em ${sh.rodadas} rodada(s) · ${sh.censuras?.length || 0} censura(s) · sem dado legível</div>` : ''}
      ${sh.tipoGancho || sh.virada ? `<div class="sh-estrutura">${sh.tipoGancho ? `<span class="yt-chip">gancho: ${esc(sh.tipoGancho)}</span>` : ''}${sh.virada ? `<span class="yt-chip">virada aos ${esc(sh.virada.segundo)} s</span><span class="mini">${esc(sh.virada.oQue)}</span>` : ''}</div>` : ''}
      <div class="sh-reprovar" hidden>
        <h3>Por que não serviu? O Cortes lê isso antes da próxima proposta.</h3>
        <div class="sh-motivos">${d.motivos.map((m) => `<button type="button" class="yt-chip" aria-pressed="false" data-motivo="${esc(m)}">${esc(m)}</button>`).join('')}</div>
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
    if (acao === 'aprovar') estado.aprovouEm = { id, em: performance.now() };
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
  if (acao === 'gerar') return acabouDeAprovar(id) ? undefined : exportarShort(id);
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
    <video id="pl-video" src="${videoDoShort(sh)}" controls playsinline></video>
    <div class="pl-lado">
      <h2>${esc(sh.gancho || SEM_TITULO)}</h2>
      <p class="mini">${sh.formato === 'Letreiros' ? 'Letreiros' : 'Corte'}${sh.episodio ? ` · ${esc(nomeEpisodio(sh.episodio))}` : ''}${sh.legenda ? ' · legenda, palavra a palavra' : ''}</p>
      ${sh.legenda ? LEGENDA_HTML : '<p class="mini">Este vídeo é sem legenda.</p>'}
      <p class="mini pl-teclas"><kbd>J</kbd> volta · <kbd>K</kbd> pausa · <kbd>L</kbd> avança</p>
      <div class="dl-pe"><button type="button" class="btn sutil" id="pl-mac">Abrir no player do ${document.documentElement.dataset.so === 'mac' ? 'Mac' : 'computador'}</button><button type="button" class="btn" id="pl-fechar">Fechar</button></div>
    </div>
  </div>`);
  const video = $('#pl-video');
  if (sh.legenda) ligarLegenda($('.player-sh'), id, video);
  atalhosDeVideo($('#dialogo'), video);
  video.addEventListener('error', () => {
    const aviso = document.createElement('div');
    aviso.className = 'ms-so-texto pl-sem-video';
    aviso.innerHTML = '<b>sem o vídeo</b>o arquivo não abriu neste computador';
    video.replaceWith(aviso);
  }, { once: true });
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
// A que espera pela pessoa vem primeiro e vira cartaz; as outras são fitas.
const COLUNAS_MESA = [
  ['Para revisar', (x) => x.estacao === 'revisar', 'assista, ajuste se quiser e mande ao Drive', 'Nada esperando você.'],
  ['Ideias', (x) => x.estacao === 'ideia', 'texto pronto, falta o vídeo', 'Texto que ainda não virou vídeo aparece aqui.'],
  ['Gerando', (x) => x.estacao === 'gerando', '', 'Nada exportando agora.'],
  ['No Drive', (x) => x.estacao === 'enviado', 'O que sobe para o Drive conta como aprovado, e a IA aprende com ele.', 'Nenhum enviado ainda.'],
];
const SEM_TITULO = 'Vídeo sem título';

const segundos = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const videoDoShort = (sh) => `short://video/${encodeURIComponent(sh.id)}?v=${encodeURIComponent(sh.geradoEm || '')}`;

/** O cartaz ou o quadro da fita: a capa de verdade (um quadro do próprio vídeo), o gancho e o próximo passo. */
function cartaoMesa(sh, d, cartaz = false) {
  const gerando = d.gerando[sh.id];
  // sem os pedaços cortados no meio: a conta é do núcleo
  const dur = Math.round((sh.segundos ?? sh.fim - sh.inicio) * 10) / 10;
  const nome = sh.gancho || SEM_TITULO;
  const capa = sh.arquivo && sh.estado !== 'proposta'
    ? `<video src="${videoDoShort(sh)}#t=1.5" preload="metadata" muted playsinline tabindex="-1"></video>`
    : '<span class="ms-so-texto"><b>só texto</b>ainda sem vídeo</span>';
  const botao = (acao, texto, off = false, forte = false) => `<button type="button" class="btn pequeno${forte ? '' : ' sutil'}" data-mini="${acao}" data-id="${esc(sh.id)}"${off ? ' disabled' : ''}>${texto}</button>`;
  let passo = '';
  if (gerando) passo = `<span class="ms-andando"><i class="pulso"></i>${esc(gerando)}…</span>`;
  else if (sh.estado === 'proposta') passo = botao('aprovar', 'Aprovar o texto');
  else if (['aprovado', 'revisar'].includes(sh.estado)) passo = botao('gerar', `${sh.arquivo ? 'Exportar de novo' : 'Exportar'} →`, !d.projeto.instalado);
  else if (sh.estado === 'pronto' && !sh.noDrive) passo = botao('conferir', 'Enviar ao Drive →', false, true);
  else if (sh.noDrive) passo = '<span class="ms-aprovado">★ aprovado</span>';
  const linha = sh.estado === 'pronto' ? `${sh.episodio ? nomeEpisodio(sh.episodio) : 'sem episódio'} · ${dur} s` : sh.estado === 'revisar' ? 'barrado pela privacidade: ajuste o trecho' : `${sh.episodio ? `${nomeEpisodio(sh.episodio)} · ` : ''}${dur} s`;
  return `<article class="${cartaz ? 'ms-cartaz' : 'ms-quadro'}${sh.estado === 'revisar' && !gerando ? ' barrado' : ''}" data-estudio="${esc(sh.id)}" tabindex="-1">
    <button type="button" class="ms-abre" data-id="${esc(sh.id)}" title="Abrir no estúdio" aria-label="Abrir no estúdio: ${esc(nome)}">${capa}</button>
    <div><h3 title="${esc(nome)}">${esc(nome)}</h3><small>${esc(linha)}</small>${passo}</div>
  </article>`;
}

function mesaDosShorts(d) {
  return COLUNAS_MESA.map(([titulo, filtro, nota, vazia], n) => {
    const lista = d.lista.filter((x) => filtro(x, d));
    const cartaz = n === 0;
    const rotulo = `<div class="ms-rotulo"><h2>${titulo} <b>${lista.length}</b></h2>${nota && (!cartaz || lista.length) ? `<p>${nota}</p>` : ''}</div>`;
    const itens = lista.map((sh) => cartaoMesa(sh, d, cartaz)).join('') || `<p class="ms-nada">${vazia}</p>`;
    // com muitos esperando, o cartaz encolhe: a parede inteira continua à vista sem virar um corredor
    return cartaz
      ? `<section class="ms-mural">${rotulo}<div class="ms-cartazes${lista.length > 5 ? ' muitos' : ''}">${itens}</div></section>`
      : `<section class="ms-trilho">${rotulo}<div class="ro-fita"><div class="ms-fila" data-fita="${titulo}">${itens}</div></div></section>`;
  }).join('');
}

/** O botão de exportar ou enviar nasce onde estava o de aprovar: o 2º clique de um duplo clique não vale. */
const acabouDeAprovar = (id) => estado.aprovouEm?.id === id && performance.now() - estado.aprovouEm.em <= 700;

function ligarMesa(caixa) {
  caixa.querySelectorAll('[data-estudio]').forEach((c) => c.addEventListener('click', (e) => {
    if (e.target.closest('[data-mini]')) return;
    abrirEstudio(c.dataset.estudio);
  }));
  // o vídeo exportado pode ter saído do disco: dizer isso, em vez de um quadro mudo
  caixa.querySelectorAll('.ms-abre video').forEach((v) => v.addEventListener('error', () => {
    const aviso = document.createElement('span');
    aviso.className = 'ms-so-texto';
    aviso.innerHTML = '<b>sem o vídeo</b>o arquivo não abriu neste computador';
    v.replaceWith(aviso);
  }, { once: true }));
  caixa.querySelectorAll('[data-mini]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.id;
    if (b.dataset.mini === 'aprovar') { estado.aprovouEm = { id, em: performance.now() }; if (await tentar(() => api.shortAprovar({ id }))) mostrarShorts(); }
    if (b.dataset.mini === 'gerar' && !acabouDeAprovar(id)) exportarShort(id);
    if (b.dataset.mini === 'conferir') abrirConferencia(id);
  }));
}

function abrirEstudio(id) {
  // de onde a pessoa saiu na mesa, para o "← Mesa" devolver no mesmo lugar
  const caixa = $('#sh-caixa');
  if (estado.tela === 'shorts' && caixa?.querySelector('.ro-faixa')) estado.mesaRolagem = { pagina: $('main').scrollTop, fitas: rolagemDasFitas(caixa), id };
  // a mesa pode estar rolada até outra fileira; o estúdio começa no topo dela.
  $('main').scrollTop = 0;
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
      b.scrollIntoView({ block: 'nearest' });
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
  const tecla = (e) => {
    if (['INPUT', 'TEXTAREA'].includes(e.target.tagName) || !video) return;
    const k = e.key.toLowerCase();
    if (k === 'k') { e.preventDefault(); video.paused ? video.play() : video.pause(); }
    if (k === 'j') video.currentTime = Math.max(0, video.currentTime - 2);
    if (k === 'l') video.currentTime = Math.min(video.duration || 0, video.currentTime + 2);
  };
  raiz.addEventListener('keydown', tecla);
  // o diálogo é um só para o app todo: sem tirar, o K tocava também os vídeos já fechados
  raiz.addEventListener('close', () => raiz.removeEventListener('keydown', tecla), { once: true });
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
const relogio = (t) => { const s = Math.round(t); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : String(s); };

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
  const linha = (rotulo, conteudo, ir = '') => `<div class="et-linha${rotulo === 'Take' ? ' et-take' : ''}"><div class="et-rot">${rotulo}</div><div class="et-pista${ir ? ' et-vai' : ''}">${conteudo}<i class="et-cabeca"></i></div></div>`;
  const removidos = l.corte.removidos.map((r, i) => (visivel(r.de, r.ate) ? `<div class="et-removido" style="left:${pc(r.de)}%;width:${pc(r.ate) - pc(r.de)}%" title="Cortado fora: ${r.de}–${r.ate} s do take"><button data-restaurar="${i}" title="Devolver este pedaço">↺</button></div>` : '')).join('');
  return `<div class="et" data-de="${j.de}" data-ate="${j.ate}" data-total="${j.total}">
    <div class="et-barra"><p>${MAC ? ATALHOS : ATALHOS.replace('⌘Z', 'Ctrl+Z')}</p>
      <div class="et-acoes" hidden><span class="et-acoes-txt"></span><button type="button" class="btn sutil pequeno" data-sel="cortar">✂ Cortar fora ⌫</button><button type="button" class="btn sutil pequeno" data-sel="pedido">Usar no pedido</button><button type="button" class="btn sutil pequeno" data-sel="fechar">✕ Esc</button></div>
      <button type="button" class="btn sutil pequeno" data-zoom="${estado.estudioZoom === 'take' ? 'corte' : 'take'}">${estado.estudioZoom === 'take' ? 'zoom no corte' : `take inteiro (${relogio(j.total)})`}</button></div>
    <div class="et-linha et-regua-linha"><div class="et-rot"></div><div class="et-pista et-regua" title="Clique para ir ao ponto · arraste para marcar um trecho (ou I e O)">${marcas.join('')}<i class="et-sel" hidden></i><i class="et-cabeca"></i></div></div>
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
    const limparArraste = () => {
      alca.removeEventListener('pointermove', andar);
      alca.removeEventListener('pointerup', soltar);
      alca.removeEventListener('pointercancel', cancelar);
      delete corte.dataset.dica;
    };
    const cancelar = () => {
      limparArraste();
      corte.style.left = `${Math.max(0, pc(inicio))}%`;
      corte.style.width = `${Math.min(100, pc(fim)) - Math.max(0, pc(inicio))}%`;
    };
    const soltar = async () => {
      limparArraste();
      if (t === (alca.dataset.alca === 'inicio' ? inicio : fim)) return;
      const avisos = await tentar(() => api.shortAparar({ id, [alca.dataset.alca]: t }));
      if (avisos?.length) erro(avisos.join(' · '));
      redesenhar();
    };
    alca.addEventListener('pointermove', andar);
    alca.addEventListener('pointerup', soltar, { once: true });
    alca.addEventListener('pointercancel', cancelar, { once: true });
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
    if (ate - de < 0.3) { fecharSel(); erro('Marque um trecho dentro do corte (a moldura branca).'); return; }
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
  alvo.innerHTML = `${p ? `<span class="hj-selo ambar">① ${segundos(p.t)} · no vídeo <button type="button" data-tirar="ponto" aria-label="Tirar o ponto">✕</button></span>` : ''}${t ? `<span class="hj-selo">trecho ${t.de}–${t.ate} s <button type="button" data-tirar="trecho" aria-label="Tirar o trecho">✕</button></span>` : ''}`;
  alvo.querySelectorAll('[data-tirar]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.tirar === 'ponto') { estado.estudioPonto = null; raiz.querySelector('#est-ponto').hidden = true; } else { estado.estudioTrecho = null; }
    desenharAlvo(raiz);
  }));
}

const ABAS_ESTUDIO = [['legenda', 'Legenda'], ['texto', 'Texto'], ['motion', 'Motion'], ['censuras', 'Censuras']];
const SUGESTOES_CORTES = ['Terminar no fim da fala', 'Tirar as pausas e as gaguejadas', 'Gancho mais forte', 'Encurtar para 30 s', 'Letreiro mais curto'];
const ATALHOS = 'espaço toca · ←→ 0,1 s (⇧ 1 s) · J K L · I O marcam · ⌫ corta · ⌘Z desfaz';

/** O estúdio ocupa do ponto onde começa até a barra de baixo, que muda de altura com o texto dela. */
function caberEstudio() {
  const r = $('.est');
  if (!r) return;
  const barra = $('#barra-acao');
  const topo = r.getBoundingClientRect().top + $('main').scrollTop;
  r.style.height = `${Math.max(430, window.innerHeight - topo - (barra && !barra.hidden ? barra.offsetHeight : 0))}px`;
}

async function mostrarEstudio(d, caixa) {
  const sh = d.lista.find((x) => x.id === estado.estudioShort);
  const gerando = d.gerando[sh.id];
  // a mesa se atualiza sozinha a cada 3 s enquanto algo trabalha; o estúdio só redesenha se ESTE
  // Short mudou, senão o vídeo voltaria ao começo e o pedido digitado sumiria
  const assinatura = JSON.stringify([sh, gerando || null, d.falhas?.[`short:${sh.id}`] || null]);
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
    <div class="est-topo">
      <button class="btn sutil pequeno" id="est-voltar">${estado.voltarPara === 'hoje' ? '← Hoje' : '← Mesa'}</button>
      <div class="est-qual"><h1 title="${esc(sh.gancho || SEM_TITULO)}">${esc(sh.gancho || SEM_TITULO)}</h1>
      <p>${sh.formato === 'Letreiros' ? 'Letreiros' : 'Corte'} · ${sh.episodio ? `${esc(sh.episodio)} · ` : ''}${um(l.corte.segundos)} s · ${gerando ? `<i class="pulso"></i> ${esc(gerando)}…` : esc(ESTADO_SHORT[sh.estado] || sh.estado)}</p></div>
      ${passosDaRevisao(sh, gerando)}
      <div class="est-acoes">
      <button class="btn sutil pequeno" data-est="desfazer"${sh.passos && !ocupado ? '' : ' disabled'} title="Desfaz a última mudança (${MAC ? '⌘Z' : 'Ctrl+Z'})"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5.5 2 2.5 5l3 3M3 5h6.200a4.300 4.300 0 0 1 0 8.600H5" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"/></svg> Desfazer</button>
      ${sh.estado === 'pronto' && !gerando ? '<button class="btn sutil pequeno" data-est="conferir" title="Um quadro a cada 2,5 s e as regras, antes de enviar">Conferir quadros</button>' : ''}
      ${noDrive ? '<button class="btn sutil pequeno" data-est="abrir-drive">Drive ↗</button>' : ''}
      ${sh.estado !== 'proposta' ? `<button class="btn sutil pequeno" data-est="gerar"${ocupado || !d.projeto.instalado ? ' disabled' : ''} title="Gera o MP4 sem enviar">Só exportar</button>` : ''}
      ${enviarHtml}
      </div>
    </div>
    ${faixaDeFalha(d.falhas, `short:${sh.id}`, 'A exportação')}
    ${l.avisos.length ? `<p class="est-avisos">${l.avisos.map(esc).join(' · ')}</p>` : ''}
    <div class="est-corpo">
      <aside class="est-cortes">
        <h2>Pedir · Cortes e Motion</h2>
        <div class="est-conversa" id="est-conversa">${conversa.length ? conversa.map((c) => `<div class="est-msg ${esc(c.quem)}"><b>${quem[c.quem] || esc(c.quem)}${c.ponto ? ` · no ponto ① (${segundos(c.ponto.t)})` : ''}${c.trecho ? ` · trecho ${c.trecho.de}–${c.trecho.ate} s` : ''}</b>${esc(c.texto)}</div>`).join('') : '<div class="mini">Peça com as suas palavras. Para mostrar onde, aponte no vídeo ou marque um trecho na régua.<br><br><b>Cortes</b>: corte, gancho, letreiros, tirar pedaços.<br><b>✦ Motion</b>: uma animação no ponto ou no trecho marcado.</div>'}</div>
        <div class="est-chips">${SUGESTOES_CORTES.map((x) => `<button type="button" class="btn sutil pequeno" data-sugestao="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        <div id="est-alvo" class="est-alvo"></div>
        <textarea id="est-pedido" rows="2" aria-label="O que mudar" placeholder="O que mudar? Ex.: tira a parte em que eu gaguejo · põe o cartão do perfil aqui">${esc(pedidoAntes)}</textarea>
        <div class="linha-btn est-pedir">
          <button class="btn sutil pequeno" id="est-apontar"${modo === 'nenhum' ? ' disabled' : ''}>Apontar</button>
          <button class="btn sutil pequeno" id="est-motion"${ocupado || sh.estado === 'proposta' ? ' disabled' : ''} title="O agente Motion põe uma peça no ponto ou no trecho marcado; as outras ficam">✦ Motion</button>
          <button class="btn sutil pequeno" id="est-enviar"${ocupado ? ' disabled' : ''}>Pedir ao Cortes</button>
        </div>
      </aside>
      <div class="est-meio">
        <div class="est-video-caixa">
          ${modo === 'previa' ? `<iframe id="est-previa" src="short://previa/index.html?v=${pv.versao}" title="Prévia do vídeo curto"></iframe>` : modo === 'exportado' ? `<video id="est-video" src="${videoDoShort(sh)}" controls playsinline></video>` : `<div class="est-sem-video">${preparando ? `<span>${pet('trabalhando')}preparando a prévia<br><span class="mini">${esc(gerando.replace(/^Prévia: /, ''))}…</span></span>` : pv?.erro ? `<span class="mini">${esc(pv.erro)}</span>` : sh.estado === 'proposta' ? 'só texto<br><span class="mini">aprove o texto para ver a prévia</span>' : 'sem prévia ainda'}</div>`}
          <div class="est-mira" hidden></div>
          <i class="est-ponto" id="est-ponto" hidden>1</i>
        </div>
        <div class="est-modos">
          ${pv?.pronta ? `<button type="button" class="btn pequeno${modo === 'previa' ? '' : ' preto'}" aria-pressed="${modo === 'previa'}" data-modo="previa" title="O vídeo curto como vai sair, desenhado na hora pelo mesmo código do render">Prévia</button>` : ''}${temVideo ? `<button type="button" class="btn pequeno${modo === 'exportado' ? '' : ' preto'}" aria-pressed="${modo === 'exportado'}" data-modo="exportado" title="O MP4 da última exportação">Exportado</button>` : ''}
        </div>
      </div>
      <aside class="est-painel">
        <div class="est-abas">${ABAS_ESTUDIO.map(([k, rot]) => `<button type="button" class="${k === aba ? 'on' : ''}" aria-pressed="${k === aba}" data-est-aba="${k}">${rot}${k === 'censuras' && sh.censuras?.length ? ` · ${sh.censuras.length}` : ''}${k === 'motion' && sh.motion?.length ? ` · ${sh.motion.length}` : ''}</button>`).join('')}${modo === 'previa' && !pv.conferido ? '<span class="est-recado" title="O borrão aparece na prévia depois que a privacidade confere aquele segundo do take (na 1ª exportação)">borrão: confere na exportação</span>' : ''}${velho ? '<span class="est-recado">vídeo de antes das mudanças</span>' : ''}</div>
        <div class="est-aba-corpo" id="est-aba"></div>
      </aside>
    </div>
    <div class="est-tempo">${linhaDoTempoHtml(l)}</div>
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
  caberEstudio(); // agora com a barra de baixo no lugar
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
    corpo.querySelectorAll('[data-motivo]').forEach((b) => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.classList.toggle('on'))));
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
    // o gorro só entra aqui: é o único lugar do app em que a animação é o trabalho
    corpo.innerHTML = `<div class="es-gorro">${pet('de-gorro')}<p><b>Uma peça num ponto:</b> aponte no vídeo (ou marque o trecho na régua), escreva o que quer à esquerda (ex.: “cartão do perfil saindo do celular”) e clique em <b>✦ Motion</b>. As outras peças ficam.</p></div>
      ${fazendo ? `<div class="sh-andando"><i class="pulso"></i>${esc(gerando)}…<span class="mini">leva de 1 a 3 minutos</span></div>` : ''}
      ${ms.length ? ms.map((m, i) => `<div class="est-mo${String(foco) === String(i) ? ' foco' : ''}"><p><span class="hj-selo ambar">${esc(MOTION_NOME[m.tipo] || m.tipo)}</span> ${esc(m.de)}–${esc(m.ate)} s${m.frase ? ` <q>${esc(m.frase)}</q>` : ''}</p><button class="btn sutil pequeno" data-mo-ir="${i}">Ir</button><button class="btn sutil pequeno" data-mo-tirar="${i}"${ocupado ? ' disabled' : ''}>Tirar</button></div>`).join('') : '<div class="mini">Nenhuma peça de motion ainda.</div>'}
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
    if (['gerar', 'enviar'].includes(a) && acabouDeAprovar(sh.id)) return;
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
    if (a === 'aprovar') { estado.aprovouEm = { id: sh.id, em: performance.now() }; if (await tentar(() => api.shortAprovar({ id: sh.id }))) redesenhar(); return; }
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
    if (estado.tela !== 'shorts' || $('#dialogo')?.open || $('#paleta')?.open) return;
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

// o Olho vê até 40 por vez (material.olhar): o botão não promete mais que isso
const textoAssistir = (n) => (n > 40 ? `Assistir 40 dos ${n} novos` : n === 1 ? 'Assistir o vídeo novo' : `Assistir os ${n} novos`);
const nomeDaPasta = (caminho) => String(caminho).split(' / ').pop();

/**
 * As pastas da vez: a pessoa anda pelo Drive aqui dentro, marca uma ou mais, e só elas são
 * lidas, assistidas e cortadas. Cada nível é uma pergunta só ao Drive.
 */
async function abrirPastas() {
  const d = await tentar(() => api.shorts());
  if (!d) return;
  let salvas = d.material.pastas;
  let material = d.material;
  const marcadas = new Map(salvas.map((p) => [p.id, p.caminho]));
  let trilha = estado.pastasTrilha || [];
  let lendo = 0;
  let ocupado = false;
  abrirDialogo(`<div class="tk-escolher">
    <div class="dl-topo"><h2>Quais pastas agora?</h2><p>Marque uma ou mais. O app só lê o que está dentro delas.</p><button type="button" class="btn sutil" id="ps-fechar">Fechar</button></div>
    <div class="tk-corpo"><div class="tk-lista"><nav class="ps-trilha" id="ps-trilha" aria-label="Onde você está no Drive"></nav><div id="ps-lista" aria-live="polite"></div></div><aside class="tk-lado" id="ps-lado"></aside></div>
  </div>`);
  const folha = $('#ps-lista').closest('.tk-escolher');
  const minha = () => folha.isConnected && $('#dialogo').open;
  $('#ps-fechar').addEventListener('click', fecharDialogo);
  const igual = () => marcadas.size === salvas.length && salvas.every((p) => marcadas.has(p.id));
  const coberta = (caminho) => [...marcadas.values()].some((c) => String(caminho).startsWith(`${c} / `));

  const lado = () => {
    const falta = material.videos - material.catalogados;
    $('#ps-lado').innerHTML = `<h3>${marcadas.size ? `${marcadas.size} pasta${marcadas.size > 1 ? 's' : ''} da vez` : 'Nenhuma pasta marcada'}</h3>
      ${marcadas.size ? `<ul class="ps-marcadas">${[...marcadas].map(([id, c]) => `<li title="${esc(c)}"><span>${esc(nomeDaPasta(c))}</span><button type="button" class="es-x" data-ps-tirar="${esc(id)}" aria-label="Tirar ${esc(nomeDaPasta(c))}"${ocupado ? ' disabled' : ''}>✕</button></li>`).join('')}</ul>` : '<p>Abra uma pasta para ver o que tem dentro, ou marque direto.</p>'}
      ${!igual() || !marcadas.size ? `<div class="tk-acao"><button type="button" class="btn" id="ps-usar"${ocupado || !marcadas.size ? ' disabled' : ''}>${ocupado ? 'lendo as pastas…' : 'Usar estas pastas'}</button></div>`
    : `<p>${material.videos ? `A IA já assistiu ${material.catalogados} de ${material.videos} vídeo${material.videos === 1 ? '' : 's'}.` : 'Não há vídeo nessas pastas.'}</p>
      ${falta ? `<button type="button" class="btn sutil" id="ps-olho"${d.olho ? ' disabled' : ''}>${textoAssistir(falta)}</button>` : ''}
      ${material.catalogados ? `<label for="ps-pedido">O que você quer delas? (opcional)</label><textarea id="ps-pedido" rows="2" placeholder="Ex.: só a parte em que a caixa é aberta"></textarea>
      <button type="button" class="btn sutil" id="ps-video">Escolher um vídeo</button>
      <div class="tk-acao"><select id="ps-quantos" aria-label="Quantos vídeos curtos"><option value="">1 a 3</option><option value="1">1 vídeo curto</option><option value="2">2 vídeos curtos</option><option value="3">3 vídeos curtos</option></select><button type="button" class="btn" id="ps-fazer"${d.cortesRodando ? ' disabled' : ''}>Fazer vídeos curtos</button></div>` : ''}`}`;
    $$('[data-ps-tirar]').forEach((b) => b.addEventListener('click', () => { marcadas.delete(b.dataset.psTirar); lista(); lado(); }));
    $('#ps-usar')?.addEventListener('click', async () => {
      ocupado = true; lado(); lista();
      const r = await tentar(() => api.drivePastasEscolher({ ids: [...marcadas.keys()] }));
      const novo = r && await tentar(() => api.shorts());
      ocupado = false;
      if (estado.tela === 'shorts' && r) mostrarShorts();
      if (!minha()) return;
      if (novo) { material = novo.material; salvas = material.pastas; marcadas.clear(); salvas.forEach((p) => marcadas.set(p.id, p.caminho)); }
      lista(); lado();
    });
    $('#ps-olho')?.addEventListener('click', async () => {
      fecharDialogo();
      const p = api.canalOlho();
      setTimeout(mostrarShorts, 300);
      await tentar(() => p);
      if (estado.tela === 'shorts') mostrarShorts();
    });
    $('#ps-video')?.addEventListener('click', () => { fecharDialogo(); abrirEscolherTake(); });
    $('#ps-fazer')?.addEventListener('click', async () => {
      const pedido = $('#ps-pedido').value.trim() || undefined;
      const quantos = Number($('#ps-quantos').value) || undefined;
      fecharDialogo();
      const p = api.canalRodar({ agente: 'cortes', pedido, quantos });
      setTimeout(mostrarShorts, 300);
      const r = await tentar(() => p);
      if (r?.vazio) erro(r.motivo);
      if (estado.tela === 'shorts') mostrarShorts();
    });
  };

  let pastas = null;
  const lista = () => {
    $('#ps-trilha').innerHTML = [{ nome: 'Drive' }, ...trilha].map((p, i, t) => (i === t.length - 1 ? `<b aria-current="page">${esc(p.nome)}</b>` : `<button type="button" data-ps-nivel="${i}">${esc(p.nome)}</button><span aria-hidden="true">›</span>`)).join('');
    $$('[data-ps-nivel]').forEach((b) => b.addEventListener('click', () => abrir(trilha.slice(0, Number(b.dataset.psNivel)))));
    if (!pastas) return;
    $('#ps-lista').innerHTML = pastas.length ? `<ul class="ps-pastas">${pastas.map((p, i) => {
      const dentro = coberta(p.caminho);
      return `<li class="${marcadas.has(p.id) || dentro ? 'on' : ''}"><label><input type="checkbox" data-ps="${i}"${marcadas.has(p.id) || dentro ? ' checked' : ''}${dentro || ocupado ? ' disabled' : ''}><span><b>${esc(p.nome)}</b><small>${dentro ? 'já vai junto com a pasta de cima' : p.videos ? `${p.videos} vídeo${p.videos > 1 ? 's' : ''} · ${p.assistidos === p.videos ? 'todos assistidos' : `${p.assistidos} assistido${p.assistidos === 1 ? '' : 's'}`}` : 'sem vídeo na última leitura'}</small></span></label><button type="button" class="btn sutil pequeno" data-ps-abrir="${i}" aria-label="Abrir ${esc(p.nome)}">Abrir ›</button></li>`;
    }).join('')}</ul>` : `<p class="ms-nada">${trilha.length ? 'Não há pastas aqui dentro.' : 'O app lê vídeos dentro de pastas. Crie uma no Drive e ponha as gravações nela.'}</p>`;
    $$('[data-ps]').forEach((c) => c.addEventListener('change', () => {
      const p = pastas[Number(c.dataset.ps)];
      if (c.checked) {
        // a de cima cobre as de dentro: uma só na lista
        for (const [id, caminho] of marcadas) if (caminho.startsWith(`${p.caminho} / `)) marcadas.delete(id);
        marcadas.set(p.id, p.caminho);
      } else marcadas.delete(p.id);
      c.closest('li').classList.toggle('on', c.checked);
      lado();
    }));
    $$('[data-ps-abrir]').forEach((b) => b.addEventListener('click', () => { const p = pastas[Number(b.dataset.psAbrir)]; abrir([...trilha, { id: p.id, nome: p.nome }]); }));
  };
  async function abrir(nova) {
    const vez = ++lendo;
    trilha = nova;
    pastas = null;
    lista();
    $('#ps-lista').innerHTML = '<p class="ms-nada">lendo esta pasta no Drive…</p>';
    let r;
    try { r = await api.drivePastas({ id: nova.at(-1)?.id }); } catch (e) {
      if (vez !== lendo || !minha()) return;
      $('#ps-lista').innerHTML = `<div class="ro-falha" role="alert"><div><b>!</b><p>${esc(semPrefixoIpc(e.message))}</p><button type="button" class="btn pequeno" id="ps-de-novo">Tentar de novo</button></div></div>`;
      $('#ps-de-novo').addEventListener('click', () => abrir(trilha));
      return;
    }
    if (vez !== lendo || !minha()) return;
    estado.pastasTrilha = trilha;
    pastas = r;
    lista();
  }
  lado();
  abrir(trilha);
}

/**
 * Escolher o vídeo que vira Short. A lista do material do Drive, por episódio, com a miniatura; a
 * pessoa escolhe um, diz o que quer dele (opcional) e o Cortes propõe só dali.
 */
async function abrirEscolherTake() {
  const [lista, mesa] = await Promise.all([tentar(() => api.shortsTakes()), api.shorts().catch(() => null)]);
  if (!lista) return;
  if (mesa && !mesa.material.pastas.length) return abrirPastas();
  const grupos = {};
  for (const t of lista) (grupos[t.pasta || 'sem pasta'] = grupos[t.pasta || 'sem pasta'] || []).push(t);
  const dur = (s) => (s >= 59.5 ? mmss(s) : `${Math.round(s || 0)} s`);
  // capa que não existe some sozinha (o onerror escrito na tag era barrado pela política de segurança)
  const semCapa = (raiz) => raiz.querySelectorAll('img').forEach((im) => im.addEventListener('error', () => im.remove(), { once: true }));
  const capa = (t) => `<img src="short://miniatura/${encodeURIComponent(t.id)}" alt="" loading="lazy">`;
  abrirDialogo(`<div class="tk-escolher">
    <div class="dl-topo"><h2>De qual gravação sai o vídeo curto?</h2><input id="tk-busca" aria-label="Procurar vídeo" placeholder="Procurar pelo nome, pasta ou o que acontece no vídeo" autocomplete="off"><button type="button" class="btn sutil" id="tk-fechar">Fechar</button></div>
    <div class="tk-corpo">
      <div class="tk-lista" id="tk-lista">${Object.entries(grupos).map(([pasta, ts]) => `<section class="tk-grupo"><h3>${esc(pasta.replace(/^[^/]*youtube[^/]*(\/ |$)/i, '') || 'raiz do canal')}</h3><div class="tk-grade">${ts.map((t) => `<button type="button" class="tk-item${t.catalogado ? '' : ' sem'}" aria-pressed="false" data-take="${esc(t.id)}" data-busca="${esc(semAcentos(`${t.nome} ${t.pasta} ${t.descricao || ''}`))}" title="${esc(t.descricao || 'o Olho ainda não viu este vídeo')}">
        <span class="tk-capa">${capa(t)}<span class="hj-dur">${dur(t.segundos)}</span>${t.editado ? '<span class="hj-selo">editado</span>' : ''}</span>
        <b>${esc(t.nome)}</b><small>${t.catalogado ? `${t.momentos} momento(s)` : 'sem catálogo'}${t.shorts ? ` · ${t.shorts} vídeo${t.shorts > 1 ? 's curtos já feitos' : ' curto já feito'}` : ''}</small></button>`).join('')}</div></section>`).join('')}<p class="ms-nada" id="tk-nada" hidden>Nenhum vídeo com isso no nome, na pasta ou na descrição.</p></div>
      <aside class="tk-lado" id="tk-lado"><p>Escolha um vídeo à esquerda.</p></aside>
    </div>
  </div>`);
  semCapa($('#tk-lista'));
  $('#tk-fechar').addEventListener('click', fecharDialogo);
  $('#tk-busca').addEventListener('input', (e) => {
    const q = semAcentos(e.target.value.trim());
    $$('.tk-item').forEach((b) => (b.hidden = q && !b.dataset.busca.includes(q)));
    $$('.tk-grupo').forEach((g) => (g.hidden = ![...g.querySelectorAll('.tk-item')].some((b) => !b.hidden)));
    $('#tk-nada').hidden = $$('.tk-item').some((b) => !b.hidden);
  });
  $$('.tk-item').forEach((b) => b.addEventListener('click', () => {
    $$('.tk-item').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    const t = lista.find((x) => x.id === b.dataset.take);
    $('#tk-lado').innerHTML = `<span class="tk-capa">${capa(t)}</span><h3>${esc(t.nome)}</h3><p class="mini">${esc(t.pasta || 'raiz do canal')} · ${dur(t.segundos)}${t.shorts ? ` · já rendeu ${t.shorts} vídeo${t.shorts > 1 ? 's curtos' : ' curto'}` : ''}</p>
      ${t.descricao ? `<p>${esc(t.descricao)}</p>` : '<div class="ro-nota"><p>O Olho ainda não viu este vídeo: o Cortes precisa do catálogo dele. Na tela Vídeos curtos, clique em “Assistir” antes.</p></div>'}
      <label for="tk-pedido">O que você quer dele? (opcional)</label><textarea id="tk-pedido" rows="3" placeholder="Ex.: a parte em que a caixa é aberta"></textarea>
      <div class="tk-acao"><select id="tk-quantos" aria-label="Quantos vídeos curtos"><option value="">1 a 3</option><option value="1">1 vídeo curto</option><option value="2">2 vídeos curtos</option><option value="3">3 vídeos curtos</option></select><button type="button" class="btn" id="tk-propor"${t.catalogado ? '' : ' disabled'}>Fazer vídeos curtos com este</button></div>`;
    semCapa($('#tk-lado'));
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
    <div class="dl-topo"><h2>Antes de enviar</h2><p id="conf-qual"></p></div>
    <ul class="conf-itens" id="conf-itens"><li>conferindo…</li></ul>
    <div class="conf-contato"><div class="ro-fita"><div class="conf-grade" id="conf-grade" tabindex="0" role="group" aria-label="Quadros do vídeo curto"><p class="ms-nada">tirando um quadro a cada 2,5 s…</p></div></div></div>
    <div class="dl-pe"><p id="conf-motivo"></p><button type="button" class="btn sutil" id="conf-voltar">Voltar</button><button type="button" class="btn" id="conf-enviar" disabled>Enviar ao Drive</button></div>
  </div>`);
  $('#conf-voltar').addEventListener('click', fecharDialogo);
  // tirar os quadros leva dezenas de segundos: se a pessoa voltou e abriu outro Short, a resposta deste não
  // pode cair na folha do outro (quadros de um, título e envio do outro)
  const folha = $('.conf-sh');
  const minha = () => folha.isConnected && $('#dialogo').open;
  const [c, d] = await Promise.all([tentar(() => api.shortConferencia({ id })), api.shorts().catch(() => null)]);
  if (!minha()) return;
  if (!c) {
    $('#conf-itens').innerHTML = '<li class="falha"><b>✗</b><span>A conferência não rodou. Volte e abra de novo.</span></li>';
    $('#conf-grade').innerHTML = '';
    return;
  }
  const sh = d?.lista.find((x) => x.id === id);
  if (sh) $('#conf-qual').textContent = `${sh.gancho || SEM_TITULO} · ${Math.round((sh.segundos ?? sh.fim - sh.inicio) * 10) / 10} s`;
  $('#conf-itens').innerHTML = c.itens.map((i) => `<li class="${i.aviso ? 'aviso' : i.ok ? 'ok' : 'falha'}"><b>${i.aviso ? '!' : i.ok ? '✓' : '✗'}</b><span>${esc(i.texto)}</span></li>`).join('');
  let motivo = !c.pode ? 'falta resolver o que está marcado com ✗' : !d?.podeEnviar ? d?.porQueNaoEnvia || 'conecte o Google em Configurar' : '';
  const botao = $('#conf-enviar');
  botao.textContent = `Enviar ao Drive${sh?.episodio ? ` · ${sh.episodio} / 2. Shorts` : ' · pasta Shorts da raiz'} (+ texto do post)`;
  // trava: é nos quadros que se procura dado pessoal; sem eles, não envia
  botao.disabled = true;
  $('#conf-motivo').textContent = motivo || 'espere os quadros para olhar antes de enviar';
  botao.addEventListener('click', async () => {
    botao.disabled = true;
    botao.textContent = 'enviando…';
    const ok = await tentar(() => api.shortDrive({ id }));
    if (!ok) { botao.disabled = false; botao.textContent = 'Enviar ao Drive'; return; }
    if (minha()) fecharDialogo();
    estado.estudioAssinatura = null;
    mostrarShorts();
  });
  let quadros = null;
  let falha = '';
  try { quadros = await api.shortQuadrosConferencia({ id }); } catch (e) { falha = semPrefixoIpc(e.message); }
  if (!minha()) return;
  if (!quadros?.length) {
    $('#conf-grade').innerHTML = `<p class="ms-nada">${esc(falha || 'nenhum quadro saiu deste vídeo')}</p>`;
    motivo = motivo || 'sem os quadros não dá para conferir: volte e abra de novo';
  } else $('#conf-grade').innerHTML = quadros.map((q) => `<figure><img src="${q.imagem}" alt=""><figcaption>${segundos(q.t)}</figcaption></figure>`).join('');
  botao.disabled = !!motivo;
  $('#conf-motivo').textContent = motivo;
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

// o que estava sendo escrito em cada conversa: trocar de conversa ou de tela não apaga
estado.dirTextos = {};
// "leu os comentários" é só de conversa antiga: o app não lê mais comentários
const PESQUISA_FEITA = (p) => ({ medir_hashtags: `mediu hashtags: ${esc(p.assunto || '')}`, avaliar_tema: `avaliou o tema: ${esc(p.assunto || '')}`, ler_drive: 'leu o Drive' })[p.tipo] || 'leu os comentários';
const dirPensando = (etapa) => `<p class="dt-etapa"><i class="pulso"></i> ${esc(etapa || 'pensando')}…</p>`;

/** Uma ação do Diretor: o que ele já fez, o que propõe e o que só sai com a confirmação da pessoa. */
function acaoDoDiretor(a) {
  const falhou = a.estado === 'proposta' && a.motivo;
  const risco = a.risco === 'confirmar';
  const comecando = a.estado === 'proposta' && a.agora && !a.motivo;
  const linha = falhou ? `${icone('aviso')}não deu: ${esc(a.motivo)}`
    : comecando ? '<i class="pulso"></i>começando…'
      : a.estado === 'proposta' ? ''
        : a.estado === 'rodando' ? '<i class="pulso"></i>fazendo…'
          : `✓ feito${a.motivo ? ` — ${esc(a.motivo)}` : ''}${a.onde ? ` · veja em ${esc(a.onde)}` : ''}`;
  const botao = a.estado === 'proposta' && !comecando ? `<button type="button" class="btn${risco ? '' : ' sutil'}" data-acao="${esc(a.id)}">${risco ? 'Confirmar' : falhou ? 'Tentar de novo' : 'Fazer'}</button>` : '';
  return `<div class="dt-acao est-${esc(a.estado)}${risco ? ' risco' : ''}"><p><b>${esc(a.rotulo)}</b>${linha ? `<small${falhou ? ' class="falhou"' : ''}>${linha}</small>` : ''}</p>${botao}</div>`;
}

async function mostrarDiretor({ relogio = false, chegando = false } = {}) {
  const caixa = $(`#caixa-${estado.tela}`);
  const d = await tentar(() => api.diretor());
  if (estado.tela !== 'diretor' || !caixa) return;
  if (!d) return leituraFalhou(caixa, 'Diretor', mostrarDiretor, { relogio: 'relogioDiretor', assinatura: 'dirAssinatura', ms: 2500 });
  const chaves = ['geral', ...Object.keys(d.conversas).filter((k) => k !== 'geral').sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))];
  if (!chaves.includes(estado.conversa)) chaves.push(estado.conversa);
  const conv = d.conversas[estado.conversa] || { mensagens: [] };
  const pensando = d.pensando.includes(estado.conversa);
  const vivo = d.aoVivo?.[estado.conversa];
  const sugestoes = ['O que eu gravo agora?', 'Me dá hashtags pro próximo vídeo', 'Esse título ou outro?', 'Como está o canal essa semana?'];

  // uma ação do Diretor andando: confere daqui a pouco. Um relógio só, e ele só redesenha se algo mudou
  clearTimeout(estado.relogioDiretor);
  if (!pensando && conv.mensagens.some((m) => (m.acoes || []).some((a) => a.estado === 'rodando' || (a.estado === 'proposta' && a.agora && !a.motivo)))) marcarRelogio('relogioDiretor', mostrarDiretor, 2500);
  const assinatura = JSON.stringify([estado.conversa, d]);
  if (relogio && estado.dirAssinatura === assinatura) return;
  estado.dirAssinatura = assinatura;

  const campoAntes = $('#dir-texto');
  if (campoAntes && !campoAntes.disabled) estado.dirTextos[campoAntes.dataset.conversa] = campoAntes.value;
  // lendo lá em cima, a tela não pula para o fim só porque uma ação terminou; quem chega de outra tela
  // vê o fim da conversa (escondida, a caixa esquece onde estava)
  const msgsAntes = $('#dir-msgs');
  const rolagem = !chegando && msgsAntes?.dataset.qual === `${estado.conversa}:${conv.mensagens.length}:${pensando}` ? msgsAntes.scrollTop : null;
  const numero = estado.conversa === 'geral' ? '' : ` do ${esc(estado.conversa)}`;

  trocarSemPerder(caixa, `<div class="dt">
      <aside class="dt-lado">
        <h2>Conversas</h2>
        <ul>${chaves.map((k) => { const trocas = (d.conversas[k]?.mensagens.length || 0) / 2 | 0; return `<li><button type="button" class="${k === estado.conversa ? 'on' : ''}" aria-pressed="${k === estado.conversa}" data-conv="${esc(k)}">${k === 'geral' ? 'Geral' : `Episódio ${esc(k)}`}<b title="${trocas} pergunta${trocas === 1 ? '' : 's'} nesta conversa">${trocas}</b></button></li>`; }).join('')}</ul>
        <form class="dt-novo" id="dir-novo"><input id="dir-ep" placeholder="V5" maxlength="4" aria-label="Episódio da conversa, por exemplo V5"><button class="btn sutil" id="dir-abrir">Abrir</button></form>
      </aside>
      <section class="dt-papo">
        <div class="ro-faixa"><h1>Diretor</h1></div>
        <p class="ro-sub">converse sobre o canal; ele lê a série, o material e o que a equipe entregou</p>
        ${d.semClaude ? '<div class="ro-falha" role="alert"><div><b>!</b><p>O Diretor trabalha pelo Claude Code deste computador — instale e faça login uma vez (claude).</p></div></div>' : ''}
        <div class="dt-msgs" id="dir-msgs" data-qual="${esc(estado.conversa)}:${conv.mensagens.length}:${pensando}" tabindex="0" role="region" aria-label="A conversa">
          ${!conv.mensagens.length && !pensando ? `<div class="dt-vazio">${pet(d.semClaude ? 'triste' : 'piscando')}<div><h2>Fala com o Diretor${numero}</h2>
            <p>Ele conhece a série, o seu estilo e o material do Drive, e chama a equipe quando precisa.</p>
            <div class="dt-sugestoes">${sugestoes.map((x) => `<button type="button" class="btn sutil" data-sugestao="${esc(x)}">${esc(x)}</button>`).join('')}</div></div></div>` : `<div class="dt-fio">
          ${conv.mensagens.map((m) => (m.quem === 'diretor' ? `<div class="dt-dele">${pet('parado')}<div>
              <div class="dt-texto"><span class="ro-so">Diretor: </span>${textoDoDiretor(m.texto)}</div>
              ${m.pesquisas?.length ? `<p class="dt-pesq">${m.pesquisas.map((p) => `<span>${icone('lupa')}${PESQUISA_FEITA(p)}${p.erro ? ` <span title="${esc(p.erro)}">${icone('aviso')}não deu</span>` : ''}</span>`).join('')}</p>` : ''}
              ${(m.acoes || []).map(acaoDoDiretor).join('')}</div></div>` : `<div class="dt-meu"><span class="ro-so">Você: </span>${esc(m.texto)}</div>`)).join('')}
          ${pensando ? `${vivo?.pergunta ? `<div class="dt-meu"><span class="ro-so">Você: </span>${esc(vivo.pergunta)}</div>` : ''}
            <div class="dt-dele">${pet('pensativo')}<div><div class="dt-texto" id="dir-ao-vivo">${vivo?.resposta ? textoDoDiretor(vivo.resposta) : dirPensando(vivo?.etapa)}</div></div></div>` : ''}</div>`}
        </div>
        <form class="dt-escrever" id="dir-form">
          <textarea id="dir-texto" rows="2" data-conversa="${esc(estado.conversa)}" aria-label="Fala com o Diretor" placeholder="Fala com o Diretor… (Enter envia, Shift+Enter quebra a linha)"${pensando ? ' disabled' : ''}></textarea>
          <button class="btn" type="submit"${pensando || d.semClaude ? ' disabled' : ''}>Enviar</button>
        </form>
      </section>
    </div>`);
  caixa.dataset.pronta = '1';

  const campo = $('#dir-texto');
  campo.value = pensando ? '' : estado.dirTextos[estado.conversa] || '';
  if (estado.dirRascunho && !pensando) {
    // o que já estava escrito fica; o rascunho que veio de Referências entra depois
    campo.value = [campo.value.trim(), estado.dirRascunho].filter(Boolean).join('\n\n');
    estado.dirRascunho = '';
    campo.focus();
  }
  const msgs = $('#dir-msgs');
  msgs.scrollTop = rolagem ?? msgs.scrollHeight;
  $('.dt-lado .on', caixa).scrollIntoView({ block: 'nearest' }); // com muitos episódios, a lista rola
  caixa.querySelectorAll('[data-conv]').forEach((b) => b.addEventListener('click', () => { estado.conversa = b.dataset.conv; mostrarDiretor(); }));
  $('#dir-novo').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = $('#dir-ep').value.trim().toUpperCase().replace(/^(\d)/, 'V$1');
    if (!/^V\d{1,3}$/.test(v)) return erro('escreva o episódio assim: V5');
    $('#dir-ep').value = '';
    estado.conversa = v;
    mostrarDiretor();
  });
  const enviar = async (texto, doCampo = false) => {
    if (!texto.trim()) return;
    const chave = estado.conversa;
    if (doCampo) campo.value = '';
    const p = api.diretorConversar({ chave, texto });
    setTimeout(() => estado.tela === 'diretor' && mostrarDiretor(), 200);
    const foi = await tentar(() => p);
    if (!foi && doCampo) {
      // não foi: a pergunta volta para o campo, em vez de fazer escrever tudo de novo
      estado.dirTextos[chave] = texto;
      const agora = $('#dir-texto');
      if (agora?.dataset.conversa === chave && !agora.disabled && !agora.value) agora.value = texto;
    }
    if (estado.tela !== 'diretor') return;
    await mostrarDiretor();
    // o campo ficou travado durante a resposta e perdeu o foco: devolve, para a próxima pergunta
    if (document.activeElement === document.body) $('#dir-texto')?.focus();
  };
  $('#dir-form').addEventListener('submit', (ev) => { ev.preventDefault(); enviar(campo.value, true); });
  campo.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); enviar(ev.target.value, true); } });
  caixa.querySelectorAll('[data-sugestao]').forEach((b) => b.addEventListener('click', () => enviar(b.dataset.sugestao)));
  caixa.querySelectorAll('[data-acao]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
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
      const agora = v.resposta ? textoDoDiretor(v.resposta) : dirPensando(v.etapa);
      if (agora !== antes) {
        antes = agora;
        const colado = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 60;
        bolha.innerHTML = agora;
        if (colado) msgs.scrollTop = msgs.scrollHeight;
      }
      setTimeout(acompanhar, 400);
    };
    setTimeout(acompanhar, 400);
  }
}

// ── o Radar ──

/*
 * O Radar: o que viraliza nos nichos do canal, com as thumbs e os títulos que performaram fora da
 * curva. É referência (não cópia) para o Diretor, o roteirista e a pessoa, com o que vem de fora do
 * Brasil e os canais que vale seguir.
 */
const PRATELEIRAS = ['brLongo', 'brCurto', 'mundoLongo', 'mundoCurto'];
const mil = (n) => (n >= 1e6 ? `${num(n / 1e6, 1)} mi` : n >= 1e3 ? `${num(n / 1e3, 0)} mil` : inteiro(n));

/*
 * Os episódios: cada vídeo com tudo dele num lugar (título, pasta do Drive, roteiro, títulos, análise,
 * Shorts). A etapa é deduzida do que existe; ninguém marca nada.
 * No Rolo cada um é um pedaço de filme de cinco quadros, revelado até onde o trabalho chegou.
 */
const ETAPAS_EP = [['pauta', 'Pauta'], ['roteiro', 'Roteiro'], ['gravado', 'Gravado'], ['editado', 'Editado'], ['publicado', 'No ar']];
estado.epAberto = null;
// as pastas que estão sendo criadas agora: pode ser mais de uma ao mesmo tempo
estado.epCriando = new Set();
// arredonda antes de separar: 119,8 s saía "1:60"
const mmss = (s) => { const t = Math.round(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/** O filme do episódio: o que já passou, onde está e o que falta. A imagem é de um vídeo do episódio no Drive. */
function filmeDoEpisodio(e) {
  const em = ETAPAS_EP.findIndex(([k]) => k === e.etapa);
  const quadro = e.capa ? `<img src="short://miniatura/${encodeURIComponent(e.capa)}" alt="" loading="lazy">` : '';
  return `<ol class="eo-filme" aria-label="${em < 0 ? 'Ainda sem etapa' : `Etapa: ${ETAPAS_EP[em][1]}`}">${ETAPAS_EP.map(([, nome], i) => `<li class="${i < em ? 'feita' : i === em ? 'agora' : ''}" title="${nome}">${i <= em ? quadro : ''}${i === em ? `<span>${nome}</span>` : `<span class="ro-so">${nome}: ${i < em ? 'feito' : 'falta'}</span>`}</li>`).join('')}</ol>`;
}

/** Texto longo da análise em 2 linhas; quando sobra, um clique mostra inteiro. */
const dobrado = (t, onde) => `<button type="button" class="eo-dobra" data-dobra="${esc(`${onde}: ${t}`)}" aria-expanded="false" title="ler inteiro"><span>${esc(t)}</span></button>`;
function ligarDobras(raiz) {
  $$('.eo-dobra', raiz).forEach((b) => {
    const texto = b.firstElementChild;
    // coube inteiro: não é botão de nada, e o Tab não precisa parar aqui
    if (b.getAttribute('aria-expanded') !== 'true' && texto.scrollHeight <= texto.clientHeight + 1) return b.replaceWith(texto);
    b.addEventListener('click', () => b.setAttribute('aria-expanded', String(b.getAttribute('aria-expanded') !== 'true')));
  });
}

/**
 * A análise do corte em UMA linha do tempo: onde o vídeo perde energia, onde estão os Shorts e onde
 * aparece dado. O texto longo fica a um clique.
 */
function analiseCompacta(a) {
  const x = a.analise;
  const perde = x.ritmo?.perde_energia || [];
  const dados = x.dados_visiveis || [];
  const dur = Math.max(1, a.fonte?.segundos || 0, ...[...perde, ...x.momentos_shorts, ...dados].map((t) => Number(t.ate) || 0));
  // o desenho é uma imagem para quem ouve a tela: os trechos vão escritos no nome dela
  const trilho = (nome, lista, classe, texto) => {
    const frases = lista.map((t) => `${mmss(t.de)}–${mmss(t.ate)} · ${texto(t)}`);
    return `<div class="an-trilho"><span>${nome}</span><div role="img" aria-label="${esc(`${nome}: ${frases.join('; ') || 'nenhum trecho'}`)}">${lista.map((t, i) => `<i class="${classe}" style="left:${((t.de / dur) * 100).toFixed(2)}%;width:${Math.max(0.6, ((t.ate - t.de) / dur) * 100).toFixed(2)}%" title="${esc(frases[i])}"></i>`).join('')}</div></div>`;
  };
  const parado = perde.reduce((s, t) => s + (t.ate - t.de), 0);
  return `<section class="an" aria-label="A análise do corte do ${esc(a.episodio)}">
    <dl class="an-nums">
      <div><dt>duração</dt><dd>${mmss(dur)}</dd></div>
      <div${parado / dur > 0.3 ? ' class="alerta"' : ''}><dt>do vídeo perde energia</dt><dd>${Math.round((parado / dur) * 100)}%</dd></div>
      <div><dt>momentos para vídeo curto</dt><dd>${x.momentos_shorts.length}</dd></div>
      <div${dados.length ? ' class="alerta"' : ''}><dt>trecho(s) com dado à mostra</dt><dd>${dados.length}</dd></div>
    </dl>
    <div class="an-tempo">
      ${trilho('Curtos', x.momentos_shorts, 'curto', (t) => t.gancho)}
      ${trilho('Perde energia', perde, 'perde', (t) => t.por_que)}
      ${trilho('Dado à mostra', dados, 'dado', (t) => t.o_que)}
      <div class="an-eixo" aria-hidden="true"><span></span><div>${[0, 0.25, 0.5, 0.75, 1].map((f) => `<em style="left:${f * 100}%">${mmss(dur * f)}</em>`).join('')}</div></div>
    </div>
    <div class="an-tres">
      <div><h3>Momentos para vídeo curto</h3><ul>${x.momentos_shorts.map((m) => `<li><b>${mmss(m.de)}</b>${dobrado(m.gancho, `${a.episodio} curto`)}</li>`).join('')}</ul></div>
      <div><h3>Onde perde energia</h3><ul>${perde.map((p) => `<li><b>${mmss(p.de)}</b>${dobrado(p.por_que, `${a.episodio} perde`)}</li>`).join('') || '<li class="an-nenhum">nenhum trecho</li>'}</ul></div>
      <div><h3>Levar para o próximo</h3><ul>${(x.para_o_proximo || []).map((p) => `<li>${dobrado(p, `${a.episodio} próximo`)}</li>`).join('') || '<li class="an-nenhum">nada anotado</li>'}</ul></div>
    </div>
    <div class="an-pe"><button type="button" class="btn" data-shorts-do="${esc(a.episodio)}"${a.fonte?.id ? '' : ' disabled title="os vídeos curtos saem do vídeo que está no Drive"'}>Gerar os 3 vídeos curtos</button>
      <details class="an-mais" data-dobra="analise-${esc(a.episodio)}"><summary>Resumo, o que já ficou explicado e título/thumb</summary>
        <p>${esc(x.resumo)}</p><h3>Deixa para o próximo</h3><p>${esc(x.pergunta_que_deixa)}</p>
        <h3>Já ficou explicado (não repetir)</h3><ul>${x.explicado.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
        <h3>Título e thumb</h3><p>${esc(x.titulo_thumb || '')}</p></details></div>
  </section>`;
}

async function mostrarEpisodios({ relogio = false } = {}) {
  const caixa = $(`#caixa-${estado.tela}`);
  const d = await tentar(() => api.episodios());
  if (estado.tela !== 'episodios' || !caixa) return;
  if (!d) return leituraFalhou(caixa, 'Episódios', mostrarEpisodios, { relogio: 'relogioEpisodios', assinatura: 'epAssinatura', ms: 4000 });
  // só as análises falharam: vale a última leitura boa, que também mantém o relógio andando
  const an = (await tentar(() => api.analises())) || estado.epAnalises || { editados: [], feitas: {}, andando: {}, projeto: false };
  if (estado.tela !== 'episodios') return;
  estado.epAnalises = an;

  // um relógio só, e ele só redesenha quando a análise mudou de passo
  clearTimeout(estado.relogioEpisodios);
  if (Object.keys(an.andando).length) marcarRelogio('relogioEpisodios', mostrarEpisodios, 4000);
  const assinatura = JSON.stringify([d, an, estado.epAberto, !!estado.epRascunho, [...estado.epCriando]]);
  if (relogio && estado.epAssinatura === assinatura) return;
  estado.epAssinatura = assinatura;

  const cartao = (e) => {
    const feita = an.feitas[e.episodio];
    const andando = an.andando[e.episodio];
    const noDrive = an.editados.some((x) => x.episodio === e.episodio);
    const aberto = estado.epAberto === e.episodio;
    const id = esc(e.episodio);
    const tem = [e.pasta?.takes ? `${e.pasta.takes} take${e.pasta.takes > 1 ? 's' : ''}` : '', e.titulos.length ? `${e.titulos.length} título${e.titulos.length > 1 ? 's' : ''}` : '', e.hashtags.length ? 'hashtags' : '', e.shorts ? `${e.shorts} vídeo${e.shorts > 1 ? 's curtos' : ' curto'}` : '', e.video ? `${mil(e.video.views)} views` : ''].filter(Boolean);
    // sem título não há pasta (o título é o nome dela no Drive): diz onde escrever
    const pasta = estado.epCriando.has(e.episodio) ? '<button type="button" class="btn sutil pequeno" disabled>criando…</button>'
      : !e.titulo ? '<span class="eo-falta">← escreva o título para criar a pasta no Drive</span>'
      : !e.pasta ? `<button type="button" class="btn sutil pequeno" data-ep-pasta="${id}"${d.podeEscrever ? '' : ' disabled'}>Criar pasta no Drive</button>`
        : e.pastaDesatualizada ? `<button type="button" class="btn sutil pequeno" data-ep-pasta="${id}"${d.podeEscrever ? '' : ' disabled'} title="hoje: ${esc(e.pasta.nome)}">Renomear a pasta</button>`
          : e.pastaLink ? `<button type="button" class="btn sutil pequeno" data-ep-abrir="${esc(e.pastaLink)}" title="Abrir a pasta no Drive">Pasta ${icone('fora')}</button>` : '';
    const corte = andando ? `<span class="eo-andando"><i class="pulso"></i>${esc(andando)}…</span>`
      : feita ? `<button type="button" class="btn sutil pequeno" data-ep-ver="${id}" aria-expanded="${aberto}">${aberto ? 'Fechar a análise' : 'Ver a análise'}</button>`
        : noDrive ? `<button type="button" class="btn pequeno" data-analisar="${id}"${an.projeto ? '' : ' disabled title="falta o motor de vídeo neste computador: instale em Vídeos curtos"'}>Analisar o corte</button>` : '';
    const usar = !e.titulo && (e.titulos.length || e.pauta?.titulo) ? `<div class="eo-usar"><span>Usar</span>${[...new Set([e.pauta?.titulo, ...e.titulos].filter(Boolean))].slice(0, 4).map((t) => `<button type="button" class="btn sutil pequeno" data-ep-usar="${id}" data-t="${esc(t)}" title="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : '';
    return `<article class="eo" data-ep-solta="${id}" aria-label="Episódio ${esc(e.numero)}">
      <b class="eo-num">${esc(e.numero)}</b>
      <div class="eo-corpo"><input class="eo-titulo" data-ep-titulo="${id}" value="${esc(e.titulo)}" title="${esc(e.titulo)}" aria-label="Título do ${id}" placeholder="Escreva o título do ${id}…">
        ${usar}${tem.length ? `<p class="eo-tem">${tem.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : ''}</div>
      ${filmeDoEpisodio(e)}
      <div class="eo-acoes">${corte}${pasta}
        ${e.pauta || e.pautaDoRoteiro ? `<button type="button" class="btn sutil pequeno" data-ep-pauta="${esc(e.pautaDoRoteiro || e.pauta.id)}"${e.pautaDoRoteiro ? ' data-ep-roteiro' : ''}>${e.temRoteiro ? 'Roteiro' : 'Pauta'}</button>` : ''}
        <button type="button" class="btn sutil pequeno" data-ep-diretor="${id}">Diretor${e.conversa ? ` · ${e.conversa}` : ''}</button></div>
      ${feita && aberto ? analiseCompacta(feita) : ''}
    </article>`;
  };
  const prox = esc(d.proximo);
  // o cartão novo nasce só na tela; vira episódio quando o título é escrito
  const rascunho = estado.epRascunho ? `<article class="eo" id="ep-rascunho" aria-label="Episódio novo"><b class="eo-num">${prox.slice(1)}</b><div class="eo-corpo"><input class="eo-titulo" id="ep-rascunho-titulo" aria-label="Título do ${prox}" placeholder="O título do ${prox} — Enter para guardar"></div></article>` : '';

  trocarSemPerder(caixa, `
    <div class="ro-faixa"><h1>Episódios</h1><div class="ro-acoes"><button type="button" class="btn" id="ep-novo">+ ${prox}</button></div></div>
    ${!d.podeEscrever ? '<div class="ms-avisos"><div class="ro-nota"><p><b>Para o app criar a pasta do episódio no Drive</b>, conecte o Google em Configurar (uma vez). O app só <b>cria e renomeia pasta</b>.</p><button type="button" class="btn" id="ep-conectar">Ir para Configurar</button></div></div>' : ''}
    <p class="ro-sub">Arraste o vídeo editado (baixa resolução) em cima de um episódio para analisar o corte.</p>
    <div class="eo-lista">${rascunho}${d.lista.map(cartao).join('')}</div>
    ${!d.lista.length && !rascunho ? `<div class="ro-vazio">${pet('pensativo')}<div><h2>Nenhum episódio ainda.</h2><p>Clique em “+ ${prox}” e escreva o título: ele vira o nome da pasta no Drive.</p></div></div>` : ''}`);
  caixa.dataset.pronta = '1';

  const redesenhar = () => { if (estado.tela === 'episodios') return mostrarEpisodios(); };
  /*
   * Guarda o título e redesenha. `apertou` diz o que o Enter deixou em foco. O respiro é para o clique:
   * sair do campo clicando num botão salvava e trocava a tela antes de o dedo subir, e o clique se perdia.
   */
  const salvarTitulo = async (episodio, titulo, { respiro = 0, focar = false, aoGuardar = () => {} } = {}) => {
    if (!(await tentar(() => api.episodioDefinir({ episodio, titulo })))) return false;
    aoGuardar();
    // o que foi guardado não é mais "digitado e não salvo"
    const campo = caixa.querySelector(`[data-ep-titulo="${episodio}"]`);
    if (campo) campo.value = campo.defaultValue = titulo;
    if (respiro) await new Promise((r) => setTimeout(r, respiro));
    await redesenhar();
    if (focar && document.activeElement === document.body) caixa.querySelector(`[data-ep-titulo="${episodio}"]`)?.focus({ preventScroll: true });
    return true;
  };
  // Enter guarda e fica no lugar; sair do campo também guarda. Redesenhar a tela não é sair do campo.
  const ligarTitulo = (i, aoSair) => {
    let enter = false;
    i.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { enter = true; i.blur(); } });
    i.addEventListener('blur', () => { if (!caixa.trocando) aoSair(i.value.trim(), { respiro: enter ? 0 : 250, focar: enter }); enter = false; });
  };
  caixa.querySelectorAll('[data-ep-titulo]').forEach((i) => ligarTitulo(i, (t, como) => {
    if (t && t !== i.defaultValue) salvarTitulo(i.dataset.epTitulo, t, como);
    else if (!t) i.value = i.defaultValue;
  }));
  const novo = $('#ep-rascunho-titulo');
  if (novo) ligarTitulo(novo, async (t, como) => {
    if (estado.epGuardandoNovo) return;
    if (!t) {
      // o mesmo respiro: tirar o cartão no meio do clique movia a lista, e o clique caía no vazio
      await new Promise((r) => setTimeout(r, 250));
      const agora = $('#ep-rascunho-titulo');
      if (!agora || agora.value.trim() || agora === document.activeElement) return;
      estado.epRascunho = false;
      $('#ep-rascunho').remove();
      if (!d.lista.length) redesenhar();
      return;
    }
    // o cartão e o texto só saem da tela depois de guardados
    estado.epGuardandoNovo = salvarTitulo(d.proximo, t, { ...como, aoGuardar: () => { estado.epRascunho = false; const c = $('#ep-rascunho-titulo'); if (c) c.value = c.defaultValue; } });
    try { await estado.epGuardandoNovo; } finally { estado.epGuardandoNovo = null; }
  });
  $('#ep-novo').addEventListener('click', async () => {
    // com um título novo sendo guardado, este clique já é o do episódio seguinte
    if (estado.epGuardandoNovo) await estado.epGuardandoNovo;
    if (!$('#ep-rascunho')) { estado.epRascunho = true; await mostrarEpisodios(); }
    $('main').scrollTop = 0;
    $('#ep-rascunho-titulo')?.focus();
  });
  caixa.querySelectorAll('[data-ep-usar]').forEach((b) => b.addEventListener('click', () => salvarTitulo(b.dataset.epUsar, b.dataset.t)));
  caixa.querySelectorAll('[data-ep-pasta]').forEach((b) => b.addEventListener('click', async () => {
    const ep = b.dataset.epPasta;
    const campo = caixa.querySelector(`[data-ep-titulo="${ep}"]`);
    const digitado = campo?.value.trim() || '';
    const rotulo = b.textContent;
    b.disabled = true;
    b.textContent = 'criando…';
    // o título digitado e ainda não salvo vai primeiro: o clique chega antes do salvar do campo,
    // e o app diria "defina o título" com o título escrito na tela
    if (digitado && digitado !== campo.defaultValue.trim() && !(await tentar(() => api.episodioDefinir({ episodio: ep, titulo: digitado })))) return redesenhar();
    if (!digitado && campo) { campo.focus(); campo.classList.add('falta'); erro(`Escreva o título do ${ep} aqui: ele vira o nome da pasta no Drive.`); b.disabled = false; b.textContent = rotulo; return; }
    // guardado fora da tela: salvar o título redesenha no meio, e o botão voltava a aceitar clique
    estado.epCriando.add(ep);
    await tentar(() => api.episodioPasta({ episodio: ep }));
    estado.epCriando.delete(ep);
    redesenhar();
  }));
  caixa.querySelectorAll('[data-ep-abrir]').forEach((b) => b.addEventListener('click', () => tentar(() => api.abrirLink({ link: b.dataset.epAbrir }))));
  caixa.querySelectorAll('[data-ep-diretor]').forEach((b) => b.addEventListener('click', () => { estado.conversa = b.dataset.epDiretor; ir('diretor'); }));
  caixa.querySelectorAll('[data-ep-pauta]').forEach((b) => b.addEventListener('click', () => { abrirPautaDoEpisodio(b.dataset.epPauta, b.hasAttribute('data-ep-roteiro')); ir('equipe'); }));
  caixa.querySelectorAll('[data-ep-ver]').forEach((b) => b.addEventListener('click', () => { estado.epAberto = estado.epAberto === b.dataset.epVer ? null : b.dataset.epVer; mostrarEpisodios(); }));
  // a conexão do Google é uma só, e já escreve: conecta-se em Ajustes
  $('#ep-conectar')?.addEventListener('click', () => ir('ajustes'));

  // a análise do corte: pelo botão (do Drive) ou soltando o arquivo em cima do episódio
  const analisarEp = async (episodio, arquivo) => {
    const p = api.analisarEpisodio({ episodio, arquivo });
    setTimeout(redesenhar, 300);
    if (await tentar(() => p)) estado.epAberto = episodio;
    redesenhar();
  };
  caixa.querySelectorAll('[data-analisar]').forEach((b) => b.addEventListener('click', () => analisarEp(b.dataset.analisar)));
  caixa.querySelectorAll('[data-ep-solta]').forEach((c) => {
    c.addEventListener('dragover', (ev) => { ev.preventDefault(); c.classList.add('sobre'); });
    // passar por cima de um botão do próprio cartão não é sair dele
    c.addEventListener('dragleave', (ev) => { if (!c.contains(ev.relatedTarget)) c.classList.remove('sobre'); });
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
  // a miniatura vem do Drive: sem internet ou sem capa, fica o quadro liso
  $$('.eo-filme img', caixa).forEach((i) => i.addEventListener('error', () => i.remove(), { once: true }));
  ligarDobras(caixa);
}

/*
 * Referências. Um nicho por vez. Cada bloco responde uma pergunta: o que eu faço com isso? quem está
 * fora da curva? que título serve de modelo? O texto longo é cortado na fonte (radar.validarAnalise
 * recusa).
 */
estado.radarNicho = null;
estado.radarOnde = 'br';

const LINK_YT = (id) => `https://youtu.be/${id}`;

/** Copiar, com o que vai ser copiado no nome: a lista tem vários iguais, um embaixo do outro. */
const copiavel = (id, texto, rotulo = 'Copiar') => `<button type="button" class="btn sutil pequeno" id="${esc(id)}" data-copiar-canal="${esc(texto)}" aria-label="${rotulo}: ${esc(texto)}">${rotulo}</button>`;

/** Um vídeo do ranking: a linha inteira abre no YouTube; copiar é um botão à parte, ao lado. */
function linhaDoRanking(v, thumbs, maior) {
  const curto = v.formato === 'curto';
  return `<li><button type="button" class="re-video" id="re-v-${esc(v.id)}" data-yt-link="${esc(v.link)}" title="Abrir no YouTube">
      <span class="re-thumb">${thumbs[v.id] ? `<img src="${thumbs[v.id]}" alt="">` : ''}</span>
      <span class="re-dados"><strong title="${esc(v.titulo)}">${esc(v.titulo)}</strong>
        <small>${esc(v.canal)} · ${v.inscritos === null ? 'inscritos ocultos' : `${mil(v.inscritos)} inscritos`} · ${v.formato === 'curto' ? 'Short' : `${Math.round(v.segundos / 60)} min`} · ${mil(v.views)} views</small>
        <i class="re-barra${curto ? ' curto' : ''}" style="width:${Math.max(2, (v.foraDaCurva / maior) * 100).toFixed(1)}%"></i></span>
      <b>${num(v.foraDaCurva, v.foraDaCurva >= 10 ? 0 : 1)}×</b></button>
    ${copiavel(`re-c-${v.id}`, v.titulo, 'Copiar título')}</li>`;
}

/** Uma ideia pronta para usar: a do agente (com onde encaixa) ou a novidade que veio de fora. */
function ideiaDoRadar(u, k, thumbs, videos) {
  const id = (u.ids || [])[0];
  return `<article class="re-ideia">
    ${id ? `<button type="button" class="re-thumb" tabindex="-1" data-yt-link="${esc(LINK_YT(id))}" aria-label="Ver a referência" title="${esc(videos.get(id)?.titulo || 'Abrir no YouTube')}">${thumbs[id] ? `<img src="${thumbs[id]}" alt="">` : ''}</button>` : '<span class="re-thumb"></span>'}
    <div>${u.chip ? `<span class="re-chip${u.fora ? ' fora' : ''}">${esc(u.chip)}</span>` : ''}
      <h3>${dobrado(u.cabeca, 'ideia')}</h3>${u.apoio ? `<p>${dobrado(u.apoio, 'como')}</p>` : ''}
      <div class="re-botoes"><button type="button" class="btn pequeno" id="re-d-${k}" data-rf-diretor="${esc(u.cabeca)}">Levar ao Diretor</button>
        ${id ? `<button type="button" class="btn sutil pequeno" id="re-r-${k}" data-yt-link="${esc(LINK_YT(id))}">Ver a referência</button>` : ''}</div></div>
  </article>`;
}

/** Um tema já avaliado: a nota à vista, o porquê e o título sugerido dentro. */
function temaAvaliado(t) {
  const av = t.analise?.avaliacao || {};
  const n = Math.round(av.nota || 0);
  return `<details class="re-tema" data-dobra="tema-${esc(t.tema)}"><summary><b class="re-nota ${n >= 7 ? 'boa' : n >= 5 ? 'media' : 'fraca'}">${esc(av.nota ?? '—')}</b><span>${esc(t.tema)}${av.veredito ? `<small>${esc(av.veredito)}</small>` : ''}</span></summary>
    <div>${av.por_que ? `<p>${esc(av.por_que)}</p>` : ''}
      ${av.titulo_sugerido ? `<div class="re-copia"><p><b>${esc(av.titulo_sugerido)}</b></p>${copiavel(`re-t-${t.tema}`.replace(/[^\p{L}\p{N}-]/gu, '-'), av.titulo_sugerido)}</div>` : ''}
      ${av.thumb_sugerida ? `<p class="re-fraco">Thumb: ${esc(av.thumb_sugerida)}</p>` : ''}</div></details>`;
}

async function mostrarRadar({ relogio = false } = {}) {
  const caixa = $(`#caixa-${estado.tela}`);
  const d = await tentar(() => api.radar());
  if (estado.tela !== 'radar' || !caixa) return;
  if (!d) return leituraFalhou(caixa, 'Referências', mostrarRadar, { relogio: 'relogioRadar', assinatura: 'radarAssinatura', ms: 3000 });
  const r = d.radar;
  const a = r?.analise || {};
  const nichos = r ? r.nichos : [];
  const nicho = nichos.find((n) => n.id === estado.radarNicho) || nichos[0];
  const onde = estado.radarOnde;

  // um relógio só, e ele só redesenha quando a varredura mudou de passo: antes, o tema que
  // estivesse sendo digitado sumia a cada 3 s
  clearTimeout(estado.relogioRadar);
  if (d.andando) marcarRelogio('relogioRadar', mostrarRadar, 3000);
  const assinatura = JSON.stringify([r, d.temas, Object.keys(d.thumbs).length, d.andando, d.temChave, nicho?.id, onde]);
  if (relogio && estado.radarAssinatura === assinatura) return;
  estado.radarAssinatura = assinatura;

  const videos = new Map((r?.nichos || []).flatMap((n) => PRATELEIRAS.flatMap((k) => (n[k] || []).map((v) => [v.id, { ...v, nicho: n.id }]))));
  // análise antiga não dizia o nicho: descobre pelo vídeo de referência
  const doNicho = (x) => (x.nicho ? x.nicho === nicho.id : (x.ids || []).some((id) => videos.get(id)?.nicho === nicho.id));
  const lista = nicho ? [...(nicho[`${onde}Longo`] || []), ...(nicho[`${onde}Curto`] || [])].sort((x, y) => y.foraDaCurva - x.foraDaCurva).slice(0, 8) : [];
  const maior = Math.max(1, ...lista.map((v) => v.foraDaCurva));
  const usar = nicho ? [...(a.ideias || []).filter(doNicho).map((i) => ({ cabeca: i.ideia, apoio: i.como, chip: i.encaixe, ids: i.ids })), ...(a.novidades || []).filter(doNicho).map((n) => ({ cabeca: n.novidade, apoio: n.como_trazer, chip: 'de fora', fora: true, ids: n.ids }))] : [];
  const travado = d.andando || !d.temChave ? ' disabled' : '';

  const vale = `<section class="re-vale"><h2>Vale gravar sobre isso?</h2>
      <div class="re-avaliar"><input id="rd-tema" aria-label="Tema para avaliar" placeholder="ex.: como montar uma mesa de jantar"><button type="button" class="btn sutil" id="rd-avaliar"${travado}>Avaliar</button></div>
      ${d.temas.map(temaAvaliado).join('') || '<p class="re-fraco">Escreva um tema: o app mede a procura e a concorrência no YouTube e dá uma nota de 0 a 10.</p>'}</section>`;
  // com muitas ideias, a coluna da direita passava uma tela inteira do ranking: a avaliação desce para a esquerda
  const valeAoLado = usar.length < 3;
  trocarSemPerder(caixa, `
    <div class="ro-faixa"><h1>Referências</h1><div class="ro-acoes re-acoes"><p role="status">${d.andando ? `<i class="pulso"></i> ${esc(d.andando)}…` : r ? `varrido ${quandoFoi(r.em)}` : ''}</p>
      <button type="button" class="btn" id="rd-atualizar"${travado}>${r ? 'Varrer de novo' : 'Varrer agora'}</button></div></div>
    ${d.temChave ? '' : '<div class="ms-avisos"><div class="ro-nota"><p><b>Para varrer e avaliar, falta a chave do YouTube.</b> Ela é sua e fica neste computador.</p><button type="button" class="btn" id="rd-chave">Pôr a chave</button></div></div>'}
    ${!nicho ? `<p class="ro-sub">o que está viralizando no nicho — referência, não cópia</p>
    <div class="ro-vazio">${pet(d.andando ? 'trabalhando' : 'surpreso')}<div><h2>${d.andando ? 'Buscando os vídeos.' : d.temChave ? 'Clique em “Varrer agora”.' : 'Nenhuma varredura ainda.'}</h2><p>O app busca os vídeos fora da curva nos seus nichos, olha as thumbs e diz o que dá para usar.</p></div></div>
    <div class="re-so">${vale}</div>` : `
    <div class="re-nichos" role="group" aria-label="Nicho">${nichos.map((n) => `<button type="button" class="${n === nicho ? 'on' : ''}" aria-pressed="${n === nicho}" data-rd-nicho="${esc(n.id)}">${esc(n.nome)}</button>`).join('')}<p>o que está viralizando no nicho — referência, não cópia</p></div>
    ${a.resumo ? `<div class="re-resumo">${dobrado(a.resumo, 'resumo')}</div>` : ''}
    <div class="re-corpo">
      <section aria-labelledby="re-h-curva"><div class="re-cabeca"><h2 id="re-h-curva">Quem está fora da curva</h2>
          <div class="re-botoes" role="group" aria-label="De onde são os vídeos">${[['br', 'Brasil'], ['mundo', 'Lá fora']].map(([k, nome]) => `<button type="button" class="btn pequeno${onde === k ? '' : ' sutil'}" aria-pressed="${onde === k}" data-rd-onde="${k}">${nome}</button>`).join('')}</div></div>
        ${lista.length ? `<ol class="re-ranking">${lista.map((v) => linhaDoRanking(v, d.thumbs, maior)).join('')}</ol>
        <p class="re-legenda"><span><i></i>vídeo</span><span><i class="curto"></i>Short</span><span>× = views ÷ inscritos do canal: quanto o vídeo passou do tamanho de quem postou</span></p>`
    : `<p class="re-fraco">Nenhum vídeo ${onde === 'br' ? 'em português' : 'de fora'} passou do corte neste nicho. Veja ${onde === 'br' ? '“Lá fora”' : '“Brasil”'}.</p>`}${valeAoLado ? '' : vale}</section>
      <aside><section><h2>Para usar agora <small>${usar.length} ${usar.length === 1 ? 'ideia' : 'ideias'} em ${esc(nicho.nome)}</small></h2>
          ${usar.map((u, k) => ideiaDoRadar(u, k, d.thumbs, videos)).join('') || '<p class="re-fraco">Nada marcado para este nicho nesta varredura.</p>'}</section>
        ${valeAoLado ? vale : ''}</aside>
    </div>
    <div class="re-tres">
      <section><h2>Títulos que funcionam</h2><ul>${(a.titulos || []).map((t, k) => `<li><div class="re-copia"><p><b>${esc(t.modelo || t.padrao)}</b>${t.modelo ? `<small>${esc(t.padrao)}</small>` : ''}</p>${t.modelo ? copiavel(`re-m-${k}`, t.modelo) : ''}</div>${t.como_usar ? dobrado(t.como_usar, 'título') : ''}</li>`).join('') || '<li class="re-fraco">nada nesta varredura</li>'}</ul></section>
      <section><h2>Thumbs que funcionam</h2><ul>${(a.thumbs || []).map((t, k) => `<li><p><b>${esc(t.padrao)}</b></p>${t.como_usar ? dobrado(t.como_usar, 'thumb') : ''}
          <div class="re-exemplos">${(t.exemplos || []).slice(0, 2).filter((id) => d.thumbs[id]).map((id) => `<button type="button" class="re-thumb" id="re-e-${k}-${esc(id)}" data-yt-link="${esc(LINK_YT(id))}" aria-label="Abrir o exemplo: ${esc(videos.get(id)?.titulo || 'no YouTube')}" title="${esc(videos.get(id)?.titulo || 'Abrir no YouTube')}"><img src="${d.thumbs[id]}" alt=""></button>`).join('')}</div></li>`).join('') || '<li class="re-fraco">nada nesta varredura</li>'}</ul></section>
      <section><h2>Canais para seguir</h2><ul>${(a.canais || []).map((c, k) => `<li><button type="button" class="re-canal" id="re-k-${k}" data-yt-link="${esc(c.link)}" title="Abrir o canal"><strong>${esc(c.canal)}</strong>${c.por_que ? `<small>${esc(c.por_que)}</small>` : ''}</button></li>`).join('') || '<li class="re-fraco">nada nesta varredura</li>'}</ul></section>
    </div>`}`);
  caixa.dataset.pronta = '1';

  const redesenhar = () => { if (estado.tela === 'radar') return mostrarRadar(); };
  $('#rd-atualizar').addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    const p = api.radarAtualizar();
    setTimeout(redesenhar, 300);
    await tentar(() => p);
    redesenhar();
  });
  const avaliar = async () => {
    const tema = $('#rd-tema').value.trim();
    if (tema.length < 3) return erro('diga o tema a avaliar');
    const p = api.radarTema({ tema });
    setTimeout(redesenhar, 300);
    // deu certo: o tema virou uma linha da lista e o campo fica livre; se falhou, o texto continua lá
    const foi = await tentar(() => p);
    const campo = $('#rd-tema');
    if (foi && campo?.value.trim() === tema) campo.value = '';
    redesenhar();
  };
  $('#rd-avaliar').addEventListener('click', avaliar);
  $('#rd-tema').addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && avaliar());
  $('#rd-chave')?.addEventListener('click', () => { estado.passoConfigurar = 'youtube'; ir('ajustes'); });
  $$('[data-rd-nicho]', caixa).forEach((b) => b.addEventListener('click', () => { estado.radarNicho = b.dataset.rdNicho; mostrarRadar(); }));
  $$('[data-rd-onde]', caixa).forEach((b) => b.addEventListener('click', () => { estado.radarOnde = b.dataset.rdOnde; mostrarRadar(); }));
  // a ideia vai para a conversa geral já escrita: é só apertar Enter (ou mudar o texto)
  $$('[data-rf-diretor]', caixa).forEach((b) => b.addEventListener('click', () => {
    estado.dirRascunho = `Quero usar esta referência no canal: "${b.dataset.rfDiretor}". Em qual episódio encaixa e o que eu gravo?`;
    estado.conversa = 'geral';
    ir('diretor');
  }));
  ligarCopiar(caixa);
  ligarLinksYoutube(caixa);
  ligarDobras(caixa);
}

// ── a Equipe do canal ──

/*
 * Os agentes que cruzam o canal com o negócio e entregam o trabalho pronto. Só rodam no botão. Cada um
 * leva de segundos a alguns minutos; a escalação mostra quem está trabalhando, e a aba se redesenha
 * quando ele termina.
 */
const EQUIPE = [
  { agente: 'leitura', nome: 'Leitura', papel: 'os números do canal, se você os trouxer' },
  { agente: 'pauta', nome: 'Pauta', papel: 'o próximo capítulo da série' },
  { agente: 'roteiro', nome: 'Roteiro', papel: 'cenas, fala e teleprompter', porPauta: true },
  { agente: 'titulos', nome: 'Títulos', papel: 'títulos com emoji e thumbs', porPauta: true },
  { agente: 'busca', nome: 'Busca', papel: 'hashtags e título que atraem', porPauta: true },
  { agente: 'cortes', nome: 'Cortes', papel: 'propõe os trechos (tela Vídeos curtos)', porPauta: true },
];
// "Refazer" sozinho é ambíguo: no cartão da pauta ficariam dois lado a lado
const REFAZER = { leitura: 'Refazer', pauta: 'Novas pautas', comunidade: 'Sugerir de novo', roteiro: 'Refazer roteiro', titulos: 'Refazer títulos', busca: 'Medir de novo', cortes: 'Propor de novo' };

/** Redesenha a tela aberta. Não é chegar numa tela: no Diretor, quem relia o começo ia parar no fim. */
const redesenharTela = () => (estado.tela === 'diretor' ? mostrarDiretor() : CARREGAR[estado.tela]?.());

async function chamarAgente(agente, extra = {}) {
  const promessa = api.canalRodar({ agente, ...extra });
  // redesenha já com o agente "trabalhando" (o main marca antes de começar)
  setTimeout(redesenharTela, 150);
  const r = await tentar(() => promessa);
  if (r?.vazio) erro(r.motivo);
  redesenharTela();
}

/** Trabalhando nisto agora? A Busca é registrada sem a pauta: enquanto ela roda, vale para todas. */
const agenteOcupado = (rodando, agente, pautaId) => rodando.includes(pautaId && agente !== 'busca' ? `${agente}:${pautaId}` : agente);

function botaoAgente(c, agente, rotulo, { pautaId, classe = 'btn', jaTem = false } = {}) {
  const ocupado = agenteOcupado(c.rodando, agente, pautaId);
  return `<button type="button" class="${classe}${ocupado ? ' trabalhando' : ''}" data-agente="${agente}"${pautaId ? ` data-pauta="${esc(pautaId)}"` : ''}${ocupado || c.semClaude ? ' disabled' : ''}>${ocupado ? 'trabalhando…' : jaTem ? REFAZER[agente] : rotulo}</button>`;
}

/** Quando cada agente entregou pela última vez: é o que a escalação mostra. */
function ultimaEntrega(c, agente) {
  if (agente === 'leitura') return c.leitura?.em;
  if (agente === 'pauta') return c.pautas?.em;
  const onde = { comunidade: 'respostas', roteiro: 'roteiros', titulos: 'titulos', busca: 'busca', cortes: 'shorts' }[agente];
  const datas = Object.values(c[onde] || {});
  return datas.map((x) => x.em || x.criadoEm).filter(Boolean).sort().pop();
}

const fonte = (f) => `<small class="pt-fonte">${esc({ youtube: 'YouTube', episodios: 'episódios' }[f] || f)}</small>`;

/** As falhas que são desta tela; a do Cortes e as de cada vídeo curto aparecem em Vídeos curtos. */
const falhasDaTela = (falhas) => Object.keys(falhas || {}).map((chave) => [chave, EQUIPE.find((m) => m.agente !== 'cortes' && m.agente === chave.split(':')[0])]).filter(([, m]) => m);

/*
 * Os créditos do filme: quem trabalhou, no quê e quando. A pessoa aprova e decide; ninguém aqui publica.
 */
function creditosDaEquipe(c) {
  return `<aside class="pt-equipe"><h2>Sua equipe</h2>
    <ul>${EQUIPE.map((m) => {
      const ocupado = c.rodando.some((k) => k === m.agente || k.startsWith(`${m.agente}:`));
      const em = ultimaEntrega(c, m.agente);
      return `<li><div><b>${m.nome}</b><span>${m.papel}</span><small${ocupado ? ' class="ocupado"' : ''}>${ocupado ? '<i class="pulso"></i>trabalhando' : em ? quandoFoi(em) : 'ainda não'}</small></div>${m.porPauta ? '' : botaoAgente(c, m.agente, 'Rodar', { jaTem: !!em, classe: 'btn sutil pequeno' })}</li>`;
    }).join('')}</ul>
    <p>Roteiro, Títulos e Busca trabalham a partir de uma pauta (a Busca também conserta os títulos dos Shorts que só têm hashtag). Ninguém publica nada: você revisa e decide.</p></aside>`;
}

function leituraDaSemana(c) {
  const l = c.leitura;
  if (!l) return `<section class="pt-leitura"><h2>O que o canal está dizendo sobre o negócio?</h2>
    <p class="pt-texto">A Leitura olha os números do canal e devolve o que aconteceu e a única coisa a fazer. Ela precisa do arquivo de números (opcional, em Configurar).</p>
    ${botaoAgente(c, 'leitura', 'Fazer a leitura')}</section>`;
  return `<section class="pt-leitura"><p class="pt-rotulo">Leitura da semana · ${quandoFoi(l.em)}</p>
    <h2>${esc(l.manchete)}</h2>
    <div class="pt-unica"><h3>A única coisa a fazer</h3><p>${esc(l.recomendacao.acao)}</p><p class="pt-porque">${esc(l.recomendacao.por_que)}</p></div>
    <ul class="pt-fatos">${l.fatos.map((f) => `<li>${esc(f.fato)} ${fonte(f.fonte)}</li>`).join('')}</ul>
    <p class="pt-texto"><b>Canal × negócio</b> ${esc(l.canal_x_negocio)}</p>
    ${l.cuidado ? `<p class="pt-texto"><b>Cuidado ao concluir:</b> ${esc(l.cuidado)}</p>` : ''}</section>`;
}

/*
 * As pautas e roteiros: a leitura da semana, as pautas como claquetes de um filme que
 * ainda não foi gravado, e a folha do roteiro da pauta aberta, com os títulos e a busca ao lado.
 */
async function mostrarEquipe({ relogio = false } = {}) {
  const caixa = $(`#caixa-${estado.tela}`);
  const c = await tentar(() => api.canal());
  if (estado.tela !== 'equipe' || !caixa) return;
  if (!c) return leituraFalhou(caixa, 'Pautas e roteiros', mostrarEquipe, { relogio: 'relogioEquipe', assinatura: 'equipeAssinatura', ms: 4000 });
  const pautas = c.pautas?.lista || [];
  const aberta = pautaNaTela(c, pautas);
  estado.pautaAberta = aberta?.id || null;

  // se algum agente ainda está trabalhando, confere de novo daqui a pouco; só redesenha se mudou
  clearTimeout(estado.relogioEquipe);
  if (c.rodando.length) marcarRelogio('relogioEquipe', mostrarEquipe, 4000);
  const assinatura = JSON.stringify([c, estado.pautaAberta]);
  if (relogio && estado.equipeAssinatura === assinatura) return;
  estado.equipeAssinatura = assinatura;

  const avisos = falhasDaTela(c.falhas).map(([chave, m]) => faixaDeFalha(c.falhas, chave, `O agente ${m.nome}`)).join('');
  trocarSemPerder(caixa, `
    <div class="ro-faixa"><h1>Pautas e roteiros</h1></div>
    <div class="ms-avisos">${c.semClaude ? '<div class="ro-falha" role="alert"><div><b>!</b><p>A equipe trabalha pelo Claude Code instalado neste computador (a sua assinatura, sem chave de API). Instale e faça login uma vez no terminal: claude.</p></div></div>' : ''}${avisos}</div>
    <p class="ro-sub">a equipe de agentes: leitura da semana, pautas, roteiro com teleprompter, títulos e hashtags</p>
    <div class="pt-topo">
      <div>${leituraDaSemana(c)}
        <section class="pt-pautas"><div class="pt-cabeca"><h2>As pautas da equipe${c.pautas ? ` <small>Próximo capítulo · ${quandoFoi(c.pautas.em)}</small>` : ''}</h2>${pautas.length ? botaoAgente(c, 'pauta', 'Propor pautas', { jaTem: true, classe: 'btn sutil pequeno' }) : ''}</div>
          ${pautas.length ? `<div class="pt-claquetes">${pautas.map((p) => { const tem = [c.roteiros[p.id] && 'roteiro', c.titulos[p.id] && 'títulos'].filter(Boolean); return `<button type="button" class="pt-claquete${p.id === estado.pautaAberta ? ' on' : ''}" aria-pressed="${p.id === estado.pautaAberta}" data-abrir-pauta="${esc(p.id)}">
            <small>${esc(p.episodio)}${p.id === c.pautas.recomendada ? ' · recomendada' : ''}</small><strong>${esc(p.titulo_provisorio)}</strong><span>${esc(p.pergunta)}</span>${tem.length ? `<em>${tem.map((t) => `<i>${t}</i>`).join('')}</em>` : ''}</button>`; }).join('')}</div>`
    : `<p class="pt-texto">2 ou 3 pautas para o próximo episódio da série, com a prova tirada do app. Aprovada, vira roteiro com teleprompter e títulos.</p>${botaoAgente(c, 'pauta', 'Propor pautas')}`}
        </section></div>
      ${creditosDaEquipe(c)}
    </div>
    ${aberta ? detalhePauta(c, aberta) : ''}`);
  caixa.dataset.pronta = '1';

  $$('[data-agente]', caixa).forEach((b) => b.addEventListener('click', () => chamarAgente(b.dataset.agente, { pautaId: b.dataset.pauta })));
  $$('[data-abrir-pauta]', caixa).forEach((b) => b.addEventListener('click', () => { Object.assign(estado, { pautaAberta: b.dataset.abrirPauta, roteiroDoEpisodio: null }); mostrarEquipe(); }));
  $$('[data-teleprompter]', caixa).forEach((b) => b.addEventListener('click', () => tentar(() => api.canalTeleprompter({ pautaId: b.dataset.teleprompter }))));
  $$('[data-ver-roteiro]', caixa).forEach((b) => b.addEventListener('click', () => {
    const d = document.getElementById('pt-roteiro');
    d.hidden = !d.hidden;
    // guardado: a tela se redesenha enquanto a equipe trabalha, e o roteiro fechava no meio da leitura
    estado.roteiroAberto = d.hidden ? null : estado.pautaAberta;
    b.textContent = d.hidden ? 'Ler o roteiro' : 'Fechar o roteiro';
    b.setAttribute('aria-expanded', String(!d.hidden));
    // lendo, a ficha vai para o lado: embaixo de seis cenas, ninguém a via
    if (d.hidden) $('.pt-folha', caixa).append($('.pt-ficha', caixa)); else $('.pt-lado', caixa).prepend($('.pt-ficha', caixa));
  }));
  ligarCopiar(caixa);
  ligarFalhas(caixa, mostrarEquipe);
  // veio do "Roteiro" de um episódio: a folha fica abaixo das pautas da semana, e a tela abre nela
  if (estado.irAoRoteiro) { estado.irAoRoteiro = false; $('.pt-aberta', caixa)?.scrollIntoView({ block: 'start' }); }
}

/** O botão do episódio: "Roteiro" abre o roteiro já aberto para ler; "Pauta", só a pauta. */
function abrirPautaDoEpisodio(id, comRoteiro) {
  Object.assign(estado, { pautaAberta: id, roteiroDoEpisodio: comRoteiro ? id : null, irAoRoteiro: true });
  if (comRoteiro) estado.roteiroAberto = id;
}

/**
 * A pauta que a tela mostra. O roteiro de um episódio antigo é de uma pauta que já saiu da lista da
 * semana: vale a que ficou guardada com ele, e só quando a pessoa o abriu pelo episódio.
 */
function pautaNaTela(c, pautas) {
  const daSemana = pautas.find((p) => p.id === estado.pautaAberta);
  if (daSemana) return daSemana;
  const id = estado.roteiroDoEpisodio;
  const r = id && id === estado.pautaAberta ? c.roteiros?.[id] : null;
  // roteiro que chegou sem a pauta junto: dá para ler, mas os agentes não têm de onde partir
  if (r) return { episodio: r.episodio, prova: [], broll: [], ...(r.pauta || { semPauta: true }), id, antiga: true };
  return pautas.find((p) => p.id === c.pautas?.recomendada) || pautas[0] || null;
}

/** O que a Busca entregou: título, hashtags em chips (a ordem importa: as 3 primeiras aparecem), descrição e o porquê. */
function blocoBusca(b, id) {
  const tudo = `${b.titulo}\n\n${b.descricao}`;
  const copiar = (texto, rotulo) => `<button type="button" class="btn sutil pequeno" data-copiar-canal="${esc(texto)}">${rotulo}</button>`;
  return `<p class="pt-busca-titulo">${esc(b.titulo)}</p>
    <ul class="pt-tags">${b.hashtags.map((h, i) => `<li${i < 3 ? ' class="visivel" title="aparece acima do título no YouTube"' : ''}>${esc(h)}</li>`).join('')}</ul>
    <p class="pt-texto">${esc(b.descricao)}</p>
    <div class="pt-botoes">${copiar(b.titulo, 'Copiar título')}${copiar(b.hashtags.join(' '), 'Copiar hashtags')}${copiar(tudo, 'Copiar título + descrição')}</div>
    <details class="pt-mais" data-dobra="busca-${id}"><summary>Por que essas</summary><p>${esc(b.porQue)}</p></details>`;
}

function detalhePauta(c, p) {
  const rot = c.roteiros[p.id];
  const tit = c.titulos[p.id];
  const bus = c.busca?.[p.id];
  const id = esc(p.id);
  const minutos = rot ? Math.round(rot.cenas.reduce((s, x) => s + Number(x.segundos || 0), 0) / 60) : 0;
  const lendo = !!rot && estado.roteiroAberto === p.id;
  const agente = (nome, rotulo, jaTem) => p.semPauta ? '' : botaoAgente(c, nome, rotulo, { pautaId: p.id, jaTem, classe: jaTem ? 'btn sutil pequeno' : 'btn pequeno' });
  const ficha = p.semPauta ? '<dl class="pt-ficha"></dl>' : `<dl class="pt-ficha">
    <div><dt>Por que agora</dt><dd>${esc(p.por_que_agora)}</dd></div>
    <div><dt>Deixa para o próximo</dt><dd>${esc(p.pergunta_seguinte)}</dd></div>
    <div><dt>A prova (do app)</dt><dd><ul>${p.prova.map((x) => `<li>${esc(x.fato)} ${fonte(x.fonte)}</li>`).join('')}</ul></dd></div>
    <div><dt>Gravar de B-roll</dt><dd><ul>${p.broll.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></dd></div>
    ${p.short ? `<div><dt>O vídeo curto que sai daqui</dt><dd>${esc(p.short)}</dd></div>` : ''}
  </dl>`;
  return `<div class="pt-aberta">
    <section class="pt-folha" aria-label="O roteiro">
      <div class="pt-pergunta"><small>${p.semPauta ? esc(nomeEpisodio(p.episodio)) : p.antiga ? `A pergunta do ${esc(nomeEpisodio(p.episodio))}` : 'A pergunta do episódio'}</small>${p.pergunta ? `<p>${esc(p.pergunta)}</p>` : ''}</div>
      <div class="pt-cabeca"><h2>${rot ? `${esc(rot.titulo_de_trabalho)} <small>· ${rot.cenas.length} cenas · ~${minutos} min</small>` : 'Roteiro <small>· ainda não escrito</small>'}</h2>
        <div class="pt-botoes">${agente('roteiro', 'Escrever roteiro', !!rot)}${rot ? `<button type="button" class="btn sutil pequeno" data-ver-roteiro aria-expanded="${lendo}" aria-controls="pt-roteiro">${lendo ? 'Fechar o roteiro' : 'Ler o roteiro'}</button><button type="button" class="btn pequeno" data-teleprompter="${id}" title="Abre no navegador">${icone('tocar')}Teleprompter</button>` : ''}</div></div>
      ${rot ? `<ol id="pt-roteiro" class="pt-cenas"${lendo ? '' : ' hidden'}>${rot.cenas.map((x) => `<li><b>${esc(x.n ?? '')}</b><div><h3>${esc(x.titulo)} <small>${esc(x.segundos)} s</small></h3><p>${esc(x.fala)}</p>${x.broll ? `<small>B-roll: ${esc(x.broll)}</small>` : ''}</div></li>`).join('')}</ol>` : ''}
      ${lendo ? '' : ficha}
    </section>
    <aside class="pt-lado">${lendo ? ficha : ''}
      <section><div class="pt-cabeca"><h2>Títulos e thumbnail</h2>${agente('titulos', 'Criar títulos e thumbs', !!tit)}</div>
        ${tit ? `<p class="pt-texto">Escolha o seu</p><ul class="pt-titulos">${tit.titulos.map((t, i) => `<li${i === tit.favorito ? ' class="favorito"' : ''}><p>${esc(t.texto)}<small>${[i === tit.favorito ? 'o favorito da equipe' : '', esc(t.angulo || '')].filter(Boolean).join(' · ')}</small></p><button type="button" class="btn sutil pequeno" data-copiar-canal="${esc(t.texto)}" aria-label="Copiar: ${esc(t.texto)}">Copiar</button></li>`).join('')}</ul>
        <ul class="pt-thumbs">${tit.thumbs.map((t) => `<li><b>${esc(t.texto)}</b>${esc(t.composicao || '')}</li>`).join('')}</ul>` : '<p class="pt-texto">Ainda não feitos</p>'}</section>
      <section><div class="pt-cabeca"><h2>Hashtags e busca</h2>${agente('busca', 'Medir e sugerir', !!bus)}</div>
        ${bus ? `<p class="pt-texto">Medidas na busca do YouTube</p>${blocoBusca(bus, id)}` : '<p class="pt-texto">Ainda não medidas. Mede no YouTube o que as pessoas digitam e quanto cada hashtag rende no Brasil, e escolhe 3 a 5 com o número que justifica. ~800 unidades da cota diária (de 10 mil).</p>'}</section>
    </aside>
  </div>`;
}


// ── ajustes ─────────────────────────────────────────────────────────────────────────

/**
 * O que está andando em Configurar, guardado fora da tela: guardar outro campo a redesenha, e o botão
 * voltava a aceitar clique com o trabalho ainda no meio.
 */
estado.cfAndando = {};
async function andando(qual, fn) {
  if (estado.cfAndando[qual]) return null;
  estado.cfAndando[qual] = true;
  const redesenhar = () => { if (estado.tela === 'ajustes') return mostrarAjustes(); };
  redesenhar();
  const r = await tentar(fn);
  delete estado.cfAndando[qual];
  await redesenhar();
  return r;
}

/**
 * A conexão com o Google não tem prazo: se a pessoa fecha a aba sem autorizar, nada volta. Por isso o botão
 * espera, mas ao lado dá para abrir o navegador de novo; vale a tentativa que der certo.
 */
async function conectarGoogle() {
  const vez = (estado.cfAndando.google || 0) + 1;
  estado.cfAndando.google = vez;
  const redesenhar = () => { if (estado.tela === 'ajustes') return mostrarAjustes(); };
  redesenhar();
  const r = await tentar(() => api.googleConectar());
  if (r || estado.cfAndando.google === vez) delete estado.cfAndando.google;
  await redesenhar();
  return r;
}

/** O campo que já foi guardado deixa de ser "digitado e não salvo": sem isto, a chave ficava na tela. */
const limparCampos = (...ids) => ids.forEach((id) => { const c = $(`#${id}`); if (c) c.value = c.defaultValue; });

/** Enter no campo é o mesmo que apertar o botão dele (`data-enter` diz qual). */
const ligarEnter = (raiz) => $$('[data-enter]', raiz).forEach((c) => c.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) $(c.dataset.enter, raiz)?.click(); }));

/** "Nome: busca, busca | in english" → um nicho por linha. O núcleo confere e recusa o que faltar. */
const nichosDoTexto = (t) => t.split('\n').filter((l) => l.trim()).map((l) => {
  const k = l.indexOf(':');
  const [buscas, fora = ''] = (k < 0 ? l : l.slice(k + 1)).split('|');
  return { nome: (k < 0 ? l : l.slice(0, k)).trim(), buscas, fora };
});

/**
 * O que a CLI configura, com botão: quem usa o app instalado não tem terminal (google
 * cliente/conectar, drive pasta, projeto).
 */
async function mostrarAjustes({ relogio = false } = {}) {
  mostrarConfigurar({ relogio });
  const caixa = $('#ajustes-conteudo');
  const [a, e3] = await Promise.all([tentar(() => api.ajustes()), tentar(() => api.entregas())]);
  if (estado.tela !== 'ajustes') return;
  if (!a || !e3) {
    if (caixa.dataset.pronta) { estado.ajAssinatura = null; marcarRelogio('relogioAjustes', mostrarAjustes, 4000); } else {
      caixa.innerHTML = '<div class="ro-nota" role="alert"><p>Os ajustes não abriram. O que já estava guardado continua guardado.</p><button type="button" class="btn" data-de-novo>Tentar de novo</button></div>';
      $('[data-de-novo]', caixa).addEventListener('click', () => mostrarAjustes());
    }
    return;
  }
  const faz = estado.cfAndando;
  const assinatura = JSON.stringify([a, e3, faz]);
  if (relogio && estado.ajAssinatura === assinatura) return;
  estado.ajAssinatura = assinatura;

  const campo = (id, rotulo, dica, enter, { tipo = 'text', valor = '' } = {}) => `<input id="${id}" type="${tipo}" aria-label="${rotulo}" placeholder="${dica}" value="${esc(valor)}" data-enter="#${enter}" autocomplete="off" spellcheck="false">`;
  const botao = (id, rotulo, { classe = 'btn sutil', travado = false } = {}) => `<button type="button" class="${classe}" id="${id}"${travado ? ' disabled' : ''}>${rotulo}</button>`;
  const bloco = (nome, texto, acoes = '') => `<li><h3>${nome}</h3><p>${texto}</p><div>${acoes}</div></li>`;
  const p = a.perfil;
  const nichos = p.nichos.map((n) => `${n.nome}: ${n.buscas.join(', ')}${n.fora.length ? ` | ${n.fora.join(', ')}` : ''}`).join('\n');
  const doPerfil = (nome, rotulo, { valor = p[nome], dica = '', classe = '', antes = '' } = {}) => `<label${classe ? ` class="${classe}"` : ''}><span>${rotulo}</span>${antes}<input data-pf="${nome}" data-enter="#pf-ok" value="${esc(valor)}" placeholder="${dica}" autocomplete="off" spellcheck="false"></label>`;
  // a cor em hexadecimal não diz nada a quem não desenha: a amostra ao lado acompanha o que se digita
  const cor = (nome, rotulo) => doPerfil(nome, rotulo, { classe: 'cg-cor', antes: `<i data-amostra="${nome}" style="background:${esc(p[nome])}"></i>` });
  trocarSemPerder(caixa, `<section class="cg-perfil"><h3>O seu canal</h3>
    <p>É daqui que a equipe de agentes sabe para quem trabalha. Fica só neste computador.</p>
    <div class="cg-ficha">
      ${doPerfil('canal', 'Nome do canal')}${doPerfil('criador', 'Quem grava')}
      ${doPerfil('assunto', 'Do que o canal fala', { dica: 'ex.: marcenaria para iniciantes', classe: 'cg-largo' })}
      ${doPerfil('arroba', '@ do perfil')}${doPerfil('site', 'Site')}
      ${cor('cor', 'Cor da marca')}${cor('corLegenda', 'Cor da palavra falada')}
      ${doPerfil('logo', 'Logo', { dica: 'logo.svg (em motor/public/canal)', classe: 'cg-largo' })}
      ${doPerfil('hashtagSerie', 'Hashtag da série', { dica: '#meucanal' })}${doPerfil('hashtags', 'Hashtags do nicho', { valor: p.hashtags.join(', ') })}
      <label class="cg-largo"><span>Nichos das Referências, um por linha</span><textarea id="pf-nichos" rows="${Math.max(3, p.nichos.length + 1)}" placeholder="Marcenaria: móveis sob medida, marcenaria iniciante | woodworking for beginners">${esc(nichos)}</textarea></label>
      ${doPerfil('termos', 'Palavras que um vídeo precisa ter para contar como referência', { valor: p.termos.join(', '), dica: 'vazio: vale tudo que a busca trouxer', classe: 'cg-largo' })}
    </div>
    <div class="cg-guardar">${botao('pf-ok', 'Guardar o canal', { classe: 'btn' })}${botao('pf-textos', a.textos.every((x) => x.criado) ? 'Abrir os textos do canal' : 'Criar os textos do canal')}
      <p>Os textos do canal são três arquivos: a bíblia (a história e as regras), o estilo de edição e os episódios. Quanto mais completos, melhor a equipe escreve.</p></div>
  </section>
  <ul class="cg-lista">
    ${bloco('Google', a.google.conectado ? `Conectado neste computador desde ${esc(quandoFoi(a.google.conectadoEm))}. É por ele que o vídeo curto vai ao Drive.` : 'Não conectado neste computador. Sem ele o vídeo curto não vai ao Drive.',
      `${a.temCliente ? '' : `${campo('aj-cliente-id', 'ID do cliente OAuth', 'ID do cliente OAuth', 'aj-cliente')}${campo('aj-cliente-segredo', 'Segredo do cliente', 'segredo', 'aj-cliente', { tipo: 'password' })}${botao('aj-cliente', 'Guardar')}`}
      ${botao('aj-google', faz.google ? 'autorize no navegador…' : a.google.conectado ? 'Conectar de novo' : 'Conectar o Google', { travado: !a.temCliente || faz.google })}${faz.google ? botao('aj-google-novo', 'Abrir o navegador de novo') : ''}`)}
    ${bloco('Pasta do canal no Drive', `A pasta do canal, com uma pasta “Youtube” dentro e uma por episódio. ${a.pasta ? `Agora: ${esc(a.pasta)}` : 'Ainda não configurada.'}`,
      `${campo('aj-pasta', 'Link da pasta do canal', 'link da pasta (…/drive/folders/…)', 'aj-pasta-ok', { valor: a.pasta || '' })}${botao('aj-pasta-ok', 'Guardar')}`)}
    ${bloco('Números do canal (opcional)', `Se outro programa seu deixar os números do canal na raiz da pasta, a equipe pensa com eles. O formato está no GUIA-DA-IA.md. ${e3.fatos ? `Números de ${esc(quandoFoi(e3.fatos))}` : 'Nenhum número recebido'}${e3.desempenho ? ` · métrica de ${esc(quandoFoi(e3.desempenho))}` : ''}.`,
      botao('aj-numeros', faz.numeros ? 'trazendo…' : 'Trazer do Drive agora', { travado: faz.numeros }))}
    ${bloco('Chave de API do YouTube', `Para as Referências e a medição de hashtags. É sua e fica neste computador. ${a.temChaveYoutube ? 'Guardada.' : 'Ainda não guardada.'}`,
      `${campo('aj-yt', 'Chave de API do YouTube', 'AIza…', 'aj-yt-ok', { tipo: 'password' })}${botao('aj-yt-ok', 'Guardar')}`)}
    ${bloco('Motor de vídeo', `${esc(a.projeto.dir)} · ${a.projeto.instalado ? 'instalado' : 'falta instalar: use o botão na tela Vídeos curtos'}`)}
  </ul>`);
  caixa.dataset.pronta = '1';
  ligarEnter(caixa);

  const doCampo = () => $$('[data-pf], #pf-nichos', caixa);
  $$('.cg-cor input', caixa).forEach((c) => {
    const amostra = $(`[data-amostra="${c.dataset.pf}"]`, caixa);
    const pintar = () => { if (/^#[0-9a-f]{6}$/i.test(c.value)) amostra.style.background = c.value; };
    pintar(); // o que estava digitado e ainda não foi guardado volta ao campo, e a amostra vai junto
    c.addEventListener('input', pintar);
  });
  $('#pf-ok').addEventListener('click', async () => {
    const campos = Object.fromEntries($$('[data-pf]', caixa).map((c) => [c.dataset.pf, c.value]));
    campos.nichos = nichosDoTexto($('#pf-nichos').value);
    if (!(await tentar(() => api.perfilDefinir({ campos })))) return;
    // guardado: o redesenho põe o que ficou na base, e não o que estava digitado
    doCampo().forEach((c) => { c.value = c.defaultValue; });
    estado.passoConfigurar = null;
    erro('Canal guardado.');
    mostrarAjustes();
  });
  $('#pf-textos').addEventListener('click', async () => { if (await tentar(() => api.perfilTextos())) mostrarAjustes(); });
  $('#aj-cliente')?.addEventListener('click', async () => {
    if (await tentar(() => api.googleCliente({ clientId: $('#aj-cliente-id').value, clientSecret: $('#aj-cliente-segredo').value }))) mostrarAjustes();
  });
  $('#aj-google').addEventListener('click', conectarGoogle);
  $('#aj-google-novo')?.addEventListener('click', conectarGoogle);
  $('#aj-pasta-ok').addEventListener('click', async () => {
    if (!(await tentar(() => api.drivePasta({ link: $('#aj-pasta').value })))) return;
    estado.pastasTrilha = [];
    limparCampos('aj-pasta'); // o redesenho põe o link que ficou guardado
    erro('Pasta do canal guardada.');
    mostrarAjustes();
  });
  $('#aj-numeros').addEventListener('click', () => andando('numeros', () => api.entregasBuscar()));
  $('#aj-yt-ok').addEventListener('click', async () => {
    if (!(await tentar(() => api.youtubeChave({ chave: $('#aj-yt').value })))) return;
    limparCampos('aj-yt');
    erro('Chave do YouTube guardada.');
    mostrarAjustes();
  });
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

// o quadro da fita: o próprio vídeo exportado, parado em 1,5 s; sem vídeo, o título no lugar
function miniaturaHoje(s, selo = '') {
  const fundo = s.temVideo
    ? `<video data-id="${esc(s.id)}" src="short://video/${encodeURIComponent(s.id)}?v=${encodeURIComponent(s.geradoEm || '')}#t=1.5" preload="metadata" muted playsinline tabindex="-1"></video>`
    : `<span class="hj-so-texto"><span>${esc(s.titulo)}</span></span>`;
  return `<span class="hj-quadro">${fundo}${selo}${s.segundos ? `<span class="hj-dur">${segundos(s.segundos)}</span>` : ''}</span>`;
}
const SELO = {
  revisar: (s) => (s.barrado ? '<span class="hj-selo ambar">Barrado</span>' : '<span class="hj-selo">Revisar</span>'),
  gerando: () => '<span class="hj-selo preto">Gerando…</span>',
  ideia: () => '<span class="hj-selo preto">Ideia da IA</span>',
  enviado: () => '<span class="hj-selo verde">✓ No Drive</span>',
};
const LEGENDA_FILA = { revisar: (s) => (s.barrado ? 'a privacidade barrou: ajuste o trecho' : 'pronto para você ver'), gerando: () => 'exportando agora', ideia: () => 'clique para gerar o vídeo', enviado: () => 'no Drive' };

async function mostrarHoje() {
  const caixa = $('#hoje-caixa');
  const h = await tentar(() => api.hoje());
  if (!h || estado.tela !== 'hoje' || !caixa) return;
  limparHoje();
  estado.hoje = h;
  atualizarContador(h);
  const c = h.contagem;
  const a = h.agora;
  const estacao = (n, nome, sub, chave, agoraTambem) => `<li><button type="button" class="hj-estacao${agoraTambem ? ' vez' : ''}${n === 1 && c.revisar + c.gerando + c.ideia + c.enviado > 0 ? ' feita' : ''}" data-hj-estacao="${chave}"><b>${n}</b><span><strong>${nome}${agoraTambem ? ' <em class="hj-selo">Agora</em>' : ''}</strong><small>${sub}</small></span></button></li>`;
  // o que fazer agora: o texto e o olhar do pet; quem escolheu o Short foi o núcleo
  const s = a.short;
  const [verbo, paragrafo, botao, olhar] = {
    escolher: () => ['', 'Escolha a pasta do Drive que você quer editar. A IA corta só dela e monta os vídeos curtos, com legenda e o texto para Shorts, Reels e TikTok; você revisa.', 'Fazer vídeos curtos', 'dormindo'],
    revisar: () => (s.barrado
      ? ['Ajuste', `A privacidade barrou o vídeo: ${s.barrado}. Abra no estúdio, ajuste o trecho e exporte de novo.`, 'Abrir no estúdio', 'surpreso']
      : ['Revise', `A IA cortou este trecho${s.episodio ? ` do ${nomeEpisodio(s.episodio)}` : ''}, colocou a legenda e escreveu o texto para as três redes. Falta você assistir e aprovar.`, 'Assistir e revisar', 'parado']),
    gerar: () => ['Gere', 'O texto está pronto; falta o vídeo. A exportação leva alguns minutos e roda sozinha: dá para fazer outra coisa enquanto isso.', 'Gerar o vídeo', 'pensativo'],
    esperar: () => ['Aguarde', 'Este vídeo está exportando agora. Ele aparece aqui para revisar quando terminar.', 'Abrir no estúdio', 'trabalhando'],
  }[a.acao]();
  const selo = (x) => (x.id === s?.id && a.acao === 'revisar' && !x.barrado ? '<span class="hj-selo">Sua vez</span>' : SELO[x.estacao](x));
  const quadros = h.fila.map((x) => `<button type="button" class="hj-item${x.id === s?.id ? ' sel' : ''}" data-hj-short="${esc(x.id)}" data-estacao="${esc(x.estacao)}" title="${esc(x.titulo)}">${miniaturaHoje(x, selo(x))}<strong>${esc(x.titulo)}</strong><small>${esc(nomeEpisodio(x.episodio))} · ${esc(LEGENDA_FILA[x.estacao](x))}</small></button>`).join('');
  // sem fila, o filme ainda não foi revelado: só os quadros crus. Com a vez longe do começo, sobra
  // filme cru no fim para ela poder ficar no meio da tela
  const cru = (n) => '<i class="hj-cru" aria-hidden="true"></i>'.repeat(n);
  const fita = h.fila.length
    ? `${quadros}<button type="button" class="hj-novo" data-hj="escolher"><b>+</b>Escolha outro vídeo e a IA acha mais trechos</button>${cru(Math.max(h.fila[0].id === s?.id ? 0 : 6, 7 - h.fila.length))}`
    : cru(12);
  const postar = h.postarHoje.length ? `<ul>${h.postarHoje.map((p) => `<li><b>${esc(p.hora || '--:--')}</b><span>${esc(p.titulo)}<small>${esc(p.redes.join(', '))}</small></span><em class="hj-selo ${p.falta.length ? 'ambar' : 'verde'}">${p.falta.length ? esc(p.falta.join(' · ')) : '✓ pronto'}</em></li>`).join('')}</ul>`
    : '<p>Nada marcado para hoje.</p>';
  const recado = !h.podeEnviar || h.cortesRodando;
  caixa.innerHTML = `
    <section class="hj-palco${recado ? ' curta' : ''}">
      <div class="hj-ola">
        <div><p>${esc(diaPorExtenso(h.dia))}</p>
          <h1>${saudacao()}${h.criador ? `, ${esc(h.criador.split(' ')[0])}` : ''}. <span>${c.revisar ? `${c.revisar} vídeo${c.revisar > 1 ? 's curtos esperam' : ' curto espera'} você.` : c.gerando ? 'Tem vídeo exportando.' : 'Bora fazer o próximo?'}</span></h1></div>
        <button type="button" class="btn" data-hj="escolher">＋ Fazer vídeos curtos</button>
      </div>
      ${!h.podeEnviar ? `<div class="ro-falha" role="alert"><div><b>!</b><p><b>Ainda não dá para mandar ao Drive:</b> ${esc(h.porQueNaoEnvia)}.</p><button type="button" class="btn" data-hj="configurar">Configurar</button></div></div>` : ''}
      ${h.cortesRodando ? '<div class="ro-nota"><i class="pulso"></i><p><b>A IA está escolhendo os trechos.</b> Leva de 1 a 2 minutos; os vídeos curtos aparecem na fila e exportam sozinhos.</p></div>' : ''}
      <div class="hj-esteira"><div class="hj-guia">${window.pet(olhar, 'contorno')}</div>
        <div class="ro-fita"><div class="hj-fila" role="group" aria-label="A fila: clique em qualquer um para abrir">${fita}</div></div></div>
    </section>
    <section class="hj-agora">
      <div><p class="hj-rotulo">Faça isto agora</p>
        <h2${s ? ` title="${esc(s.titulo)}"${s.titulo.length > 60 ? ' class="longo"' : ''}` : ''}>${s ? `${verbo} “${esc(s.titulo)}”` : 'Escolha um vídeo'}</h2>
        <p class="hj-par">${esc(paragrafo)}</p>
        <div class="hj-acao"><button type="button" class="btn hj-principal" ${s ? `data-hj="agora" data-id="${esc(s.id)}"` : 'data-hj="escolher"'}>${botao}</button>
          ${s ? `<dl><div><dt>duração</dt><dd>${segundos(s.segundos)}</dd></div><div><dt>de onde veio</dt><dd>${esc(nomeEpisodio(s.episodio))}</dd></div><div><dt>Shorts, Reels e TikTok</dt><dd>3 redes</dd></div></dl>` : ''}</div></div>
      <ol class="hj-caminho">
        ${estacao(1, 'Escolher o vídeo', c.ideia ? `${c.ideia} ideia${c.ideia > 1 ? 's' : ''} esperando vídeo` : 'a IA acha os trechos', 'escolher', a.acao === 'escolher' || a.acao === 'gerar')}
        ${estacao(2, 'Revisar', c.revisar ? `${c.revisar} para você ver` : c.gerando ? `${c.gerando} exportando` : 'nada esperando', 'revisar', a.acao === 'revisar')}
        ${estacao(3, 'Mandar pro Drive', `${c.enviado} já enviado${c.enviado === 1 ? '' : 's'}`, 'enviados', false)}
      </ol>
    </section>
    <section class="hj-pes${h.temCalendario ? '' : ' so'}">
      ${h.temCalendario ? `<div class="hj-postar"><h2>Postar hoje</h2>${postar}</div>` : ''}
      <div><h2>Enviados esta semana <button type="button" class="hj-link" data-hj-estacao="enviados">ver todos →</button></h2>
        <div class="hj-enviados"><p><b>${h.semana.enviados}</b> esta semana</p><p><b>${c.enviado}</b> no total</p>${h.semana.lista.map((x) => miniaturaHoje(x)).join('') || '<p class="hj-nenhum">Nenhum ainda esta semana.</p>'}</div></div>
    </section>`;
  // o vídeo exportado pode ter saído do disco: o título no lugar, não um quadro mudo
  const titulos = new Map([...h.fila, ...h.semana.lista].map((x) => [x.id, x.titulo]));
  $$('.hj-quadro video', caixa).forEach((v) => v.addEventListener('error', () => {
    const texto = document.createElement('span');
    texto.className = 'hj-so-texto';
    texto.append(Object.assign(document.createElement('span'), { textContent: titulos.get(v.dataset.id) || '' }));
    v.replaceWith(texto);
  }, { once: true }));
  estado.limparHoje = guiarPet(caixa);

  caixa.querySelectorAll('[data-hj]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const o = b.dataset.hj;
    if (o === 'escolher') return irParaPastas();
    if (o === 'configurar') return ir('ajustes');
    if (o === 'agora') return abrirDaFila(a.short);
  }));
  caixa.querySelectorAll('[data-hj-estacao]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const o = b.dataset.hjEstacao;
    if (o === 'escolher') return irParaPastas();
    if (o === 'revisar') { const s = h.fila.find((x) => x.estacao === 'revisar'); return s ? abrirDaFila(s) : null; }
    if (o === 'enviados') return ir('shorts');
  }));
  caixa.querySelectorAll('[data-hj-short]').forEach((b) => b.addEventListener('click', () => abrirDaFila(h.fila.find((x) => x.id === b.dataset.hjShort))));
  if (c.gerando || h.cortesRodando) {
    estado.hojeTimer = setTimeout(() => {
      estado.hojeTimer = null;
      if (estado.tela === 'hoje') mostrarHoje();
    }, 4000);
  }
}

/** Cancela a atualização e o ouvinte da fita antes de trocar o conteúdo de Hoje. */
function limparHoje() {
  if (estado.hojeTimer) clearTimeout(estado.hojeTimer);
  estado.hojeTimer = null;
  estado.limparHoje?.();
  estado.limparHoje = null;
}

/**
 * O pet fica em cima do quadro da vez, e anda com a fita. A ordem da fila é a do núcleo, então a vez
 * nem sempre é o primeiro quadro (uma ideia vem depois do que está exportando): aí a fita já abre com ela a dois
 * terços da tela, entre a saudação e o botão do canto.
 */
function guiarPet(caixa) {
  const fila = $('.hj-fila', caixa);
  const guia = $('.hj-guia', caixa);
  if (!fila || !guia) return () => {};
  const sel = $('.hj-item.sel', fila);
  const seguir = () => {
    if (!sel) return;
    const x = sel.offsetLeft - fila.scrollLeft;
    guia.style.left = `${x + 26}px`;
    guia.hidden = x < -sel.offsetWidth / 2 || x > fila.clientWidth - sel.offsetWidth / 2;
  };
  // a tela se redesenha sozinha enquanto exporta: onde a pessoa deixou a fita (o começo inclusive), ela fica
  const aoRolar = () => { estado.hojeRolagem = fila.scrollLeft; seguir(); };
  if (sel) fila.scrollLeft = estado.hojeRolagem ?? (sel === fila.firstElementChild ? 0 : Math.max(0, sel.offsetLeft - (fila.clientWidth - sel.offsetWidth) * .7));
  fila.addEventListener('scroll', aoRolar, { passive: true });
  seguir();
  return () => fila.removeEventListener('scroll', aoRolar);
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
  const p = (n, nome, como) => `<li class="${como}"${como === 'agora' ? ' aria-current="step"' : ''}>${como === 'feito' ? '✓' : n} ${nome}</li>`;
  return `<ol class="es-passos${noDrive ? ' feitos' : ''}">${p(1, 'Escolher', 'feito')}${p(2, 'Revisar', noDrive ? 'feito' : 'agora')}${p(3, 'Mandar pro Drive', noDrive ? 'feito' : temVideo && !gerando ? '' : 'longe')}</ol>`;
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
    if (o === 'gerar') return acabouDeAprovar(sh.id) ? undefined : exportarShort(sh.id);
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

// ── a paleta de comandos (⌘K no Mac, Ctrl+K no Windows) ──

/*
 * Pedir em vez de procurar o botão. Não há "a IA escolhe do material": quem diz de onde sai o próximo
 * vídeo é a pessoa, pela pasta. As ações são as mesmas dos botões das telas; a paleta não decide nada.
 */
const MAC = /Mac/.test(navigator.platform);
/** Onde a busca procura. Quem digita o nome da rede (shorts, reels, tiktok) também acha os vídeos curtos. */
const textoDoComando = (c) => { const t = `${c.grupo} ${c.nome} ${c.sub || ''}`; return /vídeos curtos/i.test(t) ? `${t} shorts reels tiktok` : t; };
function comandosDaPaleta() {
  const h = estado.hoje;
  const lista = [
    { grupo: 'Fazer vídeos curtos', nome: 'Escolher as pastas do Drive', sub: 'uma ou mais; a IA corta só delas', fazer: irParaPastas },
    { grupo: 'Fazer vídeos curtos', nome: 'Escolher um vídeo dessas pastas', sub: 'a IA corta só dele', fazer: () => { ir('shorts'); abrirEscolherTake(); } },
  ];
  const proximo = h?.fila?.find((s) => s.estacao === 'revisar');
  if (proximo) lista.push({ grupo: 'Ir', nome: `Revisar “${proximo.titulo}”`, sub: 'o próximo da fila', fazer: () => abrirDaFila(proximo) });
  lista.push(
    { grupo: 'Ir', nome: 'Hoje', fazer: () => ir('hoje') },
    { grupo: 'Ir', nome: 'Vídeos curtos (todos)', fazer: () => ir('shorts') },
    { grupo: 'Ir', nome: 'Perguntar ao Diretor', fazer: () => ir('diretor') },
    { grupo: 'Ir', nome: 'Episódios', fazer: () => ir('episodios') },
    { grupo: 'Ir', nome: 'Editar o episódio longo', sub: 'na ordem, sem pausas, vícios e retakes', fazer: () => ir('longo') },
    { grupo: 'Ir', nome: 'Pautas e roteiros', fazer: () => ir('equipe') },
    { grupo: 'Ir', nome: 'Referências', fazer: () => ir('radar') },
    { grupo: 'Ir', nome: 'Configurar', fazer: () => ir('ajustes') },
  );
  return lista;
}
function irParaPastas() { ir('shorts'); abrirPastas(); }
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
    $('#paleta-lista').innerHTML = visiveis.map((c, i) => `${c.grupo !== grupo ? `<div class="paleta-grupo">${esc((grupo = c.grupo))}</div>` : ''}<button class="paleta-item${i === marcado ? ' on' : ''}" data-i="${i}"><strong>${esc(c.nome)}</strong>${c.sub ? `<small>${esc(c.sub)}</small>` : ''}${i === marcado ? '<kbd>↵</kbd>' : ''}</button>`).join('') || '<div class="mini paleta-nada">Nada com esse nome.</div>';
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
if ($('#atalho-comando')) $('#atalho-comando').textContent = MAC ? '⌘K' : 'Ctrl K';
// no Mac os três botões da janela moram dentro da faixa do topo; no Windows a barra é a do sistema
document.documentElement.dataset.so = MAC ? 'mac' : 'outro';

// ── Configurar o MovieIA: o primeiro uso ──

/*
 * Os passos com o anel que enche. O estado vem do núcleo (core/configurar.js, o mesmo do
 * `configurar` da CLI); cada passo usa o canal que os Ajustes usam. Os ajustes completos ficam
 * embaixo, para o que o primeiro uso não cobre.
 */
const PASSO_TEXTO = {
  canal: { sobre: 'Passo 1', titulo: 'Primeiro, o seu canal.', texto: 'Três respostas bastam para começar. O resto (cores, hashtags, referências) fica aqui embaixo.' },
  google: { sobre: 'Passo 2', titulo: 'Agora, conecte o Google.', texto: 'É por ele que o app lê os seus vídeos e manda os vídeos curtos ao Drive. O MovieIA nunca apaga nem move arquivo seu.', ajuda: 'Você cria o seu próprio cliente em Google Cloud › APIs e serviços › Credenciais, do tipo “App para computador”. O passo a passo está no GUIA-DA-IA.md.' },
  pasta: { sobre: 'Passo 3', titulo: 'Onde moram os vídeos?', texto: 'Cole o link da pasta do canal no Drive. Dentro dela, uma pasta “Youtube” com uma pasta por episódio.' },
  youtube: { sobre: 'Passo 4 · opcional', titulo: 'Quer ver o que viraliza?', texto: 'Com a sua chave do YouTube, a tela Referências mostra o que está bombando no nicho. Dá para fazer depois.' },
  primeiro: { sobre: 'Último passo', titulo: 'Agora, o primeiro vídeo curto.', texto: 'Escolha as pastas do Drive. A IA assiste, acha os melhores trechos e monta os vídeos curtos. Você revisa e manda ao Drive.' },
};
async function mostrarConfigurar({ relogio = false } = {}) {
  const caixa = $('#configurar-caixa');
  const [e, a] = await Promise.all([tentar(() => api.configurar()), tentar(() => api.ajustes())]);
  if (estado.tela !== 'ajustes' || !caixa) return;
  if (!e || !a) return leituraFalhou(caixa, 'Configurar', mostrarAjustes, { relogio: 'relogioAjustes', assinatura: 'cfAssinatura', ms: 4000 });
  const ver = estado.passoConfigurar && e.passos.some((p) => p.id === estado.passoConfigurar) ? estado.passoConfigurar : e.atual;
  const faz = estado.cfAndando;
  const assinatura = JSON.stringify([e, a, ver, !!faz.google]);
  if (relogio && estado.cfAssinatura === assinatura) return;
  estado.cfAssinatura = assinatura;

  // no vermelho, rótulo e texto são grandes; o que é miúdo vai na tira preta
  const campo = (id, rotulo, dica, { tipo = 'text', valor = '', classe = '' } = {}) => `<label for="${id}"${classe ? ` class="${classe}"` : ''}><span>${rotulo}</span><input id="${id}" type="${tipo}" placeholder="${dica}" value="${esc(valor)}" data-enter=".cg-principal" autocomplete="off" spellcheck="false"></label>`;
  const principal = (o, rotulo, extra = '') => `<button type="button" class="btn cg-principal" data-cf="${o}"${extra}>${rotulo}</button>`;
  const conectar = (o, rotulo) => (faz.google ? `<div class="cg-botoes">${principal(o, 'autorize no navegador…', ' disabled')}<button type="button" class="cg-pular" data-cf="conectar">Abrir de novo</button></div>` : principal(o, rotulo));
  const corpo = () => {
    if (!ver) return `<p class="cg-sobre">Tudo pronto</p><h1>O MovieIA está configurado.</h1><p class="cg-texto">Canal, Google, pasta e o primeiro vídeo curto no Drive. Os ajustes ficam aqui embaixo, se precisar mudar algo.</p>${principal('hoje', 'Ir para Hoje')}`;
    const t = PASSO_TEXTO[ver];
    const feito = e.passos.find((p) => p.id === ver).feito;
    const campos = {
      canal: () => `<div class="cg-campos">${campo('cf-canal', 'Nome do canal', 'como aparece na rede', { valor: a.perfil.canal })}${campo('cf-criador', 'Quem grava', 'o seu nome', { valor: a.perfil.criador })}${campo('cf-assunto', 'Do que o canal fala', 'ex.: marcenaria para iniciantes', { valor: a.perfil.assunto, classe: 'cg-largo' })}</div>${principal('canal', 'Guardar')}`,
      google: () => (a.temCliente ? conectar('conectar', a.google.conectado ? 'Conectar de novo' : 'Conectar com o Google')
        : `<div class="cg-campos">${campo('cf-id', 'ID do cliente', 'ID do cliente')}${campo('cf-segredo', 'Segredo do cliente', 'Segredo do cliente', { tipo: 'password' })}</div>${conectar('cliente', 'Guardar e conectar')}`),
      pasta: () => `<div class="cg-campos um">${campo('cf-pasta', 'Link da pasta', 'drive.google.com/drive/folders/…', { valor: a.pasta || '' })}</div>${principal('pasta', 'Usar esta pasta')}`,
      youtube: () => `<div class="cg-campos um">${campo('cf-yt', 'Chave do YouTube', 'Chave da API (AIza…)', { tipo: 'password' })}</div><div class="cg-botoes">${principal('yt', 'Guardar')}<button type="button" class="cg-pular" data-cf="pular">Pular por agora</button></div>`,
      primeiro: () => `${principal('escolher', 'Escolher as pastas', e.podeEnviar ? '' : ' disabled')}${e.podeEnviar ? '' : '<p class="cg-ajuda">falta o Google e a pasta</p>'}`,
    };
    return `<p class="cg-sobre">${t.sobre}${feito ? ' · ✓ feito' : ''} · ${e.porcento}% configurado</p><h1>${t.titulo}</h1><p class="cg-texto">${t.texto}</p>${campos[ver]()}${t.ajuda ? `<p class="cg-ajuda">${t.ajuda}</p>` : ''}`;
  };
  // a contagem da ponta do filme: o disco enche com o que já foi feito, e o número é o passo da vez
  const qual = e.passos.findIndex((p) => p.id === ver) + 1;
  trocarSemPerder(caixa, `<section class="cg-guia">
      <div class="cg-conta${ver ? '' : ' pronta'}" style="--p:${e.porcento}" role="img" aria-label="${e.porcento}% configurado"><b>${qual || `${e.porcento}%`}</b></div>
      <div class="cg-etapa">${corpo()}</div>
    </section>
    <div class="cg-marcos">${e.passos.map((p, i) => `<button type="button" class="${[p.id === ver ? 'on' : '', p.feito ? 'feito' : ''].join(' ').trim()}" data-cf-passo="${p.id}"${p.id === ver ? ' aria-current="step"' : ''}><b>${p.feito ? '✓' : String(i + 1).padStart(2, '0')}</b>${esc(p.nome)}${p.feito ? '<span class="ro-so"> feito</span>' : ''}</button>`).join('')}</div>`);
  caixa.dataset.pronta = '1';
  ligarEnter(caixa);

  const depois = (...ids) => { limparCampos(...ids); estado.passoConfigurar = null; mostrarAjustes(); };
  $$('[data-cf-passo]', caixa).forEach((b) => b.addEventListener('click', () => { estado.passoConfigurar = b.dataset.cfPasso; mostrarConfigurar(); }));
  $$('[data-cf]', caixa).forEach((b) => b.addEventListener('click', async () => {
    const o = b.dataset.cf;
    if (o === 'hoje') return ir('hoje');
    if (o === 'escolher') return irParaPastas();
    if (o === 'canal') { const campos = { canal: $('#cf-canal').value, criador: $('#cf-criador').value, assunto: $('#cf-assunto').value }; if (await tentar(() => api.perfilDefinir({ campos }))) { const falta = [['canal', 'o nome do canal'], ['criador', 'quem grava'], ['assunto', 'do que o canal fala']].filter(([id]) => !campos[id].trim()).map(([, n]) => n); depois('cf-canal', 'cf-criador', 'cf-assunto'); if (falta.length) erro(`Guardado. Falta: ${falta.join(', ')}.`); } return; }
    if (o === 'pular') { if (await tentar(() => api.configurarPularYoutube())) depois(); return; }
    if (o === 'yt') { if (await tentar(() => api.youtubeChave({ chave: $('#cf-yt').value }))) depois('cf-yt'); return; }
    if (o === 'pasta') { if (await tentar(() => api.drivePasta({ link: $('#cf-pasta').value }))) { estado.pastasTrilha = []; depois('cf-pasta'); } return; }
    if (o === 'cliente' && !(await tentar(() => api.googleCliente({ clientId: $('#cf-id').value, clientSecret: $('#cf-segredo').value })))) return;
    // conectou: vai ao passo seguinte. Se não, fica neste, para tentar de novo
    if (await conectarGoogle()) depois();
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
const mmssLongo = mmss;
const virgula = (n) => String(n).replace('.', ',');
// um <video> só: toca o vídeo leve do take ou, sem ele, só o áudio
const audioLongo = document.createElement('video');
audioLongo.preload = 'auto';
audioLongo.playsInline = true;
function pararLongo() {
  // o vídeo ainda carregando tocava ao terminar, já em outra tela: o pedido pendente morre aqui
  estado.longoPedido = (estado.longoPedido || 0) + 1;
  audioLongo.pause();
  videoApoio.pause();
  estado.longoTocando = null;
}
// a resolução e o código escolhidos: antes voltavam ao primeiro a cada redesenho
estado.longoAlvo = '4k';
estado.longoCodec = 'h264';
const ALVOS_LONGO = [['4k', '4K'], ['2k', '2K'], ['1080', '1080p']];
const CODECS_LONGO = [['h264', 'H.264'], ['hevc', 'HEVC (menor)'], ['prores', 'ProRes (pesado)']];

/** O trabalho mudou de estado: redesenha já ou, se a pessoa está com a mão em algo, assim que ela soltar. */
function redesenharLongo() {
  if (estado.tela !== 'longo') return undefined;
  if (!maoOcupada()) return mostrarLongo();
  estado.longoAssinatura = null; // o botão que ficou travado precisa voltar mesmo se nada mais mudou
  return marcarRelogio('relogioLongo', mostrarLongo, 1000);
}
/** Um trabalho demorado: mostra que começou, espera e redesenha no fim, dando certo ou não. */
async function trabalharNoLongo(p) {
  setTimeout(redesenharLongo, 400);
  const r = await tentar(() => p);
  await redesenharLongo();
  return r;
}

/** Com a mão no meio de algo (arrastando, ou com palavras escolhidas), o relógio espera. */
const escolhendoPalavras = () => { const s = getSelection(); return !s.isCollapsed && !!$('#lg-texto')?.contains(s.anchorNode); };
const maoOcupada = () => estado.longoMao || escolhendoPalavras();
document.addEventListener('pointerdown', (e) => { estado.longoMao = !!e.target.closest?.('#longo-caixa'); });
for (const fim of ['pointerup', 'pointercancel']) document.addEventListener(fim, () => { estado.longoMao = false; });

/** O que muda o desenho, sem as palavras: um episódio tem milhares, e o relógio compara a cada 3 s. */
const assinaturaDoLongo = (eps, d) => JSON.stringify([eps, d.assinatura, d.vista, d.camadas, d.opcoes, d.ordem, d.temRoteiro, d.aprovado?.em, d.aprovadoAntes, !!d.linha, d.podeDesfazer, d.zoomLigado, !!d.transcrevendo,
  d.takes.map((t) => [t.id, t.transcrito, t.temLeve, t.temAudio, t.cena?.n]), [...d.apoios, ...d.textos].map((x) => [x.id, x.ini, x.fim, x.temLeve])]);

async function mostrarLongo({ relogio = false } = {}) {
  const caixa = $('#longo-caixa');
  // várias mexidas seguidas pedem vários desenhos: só vale a leitura mais nova
  const vez = (estado.longoVez = (estado.longoVez || 0) + 1);
  const passou = () => estado.tela !== 'longo' || vez !== estado.longoVez;
  const falhou = () => leituraFalhou(caixa, 'Editar o episódio longo', mostrarLongo, { relogio: 'relogioLongo', assinatura: 'longoAssinatura', ms: 3000 });
  const eps = await tentar(() => api.longoEpisodios());
  if (passou()) return;
  if (!eps) return falhou();
  if (!eps.length) {
    clearTimeout(estado.relogioLongo);
    Object.assign(estado, { longoDados: null, longoAssinatura: null });
    caixa.innerHTML = `<div class="ro-faixa"><h1>Editar o episódio longo</h1></div><div class="ro-vazio">${pet('dormindo')}<div><h2>Nenhum episódio com gravações ainda.</h2><p>No Drive, elas ficam em “Youtube › N. Título”, soltas dentro da pasta do episódio. O app lê o Drive quando você escolhe as pastas em Vídeos curtos.</p></div></div>`;
    caixa.dataset.pronta = '1';
    return;
  }
  if (!estado.longoEp || !eps.some((e) => e.ep === estado.longoEp)) estado.longoEp = (eps.find((e) => e.comPalavras) || eps[eps.length - 1]).ep;
  const ep = estado.longoEp;
  const d = await tentar(() => api.longoEdicao({ ep }));
  if (passou()) return;
  if (!d) {
    // este episódio não abriu: a tela continua no que já estava nela
    if (estado.longoDados) estado.longoEp = estado.longoDados.ep;
    return falhou();
  }

  // um relógio só. O passo do trabalho troca no lugar; a tela inteira, só se algo mudou de verdade
  clearTimeout(estado.relogioLongo);
  if (d.transcrevendo) marcarRelogio('relogioLongo', mostrarLongo, 3000);
  const assinatura = assinaturaDoLongo(eps, d);
  if (relogio && estado.longoAssinatura === assinatura) {
    const etapa = $('#lg-etapa');
    if (etapa) etapa.textContent = d.transcrevendo || '';
    return;
  }
  if (relogio && maoOcupada()) return marcarRelogio('relogioLongo', mostrarLongo, 1000);
  estado.longoAssinatura = assinatura;
  // na proposta o id é a posição: se a lista mudou, o escolhido já é outro pedaço, e o Delete o apagaria
  const antes = estado.longoDados;
  // (a proposta virou a lista editada: o id só vale se ainda for o mesmo pedaço do mesmo take)
  const trecho = (x) => x?.pedacos?.find((p) => p.id === estado.longoSel);
  const mesmo = (a, b) => !!a && !!b && a.take === b.take && a.de < b.ate && b.de < a.ate;
  if (antes?.ep === ep && antes.vista !== d.vista && (!d.linha || (!antes.linha && !mesmo(trecho(antes), trecho(d))))) {
    estado.longoSel = null;
    if (document.activeElement?.matches('.lg-bloco')) document.activeElement.blur();
  }
  estado.longoDados = d;
  if (!relogio) estado.longoJogarFora = false;
  // o que estava escolhido pode ter saído na última mexida
  for (const [k, lista] of [['longoSel', d.pedacos], ['longoSelApoio', d.apoios], ['longoSelTexto', d.textos]]) if (!lista.some((x) => x.id === estado[k])) estado[k] = null;

  const porMotivo = {};
  for (const c of d.cortes) {
    porMotivo[c.motivo] ||= { todos: 0, ligados: 0, seg: 0 };
    porMotivo[c.motivo].todos++;
    if (c.ligado) { porMotivo[c.motivo].ligados++; porMotivo[c.motivo].seg += c.segundos; }
  }
  const semPalavras = d.semPalavras.length;
  const andando = !!d.transcrevendo;
  const espera = andando ? ' disabled title="espere o que está rodando terminar"' : '';
  const opcoes = (lista, atual) => lista.map(([v, nome]) => `<option value="${v}"${v === atual ? ' selected' : ''}>${nome}</option>`).join('');
  const rolagem = $('main').scrollTop;
  const fita = $('.lg-eps', caixa)?.scrollLeft;
  const palavra = document.activeElement?.closest?.('#lg-texto [data-de]')?.dataset;
  trocarSemPerder(caixa, `
    <div class="lg-eps" role="group" aria-label="Episódio">${eps.map((e) => `<button type="button" class="${e.ep === ep ? 'on' : ''}" aria-pressed="${e.ep === ep}" data-lg-ep="${esc(e.ep)}"><b>${esc(e.ep)}</b> ${e.takes} takes · ${mmssLongo(e.segundos)}${e.comPalavras < e.takes ? ` · ${e.comPalavras} transcritos` : ''}${e.aprovado ? ' · ✓' : ''}</button>`).join('')}</div>
    <section class="lg-palco">
      <div class="lg-monitor" id="lg-monitor"><p class="lg-sem-video" hidden></p></div>
      <div class="lg-diz"><p>Editar o episódio longo · ${esc(ep)}</p>
        <h1>De ${mmssLongo(d.bruto)} para ${mmssLongo(d.fica)}</h1>
        ${d.aprovado ? `<p>✓ Aprovada em ${esc(quandoFoi(d.aprovado.em))}</p>` : d.aprovadoAntes ? '<p>mudou depois da aprovação</p>' : ''}
        <div class="lg-saida">${d.aprovado ? `<button type="button" class="btn preto" id="lg-premiere"${espera || ' title="Para o Premiere: a sequência com os cortes, apontando para os originais"'}>XML do Premiere</button>
          <select id="lg-alvo" aria-label="Resolução" title="Resolução">${opcoes(ALVOS_LONGO, estado.longoAlvo)}</select><select id="lg-codec" aria-label="Código" title="Código">${opcoes(CODECS_LONGO, estado.longoCodec)}</select>
          <button type="button" class="btn" id="lg-exportar"${espera || ' title="O vídeo já cortado, em alta, para arrastar para o CapCut. Os trechos vêm do Drive; a privacidade é conferida antes"'}>Exportar para o CapCut</button>`
    : `<button type="button" class="btn" id="lg-aprovar"${semPalavras === d.takes.length ? ' disabled' : ''}>Aprovar a edição</button>`}</div></div>
      ${pet(andando ? 'trabalhando' : d.aprovado ? 'feliz' : 'pensativo', 'contorno')}
    </section>
    ${andando ? `<div class="lg-aviso"><div class="ro-nota" role="status"><i class="pulso"></i><p><b>Trabalhando: <span id="lg-etapa">${esc(d.transcrevendo)}</span>…</b> Dá para mexer no resto enquanto isso.</p></div></div>` : ''}
    ${timelineHtml(d, andando)}
    <div class="lg-baixo">
      <aside>
        <div class="lg-filtros" role="group" aria-label="Cortes por motivo">${Object.entries(MOTIVO_LONGO).filter(([m]) => porMotivo[m]).map(([m, [nome, dica]]) => {
    const p = porMotivo[m];
    const tudo = p.ligados === p.todos;
    return `<button type="button" class="lg-filtro m-${m}${p.ligados ? ' on' : ''}" aria-pressed="${tudo ? 'true' : p.ligados ? 'mixed' : 'false'}" data-lg-motivo="${m}" data-ligar="${tudo ? '0' : '1'}" title="${esc(dica)} — clique para ${tudo ? 'desligar' : 'ligar'} todos"><i></i>${nome}<small>${p.ligados}/${p.todos}${p.seg ? ` · ${mmssLongo(p.seg)}` : ''}</small></button>`;
  }).join('') || '<p class="lg-fraco">Nada para cortar ainda.</p>'}</div>
        ${d.temRoteiro ? `<div class="lg-ordem" role="group" aria-label="Ordem dos takes"><span>Ordem</span>${[['gravacao', 'da gravação'], ['roteiro', 'do roteiro']].map(([k, nome]) => { const on = (d.ordem === 'roteiro') === (k === 'roteiro'); return `<button type="button" class="btn pequeno${on ? '' : ' sutil'}" aria-pressed="${on}" data-lg-ordem="${k}"${k === 'roteiro' ? ' title="o agente diz em que cena do roteiro entra cada take (uns 30 s, uma vez)"' : ''}>${nome}</button>`; }).join('')}</div>` : ''}
        <label class="lg-ajuste"><span>Pausa a partir de <b id="lg-pausa-v">${virgula(d.opcoes.pausa)} s</b></span><input type="range" id="lg-pausa" min="0.3" max="2" step="0.1" value="${d.opcoes.pausa}"></label>
        <label class="lg-ajuste"><span>Respiro que fica <b id="lg-respiro-v">${virgula(d.opcoes.respiro)} s</b></span><input type="range" id="lg-respiro" min="0" max="0.5" step="0.05" value="${d.opcoes.respiro}"></label>
        <h2>Como usar</h2>
        <p class="lg-fraco">${d.linha ? 'Escolha palavras com o mouse e aperte Delete para tirar do vídeo; clique no que saiu (apagado) para devolver.' : 'Riscado sai; clique para desfazer. Pontilhado foi desfeito (ou é sugestão): clique para cortar. Escolha palavras com o mouse e aperte Delete para tirar do vídeo.'} Clique numa palavra para tocar dali. Na timeline: arraste as bordas, arraste o bloco para mudar de lugar, B corta no ponto, Delete apaga, ${MAC ? '⌘Z' : 'Ctrl+Z'} desfaz. Espaço toca e pausa.</p>
        <p class="lg-fraco">Pelo teclado: setas andam entre as palavras e entre os blocos; com Shift, escolhem palavras ou aparam o fim do bloco (Shift+Alt, o começo); Alt e seta mudam o bloco de lugar.</p>
      </aside>
      <section class="lg-falas" id="lg-texto" aria-label="O que foi dito">
        ${semPalavras ? `<div class="ro-nota"><p><b>${semPalavras} de ${d.takes.length} takes ainda sem as palavras.</b> Eles entram inteiros, sem corte, até serem transcritos (o áudio vem do Drive, sem baixar o vídeo).</p><button type="button" class="btn" id="lg-transcrever"${espera}>Transcrever ${semPalavras}</button></div>` : ''}
        ${d.linha ? '<p class="lg-fraco"><b>Editando pela timeline.</b> O texto mostra o que ficou; o que você tirou aparece apagado. A proposta automática (pausa, respiro, cortes) fica parada até você voltar a ela.</p>' : ''}
        ${d.takes.map((t, i) => takeLongoHtml(t, i, d)).join('')}</section>
    </div>`);
  caixa.dataset.pronta = '1';
  // o vídeo volta ao monitor no mesmo passo: fora da página por mais que isso, o navegador o pausa
  ligarTimeline(caixa, d);
  if (fita) $('.lg-eps', caixa).scrollLeft = fita;
  $('.lg-eps .on', caixa).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('main').scrollTop = rolagem;
  // a palavra em foco pode ter mudado de estado (cortada, devolvida): volta para o lugar dela
  if (palavra && document.activeElement === document.body) focarPalavra($(`#lg-texto [data-i="${palavra.i}"][data-de="${palavra.de}"]`));
  acompanharEdicao(d);

  $$('[data-lg-ep]', caixa).forEach((b) => b.addEventListener('click', () => { pararLongo(); Object.assign(estado, { longoEp: b.dataset.lgEp, longoT: 0, longoSel: null, longoSelApoio: null, longoSelTexto: null, longoZoom: null, longoScroll: undefined }); mostrarLongo(); }));
  $('#lg-aprovar')?.addEventListener('click', async () => { if (await tentar(() => api.longoAprovar({ ep, vista: d.vista, camadas: d.camadas }))) erro('Edição aprovada. Agora dá para gerar o XML do Premiere.'); mostrarLongo(); });
  $('#lg-alvo')?.addEventListener('change', (e) => { estado.longoAlvo = e.target.value; });
  $('#lg-codec')?.addEventListener('change', (e) => { estado.longoCodec = e.target.value; });
  $('#lg-premiere')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const r = await trabalharNoLongo(api.longoPremiere({ ep }));
    if (r) erro(`XML pronto (${r.pedacos} pedaços, ${mmssLongo(r.fica)}). No Premiere: Arquivo › Importar.${r.faltam.length ? ' Os brutos ainda não estão na pasta: aponte onde estão pelo “Link Media” do Premiere.' : ''}`);
  });
  $('#lg-exportar')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const r = await trabalharNoLongo(api.longoExportar({ ep, alvo: estado.longoAlvo, codec: estado.longoCodec }));
    if (r) erro(`Pré-pronto exportado (${mmssLongo(r.segundos)}, ${virgula((r.mb / 1024).toFixed(1))} GB). Arraste para o CapCut.${r.momentos.length ? ` Borrado: ${r.momentos.length} momento(s) com dado sensível.` : ' Nenhum dado sensível nos quadros.'}`);
  });
  $('#lg-transcrever')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const r = await trabalharNoLongo(api.longoTranscrever({ ep }));
    if (r?.falhas?.length) erro(`${r.falhas.length} take(s) não transcreveram: ${r.falhas.map((f) => `${f.nome} (${f.motivo})`).join(' · ')}`);
  });
  $$('[data-lg-motivo]', caixa).forEach((b) => b.addEventListener('click', async () => {
    if (await tentar(() => api.longoMotivo({ ep, motivo: b.dataset.lgMotivo, ligado: b.dataset.ligar === '1' })) !== null) mostrarLongo();
  }));
  $$('[data-lg-ordem]', caixa).forEach((b) => b.addEventListener('click', async () => {
    const pelo = b.dataset.lgOrdem;
    if (pelo === 'roteiro' && !d.temCenas) {
      // a primeira vez, o agente diz as cenas (e já põe na ordem do roteiro)
      if (await trabalharNoLongo(api.longoCenas({ ep }))) erro('Os takes estão na ordem do roteiro. Cada um mostra a cena em que entra.');
      return;
    }
    if (await tentar(() => api.longoAjustar({ ep, opcoes: { ordem: pelo } }))) mostrarLongo();
  }));
  for (const k of ['pausa', 'respiro']) {
    const r = $(`#lg-${k}`);
    const rotulo = () => { $(`#lg-${k}-v`).textContent = `${virgula(r.value)} s`; };
    rotulo(); // se o relógio redesenhou no meio do ajuste, o número acompanha o controle
    r.addEventListener('input', rotulo);
    r.addEventListener('change', async () => {
      if (await tentar(() => api.longoAjustar({ ep, opcoes: { [k]: Number(r.value) } }))) return mostrarLongo();
      r.value = r.defaultValue; // não guardou: o controle não pode dizer outra coisa
      rotulo();
    });
  }
  ligarFalas($('#lg-texto'), d);
}

/** O texto falado: clicar, andar com as setas e escolher com Shift. */
function ligarFalas(texto, d) {
  const { ep } = d;
  texto.addEventListener('click', async (e) => {
    if (!getSelection().isCollapsed) return; // arrastando para escolher palavras, não é clique
    const w = e.target.closest('[data-corte]');
    if (w && !d.linha) { if (await tentar(() => api.longoAlternar({ ep, id: w.dataset.corte })) !== null) mostrarLongo(); return; }
    const fora = e.target.closest('.fora-da-linha');
    if (fora) {
      // devolve o trecho seguido que saiu junto (até a palavra que ficou, dos dois lados)
      let a = fora;
      let b = fora;
      while (a.previousElementSibling?.classList.contains('fora-da-linha')) a = a.previousElementSibling;
      while (b.nextElementSibling?.classList.contains('fora-da-linha')) b = b.nextElementSibling;
      const take = d.takes[Number(fora.dataset.i)].id;
      mexerNaLinha(d, 'devolver', { take, de: Number(a.dataset.de), ate: Number(b.dataset.ate) });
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
  texto.addEventListener('keydown', (e) => {
    const w = e.target.closest('.lg-w, .lg-pausa');
    if (!w) return;
    if (e.key === 'Enter' && w.tagName !== 'BUTTON') { e.preventDefault(); getSelection().removeAllRanges(); w.click(); return; }
    if (!/^(Arrow|Home$|End$)/.test(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const todas = [...w.closest('p').querySelectorAll(e.shiftKey ? '.lg-w[data-de]' : '.lg-w[data-de], .lg-pausa')];
    const nova = palavraVizinha(todas, todas.indexOf(w), e.key);
    if (!nova) return;
    if (e.shiftKey) {
      // escolhe da palavra em que começou até esta, para o Delete tirar do vídeo
      if (!escolhendoPalavras() || !estado.longoAncora?.isConnected) estado.longoAncora = w;
      const a = estado.longoAncora;
      const adiante = todas.indexOf(a) <= todas.indexOf(nova);
      getSelection().setBaseAndExtent(a.firstChild, adiante ? 0 : a.firstChild.length, nova.firstChild, adiante ? nova.firstChild.length : 0);
    } else getSelection().removeAllRanges();
    focarPalavra(nova, true);
  });
}

/** A palavra ao lado ou, com as setas para cima e para baixo, a mais perto na linha vizinha. */
function palavraVizinha(todas, i, tecla) {
  if (tecla === 'Home') return todas[0];
  if (tecla === 'End') return todas.at(-1);
  if (tecla === 'ArrowLeft') return todas[i - 1];
  if (tecla === 'ArrowRight') return todas[i + 1];
  if (i < 0) return undefined;
  const { offsetTop: y, offsetLeft: x } = todas[i];
  const passo = tecla === 'ArrowUp' ? -1 : 1;
  let melhor;
  for (let k = i + passo; todas[k]; k += passo) {
    const salto = Math.abs(todas[k].offsetTop - y);
    if (salto < 12) continue; // a mesma linha: a pausa é um pouco mais baixa que a palavra
    if (melhor && Math.abs(todas[k].offsetTop - melhor.offsetTop) >= 12) break;
    if (!melhor || Math.abs(todas[k].offsetLeft - x) < Math.abs(melhor.offsetLeft - x)) melhor = todas[k];
  }
  return melhor;
}

/** Uma parada de Tab por take: com milhares de palavras, uma para cada prenderia o teclado no texto. */
function focarPalavra(w, aVista = false) {
  if (!w) return;
  w.closest('p')?.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
  w.setAttribute('tabindex', '0');
  w.focus({ preventScroll: true });
  if (aVista) w.scrollIntoView({ block: 'nearest' });
}

/** Um take: o cabeçalho e as palavras, com os cortes riscados e as pausas como marcas no texto. */
function takeLongoHtml(t, i, d) {
  const cortes = d.cortes.filter((c) => c.take === t.id);
  const quando = t.gravadoEm ? new Date(t.gravadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' · ') : '';
  const cab = `<div class="lg-take-cab c${i % CORES_TAKE}"><b>${i + 1}</b>${t.cena ? `<em title="${esc(t.cena.motivo || '')}">Cena ${t.cena.n} · ${esc(t.cena.titulo)}</em>` : ''}<span>${esc(t.nome)} · ${esc(t.camera)} · ${mmssLongo(t.segundos)}${quando ? ` · ${esc(quando)}` : ''}</span></div>`;
  if (t.transcrito && !t.palavras.length) return `<section class="lg-take">${cab}<p class="lg-fraco">Sem fala (som ambiente ou imagem de apoio): entra inteiro.</p></section>`;
  if (!t.palavras.length) return `<section class="lg-take">${cab}<p class="lg-fraco">${t.temAudio ? 'Ainda sem as palavras: transcreva para ver a fala.' : 'Ainda sem as palavras (o áudio vem do Drive ao transcrever). Sem fala, entra inteiro.'}</p></section>`;
  const semFala = t.semFala ? '<p class="lg-fraco">Sem fala (som ambiente ou imagem de apoio): entra inteiro. O que o whisper “ouviu” aparece apagado.</p>' : '';
  const pausas = cortes.filter((c) => c.motivo === 'pausa');
  const outros = cortes.filter((c) => c.motivo !== 'pausa');
  const pedacos = d.pedacos.filter((x) => x.take === t.id);
  let parada = ' tabindex="0"'; // só a primeira do take entra no Tab; as setas levam às outras
  const tab = (senao = '') => { const x = parada || senao; parada = ''; return x; };
  let html = '';
  let k = 0;
  const marcaPausa = (c) => `<button type="button" class="lg-pausa${c.ligado ? ' ligado' : ''}"${tab(' tabindex="-1"')} data-corte="${esc(c.id)}" title="${esc(c.texto)} — clique para ${c.ligado ? 'manter' : 'cortar'}" aria-label="Pausa de ${virgula(Math.round((c.segundos + d.opcoes.respiro) * 10) / 10)} s, ${c.ligado ? 'cortada' : 'fica'}">${virgula(Math.round((c.segundos + d.opcoes.respiro) * 10) / 10)} s</button> `;
  t.palavras.forEach((p, j) => {
    while (!d.linha && k < pausas.length && pausas[k].de < p.de) html += marcaPausa(pausas[k++]);
    const meio = (p.de + Math.min(p.ate, t.palavras[j + 1]?.de ?? p.ate)) / 2;
    // o trecho da palavra: do começo dela ao começo da seguinte (o whisper estica o fim até lá)
    const trecho = `data-i="${i}" data-de="${p.de}" data-ate="${t.palavras[j + 1]?.de ?? p.ate}"`;
    const c = outros.find((x) => meio >= x.de && meio < x.ate);
    if (p.ruido || t.semFala) { html += `<span class="lg-w lg-ruido" title="ruído: o whisper ouviu fala onde não há">${esc(p.texto)}</span> `; return; }
    if (d.linha) {
      const dentro = pedacos.some((x) => meio >= x.de && meio < x.ate);
      html += dentro ? `<span class="lg-w"${tab()} ${trecho}>${esc(p.texto)}</span> ` : `<span class="lg-w fora-da-linha"${tab()} ${trecho} title="fora da edição — clique para devolver">${esc(p.texto)}</span> `;
      return;
    }
    html += c
      ? `<span class="lg-w ${c.ligado ? 'cortada' : 'desfeita'} m-${c.motivo}"${tab()} data-corte="${esc(c.id)}" ${trecho} title="${esc(MOTIVO_LONGO[c.motivo][0])}: ${esc(c.texto)} — clique para ${c.ligado ? 'desfazer' : 'cortar'}">${esc(p.texto)}</span> `
      : `<span class="lg-w"${tab()} ${trecho}>${esc(p.texto)}</span> `;
  });
  while (!d.linha && k < pausas.length) html += marcaPausa(pausas[k++]);
  return `<section class="lg-take" data-take="${esc(t.id)}">${cab}${semFala}<p class="lg-fala">${html}</p></section>`;
}

// ── a timeline ──
/*
 * Os pedaços da edição como blocos numa régua de tempo, com a onda do áudio, e o vídeo leve em cima.
 * Arrastar as bordas apara, arrastar o bloco muda de lugar, B corta no ponto da agulha, Delete apaga,
 * ⌘Z desfaz. Quem guarda e decide é o núcleo (core/linha.js, longo.mexer); aqui é só desenho e arrasto.
 */
const CORES_TAKE = 6;
/** De quantos em quantos segundos a régua marca: o menor passo em que um número não encosta no outro. */
const passoDaRegua = (z) => [1, 2, 5, 10, 15, 30, 60, 120, 300].find((p) => p * z >= 48) || 600;
const fimDaEdicao = (d) => (d?.pedacos?.length ? d.pedacos[d.pedacos.length - 1].fim : 0);

function timelineHtml(d, andando) {
  const total = fimDaEdicao(d);
  if (!total) return '';
  // sem zoom escolhido, a edição inteira cabe na janela
  const z = estado.longoZoom || Math.max(1, Math.min(60, Math.floor((($('main').clientWidth - 130) / total) * 2) / 2));
  estado.longoZoom = z;
  const indice = new Map(d.takes.map((t, i) => [t.id, i]));
  const faltaLeve = [...new Set(d.pedacos.map((p) => p.take))].some((id) => !d.takes[indice.get(id)]?.temLeve) || d.apoios.some((a) => !a.temLeve);
  const passo = passoDaRegua(z);
  const marcas = [];
  for (let t = 0; t <= total; t += passo) marcas.push(`<span style="left:${t * z}px">${mmssLongo(t)}</span>`);
  // estreito demais, o texto vira um caco de letra: fica só a cor, e o resto na dica
  const cabe = (x) => (x.fim - x.ini) * z >= 44;
  const lugar = (x) => `left:${x.ini * z}px;width:${Math.max(2, (x.fim - x.ini) * z)}px`;
  /* cada pista é uma lista de escolher um: uma parada de Tab, e as setas andam dentro dela */
  const opcao = (lista, sel, x) => `role="option" aria-selected="${x.id === sel}" tabindex="${x.id === sel || (!lista.some((y) => y.id === sel) && x === lista[0]) ? 0 : -1}"`;
  const blocos = d.pedacos.map((p, k) => {
    const i = indice.get(p.take) ?? 0;
    const larg = (p.fim - p.ini) * z;
    const seg = virgula(Math.round((p.fim - p.ini) * 10) / 10);
    return `<div class="lg-bloco c${i % CORES_TAKE}${estado.longoSel === p.id ? ' sel' : ''}" ${opcao(d.pedacos, estado.longoSel, p)} data-id="${esc(p.id)}" style="${lugar(p)}" title="${esc(d.takes[i]?.nome || '')} · ${seg} s${p.zoom ? ' · entra mais perto: esconde o pulo do corte' : ''}" aria-label="Pedaço ${k + 1}, take ${i + 1}, ${seg} s${p.zoom ? ', com zoom' : ''}"><span class="lg-quadro" style="background-image:url('short://miniatura/${encodeURIComponent(p.take)}')"></span><canvas></canvas>${larg >= 20 ? `<b>${i + 1}</b>` : ''}${p.zoom && larg >= 78 ? '<em>zoom</em>' : ''}<i class="lg-borda e" data-borda="de"></i><i class="lg-borda d" data-borda="ate"></i></div>`;
  }).join('');
  const bt = (id, miolo, dica, extra = '') => `<button type="button" class="btn sutil pequeno" id="${id}" title="${dica}"${extra}>${miolo}</button>`;
  const temSel = estado.longoSel || estado.longoSelApoio || estado.longoSelTexto;
  return `<section class="lg-bancada" aria-label="Timeline">
    <div class="lg-ferramentas${d.linha && faltaLeve ? ' cheias' : ''}"><div>
      <p class="lg-tempo"><b id="lg-t">${mmssLongo(estado.longoT || 0)}</b> / ${mmssLongo(total)}</p>
      <button type="button" class="btn pequeno" id="lg-tocar">${rotuloTocar()}</button>
      ${bt('lg-lamina', `${icone('lamina')}<span>Lâmina</span>`, 'Corta o pedaço no ponto da agulha (tecla B)')}
      ${bt('lg-apagar', 'Apagar', 'Apaga o que está escolhido: pedaço, apoio ou texto (Delete)', temSel ? '' : ' disabled')}
      ${bt('lg-desfazer', `${icone('desfazer')}<span>Desfazer</span>`, '⌘Z / Ctrl+Z', d.podeDesfazer ? '' : ' disabled')}
      ${d.linha ? bt('lg-proposta', estado.longoJogarFora ? 'Jogar fora o que fiz?' : 'Voltar à proposta', 'Joga fora o que você fez na timeline e volta à proposta automática') : ''}
      ${faltaLeve ? bt('lg-leves', 'Preparar o vídeo<span class="lg-largo">&nbsp;da timeline</span>', 'Uma versão leve de cada take (360p), feita do Drive, para ver o vídeo aqui. Leva alguns minutos, em segundo plano', andando ? ' disabled' : '') : ''}
      <label><input type="checkbox" id="lg-zoom-pulos"${d.zoomLigado ? ' checked' : ''}>Zoom nos pulos (${d.pedacos.filter((p) => p.zoom).length})</label></div>
      <label class="lg-zoom">Zoom <input type="range" id="lg-zoom" min="1" max="60" step="0.5" value="${z}"></label>
    </div>
    <div class="lg-pistas${d.textos.length ? ' com-textos' : ''}${d.apoios.length ? ' com-apoios' : ''}">
      <div class="lg-rotulos" aria-hidden="true">${d.textos.length ? '<span>Textos</span>' : ''}${d.apoios.length ? '<span>Apoios</span>' : ''}<span>Fala</span></div>
      <div class="lg-tl" id="lg-tl"><div class="lg-tl-dentro" style="width:${total * z + 40}px">
        <div class="lg-regua" id="lg-regua" role="slider" tabindex="0" aria-label="Agulha" aria-valuemin="0" aria-valuemax="${Math.round(total)}" aria-valuenow="${Math.round(estado.longoT || 0)}" aria-valuetext="${mmssLongo(estado.longoT || 0)}">${marcas.join('')}</div>
        ${d.textos.length ? `<div class="lg-trilha-textos" role="listbox" aria-orientation="horizontal" aria-label="Textos na tela">${d.textos.map((x) => `<div class="lg-letreiro ${x.tipo}${estado.longoSelTexto === x.id ? ' sel' : ''}" ${opcao(d.textos, estado.longoSelTexto, x)} data-texto="${esc(x.id)}" style="${lugar(x)}" title="${x.tipo === 'nome' ? 'Lower third' : 'Destaque'}: ${esc(x.texto)}${x.motivo ? ` · ${esc(x.motivo)}` : ''}" aria-label="${x.tipo === 'nome' ? 'Lower third' : 'Destaque'}: ${esc(x.texto)}">${cabe(x) ? esc(x.texto) : ''}</div>`).join('')}</div>` : ''}
        ${d.apoios.length ? `<div class="lg-trilha-apoios" role="listbox" aria-orientation="horizontal" aria-label="Imagens de apoio">${d.apoios.map((a) => `<div class="lg-apoio${estado.longoSelApoio === a.id ? ' sel' : ''}" ${opcao(d.apoios, estado.longoSelApoio, a)} data-apoio="${esc(a.id)}" style="${lugar(a)};background-image:url('short://miniatura/${encodeURIComponent(a.fonte.id)}')" title="${esc(a.fonte.nome)} · ${esc(a.motivo || '')}" aria-label="${esc(a.motivo || a.fonte.nome)}">${cabe(a) ? `<span>${esc(a.motivo || a.fonte.nome)}</span>` : ''}</div>`).join('')}</div>` : ''}
        <div class="lg-trilha" id="lg-trilha" role="listbox" aria-orientation="horizontal" aria-label="Pedaços da edição">${blocos}</div>
        <div class="lg-agulha" id="lg-agulha" style="left:${(estado.longoT || 0) * z}px"></div></div></div>
    </div>
  </section>`;
}

/**
 * Toda mexida na timeline passa por aqui: leva a lista que a tela mostrava (o núcleo recusa se ela já é
 * outra) e redesenha dando certo ou não, porque a recusa quer dizer que a tela está velha. Uma por vez:
 * com a tecla segurada, a seguinte sairia com a lista de antes.
 */
async function mexerNaLinha(d, op, args) {
  if (estado.longoMexendo) return null;
  estado.longoMexendo = true;
  try {
    const r = await tentar(() => api.longoMexer({ ep: d.ep, op, args, vista: d.vista }));
    if (estado.tela === 'longo') await mostrarLongo();
    return r;
  } finally {
    estado.longoMexendo = false;
  }
}

function ligarTimeline(caixa, d) {
  const ep = d.ep;
  const monitor = $('#lg-monitor');
  monitor.append(audioLongo, videoApoio, textoNoMonitor);
  const tl = $('#lg-tl');
  if (!tl) return;
  const z = estado.longoZoom;
  if (estado.longoScroll !== undefined) tl.scrollLeft = estado.longoScroll;
  tl.addEventListener('scroll', () => { estado.longoScroll = tl.scrollLeft; });
  const mexer = (op, args) => mexerNaLinha(d, op, args);
  // o mouse não deixa o foco no botão: com ele na Lâmina, o Espaço cortava de novo em vez de tocar
  $('.lg-ferramentas', caixa).addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  $('#lg-tocar').addEventListener('click', tocarOuPausar);
  $('#lg-lamina').addEventListener('click', () => lamina(d));
  $('#lg-zoom-pulos').addEventListener('change', (e) => tentar(() => api.longoZoom({ ep, ligado: e.target.checked })).then(() => mostrarLongo()));
  $('#lg-apagar').addEventListener('click', () => apagarEscolhido(d));
  $('#lg-desfazer').addEventListener('click', () => desfazerNoLongo(d));
  $('#lg-proposta')?.addEventListener('click', async (e) => {
    if (!estado.longoJogarFora) { estado.longoJogarFora = true; e.currentTarget.textContent = 'Jogar fora o que fiz?'; return; }
    if (await tentar(() => api.longoProposta({ ep }))) mostrarLongo();
  });
  $('#lg-zoom').addEventListener('change', (e) => { estado.longoZoom = Number(e.target.value); mostrarLongo(); });
  $('#lg-leves')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    if (await trabalharNoLongo(api.longoLeves({ ep })) !== null) erro('O vídeo da timeline está pronto.');
  });
  // clicar na régua leva a agulha até ali
  $('#lg-regua').addEventListener('mousedown', (e) => buscarNa(e, tl, z));
  // a onda de cada bloco (os picos vêm do núcleo uma vez por episódio)
  desenharOndas(d);

  // escolher numa pista solta o que estava escolhido nas outras, e as palavras: senão o Delete tirava as palavras
  const itens = [['longoSel', 'id', d.pedacos], ['longoSelApoio', 'apoio', d.apoios], ['longoSelTexto', 'texto', d.textos]];
  const escolher = (el, t) => {
    getSelection().removeAllRanges();
    for (const [k, attr, lista] of itens) {
      const id = el.dataset[attr];
      estado[k] = id ?? null;
      if (id !== undefined) t ??= lista.find((x) => x.id === id)?.ini;
    }
    $$('.sel', tl).forEach((x) => { x.classList.remove('sel'); x.setAttribute('aria-selected', 'false'); });
    $$('[tabindex="0"]', el.parentElement).forEach((x) => x.setAttribute('tabindex', '-1'));
    el.classList.add('sel');
    el.setAttribute('aria-selected', 'true');
    el.setAttribute('tabindex', '0');
    el.focus({ preventScroll: true });
    $('#lg-apagar').disabled = false;
    if (t !== undefined) tocarEm(t, false);
  };
  for (const b of $$('.lg-apoio, .lg-letreiro', tl)) b.addEventListener('mousedown', (e) => { if (e.button === 0) { e.preventDefault(); escolher(b); } });

  tl.addEventListener('keydown', (e) => {
    const passo = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.target.id === 'lg-regua') {
      const fim = fimDaEdicao(d) - 0.05;
      const t = e.key === 'Home' ? 0 : e.key === 'End' ? fim : passo ? (estado.longoT || 0) + passo * (e.shiftKey ? 0.1 : 1) : null;
      if (t === null) return;
      e.preventDefault();
      tocarEm(Math.max(0, Math.min(fim, t)), !audioLongo.paused);
      agulhaAVista();
      return;
    }
    const el = e.target.closest('[role="option"]');
    if (!el || e.metaKey || e.ctrlKey) return;
    if (e.key === 'Enter') { e.preventDefault(); return escolher(el); }
    if (!passo && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const irmaos = [...el.parentElement.children];
    const i = irmaos.indexOf(el);
    const p = passo && el.dataset.id && d.pedacos.find((x) => x.id === el.dataset.id);
    if (p && e.shiftKey) { const borda = e.altKey ? 'de' : 'ate'; return mexer('aparar', { id: p.id, [borda]: p[borda] + passo * 0.1 }); }
    if (p && e.altKey) { if (irmaos[i + passo]) mexer('mover', { id: p.id, para: i + passo }); return; }
    const novo = e.key === 'Home' ? irmaos[0] : e.key === 'End' ? irmaos.at(-1) : irmaos[i + passo];
    if (novo) { escolher(novo); agulhaAVista(); }
  });

  // os blocos: clique escolhe e leva a agulha; arrastar move; arrastar a borda apara
  $('#lg-trilha').addEventListener('mousedown', (e) => {
    const b = e.target.closest('.lg-bloco');
    if (!b || e.button !== 0) return;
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
    const noLugar = () => { b.classList.remove('arrastando'); b.style.transform = ''; b.style.left = `${esq}px`; b.style.width = `${Math.max(2, larg)}px`; };
    const soltar = async (op, args) => { if (!(await mexer(op, args))) noLugar(); };
    document.addEventListener('mousemove', mover);
    document.addEventListener('mouseup', (ev) => {
      document.removeEventListener('mousemove', mover);
      if (borda && Math.abs(dx) > 1) return soltar('aparar', { id: p.id, [borda]: p[borda] + dx / z });
      if (!borda && Math.abs(dx) > 3) {
        // o novo lugar: quantos blocos têm o meio antes do meio do bloco solto
        const meio = (p.ini + p.fim) / 2 + dx / z;
        return soltar('mover', { id: p.id, para: d.pedacos.filter((x) => x.id !== p.id && (x.ini + x.fim) / 2 < meio).length });
      }
      // clique: escolhe o bloco e leva a agulha até o ponto
      noLugar();
      escolher(b, (ev.clientX - $('.lg-tl-dentro', tl).getBoundingClientRect().left) / z);
    }, { once: true });
  });
}

function buscarNa(e, tl, z) {
  const r = $('.lg-tl-dentro', tl).getBoundingClientRect();
  tocarEm(Math.max(0, (e.clientX - r.left) / z), !audioLongo.paused);
}

/** A lâmina: corta o pedaço que está debaixo da agulha, no ponto dela. */
function lamina(d) {
  const t = estado.longoT || 0;
  const p = d.pedacos.find((x) => t > x.ini && t < x.fim);
  if (!p) return erro('Leve a agulha para dentro de um pedaço para cortar.');
  mexerNaLinha(d, 'cortar', { id: p.id, t: p.de + (t - p.ini) });
}

/** Apaga o que está escolhido: um texto na tela, um apoio ou um pedaço. É o Delete e o botão. */
async function apagarEscolhido(d) {
  const { ep } = d;
  if (!estado.longoSelTexto && !estado.longoSelApoio && estado.longoSel) {
    const id = estado.longoSel;
    if (await mexerNaLinha(d, 'apagar', { id }) && estado.longoSel === id) estado.longoSel = null;
    return;
  }
  const [chave, fazer] = estado.longoSelTexto ? ['longoSelTexto', () => api.longoTirarTexto({ ep, id: estado.longoSelTexto })]
    : estado.longoSelApoio ? ['longoSelApoio', () => api.longoTirarApoio({ ep, id: estado.longoSelApoio })] : [];
  if (!fazer || !(await tentar(fazer))) return;
  estado[chave] = null;
  mostrarLongo();
}
const desfazerNoLongo = (d) => tentar(() => api.longoDesfazer({ ep: d.ep })).then((r) => r && mostrarLongo());

/**
 * As ondas do episódio, guardadas por episódio. Busca de novo quando falta a de um take que já tem o
 * áudio (o recém-transcrito ficava sem onda até fechar o app), mas só uma vez para o mesmo conjunto de
 * áudios: o take que o ffmpeg não lê não pode refazer a conta a cada clique.
 */
async function picosDoEpisodio(d) {
  estado.longoPicos ||= {};
  const guardado = estado.longoPicos[d.ep];
  const comAudio = d.takes.filter((t) => t.temAudio).map((t) => t.id);
  const chave = comAudio.join();
  if (guardado && (guardado.chave === chave || comAudio.every((id) => guardado.picos[id]))) return guardado.picos;
  const picos = await api.longoPicos({ ep: d.ep }).catch(() => null);
  if (!picos) return guardado?.picos || {}; // falhou: o que já tinha vale, e o próximo desenho tenta
  estado.longoPicos[d.ep] = { chave, picos };
  return picos;
}

async function desenharOndas(d) {
  const picos = await picosDoEpisodio(d);
  if (estado.tela !== 'longo' || estado.longoDados !== d) return;
  const pedacos = new Map(d.pedacos.map((p) => [p.id, p]));
  // mede todos antes de desenhar: medir e mudar um por um faz a janela recalcular a cada bloco
  const telas = $$('.lg-bloco').map((b) => { const cv = b.querySelector('canvas'); return [b.dataset.id, cv, cv.clientWidth, cv.clientHeight]; });
  for (const [id, cv, larg, h] of telas) {
    const p = pedacos.get(id);
    const pk = picos[p?.take];
    if (!pk || !larg) continue;
    // o navegador não desenha tela maior que isto: um take longo com o zoom no máximo passava
    const w = cv.width = Math.min(16000, larg);
    cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#121214';
    // a altura pela maior do take: a fala costuma chegar a ~1/3 do máximo, e a onda sairia achatada
    pk.topo ||= pk.picos.reduce((m, x) => Math.max(m, x), 1);
    const ini = p.de * pk.porSegundo;
    const por = ((p.ate - p.de) * pk.porSegundo) / w;
    for (let x = 1; x < w; x += 3) {
      // a média do trecho, e não o maior: com a edição inteira à vista cada risco vale um segundo, e pelo
      // maior a onda saía um bloco cheio, sem mostrar onde há fala e onde há respiro
      const de = Math.floor(ini + x * por);
      const ate = Math.floor(ini + (x + 3) * por) + 1;
      let soma = 0;
      for (let k = de; k < ate; k++) soma += pk.picos[k] || 0;
      const a = Math.max(2, Math.min(1, (soma / (ate - de) / pk.topo) * 1.8) * (h - 4));
      ctx.fillRect(x, (h - a) / 2, 1.5, a);
    }
  }
}

/** O que o monitor diz quando não há imagem para mostrar. */
function avisarNoMonitor(texto) {
  const aviso = $('.lg-sem-video');
  if (!aviso) return;
  aviso.hidden = !texto;
  aviso.textContent = texto || '';
}

/**
 * O navegador guarda que um endereço falhou e nem pergunta de novo, mesmo com o arquivo já no lugar. Cada
 * falha dá um número novo ao endereço (quem serve o short:// só olha o caminho).
 */
const falhasDaFonte = {};
const errouAFonte = (video) => { const { src } = video.dataset; falhasDaFonte[src] = (falhasDaFonte[src] || 0) + 1; };
const comTentativa = (src) => (falhasDaFonte[src] ? `${src}?t=${falhasDaFonte[src]}` : src);
const fonteDoTake = (take) => `short://${take?.temLeve ? 'leve' : 'audio'}/${encodeURIComponent(take?.id)}`;
/** Toca a edição a partir do segundo `t` do vídeo final (o pedaço certo, no ponto certo do take). */
function tocarEm(t, tocar = true) {
  const d = estado.longoDados;
  if (!d?.pedacos?.length) return;
  const p = d.pedacos.find((x) => t >= x.ini && t < x.fim) || (t >= fimDaEdicao(d) ? null : d.pedacos[0]);
  if (!p) { audioLongo.pause(); return; }
  const take = d.takes.find((x) => x.id === p.take);
  const src = fonteDoTake(take);
  estado.longoTocando = { pid: p.id, id: p.take };
  estado.longoT = t;
  audioLongo.classList.toggle('so-audio', !take?.temLeve);
  const no = p.de + (t - p.ini);
  // o pedido mais novo vale: um clique antes de o vídeo anterior carregar levava ao ponto errado
  const pedido = (estado.longoPedido = (estado.longoPedido || 0) + 1);
  const comecar = () => { if (pedido !== estado.longoPedido) return; audioLongo.currentTime = no; if (tocar) audioLongo.play().catch(() => {}); };
  // com erro, a fonte precisa carregar de novo: o áudio chega ao transcrever, e o Tocar seguia mudo
  if (audioLongo.dataset.src !== src || audioLongo.error) {
    audioLongo.dataset.src = src;
    audioLongo.src = comTentativa(src);
  }
  if (audioLongo.readyState >= 1) comecar();
  else audioLongo.addEventListener('loadedmetadata', comecar, { once: true });
  avisarNoMonitor(avisoDoTake(take));
  moverAgulha(t);
}
const avisoDoTake = (take) => (audioLongo.error ? 'Este take ainda não está neste computador: o áudio vem do Drive ao transcrever.' : take?.temLeve ? '' : 'Este take ainda não tem o vídeo: toca só o áudio.');
audioLongo.addEventListener('error', () => { errouAFonte(audioLongo); if (estado.tela === 'longo') avisarNoMonitor(avisoDoTake()); });

function tocarOuPausar() {
  if (estado.longoTocando && !audioLongo.paused) return audioLongo.pause();
  const t = estado.longoT || 0;
  // no fim da edição, tocar é tocar de novo
  tocarEm(t >= fimDaEdicao(estado.longoDados) - 0.1 ? 0 : t);
}
const rotuloTocar = () => (audioLongo.paused ? `${icone('tocar')}Tocar` : `${icone('pausar')}Pausar`);
for (const ev of ['play', 'pause']) audioLongo.addEventListener(ev, () => { const b = $('#lg-tocar'); if (b) b.innerHTML = rotuloTocar(); });

/**
 * A edição mudou, e o vídeo pode estar tocando: acha de novo o pedaço de agora. Os ids da proposta são
 * a posição (s0, s1…): desfazer um corte antes da agulha fazia o tocador seguir o pedaço errado.
 */
function acompanharEdicao(d) {
  const fim = fimDaEdicao(d);
  if (!fim) { pararLongo(); return avisarNoMonitor('A edição está vazia: todos os trechos saíram.'); }
  estado.longoT = Math.max(0, Math.min(estado.longoT || 0, fim - 0.05));
  const tc = estado.longoTocando;
  if (!tc) return tocarEm(estado.longoT, false);
  const take = d.takes.find((x) => x.id === tc.id);
  // o que faltava chegou (o áudio, ao transcrever; o vídeo leve, ao preparar): carrega sem esperar o Tocar
  if (audioLongo.error || (audioLongo.paused && audioLongo.readyState >= 1 && audioLongo.dataset.src !== fonteDoTake(take))) return tocarEm(estado.longoT, false);
  avisarNoMonitor(avisoDoTake(take));
  if (audioLongo.readyState < 1) return moverAgulha(estado.longoT); // ainda carregando: o pedido de tocar segue valendo
  const agora = audioLongo.currentTime;
  const aqui = (x) => x.take === tc.id && agora >= x.de && agora < x.ate;
  const p = d.pedacos.find((x) => x.id === tc.pid && aqui(x)) || d.pedacos.find(aqui);
  if (!p) return tocarEm(estado.longoT, !audioLongo.paused);
  tc.pid = p.id;
  estado.longoT = p.ini + (agora - p.de);
  moverAgulha(estado.longoT);
}

// o apoio toca por cima do monitor, mudo, no segundo certo da fonte
const videoApoio = document.createElement('video');
videoApoio.className = 'lg-video-apoio';
videoApoio.muted = true;
videoApoio.playsInline = true;
// quantas vezes seguidas falhou NESTA passagem pelo apoio: voltar ao trecho tenta de novo
let falhasDoApoio = 0;
videoApoio.addEventListener('error', () => { errouAFonte(videoApoio); falhasDoApoio++; });
videoApoio.hidden = true;
// o tempo do vídeo volta alguns décimos de milésimo antes do pedido: sem a folga, o que acabou de ser escolhido não aparecia
const FOLGA = 0.02;
function mostrarApoio(t) {
  const a = estado.longoDados?.apoios?.find((x) => t >= x.ini - FOLGA && t < x.fim && x.temLeve);
  if (!a) { if (!videoApoio.hidden) { videoApoio.pause(); videoApoio.hidden = true; } falhasDoApoio = 0; return; }
  const src = `short://leve/${encodeURIComponent(a.fonte.id)}`;
  const no = a.de + (t - a.ini);
  videoApoio.hidden = false;
  // isto roda a cada instante do vídeo: um arquivo quebrado não pode recarregar sem parar
  if (videoApoio.dataset.src !== src) falhasDoApoio = 0;
  if (videoApoio.dataset.src !== src || (videoApoio.error && falhasDoApoio < 3)) { videoApoio.dataset.src = src; videoApoio.src = comTentativa(src); videoApoio.addEventListener('loadedmetadata', () => { videoApoio.currentTime = no; }, { once: true }); }
  else if (Math.abs(videoApoio.currentTime - no) > 0.3) videoApoio.currentTime = no;
  if (!audioLongo.paused && videoApoio.paused) videoApoio.play().catch(() => {});
  if (audioLongo.paused && !videoApoio.paused) videoApoio.pause();
}

// o acabamento na prévia: o pedaço com zoom entra mais perto, e o texto aparece por cima
// (só como marcação: o estilo é aplicado no editor de vídeo)
const textoNoMonitor = document.createElement('div');
textoNoMonitor.hidden = true;
function mostrarAcabamento(t) {
  const d = estado.longoDados;
  const p = d?.pedacos?.find((x) => t >= x.ini && t < x.fim);
  audioLongo.style.transform = p?.zoom ? `scale(${ZOOM_PREVIA})` : '';
  const x = d?.textos?.find((y) => t >= y.ini - FOLGA && t < y.fim);
  textoNoMonitor.hidden = !x;
  if (x) { textoNoMonitor.textContent = x.texto; textoNoMonitor.className = `lg-texto-monitor ${x.tipo}`; }
}
const ZOOM_PREVIA = 1.12; // o exportar.ZOOM do núcleo

function moverAgulha(t) {
  mostrarApoio(t);
  mostrarAcabamento(t);
  const a = $('#lg-agulha');
  if (!a) return;
  a.style.left = `${t * (estado.longoZoom || 1)}px`;
  $('#lg-t').textContent = mmssLongo(t);
  const r = $('#lg-regua');
  r.setAttribute('aria-valuenow', Math.round(t));
  r.setAttribute('aria-valuetext', mmssLongo(t));
}
/** A timeline anda sozinha quando a agulha sai da parte que está à vista. */
function agulhaAVista() {
  const tl = $('#lg-tl');
  if (!tl) return;
  const x = (estado.longoT || 0) * estado.longoZoom;
  if (x < tl.scrollLeft + 40 || x > tl.scrollLeft + tl.clientWidth - 40) tl.scrollLeft = x - tl.clientWidth / 3;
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
  if (!audioLongo.paused) agulhaAVista();
  // a palavra da vez acende no texto
  $('#lg-texto .lg-w.agora')?.classList.remove('agora');
  const caixa = $(`.lg-take[data-take="${CSS.escape(tc.id)}"]`);
  if (!caixa) return;
  let atual = null;
  for (const w of caixa.querySelectorAll('.lg-w[data-de]')) { if (Number(w.dataset.de) <= ct) atual = w; else break; }
  if (!atual) return;
  atual.classList.add('agora');
  // a página segue a palavra só quando a pessoa já desceu para o texto: com o vídeo à vista, tocar o empurrava para fora
  const topo = $('main').getBoundingClientRect().top;
  if (audioLongo.paused || $('#lg-monitor').getBoundingClientRect().bottom > topo + 40) return;
  const r = atual.getBoundingClientRect();
  if (r.top < topo + 30 || r.bottom > innerHeight - 90) atual.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});
audioLongo.addEventListener('ended', () => { const tc = estado.longoTocando; const p = estado.longoDados?.pedacos.find((x) => x.id === tc?.pid); if (p && estado.tela === 'longo') tocarEm(p.fim + 0.001); });

/*
 * Editar pelo texto: as palavras escolhidas saem do vídeo no Delete. A escolha pode pegar mais
 * de um take: cada trecho seguido de um take vira uma mexida (o ⌘Z desfaz uma por vez).
 */
function palavrasEscolhidas() {
  const na = document.activeElement;
  // andando pelo teclado, a palavra em foco é a escolhida
  if (getSelection().isCollapsed) return na?.matches('#lg-texto .lg-w[data-de]:not(.fora-da-linha):focus-visible') ? [na] : [];
  if (!escolhendoPalavras()) return [];
  const r = getSelection().getRangeAt(0);
  // encostar na ponta não é escolher: soltar o mouse no começo da palavra seguinte levava ela junto
  const soEncosta = (w) => (w.contains(r.endContainer) && r.endOffset === 0) || (w.contains(r.startContainer) && r.startOffset === r.startContainer.length);
  return [...$$('#lg-texto .lg-w[data-de]:not(.fora-da-linha)')].filter((w) => r.intersectsNode(w) && !soEncosta(w));
}
/** Os trechos seguidos de cada take, na ordem do texto. */
function trechosDasPalavras(palavras, takes) {
  const grupos = [];
  for (const w of palavras) {
    const take = takes[Number(w.dataset.i)].id;
    const g = grupos[grupos.length - 1];
    if (g && g.take === take && Math.abs(g.ate - Number(w.dataset.de)) < 0.06) g.ate = Number(w.dataset.ate);
    else grupos.push({ take, de: Number(w.dataset.de), ate: Number(w.dataset.ate) });
  }
  return grupos;
}
async function tirarPalavras(d, palavras) {
  const grupos = trechosDasPalavras(palavras, d.takes);
  getSelection().removeAllRanges();
  // vai por take e segundo, e não pela posição: acerta mesmo com a lista mudada, e não precisa da `vista`
  for (const g of grupos) if (!(await tentar(() => api.longoMexer({ ep: d.ep, op: 'tirar', args: g })))) break;
  mostrarLongo();
}

// as teclas da timeline: espaço toca/pausa, B corta, Delete apaga, ⌘Z/Ctrl+Z desfaz
document.addEventListener('keydown', (e) => {
  if (estado.tela !== 'longo' || $('dialog[open]') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  const d = estado.longoDados;
  if (!d) return;
  const comando = e.metaKey || e.ctrlKey;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    tocarOuPausar();
  } else if (e.key.toLowerCase() === 'b' && !comando && !e.altKey) {
    e.preventDefault();
    if (!e.repeat) lamina(d);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    const palavras = palavrasEscolhidas();
    if (!palavras.length && !estado.longoSelTexto && !estado.longoSelApoio && !estado.longoSel) return;
    e.preventDefault();
    // tecla segurada: tirava as palavras e, na repetição, o pedaço que estava escolhido por baixo
    if (e.repeat) return;
    if (palavras.length) tirarPalavras(d, palavras);
    else apagarEscolhido(d);
  } else if (comando && !e.shiftKey && e.key.toLowerCase() === 'z' && d.podeDesfazer) {
    e.preventDefault();
    desfazerNoLongo(d);
  }
});

// ── começo ──

api.versao().then((v) => { $('#versao').textContent = `MovieIA ${v.versao}`; });
// quem abre pela primeira vez cai em Configurar; com o canal preenchido, em Hoje
api.ajustes().then((a) => ir(a.perfil.canal ? 'hoje' : 'ajustes'), () => ir('hoje'));
