// Branches en attente : les specs écrites ailleurs que sur cet ordinateur (fils cloud de Projects) arrivent sur une
// branche distante. Ce module les liste, ouvre une branche pour que l'humain approuve sa spec dans le tableau de bord,
// puis renvoie l'approbation. Réservé à l'humain : seul le tableau de bord l'appelle.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, SPEC_DIR, APPROVALS_DIR, ROADMAP_FILE, frontmatter, parseRoadmap, isProtected } from '../checks/lib.mjs';

const git = (args, { timeout = 20_000 } = {}) => {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), raw: r.stdout ?? '', err: (r.stderr ?? '').trim() || (r.error ? String(r.error.message) : '') };
};
const lastLines = (text, n = 3) => text.split('\n').filter(Boolean).slice(-n).join(' ');

/* ---- GitHub (outil « gh ») : facultatif. Sans lui, le panneau fonctionne, mais sans l'état des PR ni les boutons qui écrivent sur GitHub. */
const gh = (args, { timeout = 30_000, input } = {}) => {
  const r = spawnSync('gh', args, { cwd: ROOT, encoding: 'utf8', timeout, input, windowsHide: true, shell: process.platform === 'win32', env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error ? String(r.error.message) : '') };
};
let ghState = null;
/** « absent », « déconnecté » ou « prêt ». Vérifié une fois par lancement du tableau de bord, et de nouveau sur demande. */
function githubTool(force = false) {
  if (ghState && !force) return ghState;
  if (!gh(['--version'], { timeout: 8000 }).ok) ghState = 'absent';
  else ghState = gh(['auth', 'status'], { timeout: 15_000 }).ok ? 'prêt' : 'déconnecté';
  return ghState;
}
/* ---- Vérifications d'une PR. « En échec » recouvre deux choses très différentes : un contrôle qui a tourné et qui
        refuse, ou un contrôle que GitHub n'a jamais lancé (paiement en échec, plafond de dépense atteint). Dans le second
        cas la branche n'est pas en cause : on le dit, et le tableau de bord peut passer les mêmes contrôles ici. */
const BAD = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'STARTUP_FAILURE'];
const NOT_STARTED = /job was not started because/i;
const ACCOUNT = /payments? (have )?failed|spending limit|billing|account is locked/i;
const startCache = new Map();   // identifiant de contrôle → message de GitHub s'il n'a pas démarré, '' sinon (ne change plus ensuite)
function whyNotStarted(detailsUrl) {
  const id = (String(detailsUrl ?? '').match(/\/job\/(\d+)/) ?? String(detailsUrl ?? '').match(/\/runs\/(\d+)(?:$|[?#])/) ?? [])[1];
  if (!id) return '';
  if (startCache.has(id)) return startCache.get(id);
  const r = gh(['api', `repos/{owner}/{repo}/check-runs/${id}/annotations`], { timeout: 20_000 });
  if (!r.ok) return '';   // pas de réponse : on ne conclut rien, et on redemandera
  let notes = [];
  try { notes = JSON.parse(r.out); } catch { notes = []; }
  const message = (Array.isArray(notes) ? notes : []).map((n) => String(n?.message ?? '')).find((m) => NOT_STARTED.test(m)) ?? '';
  startCache.set(id, message);
  return message;
}
/** Verdicts des vérifications passées sur cet ordinateur, par enregistrement de tête : valables tant que la branche ne bouge pas. */
const verdicts = new Map();
/** Les PR ouvertes, par nom de branche. */
function openPullRequests() {
  if (githubTool() !== 'prêt') return {};
  const r = gh(['pr', 'list', '--state', 'open', '--limit', '60', '--json', 'number,headRefName,headRefOid,title,url,isDraft,statusCheckRollup']);
  if (!r.ok) return {};
  let list = [];
  try { list = JSON.parse(r.out); } catch { list = []; }
  const byBranch = {};
  const remote = remoteName();
  const baseSha = remote ? git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${defaultBranch(remote)}`]).out : '';
  // Un verdict passé ici ne vaut que si ni la branche ni la branche principale n'ont bougé depuis.
  const localOf = (sha) => { const v = verdicts.get(sha); return v && v.base === baseSha ? v : null; };
  for (const pr of list) {
    const rollup = pr.statusCheckRollup ?? [];
    const stateOf = (c) => String(c.conclusion || c.state || c.status || '').toUpperCase();
    const failed = rollup.filter((c) => BAD.includes(stateOf(c))).slice(0, 8)
      .map((c) => ({ name: c.name ?? c.context ?? 'contrôle', url: c.detailsUrl ?? c.targetUrl ?? null }));
    let checks = !rollup.length ? 'aucune' : failed.length ? 'en échec'
      : rollup.every((c) => ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(stateOf(c))) ? 'réussies' : 'en cours';
    let cause = null;
    if (failed.length) {
      for (const f of failed) f.notStarted = whyNotStarted(f.url);
      if (failed.every((f) => f.notStarted)) { checks = 'non démarrées'; cause = failed.some((f) => ACCOUNT.test(f.notStarted)) ? 'compte' : 'autre'; }
    }
    byBranch[pr.headRefName] = { number: pr.number, title: pr.title, url: pr.url, draft: Boolean(pr.isDraft), checks, cause, sha: pr.headRefOid ?? null,
      failed: failed.map((f) => ({ name: f.name, url: f.url, notStarted: Boolean(f.notStarted) })), local: localOf(pr.headRefOid) };
  }
  return byBranch;
}
/* ---- Le fil cloud d'une branche. Il signe ses enregistrements d'une ligne « Claude-Session: https://claude.ai/code/session_… » :
        on y lit son identifiant, ce qui permet d'ouvrir le fil dans le navigateur et de lui écrire avec la commande claude. */
function sessionOf(ref, base) {
  const log = git(['log', '-40', '--format=%B', `${base}..${ref}`]).out;
  return (log.match(/claude\.ai\/code\/(session_[A-Za-z0-9]+)/) ?? [])[1] ?? null;   // la plus récente d'abord
}
/** Écrit un message au fil, comme si l'humain le tapait dans Claude Code. Le texte passe par l'entrée standard, jamais par la ligne de commande. */
function writeToThread(session, text) {
  const r = spawnSync('claude', ['-p', '--cloud', session, '--output-format', 'json'], { cwd: ROOT, encoding: 'utf8', timeout: 90_000, input: text, windowsHide: true, shell: process.platform === 'win32' });
  let parsed = null;
  try { parsed = JSON.parse((r.stdout ?? '').trim().split('\n').pop() || 'null'); } catch { parsed = null; }
  if (parsed?.ok === false) return { ok: false, error: `Claude Code a répondu : ${parsed.error ?? 'refus sans message'}` };
  if (r.error || r.status === null) return { ok: false, error: 'la commande claude est introuvable ou n\'a pas répondu' };
  if (r.status === 0) return { ok: true, url: parsed?.url ?? `https://claude.ai/code/${session}` };
  return { ok: false, error: parsed?.error ?? lastLines((r.stderr ?? '') || (r.stdout ?? '')) ?? 'refus sans message' };
}

/** Documents S-DAL écrits par une branche qui ne porte pas de spec : vision, feuille de route, décisions (ADR). */
const DOC_NAMES = { 'docs/domain/vision.md': 'la vision', [ROADMAP_FILE]: 'la feuille de route' };
function docsOf(ref, base) {
  const files = git(['diff', '--name-only', `${base}...${ref}`, '--', 'docs/domain', 'docs/adr', ROADMAP_FILE]).out.split('\n').filter(Boolean);
  const names = files.map((f) => DOC_NAMES[f] ?? (f.startsWith('docs/adr/') ? `la décision ${(f.match(/ADR-\d{4,}/) ?? ['ADR'])[0]}` : null)).filter(Boolean);
  return [...new Set(names)];
}

/** Où en est une branche, et ce que l'humain a à y faire. */
function stepOf(specs) {
  const has = (st) => specs.some((sp) => sp.statut === st);
  if (has('brouillon')) return { key: 'approuver', label: 'à approuver', you: true, text: 'Ouvre la branche, lis la spec et approuve-la.' };
  if (has('approuvée')) return { key: 'coder', label: 'prête à coder', you: false, text: 'La spec est approuvée : le fil peut la coder. Relance-le s\'il attend.' };
  if (has('en cours')) return { key: 'en-cours', label: 'le fil code', you: false, text: 'Rien à faire : le fil travaille.' };
  if (has('en revue')) return { key: 'essayer', label: 'à essayer', you: true, text: 'Ouvre la branche, essaie le résultat, coche les critères manuels et marque la spec terminée, puis envoie.' };
  if (specs.every((sp) => sp.statut === 'terminée')) return { key: 'fusionner', label: 'à fusionner', you: true, text: 'Tout est terminé sur cette branche : fusionne sa PR.' };
  return { key: 'autre', label: 'à regarder', you: false, text: '' };
}
const BRANCH = /^[\w][\w./-]{0,200}$/;

function remoteName() {
  const names = git(['remote']).out.split('\n').filter(Boolean);
  return names.includes('origin') ? 'origin' : names[0] ?? null;
}
function defaultBranch(remote) {
  const head = git(['symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`]);
  if (head.ok && head.out) return head.out.replace(`${remote}/`, '');
  for (const name of ['main', 'master']) if (git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${name}`]).ok) return name;
  return null;
}
/** Modifications locales de fichiers suivis (les fichiers non suivis ne gênent pas un changement de branche). */
/** Lignes de « git status --porcelain » : deux caractères d'état, une espace, le chemin. */
const statusFiles = (args) => git(['status', '--porcelain', ...args]).raw.split('\n').filter(Boolean).map((l) => l.slice(3));
const dirtyFiles = () => statusFiles(['--untracked-files=no']);
const current = () => git(['rev-parse', '--abbrev-ref', 'HEAD']).out || null;

/** Le verdict du reviewer tel que la branche le porte, s'il existe. */
function reviewOf(ref, id) {
  try { const r = JSON.parse(git(['show', `${ref}:docs/traces/${id}.review.json`]).out); return { score: r.score, verdict: r.verdict, bloquants: r.bloquants ?? 0 }; } catch { return null; }
}
/** Les specs qu'une branche ajoute ou modifie. `full` joint leur texte et leur verdict de revue (tableau de bord du mode simple). */
function specsOf(ref, base, { full = false } = {}) {
  const changed = git(['diff', '--name-only', `${base}...${ref}`, '--', SPEC_DIR]).out.split('\n')
    .filter((f) => /\/SPEC-\d{4,}[^/]*\.md$/.test(f) && !f.includes('/archive/'));
  return changed.slice(0, 20).map((path) => {
    const text = git(['show', `${ref}:${path}`]).out;
    if (!text) return null;
    const { data } = frontmatter(text);
    const id = (path.match(/SPEC-\d{4,}/) ?? [])[0];
    return { id, path, titre: data.titre ?? data.title ?? id, statut: data.statut ?? 'brouillon', ...(full ? { text, review: reviewOf(ref, id) } : {}) };
  }).filter(Boolean);
}

/** Ce que le tableau de bord affiche : la branche courante, ce qui reste à envoyer, et les branches distantes qui portent une spec. */
export function branchesView({ full = false } = {}) {
  if (!git(['rev-parse', '--is-inside-work-tree']).ok) return { git: false };
  const remote = remoteName();
  const here = current();
  if (!remote) return { git: true, remote: null, current: here };
  const base = defaultBranch(remote);
  const view = { git: true, remote, base, current: here, dirty: dirtyFiles().length, onBase: here === base, github: githubTool() };
  // Le dossier de cet ordinateur est-il en retard sur le dépôt distant ? (après la fusion d'une PR, par exemple)
  view.behind = base && git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${base}`]).ok && git(['rev-parse', '--verify', '--quiet', `refs/heads/${base}`]).ok
    ? Number(git(['rev-list', '--count', `${base}..${remote}/${base}`]).out || 0) : 0;
  // À envoyer : approbations ou statuts modifiés et pas encore enregistrés, ou enregistrements pas encore poussés.
  const pendingFiles = statusFiles(['--untracked-files=all', '--', APPROVALS_DIR, SPEC_DIR]);
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  const ahead = upstream.ok ? Number(git(['rev-list', '--count', '@{u}..HEAD']).out || 0) : 0;
  view.toSend = { files: pendingFiles, commits: ahead, upstream: upstream.ok ? upstream.out : null };
  if (!base) return { ...view, branches: [] };
  const prs = openPullRequests();
  const features = {}; let preview = null;
  const refs = git(['for-each-ref', '--sort=-committerdate', '--count=40', '--format=%(refname:short)|%(committerdate:iso8601-strict)|%(authorname)', `refs/remotes/${remote}`]).out.split('\n').filter(Boolean);
  view.branches = refs.map((line) => {
    const [ref, date, author] = line.split('|');
    const name = ref.replace(`${remote}/`, '');
    if (name === 'HEAD' || name === base || ref === remote) return null;
    const specs = specsOf(ref, `${remote}/${base}`, { full });
    const docs = specs.length ? [] : docsOf(ref, `${remote}/${base}`);
    if (!specs.length && !docs.length && !prs[name]) return null;
    const step = specs.length ? stepOf(specs)
      : docs.length ? { key: 'fusionner', label: 'à fusionner', you: true, text: `Ce fil a écrit ${docs.join(', ')}. Relis sur sa PR, puis fusionne-la : les autres fils en ont besoin.` }
        : { key: 'autre', label: 'PR ouverte', you: false, text: 'Cette branche a une PR ouverte, sans spec ni document S-DAL.' };
    const session = sessionOf(ref, `${remote}/${base}`);
    // La feuille de route telle que cette branche la voit : elle relie une fonctionnalité à sa spec dès que le fil a poussé.
    const road = parseRoadmap(git(['show', `${ref}:${ROADMAP_FILE}`]).out || '');
    for (const f of road) {
      const sp = f.spec ? specs.find((x) => x.id === f.spec) : null;
      if (sp && !features[f.id]) features[f.id] = { spec: sp.id, statut: sp.statut, branch: name };
    }
    if (road.length && docs.includes('la feuille de route') && !preview) preview = { branch: name, items: road };
    return { name, ref, date, author, specs, docs, step, waiting: step.you, pr: prs[name] ?? null, thread: session ? `https://claude.ai/code/${session}` : null, current: name === here };
  }).filter(Boolean).sort((a, b) => Number(b.waiting) - Number(a.waiting));   // celles qui t'attendent d'abord
  view.features = features;        // F3 → { spec, statut, branch } : specs encore sur la branche d'un fil
  view.roadmapPreview = preview;   // feuille de route écrite par un fil, pas encore fusionnée
  // Ce projet est-il mené dans Projects ? Les commandes y portent le préfixe du plugin.
  // Adresse des PR sur GitHub, pour y aller d'un clic quand l'outil gh n'est pas là.
  const url = git(['remote', 'get-url', remote]).out.replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '');
  view.pulls = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url) ? `${url}/pulls` : null;
  view.cloud = view.branches.some((br) => br.thread) || /claude\.ai\/code\/session_/.test(git(['log', '-60', '--format=%B', `${remote}/${base}`]).out);
  return view;
}

/**
 * Le retard de ce dossier sur la branche principale du dépôt distant, et rien d'autre : c'est ce que l'assistant
 * regarde avant de reporter S-DAL dans un projet. `fresh` interroge d'abord le dépôt distant ; s'il ne répond pas
 * (`reached: false`), le retard donné est le dernier connu. L'attente est courte : pendant ce temps, la page qui
 * pose la question ne répond à rien d'autre.
 */
export function folderLag({ fresh = false } = {}) {
  const none = { git: false, remote: null, base: null, onBase: false, reached: true, behind: 0 };
  if (!git(['rev-parse', '--is-inside-work-tree']).ok) return none;
  const remote = remoteName();
  if (!remote) return { ...none, git: true };
  const reached = !fresh || git(['fetch', remote], { timeout: 15_000 }).ok;
  const base = defaultBranch(remote);
  const onBase = Boolean(base) && current() === base;
  const behind = onBase ? Number(git(['rev-list', '--count', `HEAD..${remote}/${base}`]).out || 0) : 0;
  return { git: true, remote, base, onBase, reached, behind };
}

/** Met à jour la liste des branches distantes. */
export function fetchRemote() {
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const r = git(['fetch', '--prune', remote], { timeout: 90_000 });
  return r.ok ? { ok: true } : { ok: false, error: `Impossible de joindre le dépôt distant : ${lastLines(r.err) || 'pas de réponse'}` };
}

/** Passe sur une branche distante (ou revient sur la branche principale), sans rien perdre : refuse si des fichiers suivis sont modifiés. */
export function openBranch(name) {
  if (!BRANCH.test(String(name))) return { ok: false, error: 'Nom de branche invalide.' };
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const dirty = dirtyFiles();
  if (dirty.length) return { ok: false, error: `Des fichiers sont modifiés et pas encore enregistrés (${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? '…' : ''}). Enregistre-les ou envoie-les avant de changer de branche.` };
  const hasRemote = git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${name}`]).ok;
  const hasLocal = git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).ok;
  if (!hasRemote && !hasLocal) return { ok: false, error: `La branche ${name} est introuvable. Actualise la liste.` };
  const co = hasLocal ? git(['checkout', name]) : git(['checkout', '--track', `${remote}/${name}`]);
  if (!co.ok) return { ok: false, error: `Changement de branche refusé : ${lastLines(co.err)}` };
  if (hasLocal && hasRemote) {
    const ff = git(['merge', '--ff-only', `${remote}/${name}`]);
    if (!ff.ok) return { ok: true, branch: name, warning: 'Ta copie de cette branche et celle du dépôt distant ont divergé : elle n\'a pas été mise à jour.' };
  }
  return { ok: true, branch: name };
}

const commitRefused = (commit) => (/tell me who you are|auto-detect email|user\.(name|email)/i.test(commit.err)
  ? { ok: false, error: 'git ne connaît pas encore ton nom sur cet ordinateur. Dans un terminal, lance une fois : git config --global user.name "Ton Nom" puis git config --global user.email "ton@adresse", et recommence.' }
  : { ok: false, error: `Enregistrement refusé : ${lastLines(commit.err || commit.out)}` });

/**
 * Le dossier a des enregistrements que le dépôt distant n'a pas. S'ils viennent tous du tableau de bord (réglages
 * fusionnés par une PR « squash », par exemple), on les reporte par-dessus la branche distante : ceux qui y sont déjà
 * disparaissent d'eux-mêmes. Au moindre accroc, le dossier revient tel qu'il était.
 */
function replaySettings(remote, branch) {
  const ahead = git(['log', '--format=%s', `${remote}/${branch}..HEAD`]).out.split('\n').filter(Boolean);
  if (!ahead.length || ahead.some((subject) => !/depuis le tableau de bord$/.test(subject))) return false;
  if (git(['rebase', `${remote}/${branch}`], { timeout: 60_000 }).ok) return true;
  git(['rebase', '--abort']);
  return false;
}

/** Enregistre les approbations et les statuts de specs modifiés, puis les envoie sur la branche distante du même nom. */
export function sendApprovals() {
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const here = current();
  if (!here || here === 'HEAD') return { ok: false, error: 'Aucune branche n\'est ouverte.' };
  const files = statusFiles(['--untracked-files=all', '--', APPROVALS_DIR, SPEC_DIR]);
  if (files.length) {
    const ids = [...new Set(files.map((l) => (l.match(/SPEC-\d{4,}/) ?? [])[0]).filter(Boolean))];
    if (!git(['add', '--', APPROVALS_DIR, SPEC_DIR]).ok) return { ok: false, error: 'Impossible de préparer l\'enregistrement.' };
    // L'humain enregistre ici ses propres approbations : les contrôles de code n'ont rien à y vérifier.
    const commit = git(['commit', '--no-verify', '-m', `chore: approbation ${ids.join(', ') || 'de specs'} depuis le tableau de bord`, '--', APPROVALS_DIR, SPEC_DIR]);
    if (!commit.ok) return commitRefused(commit);
  }
  const push = git(['push', '--set-upstream', remote, `HEAD:refs/heads/${here}`], { timeout: 90_000 });
  if (!push.ok) return { ok: false, error: `Envoi refusé par le dépôt distant : ${lastLines(push.err)}` };
  return { ok: true, branch: here, sent: files.length };
}

/** Met le dossier de cet ordinateur au niveau du dépôt distant, pour la branche ouverte. Sans rien écraser. */
export function updateFolder() {
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const here = current();
  if (!here || here === 'HEAD') return { ok: false, error: 'Aucune branche n\'est ouverte.' };
  const dirty = dirtyFiles();
  if (dirty.length) return { ok: false, error: `Des fichiers sont modifiés et pas encore enregistrés (${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? '…' : ''}). Enregistre-les avant de mettre le dossier à jour.` };
  const f = git(['fetch', '--prune', remote], { timeout: 90_000 });
  if (!f.ok) return { ok: false, error: `Impossible de joindre le dépôt distant : ${lastLines(f.err) || 'pas de réponse'}` };
  if (!git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${here}`]).ok) return { ok: true, branch: here, updated: 0 };
  const before = git(['rev-parse', 'HEAD']).out;
  const ff = git(['merge', '--ff-only', `${remote}/${here}`]);
  if (!ff.ok && !replaySettings(remote, here)) return { ok: false, error: 'Ton dossier et le dépôt distant ont chacun des changements que l\'autre n\'a pas : la mise à jour automatique est impossible. Demande à Claude Code de les réunir.' };
  return { ok: true, branch: here, updated: Number(git(['rev-list', '--count', `${before}..HEAD`]).out || 0) };
}

/* ---- Réglages et validations de l'humain. Un changement de mode, un réglage ou une validation des fichiers de règles
        faits dans le tableau de bord n'existent d'abord que sur cet ordinateur ; les fils cloud lisent le dépôt distant.
        On n'envoie que ce que l'humain a validé : un fichier de gouvernance encore « à valider » reste ici. */
const LOCK_FILE = 'checks/integrity.lock';
const SETTINGS_COMMIT = 'chore: réglages et validations depuis le tableau de bord';
const FROM_DASHBOARD = /depuis le tableau de bord$/;
const SIDE = 'reglages/';
const PROTECTED_BRANCH = /protected branch|GH006|GH013|rule violations|push declined|pre-receive hook declined/i;
// Avant chaque envoi, le hook pre-push du projet passe les contrôles : un projet avec des tests peut y mettre du temps.
const PUSH_TIMEOUT = 300_000;
/** Les contrôles rouges qui ont arrêté un envoi avant qu'il parte (hook pre-push), ou null si le refus vient d'ailleurs. */
function failedChecks(push) {
  if (/\[(remote )?rejected\]/.test(push.err)) return null;
  const red = [...push.raw.matchAll(/^\s*\[ÉCHEC \]\s+(\S+)\s+(.+)$/gm)].map((m) => (m[1] === 'integrity' ? m[2].trim() : `${m[1]} : ${m[2].trim()}`));
  return red.length ? red : null;
}
/** Chemins modifiés, ajoutés ou supprimés (« git status -z » : noms exacts, accents et espaces compris). Un renommage donne ses deux chemins. */
function changedPaths() {
  const parts = git(['status', '--porcelain', '-z', '--untracked-files=all']).raw.split('\0');
  const paths = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i].length < 4) continue;
    paths.push(parts[i].slice(3));
    if (/[RC]/.test(parts[i].slice(0, 2)) && parts[i + 1]) { i += 1; paths.push(parts[i]); }
  }
  return paths;
}
/** Titres des enregistrements de ce dossier que la branche principale du dépôt distant n'a pas, du plus récent au plus ancien. */
const aheadOf = (remote, base) => git(['log', '--format=%s', `${remote}/${base}..HEAD`]).out.split('\n').filter(Boolean);
/** La branche « reglages/… » du dépôt distant qui porte déjà tout ce dossier (envoi direct refusé plus tôt), ou null. */
function sideBranch(remote) {
  const found = git(['branch', '-r', '--contains', 'HEAD', '--list', `${remote}/${SIDE}*`, '--format=%(refname:short)']).out.split('\n').filter(Boolean)[0];
  return found ? found.slice(remote.length + 1) : null;
}
function compareLink(remote, base, branch) {
  const url = git(['remote', 'get-url', remote]).out.replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '');
  return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url) ? `${url}/compare/${base}...${branch}?expand=1` : null;
}

/**
 * Ce que l'humain a réglé ou validé ici et qui n'est pas encore sur la branche principale du dépôt distant.
 * `pending` : les fichiers de gouvernance pas encore validés (integrityDiff) ; `null` s'il n'y a pas de verrou, et
 * alors rien n'est proposé. `files` : à enregistrer puis envoyer ; `commits` : enregistrés ici, pas encore partis ;
 * `side` : déjà partis sur une branche « reglages/… » que l'humain doit fusionner (branche principale protégée).
 * Ne vaut que sur la branche principale : ailleurs, ces fichiers partent avec le travail de la branche.
 */
export function settingsToSend(cfg, pending) {
  const none = { files: [], commits: 0, side: null };
  const remote = remoteName();
  if (!remote || !pending) return none;
  const base = defaultBranch(remote);
  if (!base || current() !== base) return none;
  const waiting = new Set(pending.map((d) => d.file));
  let locked = {};
  try { locked = JSON.parse(readFileSync(join(ROOT, LOCK_FILE), 'utf8')); } catch { return none; }
  // Validé = le verrou porte ce fichier tel qu'il est, ou sa suppression a été validée. Un fichier protégé que le
  // verrou ne connaît pas n'a été validé par personne : il reste ici.
  const validated = (f) => !waiting.has(f) && (f in locked || !existsSync(join(ROOT, f)));
  const mine = (f) => f === LOCK_FILE || (isProtected(f, cfg) && validated(f) && !f.startsWith(`${APPROVALS_DIR}/`) && !f.startsWith(`${SPEC_DIR}/`));
  const files = changedPaths().filter(mine);
  const ahead = aheadOf(remote, base).filter((subject) => FROM_DASHBOARD.test(subject)).length;
  const branch = ahead ? sideBranch(remote) : null;
  return { files, commits: branch ? 0 : ahead, side: branch ? { branch, base, link: compareLink(remote, base, branch) } : null, base };
}

/**
 * Enregistre ces fichiers et les envoie sur la branche principale du dépôt distant. Si celle-ci a avancé entre-temps,
 * l'enregistrement est reporté par-dessus ; s'il ne s'y reporte pas proprement, rien n'est envoyé. Si le dépôt refuse
 * l'envoi direct (branche protégée), l'enregistrement part sur une branche « reglages/… » à fusionner par une PR.
 * Ne part que ce qui vient du tableau de bord : tout autre enregistrement en attente sur cette branche arrête l'envoi.
 */
export function sendSettings(cfg, pending) {
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const base = defaultBranch(remote);
  if (!base || current() !== base) return { ok: false, error: `Les réglages s'envoient depuis la branche principale${base ? ` (${base})` : ''} : ce dossier est ouvert sur une autre branche.` };
  if (!pending) return { ok: false, error: 'Le verrou des fichiers de règles est absent : rien ne peut être envoyé comme validé. Lance d\'abord : node checks/run.mjs --relock' };
  const f = git(['fetch', remote, base], { timeout: 90_000 });
  if (!f.ok) return { ok: false, error: `Impossible de joindre le dépôt distant : ${lastLines(f.err) || 'pas de réponse'}. Rien n'a été envoyé : recommence quand la connexion est revenue.` };
  const foreign = aheadOf(remote, base).filter((subject) => !FROM_DASHBOARD.test(subject));
  if (foreign.length) return { ok: false, error: `Des enregistrements qui ne viennent pas du tableau de bord attendent sur ${base} (« ${foreign[0]} »${foreign.length > 1 ? '…' : ''}) : ils doivent passer par une PR, pas par cet envoi. Demande à Claude Code de s'en occuper.` };

  const { files } = settingsToSend(cfg, pending);
  if (files.length) {
    if (!git(['add', '--', ...files]).ok) return { ok: false, error: 'Impossible de préparer l\'enregistrement.' };
    // L'humain enregistre ici ses propres réglages et validations : les contrôles de code n'ont rien à y vérifier.
    const commit = git(['commit', '--no-verify', '-m', SETTINGS_COMMIT, '--', ...files]);
    if (!commit.ok) return commitRefused(commit);
  }
  const sent = aheadOf(remote, base).length;
  if (!sent) return { ok: true, branch: base, sent: 0 };
  const kept = 'Tes réglages sont enregistrés sur cet ordinateur.';
  if (Number(git(['rev-list', '--count', `HEAD..${remote}/${base}`]).out || 0) > 0) {
    // Reporter l'enregistrement demande un dossier sans autre modification : on ne met rien de côté à la place de l'humain.
    const dirty = dirtyFiles();
    if (dirty.length) return { ok: false, error: `Le dépôt distant a avancé, et d'autres fichiers sont modifiés sur cet ordinateur (${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? '…' : ''}) : l'envoi automatique est impossible tant qu'ils ne sont pas enregistrés ou annulés. ${kept} Demande à Claude Code de s'en occuper.` };
    const rebase = git(['rebase', `${remote}/${base}`], { timeout: 60_000 });
    if (!rebase.ok) {
      git(['rebase', '--abort']);
      return { ok: false, error: `Le dépôt distant a reçu entre-temps un changement qui touche les mêmes fichiers que tes réglages : l'envoi automatique est impossible. ${kept} Demande à Claude Code de les réunir avec ${base}.` };
    }
  }
  const push = git(['push', remote, `HEAD:refs/heads/${base}`], { timeout: PUSH_TIMEOUT });
  if (push.ok) return { ok: true, branch: base, sent };
  const red = failedChecks(push);
  if (red) return { ok: false, error: `Les contrôles du projet passent avant chaque envoi, et ils sont rouges (${red.slice(0, 3).join(' ; ')}). ${kept} Remets les contrôles au vert, en validant les fichiers de règles s'il en reste, puis renvoie.` };
  if (!PROTECTED_BRANCH.test(push.err)) return { ok: false, error: `Envoi refusé par le dépôt distant : ${lastLines(push.err)}` };
  // La branche principale n'accepte que des PR : l'enregistrement part sur une branche à part, que l'humain fusionne.
  // Un envoi précédent a pu en créer une : on la complète. Les contrôles viennent de passer sur ce même enregistrement
  // (premier envoi, hook pre-push) : on ne les repasse pas une seconde fois.
  const earlier = git(['for-each-ref', '--format=%(refname:short)', '--merged', 'HEAD', `refs/remotes/${remote}/${SIDE}`]).out.split('\n').filter(Boolean)
    .find((ref) => Number(git(['rev-list', '--count', `${remote}/${base}..${ref}`]).out || 0) > 0);
  const side = earlier ? earlier.slice(remote.length + 1) : `${SIDE}${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`;
  const pushed = git(['push', '--no-verify', remote, `HEAD:refs/heads/${side}`], { timeout: 90_000 });
  if (!pushed.ok) return { ok: false, error: `Envoi refusé par le dépôt distant : ${lastLines(pushed.err)}` };
  git(['fetch', remote, side], { timeout: 90_000 });
  return { ok: true, via: 'branche', branch: side, base, sent, link: compareLink(remote, base, side) };
}

/** Nouvel examen de l'outil GitHub (après son installation ou sa connexion). */
export function recheckGithub() { return { ok: true, github: githubTool(true) }; }

const needGithub = () => (githubTool() === 'prêt' ? null : { ok: false, error: githubTool() === 'absent' ? 'L\'outil GitHub (gh) n\'est pas installé sur cet ordinateur.' : 'L\'outil GitHub (gh) n\'est pas connecté : lance « gh auth login » dans un terminal.' });
const prOf = (branch) => openPullRequests()[branch] ?? null;

/**
 * Relance le fil d'une branche. Deux voies, dans cet ordre :
 *   1. lui écrire directement (commande claude, d'après l'identifiant de session lu dans ses enregistrements) ;
 *   2. à défaut, commenter sa PR : un fil cloud surveille sa PR et reprend quand un commentaire y arrive.
 * Le texte est fixé ici, d'après l'état des specs de la branche : rien de ce que la page envoie n'est transmis au fil.
 * `compose` : le serveur peut fournir un texte propre au mode de travail (mode simple) ; s'il renvoie null, texte habituel.
 */
export function nudgeThread(branch, { compose = () => null } = {}) {
  if (!BRANCH.test(String(branch))) return { ok: false, error: 'Nom de branche invalide.' };
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const base = defaultBranch(remote);
  if (!git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`]).ok) return { ok: false, error: `La branche ${branch} est introuvable. Actualise la liste.` };
  const specs = specsOf(`${remote}/${branch}`, `${remote}/${base}`);
  const ids = (st) => specs.filter((sp) => sp.statut === st).map((sp) => sp.id);
  const [draft, approved, running, review] = [ids('brouillon'), ids('approuvée'), ids('en cours'), ids('en revue')];
  if (draft.length && !approved.length && !running.length && !review.length) return { ok: false, error: `${draft.join(', ')} n'est pas encore approuvée sur le dépôt distant. Approuve-la et envoie l'approbation d'abord.` };
  const head = 'Message de l\'humain, envoyé depuis le tableau de bord S-DAL.';
  const own = compose(branch, { approved, running, review });
  let body;
  if (own) body = `${head}\n\n${own}`;
  else if (approved.length) body = `${head}\n\n${approved.join(', ')} ${approved.length > 1 ? 'sont approuvées' : 'est approuvée'} : l'approbation est sur la branche ${branch}. Récupère la branche (git pull), puis lance /s-dal:implement ${approved[0]}. Quand le code est prêt, lance /s-dal:review ${approved[0]} et pousse.`;
  else if (running.length) body = `${head}\n\nReprends /s-dal:implement ${running[0]} sur la branche ${branch} là où il en est. Quand le code est prêt, lance /s-dal:review ${running[0]} et pousse.`;
  else if (review.length) body = `${head}\n\nJ'ai regardé ${review[0]} sur la branche ${branch}. Récupère la branche (git pull) pour voir mes coches et mes remarques, corrige ce qui doit l'être, puis relance /s-dal:review ${review[0]} et pousse.`;
  else body = `${head}\n\nReprends le travail sur la branche ${branch} là où il en est, et dis-moi ce qui reste à faire de mon côté.`;

  const session = sessionOf(`${remote}/${branch}`, `${remote}/${base}`);
  let why = 'aucun identifiant de fil dans les enregistrements de la branche';
  if (session) {
    const sent = writeToThread(session, body);
    if (sent.ok) return { ok: true, via: 'fil', url: sent.url };
    why = sent.error;
  }
  const pr = githubTool() === 'prêt' ? prOf(branch) : null;
  if (pr) {
    const r = gh(['pr', 'comment', String(pr.number), '--body-file', '-'], { input: body });
    if (r.ok) return { ok: true, via: 'pr', pr: pr.number };
    why = `${why} ; commentaire refusé par GitHub : ${lastLines(r.err)}`;
  }
  return { ok: false, error: `Le fil n'a pas pu être relancé d'ici (${why}). Ouvre le fil dans Claude Code et colle-lui le message ci-dessous.`, copy: body, thread: session ? `https://claude.ai/code/${session}` : null };
}

/**
 * Passe sur cet ordinateur les contrôles que GitHub aurait passés sur la PR : la branche est sortie dans un dossier
 * temporaire (le dossier du projet ne bouge pas), « node checks/run.mjs » y tourne, puis le dossier est retiré.
 * Sert quand GitHub n'a pas lancé ses vérifications. Le verdict vaut pour l'enregistrement vérifié, pas pour la suite.
 */
export function verifyBranch(branch) {
  if (!BRANCH.test(String(branch))) return { ok: false, error: 'Nom de branche invalide.' };
  const remote = remoteName();
  if (!remote) return { ok: false, error: 'Ce projet n\'est relié à aucun dépôt distant.' };
  const base = defaultBranch(remote);
  git(['fetch', '--quiet', remote, branch], { timeout: 60_000 });
  const ref = `refs/remotes/${remote}/${branch}`;
  const sha = git(['rev-parse', '--verify', '--quiet', ref]).out;
  if (!sha) return { ok: false, error: `La branche ${branch} est introuvable. Actualise la liste.` };
  git(['fetch', '--quiet', remote, base], { timeout: 60_000 });
  const baseSha = git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${base}`]).out;
  if (!baseSha) return { ok: false, error: `La branche principale ${base} est introuvable sur le dépôt distant.` };
  // Une branche qui change les contrôles eux-mêmes ne peut pas être son propre juge : celle-là se relit sur GitHub.
  const changed = git(['diff', '--name-only', `${remote}/${base}...${sha}`]).out.split('\n').filter(Boolean);
  const guarded = changed.filter((f) => isProtected(f) && !f.startsWith(`${APPROVALS_DIR}/`));
  if (guarded.length) return { ok: false, error: `Cette branche modifie des fichiers protégés de S-DAL (${guarded.slice(0, 3).join(', ')}${guarded.length > 3 ? '…' : ''}) : elle ne se vérifie pas d'ici. Relis-la sur GitHub.` };

  const pr = githubTool() === 'prêt' ? prOf(branch) : null;
  let body = '';
  if (pr) { try { body = JSON.parse(gh(['pr', 'view', String(pr.number), '--json', 'body']).out).body ?? ''; } catch { body = ''; } }
  const dir = mkdtempSync(join(tmpdir(), 's-dal-verif-'));
  let report = null; let status = null; let trouble = '';
  try {
    const add = git(['worktree', 'add', '--detach', '--force', dir, sha], { timeout: 180_000 });
    if (!add.ok) return { ok: false, error: `La branche n'a pas pu être sortie dans un dossier temporaire : ${lastLines(add.err)}` };
    // Comme sur GitHub, on juge le résultat de la fusion avec la branche principale, pas la branche seule :
    // les contrôles qui tournent sont alors ceux de la branche principale. Cette fusion reste dans le dossier temporaire.
    const merged = spawnSync('git', ['-c', 'user.name=S-DAL', '-c', 'user.email=s-dal@localhost', 'merge', '--no-verify', '--no-edit', '--quiet', baseSha],
      { cwd: dir, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (merged.status !== 0) return { ok: false, error: `Cette branche ne se fusionne pas proprement avec ${base} : elle modifie les mêmes lignes qu'un changement arrivé depuis. Relance son fil pour qu'il se mette à jour.` };
    const env = { ...process.env, PR_TITLE: pr?.title ?? '', PR_BODY: body, GITHUB_HEAD_REF: branch };
    if (remote === 'origin') env.GITHUB_BASE_REF = base;
    for (const k of ['CI', 'GITHUB_ACTIONS', 'GITHUB_STEP_SUMMARY', 'CLAUDE_PROJECT_DIR']) delete env[k];
    const r = spawnSync(process.execPath, [join(dir, 'checks', 'run.mjs')], { cwd: dir, encoding: 'utf8', timeout: 20 * 60_000, windowsHide: true, env });
    status = r.status;
    trouble = r.error ? String(r.error.message) : lastLines(r.stderr ?? '');
    try { report = JSON.parse(readFileSync(join(dir, '.claude', 'state', 'last-checks.json'), 'utf8')); } catch { report = null; }
  } finally {
    git(['worktree', 'remove', '--force', dir], { timeout: 60_000 });
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* le système le nettoiera */ }
    git(['worktree', 'prune']);
  }
  if (!report) return { ok: false, error: `Les contrôles n'ont pas pu tourner ici${trouble ? ` : ${trouble}` : '.'}` };
  // Le détail d'un contrôle est ce qu'il a écrit : on le garde court, sans le chemin du journal, resté dans le dossier retiré.
  const detail = (x) => String(x.details ?? '').split('\n').filter((l) => !/^Journal complet/.test(l)).join('\n').trim().slice(0, 3000);
  const pick = (st) => report.results.filter((x) => x.state === st).map((x) => ({ label: x.label, summary: x.summary, details: detail(x) }));
  // Un contrôle « ignoré » l'est soit parce qu'il n'a rien à juger ici (aucune spec, aucune commande), soit parce que
  // son outil manque sur cet ordinateur : seul le second cas est un trou dans la vérification, et il est nommé.
  const skipped = pick('ignoré');
  const verdict = { ok: status === 0, at: new Date().toISOString(), sha, base: baseSha, mode: report.mode,
    passed: report.results.filter((x) => x.state === 'ok').length, missing: skipped.filter((x) => /^outil absent/.test(x.summary)),
    idle: skipped.filter((x) => !/^outil absent/.test(x.summary)).length, warnings: pick('avertissement'), blocking: pick('échec') };
  verdicts.set(sha, verdict);
  if (!verdict.ok) return { ok: false, verdict, error: `Vérification en échec sur cet ordinateur : ${verdict.blocking.map((x) => x.label).join(', ') || 'voir le détail'}.` };
  return { ok: true, verdict, branch };
}

/**
 * Fusionne la PR d'une branche dont toutes les specs sont terminées. `accept` : statuts admis en plus (en mode
 * simple, une spec relue reste « en revue » jusqu'à la fusion ; c'est l'appelant qui vérifie le verdict de revue).
 */
export function mergePullRequest(branch, { accept = [] } = {}) {
  if (!BRANCH.test(String(branch))) return { ok: false, error: 'Nom de branche invalide.' };
  const miss = needGithub(); if (miss) return miss;
  const remote = remoteName();
  const base = defaultBranch(remote);
  const pr = prOf(branch);
  if (!pr) return { ok: false, error: `La branche ${branch} n'a pas de PR ouverte.` };
  const specs = specsOf(`${remote}/${branch}`, `${remote}/${base}`);
  const open = specs.filter((sp) => !['terminée', 'abandonnée', ...accept].includes(sp.statut)).map((sp) => `${sp.id} (${sp.statut})`);
  if (open.length) return { ok: false, error: `Fusion refusée : ${open.join(', ')} n'est pas ${accept.length ? 'prête' : 'terminée'} sur cette branche.` };
  if (pr.checks === 'en échec') {
    const names = pr.failed.filter((f) => !f.notStarted).map((f) => f.name).join(', ');
    return { ok: false, error: `Fusion refusée : ${names || 'une vérification'} a échoué sur GitHub. Ouvre la PR pour lire le détail.` };
  }
  if (pr.checks === 'non démarrées' && pr.local && !pr.local.ok) {
    return { ok: false, error: `Fusion refusée : les contrôles passés sur cet ordinateur sont en échec (${pr.local.blocking.map((x) => x.label).join(', ') || 'voir le détail'}). Relance le fil pour qu'il corrige.` };
  }
  if (pr.checks === 'non démarrées' && !pr.local?.ok) {
    return { ok: false, error: 'GitHub n\'a pas lancé les vérifications de cette PR. Clique d\'abord sur « Vérifier sur cet ordinateur ».' };
  }
  // La fusion ne vaut que pour l'enregistrement regardé : si la branche a bougé entre-temps, GitHub refuse.
  const r = gh(['pr', 'merge', String(pr.number), '--merge', ...(pr.sha ? ['--match-head-commit', pr.sha] : [])], { timeout: 60_000 });
  return r.ok ? { ok: true, pr: pr.number } : { ok: false, error: `Fusion refusée par GitHub : ${lastLines(r.err)}` };
}
