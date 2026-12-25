'use strict';

// Os testes numa pasta de dados temporária: nunca encostam na base de verdade, em qualquer sistema.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-teste-'));
const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2)], { cwd: path.join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, MOVIEIA_DIR_DADOS: dir } });
fs.rmSync(dir, { recursive: true, force: true });
process.exit(r.status ?? 1);
