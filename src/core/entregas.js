'use strict';

const fs = require('node:fs');
const path = require('node:path');

const store = require('./store/base');

/**
 * Os números do negócio, entregues por outro app e aqui só para leitura. É OPCIONAL.
 *
 * A Equipe pensa melhor cruzando o canal com o negócio: vendas, retorno do investimento, os números
 * das redes, o calendário de posts e a métrica dos reels. Nada disso mora no MovieIA. Quem tiver um
 * app (ou um script) com esses dados grava dois arquivos na raiz da pasta da marca no Drive, e o
 * MovieIA os lê como material:
 *
 *  - fatos-do-canal.json       { fatos (os números do negócio), youtube (o retrato do canal),
 *                          redes (o resumo das redes), calendario (os próximos posts),
 *                          catalogo (os produtos SEM custo, margem nem estoque) }
 *  - desempenho-do-canal.json  { boletim (cada vídeo curto contra a mediana), licoes }
 *
 * Parte que não existe vem null: a chave nunca some. A chave de API do YouTube NÃO vem por aqui (é
 * credencial): cada pessoa digita a sua em Ajustes.
 *
 * A cópia local fica em `<dados>/entregas/`: os agentes trabalham sem internet, com o que veio
 * da última vez. Sem arquivo, cada leitura devolve null e o agente trabalha sem aquele bloco,
 * que é melhor que inventar um número.
 */

const ARQUIVOS = {
  fatos: { nome: 'fatos-do-canal.json', contrato: 'canal→movieia:fatos' },
  desempenho: { nome: 'desempenho-do-canal.json', contrato: 'canal→movieia:desempenho' },
};
const VERSAO = 1;

const pasta = () => path.join(store.diretorioDados(), 'entregas');

/** Lê e confere um arquivo da cópia local. Arquivo de outro contrato ou versão não vale. */
function ler(qual) {
  const a = ARQUIVOS[qual];
  const f = path.join(pasta(), a.nome);
  if (!fs.existsSync(f)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return j.contrato === a.contrato && j.versao === VERSAO ? j : null;
  } catch {
    return null;
  }
}

/** Grava a cópia local (de um download do Drive, ou de uma fixture nos testes). Confere antes. */
function guardar(qual, conteudo) {
  const a = ARQUIVOS[qual];
  const j = typeof conteudo === 'string' ? JSON.parse(conteudo) : conteudo;
  if (j?.contrato !== a.contrato || j?.versao !== VERSAO) throw new Error(`o ${a.nome} não é do contrato ${a.contrato} v${VERSAO}`);
  fs.mkdirSync(pasta(), { recursive: true });
  const f = path.join(pasta(), a.nome);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(j));
  fs.renameSync(`${f}.tmp`, f);
  return j.em || null;
}

/**
 * Traz os dois arquivos do Drive (raiz da pasta da marca) para a cópia local. Só lê: o dono é o app
 * que os escreveu. Arquivo que não está lá não apaga a cópia de antes.
 */
async function buscar(base, { cliente = clientePadrao(store.diretorioDados()) } = {}) {
  const raiz = base.canalDrive?.pastaId;
  if (!raiz) throw new Error('falta a pasta da marca no Drive (Configurar)');
  const naRaiz = await cliente.arquivosDaRaiz(raiz);
  const r = {};
  for (const [qual, a] of Object.entries(ARQUIVOS)) {
    const f = naRaiz.find((x) => x.name === a.nome);
    if (!f) { r[qual] = 'não está no Drive ainda'; continue; }
    r[qual] = guardar(qual, await cliente.ler(f.id));
  }
  return r;
}

/**
 * O cliente de verdade: lista a raiz pelo cliente do envio e baixa pelo do material. Lê para um
 * temporário e apaga: o que fica é a cópia conferida em `entregas/`.
 */
function clientePadrao(diretorioDados) {
  const os = require('node:os');
  return {
    arquivosDaRaiz: (raiz) => require('./envio').clienteDrive({ diretorioDados }).arquivos(raiz),
    async ler(id) {
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-entrega-')), 'entrega.json');
      try {
        await require('./material').cliente({ diretorioDados }).baixar(id, tmp);
        return fs.readFileSync(tmp, 'utf8');
      } finally {
        fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
      }
    },
  };
}

const fatos = () => ler('fatos');
const desempenho = () => ler('desempenho');

module.exports = {
  ARQUIVOS,
  VERSAO,
  pasta,
  ler,
  guardar,
  buscar,
  clientePadrao,
  /** os números do negócio, sem o material (o material é daqui). */
  fatosDoNegocio: () => fatos()?.fatos || null,
  /** o retrato do canal no YouTube ({ canal, videos }), que a medição de hashtags e as etapas usam */
  youtube: () => fatos()?.youtube || null,
  redes: () => fatos()?.redes || null,
  calendario: () => fatos()?.calendario || null,
  catalogo: () => fatos()?.catalogo || null,
  boletim: () => desempenho()?.boletim || null,
  licoes: () => desempenho()?.licoes || null,
};
