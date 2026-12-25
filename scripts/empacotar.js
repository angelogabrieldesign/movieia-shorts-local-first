#!/usr/bin/env node
'use strict';

/**
 * O MovieIA como aplicativo do Mac.
 *
 *   npm run empacotar        → /Applications/MovieIA.app
 *
 * Depois disso ele abre pelo Launchpad, tem o próprio ícone no Dock e não depende de
 * terminal nenhum. Os dados continuam no mesmo lugar de sempre (a pasta de dados do sistema), então
 * o app empacotado e o `npm run dev` enxergam a MESMA base: nada é migrado nem duplicado.
 *
 * ## Por que escrito à mão
 *
 * `electron-builder` e `electron-packager` fariam isto, e trariam algumas centenas de
 * pacotes para um trabalho que é copiar uma pasta e editar um arquivo de texto. A regra do
 * projeto é zero dependência fora do Electron, e ela vale mais aqui do que em qualquer
 * outro lugar: empacotador é exatamente o tipo de ferramenta que quebra sozinha na versão
 * seguinte do macOS.
 *
 * O que ele faz é o que aqueles fazem:
 *
 *  1. copia o `Electron.app` que já veio em `node_modules` e renomeia
 *  2. põe o código dentro de `Contents/Resources/app`
 *  3. reescreve o `Info.plist` com o nome, a versão e o ícone
 *  4. renomeia o binário para o app não aparecer como "Electron" no Monitor de Atividade
 *  5. assina localmente (ad-hoc), para o macOS abrir sem reclamar
 *
 * ## O que NÃO entra no pacote
 *
 * `node_modules` inteiro fica de fora: o app tem zero dependência de execução, e o Electron
 * que o roda é o do próprio pacote. Também ficam de fora testes, scripts e documentação:
 * eles não são o produto.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const pacote = require(path.join(RAIZ, 'package.json'));

const NOME = pacote.productName || pacote.name;

const ID = 'app.movieia.local-first';
const { montarApp } = require('./pacote');

if (process.platform !== 'darwin') {
  console.error('  este empacotador é do macOS. No Windows e no Linux o caminho é outro.');
  process.exit(2);
}

const origem = path.join(RAIZ, 'node_modules', 'electron', 'dist', 'Electron.app');
// o npm traz só a casca do Electron: o programa é baixado no primeiro uso, ou aqui
const instalador = path.join(RAIZ, 'node_modules', 'electron', 'install.js');
if (!fs.existsSync(origem) && fs.existsSync(instalador)) {
  console.log('  baixando o Electron (só na primeira vez)…');
  execFileSync(process.execPath, [instalador], { stdio: 'inherit' });
}
if (!fs.existsSync(origem)) {
  console.error('  não achei o Electron em node_modules. Rode `npm install` antes.');
  process.exit(3);
}

/**
 * O pacote se monta FORA do repositório, e isso não é capricho.
 *
 * Se o repositório estiver numa pasta do iCloud Drive (`~/Documents`, por exemplo), o provedor de
 * arquivos gruda `com.apple.FinderInfo` em tudo que passa por ali, um atributo que `xattr` não
 * consegue remover enquanto o arquivo mora lá. A assinatura recusa o pacote inteiro com "resource
 * fork, Finder information, or similar detritus not allowed" e não diz em qual arquivo.
 *
 * Montando na pasta temporária do sistema, que não é sincronizada, a assinatura passa.
 */
const oficina = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-pacote-'));
const alvo = path.join(oficina, `${NOME}.app`);

/*
 * Em /Applications, não em ~/Applications: o Spotlight pode não devolver nada de dentro da pasta
 * pessoal, e ignora atalho (link simbólico) em /Applications. A pasta do sistema é gravável por quem é
 * admin, sem senha; se não for, fica em ~/Applications.
 */
const DO_SISTEMA = '/Applications';
const pessoal = path.join(os.homedir(), 'Applications', `${NOME}.app`);
const podeSistema = (() => { try { fs.accessSync(DO_SISTEMA, fs.constants.W_OK); return true; } catch { return false; } })();
const destinoFinal = podeSistema ? path.join(DO_SISTEMA, `${NOME}.app`) : pessoal;

/**
 * `ditto --noextattr --noacl`, e nem `cp -R` nem `fs.cpSync` servem aqui.
 *
 * `fs.cpSync` faz link simbólico pela metade, e bundle do macOS com link quebrado não abre.
 * `cp -R` resolve isso mas carrega junto os atributos estendidos — entre eles o
 * `com.apple.macl`, que o sistema gruda em todo arquivo tocado por um app com permissão de
 * pasta e que `xattr -c` NÃO consegue remover. A assinatura recusa qualquer um deles com
 * "resource fork, Finder information, or similar detritus not allowed", sem dizer qual
 * arquivo.
 *
 * `ditto` é a ferramenta que a Apple usa para copiar bundle: preserva o que importa e, com
 * estas duas bandeiras, deixa os atributos para trás.
 */
// outro aplicativo com o mesmo nome nunca é apagado: confere a identidade antes de começar
const idDoApp = (app) => { try { return execFileSync('defaults', ['read', path.join(app, 'Contents', 'Info'), 'CFBundleIdentifier'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
if (fs.existsSync(destinoFinal) && idDoApp(destinoFinal) !== ID) {
  console.error(`  ✗ já existe outro aplicativo em ${destinoFinal}, que não é este. Não mexi nele: renomeie-o ou mova-o e rode de novo.`);
  process.exit(4);
}

const copiar = (de, para) => execFileSync('ditto', ['--noextattr', '--noacl', de, para]);

copiar(origem, alvo);

const conteudo = path.join(alvo, 'Contents');
const recursos = path.join(conteudo, 'Resources');

// ── o código ───────────────────────────────────────────────────────────────────────────

const destinoApp = path.join(recursos, 'app');
fs.rmSync(path.join(recursos, 'default_app.asar'), { force: true });
montarApp(destinoApp, copiar);

// ── ícone ──────────────────────────────────────────────────────────────────────────────

const icone = path.join(RAIZ, 'assets', 'icone.icns');
if (fs.existsSync(icone)) {
  fs.copyFileSync(icone, path.join(recursos, 'icone.icns'));
  fs.rmSync(path.join(recursos, 'electron.icns'), { force: true });
} else {
  console.log('  (sem assets/icone.icns — o MovieIA ainda não tem ícone próprio; fica o do Electron)');
}

// ── Info.plist ─────────────────────────────────────────────────────────────────────────

/**
 * O `defaults` do próprio macOS edita o plist.
 *
 * Reescrever XML na unha funcionaria, e quebraria na primeira chave que o Electron mudar de
 * formato. `defaults` é a ferramenta que o sistema usa para isso, e já está na máquina.
 */
const plist = path.join(conteudo, 'Info.plist');
const definir = (chave, valor) =>
  execFileSync('defaults', ['write', plist, chave, '-string', valor], { stdio: 'ignore' });

definir('CFBundleName', NOME);
definir('CFBundleDisplayName', NOME);
definir('CFBundleExecutable', NOME);
definir('CFBundleIdentifier', ID);
definir('CFBundleShortVersionString', pacote.version);
definir('CFBundleVersion', pacote.version);
if (fs.existsSync(icone)) definir('CFBundleIconFile', 'icone');

// `defaults` grava o plist em binário; o bundle aceita, mas o texto é o que se lê num diff.
execFileSync('plutil', ['-convert', 'xml1', plist]);

// ── o binário ──────────────────────────────────────────────────────────────────────────

// Sem isto o app aparece como "Electron" no Monitor de Atividade e no Force Quit.
const macos = path.join(conteudo, 'MacOS');
fs.renameSync(path.join(macos, 'Electron'), path.join(macos, NOME));

// ── assinatura ─────────────────────────────────────────────────────────────────────────

/**
 * Assinatura ad-hoc: sem certificado, só para o macOS abrir sem reclamar.
 *
 * Um app copiado de outro e modificado fica com a assinatura original quebrada, e aí o
 * sistema recusa abrir. `--sign -` assina com a identidade nula, que vale na própria
 * máquina. Distribuir o app pronto para outra pessoa exigiria certificado de desenvolvedor pago: por
 * isso cada um empacota o seu.
 */
try {
  /**
   * De dentro para fora, e sem `--deep`.
   *
   * `--deep` parece resolver tudo de uma vez e não resolve: ele assina o pacote de fora
   * enquanto os helpers dentro de Frameworks ainda carregam a assinatura da Apple, que
   * deixou de valer quando o Info.plist mudou. O resultado passa no `codesign` e falha no
   * `--verify` com "code has no resources but signature indicates they must be present".
   *
   * A ordem certa é a de baixo: cada helper e cada framework primeiro, o pacote por último.
   */
  const frameworks = path.join(conteudo, 'Frameworks');
  if (fs.existsSync(frameworks)) {
    for (const nome of fs.readdirSync(frameworks)) {
      if (!nome.endsWith('.app') && !nome.endsWith('.framework')) continue;
      const dentroDe = path.join(frameworks, nome);
      try {
        execFileSync('xattr', ['-c', dentroDe], { stdio: 'ignore' });
      } catch {
        // atributo que o sistema recusa apagar não impede a assinatura do helper
      }
      execFileSync('codesign', ['--force', '--sign', '-', dentroDe], { stdio: 'pipe' });
    }
  }

  execFileSync('xattr', ['-cr', alvo], { stdio: 'ignore' });
  execFileSync('codesign', ['--force', '--sign', '-', alvo], { stdio: 'pipe' });
  execFileSync('codesign', ['--verify', '--strict', alvo], { stdio: 'pipe' });
  console.log('  ✓ assinado e verificado');
} catch (erro) {
  const motivo = String(erro.stderr || erro.message)
    .split('\n')
    .filter((l) => l.trim() && !l.includes('replacing existing signature'))
    .pop();
  console.log(`  ⚠ não assinou: ${(motivo || '').trim()}`);
  console.log('    o app abre assim mesmo; se o macOS reclamar, botão direito → Abrir');
  console.log('    na primeira abertura, clique com o botão direito → Abrir');
}

// ── instalar ───────────────────────────────────────────────────────────────────────────

fs.mkdirSync(path.dirname(destinoFinal), { recursive: true });
// o atalho antigo em /Applications é um link: apagar o LINK, nunca seguir para o app de verdade
if (fs.lstatSync(destinoFinal, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(destinoFinal);
fs.rmSync(destinoFinal, { recursive: true, force: true });
copiar(alvo, destinoFinal);
fs.rmSync(oficina, { recursive: true, force: true });
// a cópia antiga em ~/Applications sai: dois MovieIA no Launchpad confundem qual é o novo. Se ela
// estiver aberta, fica para a próxima vez (apagar o pacote de um app aberto derruba o que ele faz)
const abertoAntigo = (() => { try { execFileSync('pgrep', ['-f', path.join(pessoal, 'Contents', 'MacOS')], { stdio: 'ignore' }); return true; } catch { return false; } })();
if (destinoFinal !== pessoal && fs.existsSync(pessoal) && idDoApp(pessoal) === ID) {
  if (abertoAntigo) console.log(`  ⚠ o MovieIA antigo (${pessoal.replace(os.homedir(), '~')}) está aberto: feche e rode de novo para tirá-lo`);
  else fs.rmSync(pessoal, { recursive: true, force: true });
}
// avisa o Spotlight e o Launch Services agora, sem esperar a varredura deles
try { execFileSync('mdimport', [destinoFinal], { stdio: 'ignore' }); } catch { /* o Spotlight acha sozinho depois */ }
try { execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', destinoFinal], { stdio: 'ignore' }); } catch { /* idem */ }

const tamanho = execFileSync('du', ['-sh', destinoFinal], { encoding: 'utf8' }).split('\t')[0];
// o ditto mantém a data do Electron (1979): com a data de hoje, o Spotlight o mostra como recente
try { execFileSync('touch', [destinoFinal]); } catch { /* só a data */ }
console.log(`\n  ✓ ${destinoFinal.replace(os.homedir(), '~')} · ${tamanho}`);
console.log(`    abra pelo Launchpad ou pelo Spotlight — procure "${NOME}"\n`);
