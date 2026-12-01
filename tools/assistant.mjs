#!/usr/bin/env node
// Assistant S-DAL, réservé à l'humain : créer un projet, équiper un projet existant, annuler, ouvrir un tableau de bord.
// Il remplace la ligne de commande pour l'installation.
//   Double-clic sur le lanceur « S-DAL » à la racine de ce dossier, ou : node tools/assistant.mjs [--port 4750] [--no-open]
//
// Mêmes protections que le tableau de bord (tools/local-ui.mjs) : refuse de démarrer dans un shell d'agent ou sans
// terminal, n'écoute que cette machine, vérifie l'hôte et l'origine, exige un jeton de session, n'interprète aucun
// contenu comme du HTML. Il n'exécute que les scripts de ce dossier (init, adopt) et les lanceurs des projets inscrits.
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { assertHuman } from './human-only.mjs';
import { HOST, send, readBody, createPairing, listenOnFreePort, openBrowser, openFolder, openTerminal } from './local-ui.mjs';
import { folderLag, updateFolder } from './branches.mjs';

assertHuman('l\'assistant S-DAL');

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = join(TEMPLATE, 'tools', 'assistant');
const args = process.argv.slice(2);
const WANTED = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) || null : null;
const OPEN = !args.includes('--no-open');
const REGISTRY = join(homedir(), '.s-dal', 'projects.json');
const HUB_LAUNCHERS = new Set(['S-DAL.cmd', 'S-DAL.command', 'S-DAL.sh']);
const NAME = /^[a-z0-9][a-z0-9-]{0,48}$/;
let PORT = WANTED || 4750; let HOSTS = new Set(); let ORIGINS = new Set();
let lastRequest = Date.now();

const say = (msg) => console.log(`${new Date().toLocaleTimeString('fr-FR')}  ${msg}`);
const pairing = createPairing({ auto: OPEN && !args.includes('--code'), say, onLockout: () => process.exit(4) });
const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const run = (cmd, argv, cwd, timeout = 120_000) => spawnSync(cmd, argv, { cwd, encoding: 'utf8', timeout, windowsHide: true });
const node = (argv, cwd, timeout) => run(process.execPath, argv, cwd, timeout);
const found = new Map();
const has = (cmd) => {
  // Mémorisé seulement quand l'outil est trouvé : un outil installé pendant que l'assistant tourne est vu au prochain affichage.
  if (found.get(cmd)) return true;
  const r = spawnSync(cmd, ['--version'], { encoding: 'utf8', timeout: 8000, shell: process.platform === 'win32', windowsHide: true });
  if (r.status === 0) found.set(cmd, true);
  return r.status === 0;
};

/* ---------------------------------------------------------------- types de projet */

const ABOUT = {
  'game-godot': { titre: 'Jeu Godot', pour: 'Un jeu Godot 4 en GDScript.', outils: 'gdlint, gdformat' },
  'game-unity': { titre: 'Jeu Unity', pour: 'Un jeu Unity en C#.', outils: 'à renseigner plus tard' },
  'game-roblox': { titre: 'Jeu Roblox', pour: 'Un jeu Roblox en Luau, avec Rojo.', outils: 'selene, stylua' },
  'web-ts': { titre: 'Application web', pour: 'Une application web ou un service Node en TypeScript.', outils: 'ESLint, tsc, Vitest' },
  'api-go': { titre: 'API en Go', pour: 'Une API ou un service en Go.', outils: 'golangci-lint, go test' },
  python: { titre: 'Programme Python', pour: 'Un service, un outil ou un programme IA en Python.', outils: 'ruff, mypy, pytest' },
  generic: { titre: 'Autre projet', pour: 'Tout autre langage : seuls les contrôles universels sont actifs.', outils: 'à renseigner plus tard' },
};
const ORDER = ['game-godot', 'game-unity', 'game-roblox', 'web-ts', 'api-go', 'python', 'generic'];
function presets() {
  const dir = join(TEMPLATE, 'presets');
  const found = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => readJson(join(dir, f), null)).filter((p) => p?.id);
  return found.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).map((p) => ({ id: p.id, label: p.label, ...(ABOUT[p.id] ?? { titre: p.id, pour: p.label, outils: '' }), install: p.stack?.install || '', note: p.note || '' }));
}

/** Devine le type d'un projet existant d'après ses fichiers. */
function detect(dir) {
  const here = (name) => existsSync(join(dir, name));
  const names = (() => { try { return readdirSync(dir); } catch { return []; } })();
  const found = [];
  if (here('project.godot')) found.push({ id: 'game-godot', indice: 'project.godot' });
  if (here('Assets') && here('ProjectSettings')) found.push({ id: 'game-unity', indice: 'Assets et ProjectSettings' });
  if (names.some((n) => n.endsWith('.project.json'))) found.push({ id: 'game-roblox', indice: 'fichier .project.json' });
  if (here('go.mod')) found.push({ id: 'api-go', indice: 'go.mod' });
  if (here('package.json')) found.push({ id: 'web-ts', indice: here('tsconfig.json') ? 'package.json et tsconfig.json' : 'package.json' });
  if (['pyproject.toml', 'requirements.txt', 'setup.py'].some(here)) found.push({ id: 'python', indice: 'fichiers Python' });
  return found;
}

/* ---------------------------------------------------------------- projets inscrits */

const config = (dir) => readJson(join(dir, 'project.config.json'), null);
const equipped = (dir) => Boolean(config(dir)?.stacks?.length) && existsSync(join(dir, 'tools', 'dashboard.mjs'));
const backupsOf = (dir) => { try { return readdirSync(dirname(dir)).filter((n) => n.startsWith(`${basename(dir)}-avant-template-`)).sort(); } catch { return []; } };
function registry() { const list = readJson(REGISTRY, []); return Array.isArray(list) ? list.filter((p) => typeof p?.path === 'string') : []; }
function saveRegistry(list) { mkdirSync(dirname(REGISTRY), { recursive: true }); writeFileSync(REGISTRY, `${JSON.stringify(list, null, 2)}\n`); }
function remember(dir, origin) {
  const list = registry().filter((p) => resolve(p.path) !== dir);
  list.unshift({ path: dir, origin, from: TEMPLATE, added: new Date().toISOString() });
  saveRegistry(list);
}
/**
 * Ce dossier a-t-il déjà servi à créer ou équiper un autre projet ? Si oui, c'est le dossier S-DAL d'origine : on
 * refuse de l'initialiser sur place, ce qui le transformerait en projet. Les entrées d'avant cette règle n'ont pas
 * de provenance : dans le doute, elles comptent.
 */
const usedAsSource = () => registry().some((p) => resolve(p.path) !== TEMPLATE && (p.from ? resolve(p.from) === TEMPLATE : true));
function projectView(p) {
  const dir = resolve(p.path); const cfg = config(dir);
  return { path: dir, name: cfg?.project?.name || basename(dir), type: cfg?.project?.type || null, origin: p.origin, exists: isDir(dir), equipped: equipped(dir), backup: backupsOf(dir).pop() ?? null };
}
const known = (dir) => registry().some((p) => resolve(p.path) === dir) || dir === TEMPLATE;

/* ---------------------------------------------------------------- lecture */

function stateView() {
  const cfg = config(TEMPLATE);
  return {
    template: TEMPLATE, platform: process.platform, home: homedir(), sep,
    // Si ce dossier a déjà été initialisé, c'est un projet : on n'en fait pas la source d'autres projets.
    project: cfg?.stacks?.length ? { path: TEMPLATE, name: cfg.project?.name, type: cfg.project?.type } : null,
    presets: presets(),
    projects: registry().map(projectView),
    tools: { git: has('git'), claude: has('claude'), node: process.version },
    suggestedParent: dirname(TEMPLATE),
    canInitHere: !usedAsSource(),
  };
}

function listDir(asked) {
  const dir = resolve(asked || homedir());
  if (!isDir(dir)) return { error: `${dir} n'est pas un dossier.` };
  let names;
  try { names = readdirSync(dir, { withFileTypes: true }); } catch { return { error: 'Ce dossier ne peut pas être lu.' }; }
  const dirs = names.filter((d) => d.isDirectory() && !d.name.startsWith('.') && !['node_modules', '$RECYCLE.BIN', 'System Volume Information'].includes(d.name))
    .map((d) => ({ name: d.name, path: join(dir, d.name) })).sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  const home = homedir();
  // Le Bureau et les Documents changent de place selon la langue du système et la présence de OneDrive.
  const firstDir = (...candidates) => candidates.map((c) => join(home, ...c)).find(isDir);
  const shortcuts = [
    ['Bureau', firstDir(['Desktop'], ['Bureau'], ['OneDrive', 'Desktop'], ['OneDrive', 'Bureau'])],
    ['Documents', firstDir(['Documents'], ['OneDrive', 'Documents'])],
    ['Dossier personnel', home], ['À côté de S-DAL', dirname(TEMPLATE)],
  ].filter(([, p]) => p && isDir(p)).map(([name, path]) => ({ name, path }));
  const roots = process.platform === 'win32'
    ? 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('').map((l) => `${l}:\\`).filter(existsSync).map((p) => ({ name: p, path: p }))
    : [{ name: '/', path: '/' }];
  const parent = dirname(dir);
  return { path: dir, parent: parent === dir ? null : parent, dirs: dirs.slice(0, 500), more: Math.max(0, dirs.length - 500), shortcuts, roots };
}

/** Ce qu'on sait d'un projet existant avant de l'équiper. */
function inspect(asked) {
  const dir = resolve(String(asked || ''));
  if (!isDir(dir)) return { ok: false, error: `${dir} n'est pas un dossier.` };
  if (dir === parse(dir).root || dir === homedir()) return { ok: false, error: `${dir} est un lecteur entier ou ton dossier personnel, pas un projet. Entre dans le dossier du projet (son chemin doit s'afficher en haut de l'explorateur), puis choisis-le.` };
  if (dir === TEMPLATE || dir.startsWith(TEMPLATE + sep) || TEMPLATE.startsWith(dir + sep)) return { ok: false, error: 'C\'est le dossier de S-DAL. Choisis le dossier de ton projet.' };
  if (equipped(dir)) return { ok: true, equipped: true, path: dir, name: config(dir)?.project?.name || basename(dir) };
  if (existsSync(join(dir, 'project.config.json'))) return { ok: false, error: 'Ce dossier contient déjà un fichier project.config.json qui ne vient pas d\'une installation complète de S-DAL. Vérifie-le avant de continuer.' };
  const names = readdirSync(dir);
  const present = ['CLAUDE.md', 'AGENTS.md', '.claude', '.mcp.json', '.github', '.githooks', 'docs', 'checks', 'tools', 'scripts', 'presets', 'prompts'].filter((n) => names.includes(n));
  const git = existsSync(join(dir, '.git'));
  const dirty = git ? (run('git', ['status', '--porcelain'], dir, 20_000).stdout || '').trim().split('\n').filter(Boolean).length : 0;
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return {
    ok: true, equipped: false, path: dir, folder: basename(dir),
    name: basename(dir).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'mon-projet',
    detected: detect(dir), present, git, dirty, entries: names.length,
    backup: join(dirname(dir), `${basename(dir)}-avant-template-${stamp}-…`),
  };
}

/* ---------------------------------------------------------------- actions */

const tail = (r) => `${r.stdout || ''}${r.stderr || ''}`.trim();
/** Les outils à installer, tels que init les annonce sous « Étapes suivantes ». */
function nextSteps(output) {
  const lines = output.split('\n'); const start = lines.findIndex((l) => l.startsWith('Étapes suivantes'));
  if (start < 0) return [];
  return lines.slice(start + 1).filter((l) => l.startsWith('  - ')).map((l) => l.slice(4).trim())
    .filter((l) => !/^git add|^node checks\/run\.mjs|^ouvrir project\.config\.json/.test(l));
}
function firstCommit(dir, message) {
  if (!existsSync(join(dir, '.git'))) return 'Le dossier n\'est pas un dépôt git : rien n\'a été enregistré.';
  run('git', ['add', '-A'], dir);
  const r = run('git', ['commit', '-m', message], dir, 300_000);
  if (r.status === 0) return null;
  return /Please tell me who you are|user\.email|user\.name/.test(tail(r))
    ? 'git ne connaît pas encore ton nom : le premier enregistrement n\'a pas été fait. Configure git (nom et adresse), puis enregistre depuis ton outil habituel.'
    : `Le premier enregistrement git a échoué : ${tail(r).split('\n').slice(-2).join(' ')}`;
}

function create({ parent, name, type, inPlace }) {
  if (config(TEMPLATE)?.stacks?.length) return { ok: false, error: 'Ce dossier est déjà un projet. Lance l\'assistant depuis ton dossier S-DAL d\'origine.' };
  if (!presets().some((p) => p.id === type)) return { ok: false, error: 'Type de projet inconnu.' };
  if (!NAME.test(String(name || ''))) return { ok: false, error: 'Le nom ne contient que des minuscules, des chiffres et des tirets, et commence par une lettre ou un chiffre.' };
  let dest = TEMPLATE;
  if (inPlace && usedAsSource()) {
    return { ok: false, error: 'Ce dossier a déjà servi à créer ou équiper d\'autres projets : c\'est ton dossier S-DAL d\'origine. Décoche l\'initialisation sur place : le projet sera créé dans un nouveau dossier.' };
  }
  if (!inPlace) {
    const base = resolve(String(parent || ''));
    if (!isDir(base)) return { ok: false, error: 'Choisis le dossier où créer le projet.' };
    dest = join(base, name);
    if (dest === TEMPLATE || dest.startsWith(TEMPLATE + sep)) return { ok: false, error: 'Le projet ne peut pas être créé à l\'intérieur du dossier S-DAL.' };
    if (existsSync(dest) && readdirSync(dest).length) return { ok: false, error: `Le dossier ${dest} existe déjà et n'est pas vide. Choisis un autre nom ou un autre emplacement.` };
    mkdirSync(dest, { recursive: true });
    const skip = new Set(['.git', 'node_modules', 'plugin', '.claude-plugin', 'selftest']);
    cpSync(TEMPLATE, dest, {
      recursive: true,
      filter: (src) => {
        const rel = src.slice(TEMPLATE.length + 1);
        if (!rel) return true;
        const top = rel.split(sep)[0];
        return !skip.has(top) && !(rel.split(sep).length === 1 && HUB_LAUNCHERS.has(top)) && rel !== join('.claude', 'state') && rel !== join('scripts', 'build-plugin.mjs');
      },
    });
    if (has('git')) run('git', ['init', '-b', 'main'], dest);
  }
  const init = node(['scripts/init.mjs', type, '--name', name], dest, 300_000);
  if (init.status !== 0) return { ok: false, error: `L'initialisation a échoué : ${tail(init).split('\n').slice(-3).join(' ')}`, path: dest };
  const warning = firstCommit(dest, 'chore: initialisation du template');
  remember(dest, 'nouveau');
  say(`projet créé : ${dest}`);
  return { ok: true, path: dest, name, type, steps: nextSteps(init.stdout), warning, inPlace: Boolean(inPlace) };
}

function adopt({ path, type, name, withLayers }) {
  const seen = inspect(path);
  if (!seen.ok) return seen;
  if (seen.equipped) return { ok: false, error: 'Ce projet est déjà équipé de S-DAL.' };
  if (!presets().some((p) => p.id === type)) return { ok: false, error: 'Type de projet inconnu.' };
  if (name && !NAME.test(String(name))) return { ok: false, error: 'Le nom ne contient que des minuscules, des chiffres et des tirets.' };
  const argv = ['scripts/adopt.mjs', seen.path, type, ...(name ? ['--name', name] : []), ...(withLayers ? ['--with-layers'] : [])];
  const r = node(argv, TEMPLATE, 30 * 60_000);
  if (r.status !== 0) return { ok: false, error: `L'installation n'a pas abouti : ${tail(r).split('\n').filter(Boolean).slice(-3).join(' ')}`, backup: backupsOf(seen.path).pop() ?? null };
  remember(seen.path, 'adopté');
  say(`projet équipé : ${seen.path}`);
  const field = (label) => (r.stdout.match(new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'm')) ?? [])[1] ?? null;
  const reportFile = join(seen.path, 'docs', 'adoption', 'RAPPORT.md');
  return {
    ok: true, path: seen.path, name: name || seen.name, type,
    backup: field('sauvegarde'), git: field('git'), installed: field('installés'), setAside: field('mis de côté'), state: field('état des lieux'),
    report: existsSync(reportFile) ? readFileSync(reportFile, 'utf8') : '',
  };
}

function revert({ path }) {
  const dir = resolve(String(path || ''));
  if (!known(dir)) return { ok: false, error: 'Ce projet n\'est pas dans ta liste.' };
  if (!backupsOf(dir).length) return { ok: false, error: 'Aucune sauvegarde n\'a été trouvée à côté de ce projet.' };
  const r = node(['scripts/adopt.mjs', '--revert', dir], TEMPLATE, 30 * 60_000);
  if (r.status !== 0) return { ok: false, error: `Le retour arrière n'a pas abouti : ${tail(r).split('\n').filter(Boolean).slice(-3).join(' ')}` };
  saveRegistry(registry().filter((p) => resolve(p.path) !== dir));
  say(`installation annulée : ${dir}`);
  const field = (label) => (r.stdout.match(new RegExp(`^\\s*${label}\\s*:\\s*(.+?)\\s+\\((?:conservée|mis de côté)`, 'm')) ?? [])[1] ?? null;
  return { ok: true, path: dir, backup: field('sauvegarde'), aside: field('état équipé') };
}

/** Reporte dans un projet la version de S-DAL de ce dossier : son code est remplacé, le contenu du projet n'est pas touché. */
function update({ path }) {
  const dir = resolve(String(path || ''));
  if (!known(dir)) return { ok: false, error: 'Ce projet n\'est pas dans ta liste.' };
  const r = node(['scripts/update.mjs', dir, '--commit', '--push'], TEMPLATE, 10 * 60_000);
  const out = `${r.stdout ?? ''}`;
  if (r.status !== 0) return { ok: false, error: (r.stderr || out).trim().split('\n').filter(Boolean).pop()?.replace(/^Arrêt : /, '') ?? 'La mise à jour n\'a pas abouti.' };
  if (/a déjà la version/.test(out)) return { ok: true, path: dir, upToDate: true };
  const count = (label) => Number((out.match(new RegExp(`${label}\\s*:\\s*(\\d+)`)) ?? [])[1] ?? 0);
  const pushed = (out.match(/envoyé au dépôt distant : (.+)/) ?? [])[1] ?? null;
  say(`S-DAL mis à jour dans ${dir}`);
  return { ok: true, path: dir, updated: count('à mettre à jour'), added: count('à ajouter'), pushed };
}

/**
 * Ce dossier S-DAL a-t-il du retard sur son dépôt distant ? Tant qu'il en a, « Mettre à jour S-DAL » n'a rien de
 * neuf à reporter dans les projets : l'assistant le dit et propose de le rattraper, sans ligne de commande.
 */
function sourceView() {
  const lag = folderLag({ fresh: true });
  return { behind: lag.behind, base: lag.base, onBase: lag.onBase, reached: lag.reached };
}
function updateSource() {
  const r = updateFolder();
  if (r.ok) say(`dossier S-DAL mis à jour depuis le dépôt distant (${r.updated} enregistrement(s))`);
  return r;
}

async function open({ path, what }) {
  const dir = resolve(String(path || ''));
  if (!known(dir) || !isDir(dir)) return { ok: false, error: 'Ce projet n\'est pas dans ta liste.' };
  if (what === 'folder') return { ok: await openFolder(dir) };
  if (what === 'dashboard') {
    if (!equipped(dir)) return { ok: false, error: 'Ce dossier n\'est pas un projet équipé de S-DAL.' };
    const ok = await openTerminal(dir, { launcher: 'Tableau-de-bord', command: 'node tools/dashboard.mjs' });
    return ok ? { ok, message: 'Le tableau de bord s\'ouvre dans une nouvelle fenêtre, puis dans ton navigateur.' }
      : { ok, error: 'Impossible d\'ouvrir une fenêtre de terminal. Ouvre le dossier du projet et double-clique sur « Tableau-de-bord ».' };
  }
  if (what === 'claude') {
    const ok = await openTerminal(dir, { command: 'claude' });
    return ok ? { ok, message: 'Claude Code s\'ouvre dans une nouvelle fenêtre.' }
      : { ok, error: 'Impossible d\'ouvrir une fenêtre de terminal. Ouvre un terminal dans le dossier du projet et lance : claude' };
  }
  return { ok: false, error: 'Action inconnue.' };
}

function add({ path }) {
  const dir = resolve(String(path || ''));
  if (!equipped(dir)) return { ok: false, error: 'Ce dossier n\'est pas un projet équipé de S-DAL. Pour l\'équiper, choisis « Équiper un projet existant ».' };
  remember(dir, 'ajouté');
  return { ok: true, path: dir };
}

/* ---------------------------------------------------------------- serveur */

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'], '/base.css': ['../dashboard/style.css', 'text/css; charset=utf-8'],
};

const server = createServer(async (req, res) => {
  try {
    lastRequest = Date.now();
    if (!HOSTS.has(req.headers.host ?? '')) return send(res, 421, { error: 'Hôte refusé.' });
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const write = req.method === 'POST';
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Méthode refusée.' });
    if (!url.pathname.startsWith('/api/')) {
      const f = FILES[url.pathname];
      if (!f || write) return send(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
      return send(res, 200, readFileSync(join(STATIC, f[0])), f[1]);
    }
    if (write) {
      if (!ORIGINS.has(req.headers.origin ?? '')) return send(res, 403, { error: 'Origine refusée.' });
      if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'JSON attendu.' });
    }
    if (url.pathname === '/api/pair' && write) {
      const r = pairing.pair(await readBody(req));
      return send(res, r.ok ? 200 : r.status, r.ok ? { token: r.token } : { error: r.error, used: r.used });
    }
    if (!pairing.valid(req.headers['x-dashboard-token'])) return send(res, 401, { error: 'Session non appairée.' });

    if (!write) {
      if (url.pathname === '/api/state') return send(res, 200, stateView());
      if (url.pathname === '/api/source') return send(res, 200, sourceView());
      if (url.pathname === '/api/ls') { const r = listDir(url.searchParams.get('path')); return send(res, r.error ? 404 : 200, r); }
      return send(res, 404, { error: 'Introuvable.' });
    }
    const data = await readBody(req);
    const routes = { '/api/inspect': () => inspect(data.path), '/api/create': () => create(data), '/api/adopt': () => adopt(data), '/api/revert': () => revert(data), '/api/update': () => update(data), '/api/update-source': () => updateSource(), '/api/open': () => open(data), '/api/add': () => add(data),
      '/api/forget': () => { saveRegistry(registry().filter((p) => resolve(p.path) !== resolve(String(data.path || '')))); return { ok: true }; } };
    const route = routes[url.pathname];
    if (!route) return send(res, 404, { error: 'Introuvable.' });
    const result = await route();
    return send(res, result.ok ? 200 : 409, result);
  } catch (e) {
    return send(res, 400, { error: `Requête invalide : ${e.message}` });
  }
});

try {
  PORT = await listenOnFreePort(server, PORT, WANTED ? 1 : 12);
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Le port ${e.port} est déjà utilisé. Essayer : node tools/assistant.mjs --port ${e.port + 1}` : e.message);
  process.exit(1);
}
HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));
const address = `http://${HOST}:${PORT}`;
console.log([
  '', '  S-DAL — assistant', '',
  `  Adresse   ${address}`,
  pairing.fragment()
    ? `  La page s'ouvre toute seule dans ton navigateur. Si elle demande un code : ${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`
    : `  Code      ${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}     (à saisir dans la page ; il n'est affiché qu'ici)`, '',
  '  Garde cette fenêtre ouverte pendant que tu utilises l\'assistant. La fermer l\'arrête (ou Ctrl+C).', '',
].join('\n'));
if (OPEN) openBrowser(`${address}/${pairing.fragment()}`);
setInterval(() => { if (Date.now() - lastRequest > 60 * 60_000) { say('inactif : arrêt de l\'assistant.'); process.exit(0); } }, 30_000).unref();
