// Branches en attente : les specs écrites ailleurs que sur cet ordinateur (fils cloud de Projects) arrivent sur une
// branche distante. Ce module les liste, ouvre une branche pour que l'humain approuve sa spec dans le tableau de bord,
// puis renvoie l'approbation. Réservé à l'humain : seul le tableau de bord l'appelle.
import { spawnSync } from 'node:child_process';
import { ROOT, SPEC_DIR, APPROVALS_DIR, frontmatter } from '../checks/lib.mjs';

const git = (args, { timeout = 20_000 } = {}) => {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), raw: r.stdout ?? '', err: (r.stderr ?? '').trim() || (r.error ? String(r.error.message) : '') };
};
const lastLines = (text, n = 3) => text.split('\n').filter(Boolean).slice(-n).join(' ');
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
  const view = { git: true, remote, base, current: here, dirty: dirtyFiles().length, onBase: here === base };
  // À envoyer : approbations ou statuts modifiés et pas encore enregistrés, ou enregistrements pas encore poussés.
  const pendingFiles = statusFiles(['--untracked-files=all', '--', APPROVALS_DIR, SPEC_DIR]);
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  const ahead = upstream.ok ? Number(git(['rev-list', '--count', '@{u}..HEAD']).out || 0) : 0;
  view.toSend = { files: pendingFiles, commits: ahead, upstream: upstream.ok ? upstream.out : null };
  if (!base) return { ...view, branches: [] };
  const refs = git(['for-each-ref', '--sort=-committerdate', '--count=40', '--format=%(refname:short)|%(committerdate:iso8601-strict)|%(authorname)', `refs/remotes/${remote}`]).out.split('\n').filter(Boolean);
  view.branches = refs.map((line) => {
    const [ref, date, author] = line.split('|');
    const name = ref.replace(`${remote}/`, '');
    if (name === 'HEAD' || name === base || ref === remote) return null;
    const specs = specsOf(ref, `${remote}/${base}`);
    if (!specs.length) return null;
    return { name, ref, date, author, specs, waiting: specs.some((s) => s.statut === 'brouillon'), current: name === here };
  }).filter(Boolean).sort((a, b) => Number(b.waiting) - Number(a.waiting));   // celles qui attendent une approbation d'abord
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
