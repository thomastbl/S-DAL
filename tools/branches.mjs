// Branches en attente : les specs écrites ailleurs que sur cet ordinateur (fils cloud de Projects) arrivent sur une
// branche distante. Ce module les liste, ouvre une branche pour que l'humain approuve sa spec dans le tableau de bord,
// puis renvoie l'approbation. Réservé à l'humain : seul le tableau de bord l'appelle.
import { spawnSync } from 'node:child_process';
import { ROOT, SPEC_DIR, APPROVALS_DIR, ROADMAP_FILE, frontmatter, parseRoadmap } from '../checks/lib.mjs';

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
/** Les PR ouvertes, par nom de branche. */
function openPullRequests() {
  if (githubTool() !== 'prêt') return {};
  const r = gh(['pr', 'list', '--state', 'open', '--limit', '60', '--json', 'number,headRefName,title,url,isDraft,statusCheckRollup']);
  if (!r.ok) return {};
  let list = [];
  try { list = JSON.parse(r.out); } catch { list = []; }
  const byBranch = {};
  for (const pr of list) {
    const runs = (pr.statusCheckRollup ?? []).map((c) => String(c.conclusion || c.state || c.status || '').toUpperCase());
    const checks = !runs.length ? 'aucune' : runs.some((c) => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'STARTUP_FAILURE'].includes(c)) ? 'en échec'
      : runs.every((c) => ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(c)) ? 'réussies' : 'en cours';
    byBranch[pr.headRefName] = { number: pr.number, title: pr.title, url: pr.url, draft: Boolean(pr.isDraft), checks };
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

function specsOf(ref, base) {
  const changed = git(['diff', '--name-only', `${base}...${ref}`, '--', SPEC_DIR]).out.split('\n')
    .filter((f) => /\/SPEC-\d{4,}[^/]*\.md$/.test(f) && !f.includes('/archive/'));
  return changed.slice(0, 20).map((path) => {
    const text = git(['show', `${ref}:${path}`]).out;
    if (!text) return null;
    const { data } = frontmatter(text);
    const id = (path.match(/SPEC-\d{4,}/) ?? [])[0];
    return { id, path, titre: data.titre ?? data.title ?? id, statut: data.statut ?? 'brouillon' };
  }).filter(Boolean);
}

/** Ce que le tableau de bord affiche : la branche courante, ce qui reste à envoyer, et les branches distantes qui portent une spec. */
export function branchesView() {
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
    const specs = specsOf(ref, `${remote}/${base}`);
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
    if (!commit.ok) {
      if (/tell me who you are|auto-detect email|user\.(name|email)/i.test(commit.err)) {
        return { ok: false, error: 'git ne connaît pas encore ton nom sur cet ordinateur. Dans un terminal, lance une fois : git config --global user.name "Ton Nom" puis git config --global user.email "ton@adresse", et recommence.' };
      }
      return { ok: false, error: `Enregistrement refusé : ${lastLines(commit.err || commit.out)}` };
    }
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
  if (!ff.ok) return { ok: false, error: 'Ton dossier et le dépôt distant ont chacun des changements que l\'autre n\'a pas : la mise à jour automatique est impossible. Demande à Claude Code de les réunir.' };
  return { ok: true, branch: here, updated: Number(git(['rev-list', '--count', `${before}..HEAD`]).out || 0) };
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
 */
export function nudgeThread(branch) {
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
  let body;
  if (approved.length) body = `${head}\n\n${approved.join(', ')} ${approved.length > 1 ? 'sont approuvées' : 'est approuvée'} : l'approbation est sur la branche ${branch}. Récupère la branche (git pull), puis lance /s-dal:implement ${approved[0]}. Quand le code est prêt, lance /s-dal:review ${approved[0]} et pousse.`;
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

/** Fusionne la PR d'une branche dont toutes les specs sont terminées. */
export function mergePullRequest(branch) {
  if (!BRANCH.test(String(branch))) return { ok: false, error: 'Nom de branche invalide.' };
  const miss = needGithub(); if (miss) return miss;
  const remote = remoteName();
  const base = defaultBranch(remote);
  const pr = prOf(branch);
  if (!pr) return { ok: false, error: `La branche ${branch} n'a pas de PR ouverte.` };
  const specs = specsOf(`${remote}/${branch}`, `${remote}/${base}`);
  const open = specs.filter((sp) => !['terminée', 'abandonnée'].includes(sp.statut)).map((sp) => `${sp.id} (${sp.statut})`);
  if (open.length) return { ok: false, error: `Fusion refusée : ${open.join(', ')} n'est pas terminée sur cette branche.` };
  if (pr.checks === 'en échec') return { ok: false, error: 'Fusion refusée : les vérifications automatiques de la PR sont en échec. Regarde la PR sur GitHub.' };
  const r = gh(['pr', 'merge', String(pr.number), '--merge'], { timeout: 60_000 });
  return r.ok ? { ok: true, pr: pr.number } : { ok: false, error: `Fusion refusée par GitHub : ${lastLines(r.err)}` };
}
