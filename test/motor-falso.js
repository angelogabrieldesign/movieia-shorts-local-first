'use strict';

/**
 * Um motor de mentira, "instalado", numa pasta temporária: os testes não podem depender do motor
 * de verdade (centenas de MB) nem do que existe no computador de quem roda.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movieia-motor-'));
const cli = path.join(dir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
fs.mkdirSync(path.dirname(cli), { recursive: true });
fs.writeFileSync(cli, '');
fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"motor-falso"}');
fs.mkdirSync(path.join(dir, 'public', 'takes'), { recursive: true });
fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
process.env.MOVIEIA_MOTOR = dir;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
module.exports = dir;
