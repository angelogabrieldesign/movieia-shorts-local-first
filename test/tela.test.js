'use strict';

/**
 * A ponte da tela. A janela só alcança o que o preload lista, e cada canal precisa de quem
 * responda no processo principal. O que se protege: um canal que a tela chama e não está na ponte
 * vira botão mudo (a chamada nem sai), e um canal na ponte sem handler vira erro só no clique.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8');
const app = ler('render/app.js');
const preload = ler('preload.js');
const handlers = new Set([...(ler('main.js') + ler('shorts-ipc.js') + ler('equipe-ipc.js') + ler('longo-ipc.js')).matchAll(/(?:ipcMain\.handle|leitura|escrita)\('(\w+)'/g)].map((m) => m[1]));
const naPonte = new Set(eval(/const canais = (\[[\s\S]*?\]);/.exec(preload)[1]));
const chamados = new Set([...app.matchAll(/api\.(\w+)\(/g)].map((m) => m[1]).filter((c) => c !== 'caminhoDoArquivo'));

test('o selo de aprovação é recalculado quando mudam os dados da edição', () => {
  const fonte = ler('longo-ipc.js').match(/const contas = new Map\(\);[\s\S]*?\n}\n/)[0];
  let palavras = { palavras: [{ texto: 'antes' }] };
  let contas = 0;
  const longo = { palavrasDoTake: () => palavras, roteiroDoEpisodio: (base) => base.roteiro, edicao: () => ({ aprovado: ++contas % 2 }) };
  const f = new Function('longo', 'dir', `${fonte}; return aindaAprovado;`)(longo, () => '/tmp');
  const base = { canal: { longos: { V1: { aprovado: {} } } }, roteiro: {} };
  const takes = [{ id: 't', palavras: 1, segundos: 10 }];
  assert.equal(f(base, 'V1', takes), true);
  assert.equal(f(base, 'V1', takes), true);
  palavras = { palavras: [{ texto: 'depois' }] };
  assert.equal(f(base, 'V1', takes), false);
  takes[0].segundos = 11;
  assert.equal(f(base, 'V1', takes), true);
  base.roteiro = { cenas: [1] };
  assert.equal(f(base, 'V1', takes), false);
});

test('todo canal que a tela chama está na ponte', () => {
  assert.deepStrictEqual([...chamados].filter((c) => !naPonte.has(c)), []);
});

test('todo canal da ponte tem quem responda no processo principal', () => {
  assert.deepStrictEqual([...naPonte].filter((c) => !handlers.has(c)), []);
});

test('a tela não chama o que o app não faz: post, calendário, TikTok, Metricool, comentários, sincronia', () => {
  // estes canais são de um app que publica ou que sincroniza: o MovieIA não os tem
  const foraDaqui = [...app.matchAll(/api\.(post\w*|calendario\w*|tiktok\w*|metricool\w*|youtube(?!Chave)\w*|comunidade\w*|redator\w*|sincron\w*|ao(?:Sincronizar|Atualizar))\(/g)].map((m) => m[1]);
  assert.deepStrictEqual(foraDaqui, []);
  assert.ok(!/sincronia/i.test(app + html + css));
});

// ── o Rolo ──

const html = ler('render/index.html');
const css = ler('render/estilo.css') + ler('render/rolo.css');
const topo = /<header>[\s\S]*<\/header>/.exec(html)[0];

test('o topo leva a todas as telas, e cada uma existe e sabe se carregar', () => {
  const destinos = [...topo.matchAll(/data-tela="(\w+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual([...destinos].sort(), ['ajustes', 'diretor', 'episodios', 'equipe', 'hoje', 'longo', 'radar', 'shorts']);
  const carregar = /const CARREGAR = \{([\s\S]*?)\};/.exec(app)[1];
  for (const t of destinos) {
    assert.ok(html.includes(`id="tela-${t}"`), `não há seção para ${t}`);
    assert.ok(new RegExp(`\\b${t}:`).test(carregar), `${t} não carrega nada`);
  }
});

test('o Tab passa pela busca, por Configurar e pelo menu antes de qualquer lista', () => {
  const ordem = [...html.matchAll(/id="barra-comando"|data-tela="\w+"|<main>/g)].map((m) => m[0]);
  assert.strictEqual(ordem[0], 'id="barra-comando"');
  assert.strictEqual(ordem[1], 'data-tela="ajustes"');
  assert.strictEqual(ordem.at(-1), '<main>');
});

test('os textos da timeline e a coluna do texto falado não dividem o nome', () => {
  // com a mesma classe, a coluna some; e o clique dos textos é ligado também
  // nela, com o preventDefault que impede escolher palavras arrastando o mouse
  const coluna = /<section class="([^"]+)" id="lg-texto"/.exec(app)[1].split(' ');
  const marcador = /<div class="([\w-]+)[^"]*"[^>]*data-texto=/.exec(app)[1];
  assert.ok(!coluna.includes(marcador), marcador);
  const ligados = /\$\$\('([^']+)', tl\)\) b\.addEventListener\('mousedown'/.exec(app)[1];
  assert.ok(ligados.includes(`.${marcador}`) && !coluna.some((c) => ligados.includes(`.${c}`)), ligados);
});

test('a tela não busca fonte nem imagem fora do app', () => {
  const urls = [...css.matchAll(/url\(['"]?([^'")]+)/g)].map((m) => m[1]);
  assert.deepStrictEqual(urls.filter((u) => /^(https?:)?\/\//.test(u)), []);
  for (const u of urls) assert.ok(fs.existsSync(path.join(__dirname, '..', 'src', 'ui', 'render', u)), `falta o arquivo ${u}`);
});

test('nada de branco sobre branco: no Rolo o --azul (a cor do botão principal) é branco', () => {
  // o gancho na linha do tempo, o ponto do Apontar e a etiqueta "editado" sumiriam
  assert.match(ler('render/rolo.css'), /--azul: #fff;/);
  const semMidia = css.replace(/@media[^{]+\{/g, '');
  const sumidas = [...semMidia.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , r]) => /background(-color)?:\s*var\(--azul\)/.test(r) && /(?<![-\w])color:\s*(#fff(fff)?|white)\b/i.test(r))
    .map(([, seletor]) => seletor.trim().split('\n').at(-1));
  assert.deepStrictEqual(sumidas, []);
});

test('nenhum evento escrito dentro da tag: a política de segurança barra, e o botão vira enfeite', () => {
  // era assim que a capa quebrada de "Escolher o vídeo" devia sumir, e nunca sumiu
  assert.deepStrictEqual([...(app + html).matchAll(/<[a-z][^>]*\son[a-z]+=["']/g)].map((m) => m[0].slice(0, 80)), []);
});

test('a mesa de Shorts mostra as quatro estações do núcleo, e a que espera pela pessoa vem primeiro', () => {
  const colunas = [.../const COLUNAS_MESA = \[([\s\S]*?)\n\];/.exec(app)[1].matchAll(/\['([^']+)', \(x\) => x\.estacao === '(\w+)'/g)].map((m) => m.slice(1));
  assert.deepStrictEqual(colunas, [['Para revisar', 'revisar'], ['Ideias', 'ideia'], ['Gerando', 'gerando'], ['No Drive', 'enviado']]);
});

test('a volta do relógio de Shorts passa por um lugar só (cada desenho deixava um correndo)', () => {
  const soltos = [...app.matchAll(/setTimeout\(\(\) => estado\.tela === 'shorts'[^;]*;/g)].map((m) => m[0]);
  assert.strictEqual(soltos.length, 1);
  assert.match(soltos[0], /relogio: true/);
});

test('o gorro só aparece onde a animação é o trabalho: a aba Motion do estúdio', () => {
  assert.strictEqual((app.match(/pet\('de-gorro'/g) || []).length, 1);
  assert.match(app, /aba === 'motion'[\s\S]{0,400}pet\('de-gorro'\)/);
});

test('toda classe do estúdio que a tela escreve tem desenho no CSS novo', () => {
  // ao trocar a folha do estúdio, uma regra esquecida some calada: a peça cai para o canto da linha do tempo
  const rolo = ler('render/rolo.css');
  const usadas = new Set([...app.matchAll(/\b(et-(?:barra|acoes|linha|rot|pista|regua|marca|sel|take|momento|corte|alca|removido|item|legenda|motion|censura|sem|vazio|cabeca))\b/g)].map((m) => m[1]));
  assert.deepStrictEqual([...usadas].filter((c) => !rolo.includes(`.${c}`)), []);
  assert.ok(usadas.size >= 18);
});

test('a IA não escolhe mais sozinha de onde sai o próximo vídeo curto', () => {
  for (const some of ['vídeos curtos do material', 'vídeos curtos de uma pauta', 'rodarCortes']) assert.ok(!app.includes(some), some);
  assert.match(ler('shorts-ipc.js'), /const daVez = agente === 'cortes' && !take && !episodio;/);
});

test('com tudo assistido, ainda dá para reler as pastas da vez: é assim que uma gravação nova aparece', () => {
  const botao = /id="sh-olho"[^\n]*?<\/button>/.exec(app)[0];
  const feito = new Function('d', 'faltaCatalogo', 'textoAssistir', `return \`<button ${botao}\`;`);
  const ver = (olho, falta) => feito({ olho }, falta, (n) => `Assistir ${n}`);
  assert.match(ver(null, 0), /Procurar vídeos novos/);
  assert.doesNotMatch(ver(null, 0), / disabled/);
  assert.match(ver(null, 3), />Assistir 3</);
  assert.match(ver('lendo', 0), / disabled/);
});

test('a conferência só libera o envio depois dos quadros', () => {
  const conf = /async function abrirConferencia[\s\S]*?\n\}\n/.exec(app)[0];
  const antes = conf.slice(0, conf.indexOf('api.shortQuadrosConferencia'));
  assert.match(antes, /botao\.disabled = true;/);
  assert.doesNotMatch(antes, /botao\.disabled = !!motivo/);
  assert.match(conf, /if \(!quadros\?\.length\)[\s\S]*motivo = motivo \|\|/);
});

test('o nome geral é "vídeo curto": Shorts só quando é do YouTube ou a pasta do Drive', () => {
  // serve para Shorts, Reels e TikTok: dizer só Shorts esconde as outras duas redes
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'render', 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const tela = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'render', 'app.js'), 'utf8');
  const permitido = /Shorts, Reels e TikTok|2\. Shorts|pasta Shorts da raiz|› Shorts|pasta de Shorts|(Brasil|Mundo) · Shorts|títulos dos Shorts que só têm hashtag|formato === 'curto' \? 'Short'|<i class="curto"><\/i>Short/g;
  const linhas = (t) => t.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).filter((l) => /\bShorts?\b/.test(l.replace(permitido, '')));
  assert.deepStrictEqual(linhas(html), []);
  assert.deepStrictEqual(linhas(tela), []);
  assert.match(html, /data-tela="shorts"[^\n]*Vídeos curtos/);
  assert.match(tela, /1 vídeo curto.*2 vídeos curtos.*3 vídeos curtos/);
});

test('a busca acha os vídeos curtos pelo nome de cada rede, e a descrição cita as três', () => {
  const tela = ler('render/app.js');
  const textoDoComando = eval(/const textoDoComando = (.*);\n/.exec(tela)[1]);
  for (const rede of ['shorts', 'reels', 'tiktok']) assert.ok(textoDoComando({ grupo: 'Fazer vídeos curtos', nome: 'x' }).includes(rede), rede);
  assert.ok(!textoDoComando({ grupo: 'Ir', nome: 'Diretor' }).includes('reels'));
  assert.match(tela, /semAcentos\(textoDoComando\(c\)\)\.includes\(q\)/);
  const raiz = path.join(__dirname, '..');
  assert.match(JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8')).description, /vídeos curtos.*Shorts, Reels e TikTok/);
  assert.match(fs.readFileSync(path.join(raiz, 'README.md'), 'utf8').slice(0, 400), /vídeos curtos[\s\S]*Shorts, Reels e TikTok/);
});

// ── Diretor, Episódios e Pautas ──

/** O pedaço do app.js entre duas marcas, para rodar a função de verdade fora da janela. */
const pedaco = (de, ate) => { const i = app.indexOf(de); const f = app.indexOf(ate, i + 1); assert.ok(i >= 0, `sumiu: ${de}`); assert.ok(f > i, `sumiu: ${ate}`); return app.slice(i, f); };
/** O CSS.escape do navegador (CSSOM), que o Node não tem. */
const CSS = { escape: (v) => [...String(v)].map((c, i) => (/[\x01-\x1f\x7f]/.test(c) || (i === 0 && /\d/.test(c)) ? `\\${c.charCodeAt(0).toString(16)} ` : /[\w\u0080-\uffff-]/.test(c) ? c : `\\${c}`)).join('') };
/** O navegador recusa seletor com quebra de linha crua dentro das aspas; o DOM de mentira também precisa. */
const conferirSeletor = (sel) => { if (/[\n\r\f]/.test(sel)) throw new SyntaxError(`'${sel}' is not a valid selector`); };
const umaLinha = (nome) => new RegExp(`^const ${nome} = (.*);$`, 'm').exec(app)[1];

test('o campo e o botão são achados de novo pelo id ou pelos data-* depois de redesenhar', () => {
  const enderecoDe = eval(umaLinha('enderecoDe'));
  assert.strictEqual(enderecoDe({ id: 'dir-texto', dataset: { conversa: 'V5' } }), '#dir-texto');
  assert.strictEqual(enderecoDe({ id: '', dataset: { epTitulo: 'V7' } }), '[data-ep-titulo="V7"]');
  // título com aspas não pode quebrar o seletor, nem o "Copiar título + descrição", que tem linha em branco
  assert.strictEqual(enderecoDe({ dataset: { epUsar: 'V8', t: 'a"b' } }), '[data-ep-usar="V8"][data-t="a\\"b"]');
  const comLinha = enderecoDe({ dataset: { copiarCanal: 'Título\n\nDescrição' } });
  assert.doesNotThrow(() => conferirSeletor(comLinha));
  assert.ok(comLinha.includes('Título\\a \\a Descrição'), comLinha);
  assert.strictEqual(enderecoDe({ dataset: {} }), null);
});

test('redesenhar sozinho não apaga o que está digitado, o foco nem a dobra aberta', () => {
  // era assim que o título pela metade sumia a cada 4 s com a análise andando
  const campo = (value, defaultValue) => ({ id: '', dataset: { epTitulo: 'V7' }, value, defaultValue, selectionStart: 3, selectionEnd: 3, focus() { document.activeElement = this; }, setSelectionRange(a, b) { this.cursor = [a, b]; } });
  const dobra = () => ({ id: '', dataset: { dobra: 'analise-V4' }, open: false });
  const texto = (aberto) => ({ id: '', dataset: { dobra: 'resumo: longo' }, atributos: { 'aria-expanded': aberto }, setAttribute(k, v) { this.atributos[k] = v; } });
  const antes = { campo: campo('Meio tít', 'Antigo'), dobra: { ...dobra(), open: true }, texto: texto('true') };
  const novos = { campo: campo('Antigo', 'Antigo'), dobra: dobra(), texto: texto('false') };
  let agora = antes;
  const vistos = [];
  const document = { activeElement: antes.campo };
  const caixa = { contains: (e) => e === agora.campo, set innerHTML(_h) { vistos.push(caixa.trocando); agora = novos; } };
  const achar = { '[data-ep-titulo="V7"]': () => agora.campo, '[data-dobra="analise-V4"]': () => agora.dobra, '[data-dobra="resumo\\:\\ longo"]': () => agora.texto };
  const $ = (s) => { conferirSeletor(s); return achar[s]?.() || null; };
  const $$ = (s) => (s === 'input, textarea' ? [agora.campo] : [agora.dobra, agora.texto]);
  const enderecoDe = eval(umaLinha('enderecoDe'));
  const trocar = new Function('document', '$', '$$', 'enderecoDe', `${pedaco('function trocarSemPerder', '\n/** A tela não abriu')}; return trocarSemPerder;`)(document, $, $$, enderecoDe);
  trocar(caixa, '<novo>');
  assert.strictEqual(novos.campo.value, 'Meio tít');
  assert.strictEqual(document.activeElement, novos.campo);
  assert.deepStrictEqual(novos.campo.cursor, [3, 3]);
  assert.strictEqual(novos.dobra.open, true);
  assert.strictEqual(novos.texto.atributos['aria-expanded'], 'true');
  // o campo que sai da tela dispara "blur": durante a troca, isso não é a pessoa terminando de escrever
  assert.deepStrictEqual(vistos, [true]);
  assert.strictEqual(caixa.trocando, false);
  // o foco é conforto: se a volta dele falhar, a tela ainda precisa seguir e ligar os cliques
  agora = antes;
  document.activeElement = antes.campo;
  novos.campo.focus = () => { throw new Error('sem foco'); };
  assert.doesNotThrow(() => trocar(caixa, '<novo>'));
  assert.match(pedaco('const ligarTitulo', '};'), /if \(!caixa\.trocando\) aoSair/);
});

test('cada tela que trabalha sozinha tem um relógio só, que redesenha apenas se algo mudou', () => {
  for (const [fn, chave, marca] of [['mostrarDiretor', 'relogioDiretor', 'dirAssinatura'], ['mostrarEpisodios', 'relogioEpisodios', 'epAssinatura'], ['mostrarEquipe', 'relogioEquipe', 'equipeAssinatura'], ['mostrarRadar', 'relogioRadar', 'radarAssinatura'], ['mostrarLongo', 'relogioLongo', 'longoAssinatura']]) {
    const corpo = pedaco(`async function ${fn}(`, '\n}\n');
    assert.ok(corpo.includes(`clearTimeout(estado.${chave})`), fn);
    // no longo há um segundo: o que espera a mão soltar para redesenhar
    assert.strictEqual(corpo.split(`marcarRelogio('${chave}', ${fn}, `).length, fn === 'mostrarLongo' ? 3 : 2, fn);
    assert.ok(!/setTimeout\([^;]*relogio: true/.test(corpo), `${fn} tem um relógio solto`);
    assert.ok(corpo.includes(`{ relogio: '${chave}', assinatura: '${marca}'`), `${fn} para de tentar quando uma leitura falha`);
    // no longo, antes de voltar, o passo do trabalho ainda troca no lugar
    assert.match(corpo, new RegExp(`if \\(relogio && estado\\.${marca} === assinatura\\) (return;|\\{[^}]*\\breturn;)`), fn);
    assert.ok(corpo.includes('trocarSemPerder(caixa'), fn);
  }
});

test('a Busca trabalhando trava o botão dela em qualquer pauta; roteiro e títulos, só na sua', () => {
  // o núcleo registra a Busca sem a pauta: o botão continuava "Medir", e o clique dava erro
  const ocupado = eval(umaLinha('agenteOcupado'));
  assert.strictEqual(ocupado(['busca'], 'busca', 'p1'), true);
  assert.strictEqual(ocupado(['roteiro:p1'], 'roteiro', 'p1'), true);
  assert.strictEqual(ocupado(['roteiro:p1'], 'roteiro', 'p2'), false);
  assert.strictEqual(ocupado(['leitura'], 'leitura'), true);
  assert.strictEqual(ocupado([], 'busca', 'p1'), false);
});

test('Pautas mostra só as falhas dela: a do Cortes e as de cada vídeo curto ficam em Vídeos curtos', () => {
  const EQUIPE = eval(/const EQUIPE = (\[[\s\S]*?\n\]);/.exec(app)[1]);
  assert.ok(EQUIPE.length === 6);
  const falhas = eval(umaLinha('falhasDaTela'));
  assert.deepStrictEqual(falhas({ leitura: {}, 'roteiro:p1': {}, cortes: {}, 'short:s1': {} }).map(([k]) => k), ['leitura', 'roteiro:p1']);
  assert.deepStrictEqual(falhas(undefined), []);
});

test('o filme do episódio diz a etapa em texto e só revela até onde o trabalho chegou', () => {
  const filme = new Function(`${pedaco('const ETAPAS_EP', '\nestado.')}\n${pedaco('function filmeDoEpisodio', '\n/** Texto longo')}; return filmeDoEpisodio;`)();
  const h = filme({ etapa: 'gravado', capa: 'abc' });
  assert.match(h, /aria-label="Etapa: Gravado"/);
  assert.strictEqual((h.match(/<img/g) || []).length, 3);
  assert.deepStrictEqual([...h.matchAll(/ro-so">([^<]+)</g)].map((m) => m[1]), ['Pauta: feito', 'Roteiro: feito', 'Editado: falta', 'No ar: falta']);
  assert.match(filme({ etapa: 'ideia', capa: null }), /Ainda sem etapa/);
  assert.ok(!filme({ etapa: 'roteiro', capa: null }).includes('<img'));
});

test('toda classe e todo botão das telas do Rolo têm desenho e quem responda', () => {
  const rolo = ler('render/rolo.css');
  const telas = pedaco('// ── o Diretor ──', '// ── Hoje ──') + pedaco('// ── Configurar', '// ── Editar o longo ──') + pedaco('/** O trabalho mudou de estado', '// ── começo ──');
  const classes = new Set([...telas.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)).filter((c) => /^(dt|eo|an|pt|re|cg|lg)(-[a-z]+)*$/.test(c)));
  assert.ok(classes.size > 40, String(classes.size));
  assert.deepStrictEqual([...classes].filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(rolo)), []);
  // um data-* no botão sem ninguém ouvindo é botão mudo
  const nosBotoes = new Set([...telas.matchAll(/<button[^>]*?>/g)].flatMap((m) => [...m[0].matchAll(/ (data-[a-z-]+)/g)].map((x) => x[1])));
  const deApoio = ['data-pauta', 'data-t', 'data-dobra', 'data-ligar', 'data-ep-roteiro']; // o que o botão leva junto, lido pelo dataset
  assert.deepStrictEqual([...nosBotoes].filter((x) => !deApoio.includes(x) && !app.includes(`[${x}]`)), []);
  assert.ok(nosBotoes.size >= 14, String(nosBotoes.size));
});

// ── Referências, Configurar e Editar o longo ──

/** Configurar fora da janela: só o que guarda o andamento, com a ponte e o redesenho de mentira. */
const configurarDeMentira = (api) => {
  const estado = { tela: 'ajustes' };
  const avisos = [];
  const f = new Function('estado', 'api', 'tentar', 'mostrarAjustes', '$', '$$', `${pedaco('estado.cfAndando = {};', '/** "Nome: busca')}; return { andando, conectarGoogle, limparCampos };`);
  const tentar = async (fn) => { try { return await fn(); } catch (e) { avisos.push(e.message); return null; } };
  const campos = {};
  return { estado, avisos, campos, ...f(estado, api, tentar, () => {}, (s) => campos[s] || null, () => []) };
};

test('o que está andando em Configurar trava o botão até terminar, e destrava também quando falha', async () => {
  let solta;
  let vezes = 0;
  const c = configurarDeMentira({});
  const p = c.andando('numeros', () => { vezes++; return new Promise((_r, x) => { solta = x; }); });
  assert.strictEqual(c.estado.cfAndando.numeros, true);
  assert.strictEqual(await c.andando('numeros', () => { vezes++; }), null);
  assert.strictEqual(vezes, 1, 'o segundo clique não pode começar outra vez');
  solta(new Error('sem rede'));
  await p;
  assert.ok(!('numeros' in c.estado.cfAndando));
  assert.deepStrictEqual(c.avisos, ['sem rede']);
});

test('fechar a aba do Google sem autorizar não prende o botão: dá para abrir de novo', async () => {
  const pedidos = [];
  const c = configurarDeMentira({ googleConectar: () => new Promise((r, x) => pedidos.push({ r, x })) });
  c.conectarGoogle(); // a aba foi fechada: esta nunca responde
  const segunda = c.conectarGoogle();
  assert.strictEqual(pedidos.length, 2);
  pedidos[0].x(new Error('o Google devolveu: sem código'));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(c.estado.cfAndando.google, 2, 'a falha da antiga não libera a que ainda espera');
  pedidos[1].r({ conectado: true });
  assert.deepStrictEqual(await segunda, { conectado: true });
  assert.ok(!('google' in c.estado.cfAndando));
});

test('chave guardada sai do campo: o redesenho só segura o que ainda não foi salvo', () => {
  const c = configurarDeMentira({});
  c.campos['#aj-yt'] = { value: 'AIza-de-mentira', defaultValue: '' };
  c.limparCampos('aj-yt', 'nao-existe');
  assert.strictEqual(c.campos['#aj-yt'].value, '');
});

test('Configurar se redesenha sem apagar o que está digitado', () => {
  for (const [fn, marca] of [['mostrarAjustes', 'ajAssinatura'], ['mostrarConfigurar', 'cfAssinatura']]) {
    const corpo = pedaco(`async function ${fn}(`, '\n}\n');
    assert.ok(corpo.includes(`if (relogio && estado.${marca} === assinatura) return;`), fn);
    assert.ok(corpo.includes('trocarSemPerder(caixa'), fn);
  }
});

test('uma leitura que falha não para o relógio: a tela já desenhada tenta de novo e redesenha', () => {
  const marcados = [];
  const estado = { tela: 'episodios', epAssinatura: 'x' };
  const semResposta = [];
  const f = new Function('estado', 'setTimeout', 'clearTimeout', 'telaSemResposta', `${pedaco('function marcarRelogio', '\n/** A tela não abriu')}; return leituraFalhou;`)(estado, (fn, ms) => { marcados.push([fn, ms]); return marcados.length; }, () => {}, (...a) => semResposta.push(a[1]));
  let voltou = null;
  const mostrar = (o) => { voltou = o; };
  const como = { relogio: 'relogioEpisodios', assinatura: 'epAssinatura', ms: 4000 };
  f({ dataset: { pronta: '1' } }, 'Episódios', mostrar, como);
  assert.strictEqual(marcados[0][1], 4000);
  assert.strictEqual(estado.epAssinatura, null, 'com a assinatura velha, a volta não redesenharia');
  marcados[0][0]();
  assert.deepStrictEqual(voltou, { relogio: true });
  voltou = null;
  estado.tela = 'hoje';
  marcados[0][0]();
  assert.strictEqual(voltou, null, 'saiu da tela: o relógio não faz nada');
  // na primeira vez não há o que manter: diz que não abriu, com o "Tentar de novo"
  f({ dataset: {} }, 'Episódios', mostrar, como);
  assert.deepStrictEqual(semResposta, ['Episódios']);
  assert.strictEqual(marcados.length, 1);
  assert.match(pedaco('async function mostrarEpisodios', '\n}\n'), /api\.analises\(\)\)\) \|\| estado\.epAnalises \|\|/);
});

/** O cartão do episódio novo, com o campo, a gravação e o relógio de mentira. */
const cartaoNovo = ({ guardar }) => {
  const campo = { value: '', defaultValue: '', on: {}, addEventListener(k, fn) { this.on[k] = fn; }, focus() { document.activeElement = campo; } };
  const botao = { on: {}, addEventListener(k, fn) { this.on[k] = fn; } };
  const document = { activeElement: campo };
  const naTela = { cartao: true };
  const estado = { epRascunho: true };
  const espera = [];
  const $ = (s) => (s === '#ep-novo' ? botao : s === 'main' ? {} : !naTela.cartao ? null : s === '#ep-rascunho' ? { remove() { naTela.cartao = false; } } : campo);
  const redesenhos = [];
  const mostrarEpisodios = async () => { redesenhos.push(estado.epRascunho); naTela.cartao = estado.epRascunho; };
  const corpo = pedaco('  if (novo) ligarTitulo(novo', "  caixa.querySelectorAll('[data-ep-usar]')");
  new Function('novo', 'ligarTitulo', 'estado', '$', 'document', 'd', 'salvarTitulo', 'redesenhar', 'mostrarEpisodios', 'setTimeout', corpo)(
    campo, (i, aoSair) => { i.sair = aoSair; }, estado, $, document, { proximo: 'V9', lista: [1] },
    async (_ep, titulo, { aoGuardar }) => { if (!(await guardar(titulo))) return false; aoGuardar(); await mostrarEpisodios(); return true; }, mostrarEpisodios, mostrarEpisodios, (fn) => espera.push(fn));
  return { campo, botao, estado, naTela, espera, document, redesenhos };
};
const umaVolta = () => new Promise((r) => setImmediate(r));

test('o título do episódio novo fica na tela até a gravação confirmar', async () => {
  let responde;
  const c = cartaoNovo({ guardar: () => new Promise((r) => { responde = r; }) });
  c.campo.value = 'Pão na chapa';
  const p = c.campo.sair('Pão na chapa', {});
  assert.strictEqual(c.estado.epRascunho, true, 'um redesenho agora ainda precisa mostrar o cartão');
  responde(null);
  await p;
  assert.strictEqual(c.estado.epRascunho, true);
  assert.strictEqual(c.campo.value, 'Pão na chapa');
  const q = c.campo.sair('Pão na chapa', {});
  responde(true);
  await q;
  assert.strictEqual(c.estado.epRascunho, false);
  assert.strictEqual(c.naTela.cartao, false);
});

test('"+ V9" com o título já escrito guarda este e abre o próximo num clique só', async () => {
  let responde;
  const c = cartaoNovo({ guardar: () => new Promise((r) => { responde = r; }) });
  c.campo.value = 'Pão';
  c.campo.sair('Pão', {}); // apertar o botão tira o foco do campo primeiro
  const clique = c.botao.on.click();
  responde(true);
  await clique;
  assert.strictEqual(c.estado.epRascunho, true);
  assert.strictEqual(c.naTela.cartao, true);
  assert.strictEqual(c.document.activeElement, c.campo);
});

test('o cartão vazio só sai depois do clique, e fica se a pessoa voltou ao campo', async () => {
  const c = cartaoNovo({ guardar: async () => true });
  c.document.activeElement = null;
  const p = c.campo.sair('', {});
  await umaVolta();
  assert.strictEqual(c.naTela.cartao, true, 'saiu no mousedown: a lista anda e o clique se perde');
  c.espera.shift()();
  await p;
  assert.strictEqual(c.naTela.cartao, false);
  const e = cartaoNovo({ guardar: async () => true });
  const q = e.campo.sair('', {});
  e.document.activeElement = e.campo;
  e.espera.shift()();
  await q;
  assert.strictEqual(e.naTela.cartao, true);
});

test('duas pastas criadas ao mesmo tempo: cada botão segue o seu trabalho', () => {
  assert.match(app, /estado\.epCriando = new Set\(\);/);
  assert.match(app, /estado\.epCriando\.has\(e\.episodio\) \?/);
  assert.match(app, /JSON\.stringify\(\[d, an[^;]*\[\.\.\.estado\.epCriando\]/);
  assert.doesNotMatch(app, /estado\.epCriando = (ep|null)/);
});

test('agente que termina não é "chegar" no Diretor: a conversa fica onde a leitura estava', () => {
  const pedidos = [];
  const estado = { tela: 'diretor' };
  const f = new Function('estado', 'mostrarDiretor', 'CARREGAR', `return ${umaLinha('redesenharTela')}`)(estado, (o) => pedidos.push(o), { equipe: () => pedidos.push('equipe') });
  f();
  estado.tela = 'equipe';
  f();
  assert.deepStrictEqual(pedidos, [undefined, 'equipe']);
  assert.ok(!pedaco('async function chamarAgente', '\n}\n').includes('CARREGAR'));
});

test('lendo o roteiro, a ficha da pauta fica ao lado; com ele fechado, dentro da folha', () => {
  const estado = {};
  const f = new Function('estado', 'esc', 'icone', 'fonte', 'botaoAgente', 'blocoBusca', `${pedaco('function detalhePauta', '\n\n// ── ajustes')}; return detalhePauta;`)(estado, String, () => '', () => '', () => '', () => '');
  const p = { id: 'p1', pergunta: 'q', por_que_agora: 'x', pergunta_seguinte: 'y', prova: [], broll: [] };
  const c = { roteiros: { p1: { titulo_de_trabalho: 't', cenas: [] } }, titulos: {}, busca: {} };
  const onde = (h) => (h.indexOf('pt-ficha') > h.indexOf('pt-lado') ? 'lado' : 'folha');
  assert.strictEqual(onde(f(c, p)), 'folha');
  estado.roteiroAberto = 'p1';
  const h = f(c, p);
  assert.strictEqual(onde(h), 'lado');
  assert.strictEqual(h.split('pt-ficha').length, 2);
});

test('"Roteiro" de um episódio antigo abre o roteiro dele, não a pauta da semana', () => {
  const estado = {};
  const f = new Function('estado', `${pedaco('function abrirPautaDoEpisodio', '\n}\n')}\n}\n${pedaco('function pautaNaTela', '\n}\n')}\n}\nreturn { abrirPautaDoEpisodio, pautaNaTela };`)(estado);
  const pautas = [{ id: 'n1', episodio: 'V9' }, { id: 'n2', episodio: 'V9' }];
  const c = { pautas: { recomendada: 'n2' }, roteiros: { velha: { episodio: 'V3', cenas: [], pauta: { id: 'velha', episodio: 'V3', pergunta: 'por quê?', prova: [], broll: [] } }, solto: { episodio: 'V2', cenas: [] } } };
  assert.strictEqual(f.pautaNaTela(c, pautas).id, 'n2', 'sem escolha, a recomendada');
  f.abrirPautaDoEpisodio('velha', true);
  const p = f.pautaNaTela(c, pautas);
  assert.deepStrictEqual([p.id, p.episodio, p.pergunta, p.antiga], ['velha', 'V3', 'por quê?', true]);
  assert.strictEqual(estado.roteiroAberto, 'velha', 'já aberto para ler');
  f.abrirPautaDoEpisodio('solto', true);
  assert.strictEqual(f.pautaNaTela(c, pautas).semPauta, true, 'roteiro sem pauta guardada também abre');
  // da semana, que saiu da lista numa rodada nova: volta para a recomendada
  Object.assign(estado, { pautaAberta: 'velha', roteiroDoEpisodio: null });
  assert.strictEqual(f.pautaNaTela(c, pautas).id, 'n2');
  assert.strictEqual(f.pautaNaTela({ roteiros: {} }, []), null);
});

test('a tela de Pautas desenha o roteiro antigo, rola até ele uma vez, e a pauta da semana o solta', async () => {
  const estado = { tela: 'equipe' };
  const c = { rodando: [], pautas: { em: 'x', recomendada: 'n1', lista: [{ id: 'n1', episodio: 'V9' }] }, titulos: {}, roteiros: { velha: { episodio: 'V3', cenas: [], pauta: { id: 'velha', episodio: 'V3' } } } };
  const caixa = { dataset: {} };
  let html = '';
  let rolou = 0;
  const claquete = { dataset: { abrirPauta: 'n1' }, addEventListener: (_e, fn) => { claquete.clicar = fn; } };
  const vazio = () => '';
  const deps = {
    estado, api: { canal: async () => c }, tentar: (fn) => fn(), esc: String, clearTimeout: vazio,
    $: (s) => (s === '.pt-aberta' ? { scrollIntoView: () => { rolou++; } } : caixa), $$: (s) => (s === '[data-abrir-pauta]' ? [claquete] : []),
    trocarSemPerder: (_c, h) => { html = h; }, detalhePauta: (_c, p) => `ABERTA:${p.id};`, falhasDaTela: () => [],
  };
  for (const nome of ['leituraFalhou', 'marcarRelogio', 'faixaDeFalha', 'leituraDaSemana', 'botaoAgente', 'creditosDaEquipe', 'quandoFoi', 'chamarAgente', 'ligarCopiar', 'ligarFalhas']) deps[nome] = vazio;
  const t = new Function(...Object.keys(deps), `${pedaco('async function mostrarEquipe', '/**\n * A pauta que a tela mostra')}\n${pedaco('function pautaNaTela', '\n}\n')}\n}\nreturn { mostrarEquipe, abrirPautaDoEpisodio };`)(...Object.values(deps));
  t.abrirPautaDoEpisodio('velha', true);
  await t.mostrarEquipe();
  assert.match(html, /ABERTA:velha;/);
  await t.mostrarEquipe();
  assert.strictEqual(rolou, 1, 'o redesenho seguinte não puxa a tela');
  claquete.clicar();
  await new Promise(setImmediate);
  assert.match(html, /ABERTA:n1;/);
  assert.strictEqual(estado.roteiroDoEpisodio, null);
  // e o botão do episódio chega nessa função, dizendo que é roteiro
  assert.match(app, /data-ep-pauta="[^`]*?\$\{e\.pautaDoRoteiro \? ' data-ep-roteiro' : ''\}/);
  assert.match(app, /'\[data-ep-pauta\]'[^\n]*abrirPautaDoEpisodio\(b\.dataset\.epPauta, b\.hasAttribute\('data-ep-roteiro'\)\)/);
});

test('o relógio do longo percebe mudança no conteúdo das camadas', () => {
  const assinatura = new Function(`return ${/const assinaturaDoLongo = ([\s\S]*?);/.exec(app)[1]}`)();
  const d = { takes: [], apoios: [], textos: [], camadas: 'antes' };
  assert.notStrictEqual(assinatura([], d), assinatura([], { ...d, camadas: 'depois' }));
});

test('o roteiro sem a pauta guardada se lê inteiro, sem botão de agente que falharia', () => {
  const estado = { roteiroAberto: 'solto' };
  const f = new Function('estado', 'esc', 'icone', 'fonte', 'botaoAgente', 'blocoBusca', 'nomeEpisodio', `${pedaco('function detalhePauta', '\n\n// ── ajustes')}; return detalhePauta;`)(estado, String, () => '', () => '', () => 'AGENTE', () => '', (e) => `Episódio ${e}`);
  const c = { roteiros: { solto: { titulo_de_trabalho: 't', cenas: [{ n: 1, titulo: 'abre', segundos: 5, fala: 'olá' }] } }, titulos: {}, busca: {} };
  const h = f(c, { id: 'solto', episodio: '2', semPauta: true, antiga: true, prova: [], broll: [] });
  assert.match(h, /Episódio 2[\s\S]*olá/);
  assert.ok(!/AGENTE|undefined/.test(h));
  assert.match(f(c, { id: 'solto', episodio: '2', antiga: true, pergunta: 'q', prova: [], broll: [] }), /AGENTE/, 'a pauta guardada com o roteiro os agentes acham: dá para refazer');
});

test('os números da régua nunca encostam um no outro, em nenhum zoom', () => {
  const passo = eval(umaLinha('passoDaRegua'));
  for (let z = 1; z <= 60; z++) assert.ok(passo(z) * z >= 48, `zoom ${z}: um número a cada ${passo(z) * z} px`);
  assert.strictEqual(passo(60), 1);
  assert.strictEqual(passo(2), 30);
});

test('as palavras escolhidas viram um trecho por take, e um novo onde havia buraco', () => {
  const f = new Function(`${pedaco('function trechosDasPalavras', '\nasync function tirarPalavras')}; return trechosDasPalavras;`)();
  const w = (i, de, ate) => ({ dataset: { i: String(i), de: String(de), ate: String(ate) } });
  const takes = [{ id: 'a' }, { id: 'b' }];
  assert.deepStrictEqual(f([w(0, 1, 1.4), w(0, 1.4, 2), w(0, 5, 5.5), w(1, 5.5, 6)], takes), [{ take: 'a', de: 1, ate: 2 }, { take: 'a', de: 5, ate: 5.5 }, { take: 'b', de: 5.5, ate: 6 }]);
});

test('as setas andam entre as palavras, e para cima e para baixo na mais perto da outra linha', () => {
  const f = new Function(`${pedaco('function palavraVizinha', '\n/** Uma parada')}; return palavraVizinha;`)();
  const o = (nome, y, x) => ({ nome, offsetTop: y, offsetLeft: x });
  const t = [o('a', 0, 0), o('b', 0, 60), o('pausa', 4, 120), o('c', 34, 0), o('d', 34, 70), o('e', 68, 0), o('f', 68, 65)];
  const vai = (i, k) => f(t, i, k)?.nome;
  assert.strictEqual(vai(0, 'ArrowRight'), 'b');
  assert.strictEqual(vai(0, 'ArrowLeft'), undefined);
  assert.strictEqual(vai(1, 'ArrowDown'), 'd');
  assert.strictEqual(vai(4, 'ArrowUp'), 'b');
  assert.strictEqual(vai(4, 'ArrowDown'), 'f');
  assert.strictEqual(vai(5, 'ArrowDown'), undefined);
  assert.strictEqual(vai(3, 'End'), 'f');
});

test('cada take tem uma parada só de Tab, mesmo com muitas palavras e pausas', () => {
  const f = new Function('esc', 'mmssLongo', 'virgula', 'MOTIVO_LONGO', 'CORES_TAKE', `${pedaco('function takeLongoHtml', '\n// ── a timeline')}; return takeLongoHtml;`)(String, String, String, { vicio: ['Vícios'] }, 6);
  const palavras = Array.from({ length: 40 }, (_, k) => ({ de: k, ate: k + 1, texto: `p${k}` }));
  const t = { id: 'a', nome: 'a.mp4', camera: 'DJI', segundos: 40, palavras, transcrito: true };
  const cortes = [{ id: 'a@0', take: 'a', motivo: 'pausa', de: 0, ate: 0.4, segundos: 0.4, ligado: true, texto: '' }, { id: 'a@5', take: 'a', motivo: 'vicio', de: 5, ate: 6, segundos: 1, ligado: true, texto: '' }, { id: 'a@9', take: 'a', motivo: 'pausa', de: 9.2, ate: 9.6, segundos: 0.4, ligado: false, texto: '' }];
  const pedacos = [{ take: 'a', de: 0, ate: 10 }];
  for (const linha of [null, [1]]) {
    const h = f(t, 0, { cortes, linha, opcoes: { respiro: 0.2 }, pedacos });
    assert.strictEqual((h.match(/tabindex="0"/g) || []).length, 1);
    const semTab = [...h.matchAll(/<button[^>]*>/g)].filter((m) => !m[0].includes('tabindex'));
    assert.deepStrictEqual(semTab, []);
  }
  assert.strictEqual((f(t, 0, { cortes, linha: [1], opcoes: { respiro: 0.2 }, pedacos }).match(/fora-da-linha/g) || []).length, 30);
});

test('desfazer um corte redesenha: o núcleo responde "desligado" com false, que não é erro', () => {
  assert.match(app, /if \(await tentar\(\(\) => api\.longoAlternar\(\{[^}]*\}\)\) !== null\) mostrarLongo\(\)/);
});

test('a edição muda com o vídeo tocando: o tocador acha o pedaço de agora, mesmo com os ids trocados', () => {
  const pedidos = [];
  const agulha = [];
  const video = { readyState: 4, currentTime: 12, paused: false };
  const estado = { longoT: 9, longoTocando: { pid: 's1', id: 'a' } };
  const f = new Function('estado', 'audioLongo', 'tocarEm', 'moverAgulha', 'avisarNoMonitor', 'avisoDoTake', 'pararLongo', `const fimDaEdicao = ${umaLinha('fimDaEdicao')};\n${pedaco('function acompanharEdicao', '\n// o apoio toca')}; return acompanharEdicao;`)(estado, video, (...a) => pedidos.push(a), (t) => agulha.push(t), () => {}, () => '', () => {});
  const p = (id, take, de, ate, ini) => ({ id, take, de, ate, ini, fim: ini + ate - de });
  // desfazer um corte juntou os dois primeiros: o que era s1 agora é outro lugar
  f({ takes: [], pedacos: [p('s0', 'a', 0, 20, 0), p('s1', 'a', 25, 30, 20)] });
  assert.strictEqual(estado.longoTocando.pid, 's0');
  assert.strictEqual(estado.longoT, 12);
  assert.deepStrictEqual(pedidos, []);
  // o trecho que tocava saiu: segue do mesmo ponto da edição, ainda tocando
  f({ takes: [], pedacos: [p('s0', 'a', 0, 5, 0), p('s1', 'b', 0, 30, 5)] });
  assert.deepStrictEqual(pedidos, [[12, true]]);
  // a edição encurtou: a agulha não fica depois do fim
  estado.longoT = 90;
  f({ takes: [], pedacos: [p('s0', 'b', 0, 5, 0)] });
  assert.ok(estado.longoT < 5);
  // carregando ainda: não troca o "tocar" pedido por um "parado"
  pedidos.length = 0;
  Object.assign(video, { readyState: 0, currentTime: 0 });
  f({ takes: [], pedacos: [p('s0', 'a', 3, 20, 0)] });
  assert.deepStrictEqual(pedidos, []);
});

test('nenhum aviso do longo manda usar um botão que não existe', () => {
  assert.ok(!app.includes('Baixar os brutos'));
  assert.ok(!app.includes('indexa o Drive em Configurar'));
});

test('a base antiga só tem regra de peça que a tela ainda escreve', () => {
  // classe sem uso volta a esconder o que vale e o que não vale
  const base = ler('render/estilo.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const tela = app + html;
  const seletores = [...base.matchAll(/([^{}]+)\{/g)].map((m) => m[1]).filter((s) => !s.includes('@'));
  const classes = new Set(seletores.flatMap((s) => [...s.matchAll(/[.#]([a-z][\w-]*)/g)].map((m) => m[1])));
  assert.ok(classes.size >= 30, String(classes.size));
  // "v-bem" e irmãs são montadas na hora: v-${veredito}
  const sobra = [...classes].filter((c) => !(/^v-/.test(c) ? tela.includes('v-${') : new RegExp(`["'\\s\`]${c}(?![\\w-])`).test(tela)));
  assert.deepStrictEqual(sobra, []);
});

test('toda variável de cor usada nas folhas existe, e nenhuma sobra', () => {
  const definidas = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const usadas = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  const naTag = ['--p']; // a contagem de Configurar escreve na própria tag
  assert.deepStrictEqual([...usadas].filter((v) => !definidas.has(v) && !naTag.includes(v)), []);
  assert.deepStrictEqual([...definidas].filter((v) => !usadas.has(v)), []);
});

test('o tempo nunca mostra 60 segundos', () => {
  const mmss = eval(umaLinha('mmss'));
  assert.deepStrictEqual([119.8, 59.6, 60, 0, 3599.7].map(mmss), ['2:00', '1:00', '1:00', '0:00', '60:00']);
  const relogio = eval(umaLinha('relogio'));
  assert.deepStrictEqual([59.7, 12.2, 119.9].map(relogio), ['1:00', '12', '2:00']);
});

test('toda mexida com id de pedaço leva a lista que a tela mostrava, uma por vez, e redesenha até na recusa', async () => {
  // fora do ajudante, só o "tirar" fala com o canal: ele vai por take e segundo, que não mudam de dono
  assert.strictEqual((app.match(/api\.longoMexer\(/g) || []).length, 2);
  assert.match(app, /op: 'tirar', args: g \}\)/);
  assert.match(app, /api\.longoAprovar\(\{ ep, vista: d\.vista, camadas: d\.camadas \}\)/, 'aprovar só o que está na tela');
  const pedidos = [];
  let responde;
  let desenhos = 0;
  const estado = { tela: 'longo' };
  const api = { longoMexer: (x) => { pedidos.push(x); return new Promise((r, n) => { responde = { r, n }; }); } };
  const f = new Function('estado', 'api', 'tentar', 'mostrarLongo', `${pedaco('async function mexerNaLinha', '\nfunction ligarTimeline')}; return mexerNaLinha;`)(estado, api, async (fn) => { try { return await fn(); } catch { return null; } }, async () => { desenhos++; });
  const d = { ep: 'V3', vista: 'abc' };
  const p = f(d, 'apagar', { id: 's1' });
  f(d, 'apagar', { id: 's1' });
  assert.deepStrictEqual(pedidos, [{ ep: 'V3', op: 'apagar', args: { id: 's1' }, vista: 'abc' }], 'a tecla segurada não manda a mesma mexida duas vezes');
  responde.n(new Error('a edição mudou; tente de novo'));
  await p;
  assert.strictEqual(desenhos, 1, 'recusado: a tela está velha e precisa se atualizar');
  f(d, 'mover', {});
  assert.strictEqual(pedidos.length, 2, 'e a mexida seguinte passa');
});

test('a lista mudou por baixo da proposta: o pedaço escolhido é solto antes de o Delete valer para outro', () => {
  const bloco = pedaco("  const antes = estado.longoDados;\n", '\n  if (!relogio) estado.longoJogarFora');
  const rodar = (antes, d) => { const estado = { longoSel: 's1', longoDados: antes }; let solto = false; new Function('estado', 'd', 'ep', 'document', bloco)(estado, d, 'V3', { activeElement: { matches: () => true, blur: () => { solto = true; } } }); return [estado.longoSel, solto]; };
  assert.deepStrictEqual(rodar({ ep: 'V3', vista: 'a' }, { vista: 'b', linha: null }), [null, true]);
  assert.deepStrictEqual(rodar({ ep: 'V3', vista: 'a' }, { vista: 'a', linha: null }), ['s1', false]);
  const com = (vista, linha, take, de, ate) => ({ ep: 'V3', vista, linha, pedacos: [{ id: 's1', take, de, ate }] });
  assert.deepStrictEqual(rodar(com('a', null, 'x', 0, 9), com('b', [1], 'x', 2, 9)), ['s1', false], 'aparou na tela: continua escolhido');
  assert.deepStrictEqual(rodar(com('a', null, 'x', 0, 9), com('b', [1], 'y', 0, 9)), [null, true], 'virou a lista editada com outro pedaço no lugar');
  assert.deepStrictEqual(rodar(com('a', [1], 'x', 0, 9), com('b', null, 'y', 0, 9)), [null, true], 'voltou à proposta: o id é de novo a posição');
  assert.deepStrictEqual(rodar(com('a', [1], 'x', 0, 9), com('b', [1], 'x', 20, 29)), ['s1', false], 'na lista editada o id é do pedaço, não do lugar');
});

test('a fonte que deu erro carrega de novo, e sair da tela mata o tocar que ainda esperava', () => {
  const ouvintes = [];
  const video = { dataset: {}, classList: { toggle() {} }, readyState: 0, error: null, cargas: 0, tocou: 0, set src(v) { this.url = v; this.cargas++; this.error = null; }, addEventListener(_e, fn) { ouvintes.push(fn); }, play() { this.tocou++; return Promise.resolve(); }, pause() {} };
  const estado = { longoDados: { takes: [{ id: 'a' }], pedacos: [{ id: 's0', take: 'a', de: 0, ate: 9, ini: 0, fim: 9 }] } };
  const corpo = `const fimDaEdicao = ${umaLinha('fimDaEdicao')};\n${pedaco('function pararLongo', '\n// a resolução')}\n${pedaco('const falhasDaFonte', '\nconst avisoDoTake')}; return { tocarEm, pararLongo, errouAFonte };`;
  const { tocarEm, pararLongo, errouAFonte } = new Function('estado', 'audioLongo', 'videoApoio', 'avisarNoMonitor', 'avisoDoTake', 'moverAgulha', corpo)(estado, video, { pause() {} }, () => {}, () => '', () => {});
  tocarEm(1);
  assert.strictEqual(video.cargas, 1);
  const primeira = video.url;
  video.error = { code: 4 }; // o áudio ainda não estava no computador
  errouAFonte(video);
  tocarEm(1);
  assert.strictEqual(video.cargas, 2, 'transcreveu: a mesma fonte agora existe');
  assert.notStrictEqual(video.url, primeira, 'o navegador guarda a falha do endereço: repetir o mesmo não adianta');
  assert.strictEqual(new URL(video.url).pathname, new URL(primeira).pathname);
  tocarEm(2);
  assert.strictEqual(video.cargas, 2, 'sem erro, não recarrega a cada toque');
  pararLongo();
  ouvintes.forEach((fn) => fn());
  assert.strictEqual(video.tocou, 0, 'o som começava já em outra tela');
});

test('a onda do take recém-transcrito é buscada de novo, e só quando há áudio novo', async () => {
  let vezes = 0;
  let resposta = { a: {} };
  const estado = {};
  const f = new Function('estado', 'api', `${pedaco('async function picosDoEpisodio', '\nasync function desenharOndas')}; return picosDoEpisodio;`)(estado, { longoPicos: async () => { vezes++; if (!resposta) throw new Error('x'); return resposta; } });
  const d = (...com) => ({ ep: 'V3', takes: ['a', 'b'].map((id) => ({ id, temAudio: com.includes(id) })) });
  await f(d('a'));
  await f(d('a'));
  assert.strictEqual(vezes, 1);
  resposta = null;
  assert.deepStrictEqual(await f(d('a', 'b')), { a: {} }, 'falhou: a onda que já tinha continua');
  resposta = { a: {}, b: {} };
  assert.ok((await f(d('a', 'b'))).b, 'e tenta de novo no próximo desenho');
  assert.strictEqual(vezes, 3);
  // um áudio que o ffmpeg não lê não refaz a conta a cada clique
  const outro = { ep: 'V4', takes: d('a', 'b').takes };
  resposta = { a: {}, b: null };
  await f(outro);
  await f(outro);
  assert.strictEqual(vezes, 4);
});

test('o fim de um trabalho espera a mão soltar para redesenhar', () => {
  let desenhos = 0;
  const marcados = [];
  const estado = { tela: 'longo', longoAssinatura: 'x' };
  let ocupada = true;
  const mostrar = () => { desenhos++; };
  const f = new Function('estado', 'maoOcupada', 'mostrarLongo', 'marcarRelogio', `${pedaco('function redesenharLongo', '\n/** Um trabalho demorado')}; return redesenharLongo;`)(estado, () => ocupada, mostrar, (...a) => marcados.push(a));
  f();
  assert.strictEqual(desenhos, 0);
  assert.deepStrictEqual(marcados, [['relogioLongo', mostrar, 1000]]);
  assert.strictEqual(estado.longoAssinatura, null);
  ocupada = false;
  f();
  assert.strictEqual(desenhos, 1);
});

test('o apoio com arquivo quebrado desiste depois de três falhas, e a tecla segurada vale uma vez', () => {
  const v = { dataset: {}, error: null, cargas: 0, paused: true, hidden: true, set src(_v) { this.cargas++; this.novo = true; }, addEventListener(e, fn) { if (e === 'error') this.errou = fn; }, pause() {} };
  const f = new Function('estado', 'videoApoio', 'audioLongo', 'errouAFonte', 'comTentativa', `const FOLGA = 0.02; ${pedaco('let falhasDoApoio', '\nvideoApoio.hidden')}; ${pedaco('function mostrarApoio', '\n// o acabamento')}; return mostrarApoio;`)({ longoDados: { apoios: [{ ini: 0, fim: 9, de: 0, temLeve: true, fonte: { id: 'x' } }] } }, v, { paused: true }, () => {}, (x) => x);
  const passar = () => { for (let i = 0; i < 20; i++) { f(1); if (v.novo) { v.novo = false; v.error = { code: 4 }; v.errou(); } } };
  passar();
  assert.strictEqual(v.cargas, 3);
  f(20); // saiu do trecho
  passar();
  assert.strictEqual(v.cargas, 6, 'voltar ao trecho tenta de novo: o arquivo pode ter sido refeito');
  const teclas = pedaco('// as teclas da timeline', '\n// ── começo');
  assert.match(teclas, /if \(!e\.repeat\) lamina\(d\)/);
  assert.match(teclas, /if \(e\.repeat\) return;\s*if \(palavras\.length\)/);
});

// ── o que muda de pessoa para pessoa ──

test('Configurar tem texto, número e lugar na tira para cada passo do núcleo', () => {
  const { PASSOS } = require('../src/core/configurar');
  const textos = new Function(`${pedaco('const PASSO_TEXTO', '\nasync function mostrarConfigurar')}; return PASSO_TEXTO;`)();
  assert.deepStrictEqual(Object.keys(textos), PASSOS.map((p) => p.id));
  PASSOS.slice(0, -1).forEach((p, i) => assert.strictEqual(textos[p.id].sobre, `Passo ${i + 1}${p.opcional ? ' · opcional' : ''}`));
  assert.ok(ler('render/rolo.css').includes(`.cg-marcos { display: grid; grid-template-columns: repeat(${PASSOS.length}, 1fr)`));
  const passos = pedaco('async function mostrarConfigurar', '\n}\n');
  for (const p of PASSOS) assert.ok(new RegExp(`\\b${p.id}: \\(\\) =>`).test(passos), `o passo ${p.id} não tem o que fazer`);
});

test('todo campo do perfil se preenche nos Ajustes', () => {
  // as sementes das hashtags são da linha de comando (GUIA-DA-IA.md, passo 8)
  const campos = Object.keys(require('../src/core/perfil').VAZIO).filter((k) => k !== 'sementes');
  const form = pedaco('<section class="cg-perfil">', '</section>');
  const naTela = [...form.matchAll(/\$\{(?:doPerfil|cor)\('(\w+)'/g)].map((m) => m[1]).concat(form.includes('id="pf-nichos"') ? 'nichos' : []);
  assert.deepStrictEqual([...naTela].sort(), [...campos].sort());
});

test('os nichos digitados, um por linha, chegam ao perfil como o núcleo espera', () => {
  const ler2 = new Function(`${pedaco('const nichosDoTexto', '\n/**')}; return nichosDoTexto;`)();
  const lidos = ler2('Pães: pão caseiro, fermento natural | sourdough\n\nBolos: bolo de cenoura\nsem dois-pontos');
  assert.deepStrictEqual(lidos.map((n) => n.nome), ['Pães', 'Bolos', 'sem dois-pontos']);
  const { nichos } = require('../src/core/perfil').definir({}, { nichos: lidos.slice(0, 2) });
  assert.deepStrictEqual(nichos, [{ id: 'paes', nome: 'Pães', buscas: ['pão caseiro', 'fermento natural'], fora: ['sourdough'] }, { id: 'bolos', nome: 'Bolos', buscas: ['bolo de cenoura'], fora: [] }]);
});

test('Hoje cumprimenta quem está no perfil, e só fala de postagem com calendário', () => {
  const hoje = pedaco('async function mostrarHoje', '\n}\n');
  const ola = new Function('h', 'saudacao', 'esc', `return \`${/<h1>(\$\{saudacao\(\)\}.*?) <span>/.exec(hoje)[1]}\`;`);
  assert.strictEqual(ola({ criador: 'Nina Prado' }, () => 'Bom dia', (x) => x), 'Bom dia, Nina.');
  assert.strictEqual(ola({ criador: '' }, () => 'Bom dia', (x) => x), 'Bom dia.');
  assert.match(hoje, /\$\{h\.temCalendario \? `<div class="hj-postar">/);
});

test('a gravação aparece pela pasta do episódio, tenha a pasta-mãe o nome que tiver', () => {
  const tirar = new RegExp(/pasta\.replace\(\/(.*?)\/i, ''\)/.exec(app)[1], 'i');
  assert.deepStrictEqual(['Youtube / 3. Broa', '4. YouTube / 3. Broa', 'Meu YouTube', 'Extras / 1. Forno'].map((p) => p.replace(tirar, '')), ['3. Broa', '3. Broa', '', 'Extras / 1. Forno']);
});

test('trocar a raiz do Drive no meio de uma leitura não grava a leitura antiga', async () => {
  const fonte = ler('shorts-ipc.js');
  for (const canal of ['drivePastasEscolher', 'canalOlho']) {
    const corpo = new RegExp(`ipcMain\\.handle\\('${canal}', (async [\\s\\S]*?\\n\\})\\);`).exec(fonte)[1];
    const rodar = async (trocar) => {
      let raiz = 'a';
      const salvas = [];
      const store = { carregar: () => ({ canalDrive: { pastaId: raiz } }), salvar: (b) => salvas.push(b), diretorioDados: () => '' };
      const material = { daVez: () => [{}], escolherPastas: () => {}, olhar: async () => ({ novas: 0 }), atualizar: async () => { if (trocar) raiz = 'b'; } };
      const fn = new Function('store', 'material', `let olhoRodando = null; return ${corpo};`)(store, material);
      let falha = null;
      try { await fn(null, { ids: ['x'] }); } catch (e) { falha = e.message; }
      return { falha, salvas: salvas.length };
    };
    const trocou = await rodar(true);
    assert.match(trocou.falha, /a pasta do Drive mudou/, canal);
    assert.equal(trocou.salvas, 0, canal);
    const normal = await rodar(false);
    assert.equal(normal.falha, null, canal);
    assert.ok(normal.salvas > 0, canal);
  }
});

test('trocar a pasta do canal volta a escolha de pastas ao começo, e a raiz sem pastas diz o que fazer', () => {
  const trocas = app.split('\n').map((l, i, t) => (l.includes('api.drivePasta({') ? l + t[i + 1] : '')).filter(Boolean);
  assert.equal(trocas.length, 2);
  for (const t of trocas) assert.match(t, /estado\.pastasTrilha = \[\]/);
  assert.match(app, /trilha\.length \? 'Não há pastas aqui dentro\.' : 'O app lê vídeos dentro de pastas\./);
});

test('aviso do canal considera os valores enviados mesmo se a tela mudar durante a gravação', async () => {
  const linha = app.split('\n').find((l) => l.includes("if (o === 'canal') { const campos"));
  let campos = { 'cf-canal': { value: 'Canal' }, 'cf-criador': { value: '' }, 'cf-assunto': { value: 'Vídeos' } };
  let aviso;
  const api = { perfilDefinir: async () => { campos = {}; return true; } };
  const executar = new Function('api', '$', 'tentar', 'depois', 'erro', `return async () => { const o = 'canal'; ${linha} };`);
  await executar(api, (seletor) => campos[seletor.slice(1)], (fn) => fn(), () => {}, (texto) => { aviso = texto; })();
  assert.equal(aviso, 'Guardado. Falta: quem grava.');
});
