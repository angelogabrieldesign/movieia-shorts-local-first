'use strict';

/**
 * Os Shorts. Sem Remotion, sem vídeo, sem claude: extração, detecção e render são falsos. O que se
 * protege é a REGRA de que dado pessoal nunca é entregue: o que o agente vê antes vira censura; o que
 * aparece depois do render volta a ser censurado; três rodadas sem limpar = "revisar", sem arquivo. E:
 * o texto lido pelo agente não é guardado; não se gera sem aprovar; proposta que aponta take
 * inexistente ou trecho fora não passa.
 */

require('./motor-falso');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shorts = require('../src/core/shorts');

function projetoFalso() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules', '@remotion', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'), '');
  fs.mkdirSync(path.join(dir, 'public', 'takes'), { recursive: true });
  return dir;
}

const CAT = [{ id: 'v1', pasta: '4. YouTube / 3.', nome: 'IMG_1.MOV', segundos: 12, vertical: true, tipo: 'video' }];
function baseCom(dir, temDados = true) {
  return {
    projetoRemotion: dir, canal: {},
    canalDrive: { indice: { itens: CAT }, descricoes: { v1: { descricao: 'abrindo etiqueta da loja', tipo: 'pedido', temDados } } },
  };
}
const PROPOSTA = { formato: 'Letreiros', take: 'v1', inicio: 0, fim: 6, gancho: 'Chegou pedido', textos: [{ de: 2, ate: 4, texto: 'Etiqueta pronta' }], cta: 'Se deu certo? Tá no perfil', legenda: false, censurar: ['etiqueta'], por_que: '.' };

const extrairFalso = async (_b, _v, tempos) => tempos.map((t) => ({ t, arquivo: `q-${t}` }));
const renderFalso = async (_props, saida) => fs.writeFileSync(saida, 'mp4');
const trechoFalso = async ({ destino }) => fs.writeFileSync(destino, 'trecho');
const semMedir = async () => 0;
const caixa = { o_que: 'nome', x: 40, y: 30, w: 10, h: 5 };

test('proposta: take precisa existir, trecho dentro do take, take com dado precisa de "censurar"', () => {
  assert.deepEqual(shorts.validarProposta(PROPOSTA, baseCom('/x').canalDrive.indice.itens.map((i) => ({ ...i, temDados: false }))), []);
  const cat = [{ ...CAT[0], temDados: true }];
  assert.match(shorts.validarProposta({ ...PROPOSTA, take: 'nada' }, cat).join(), /não é um vídeo do material/);
  assert.match(shorts.validarProposta({ ...PROPOSTA, fim: 20 }, cat).join(), /o take tem 12 s/);
  assert.match(shorts.validarProposta({ ...PROPOSTA, censurar: [] }, cat).join(), /não tem linha do tempo/);
  // com linha do tempo: o trecho com dado é recusado; o trecho limpo passa
  const comTempo = [{ ...CAT[0], temDados: true, momentos: [{ de: 0, ate: 5, temDados: false }, { de: 5, ate: 12, temDados: true }] }];
  assert.match(shorts.validarProposta({ ...PROPOSTA, inicio: 3, fim: 9 }, comTempo).join(), /cruza momento com dado pessoal \(5–12 s\)/);
  assert.deepEqual(shorts.validarProposta({ ...PROPOSTA, inicio: 0, fim: 5, textos: [] }, comTempo), []);
  assert.match(shorts.validarProposta({ ...PROPOSTA, textos: [{ de: 5, ate: 9, texto: 'x' }] }, cat).join(), /segundos do trecho/);
});

// um Short que para aos 36 s de um momento de 27–43 s deixa o fim da cena de fora
test('proposta: o Short não termina no meio de um momento do take', () => {
  const cat = [{ ...CAT[0], segundos: 43, temDados: false, momentos: [{ de: 0, ate: 9 }, { de: 10, ate: 26 }, { de: 27, ate: 43, o_que: 'ela volta a falar para a câmera' }] }];
  const p = { ...PROPOSTA, inicio: 0, fim: 36, textos: [] };
  assert.match(shorts.validarProposta(p, cat).join(), /corta no meio do momento 27–43 s.*Termine em 43 s ou até 27 s/);
  assert.deepEqual(shorts.validarProposta({ ...p, fim: 43 }, cat), [], 'até o fim do momento');
  assert.deepEqual(shorts.validarProposta({ ...p, fim: 26.5 }, cat), [], 'antes de o momento começar');
  assert.deepEqual(shorts.validarProposta({ ...p, fim: 42 }, cat), [], 'a folga do segundo redondo do Olho');
});

test('não gera sem o texto aprovado', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  await assert.rejects(shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn: async () => [], renderFn: renderFalso }), /aprove o texto/);
});

test('o que o agente vê ANTES vira censura, com margem e no tempo do trecho', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [{ ...PROPOSTA, inicio: 2, fim: 8 }]);
  shorts.aprovar(b, sh.id);
  let chamada = 0;
  // o arquivo é só o TRECHO (começa no 0): o segundo 3 do take é o segundo 1 do arquivo
  const detectarFn = async (quadros) => (chamada++ === 0 ? quadros.map((q) => ({ t: q.t, dados: q.t === 1 ? [caixa] : [] })) : quadros.map((q) => ({ t: q.t, dados: [] })));
  const r = await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn, renderFn: renderFalso });
  assert.equal(r.estado, 'pronto');
  assert.equal(r.censuras.length, 1);
  const c = r.censuras[0];
  assert.deepEqual([c.de, c.ate], [0.5, 1.5], 'quadro no 1 s do trecho, meio passo para cada lado');
  assert.ok(fs.existsSync(path.join(dir, 'public', 'takes', 'IMG_1-2-8.mp4')), 'o trecho do take (2–8 s) é o arquivo usado');
  assert.deepEqual(c.pontos[0], { t: 0.5, x: 36, y: 26, w: 18, h: 13 });
  assert.ok(fs.existsSync(r.arquivo));
});

test('dado que aparece DEPOIS do render é censurado e renderiza de novo', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.aprovar(b, sh.id);
  let chamada = 0;
  const detectarFn = async (quadros) => {
    chamada++;
    // 1: antes (limpo) · 2: depois da rodada 1 (achou) · 3: depois da rodada 2 (limpo)
    return quadros.map((q) => ({ t: q.t, dados: chamada === 2 && q.t === 1.25 ? [caixa] : [] }));
  };
  const r = await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn, renderFn: renderFalso });
  assert.equal(r.estado, 'pronto');
  assert.equal(r.rodadas, 2);
  assert.equal(r.censuras.length, 1);
});

test('três rodadas e ainda sobra dado: NÃO entrega', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.aprovar(b, sh.id);
  // a cada conferência o dado aparece num lugar NOVO, fora das caixas já postas (o pacote se mexe)
  let chamada = 0;
  const detectarFn = async (quadros) => {
    chamada++;
    return quadros.map((q) => ({ t: q.t, dados: [{ ...caixa, x: 5 + 22 * chamada }] }));
  };
  const r = await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn, renderFn: renderFalso });
  assert.equal(r.estado, 'revisar');
  assert.equal(r.arquivo, null);
  assert.ok(!fs.existsSync(path.join(dir, 'out', `${sh.id}.mp4`)), 'o MP4 com dado é apagado');
});

test('o que o agente leu não é guardado: só categoria e caixa', async () => {
  const lido = { o_que: 'nome: Maria Sigilo, Rua X 123', x: 1, y: 1, w: 1, h: 1 };
  const chamar = async () => ({ ok: true, texto: '```json\n' + JSON.stringify({ quadros: [{ t: 1, dados: [lido] }] }) + '\n```' });
  const r = await shorts.detectar([{ t: 1, arquivo: '/x.jpg' }], '/tmp', { bin: '/falso', chamar });
  assert.deepEqual(Object.keys(r[0].dados[0]).sort(), ['h', 'o_que', 'w', 'x', 'y']);
  assert.equal(r[0].dados[0].o_que, 'nome', 'só a categoria — o nome lido some');
  assert.equal(shorts.categoria('algo estranho que ele leu'), 'dado');
});

test('quadro sem resposta do agente é falha, não "limpo"', async () => {
  const chamar = async () => ({ ok: true, texto: '```json\n{"quadros":[]}\n```' });
  await assert.rejects(shorts.detectar([{ t: 1, arquivo: '/x.jpg' }], '/tmp', { bin: '/falso', chamar }), /não respondeu o quadro/);
});

test('editar o texto de um Short pronto volta para aprovado (texto novo = Short novo)', () => {
  const b = baseCom('/x');
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  sh.estado = 'pronto';
  shorts.editar(b, sh.id, { gancho: 'Outro gancho', textos: [{ de: 1, ate: 2, texto: '  ' }] });
  assert.equal(sh.estado, 'aprovado');
  assert.equal(sh.gancho, 'Outro gancho');
  assert.deepEqual(sh.textos, [], 'letreiro vazio sai');
});

test('achado dentro de uma censura ativa já está borrado: não segura a entrega', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.aprovar(b, sh.id);
  let chamada = 0;
  const detectarFn = async (quadros) => {
    chamada++;
    // antes: dado aos 2 s · depois: o detector acusa a MESMA área (agora borrada)
    return quadros.map((q) => ({ t: q.t, dados: (chamada === 1 && q.t === 2) || (chamada > 1 && q.t === 2.25) ? [caixa] : [] }));
  };
  const r = await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn, renderFn: renderFalso });
  assert.equal(r.estado, 'pronto');
  assert.equal(r.rodadas, 1);
});

test('jaCoberto: dentro conta, fora ou fora do tempo não', () => {
  const c = [{ de: 1, ate: 2, pontos: [{ t: 1, x: 30, y: 20, w: 30, h: 20 }] }];
  assert.equal(shorts.jaCoberto({ x: 35, y: 25, w: 10, h: 5 }, 1.5, c), true);
  assert.equal(shorts.jaCoberto({ x: 70, y: 25, w: 10, h: 5 }, 1.5, c), false);
  assert.equal(shorts.jaCoberto({ x: 35, y: 25, w: 10, h: 5 }, 3, c), false);
});

test('o trecho do Drive é trazido uma vez só', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.aprovar(b, sh.id);
  let trazidos = 0;
  const trechoFn = async ({ destino }) => { trazidos++; fs.writeFileSync(destino, 't'); };
  const op = { duracaoFn: semMedir, trechoFn, extrairFn: extrairFalso, detectarFn: async (q) => q.map((x) => ({ t: x.t, dados: [] })), renderFn: renderFalso };
  await shorts.gerar(b, sh.id, op);
  await shorts.gerar(b, sh.id, op);
  assert.equal(trazidos, 1);
});

test('a conferência nunca pede quadro no segundo exato do fim, mas confere perto dele', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]); // trecho de 6 s
  shorts.aprovar(b, sh.id);
  const pedidos = [];
  const extrairFn = async (_b, _v, tempos) => { pedidos.push(...tempos); return tempos.map((t) => ({ t, arquivo: 'q' })); };
  await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn, detectarFn: async (q) => q.map((x) => ({ t: x.t, dados: [] })), renderFn: renderFalso });
  assert.ok(Math.max(...pedidos) < 6, 'nenhum quadro no 6,0 s');
  assert.ok(pedidos.includes(5.85), 'o fim é conferido');
});

test('a duração real do trecho manda quando é menor que a pedida', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]); // pedido: 6 s
  shorts.aprovar(b, sh.id);
  // o corte vai até o FIM do take, que o Drive diz ter 6 s e tem 5,4 (só no fim do take a diferença é o
  // take; no meio, é download cortado)
  b.canalDrive.indice.itens = [{ ...CAT[0], segundos: 6 }];
  const pedidos = [];
  let props;
  const extrairFn = async (_b, _v, tempos) => { pedidos.push(...tempos); return tempos.map((t) => ({ t, arquivo: 'q' })); };
  await shorts.gerar(b, sh.id, { duracaoFn: async () => 5.4, trechoFn: trechoFalso, extrairFn, detectarFn: async (q) => q.map((x) => ({ t: x.t, dados: [] })), renderFn: async (p, saida) => { props = p; fs.writeFileSync(saida, 'x'); } });
  assert.ok(Math.max(...pedidos) <= 5.25, 'nenhum quadro depois do fim real');
  assert.equal(props.fim, 5.4);
});

test('Short não vende: CTA de venda é recusado na proposta e na aprovação', () => {
  for (const cta of ['Adquira o seu pelo link do perfil', 'Compre já', 'Encomende o seu', 'Por R$ 22,22']) assert.equal(shorts.ctaVende(cta), true, cta);
  for (const cta of ['Se deu certo? Tá no perfil', 'A parte 2 tá no canal', 'Descobre quanto sobrou no perfil']) assert.equal(shorts.ctaVende(cta), false, cta);
  const cat = [{ ...CAT[0], temDados: false }];
  assert.match(shorts.validarProposta({ ...PROPOSTA, cta: 'Adquira o seu pelo link do perfil' }, cat).join(), /vídeo curto não vende/);
  const b = baseCom('/x', false);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.editar(b, sh.id, { cta: 'Compre pelo link da bio' });
  assert.throws(() => shorts.aprovar(b, sh.id), /não vende/);
});

// ── texto fora do rosto, editar depois de pronto, e aprender com o aprovado ──

test('texto em cima do rosto: só UM de impacto por Short, e curto', () => {
  const com = (textos) => shorts.validarProposta({ ...PROPOSTA, textos }, shorts.catalogo(baseCom('x', false))).join();
  assert.equal(com([{ de: 1, ate: 3, texto: '4 vendas', impacto: true }, { de: 3, ate: 5, texto: 'em menos de um mês' }]), '');
  assert.match(com([{ de: 1, ate: 3, texto: 'a', impacto: true }, { de: 3, ate: 5, texto: 'b', impacto: true }]), /só UM letreiro pode ser de impacto/);
  assert.match(com([{ de: 1, ate: 3, texto: 'uma frase inteira que não é impacto nenhum', impacto: true }]), /até 24 caracteres/);
});

test('editar depois de pronto: guarda, volta para exportar, e recusa sem deixar pela metade', () => {
  const b = baseCom('x', false);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  assert.deepEqual(sh.original, { gancho: 'Chegou pedido', textos: [{ de: 2, ate: 4, texto: 'Etiqueta pronta' }], cta: PROPOSTA.cta, inicio: 0, fim: 6 });
  sh.estado = 'pronto';
  // salvar sem mudar nada (o que a tela manda quando a pessoa só clica em Salvar) mantém o Short pronto
  shorts.editar(b, sh.id, { gancho: sh.gancho, cta: sh.cta, textos: sh.textos.map((t) => ({ ...t, impacto: false })), inicio: String(sh.inicio), fim: String(sh.fim) });
  assert.equal(sh.estado, 'pronto');
  shorts.editar(b, sh.id, { gancho: 'Chegou o primeiro pedido', textos: [{ de: 1, ate: 3, texto: '4 vendas', impacto: true }], inicio: 1, fim: 6 });
  assert.equal(sh.estado, 'aprovado', 'texto novo = exportar de novo');
  assert.deepEqual(sh.textos, [{ de: 1, ate: 3, texto: '4 vendas', impacto: true }]);
  assert.equal(sh.inicio, 1);
  assert.equal(sh.original.gancho, 'Chegou pedido', 'o original do agente não muda');
  // letreiro depois do fim do corte, corte curto demais, dois de impacto: recusa e NADA muda
  const antes = JSON.stringify(sh);
  assert.throws(() => shorts.editar(b, sh.id, { textos: [{ de: 4, ate: 9, texto: 'x' }] }), /letreiro 1/);
  assert.throws(() => shorts.editar(b, sh.id, { inicio: 3, fim: 6 }), /5 s a 3 min/);
  assert.throws(() => shorts.editar(b, sh.id, { textos: [{ de: 0, ate: 1, texto: 'a', impacto: true }, { de: 1, ate: 2, texto: 'b', impacto: true }] }), /só UM/);
  assert.equal(JSON.stringify(sh), antes);
});

test('aprovado ensina: o Cortes recebe o original, o final e o que mudou', () => {
  const b = baseCom('x', false);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.editar(b, sh.id, { gancho: 'Chegou o primeiro pedido', textos: [], fim: 5.5 });
  assert.equal(shorts.aprendizado(b).length, 0, 'editar e exportar ainda não é aprovar');
  shorts.registrarAprovado(b, sh, { episodio: 'V3', em: '2026-10-07T10:00' });
  shorts.registrarAprovado(b, sh, { episodio: 'V3', em: '2026-10-07T11:00' });
  const [a] = shorts.aprendizado(b);
  assert.equal(b.canal.shortsAprovados.length, 1, 'reenviar o mesmo Short troca, não duplica');
  assert.equal(a.final.gancho, 'Chegou o primeiro pedido');
  assert.equal(a.original.gancho, 'Chegou pedido');
  assert.deepEqual(a.mudou, ['gancho reescrito: "Chegou pedido" → "Chegou o primeiro pedido"', 'letreiros: 1 → 0', 'corte encurtado em 0.5 s']);
  assert.deepEqual(shorts.mudancas(sh.original, sh.original), ['aprovado como você propôs']);
});

// ── reprovar com o motivo, e a estrutura cobrada do agente ──

const canal = require('../src/core/canal');
const BOA = { ...PROPOSTA, inicio: 0, fim: 20, tipo_gancho: 'pergunta aberta', virada: { segundo: 12, o_que: 'a pessoa mostra a gaveta dentro do banco' }, textos: [{ de: 2, ate: 4, texto: 'Etiqueta pronta' }] };
const CATALOGO = [{ id: 'v1', nome: 'IMG_1.MOV', segundos: 60, temDados: false, momentos: [] }];

test('proposta sem estrutura é recusada: curta demais, sem tipo de gancho, sem virada, virada cedo', () => {
  const v = (mexe) => shorts.falhasDeEstrutura({ ...BOA, ...mexe }).join(' | ');
  assert.equal(v({}), '');
  assert.match(v({ fim: 10, virada: { segundo: 6, o_que: 'mostra a gaveta' } }), /10 s é curto demais.*pelo menos 15 s/);
  assert.match(v({ tipo_gancho: 'frase legal' }), /"tipo_gancho" é um de/);
  assert.match(v({ virada: undefined }), /falta a "virada"/);
  assert.match(v({ virada: { segundo: 12, o_que: 'ok' } }), /falta a "virada"/, 'virada de enfeite não vale');
  assert.match(v({ virada: { segundo: 3, o_que: 'mostra a gaveta dentro' } }), /entrega cedo demais/);
  assert.match(v({ virada: { segundo: 25, o_que: 'mostra a gaveta dentro' } }), /DENTRO do vídeo curto/);
});

test('o Cortes: vários Shorts com o MESMO tipo de gancho, ou o trecho que já foi reprovado, não passam', () => {
  const e = { catalogo: CATALOGO, reprovadosCrus: [] };
  const outro = { ...BOA, inicio: 30, fim: 50, tipo_gancho: 'contradição' };
  assert.deepEqual(canal.VALIDAR.cortes({ shorts: [BOA, outro] }, e), []);
  assert.match(canal.VALIDAR.cortes({ shorts: [BOA, { ...outro, tipo_gancho: 'pergunta aberta' }] }, e).join(), /tipos de gancho DIFERENTES/);
  // a estrutura é cobrada do agente: curto e sem virada não passa pelo Cortes
  assert.match(canal.VALIDAR.cortes({ shorts: [{ ...BOA, fim: 9, virada: undefined }] }, e).join(' | '), /curto demais.*falta a "virada"/);
  const reprovado = [{ take: 'IMG_1.MOV', inicio: 0.5, fim: 20.4, motivos: ['corte fraco'], texto: '' }];
  assert.match(canal.VALIDAR.cortes({ shorts: [BOA] }, { ...e, reprovadosCrus: reprovado }).join(), /JÁ REPROVOU esse mesmo trecho.*corte fraco/);
  assert.deepEqual(canal.VALIDAR.cortes({ shorts: [outro] }, { ...e, reprovadosCrus: reprovado }), [], 'outro momento do mesmo take pode');
});

test('reprovar: exige o motivo, tira da lista, e o Cortes passa a receber o que foi e por quê', async () => {
  const b = baseCom('x', false);
  b.canalDrive.indice.itens[0].segundos = 60;
  const [sh] = shorts.guardarPropostas(b, [BOA]);
  assert.equal(sh.tipoGancho, 'pergunta aberta');
  assert.deepEqual(sh.virada, { segundo: 12, oQue: 'a pessoa mostra a gaveta dentro do banco' });
  assert.throws(() => shorts.reprovar(b, sh.id, { motivos: [], texto: ' ' }), /diga o motivo/);
  assert.throws(() => shorts.reprovar(b, sh.id, { motivos: ['porque sim'] }), /diga o motivo/, 'motivo fora da lista não conta sozinho');
  assert.ok(b.canal.shorts[sh.id], 'recusa não apaga nada');
  shorts.reprovar(b, sh.id, { motivos: ['sem gancho', 'curto demais', 'sem gancho'], texto: 'não tem nenhum hook', episodio: 'V3' });
  assert.equal(b.canal.shorts[sh.id], undefined);
  assert.deepEqual(shorts.reprovados(b), [{ episodio: 'V3', duracao: 20, trecho: 'IMG_1.MOV 0–20 s', gancho: 'Chegou pedido', letreiros: ['Etiqueta pronta'], motivo: 'sem gancho · curto demais · não tem nenhum hook' }]);
  // na próxima rodada o agente recebe isso, e o mesmo trecho é recusado em código
  let stdin;
  const resposta = '```json\n' + JSON.stringify({ shorts: [BOA] }) + '\n```';
  const r = await canal.rodar(b, 'cortes', { bin: '/falso', chamar: async (x) => { stdin = x.stdin; return { ok: true, texto: resposta }; } });
  assert.match(stdin, /Os Shorts que a pessoa do canal REPROVOU, e por quê/);
  assert.match(stdin, /não tem nenhum hook/);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /JÁ REPROVOU esse mesmo trecho/);
});

// ── refazer um Short reprovado só pela exportação ──
test('refazer: o mesmo Short volta já aprovado, uma vez só, e não vira lição para o Cortes', async () => {
  const b = baseCom('x', false);
  b.canalDrive.indice.itens[0].segundos = 60;
  const [sh] = shorts.guardarPropostas(b, [{ ...BOA, legenda: true }]);
  shorts.editar(b, sh.id, { gancho: 'Olha a reação dela' });
  shorts.reprovar(b, sh.id, { motivos: ['censura errada'], texto: 'celular pode mostrar' });
  const novo = shorts.refazer(b, sh.id);
  assert.notEqual(novo.id, sh.id);
  assert.equal(novo.estado, 'aprovado', 'já aprovado: falta só exportar');
  assert.deepEqual([novo.take, novo.inicio, novo.fim, novo.gancho, novo.textos, novo.cta, novo.legenda], [sh.take, sh.inicio, sh.fim, 'Olha a reação dela', sh.textos, sh.cta, true]);
  assert.equal(novo.original.gancho, 'Chegou pedido', 'o original segue sendo o que o agente propôs');
  assert.equal(novo.refeitoDe, sh.id);
  assert.throws(() => shorts.refazer(b, sh.id), /já foi refeito/);
  assert.deepEqual(shorts.reprovados(b), [], 'gostou do corte: o Cortes não aprende a evitá-lo');
  // reprovado antigo só tem o nome do take: o id sai do catálogo
  b.canal.shortsReprovados.push({ id: 'velho', take: 'IMG_1.MOV', formato: 'Corte', inicio: 0, fim: 20, gancho: 'g', textos: [], cta: 'c', motivos: [], texto: 'censura' });
  const v = shorts.refazer(b, 'velho');
  assert.deepEqual([v.take.id, v.legenda], ['v1', true]);
  assert.throws(() => shorts.refazer(b, 'nada'), /não achei/);
});

test('tela de celular é vista mas não censurada; nome numa notificação continua sendo', async () => {
  // o agente chama o celular de "tela com dados"
  const caixas = ['tela de celular', 'tela com dados', 'celular', 'nome na tela', 'pedido'].map((o_que) => ({ o_que, x: 10, y: 10, w: 30, h: 50 }));
  const resposta = { quadros: [{ t: 1, dados: caixas }] };
  const r = await shorts.detectar([{ t: 1, arquivo: 'q' }], os.tmpdir(), { bin: '/falso', chamar: async () => ({ ok: true, texto: '```json\n' + JSON.stringify(resposta) + '\n```' }) });
  assert.deepEqual(r[0].dados.map((d) => d.o_que), ['nome', 'pedido']);
});

// a conferência depois do render pode ler um nome na legenda e censurar a própria legenda
test('depois do render, o texto que o app escreveu não é censurado; o resto do quadro é', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [{ ...PROPOSTA, legenda: true }]);
  shorts.aprovar(b, sh.id);
  fs.writeFileSync(path.join(dir, 'public', 'takes', 'IMG_1-0-6.json'), '[]'); // a legenda já feita: sem whisper no teste
  const naLegenda = { o_que: 'nome', x: 42, y: 78, w: 17, h: 6 };
  let chamada = 0;
  const detectarFn = async (quadros) => (chamada++ === 0 ? quadros.map((q) => ({ t: q.t, dados: [] })) : quadros.map((q) => ({ t: q.t, dados: q.t === 1.25 ? [naLegenda] : [] })));
  const r = await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn, renderFn: renderFalso });
  assert.deepEqual([r.estado, r.censuras.length, r.rodadas], ['pronto', 0, 1]);
  // sem legenda no Short, a mesma caixa é dado de verdade
  assert.equal(shorts.sobreTextoDoApp(naLegenda, 1.25, { legenda: false, textos: [] }), false);
  // a marca do canal: no canto até os 3 s finais, no meio depois; sem marca no perfil, nada muda
  const canto = { x: 70, y: 3, w: 25, h: 3 };
  const meioDoQuadro = { x: 30, y: 47, w: 40, h: 6 };
  const m = { dur: 20, marca: { nome: 'Oficina', arroba: 'nome do canal' } };
  assert.equal(shorts.sobreTextoDoApp(canto, 5, { textos: [] }, m), true);
  assert.equal(shorts.sobreTextoDoApp({ ...canto, x: 5 }, 5, { textos: [] }, m), false, 'do outro lado do topo é dado');
  assert.equal(shorts.sobreTextoDoApp(meioDoQuadro, 5, { textos: [] }, m), false);
  assert.equal(shorts.sobreTextoDoApp(meioDoQuadro, 18, { textos: [] }, m), true);
  assert.equal(shorts.sobreTextoDoApp(canto, 5, { textos: [] }, { dur: 20, marca: { nome: '', arroba: '', site: '', logo: '' } }), false);
  // o letreiro só protege a faixa dele enquanto está na tela; o gancho, só nos 2,5 s
  const noLetreiro = { x: 20, y: 70, w: 60, h: 5 };
  assert.equal(shorts.sobreTextoDoApp(noLetreiro, 3, { textos: [{ de: 2, ate: 4, texto: 'x' }] }), true);
  assert.equal(shorts.sobreTextoDoApp(noLetreiro, 5, { textos: [{ de: 2, ate: 4, texto: 'x' }] }), false);
  assert.equal(shorts.sobreTextoDoApp({ x: 20, y: 12, w: 60, h: 6 }, 4, { gancho: 'g', textos: [] }), false);
});

test('limpar propostas: só o que ainda é proposta em texto; aprovado e pronto ficam, com o vídeo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limpa-'));
  const b = baseCom('x', false);
  const [a, c, d, e] = shorts.guardarPropostas(b, [PROPOSTA, PROPOSTA, PROPOSTA, PROPOSTA]);
  shorts.aprovar(b, c.id);
  d.estado = 'pronto';
  d.arquivo = path.join(dir, 'd.mp4');
  fs.writeFileSync(d.arquivo, 'video');
  assert.equal(shorts.limparPropostas(b), 2);
  assert.deepEqual(Object.keys(b.canal.shorts).sort(), [c.id, d.id].sort());
  assert.ok(fs.existsSync(d.arquivo), 'o vídeo pronto não é tocado');
  assert.equal(b.canal.shortsReprovados, undefined, 'faxina não é reprovação: o agente não aprende com ela');
  assert.equal(shorts.limparPropostas(b), 0);
  assert.ok(a && e);
});

// ── o motion ligado à fala, e as correções da legenda ──
// o Short do teste tem 6 s: a logo do fim ocupa de 3 a 6, então o motion cabe até os 3 s
const MOTION = [
  { tipo: 'apontar', de: 0.2, ate: 1.2, x: 72, y: 69, rotulo: 'Banco dobrável', lado: 'direita' },
  { tipo: 'perfil', de: 1, ate: 2.9, x: 58, y: 17, origem: { x: 68, y: 70 } },
  { tipo: 'link', de: 1.5, ate: 2.9, titulo: 'Link aberto', endereco: 'instagram.com/seu.perfil' },
];

test('motion: o app confere a peça, guarda e manda ao render; o Short pronto volta a pedir exportação', async () => {
  const dir = projetoFalso();
  const b = baseCom(dir);
  const [sh] = shorts.guardarPropostas(b, [PROPOSTA]);
  shorts.aprovar(b, sh.id);
  assert.throws(() => shorts.definirMotion(b, sh.id, [{ tipo: 'explosao', de: 0, ate: 2 }]), /a peça é uma de/);
  assert.throws(() => shorts.definirMotion(b, sh.id, [{ ...MOTION[0], ate: 9 }]), /\(0 a 6\)/);
  assert.throws(() => shorts.definirMotion(b, sh.id, [{ ...MOTION[1], origem: undefined }]), /origem/);
  assert.throws(() => shorts.definirMotion(b, sh.id, [{ ...MOTION[0], rotulo: 'um rótulo grande demais para a peça' }]), /22 caracteres/);
  sh.estado = 'pronto';
  shorts.definirMotion(b, sh.id, MOTION);
  assert.equal(sh.estado, 'aprovado');
  let props;
  await shorts.gerar(b, sh.id, { duracaoFn: semMedir, trechoFn: trechoFalso, extrairFn: extrairFalso, detectarFn: async (q) => q.map((x) => ({ t: x.t, dados: [] })), renderFn: async (p, saida) => { props = p; fs.writeFileSync(saida, 'mp4'); } });
  assert.deepEqual(props.motion, MOTION);
  // reprovar e refazer leva o motion junto
  shorts.reprovar(b, sh.id, { motivos: ['censura errada'] });
  assert.deepEqual(shorts.refazer(b, sh.id).motion, MOTION);
});

test('motion: o que a peça desenha não é censurado depois do render', () => {
  const sh = { textos: [], motion: MOTION };
  // "@seu.perfil" no cartão, aos 3 s
  assert.equal(shorts.sobreTextoDoApp({ x: 50, y: 15, w: 10, h: 3 }, 1.2, sh), true);
  // o mesmo lugar depois que o cartão e a notificação saíram é dado de verdade
  assert.equal(shorts.sobreTextoDoApp({ x: 50, y: 15, w: 10, h: 3 }, 3.2, sh), false);
  // a notificação no topo
  assert.equal(shorts.sobreTextoDoApp({ x: 30, y: 9, w: 40, h: 4 }, 2, sh), true);
  assert.equal(shorts.sobreTextoDoApp({ x: 30, y: 60, w: 40, h: 4 }, 2, sh), false);
});

test('legenda: as trocas valem para toda exportação, só a palavra inteira, com a pontuação no lugar', () => {
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'leg-')), 'x.json');
  fs.writeFileSync(arq, JSON.stringify([{ text: 'Opa' }, { text: ' Lya,' }, { text: ' Lyada' }, { text: ' do Rusticos,' }]));
  const b = { canal: {} };
  shorts.trocarNaLegenda(b, 'Lya', 'Lia');
  shorts.trocarNaLegenda(b, 'Rusticos', 'Rusticas');
  assert.throws(() => shorts.trocarNaLegenda(b, 'duas palavras', 'x'), /uma palavra/);
  assert.equal(shorts.corrigirLegenda(arq, b.canal.legendaTrocas), 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(arq, 'utf8')).map((c) => c.text), ['Opa', ' Lia,', ' Lyada', ' do Rusticas,']);
  assert.equal(shorts.corrigirLegenda(arq, b.canal.legendaTrocas), 0, 'rodar de novo não muda nada');
});

test('motion: nada em cima da logo do fim (os últimos 3 s)', () => {
  const peca = { tipo: 'nfc', x: 50, y: 50 };
  assert.match(shorts.falhasDoMotion([{ ...peca, de: 26, ate: 29 }], 31).join(), /em cima da logo do fim — o motion acaba até 28 s/);
  assert.deepEqual(shorts.falhasDoMotion([{ ...peca, de: 25, ate: 28 }], 31), []);
});

// o estúdio: assistir dentro do app e corrigir a legenda clicando na palavra
function shortComLegenda() {
  const dir = projetoFalso();
  const arquivo = path.join(dir, 'out', 's1.mp4');
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, 'mp4');
  const legenda = path.join(dir, 'public', 'takes', 'IMG_1-0-6.json');
  fs.writeFileSync(legenda, JSON.stringify([
    { text: 'Opa', startMs: 0, endMs: 400, confidence: 0.39 },
    { text: ' Lya,', startMs: 400, endMs: 900, confidence: 0.15 },
    { text: ' olha', startMs: 900, endMs: 1300, confidence: 0.95 },
  ]));
  const b = { projetoRemotion: dir, canal: { shorts: { s1: { id: 's1', estado: 'pronto', legenda: true, take: { nome: 'IMG_1.MOV' }, inicio: 0, fim: 6, arquivo, geradoEm: '2026-10-16T10:00:00-03:00' } } } };
  return { dir, b, legenda, arquivo };
}

test('legenda do Short: palavra por palavra, com o tempo e a dúvida do whisper', () => {
  const { b } = shortComLegenda();
  const l = shorts.legendaDoShort(b, 's1');
  assert.deepEqual(l.palavras.map((p) => [p.i, p.texto, p.de, p.ate, p.duvida]), [[0, 'Opa', 0, 0.4, true], [1, 'Lya,', 0.4, 0.9, true], [2, 'olha', 0.9, 1.3, false]]);
  assert.equal(l.desatualizado, false);
  b.canal.shorts.s1.legenda = false;
  assert.throws(() => shorts.legendaDoShort(b, 's1'), /sem legenda/);
});

test('corrigir uma palavra: a pontuação fica, "sempre" vira nome conhecido, e o vídeo fica desatualizado', () => {
  const { b, legenda } = shortComLegenda();
  shorts.corrigirPalavra(b, 's1', 1, 'Lia', { em: '2026-10-16T11:00:00-03:00' });
  assert.deepEqual(JSON.parse(fs.readFileSync(legenda, 'utf8')).map((c) => c.text), ['Opa', ' Lia,', ' olha']);
  assert.equal(b.canal.legendaTrocas, undefined, 'só neste Short');
  assert.equal(shorts.legendaDoShort(b, 's1').desatualizado, true, 'a legenda mudou depois da exportação');
  // escrevendo a pontuação, ela manda
  shorts.corrigirPalavra(b, 's1', 0, 'Opa!');
  assert.equal(JSON.parse(fs.readFileSync(legenda, 'utf8'))[0].text, 'Opa!');
  shorts.corrigirPalavra(b, 's1', 2, 'Olha', { sempre: true });
  assert.deepEqual(b.canal.legendaTrocas, { olha: 'Olha' });
  assert.throws(() => shorts.corrigirPalavra(b, 's1', 9, 'x'), /não existe/);
  assert.throws(() => shorts.corrigirPalavra(b, 's1', 0, '  '), /vazia/);
});

test('o vídeo do Short que a tela toca: só o arquivo pronto, dentro da pasta out do projeto', () => {
  const { b, arquivo } = shortComLegenda();
  assert.equal(shorts.videoDoShort(b, 's1'), arquivo);
  b.canal.shorts.s1.arquivo = '/etc/passwd';
  assert.throws(() => shorts.videoDoShort(b, 's1'), /não tem arquivo pronto/);
  assert.throws(() => shorts.videoDoShort(b, 'nada'), /não encontrado/);
});

// o estúdio: censura caixa por caixa, linha do tempo do take e a conferência antes do Drive
function shortNoTake() {
  const { dir, b, legenda, arquivo } = shortComLegenda();
  b.canalDrive = {
    indice: { itens: [{ id: 'v1', nome: 'IMG_1.MOV', segundos: 43, tipo: 'video', vertical: true, pasta: '4. YouTube / 5.' }] },
    descricoes: { v1: { momentos: [{ de: 0, ate: 9, o_que: 'mostra o banco' }, { de: 10, ate: 26, o_que: 'encosta no celular' }, { de: 27, ate: 43, o_que: 'agradece' }] } },
  };
  // a legenda mora ao lado do trecho, com o nome do corte (0–36 s)
  fs.copyFileSync(legenda, legenda.replace('-0-6.json', '-0-36.json'));
  Object.assign(b.canal.shorts.s1, { take: { id: 'v1', nome: 'IMG_1.MOV' }, inicio: 0, fim: 36, gancho: 'Olha a reação dela', cta: 'Tá no canal', textos: [{ de: 10, ate: 12.5, texto: 'Agora vai' }], motion: [{ tipo: 'nfc', de: 17, ate: 20, x: 30, y: 80 }], censuras: [{ de: 3, ate: 4, o_que: 'nome', pontos: [{ t: 3, x: 10, y: 10, w: 20, h: 5 }] }] });
  return { dir, b, legenda, arquivo };
}

test('linha do tempo: o take inteiro, os momentos, o corte e o que vai em cima', () => {
  const { b } = shortNoTake();
  const l = shorts.linhaDoTempo(b, 's1');
  assert.equal(l.take.segundos, 43);
  assert.deepEqual(l.momentos.map((m) => [m.de, m.ate]), [[0, 9], [10, 26], [27, 43]]);
  assert.deepEqual([l.corte.inicio, l.corte.fim], [0, 36]);
  assert.equal(l.textos[0].texto, 'Agora vai');
  assert.equal(l.censuras.length, 1);
  assert.match(l.avisos.join(), /termina no meio do momento 27–43 s/);
});

test('aparar: gruda no fim do momento, leva letreiro e motion junto, e o pronto volta a pedir exportação', () => {
  const { b } = shortNoTake();
  // puxou o fim para 42,6 s: gruda em 43 (fim do momento)
  let r = shorts.aparar(b, 's1', { fim: 42.6 });
  assert.equal(b.canal.shorts.s1.fim, 43);
  assert.deepEqual(r.avisos, []);
  assert.equal(b.canal.shorts.s1.estado, 'aprovado');
  // o começo anda 2 s: o letreiro e o motion continuam no mesmo ponto do take
  r = shorts.aparar(b, 's1', { inicio: 2.1 });
  const sh = b.canal.shorts.s1;
  assert.equal(sh.inicio, 2.1);
  assert.deepEqual([sh.textos[0].de, sh.textos[0].ate], [7.9, 10.4]);
  assert.deepEqual([sh.motion[0].de, sh.motion[0].ate], [14.9, 17.9]);
  // o que ficou antes do novo começo sai, com aviso
  r = shorts.aparar(b, 's1', { inicio: 12 });
  assert.equal(b.canal.shorts.s1.textos.length, 0);
  assert.match(r.avisos.join(), /letreiro "Agora vai" ficou fora do corte/);
  assert.throws(() => shorts.aparar(b, 's1', { inicio: 40 }), /de 5 s a 3 min/);
});

test('liberar uma censura: sai deste Short, o pronto pede exportação, e o agente aprende', () => {
  const { b } = shortNoTake();
  const sh = b.canal.shorts.s1;
  // o mesmo nome no quadro seguinte (vai junto) e uma etiqueta em outro canto (fica)
  sh.censuras.push({ de: 3.5, ate: 4.5, o_que: 'nome', pontos: [{ t: 3.5, x: 11, y: 10, w: 20, h: 5 }] }, { de: 3, ate: 4, o_que: 'pedido', pontos: [{ t: 3, x: 60, y: 70, w: 20, h: 10 }] });
  shorts.liberarCensura(b, 's1', 0, { em: '2026-10-16T12:00:00-03:00' });
  assert.deepEqual(sh.censuras.map((c) => c.o_que), ['pedido']);
  assert.equal(sh.liberadas.length, 2);
  assert.equal(sh.estado, 'aprovado');
  assert.deepEqual(b.canal.privacidadeLiberadas.map((x) => x.o_que), ['nome']);
  assert.throws(() => shorts.liberarCensura(b, 's1', 5), /não existe/);
});

test('conferência antes do Drive: as regras, uma por uma', () => {
  const { b } = shortNoTake();
  let c = shorts.conferencia(b, 's1');
  const de = (re) => c.itens.find((i) => re.test(i.texto));
  assert.equal(de(/fim de um momento|meio do momento/).ok, false, 'termina aos 36 s, no meio de 27–43');
  assert.equal(de(/chamada/).ok, true);
  assert.equal(de(/censura/).ok, true);
  assert.match(de(/[Nn]ome próprio/).texto, /Lya/);
  assert.equal(de(/[Nn]ome próprio/).aviso, true);
  // O momento vem do catálogo do Olho, que é aproximado, e a pessoa já viu o corte na prévia: avisa,
  // não trava. Só a privacidade trava
  assert.equal(de(/meio do momento/).aviso, true);
  assert.equal(c.pode, true);
  shorts.aparar(b, 's1', { fim: 43 });
  b.canal.shorts.s1.cta = 'Garanta o seu no link da bio';
  c = shorts.conferencia(b, 's1');
  assert.equal(c.itens.find((i) => /chamada/.test(i.texto)).ok, false);
  assert.equal(c.itens.find((i) => /chamada/.test(i.texto)).aviso, true, 'a chamada vai na legenda do post, não no vídeo');
  // dado pessoal à mostra continua travando
  b.canal.shorts.s1.relatorio = [{ etapa: 'depois-1', achados: [{ t: 2, o_que: 'nome' }] }];
  c = shorts.conferencia(b, 's1');
  assert.equal(c.pode, false);
  assert.equal(c.itens.find((i) => /dado pessoal/.test(i.texto)).trava, true);
});

test('a censura guarda a categoria do que cobre (a tela mostra "nome", "pedido"…)', () => {
  const c = shorts.paraCensuras([{ t: 2, dados: [{ o_que: 'pedido', x: 10, y: 10, w: 5, h: 5 }] }]);
  assert.equal(c[0].o_que, 'pedido');
});

test('quadros para a tela: viram imagem e o arquivo some do disco (o take mostra dado pessoal)', async () => {
  const { b } = shortNoTake();
  const pastas = [];
  const extrair = async (_b, _v, tempos, dir) => {
    pastas.push(dir);
    return tempos.map((t) => { const f = path.join(dir, `q-${t}.png`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, 'png'); return { t, arquivo: f }; });
  };
  const q = await shorts.quadroDaCensura(b, 's1', 0, { extrair });
  assert.match(q.imagem, /^data:image\/png;base64,/);
  const grade = await shorts.quadrosDaConferencia(b, 's1', { extrair });
  assert.deepEqual(grade.map((x) => x.t).slice(0, 3), [0.5, 3, 5.5]);
  assert.ok(pastas.every((d) => !fs.existsSync(d)), 'nenhum quadro fica no disco');
});

test('nome próprio: maiúscula no começo de frase não conta, marca não conta, confirmado não volta', () => {
  const p = (t) => t.split(' ').map((texto) => ({ texto }));
  assert.deepEqual(shorts.nomesProprios(p('Oi. Tudo bem, Lia? Abre o Instagram da Lia')), ['Lia']);
  assert.deepEqual(shorts.nomesProprios(p('Opa Lia, olha'), ['Lia']), []);
});

test('gerar: a censura liberada não volta na exportação seguinte', async () => {
  const { b } = shortNoTake();
  const sh = b.canal.shorts.s1;
  Object.assign(sh, { estado: 'aprovado', legenda: false, fim: 6, textos: [], motion: [] });
  shorts.liberarCensura(b, 's1', 0);
  // o detector acha a mesma caixa (a do nome, aos 3 s) antes e depois do render
  const caixaNome = { o_que: 'nome', x: 12, y: 12, w: 16, h: 3 };
  const detectarFn = async (quadros) => quadros.map((q) => ({ t: q.t, dados: Math.abs(q.t - 3) < 0.6 ? [caixaNome] : [] }));
  const r = await shorts.gerar(b, 's1', { detectarFn, extrairFn: extrairFalso, renderFn: renderFalso, trechoFn: trechoFalso, duracaoFn: semMedir });
  assert.equal(r.estado, 'pronto');
  assert.deepEqual(r.censuras, []);
});

// ── Shorts de uma pasta só ──
test('o Cortes por pasta: só os takes brutos daquela pasta, e a quantidade pedida é cobrada', async () => {
  const b = baseCom('x', false);
  const quintal = '4. YouTube / 5. NO QUINTAL 🌱';
  b.canalDrive.indice.itens = [
    { id: 'v1', nome: 'IMG_1.MOV', tipo: 'video', segundos: 60, pasta: quintal },
    { id: 'ed', nome: 'EP-4.mp4', tipo: 'video', segundos: 900, pasta: `${quintal} / 1. Editado!` },
    { id: 'pr', nome: 'Olha.mp4', tipo: 'video', segundos: 40, pasta: `${quintal} / 2. Shorts` },
    { id: 'v3', nome: 'IMG_3.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 3. OFICINA' },
  ];
  b.canalDrive.descricoes.v3 = { descricao: 'outra pasta', tipo: 'fala', temDados: false };
  b.canalDrive.descricoes.pr2 = b.canalDrive.descricoes.v3;
  let stdin;
  const responde = (lista) => async (x) => { stdin = x.stdin; return { ok: true, texto: '```json\n' + JSON.stringify({ shorts: lista }) + '\n```' }; };
  const r = await canal.rodar(b, 'cortes', { pasta: 'quintal', quantos: 1, bin: '/falso', chamar: responde([BOA]) });
  assert.equal(r.ok, true);
  const catalogo = stdin.slice(stdin.indexOf('# O material de vídeo'));
  assert.match(catalogo, /IMG_1\.MOV/);
  assert.doesNotMatch(catalogo, /IMG_3\.MOV|EP-4\.mp4|Olha\.mp4/, 'nem outra pasta, nem o editado, nem o Short que já saiu');
  assert.match(stdin, /Proponha exatamente 1 Short\(s\).*pasta "quintal"/);
  // pediu 2, vieram 1: volta para o agente
  const r2 = await canal.rodar(b, 'cortes', { pasta: 'quintal', quantos: 2, bin: '/falso', chamar: responde([BOA]) });
  assert.equal(r2.ok, false);
  assert.match(r2.motivo, /pedido: 2 vídeos curtos — vieram 1/);
  await assert.rejects(canal.rodar(b, 'cortes', { pasta: 'lua', bin: '/falso', chamar: responde([BOA]) }), /nenhum vídeo do material numa pasta com "lua"/);
  await assert.rejects(canal.rodar(b, 'cortes', { quantos: 5, bin: '/falso', chamar: responde([BOA]) }), /de 1 a 3 por vez/);
});

// ── a pessoa escolhe o vídeo ──
test('o Cortes por take: só o vídeo escolhido, com o pedido da pessoa', async () => {
  const b = baseCom('x', false);
  b.canalDrive.indice.itens = [
    { id: 'v1', nome: 'IMG_1.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 5. NO QUINTAL' },
    { id: 'v3', nome: 'IMG_3.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 3. OFICINA' },
    { id: 'v4', nome: 'IMG_4.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 3. OFICINA' },
  ];
  b.canalDrive.descricoes.v3 = { descricao: 'outra', tipo: 'fala', temDados: false };
  let stdin;
  const responde = (lista) => async (x) => { stdin = x.stdin; return { ok: true, texto: '```json\n' + JSON.stringify({ shorts: lista }) + '\n```' }; };
  const r = await canal.rodar(b, 'cortes', { take: 'v1', pedido: 'a parte em que ela encosta o banco', bin: '/falso', chamar: responde([BOA]) });
  assert.equal(r.ok, true);
  const catalogo = stdin.slice(stdin.indexOf('# O material de vídeo'));
  assert.match(catalogo, /IMG_1\.MOV/);
  assert.doesNotMatch(catalogo, /IMG_3\.MOV/);
  assert.match(stdin, /SÓ do vídeo "IMG_1\.MOV"/);
  assert.match(stdin, /a parte em que ela encosta o banco/);
  await assert.rejects(canal.rodar(b, 'cortes', { take: 'v4', bin: '/falso', chamar: responde([BOA]) }), /o Olho ainda não viu "IMG_4\.MOV"/);
  await assert.rejects(canal.rodar(b, 'cortes', { take: 'nada', bin: '/falso', chamar: responde([BOA]) }), /não achei esse vídeo/);
});

// o pedido vai junto com a pasta
test('o Cortes por pasta leva o que a pessoa quer daquele material', async () => {
  const b = baseCom('x', false);
  b.canalDrive.indice.itens = [{ id: 'v1', nome: 'IMG_1.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 6. TUTORIAL DO BANCO' }];
  let stdin;
  const chamar = async (x) => { stdin = x.stdin; return { ok: true, texto: '```json\n' + JSON.stringify({ shorts: [BOA] }) + '\n```' }; };
  await canal.rodar(b, 'cortes', { pasta: 'tutorial do banco', quantos: 1, pedido: 'que ensinem o passo a passo', bin: '/falso', chamar });
  assert.match(stdin, /só o material da pasta "tutorial do banco"/);
  assert.match(stdin, /O que a pessoa do canal quer deste material: "que ensinem o passo a passo"/);
});

// numa segunda rodada o agente tende a repetir o trecho da primeira
test('o Cortes vê os trechos que já viraram Short e não repete', async () => {
  const b = baseCom('x', false);
  const ja = { id: 'sv', take: { id: 'v1', nome: 'IMG_1.MOV' }, inicio: BOA.inicio, fim: BOA.fim, gancho: 'o primeiro', estado: 'pronto' };
  b.canal.shorts = { sv: ja };
  b.canalDrive.indice.itens = [{ id: 'v1', nome: 'IMG_1.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 6. TUTORIAL DO BANCO' }];
  let stdin;
  const chamar = async (x) => { stdin = x.stdin; return { ok: true, texto: '```json\n' + JSON.stringify({ shorts: [{ ...BOA, take: 'v1' }] }) + '\n```' }; };
  const r = await canal.rodar(b, 'cortes', { pasta: 'tutorial do banco', quantos: 1, bin: '/falso', chamar });
  assert.match(stdin, /JÁ viraram Short[\s\S]*o primeiro/);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /esse trecho já virou vídeo curto \("o primeiro"/);
});

// ── num editado longo o Olho marca blocos grandes, e a régua dele recusaria todo corte ──
test('Shorts do episódio: o fim confere com os momentos da ANÁLISE, não com os blocos do Olho', async () => {
  const b = baseCom('x', false);
  b.canalDrive.indice.itens = [{ id: 'ed', nome: 'EP-4.mp4', tipo: 'video', segundos: 1000, pasta: '4. YouTube / 5. QUINTAL / 1. Editado!' }];
  b.canalDrive.descricoes = { ed: { descricao: 'editado', tipo: 'fala', temDados: false, momentos: [{ de: 400, ate: 600, o_que: 'bloco', temDados: false }, { de: 600, ate: 800, o_que: 'bloco', temDados: false }] } };
  b.canal.analises = { V5: { fonte: { id: 'ed' }, analise: {
    momentos_shorts: [{ de: 401.5, ate: 440.5, gancho: 'Vai caber?' }, { de: 610.5, ate: 640.5, gancho: 'Quase desisti' }, { de: 850.5, ate: 880.5, gancho: 'Olha o fim' }],
    dados_visiveis: [{ de: 700, ate: 740, o_que: 'perfil de alguém no celular' }],
  } } };
  const sh = (inicio, fim, tipo) => ({ ...BOA, take: 'ed', inicio, fim, tipo_gancho: tipo, virada: { segundo: 12, o_que: 'a gaveta fecha sem barulho' } });
  const responde = (lista) => async () => ({ ok: true, texto: '```json\n' + JSON.stringify({ shorts: lista }) + '\n```' });
  const r = await canal.rodar(b, 'cortes', { episodio: 'V5', bin: '/falso', chamar: responde([sh(401.5, 440.5, 'pergunta aberta'), sh(610.5, 640.5, 'contradição'), sh(850.5, 880.5, 'conflito ou risco')]) });
  assert.equal(r.ok, true, r.motivo);
  // o fim no meio de um momento da análise continua recusado, e o trecho com dado também
  const ruim = await canal.rodar(b, 'cortes', { episodio: 'V5', bin: '/falso', chamar: responde([sh(401.5, 425, 'pergunta aberta'), sh(610.5, 640.5, 'contradição'), sh(705, 735, 'conflito ou risco')]) });
  assert.equal(ruim.ok, false);
  assert.match(ruim.motivo, /corta no meio do momento 401\.5–440\.5/);
  assert.match(ruim.motivo, /cruza momento com dado pessoal \(700–740 s\)/);
});

test('os takes para escolher: o material bruto e o editado, sem o que já é Short, com quantos já saíram', () => {
  const b = baseCom('x', false);
  b.canalDrive.indice.itens = [
    { id: 'v1', nome: 'IMG_1.MOV', tipo: 'video', segundos: 60, pasta: '4. YouTube / 5. NO QUINTAL' },
    { id: 'ed', nome: 'EP-4.mp4', tipo: 'video', segundos: 900, pasta: '4. YouTube / 5. NO QUINTAL / 1. Editado!' },
    { id: 'pr', nome: 'Olha.mp4', tipo: 'video', segundos: 40, pasta: '4. YouTube / 5. NO QUINTAL / 2. Shorts' },
    { id: 'f1', nome: 'foto.jpg', tipo: 'imagem', pasta: '4. YouTube / 5. NO QUINTAL' },
    { id: 'lg', nome: 'Logo - Branca.mov', tipo: 'video', segundos: 3, pasta: '4. YouTube' },
  ];
  b.canalDrive.descricoes.v1 = { descricao: 'quintal', momentos: [{ de: 0, ate: 10 }, { de: 10, ate: 60 }] };
  b.canal.shorts = { s1: { id: 's1', take: { id: 'v1' } }, s2: { id: 's2', take: { id: 'v1' } } };
  const t = shorts.takesParaEscolher(b);
  assert.deepEqual(t.map((x) => x.nome), ['IMG_1.MOV', 'EP-4.mp4']);
  assert.deepEqual(t[0], { id: 'v1', nome: 'IMG_1.MOV', pasta: '4. YouTube / 5. NO QUINTAL', segundos: 60, descricao: 'quintal', momentos: 2, catalogado: true, editado: false, shorts: 2 });
  assert.equal(t[1].editado, true);
  assert.equal(t[1].catalogado, false);
});

test('o Cortes nas pastas da vez: só o que está dentro delas, nunca o Drive inteiro', async () => {
  const b = baseCom('x', false);
  const quintal = 'Meu Youtube / 5. NO QUINTAL 🌿';
  b.canalDrive.indice.itens = [
    { id: 'v1', nome: 'IMG_1.MOV', tipo: 'video', segundos: 60, pasta: quintal },
    { id: 'ed', nome: 'EP-4.mp4', tipo: 'video', segundos: 900, pasta: `${quintal} / 01. editado` },
    { id: 'pr', nome: 'Olha.mp4', tipo: 'video', segundos: 40, pasta: `${quintal} / 2. Shorts` },
    { id: 'v3', nome: 'IMG_3.MOV', tipo: 'video', segundos: 60, pasta: 'Meu Youtube / 3. NA OFICINA' },
    // a pasta de Shorts da raiz tem o número que estiver livre: marcada sem querer, também não é material
    { id: 'pr2', nome: 'Pronto.mp4', tipo: 'video', segundos: 40, pasta: '3. Shorts' },
  ];
  b.canalDrive.descricoes.v3 = { descricao: 'outra pasta', tipo: 'fala', temDados: false };
  b.canalDrive.descricoes.pr2 = b.canalDrive.descricoes.v3;
  let stdin = '';
  const chamar = async (x) => { stdin = x.stdin; return { ok: true, texto: '```json\n' + JSON.stringify({ shorts: [BOA] }) + '\n```' }; };
  await assert.rejects(canal.rodar(b, 'cortes', { daVez: true, bin: '/falso', chamar }), /escolha antes as pastas/);
  assert.equal(stdin, '', 'sem escolha, a IA nem é chamada');
  b.canalDrive.daVez = [{ id: 'p', caminho: quintal }, { id: 's', caminho: '3. Shorts' }];
  const r = await canal.rodar(b, 'cortes', { daVez: true, pedido: 'a gaveta fechando', bin: '/falso', chamar });
  assert.equal(r.ok, true);
  assert.doesNotMatch(stdin, /undefined/);
  assert.match(stdin, /a gaveta fechando/);
  const catalogo = stdin.slice(stdin.indexOf('# O material de vídeo'));
  assert.match(catalogo, /IMG_1\.MOV/);
  assert.doesNotMatch(catalogo, /IMG_3\.MOV|EP-4\.mp4|Olha\.mp4|Pronto\.mp4/);
  b.canalDrive.daVez = [{ id: 'e', caminho: `${quintal} / 01. editado` }];
  await assert.rejects(canal.rodar(b, 'cortes', { daVez: true, bin: '/falso', chamar }), /ainda não assistiu/, 'marcou o editado: é ele que conta, e ninguém o assistiu');
});
