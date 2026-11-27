#!/usr/bin/env node
// Tableau de bord local, réservé à l'humain : specs, contrôles, activité de l'agent, gouvernance, réglages.
//   node tools/dashboard.mjs [--port 4777] [--no-open]
//
// Il peut approuver une spec, changer la configuration et valider des fichiers de gouvernance. Protections :
//  - refuse de démarrer dans un shell ouvert par un agent ou sans terminal interactif ;
//  - n'écoute que sur 127.0.0.1 ; vérifie l'en-tête Host (pas de détournement par un autre nom de domaine) ;
//  - code d'appairage affiché uniquement dans ce terminal, puis jeton de session exigé sur chaque appel ;
//  - origine vérifiée sur chaque écriture ; aucun contenu de fichier n'est interprété comme du HTML (CSP stricte) ;
//  - une approbation ou une validation porte sur ce que l'humain a vu : si le fichier a changé, elle est refusée.
import { createServer } from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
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

assertHuman('le tableau de bord');

const args = process.argv.slice(2);
const cfg0 = loadConfig();
const PORT = Number(args[args.indexOf('--port') + 1]) || cfg0.dashboard?.port || 4777;
const HOST = '127.0.0.1';
const STATIC = join(dirname(fileURLToPath(import.meta.url)), 'dashboard');
const HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));
const TOKEN = randomBytes(32).toString('base64url');
const CODE = String(randomInt(0, 1_000_000)).padStart(6, '0');
const MAX_BODY = 200_000;
let failedPairings = 0;
let lastRequest = Date.now();
let checksRunning = false;

const say = (msg) => console.log(`${new Date().toLocaleTimeString('fr-FR')}  ${msg}`);
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store',
};
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { ...HEADERS, 'Content-Type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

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
  return [...SETTINGS, ...checks].map((s) => ({ ...s, value: get(raw, s.path) }));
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
  return {
    project: cfg.project, mode: cfg.gate?.mode, approvalLevel: cfg.approval?.level, minScore: cfg.roles?.reviewer?.minScore ?? 70, diffLines: cfg.limits?.diffLines ?? 400,
    vision: exists('docs/domain/vision.md'),
    roadmap: roadmap().map((f) => { const s = f.spec ? findSpec(f.spec) : null; return { ...f, statut: s?.statut ?? null, archived: Boolean(s?.archived) }; }),
    domainDocs: exists('docs/domain') ? readdirSync(join(ROOT, 'docs/domain')).filter((f) => f.endsWith('.md') && f !== 'README.md').length : 0,
    stacks: cfg.stacks.map((s) => ({ name: s.name ?? s.preset, path: s.path, languages: s.languages ?? [] })),
    specs: listSpecs().map((s) => specView(s, approvals)), archived: archivedCount(),
    checks, checksRunning, integrity: integrityDiff(cfg) ?? [], proposals, guards: recentGuards(20),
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
  const before = readFileSync(join(ROOT, CONFIG_FILE), 'utf8');
  const raw = JSON.parse(before);
  for (const [path, value] of Object.entries(changes ?? {})) {
    const s = schema[path];
    if (!s) return { ok: false, error: `Réglage inconnu : ${path}` };
    if (s.type === 'select' && !s.options.includes(value)) return { ok: false, error: `${s.label} : valeur non prévue.` };
    if (s.type === 'boolean' && typeof value !== 'boolean') return { ok: false, error: `${s.label} : oui ou non attendu.` };
    if (s.type === 'number' && !(typeof value === 'number' && value >= s.min && value <= s.max)) return { ok: false, error: `${s.label} : nombre entre ${s.min} et ${s.max} attendu.` };
    if (s.type === 'text' && !(typeof value === 'string' && new RegExp(s.pattern).test(value))) return { ok: false, error: `${s.label} : valeur invalide.` };
    set(raw, path, value);
  }
  writeFileSync(join(ROOT, CONFIG_FILE), `${JSON.stringify(raw, null, 2)}\n`);
  const run = (file, ...a) => spawnSync(process.execPath, [join(ROOT, file), ...a], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  const conf = run('scripts/configure.mjs');
  const check = run('checks/run.mjs', '--only', 'config', '--strict');
  if (conf.status !== 0 || check.status !== 0) {
    writeFileSync(join(ROOT, CONFIG_FILE), before);
    run('scripts/configure.mjs');
    return { ok: false, error: `Configuration refusée, l'ancienne a été rétablie : ${(check.stdout || conf.stderr || '').split('\n').slice(1, 4).join(' ').trim()}` };
  }
  return { ok: true };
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

/* ---------------------------------------------------------------- serveur */

const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/guide.js': ['guide.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };

function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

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
      const { code } = await body(req);
      if (!same(String(code ?? '').replace(/\D/g, ''), CODE)) {
        failedPairings += 1;
        say(`code d'appairage refusé (${failedPairings}/5)`);
        if (failedPairings >= 5) { say('5 codes refusés : arrêt du tableau de bord par sécurité.'); send(res, 403, { error: 'Trop d\'essais. Le tableau de bord s\'arrête.' }); return setTimeout(() => process.exit(4), 100); }
        return send(res, 403, { error: 'Code incorrect. Il est affiché dans le terminal où tu as lancé le tableau de bord.' });
      }
      say('navigateur appairé');
      return send(res, 200, { token: TOKEN });
    }
    if (!same(req.headers['x-dashboard-token'] ?? '', TOKEN)) return send(res, 401, { error: 'Session non appairée.' });

    if (!write) {
      if (url.pathname === '/api/state') return send(res, 200, stateView());
      if (url.pathname === '/api/spec') { const d = specDetail(url.searchParams.get('id')); return d ? send(res, 200, d) : send(res, 404, { error: 'Spec introuvable.' }); }
      if (url.pathname === '/api/archive') return send(res, 200, archiveView());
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
    else if (url.pathname === '/api/relock') { result = relockSeen(data.seen); if (result.ok) say(`${result.files} fichiers de gouvernance validés`); }
    else if (url.pathname === '/api/settings') { result = applySettings(data.changes); if (result.ok) say(`réglages modifiés : ${Object.keys(data.changes ?? {}).join(', ')}`); }
    else return send(res, 404, { error: 'Introuvable.' });
    return send(res, result.ok ? 200 : 409, result);
  } catch (e) {
    return send(res, 400, { error: `Requête invalide : ${e.message}` });
  }
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Le port ${PORT} est déjà utilisé (un tableau de bord tourne déjà ?). Essayer : node tools/dashboard.mjs --port ${PORT + 1}` : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const address = `http://${HOST}:${PORT}`;
  console.log([
    '', `  Tableau de bord — ${cfg0.project?.name ?? 'projet'}`, '',
    `  Adresse           ${address}`,
    `  Code d'appairage  ${CODE.slice(0, 3)} ${CODE.slice(3)}     (à saisir dans la page ; il n'est affiché qu'ici)`, '',
    '  Ctrl+C pour arrêter. Les actions faites depuis la page s\'affichent ci-dessous.', '',
  ].join('\n'));
  if (!args.includes('--no-open')) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', address]] : process.platform === 'darwin' ? ['open', [address]] : ['xdg-open', [address]];
    try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* ouverture manuelle */ }
  }
});
const idle = (cfg0.dashboard?.idleMinutes ?? 60) * 60_000;
setInterval(() => { if (Date.now() - lastRequest > idle) { say('inactif : arrêt du tableau de bord.'); process.exit(0); } }, 30_000).unref();
