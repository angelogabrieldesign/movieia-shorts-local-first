'use strict';

/**
 * O tempo, num lugar só.
 *
 * `new Date().toISOString()` é UTC, e no Brasil isso erra o dia: em UTC−3, depois das 21h a data
 * gravada seria a de amanhã. Um Short aprovado às 22h ganharia a data do dia seguinte no `.post.json`.
 *
 * Tudo que precisa saber "quando" passa por aqui. `MOVIEIA_HOJE` permite congelar o
 * relógio nos testes, que é o que torna possível testar prazo de verdade em vez de
 * afirmar coisas que passam em qualquer implementação.
 */

// o fuso do computador de quem usa
const FUSO = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Hoje, no fuso do app, como AAAA-MM-DD. */
function hoje() {
  if (process.env.MOVIEIA_HOJE) return process.env.MOVIEIA_HOJE.slice(0, 10);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: FUSO }).format(new Date());
}

/** Agora, com hora: AAAA-MM-DDTHH:MM. */
function agora() {
  if (process.env.MOVIEIA_HOJE) return process.env.MOVIEIA_HOJE;
  const f = new Intl.DateTimeFormat('sv-SE', {
    timeZone: FUSO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return f.format(new Date()).replace(' ', 'T');
}

/**
 * A hora de um instante, no fuso do app: "15:40". A hora da máquina pode estar em UTC.
 */
function hora(instante) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hour12: false }).format(instante);
}

function mesAtual() {
  return hoje().slice(0, 7);
}

/** Dias de `de` até `ate`. Negativo quer dizer que já passou. */
function diasEntre(de, ate) {
  const a = Date.UTC(...de.slice(0, 10).split('-').map(Number).map((v, i) => (i === 1 ? v - 1 : v)));
  const b = Date.UTC(...ate.slice(0, 10).split('-').map(Number).map((v, i) => (i === 1 ? v - 1 : v)));
  return Math.round((b - a) / 86400000);
}

const diasAte = (data) => diasEntre(hoje(), data);

/**
 * Quando é o próximo dia N do mês.
 *
 * Se o dia já passou neste mês, o próximo é no mês que vem. E se o mês não tem esse dia
 * — dia 31 em fevereiro —, cai no último dia do mês.
 */
function proximoDiaDoMes(dia, referencia = hoje()) {
  const [a, m] = referencia.split('-').map(Number);
  const diaHoje = Number(referencia.slice(8, 10));
  const avanca = dia < diaHoje ? 1 : 0;
  const total = a * 12 + (m - 1) + avanca;
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const d = Math.min(dia, ultimo);
  return `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * O mês seguinte a `mes` (AAAA-MM). Sem argumento, o mês seguinte ao de hoje.
 *
 * Mora aqui porque é a conta que se erra ao escrever à mão, em dezembro → janeiro. É a mesma
 * aritmética de `proximoDiaDoMes()`: contar em meses absolutos e depois voltar para ano/mês, em vez
 * de somar 1 ao número do mês e ter que lembrar do 12.
 */
function mesSeguinte(mes = mesAtual()) {
  const [a, m] = mes.slice(0, 7).split('-').map(Number);
  const total = a * 12 + (m - 1) + 1;
  const ano = Math.floor(total / 12);
  const proximo = (total % 12) + 1;
  return `${ano}-${String(proximo).padStart(2, '0')}`;
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** `2026-08-29` → `29/08`. */
function curta(data) {
  const [, m, d] = data.slice(0, 10).split('-');
  return `${d}/${m}`;
}

/**
 * `2026-08-29` → `29/08/2026`. A versão de `curta()` que não deixa dúvida de ano.
 *
 * `curta()` serve para listas de um período curto, onde o ano é óbvio pelo contexto. Não
 * serve quando duas datas de anos diferentes aparecem na MESMA frase: "feito em 15/06,
 * vale até 15/06" esconde que são 2031 e 2032.
 */
function curtaComAno(data) {
  const [a, m, d] = data.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

/** `2026-08` → `ago/26`. */
function mesCurto(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]}/${String(a).slice(2)}`;
}

/**
 * Como um humano diria a distância até uma data.
 *
 * "em 3 dias" carrega mais que "2026-08-29" quando a pergunta é se dá tempo.
 */
function quando(data) {
  const d = diasAte(data);
  if (d === 0) return 'hoje';
  if (d === 1) return 'amanhã';
  if (d === -1) return 'ontem';
  if (d < 0) return `há ${-d} dias`;
  if (d < 7) return `em ${d} dias`;
  if (d < 14) return 'na semana que vem';
  if (d < 31) return `em ${Math.round(d / 7)} semanas`;
  if (d < 365) return `em ${Math.round(d / 30)} meses`;
  return `em ${Math.round(d / 365)} ${Math.round(d / 365) === 1 ? 'ano' : 'anos'}`;
}

/**
 * A urgência de um vencimento.
 *
 * Os cortes existem para a tela poder ordenar e colorir sem repetir a regra: vencido é
 * problema, hoje e amanhã pedem ação, a semana pede atenção, o resto é informação.
 */
function urgencia(data) {
  const d = diasAte(data);
  if (d < 0) return 'vencido';
  if (d <= 1) return 'agora';
  if (d <= 7) return 'semana';
  if (d <= 31) return 'mes';
  return 'longe';
}

/**
 * Soma `n` meses a uma data ISO completa. Aceita `n` negativo.
 *
 * Quando o dia não existe no mês de destino (31 de janeiro + 1 mês, e fevereiro não tem
 * dia 31), cai no ÚLTIMO dia do mês de destino. É a mesma borda que `proximoDiaDoMes()`
 * já resolve logo acima, e repetir a regra aqui é de propósito: um segundo comportamento
 * de borda no mesmo módulo seria pior que a repetição.
 *
 * EXIGE a data completa (`AAAA-MM-DD`) via `exigirData`, em vez de tentar adivinhar: passar
 * `'2026-09'` aqui falha com mensagem clara, em vez de devolver uma data errada em silêncio.
 */
function somarMeses(data, n) {
  const d = exigirData(data);
  const [a, m, dia] = d.split('-').map(Number);
  const total = a * 12 + (m - 1) + Number(n);
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const diaFinal = Math.min(dia, ultimo);
  return `${ano}-${String(mes).padStart(2, '0')}-${String(diaFinal).padStart(2, '0')}`;
}

/**
 * A data existe mesmo?
 *
 * `2026-02-31` e `2026-13-45` passam no regex de formato e viram um `Date` que o
 * JavaScript "conserta" em silêncio: 31 de fevereiro vira 3 de março. Construir a data e
 * comparar de volta é o que pega o mês 13 e o dia 45.
 */
function exigirData(data) {
  const d = String(data ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    throw new Error(`data inválida: "${data}". Use AAAA-MM-DD.`);
  }
  const [ano, mes, dia] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  if (
    dt.getUTCFullYear() !== ano ||
    dt.getUTCMonth() !== mes - 1 ||
    dt.getUTCDate() !== dia
  ) {
    throw new Error(`data inexistente: "${data}".`);
  }
  return d;
}

module.exports = {
  hora,
  FUSO,
  hoje,
  agora,
  mesAtual,
  diasEntre,
  diasAte,
  proximoDiaDoMes,
  mesSeguinte,
  curta,
  curtaComAno,
  mesCurto,
  quando,
  urgencia,
  exigirData,
  somarMeses,
};
