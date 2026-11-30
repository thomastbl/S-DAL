#!/usr/bin/env node
// Plugin S-DAL — aiguilleur des garde-fous.
//
// Le plugin ne contient pas les garde-fous : chaque projet S-DAL a les siens, dans .claude/hooks/, réglés par son
// project.config.json. Dans une session où Claude Code ne lit pas les réglages du dépôt (fil cloud de Projects, projet
// ouvert depuis un dossier parent), ce script retrouve le projet et lance SES garde-fous, avec la même entrée.
//
// Trois règles :
//   1. Hors d'un projet S-DAL, le plugin ne fait rien.
//   2. Si les garde-fous du dépôt tournent déjà dans cette session (ils laissent une marque), le plugin ne les relance pas.
//   3. Un garde-fou introuvable ou en panne refuse l'action au lieu de la laisser passer.
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, relative, isAbsolute, sep, parse } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HOOK = process.argv[2] ?? '';
const PLUGIN_ROOT = resolve(process.env.CLAUDE_PLUGIN_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
const GUARDS = ['guard-bash', 'guard-files', 'guard-read'];
const TIMEOUT = { 'post-tool': 120_000 }[HOOK] ?? 25_000;

let raw = '';
try { raw = readFileSync(0, 'utf8'); } catch { raw = ''; }
let input = {};
try { input = JSON.parse(raw || '{}'); } catch { input = {}; }
const sid = String(input.session_id ?? 'local').replace(/[^\w-]/g, '');

const out = (obj) => { process.stdout.write(JSON.stringify(obj)); process.exit(0); };
const decide = (decision, reason) => out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
const inside = (child, parent) => { const r = relative(parent, child); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

/* ------------------------------------------------------------------ où est le projet ? */
/**
 * Un projet S-DAL : un dossier équipé de S-DAL ET initialisé pour un type de projet (au moins une pile dans
 * project.config.json). Le dossier S-DAL d'origine, qui sert de modèle, n'a aucune pile : ce n'est pas un projet,
 * et le plugin l'ignore. Les garde-fous de son propre dépôt continuent de le protéger dans une session locale.
 */
function isProject(dir) {
  if (!existsSync(join(dir, 'project.config.json')) || !existsSync(join(dir, 'checks', 'lib.mjs')) || !existsSync(join(dir, '.claude', 'hooks', 'lib.mjs'))) return false;
  try {
    const cfg = JSON.parse(readFileSync(join(dir, 'project.config.json'), 'utf8'));
    return Array.isArray(cfg.stacks) && cfg.stacks.length > 0;
  } catch { return true; }   // configuration illisible : dans le doute, on protège
}
function walkUp(start) {
  let dir = resolve(start);
  const { root } = parse(dir);
  for (let i = 0; i < 40; i += 1) {
    if (isProject(dir)) return dir;
    if (dir === root) return null;
    dir = dirname(dir);
  }
  return null;
}
/** Projets S-DAL sous un dossier, jusqu'à deux niveaux (un fil cloud clone ses dépôts sous son dossier de travail). */
function below(base) {
  const found = [];
  const skip = (name) => name.startsWith('.') || name === 'node_modules';
  let seen = 0;
  const list = (dir) => { try { return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !skip(d.name)).map((d) => join(dir, d.name)); } catch { return []; } };
  for (const one of list(base)) {
    if ((seen += 1) > 150) break;
    if (isProject(one)) { found.push(one); continue; }
    for (const two of list(one)) { if ((seen += 1) > 600) break; if (isProject(two)) found.push(two); }
  }
  return found;
}
const cwd = resolve(input.cwd ?? process.cwd());
const bases = [...new Set([cwd, process.env.CLAUDE_PROJECT_DIR ? resolve(process.env.CLAUDE_PROJECT_DIR) : null].filter(Boolean))];
/** Tous les projets S-DAL que cette session peut toucher : au-dessus du dossier courant, ou juste en dessous. */
function sessionRoots() {
  const cache = join(tmpdir(), `sdal-roots-${sid}.json`);
  try {
    const c = JSON.parse(readFileSync(cache, 'utf8'));
    if (Date.now() - c.at < 20_000 && c.bases.join('|') === bases.join('|')) return c.roots.filter(isProject);
  } catch { /* pas de cache */ }
  const roots = [...new Set([...bases.map(walkUp).filter(Boolean), ...bases.flatMap(below)])];
  try { writeFileSync(cache, JSON.stringify({ at: Date.now(), bases, roots })); } catch { /* cache facultatif */ }
  return roots;
}

const filePath = input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? null;
const absFile = filePath ? (isAbsolute(filePath) ? resolve(filePath) : resolve(cwd, filePath)) : null;
const everyRoot = sessionRoots();
// Un outil qui vise un fichier ne concerne que le projet de ce fichier.
const targets = absFile ? [walkUp(dirname(absFile))].filter(Boolean) : everyRoot;
if (!targets.length && !everyRoot.length) process.exit(0);          // règle 1 : pas de projet S-DAL ici

/* ------------------------------------------------------------------ les garde-fous du dépôt tournent-ils déjà ? */
function nativeActive(root) {
  const state = join(root, '.claude', 'state');
  const native = join(state, `native-${sid}`);
  const seen = join(state, `plugin-${sid}`);
  if (existsSync(native)) return true;
  if (!existsSync(seen)) {
    // Premier événement de la session : les deux jeux de garde-fous démarrent ensemble. On laisse à celui du dépôt
    // le temps de poser sa marque, une seule fois.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    try { mkdirSync(state, { recursive: true }); writeFileSync(seen, new Date().toISOString()); } catch { /* marque facultative */ }
    return existsSync(native);
  }
  return false;
}
const active = targets.filter((root) => !nativeActive(root));
const guarded = everyRoot.filter((root) => !existsSync(join(root, '.claude', 'state', `native-${sid}`)));
if (!active.length && !guarded.length) process.exit(0);             // règle 2 : le dépôt s'en occupe

/* ------------------------------------------------------------------ protections propres au plugin */
const command = String(input.tool_input?.command ?? '');
if (HOOK === 'guard-files' && absFile && inside(absFile, PLUGIN_ROOT)) {
  decide('deny', 'Bloqué : ce fichier appartient au plugin S-DAL (garde-fous, commandes, sous-agents). Il est réservé à l\'humain.');
}
if (HOOK === 'guard-bash') {
  const plugin = PLUGIN_ROOT.split(sep).join('/');
  const flat = command.split('\\').join('/');
  if (flat.includes(plugin) || /\.claude\/plugins\//.test(flat)) decide('deny', 'Bloqué : cette commande vise le dossier du plugin S-DAL, réservé à l\'humain.');
  // Ce que les réglages du dépôt interdisent d'habitude, et qu'un fil cloud ne lit pas.
  if (/(^|[;&|]\s*)sudo\s/.test(command)) decide('deny', 'Bloqué : sudo n\'est pas autorisé dans un projet S-DAL.');
  if (/\bgit\s+push\b[^;&|]*\s((--force(-with-lease)?|-f)(\s|$)|\+\S)/.test(command)) decide('deny', 'Bloqué : réécrire un historique partagé (git push --force, +branche) est réservé à l\'humain.');
  if (/checks\/run\.mjs\s+[^;&|]*--relock|scripts\/(init|configure|adopt|update)\.mjs|tools\/(dashboard|approve|assistant)\.mjs/.test(flat)) {
    decide('deny', 'Bloqué : cette commande est réservée à l\'humain (approbation, configuration ou validation des fichiers de gouvernance).');
  }
  if (/\bgh\s+pr\s+merge\b|\bnpm\s+publish\b/.test(command)) decide('ask', 'Fusionner une PR ou publier un paquet demande l\'accord de l\'humain.');
}
if (HOOK === 'guard-read' && absFile && active.length) {
  const rel = relative(active[0], absFile).split(sep).join('/');
  if (/(^|\/)\.env(\.|$)/.test(rel) && !rel.endsWith('.env.example')) decide('deny', 'Bloqué : les fichiers .env contiennent des secrets.');
  if (/\.(pem|key)$/.test(rel) || /^secrets\//.test(rel)) decide('deny', 'Bloqué : ce fichier contient des secrets.');
}
if (!active.length) process.exit(0);

/* ------------------------------------------------------------------ lancer le garde-fou du projet */
/** Commande récrite comme si elle était lancée depuis la racine du projet : les garde-fous raisonnent en chemins relatifs. */
function fromRoot(text, root) {
  const abs = root.split(sep).join('/');
  let t = text.split(`${abs}/`).join('').split(abs).join('.');
  const rel = relative(cwd, root).split(sep).join('/');
  if (rel && !rel.startsWith('..')) {
    const esc = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(`(^|[\\s"'=(;&|])(?:\\./)?${esc}/`, 'g'), '$1').replace(new RegExp(`(^|[\\s"'=(;&|])(?:\\./)?${esc}(?=$|[\\s"';&|)])`, 'g'), '$1.');
  }
  return t;
}
function run(root, name, payload = raw) {
  const script = join(root, '.claude', 'hooks', `${name}.mjs`);
  if (!existsSync(script)) return { missing: true };
  const r = spawnSync(process.execPath, [script], {
    cwd: root, input: payload, encoding: 'utf8', timeout: TIMEOUT,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, SDAL_VIA_PLUGIN: '1' },
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', failed: r.error || r.status === null };
}
const isGuard = GUARDS.includes(HOOK);
const failClosed = (root, why) => decide('deny', `Bloqué par sécurité : le garde-fou « ${HOOK} » du projet ${root} ${why}. Signale-le à l'humain : les fichiers de .claude/hooks/ ont peut-être été modifiés.`);

if (HOOK === 'subagent-stop' && !/(^|:)reviewer$/.test(String(input.agent_type ?? ''))) process.exit(0);

let first = null;
for (const root of active) {
  let payload = raw;
  if (HOOK === 'guard-bash' && command && !inside(cwd, root)) payload = JSON.stringify({ ...input, tool_input: { ...input.tool_input, command: fromRoot(command, root) } });
  // Un chemin relatif est relatif au dossier de la session, pas à la racine du projet : on le donne en entier au garde-fou.
  if (absFile && filePath !== absFile) {
    const key = input.tool_input?.file_path !== undefined ? 'file_path' : 'notebook_path';
    payload = JSON.stringify({ ...input, tool_input: { ...input.tool_input, [key]: absFile } });
  }
  const names = [HOOK];
  if ((HOOK === 'guard-files' || HOOK === 'guard-bash') && /(^|:)tester$/.test(String(input.agent_type ?? ''))) names.push('guard-tester');
  for (const name of names) {
    const r = run(root, name, payload);
    if (r.missing) { if (isGuard) failClosed(root, 'est introuvable'); continue; }
    if (r.status === 2) { process.stderr.write(r.stderr); process.exit(2); }
    if (r.failed || r.status !== 0) {
      if (isGuard) failClosed(root, `a échoué (${(r.stderr || 'sans message').trim().split('\n').pop().slice(0, 200)})`);
      continue;
    }
    const text = r.stdout.trim();
    if (!text) continue;
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const verdict = parsed?.hookSpecificOutput?.permissionDecision;
    if (verdict === 'deny' || verdict === 'ask' || parsed?.decision === 'block') { process.stdout.write(text); process.exit(0); }
    if (!first) first = { text, parsed };
  }
}

if (HOOK === 'session-start') {
  const note = 'S-DAL est fourni ici par son plugin. Les commandes portent son nom : /s-dal:vision, /s-dal:spec, /s-dal:implement, /s-dal:review, /s-dal:flush, /s-dal:adr, /s-dal:auto '
    + '(là où un document du projet écrit /spec ou /auto, lis /s-dal:spec ou /s-dal:auto). Les sous-agents s\'appellent s-dal:planner, s-dal:tester et s-dal:reviewer. '
    + `Projet${active.length > 1 ? 's' : ''} S-DAL de cette session : ${active.join(', ')}. Place-toi à la racine du projet avant de lancer une commande. `
    + 'En mode complet, l\'approbation d\'une spec se fait sur l\'ordinateur de l\'humain : pousse la branche, puis demande-lui de l\'approuver depuis son tableau de bord. '
    + 'En mode simple (annoncé ci-dessus par le projet), tu appliques /s-dal:auto de toi-même dès qu\'une demande change le code, et l\'humain répond à tes questions dans ce fil.';
  const base = first?.parsed?.hookSpecificOutput ? first.parsed : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: first?.text ?? '' } };
  base.hookSpecificOutput.additionalContext = [base.hookSpecificOutput.additionalContext, note].filter(Boolean).join('\n\n');
  out(base);
}
if (first) process.stdout.write(first.text);
process.exit(0);
