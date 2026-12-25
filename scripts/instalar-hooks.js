#!/usr/bin/env node
'use strict';

/**
 * Instala o hook pre-commit. Roda automaticamente no `npm install` (script "prepare"), para valer
 * também quando o repositório for clonado em outra máquina.
 */

const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const dirHooks = path.join(raiz, '.git', 'hooks');

if (!fs.existsSync(dirHooks)) {
  console.log('instalar-hooks: .git/hooks não encontrado — pulando');
  process.exit(0);
}

const destino = path.join(dirHooks, 'pre-commit');
const conteudo = `#!/bin/sh
# Instalado por scripts/instalar-hooks.js
exec node "$(dirname "$0")/../../scripts/pre-commit.js"
`;

try {
  fs.writeFileSync(destino, conteudo, { mode: 0o755 });
  console.log('✓ hook pre-commit instalado');
} catch (erro) {
  console.error(`instalar-hooks: falha ao instalar o hook: ${erro.message}`);
  process.exit(1);
}
