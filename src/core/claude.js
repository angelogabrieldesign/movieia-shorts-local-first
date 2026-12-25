'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

/**
 * O Claude Code do computador, chamado pelo app: é o motor de todos os agentes.
 *
 * O `claude` local roda com a assinatura da pessoa, sem chave de API. O texto do agente é versionado
 * no app (`src/agentes/`), para todo computador usar o mesmo. O processo filho tem tempo-limite,
 * morre em grupo e não carrega o CLAUDE.md global, que pode ter contexto de outros trabalhos. O
 * leitor de JSON é genérico: cada agente diz quais chaves espera.
 *
 * O app só chama a IA quando a pessoa clica.
 */

/** Teto de cada chamada: 10 min. Um modelo grande escrevendo roteiro passa de 3 min. */
const TEMPO_LIMITE = 10 * 60 * 1000;

/** Frontmatter simples (`chave: valor`, comentário com `#`) e o corpo do agente (`src/agentes/…`). */
function lerAgente(arquivo) {
  const perfil = require('./perfil');
  const texto = perfil.preencher(fs.readFileSync(arquivo, 'utf8'), perfil.ler(require('./store/base').carregar()));
  const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`o agente em ${arquivo} não tem o cabeçalho (---) esperado`);
  const meta = {};
  for (const linha of m[1].split(/\r?\n/)) {
    if (/^\s*#/.test(linha) || !linha.includes(':')) continue;
    const i = linha.indexOf(':');
    let v = linha.slice(i + 1).trim();
    // valor entre aspas pode ter # dentro; sem aspas, o # começa o comentário
    const aspas = v.match(/^"([^"]*)"/);
    v = aspas ? aspas[1] : v.replace(/\s+#.*$/, '').trim();
    meta[linha.slice(0, i).trim()] = v;
  }
  const corpo = m[2].trim();
  if (!meta.name || !corpo) throw new Error(`o agente em ${arquivo} veio sem nome ou sem texto`);
  return { nome: meta.name, descricao: meta.description || '', modelo: meta.model || 'opus', tools: meta.tools || '', corpo };
}

/**
 * Texto que veio da IA, limpo antes de guardar: sem surrogate solto (um "\ud800" faz o
 * `encodeURIComponent` lançar e derruba a tela) e sem caractere de controle (fica a quebra de linha
 * e o tab). Vale para o objeto inteiro, em profundidade.
 */
function limparTexto(v) {
  if (typeof v === 'string') {
    const bem = typeof v.toWellFormed === 'function' ? v.toWellFormed() : v.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�');
    return bem.replace(/�/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  }
  if (Array.isArray(v)) return v.map(limparTexto);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [limparTexto(k), limparTexto(x)]));
  return v;
}

/**
 * O JSON da resposta. Vale o ÚLTIMO bloco ```json que é objeto e tem as `chaves` (um exemplo
 * citado antes não ganha do verdadeiro); sem cerca, do primeiro `{` ao último `}`.
 */
function extrairJson(texto, chaves = []) {
  const t = String(texto ?? '');
  const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const blocos = [...t.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/gi)];
  const lidos = [];
  let ultimoErro = null;
  for (const b of blocos) {
    try {
      const json = JSON.parse(b[1]);
      if (obj(json)) lidos.push(json);
    } catch (erro) {
      ultimoErro = erro;
    }
  }
  const completo = (j) => chaves.every((k) => k in j);
  const escolhido = [...lidos].reverse().find(completo) || lidos[lidos.length - 1];
  if (escolhido) return escolhido;
  if (blocos.length) throw new Error(`o bloco JSON da resposta não é JSON válido (${ultimoErro ? ultimoErro.message : 'não é um objeto'})`);
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('a resposta não trouxe bloco JSON nenhum');
  let json;
  try {
    json = JSON.parse(t.slice(a, b + 1));
  } catch (erro) {
    throw new Error(`o bloco JSON da resposta não é JSON válido (${erro.message})`);
  }
  if (!obj(json)) throw new Error('o JSON da resposta não é um objeto');
  return json;
}

/**
 * Onde está o `claude`. `MOVIEIA_CLAUDE_BIN` manda (os testes apontam para um claude falso; se o
 * caminho não existir, é "sem claude", nunca um palpite). Sem ela: `~/.local/bin`, que é onde o
 * instalador põe, e o PATH. O app aberto pelo Finder não herda o PATH do terminal, por isso o
 * caminho fixo vem antes.
 */
function acharClaude({ env = process.env, home = os.homedir(), plataforma = process.platform } = {}) {
  const existe = (f) => {
    try {
      return fs.statSync(f).isFile();
    } catch {
      return false;
    }
  };
  if (env.MOVIEIA_CLAUDE_BIN !== undefined) return env.MOVIEIA_CLAUDE_BIN && existe(env.MOVIEIA_CLAUDE_BIN) ? env.MOVIEIA_CLAUDE_BIN : null;
  const nome = plataforma === 'win32' ? 'claude.exe' : 'claude';
  const dirsPath = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  // No Windows, instalado pelo npm o claude vira "claude.cmd", que o app não roda sem shell. O
  // programa de verdade é o cli.js do pacote, ao lado do .cmd: o app o roda com o próprio Node.
  // Sem isto, a tela diz "não achei o Claude Code" com o claude funcionando no terminal.
  const doNpm = (dir) => path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  const candidatos = [
    path.join(home, '.local', 'bin', nome),
    path.join(home, '.claude', 'local', nome),
    ...(plataforma === 'win32'
      ? [env.APPDATA && doNpm(path.join(env.APPDATA, 'npm')), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'claude', nome)].filter(Boolean)
      : ['/opt/homebrew/bin/claude', '/usr/local/bin/claude']),
    ...dirsPath.map((d) => path.join(d, nome)),
    ...(plataforma === 'win32' ? dirsPath.map(doNpm) : []),
  ];
  return candidatos.find(existe) || null;
}

/**
 * Os argumentos, em array (sem shell). Escolhidos contra o `claude --help` da 2.1.284:
 *
 *  - `--system-prompt <corpo do agente>`: o corpo do agente troca o prompt padrão do
 *    Claude Code. `--agents` só aceita JSON (não o .md), e `--system-prompt-file` não aparece no
 *    help desta versão. O arquivo versionado continua sendo a fonte, lido a cada chamada;
 *  - `--model` do frontmatter; `--tools ""`: nenhuma ferramenta (o briefing vai no prompt; o
 *    agente não lê arquivo nem abre link);
 *  - `--output-format json`: o texto vem dentro de `result`, e `is_error` diz se o claude falhou
 *    (sem login, sem crédito) sem precisar adivinhar pela frase;
 *  - `--no-session-persistence`: o pedido não fica guardado nas conversas do claude;
 *  - `--strict-mcp-config` e `--disable-slash-commands`: sem servidor MCP e sem skill carregando.
 *    Fica mais rápido, e o pedido não passa por nenhum servidor além do Claude;
 *  - `--safe-mode`: sem CLAUDE.md, memória, hooks e plugins do usuário. O `~/.claude/CLAUDE.md`
 *    de quem usa pode ter contexto de outro trabalho, e entraria na análise. Para conferir sem
 *    chamar o modelo: o `/context` local de `claude -p` lista "Memory files: ~/.claude/CLAUDE.md"
 *    sem a flag e nada com ela, e o system prompt continua o nosso.
 *
 * O prompt vai pela entrada padrão, não como argumento: não tem limite de tamanho de linha de
 * comando (o Windows corta em 32 mil caracteres) e não aparece na lista de processos.
 */
function argumentos(agente, { verImagensEm } = {}) {
  // `verImagensEm` (os agentes que ENXERGAM: olho e privacidade): só a ferramenta de leitura, só
  // nessa pasta temporária de quadros. Sem isso, nenhuma ferramenta.
  const ferramentas = verImagensEm ? ['--tools', 'Read', '--allowedTools', 'Read', '--add-dir', verImagensEm] : ['--tools', ''];
  return ['-p', '--model', agente.modelo, '--system-prompt', agente.corpo, ...ferramentas, '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands', '--safe-mode'];
}

/**
 * O ambiente do claude filho, sem as variáveis de uma sessão do Claude Code aberta: rodando a CLI
 * de dentro de uma, o filho se acharia "sessão aninhada".
 */
function ambiente(env = process.env) {
  const limpo = { ...env };
  for (const k of Object.keys(limpo)) {
    if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(ENTRYPOINT|SSE_PORT|EXECPATH|CHILD_SESSION|SESSION_\w+|MESSAGING_\w+))$/.test(k)) delete limpo[k];
  }
  return limpo;
}

/**
 * Roda o claude uma vez. Nunca lança: devolve `{ ok, texto }` ou `{ ok: false, motivo }`, com
 * motivo legível, que é o que vai para a tela quando dá errado.
 */
function chamarClaude({ bin, args: argsOriginais, stdin, tempoLimite = TEMPO_LIMITE, cwd = os.tmpdir(), folgaDoFim = 2000, aoSaida = null }) {
  let args = argsOriginais;
  return new Promise((resolve) => {
    let feito = false;
    const relogios = [];
    const fim = (r) => {
      if (feito) return;
      feito = true;
      for (const t of relogios) {
        if (t && t.apagar) fs.rmSync(t.apagar, { force: true });
        else clearTimeout(t);
      }
      resolve(r);
    };
    // Grupo de processos: um neto que herdou a saída segurava o "close" para sempre e ficava órfão.
    // O claude abre o próprio grupo e é ele inteiro que morre. No Windows não há grupo por sinal: lá
    // vale o kill do processo.
    const grupo = process.platform !== 'win32';
    const matar = (sinal) => {
      try {
        if (grupo) process.kill(-filho.pid, sinal);
        else filho.kill(sinal);
      } catch {
        // já tinha saído
      }
    };
    // O texto do agente vai por ARQUIVO: com a bíblia junto pode passar de 27 mil caracteres, e o
    // Windows corta a linha de comando em ~32 mil. O arquivo some quando o claude termina.
    let promptArq = null;
    const iSp = args.indexOf('--system-prompt');
    if (iSp >= 0) {
      promptArq = path.join(os.tmpdir(), `movieia-agente-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.md`);
      fs.writeFileSync(promptArq, args[iSp + 1]);
      args = [...args.slice(0, iSp), '--system-prompt-file', promptArq, ...args.slice(iSp + 2)];
      relogios.push({ apagar: promptArq });
    }
    // cli.js (o claude do npm no Windows): roda com o próprio Node do app
    const comoNode = /\.js$/i.test(bin);
    const env = ambiente();
    if (comoNode && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
    let filho;
    try {
      filho = spawn(comoNode ? process.execPath : bin, comoNode ? [bin, ...args] : args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true, detached: grupo });
    } catch (erro) {
      resolve({ ok: false, motivo: `não consegui abrir o claude (${bin}): ${erro.message}` });
      return;
    }
    const saida = [];
    const erros = [];
    let estourou = false;
    relogios.push(setTimeout(() => {
      estourou = true;
      matar('SIGTERM');
      relogios.push(setTimeout(() => matar('SIGKILL'), 3000));
      // o prazo SEMPRE resolve: nem um processo que ignora os sinais segura a fila
      relogios.push(setTimeout(() => fim({ ok: false, motivo: `o claude passou de ${Math.round(tempoLimite / 1000)} s sem terminar e não respondeu nem ao SIGKILL` }), 6000));
    }, tempoLimite));
    // `aoSaida`: quem quer mostrar a resposta enquanto ela é escrita recebe cada pedaço na hora
    filho.stdout.on('data', (c) => { saida.push(c); if (aoSaida) { try { aoSaida(c.toString('utf8')); } catch { /* quem escuta não derruba a chamada */ } } });
    filho.stderr.on('data', (c) => erros.push(c));
    filho.stdin.on('error', () => {}); // o claude que morre cedo fecha a entrada no meio da escrita
    filho.on('error', (erro) => fim({ ok: false, motivo: erro.code === 'ENOENT' ? `não achei o claude em ${bin}` : `o claude não abriu: ${erro.message}` }));
    // o claude saiu mas um neto segura a saída: espera a folga, mata o grupo e fecha com o que veio
    filho.on('exit', (codigo, sinal) => {
      relogios.push(setTimeout(() => {
        matar('SIGKILL');
        terminar(codigo, sinal);
      }, folgaDoFim));
    });
    filho.on('close', (codigo, sinal) => terminar(codigo, sinal));
    function terminar(codigo, sinal) {
      if (feito) return;
      const stdout = Buffer.concat(saida).toString('utf8');
      const stderr = Buffer.concat(erros).toString('utf8').trim();
      // o que o claude chegou a dizer no stderr ajuda a separar "lento" de "travado"
      if (estourou) return fim({ ok: false, motivo: `o claude passou de ${Math.round(tempoLimite / 1000)} s sem terminar e foi interrompido${stderr ? ` (stderr: ${stderr.slice(-300)})` : ' (sem nada no stderr)'}` });
      let r = null;
      try {
        r = JSON.parse(stdout);
      } catch {
        // sem JSON: ou é texto puro, ou é erro — decide abaixo pelo código de saída
      }
      if (r && typeof r === 'object' && 'result' in r) {
        if (r.is_error) return fim({ ok: false, motivo: `o claude respondeu com erro: ${String(r.result || r.subtype || 'sem mensagem').slice(0, 400)}` });
        return fim({ ok: true, texto: String(r.result ?? '') });
      }
      if (codigo !== 0) {
        // O claude deslogado sai com código 1 e escreve o aviso na SAÍDA, não no stderr. Junta os dois e,
        // se for login, diz o que fazer.
        const dito = (stderr || stdout.trim()).slice(-400);
        if (/log ?in|logged|auth|credential|token/i.test(dito) || !dito) return fim({ ok: false, motivo: `o Claude Code deste computador não respondeu${dito ? ` (${dito})` : ''} — se ficou deslogado, abra o terminal, rode "claude" e faça /login` });
        return fim({ ok: false, motivo: `o claude saiu com ${codigo === null ? `sinal ${sinal}` : `código ${codigo}`}: ${dito}` });
      }
      return fim({ ok: true, texto: stdout });
    }
    filho.stdin.end(stdin);
  });
}


// ── a resposta em fluxo ───────────────────────────────────────────────────────────────

/** Os mesmos argumentos, mas com a saída evento a evento (para mostrar o texto enquanto é escrito). */
function emFluxo(args) {
  const a = [...args];
  const i = a.indexOf('--output-format');
  if (i >= 0) a.splice(i, 2);
  return [...a, '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
}

/**
 * Junta os pedaços de texto de um fluxo. Devolve uma função que recebe a saída crua (que chega
 * cortada em qualquer ponto) e chama `aoTexto` com o texto acumulado a cada pedaço novo.
 */
function leitorDeFluxo(aoTexto) {
  let resto = '';
  let texto = '';
  return (pedaco) => {
    resto += pedaco;
    const linhas = resto.split('\n');
    resto = linhas.pop();
    let mudou = false;
    for (const l of linhas) {
      let e;
      try { e = JSON.parse(l); } catch { continue; }
      const d = e?.event?.delta;
      if (e?.type === 'stream_event' && d?.type === 'text_delta' && typeof d.text === 'string') { texto += d.text; mudou = true; }
    }
    if (mudou) aoTexto(texto);
  };
}

/** O resultado final de uma saída em fluxo, no mesmo formato de `chamarClaude` sem fluxo. */
function resultadoDoFluxo(r) {
  if (!r.ok) return r;
  let fim = null;
  for (const l of String(r.texto).split('\n')) {
    if (!l.includes('"type":"result"')) continue;
    try { const e = JSON.parse(l); if (e.type === 'result') fim = e; } catch { /* linha cortada */ }
  }
  if (!fim) return { ok: false, motivo: 'o claude terminou sem entregar a resposta' };
  if (fim.is_error) return { ok: false, motivo: `o claude respondeu com erro: ${String(fim.result || fim.subtype || 'sem mensagem').slice(0, 400)}` };
  return { ok: true, texto: String(fim.result ?? '') };
}

/**
 * De um JSON ainda pela metade, o valor (parcial) de um campo de texto. É o que deixa mostrar a
 * "resposta" do Diretor sendo escrita, mesmo ele respondendo em JSON.
 */
function campoParcial(textoJson, campo) {
  const m = new RegExp(`"${campo}"\\s*:\\s*"`).exec(textoJson);
  if (!m) return '';
  let saida = '';
  for (let i = m.index + m[0].length; i < textoJson.length; i++) {
    const c = textoJson[i];
    if (c === '"') break;
    if (c !== '\\') { saida += c; continue; }
    const n = textoJson[i + 1];
    if (n === undefined) break; // a barra chegou, o resto ainda não
    if (n === 'u') {
      const hex = textoJson.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      saida += String.fromCharCode(parseInt(hex, 16));
      i += 5;
    } else { saida += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '' : n; i++; }
  }
  return saida;
}

module.exports = { emFluxo, leitorDeFluxo, resultadoDoFluxo, campoParcial, TEMPO_LIMITE, lerAgente, limparTexto, extrairJson, acharClaude, argumentos, ambiente, chamarClaude };
