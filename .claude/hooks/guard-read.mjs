#!/usr/bin/env node
// PreToolUse(Read) — mutation d'arguments : une lecture sans limite d'un gros fichier est bornée avant exécution,
// pour que les sorties d'outils ne saturent pas le contexte.
import { existsSync, statSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { readInput, emit, loadConfig, ROOT } from './lib.mjs';

const input = readInput();
const ti = input.tool_input ?? {};
const max = loadConfig().context?.readMaxLines ?? 800;
if (!ti.file_path || ti.limit || ti.offset || ti.pages) process.exit(0);
const abs = isAbsolute(ti.file_path) ? ti.file_path : resolve(ROOT, ti.file_path);
if (!existsSync(abs) || !statSync(abs).isFile() || /\.(png|jpe?g|gif|webp|pdf|ipynb)$/i.test(abs)) process.exit(0);
const size = statSync(abs).size;
if (size < max * 20) process.exit(0);
const lines = size > 5_000_000 ? Infinity : readFileSync(abs, 'utf8').split('\n').length;
if (lines <= max) process.exit(0);

emit({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    updatedInput: { ...ti, limit: max },
    additionalContext: `[Garde-fou contexte] ${ti.file_path} fait ${Number.isFinite(lines) ? lines : 'plus de 100 000'} lignes : lecture bornée aux ${max} premières. `
      + 'Pour la suite, utilise offset/limit, Grep, ou une extraction ciblée : node tools/ctx.mjs symbol <Nom>.',
  },
});
