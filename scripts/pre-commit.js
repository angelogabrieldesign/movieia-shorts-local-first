#!/usr/bin/env node
'use strict';

/**
 * Hook pre-commit: o guarda da regra central do projeto.
 *
 * **Os dados nunca entram no git.** Não porque seja feio, mas porque histórico
 * de git não se apaga: um arquivo commitado por engano continua recuperável por
 * `git log` e `git reflog` mesmo depois de removido num commit posterior.
 *
 * O erro que ele evita é o `git add -A` distraído, que leva junto a saída que uma ferramenta
 * gravou na pasta de onde foi chamada. Não dá para depender de alguém lembrar de auditar.
 *
 * **Ele é rede de segurança, não garantia.** `git commit --no-verify` passa por cima, e a
 * garantia de verdade é o `.gitignore`. Duas camadas erram menos que uma.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

/** Caminhos que não podem entrar, com o motivo em português. */
function caminhoProibido(f) {
  // As fixtures são código: dados inventados, nada real.
  if (f.startsWith('test/fixtures/')) return null;

  if (/^(dados|backups|falas|out|canal|entregas)\//.test(f)) return `arquivo em ${f.split('/')[0]}/ — isso é dado, não código`;
  if (/\.(mp4|mov|m4v|mkv|webm|wav|mp3|m4a|aac)$/i.test(f)) return 'vídeo ou áudio — pesa, e pode mostrar dado de cliente antes da censura';
  if (/\.post\.json$/i.test(f)) return 'o texto de um Short entregue — mora no Drive, não no git';
  if (/\.(srt|vtt|edl|fcpxml|xml|prproj)$|\.palavras\.json$|-teleprompter\.html$/i.test(f)) return 'legenda, transcrição ou sequência de um vídeo';
  if (/\.csv$/i.test(f)) return 'planilha';
  if (/(^|\/)base\.json$/.test(f)) return 'a base do MovieIA';
  if (/(^|\/)(google|drive-[\w-]+)\.json$/.test(f)) return 'token do Google — cada computador conecta o seu';
  if (/(^|\/)\.env$/.test(f)) return 'credencial';
  // O ícone do app e a arte da lateral são do projeto; foto ou quadro de vídeo em qualquer outro lugar
  // é barrado.
  if (/\.(jpg|jpeg|png|webp|heic)$/i.test(f) && !/^assets\/(designer\/)?[^/]+\.(png|icns)$/.test(f)) {
    return 'imagem — quadro de vídeo ou foto mora na pasta de dados';
  }
  return null;
}

/** Conteúdo que denuncia dado real mesmo num arquivo de nome inocente. */
const PADROES = [
  { re: /"(shorts|shortsAprovados|shortsReprovados)"\s*:\s*\[\s*\{/, oQue: 'uma base do MovieIA com Shorts dentro' },
  { re: /"refresh_?[tT]oken"\s*:\s*"1\/\//, oQue: 'um token do Google' },
  { re: /data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]{5000}/, oQue: 'uma imagem embutida' },
];

/** O próprio hook declara os padrões, então ele não pode se acusar. */
// Os textos dos agentes (src/agentes/) mostram ao modelo o formato da resposta (`"shorts": [{…`), e o
// padrão da base os acusaria. São instrução escrita à mão, não dado; a regra de CAMINHO continua
// valendo para eles.
const isento = (f) => f === 'scripts/pre-commit.js' || f.startsWith('test/') || /^src\/agentes\/[\w/-]+\.md$/.test(f);

function emStage() {
  return execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

/** Examina uma lista de arquivos e devolve os problemas encontrados. */
function examinar(arquivos) {
  const problemas = [];
  for (const f of arquivos) {
    const porCaminho = caminhoProibido(f);
    if (porCaminho) {
      problemas.push({ arquivo: f, motivo: porCaminho });
      continue;
    }
    if (isento(f) || !fs.existsSync(f)) continue;

    let texto;
    try {
      texto = fs.readFileSync(f, 'utf8');
    } catch {
      continue; // binário ou ilegível: o caminho já filtrou o que importa
    }
    for (const p of PADROES) {
      if (p.re.test(texto)) {
        problemas.push({ arquivo: f, motivo: p.oQue });
        break;
      }
    }
  }
  return problemas;
}

function main() {
  const problemas = examinar(emStage());
  if (!problemas.length) return 0;
  console.error('\n✗ commit barrado: isto parece dado, e dado não entra no git.\n');
  console.error(problemas.map((p) => `  ${p.arquivo}\n    → ${p.motivo}`).join('\n'));
  console.error(
    '\n  Histórico de git não se apaga: removido num commit depois, o arquivo continua' +
      '\n  recuperável por git reflog. Tire do stage com:  git restore --staged <arquivo>' +
      '\n\n  Se for engano meu, passe por cima com:  git commit --no-verify\n',
  );
  return 1;
}

if (require.main === module) process.exit(main());
module.exports = { caminhoProibido, PADROES, examinar, main };
