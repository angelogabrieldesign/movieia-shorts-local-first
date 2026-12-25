'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * O teleprompter de um roteiro: cena por cena, tempo, avanço manual e automático, checkbox por cena,
 * barra de progresso, B-roll visível, checklist final e o progresso guardado no próprio navegador
 * (localStorage), para gravar em várias tomadas e voltar de onde parou.
 *
 * Um HTML só, sem nada de fora: abre em qualquer navegador, sem internet.
 */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function html(roteiro, { chave = 'roteiro' } = {}) {
  const cenas = roteiro.cenas || [];
  const total = cenas.reduce((s, c) => s + (Number(c.segundos) || 0), 0);
  // O JSON vai para dentro de <script>: "</" quebraria a tag no meio de uma fala.
  const dados = JSON.stringify({ cenas, checklist: roteiro.checklist_final || [], chave: `tp-${chave}` }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(roteiro.episodio || '')} — ${esc(roteiro.titulo_de_trabalho || 'Teleprompter')}</title>
<style>
  :root { --preto:#07090f; --fundo:#0b1020; --azul:#0b2a6b; --eletrico:#2f6bff; --branco:#f4f7ff; --fraco:#8b97b8; }
  * { box-sizing:border-box; margin:0; }
  body { background:var(--preto); color:var(--branco); font:16px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif; }
  header { position:sticky; top:0; z-index:2; background:var(--fundo); border-bottom:1px solid #1b2547; padding:12px 20px; display:flex; gap:14px; align-items:center; flex-wrap:wrap; }
  header h1 { font-size:15px; font-weight:700; flex:1 1 260px; }
  .barra { height:4px; background:#1b2547; } .barra i { display:block; height:100%; width:0; background:var(--eletrico); transition:width .3s; }
  button { background:#14204a; color:var(--branco); border:1px solid #24357a; border-radius:8px; padding:7px 12px; font:inherit; font-size:13px; cursor:pointer; }
  button.on { background:var(--eletrico); border-color:var(--eletrico); }
  label { font-size:13px; color:var(--fraco); }
  main { max-width:980px; margin:0 auto; padding:28px 20px 80px; }
  .cena { border:1px solid #1b2547; border-radius:14px; padding:22px 24px; margin-bottom:16px; opacity:.45; transition:opacity .2s, border-color .2s; }
  .cena.atual { opacity:1; border-color:var(--eletrico); box-shadow:0 0 0 1px var(--eletrico) inset; }
  .cena.feita { opacity:.3; }
  .topo { display:flex; gap:12px; align-items:center; margin-bottom:12px; }
  .topo b { font-size:12px; letter-spacing:1.2px; color:var(--eletrico); text-transform:uppercase; flex:1; }
  .topo span { font-size:12px; color:var(--fraco); font-variant-numeric:tabular-nums; }
  .fala { font-size:var(--tam,30px); line-height:1.45; font-weight:600; white-space:pre-wrap; }
  .broll { margin-top:14px; font-size:13px; color:#9fb6ff; background:#0f1a3d; border-radius:8px; padding:8px 12px; }
  .broll::before { content:"B-ROLL  "; font-weight:700; letter-spacing:1px; font-size:11px; }
  #fim { border:1px dashed #24357a; border-radius:14px; padding:20px 24px; }
  #fim h2 { font-size:15px; margin-bottom:10px; } #fim li { list-style:none; margin:6px 0; }
</style></head><body>
<header>
  <h1>${esc(roteiro.episodio || '')} · ${esc(roteiro.titulo_de_trabalho || '')} <span style="color:var(--fraco);font-weight:400">· ~${Math.round(total / 60)} min</span></h1>
  <button id="ant">◀ Anterior</button><button id="prox">Próxima ▶</button>
  <button id="auto">Automático</button>
  <label>Letra <input id="tam" type="range" min="20" max="56" value="30"></label>
  <button id="zerar" title="Desmarca tudo e volta para a cena 1">Recomeçar</button>
</header>
<div class="barra"><i id="prog"></i></div>
<main id="cenas"></main>
<script>
const D = ${dados};
const salvo = (() => { try { return JSON.parse(localStorage.getItem(D.chave)) || {}; } catch { return {}; } })();
const st = { atual: salvo.atual || 0, feitas: salvo.feitas || [], check: salvo.check || [], tam: salvo.tam || 30 };
const guardar = () => { try { localStorage.setItem(D.chave, JSON.stringify(st)); } catch {} };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tempo = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
let relogio = null;
function desenhar() {
  document.documentElement.style.setProperty('--tam', st.tam + 'px');
  document.getElementById('tam').value = st.tam;
  document.getElementById('cenas').innerHTML = D.cenas.map((c, i) => '<section class="cena' + (i === st.atual ? ' atual' : '') + (st.feitas.includes(i) ? ' feita' : '') + '" data-i="' + i + '">'
    + '<div class="topo"><input type="checkbox" data-c="' + i + '"' + (st.feitas.includes(i) ? ' checked' : '') + '><b>Cena ' + (c.n || i + 1) + ' — ' + esc(c.titulo) + '</b><span>' + tempo(Number(c.segundos) || 0) + '</span></div>'
    + '<div class="fala">' + esc(c.fala) + '</div>' + (c.broll ? '<div class="broll">' + esc(c.broll) + '</div>' : '') + '</section>').join('')
    + '<section id="fim"><h2>Checklist final</h2><ul>' + D.checklist.map((t, i) => '<li><label><input type="checkbox" data-k="' + i + '"' + (st.check.includes(i) ? ' checked' : '') + '> ' + esc(t) + '</label></li>').join('') + '</ul></section>';
  document.getElementById('prog').style.width = (D.cenas.length ? (st.feitas.length / D.cenas.length) * 100 : 0) + '%';
  document.querySelector('.cena.atual')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function ir(i) { st.atual = Math.max(0, Math.min(D.cenas.length - 1, i)); guardar(); desenhar(); }
function marcar(i, sim) { st.feitas = st.feitas.filter((x) => x !== i); if (sim) st.feitas.push(i); guardar(); }
function proxima() { marcar(st.atual, true); if (st.atual < D.cenas.length - 1) ir(st.atual + 1); else { parar(); desenhar(); } }
function parar() { clearTimeout(relogio); relogio = null; document.getElementById('auto').classList.remove('on'); }
function automatico() { clearTimeout(relogio); relogio = setTimeout(() => { proxima(); if (relogio) automatico(); }, (Number(D.cenas[st.atual]?.segundos) || 10) * 1000); }
document.getElementById('prox').onclick = () => { parar(); proxima(); };
document.getElementById('ant').onclick = () => { parar(); ir(st.atual - 1); };
document.getElementById('auto').onclick = (e) => { if (relogio) return parar(); e.target.classList.add('on'); automatico(); };
document.getElementById('tam').oninput = (e) => { st.tam = Number(e.target.value); guardar(); document.documentElement.style.setProperty('--tam', st.tam + 'px'); };
document.getElementById('zerar').onclick = () => { parar(); st.atual = 0; st.feitas = []; st.check = []; guardar(); desenhar(); };
document.getElementById('cenas').addEventListener('change', (e) => {
  if (e.target.dataset.c !== undefined) { marcar(Number(e.target.dataset.c), e.target.checked); desenhar(); }
  if (e.target.dataset.k !== undefined) { const k = Number(e.target.dataset.k); st.check = st.check.filter((x) => x !== k); if (e.target.checked) st.check.push(k); guardar(); }
});
document.getElementById('cenas').addEventListener('click', (e) => { const s = e.target.closest('.cena'); if (s && e.target.tagName !== 'INPUT') ir(Number(s.dataset.i)); });
document.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); parar(); proxima(); } if (e.key === 'ArrowLeft') { parar(); ir(st.atual - 1); } });
desenhar();
</script></body></html>
`;
}

/** Grava em `<dados>/canal/` e devolve o caminho. O nome leva o episódio e a pauta. */
function gravar(diretorioDados, roteiro, pautaId) {
  const pasta = path.join(diretorioDados, 'canal');
  fs.mkdirSync(pasta, { recursive: true });
  const nome = `${String(roteiro.episodio || 'episodio').replace(/[^\w-]/g, '')}-${String(pautaId).replace(/[^\w-]/g, '')}-teleprompter.html`;
  const arquivo = path.join(pasta, nome);
  fs.writeFileSync(arquivo, html(roteiro, { chave: pautaId }));
  return arquivo;
}

module.exports = { html, gravar };
