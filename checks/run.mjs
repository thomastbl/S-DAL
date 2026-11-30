#!/usr/bin/env node
// Point d'entrée unique des contrôles déterministes. Le même script tourne dans les hooks, en local,
// dans les hooks git et en CI.
//
//   node checks/run.mjs                 tous les contrôles
//   node checks/run.mjs --changed       contrôles par fichier limités aux fichiers modifiés
//   node checks/run.mjs --files a b     mode hook : contrôles rapides sur ces fichiers
//   node checks/run.mjs --strict        tout avertissement devient bloquant (utilisé par /review)
//   node checks/run.mjs --only lint,architecture
//   node checks/run.mjs --fast          sans tests, duplication, sécurité ni performance (hook pre-commit)
//   node checks/run.mjs --report        historique local : aide à décider quels contrôles rendre bloquants
//   node checks/run.mjs --relock        HUMAIN UNIQUEMENT : valide les fichiers de gouvernance relus
import { appendFileSync, mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, changedFiles, rel, writeLog, STATE_DIR, effectiveGate, modeOf } from './lib.mjs';
import { governanceChecks, governanceForFiles, relock } from './governance.mjs';
import { codeChecks, stackLabel } from './code.mjs';
import { assertHuman } from '../tools/human-only.mjs';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const HISTORY = join(STATE_DIR, 'check-history.jsonl');
const cfg = loadConfig();
const gate = effectiveGate(cfg);

if (flag('--relock')) {
  assertHuman('la validation des fichiers de gouvernance', { tty: false });
  console.log(`integrity.lock mis à jour (${relock(cfg)} fichiers). Commiter ce fichier avec les changements relus.`);
  process.exit(0);
}

if (flag('--report')) {
  if (!existsSync(HISTORY)) { console.log('Aucun historique local pour l\'instant.'); process.exit(0); }
  const stats = {};
  for (const line of readFileSync(HISTORY, 'utf8').split('\n').filter(Boolean)) {
    for (const [id, state] of Object.entries(JSON.parse(line).results)) {
      const s = (stats[id] ??= { ok: 0, fail: 0, skip: 0 });
      s[state] += 1;
    }
  }
  console.log('Historique local des contrôles (étape 4 : rendre bloquants ceux dont le signal est fiable)\n');
  console.log('contrôle'.padEnd(22), 'niveau'.padEnd(8), 'ok'.padStart(5), 'échecs'.padStart(7), 'ignorés'.padStart(8), ' conseil');
  for (const [id, s] of Object.entries(stats).sort()) {
    const level = gate.checks[id] ?? 'error';
    const rate = s.fail / Math.max(1, s.ok + s.fail);
    const advice = level === 'warn' && s.ok + s.fail >= 10 && rate < 0.2 ? '→ peut passer à « error »' : level === 'error' && rate > 0.5 ? '→ beaucoup d\'échecs : faux positifs ? (docs/quality/false-positives.md)' : '';
    console.log(id.padEnd(22), level.padEnd(8), String(s.ok).padStart(5), String(s.fail).padStart(7), String(s.skip).padStart(8), ` ${advice}`);
  }
  process.exit(0);
}

const strict = flag('--strict');
const enforce = strict || gate.mode === 'enforce';
const fileMode = flag('--files');
const files = fileMode ? args.slice(args.indexOf('--files') + 1).filter((a) => !a.startsWith('--')).map(rel) : flag('--changed') ? changedFiles() : null;
const only = opt('--only')?.split(',');
const fast = flag('--fast') || fileMode;
const SLOW = new Set(['tests', 'duplication', 'security', 'perf']);
const MAX_DETAIL_LINES = 12;

function plan() {
  const jobs = [];
  for (const c of fileMode ? governanceForFiles(files) : governanceChecks) jobs.push({ id: c.id, label: c.id, exec: () => c.run({ cfg, files }) });
  for (const c of codeChecks) {
    if (fast && SLOW.has(c.id)) continue;
    if (c.perStack) for (const stack of cfg.stacks) jobs.push({ id: c.id, label: `${c.id} [${stackLabel(stack)}]`, exec: () => c.run({ cfg, stack, files, fileMode }) });
    else if (!(fileMode && c.id === 'duplication')) jobs.push({ id: c.id, label: c.id, exec: () => c.run({ cfg, files }) });
  }
  return jobs.filter((j) => (gate.checks[j.id] ?? 'error') !== 'off' && (!only || only.includes(j.id)));
}

const results = [];
for (const job of plan()) {
  let r;
  try { r = job.exec(); } catch (e) { r = { ok: false, summary: `le contrôle a planté : ${e.message}`, details: e.stack ?? '' }; }
  results.push({ ...job, ...r, level: strict ? 'error' : (gate.checks[job.id] ?? 'error') });
}

// Sortie compacte : chaque ligne coûte du contexte à l'agent. Le détail complet va dans .claude/state/logs.
const out = [];
const modeLabel = `${strict ? 'strict' : enforce ? 'bloquant' : 'avertissement (rien ne bloque)'}${modeOf(cfg) === 'simple' ? ' · mode simple' : ''}`;
if (!fileMode) out.push(`Contrôles — mode ${modeLabel}`);
if (!cfg.stacks.length && !fileMode) out.push('  ! aucune pile initialisée : node scripts/init.mjs --list');
let blocking = 0; let warnings = 0;
for (const r of results) {
  if (fileMode && r.ok) continue;
  const tag = r.skipped ? 'ignoré' : r.ok ? 'ok' : r.level === 'error' ? 'ÉCHEC' : 'avert';
  if (!r.ok) { if (r.level === 'error') blocking += 1; else warnings += 1; }
  out.push(`  [${tag.padEnd(6)}] ${r.label.padEnd(24)} ${r.summary}`);
  if (!r.ok && r.details) {
    const lines = r.details.split('\n').filter(Boolean);
    for (const l of lines.slice(0, MAX_DETAIL_LINES)) out.push(`      ${l}`);
    if (lines.length > MAX_DETAIL_LINES) out.push(`      … ${lines.length - MAX_DETAIL_LINES} ligne(s) de plus : ${writeLog(r.label, r.details)}`);
  }
}
if (!fileMode) out.push(`Résultat : ${blocking} bloquant(s), ${warnings} avertissement(s)${!enforce && blocking ? ' — non bloquant en mode avertissement' : ''}`);
if (out.length) console.log(out.join('\n'));

if (!fileMode && !only) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const summary = Object.fromEntries(results.map((r) => [r.id, r.skipped ? 'skip' : r.ok ? 'ok' : 'fail']));
    appendFileSync(HISTORY, `${JSON.stringify({ t: new Date().toISOString(), results: summary })}\n`);
    writeFileSync(join(STATE_DIR, 'last-checks.json'), JSON.stringify({
      t: new Date().toISOString(), mode: modeLabel, blocking, warnings,
      results: results.map((r) => ({ id: r.id, label: r.label, level: r.level, state: r.skipped ? 'ignoré' : r.ok ? 'ok' : r.level === 'error' ? 'échec' : 'avertissement', summary: r.summary, details: (r.details ?? '').split('\n').slice(0, 40).join('\n') })),
    }));
  } catch { /* historique facultatif */ }
}
if (process.env.GITHUB_STEP_SUMMARY && !fileMode) {
  const rows = results.map((r) => `| ${r.skipped ? '⏭️' : r.ok ? '✅' : r.level === 'error' ? '❌' : '⚠️'} | ${r.label} | ${r.summary.replace(/\|/g, '/')} |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Porte de qualité (${modeLabel})\n\n| | Contrôle | Résultat |\n|---|---|---|\n${rows.join('\n')}\n`);
}
if (process.env.GITHUB_ACTIONS) {
  for (const r of results.filter((x) => !x.ok)) console.log(`::${r.level === 'error' && enforce ? 'error' : 'warning'} title=${r.label}::${r.summary}`);
}

const failed = fileMode ? results.some((r) => !r.ok && r.level === 'error') : enforce && blocking > 0;
process.exit(failed ? 1 : 0);
