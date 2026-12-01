#!/usr/bin/env node
// Tableau de bord local, réservé à l'humain : specs, contrôles, activité de l'agent, gouvernance, réglages.
// Deux pages, selon le réglage « mode » du projet : la page complète, et celle du mode simple (dashboard/simple.*).
//   node tools/dashboard.mjs [--port 4777] [--no-open] [--code]
// Sans ligne de commande : double-clic sur le lanceur « Tableau-de-bord » à la racine du projet.
//
// Il peut approuver une spec, changer la configuration et valider des fichiers de gouvernance. Protections :
//  - refuse de démarrer dans un shell ouvert par un agent ou sans terminal interactif ;
//  - n'écoute que sur 127.0.0.1 ; vérifie l'en-tête Host (pas de détournement par un autre nom de domaine) ;
//  - appairage du navigateur : clé à usage unique glissée dans l'adresse que ce programme ouvre lui-même, ou code à
//    six chiffres affiché uniquement dans ce terminal (« --code » ou dashboard.autoPair: false imposent le code) ;
//    puis jeton de session exigé sur chaque appel ;
//  - origine vérifiée sur chaque écriture ; aucun contenu de fichier n'est interprété comme du HTML (CSP stricte) ;
//  - une approbation ou une validation porte sur ce que l'humain a vu : si le fichier a changé, elle est refusée.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, STATE_DIR, CONFIG_FILE, ARCHIVE_DIR, loadConfig, read, exists, listSpecs, findSpec, specMeta, archivedCount, archiveClosedSpecs, roadmap } from '../checks/lib.mjs';
import { integrityDiff, relock } from '../checks/governance.mjs';
import { approve, approvalOf, contractHash, loadApprovals, setStatus } from '../checks/approvals.mjs';
import { reportData, recentGuards } from './trace.mjs';
import { diagramData } from './ctx.mjs';
import { assertHuman } from './human-only.mjs';
import { branchesView, fetchRemote, openBranch, sendApprovals, sendSettings, settingsToSend, updateFolder, recheckGithub, nudgeThread, mergePullRequest, verifyBranch } from './branches.mjs';
import { HOST, send, readBody as body, createPairing, listenOnFreePort, openBrowser } from './local-ui.mjs';
import { modeOf, mergeGuard, simpleNudge, simpleView, unsentView } from './dashboard-simple.mjs';
import { changeConfig, setMode, commandSettings, commandProblem, writeCommand } from './dashboard-config.mjs';

assertHuman('le tableau de bord');

const args = process.argv.slice(2);
const cfg0 = loadConfig();
const WANTED = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) || null : null;
const BASE_PORT = WANTED || cfg0.dashboard?.port || 4777;
let PORT = BASE_PORT;                       // fixé au démarrage : premier port libre à partir de BASE_PORT
let HOSTS = new Set(); let ORIGINS = new Set();
const STATIC = join(dirname(fileURLToPath(import.meta.url)), 'dashboard');
const OPEN = !args.includes('--no-open');
let lastRequest = Date.now();
let checksRunning = false;

const say = (msg) => console.log(`${new Date().toLocaleTimeString('fr-FR')}  ${msg}`);
const pairing = createPairing({ auto: OPEN && !args.includes('--code') && cfg0.dashboard?.autoPair !== false, say, onLockout: () => process.exit(4) });

/* ---------------------------------------------------------------- lecture de l'état */

const SETTINGS = [
  { path: 'gate.mode', label: 'Porte de qualité', help: 'En mode « enforce », les contrôles de niveau « error » bloquent la fusion.', type: 'select', options: ['warn', 'enforce'] },
  { path: 'approval.level', label: 'Approbation des commandes de l\'agent', help: 'manuel : tout est demandé. semi-auto : seules les actions à risque. auto : seules celles qui dépassent le seuil de risque.', type: 'select', options: ['manuel', 'semi-auto', 'auto'] },
  { path: 'risk.threshold', label: 'Seuil de la grille de risque', help: 'Note globale sur 5 à partir de laquelle une action demande ton accord.', type: 'number', min: 1, max: 5, step: 0.5 },
  { path: 'roles.reviewer.model', label: 'Modèle du reviewer', help: 'À choisir différent du modèle avec lequel tu codes.', type: 'text', pattern: '^[A-Za-z0-9._\\-\\[\\]]{2,60}$' },
  { path: 'roles.reviewer.minScore', label: 'Note minimale du reviewer', help: 'Sur 100.', type: 'number', min: 0, max: 100, step: 1 },
  { path: 'roles.tester.enabled', label: 'Sous-agent tester', help: 'Il écrit les tests avant le code, sans voir l\'implémentation.', type: 'boolean' },
  { path: 'roles.guardian.enabled', label: 'Gardien', help: 'Un modèle dédié inspecte les commandes sensibles avant exécution.', type: 'boolean' },
  { path: 'limits.diffLines', label: 'Taille maximale d\'une PR', help: 'En lignes modifiées.', type: 'number', min: 50, max: 5000, step: 50 },
  { path: 'limits.duplicationPercent', label: 'Duplication maximale', help: 'En pourcentage du code.', type: 'number', min: 0, max: 50, step: 0.5 },
  { path: 'limits.fanOutMax', label: 'Dépendances sortantes maximales par fichier', help: 'Au-delà, le fichier est jugé trop couplé.', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'reminders.periodicPrompts', label: 'Rappel de la constitution', help: 'Tous les N messages. 0 pour le couper.', type: 'number', min: 0, max: 50, step: 1 },
  { path: 'specs.keepClosed', label: 'Specs closes gardées sous la main', help: 'Les specs terminées ou abandonnées plus anciennes sont rangées dans les archives.', type: 'number', min: 0, max: 500, step: 1 },
  { path: 'context.readMaxLines', label: 'Lecture bornée', help: 'Nombre maximal de lignes lues d\'un coup dans un gros fichier.', type: 'number', min: 100, max: 5000, step: 100 },
];
const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const set = (obj, path, value) => { const keys = path.split('.'); const last = keys.pop(); keys.reduce((o, k) => (o[k] ??= {}), obj)[last] = value; };
const rawConfig = () => JSON.parse(readFileSync(join(ROOT, CONFIG_FILE), 'utf8'));

function settingsView() {
  const raw = rawConfig();
  const checks = Object.keys(raw.gate?.checks ?? {}).map((id) => ({ path: `gate.checks.${id}`, label: id, type: 'select', options: ['error', 'warn', 'off'], group: 'checks' }));
  return [...[...SETTINGS, ...checks].map((s) => ({ ...s, value: get(raw, s.path) })), ...commandSettings(raw)];
}

const criteriaOf = (text) => [...text.matchAll(/^\s*-\s*\[([ xX])\]\s*\**(CA-\d+)\**([^\n]*)/gm)].map((m) => ({ ca: m[2], done: m[1] !== ' ', manual: /\(manuel\)/i.test(m[3]), text: m[3].replace(/\(manuel\)/i, '').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim() }));

function specView(s, approvals) {
  const text = read(s.path);
  const tasks = [...text.matchAll(/^- \[([ xX])\] T\d+/gm)];
  const criteria = criteriaOf(text);
  const a = approvalOf(s, approvals);
  let review = null;
  try { const r = JSON.parse(read(`docs/traces/${s.id}.review.json`)); review = { score: r.score, verdict: r.verdict, bloquants: r.bloquants ?? 0 }; } catch { /* pas encore de revue */ }
  return {
    id: s.id, titre: s.titre ?? '', statut: s.statut ?? 'brouillon', path: s.path, archived: Boolean(s.archived),
    tasksDone: tasks.filter((m) => m[1] !== ' ').length, tasksTotal: tasks.length,
    criteria: criteria.length, manual: criteria.filter((c) => c.manual).length, manualDone: criteria.filter((c) => c.manual && c.done).length,
    approval: { state: a.state, date: a.last?.date ?? null, par: a.last?.par ?? null }, review,
  };
}

function stateView() {
  const cfg = loadConfig({ fresh: true });
  const approvals = loadApprovals();
  let checks = null;
  try { checks = JSON.parse(readFileSync(join(STATE_DIR, 'last-checks.json'), 'utf8')); } catch { /* jamais lancés */ }
  const proposals = exists('docs/proposals') ? readdirSync(join(ROOT, 'docs/proposals')).filter((f) => f.endsWith('.md') && f !== 'README.md').sort().reverse() : [];
  const pending = integrityDiff(cfg);
  return {
    project: cfg.project, workMode: modeOf(cfg), unsent: unsentView(unsentSettings(cfg, pending)), mode: cfg.gate?.mode, approvalLevel: cfg.approval?.level, minScore: cfg.roles?.reviewer?.minScore ?? 70, diffLines: cfg.limits?.diffLines ?? 400,
    vision: exists('docs/domain/vision.md'),
    roadmap: roadmap().map((f) => { const s = f.spec ? findSpec(f.spec) : null; return { ...f, statut: s?.statut ?? null, archived: Boolean(s?.archived) }; }),
    domainDocs: exists('docs/domain') ? readdirSync(join(ROOT, 'docs/domain')).filter((f) => f.endsWith('.md') && f !== 'README.md').length : 0,
    stacks: cfg.stacks.map((s) => ({ name: s.name ?? s.preset, path: s.path, languages: s.languages ?? [] })),
    specs: listSpecs().map((s) => specView(s, approvals)), archived: archivedCount(),
    checks, checksRunning, integrity: pending ?? [], proposals, guards: recentGuards(20),
  };
}

/** Specs archivées. Elles ne changent plus : chaque fiche est gardée en mémoire tant que son fichier n'a pas bougé. */
const archiveCache = new Map();
function archiveView() {
  const approvals = loadApprovals();
  const seen = new Set();
  const specs = [];
  if (exists(ARCHIVE_DIR)) {
    for (const f of readdirSync(join(ROOT, ARCHIVE_DIR)).filter((x) => /^SPEC-\d{4,}.*\.md$/.test(x))) {
      const path = `${ARCHIVE_DIR}/${f}`;
      const st = statSync(join(ROOT, path));
      const key = `${st.mtimeMs}:${st.size}`;
      let hit = archiveCache.get(path);
      if (!hit || hit.key !== key) {
        hit = { key, view: specView({ ...specMeta(path), archived: true }, approvals) };
        archiveCache.set(path, hit);
      }
      seen.add(path); specs.push(hit.view);
    }
  }
  for (const path of archiveCache.keys()) if (!seen.has(path)) archiveCache.delete(path);
  return { specs: specs.sort((a, b) => Number(String(a.id).replace(/\D/g, '')) - Number(String(b.id).replace(/\D/g, ''))) };
}

/** L'humain coche (ou décoche) un critère qu'il a vérifié à la main. Les cases ne font pas partie du contrat approuvé. */
function setManualCriterion(id, ca, done) {
  const s = findSpec(id);
  if (!s) return { ok: false, error: `Spec ${id} introuvable.` };
  if (s.archived || ['terminée', 'abandonnée'].includes(s.statut)) return { ok: false, error: 'Cette spec est close.' };
  if (!/^CA-\d+$/.test(ca)) return { ok: false, error: 'Critère inconnu.' };
  const line = new RegExp(`^(\\s*-\\s*\\[)[ xX](\\]\\s*\\**${ca}\\**(?!\\d)[^\\n]*\\(manuel\\)[^\\n]*)$`, 'mi');
  const text = read(s.path);
  if (!line.test(text)) return { ok: false, error: `${ca} n'est pas un critère à vérifier à la main dans ${id}.` };
  writeFileSync(join(ROOT, s.path), text.replace(line, `$1${done ? 'x' : ' '}$2`));
  return { ok: true };
}

function specDetail(id) {
  const s = findSpec(id);
  if (!s) return null;
  const text = read(s.path);
  return { ...specView(s, loadApprovals()), text, hash: contractHash(text), history: loadApprovals()[id] ?? [], trace: reportData(id), manualCriteria: criteriaOf(text).filter((c) => c.manual) };
}

function diffOf(file) {
  const entry = (integrityDiff(loadConfig({ fresh: true })) ?? []).find((d) => d.file === file);
  if (!entry) return null;
  if (entry.change === 'supprimé') return { ...entry, text: '(fichier supprimé)' };
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', file], { cwd: ROOT, encoding: 'utf8' }).status === 0;
  const text = tracked ? spawnSync('git', ['diff', '--no-color', 'HEAD', '--', file], { cwd: ROOT, encoding: 'utf8', maxBuffer: 8e6 }).stdout : '';
  const lines = (text || `(nouveau fichier — contenu complet)\n${read(file)}`).split('\n');
  return { ...entry, text: lines.slice(0, 600).join('\n') + (lines.length > 600 ? `\n… ${lines.length - 600} lignes de plus` : '') };
}

/* ---------------------------------------------------------------- écritures (toutes réservées à la session appairée) */

function applySettings(changes) {
  const schema = Object.fromEntries(settingsView().map((s) => [s.path, s]));
  for (const [path, value] of Object.entries(changes ?? {})) {
    const s = Object.hasOwn(schema, path) ? schema[path] : null;
    if (!s) return { ok: false, error: `Réglage inconnu : ${path}` };
    if (s.type === 'select' && !s.options.includes(value)) return { ok: false, error: `${s.label} : valeur non prévue.` };
    if (s.type === 'boolean' && typeof value !== 'boolean') return { ok: false, error: `${s.label} : oui ou non attendu.` };
    if (s.type === 'number' && !(typeof value === 'number' && value >= s.min && value <= s.max)) return { ok: false, error: `${s.label} : nombre entre ${s.min} et ${s.max} attendu.` };
    if (s.type === 'text' && !(typeof value === 'string' && new RegExp(s.pattern).test(value))) return { ok: false, error: `${s.label} : valeur invalide.` };
    if (s.type === 'command' && commandProblem(value)) return { ok: false, error: `${s.label} : ${commandProblem(value)}` };
  }
  return changeConfig((raw) => {
    for (const [path, value] of Object.entries(changes ?? {})) { if (schema[path].type === 'command') writeCommand(raw, schema[path].stack, value); else set(raw, path, value); }
  });
}

function runChecks() {
  if (checksRunning) return { ok: true, already: true };
  checksRunning = true;
  const child = spawn(process.execPath, [join(ROOT, 'checks', 'run.mjs')], { cwd: ROOT, stdio: 'ignore' });
  const done = () => { checksRunning = false; };
  child.on('exit', done); child.on('error', done);
  return { ok: true };
}

function relockSeen(seen) {
  const cfg = loadConfig({ fresh: true });
  const now = integrityDiff(cfg) ?? [];
  const key = (list) => JSON.stringify([...list].map((d) => `${d.file}:${d.hash}`).sort());
  if (key(now) !== key(Array.isArray(seen) ? seen : [])) return { ok: false, error: 'Les fichiers de gouvernance ont encore changé depuis ta lecture. Relis la liste avant de valider.' };
  return { ok: true, files: relock(cfg) };
}

// Ce qui reste à envoyer sur le dépôt distant interroge git : on le garde quelques secondes, sauf après une action.
let unsentCache = { at: 0, value: null };
function unsentSettings(cfg, pending) {
  if (Date.now() - unsentCache.at > 10_000) unsentCache = { at: Date.now(), value: settingsToSend(cfg, pending) };
  return unsentCache.value;
}

/* ---------------------------------------------------------------- mode simple */

// L'état des branches interroge GitHub : on le garde une minute, sauf demande explicite (bouton Actualiser, action).
let branchCache = { at: 0, view: null };
const BRANCH_ACTIONS = new Set(['/api/fetch', '/api/checkout', '/api/send', '/api/send-settings', '/api/update', '/api/merge', '/api/verify', '/api/github', '/api/nudge', '/api/approve', '/api/status']);
function branchesFull(fresh) {
  if (fresh || !branchCache.view || Date.now() - branchCache.at > 60_000) branchCache = { at: Date.now(), view: branchesView({ full: true }) };
  return branchCache.view;
}
/** Demandes que Claude n'a pas engagées seul et pour lesquelles il attend l'humain (écrit par le moteur du mode simple). */
function waitingOnHuman() {
  try { return [JSON.parse(readFileSync(join(STATE_DIR, 'attente-humain.json'), 'utf8'))].flat().filter((w) => w && typeof w === 'object'); } catch { return []; }
}
function simpleState(fresh) {
  const cfg = loadConfig({ fresh: true });
  const approvals = loadApprovals();
  let checks = null;
  try { checks = JSON.parse(readFileSync(join(STATE_DIR, 'last-checks.json'), 'utf8')); } catch { /* jamais lancés */ }
  const specs = listSpecs().map((s) => ({ ...specView(s, approvals), text: read(s.path) }));
  const pending = integrityDiff(cfg);
  return {
    project: cfg.project, workMode: modeOf(cfg),
    ...simpleView({ specs, branches: branchesFull(fresh), integrity: pending ?? [], settings: unsentSettings(cfg, pending), checks, checksRunning, guards: recentGuards(20),
      roadmap: roadmap(), minScore: cfg.roles?.reviewer?.minScore ?? 70, archived: archivedCount(), waiting: waitingOnHuman(), hashOf: contractHash }),
  };
}
/** En mode simple, une spec relue reste « en revue » jusqu'à la fusion : on fusionne si le reviewer l'a acceptée. */
function mergeBranch(branch) {
  const cfg = loadConfig({ fresh: true });
  if (modeOf(cfg) !== 'simple') return mergePullRequest(branch);
  const guard = mergeGuard(branchesFull(true), branch, cfg.roles?.reviewer?.minScore ?? 70);
  return guard.ok ? mergePullRequest(branch, { accept: ['en revue'] }) : guard;
}

/* ---------------------------------------------------------------- serveur */

const JS = 'text/javascript; charset=utf-8'; const CSS = 'text/css; charset=utf-8';
const FILES = { '/core.js': ['core.js', JS], '/app.js': ['app.js', JS], '/guide.js': ['guide.js', JS], '/simple.js': ['simple.js', JS], '/style.css': ['style.css', CSS], '/simple.css': ['simple.css', CSS] };
/** La page servie suit le mode du projet au moment où on l'ouvre. */
const page = () => [modeOf(loadConfig({ fresh: true })) === 'simple' ? 'simple.html' : 'index.html', 'text/html; charset=utf-8'];

const server = createServer(async (req, res) => {
  try {
    lastRequest = Date.now();
    if (!HOSTS.has(req.headers.host ?? '')) return send(res, 421, { error: 'Hôte refusé.' });
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const write = req.method === 'POST';
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Méthode refusée.' });

    if (!url.pathname.startsWith('/api/')) {
      const f = url.pathname === '/' ? page() : FILES[url.pathname];
      if (!f || write) return send(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
      return send(res, 200, readFileSync(join(STATIC, f[0])), f[1]);
    }
    if (write) {
      if (!ORIGINS.has(req.headers.origin ?? '')) return send(res, 403, { error: 'Origine refusée.' });
      if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'JSON attendu.' });
    }

    if (url.pathname === '/api/pair' && write) {
      const r = pairing.pair(await body(req));
      return send(res, r.ok ? 200 : r.status, r.ok ? { token: r.token } : { error: r.error, used: r.used });
    }
    if (!pairing.valid(req.headers['x-dashboard-token'])) return send(res, 401, { error: 'Session non appairée.' });

    if (!write) {
      if (url.pathname === '/api/state') return send(res, 200, stateView());
      if (url.pathname === '/api/simple') return send(res, 200, simpleState(url.searchParams.get('frais') === '1'));
      if (url.pathname === '/api/spec') { const d = specDetail(url.searchParams.get('id')); return d ? send(res, 200, d) : send(res, 404, { error: 'Spec introuvable.' }); }
      if (url.pathname === '/api/archive') return send(res, 200, archiveView());
      if (url.pathname === '/api/branches') return send(res, 200, branchesView());
      if (url.pathname === '/api/map') return send(res, 200, diagramData());
      if (url.pathname === '/api/settings') return send(res, 200, settingsView());
      if (url.pathname === '/api/diff') { const d = diffOf(url.searchParams.get('file')); return d ? send(res, 200, d) : send(res, 404, { error: 'Ce fichier n\'est pas en attente de validation.' }); }
      if (url.pathname === '/api/proposal') {
        const name = url.searchParams.get('file') ?? '';
        if (!/^[\w.-]+\.md$/.test(name) || !exists(`docs/proposals/${name}`)) return send(res, 404, { error: 'Proposition introuvable.' });
        return send(res, 200, { file: name, text: read(`docs/proposals/${name}`) });
      }
      return send(res, 404, { error: 'Introuvable.' });
    }

    const data = await body(req);
    unsentCache.at = 0;
    if (BRANCH_ACTIONS.has(url.pathname)) branchCache.at = 0;   // la prochaine lecture redemande l'état des branches
    let result;
    if (url.pathname === '/api/approve') { result = approve(String(data.id), String(data.hash), 'tableau de bord'); if (result.ok) say(`${data.id} approuvée`); }
    else if (url.pathname === '/api/status') {
      result = setStatus(String(data.id), String(data.statut));
      if (result.ok) {
        say(`${data.id} → ${data.statut}`);
        if (['terminée', 'abandonnée'].includes(result.statut)) {
          result.archived = archiveClosedSpecs(loadConfig({ fresh: true })).map((m) => m.id);
          if (result.archived.length) say(`${result.archived.length} spec(s) close(s) rangée(s) dans les archives`);
        }
      }
    }
    else if (url.pathname === '/api/criterion') { result = setManualCriterion(String(data.id), String(data.ca), data.done === true); if (result.ok) say(`${data.id} ${data.ca} ${data.done === true ? 'vérifié à la main' : 'décoché'}`); }
    else if (url.pathname === '/api/checks') result = runChecks();
    else if (url.pathname === '/api/fetch') { result = fetchRemote(); if (result.ok) say('branches distantes actualisées'); }
    else if (url.pathname === '/api/checkout') { result = openBranch(String(data.branch)); if (result.ok) say(`branche ouverte : ${result.branch}`); }
    else if (url.pathname === '/api/send') { result = sendApprovals(); if (result.ok) say(`approbations envoyées sur ${result.branch}`); }
    else if (url.pathname === '/api/send-settings') { const cfg = loadConfig({ fresh: true }); result = sendSettings(cfg, integrityDiff(cfg)); if (result.ok) say(result.via === 'branche' ? `réglages envoyés sur la branche ${result.branch}, à fusionner` : `réglages envoyés sur ${result.branch}`); }
    else if (url.pathname === '/api/update') { result = updateFolder(); if (result.ok) say(`dossier mis à jour (${result.branch}, ${result.updated} enregistrement(s))`); }
    else if (url.pathname === '/api/github') result = recheckGithub();
    else if (url.pathname === '/api/nudge') { result = nudgeThread(String(data.branch), modeOf(loadConfig({ fresh: true })) === 'simple' ? { compose: simpleNudge } : {}); if (result.ok) say(result.via === 'fil' ? 'fil relancé par un message direct' : `fil relancé par un commentaire sur la PR #${result.pr}`); }
    else if (url.pathname === '/api/verify') { result = verifyBranch(String(data.branch)); if (result.verdict) say(`contrôles passés ici sur une branche de fil : ${result.ok ? 'réussis' : 'en échec'}`); }
    else if (url.pathname === '/api/merge') { result = mergeBranch(String(data.branch)); if (result.ok) say(`PR #${result.pr} fusionnée`); }
    else if (url.pathname === '/api/mode') { result = setMode(data.mode); if (result.ok && !result.unchanged) say(`mode de travail : ${result.mode}`); }
    else if (url.pathname === '/api/relock') { result = relockSeen(data.seen); if (result.ok) say(`${result.files} fichiers de gouvernance validés`); }
    else if (url.pathname === '/api/settings') { result = applySettings(data.changes); if (result.ok) say(`réglages modifiés : ${Object.keys(data.changes ?? {}).join(', ')}`); }
    else return send(res, 404, { error: 'Introuvable.' });
    return send(res, result.ok ? 200 : 409, result);
  } catch (e) {
    return send(res, 400, { error: `Requête invalide : ${e.message}` });
  }
});

try {
  PORT = await listenOnFreePort(server, BASE_PORT, WANTED ? 1 : 12);
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Le port ${e.port} est déjà utilisé. Essayer : node tools/dashboard.mjs --port ${e.port + 1}` : e.message);
  process.exit(1);
}
HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));
const address = `http://${HOST}:${PORT}`;
const codeLine = `${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`;
console.log([
  '', `  Tableau de bord — ${cfg0.project?.name ?? 'projet'}`, '',
  `  Adresse           ${address}`,
  pairing.fragment()
    ? `  La page s'ouvre toute seule dans ton navigateur. Si elle demande un code : ${codeLine}`
    : `  Code d'appairage  ${codeLine}     (à saisir dans la page ; il n'est affiché qu'ici)`, '',
  '  Garde cette fenêtre ouverte : la fermer arrête le tableau de bord (ou Ctrl+C).',
  '  Les actions faites depuis la page s\'affichent ci-dessous.', '',
].join('\n'));
if (OPEN) openBrowser(`${address}/${pairing.fragment()}`);
const idle = (cfg0.dashboard?.idleMinutes ?? 60) * 60_000;
setInterval(() => { if (Date.now() - lastRequest > idle) { say('inactif : arrêt du tableau de bord.'); process.exit(0); } }, 30_000).unref();
