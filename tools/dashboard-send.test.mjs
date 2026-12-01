// Ces tests travaillent sur une copie jetable du dossier, reliée à un faux dépôt distant lui aussi jetable : ils y
// changent le mode comme le ferait l'humain depuis son tableau de bord, puis envoient ce changement, et regardent ce
// qui arrive (ou non) sur le dépôt distant. Rien ne touche le projet ni GitHub.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', 'node_modules']);
let top; let dir; let origin; let lib; let governance; let branches; let config; let start;
const load = (file) => import(pathToFileURL(join(dir, file)).href);
const gitIn = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  assert.equal(r.status, 0, `git ${args.join(' ')} : ${r.stderr}`);
  return r.stdout.trim();
};
const git = (...args) => gitIn(dir, ...args);
const remote = (...args) => gitIn(origin, ...args);
const cfg = () => lib.loadConfig({ fresh: true });
const pending = () => governance.integrityDiff(cfg());
const toSend = () => branches.settingsToSend(cfg(), pending());
const send = () => branches.sendSettings(cfg(), pending());
const sentFiles = (ref = 'main') => remote('show', '--name-only', '--format=', ref).split('\n').filter(Boolean).sort();
const MODE_FILES = ['.claude/settings.json', 'CLAUDE.md', 'checks/integrity.lock', 'project.config.json'];
/** Un autre poste pousse un changement sur la branche principale du dépôt distant. */
function elsewhere(file, text) {
  const other = join(top, `autre-${Date.now()}`);
  gitIn(top, 'clone', '-q', origin, other);
  gitIn(other, 'config', 'user.name', 'Autre'); gitIn(other, 'config', 'user.email', 'autre@exemple.test');
  mkdirSync(dirname(join(other, file)), { recursive: true });
  writeFileSync(join(other, file), text);
  gitIn(other, 'add', '--', file); gitIn(other, 'commit', '-q', '-m', 'feat: changement venu d\'ailleurs'); gitIn(other, 'push', '-q', 'origin', 'HEAD:main');
}

before(async () => {
  top = mkdtempSync(join(tmpdir(), 'sdal-envoi-'));
  dir = join(top, 'dossier'); origin = join(top, 'distant.git');
  cpSync(TEMPLATE, dir, { recursive: true, filter: (src) => { const rel = src.slice(TEMPLATE.length + 1); return !SKIP.has(rel.split(sep)[0]) && rel !== join('.claude', 'state'); } });
  lib = await load('checks/lib.mjs'); governance = await load('checks/governance.mjs');
  branches = await load('tools/branches.mjs'); config = await load('tools/dashboard-config.mjs');
  spawnSync(process.execPath, [join(dir, 'scripts', 'configure.mjs')], { cwd: dir, encoding: 'utf8' });
  governance.relock(cfg());
  gitIn(top, 'init', '-q', '--bare', '-b', 'main', origin);
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Humain'); git('config', 'user.email', 'humain@exemple.test'); git('config', 'core.autocrlf', 'false');
  git('add', '-A'); git('commit', '-q', '-m', 'chore: départ');
  git('remote', 'add', 'origin', origin); git('push', '-q', '-u', 'origin', 'main');
  start = git('rev-parse', 'HEAD');
});
after(() => rmSync(top, { recursive: true, force: true }));
beforeEach(() => {
  rmSync(join(origin, 'hooks', 'pre-receive'), { force: true });
  if (existsSync(join(dir, '.git', 'rebase-merge'))) git('rebase', '--abort');
  git('checkout', '-q', '-f', 'main'); git('reset', '-q', '--hard', start); git('clean', '-q', '-fd');
  remote('update-ref', 'refs/heads/main', start);
  for (const ref of remote('for-each-ref', '--format=%(refname)', 'refs/heads/reglages', 'refs/heads/claude').split('\n').filter(Boolean)) remote('update-ref', '-d', ref);
  git('fetch', '-q', '--prune', 'origin');
  lib.loadConfig({ fresh: true });
});

test('rien à envoyer tant que rien n\'a été réglé ici', () => {
  assert.deepEqual(toSend(), { files: [], commits: 0, side: null, base: 'main' });
  assert.deepEqual(send(), { ok: true, branch: 'main', sent: 0 });
});

test('un changement de mode est envoyé avec les fichiers qu\'il régénère, et rien d\'autre', () => {
  assert.equal(config.setMode('simple').ok, true);
  writeFileSync(join(dir, 'notes-perso.txt'), 'un fichier sans rapport\n');
  assert.deepEqual([...toSend().files].sort(), MODE_FILES);
  const r = send();
  assert.deepEqual(r, { ok: true, branch: 'main', sent: 1 });
  assert.equal(remote('log', '-1', '--format=%s', 'main'), 'chore: réglages et validations depuis le tableau de bord');
  assert.deepEqual(sentFiles(), MODE_FILES);
  assert.equal(JSON.parse(remote('show', 'main:project.config.json')).mode, 'simple');
  assert.match(remote('show', 'main:CLAUDE.md'), /Mode \*\*simple\*\*/);
  assert.deepEqual(toSend(), { files: [], commits: 0, side: null, base: 'main' });
  assert.equal(existsSync(join(dir, 'notes-perso.txt')), true);
  assert.match(git('status', '--porcelain'), /^\?\? notes-perso\.txt$/);
});

test('un fichier de règles modifié mais pas encore validé n\'est pas envoyé', () => {
  appendFileSync(join(dir, 'docs', 'quality', 'risk-grid.md'), '\nligne ajoutée sans validation\n');
  assert.equal(config.changeConfig((raw) => { raw.limits.diffLines = 450; }).ok, true);
  assert.deepEqual(pending().map((d) => d.file), ['docs/quality/risk-grid.md']);
  assert.equal(toSend().files.includes('docs/quality/risk-grid.md'), false);
  const r = send();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(sentFiles(), ['checks/integrity.lock', 'project.config.json']);
  assert.equal(git('status', '--porcelain'), 'M docs/quality/risk-grid.md', 'le fichier non validé reste ici, modifié');
  assert.deepEqual(pending().map((d) => d.file), ['docs/quality/risk-grid.md']);
});

test('en mode simple les contrôles bloquent : tant qu\'un fichier de règles attend sa validation, l\'envoi est refusé et le dit', () => {
  appendFileSync(join(dir, 'docs', 'quality', 'risk-grid.md'), '\nligne ajoutée sans validation\n');
  assert.equal(config.setMode('simple').ok, true);
  const refused = send();
  assert.equal(refused.ok, false);
  assert.match(refused.error, /contrôles du projet .* rouges \(1 fichier\(s\) de gouvernance modifié/);
  assert.equal(remote('rev-parse', 'main'), start);
  assert.equal(toSend().commits, 1, 'le réglage est enregistré ici et reste à envoyer');
  governance.relock(cfg());
  const r = send();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.sent, 2);
  assert.deepEqual(sentFiles('main~1'), MODE_FILES);
  assert.deepEqual(sentFiles(), ['checks/integrity.lock', 'docs/quality/risk-grid.md']);
  assert.deepEqual(toSend(), { files: [], commits: 0, side: null, base: 'main' });
});

test('une validation des fichiers de règles s\'envoie avec ce qu\'elle valide', () => {
  appendFileSync(join(dir, 'docs', 'quality', 'risk-grid.md'), '\nligne relue et validée\n');
  governance.relock(cfg());
  assert.deepEqual([...toSend().files].sort(), ['checks/integrity.lock', 'docs/quality/risk-grid.md']);
  assert.equal(send().ok, true);
  assert.deepEqual(sentFiles(), ['checks/integrity.lock', 'docs/quality/risk-grid.md']);
});

test('sans verrou, rien n\'est proposé ni envoyé comme validé', () => {
  assert.equal(config.setMode('simple').ok, true);
  rmSync(join(dir, 'checks', 'integrity.lock'));
  assert.equal(pending(), null);
  assert.deepEqual(toSend(), { files: [], commits: 0, side: null });
  assert.equal(send().ok, false);
  assert.equal(remote('rev-parse', 'main'), start);
});

test('si le dépôt distant a avancé sur d\'autres fichiers, le réglage est reporté par-dessus puis envoyé', () => {
  elsewhere('docs/ailleurs.md', 'un document ajouté depuis un autre poste\n');
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(remote('log', '--format=%s', 'main').split('\n').slice(0, 2), ['chore: réglages et validations depuis le tableau de bord', 'feat: changement venu d\'ailleurs']);
  assert.equal(remote('rev-list', '--merges', '--count', 'main'), '0');
  assert.equal(existsSync(join(dir, 'docs', 'ailleurs.md')), true);
  assert.equal(git('rev-parse', 'HEAD'), remote('rev-parse', 'main'));
});

test('si le dépôt distant a changé les mêmes fichiers, rien n\'est envoyé et le dossier reste utilisable', () => {
  const text = readFileSync(join(dir, 'project.config.json'), 'utf8');
  assert.match(text, /"mode": "complet"/);
  elsewhere('project.config.json', text.replace('"mode": "complet"', '"mode":   "complet"'));
  const there = remote('rev-parse', 'main');
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, false);
  assert.match(r.error, /touche les mêmes fichiers/);
  assert.equal(remote('rev-parse', 'main'), there);
  assert.equal(existsSync(join(dir, '.git', 'rebase-merge')), false, 'aucun report laissé en plan');
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(JSON.parse(readFileSync(join(dir, 'project.config.json'), 'utf8')).mode, 'simple');
  assert.equal(toSend().commits, 1, 'le réglage est enregistré ici et reste à envoyer');
});

test('si la branche principale n\'accepte que des PR, le réglage part sur une branche à fusionner', () => {
  const hook = join(origin, 'hooks', 'pre-receive');
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\nwhile read old new ref; do if [ "$ref" = "refs/heads/main" ]; then echo "GH006: Protected branch update failed for refs/heads/main." >&2; exit 1; fi; done\n');
  chmodSync(hook, 0o755);
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.via, 'branche');
  assert.match(r.branch, /^reglages\/\d{8}-\d{6}$/);
  assert.equal(remote('rev-parse', 'main'), start);
  assert.deepEqual(sentFiles(r.branch), MODE_FILES);
  const waiting = toSend();
  assert.deepEqual([waiting.files, waiting.commits, waiting.side.branch, waiting.side.base], [[], 0, r.branch, 'main'], 'plus rien à envoyer : la branche à fusionner reste signalée, même après rechargement de la page');

  assert.equal(config.changeConfig((raw) => { raw.limits.diffLines = 450; }).ok, true);
  const again = send();
  assert.equal(again.ok, true, again.error);
  assert.equal(again.branch, r.branch, 'un second réglage complète la même branche');
  assert.equal(remote('for-each-ref', '--format=%(refname)', 'refs/heads/reglages').split('\n').length, 1);
  assert.equal(remote('rev-list', '--count', `main..${r.branch}`), '2');
});

test('après une fusion « squash » de la branche de réglages, la mise à jour du dossier passe et plus rien n\'attend', () => {
  const hook = join(origin, 'hooks', 'pre-receive');
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\nwhile read old new ref; do if [ "$ref" = "refs/heads/main" ]; then echo "GH006: Protected branch update failed for refs/heads/main." >&2; exit 1; fi; done\n');
  chmodSync(hook, 0o755);
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.via, 'branche', r.error);
  rmSync(hook);
  const other = join(top, 'fusion');
  gitIn(top, 'clone', '-q', origin, other);
  gitIn(other, 'config', 'user.name', 'Autre'); gitIn(other, 'config', 'user.email', 'autre@exemple.test');
  gitIn(other, 'merge', '-q', '--squash', `origin/${r.branch}`); gitIn(other, 'commit', '-q', '-m', 'Réglages (#12)'); gitIn(other, 'push', '-q', 'origin', 'HEAD:main');
  const updated = branches.updateFolder();
  assert.equal(updated.ok, true, updated.error);
  assert.equal(git('rev-parse', 'HEAD'), remote('rev-parse', 'main'));
  assert.equal(JSON.parse(readFileSync(join(dir, 'project.config.json'), 'utf8')).mode, 'simple');
  assert.deepEqual(toSend(), { files: [], commits: 0, side: null, base: 'main' });
});

test('la mise à jour du dossier ne reporte jamais un enregistrement qui ne vient pas du tableau de bord', () => {
  writeFileSync(join(dir, 'notes.txt'), 'travail en cours\n');
  git('add', '--', 'notes.txt'); git('commit', '-q', '-m', 'feat: travail local');
  const mine = git('rev-parse', 'HEAD');
  elsewhere('docs/ailleurs.md', 'un document ajouté depuis un autre poste\n');
  assert.equal(branches.updateFolder().ok, false);
  assert.equal(git('rev-parse', 'HEAD'), mine);
});

test('si le dépôt distant a avancé et qu\'un autre fichier est modifié ici, rien n\'est mis de côté ni envoyé', () => {
  elsewhere('docs/ailleurs.md', 'un document ajouté depuis un autre poste\n');
  const there = remote('rev-parse', 'main');
  appendFileSync(join(dir, 'README.md'), '\nnote en cours, pas encore enregistrée\n');
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, false);
  assert.match(r.error, /d'autres fichiers sont modifiés sur cet ordinateur \(README\.md\)/);
  assert.equal(remote('rev-parse', 'main'), there);
  assert.equal(git('stash', 'list'), '');
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /note en cours, pas encore enregistrée\n$/);
  assert.equal(git('status', '--porcelain'), 'M README.md');
  assert.equal(toSend().commits, 1);
});

test('un enregistrement déjà poussé sur une autre branche, mais absent de la branche principale, ne part pas par cet envoi', () => {
  writeFileSync(join(dir, 'notes.txt'), 'travail d\'un fil\n');
  git('add', '--', 'notes.txt'); git('commit', '-q', '-m', 'feat: travail d\'un fil'); git('push', '-q', 'origin', 'HEAD:refs/heads/claude/fil-1');
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, false);
  assert.match(r.error, /feat: travail d'un fil/);
  assert.equal(remote('rev-parse', 'main'), start);
  assert.equal(git('status', '--porcelain') !== '', true, 'rien n\'a été enregistré : les réglages restent des fichiers modifiés');
});

test('un fichier validé dont le nom contient une espace part sous son vrai nom', () => {
  writeFileSync(join(dir, 'tools', 'outil en plus.mjs'), 'export const ajout = true;\n');
  governance.relock(cfg());
  assert.deepEqual([...toSend().files].sort(), ['checks/integrity.lock', 'tools/outil en plus.mjs']);
  const r = send();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(sentFiles(), ['checks/integrity.lock', 'tools/outil en plus.mjs']);
});

test('un fichier protégé que le verrou ne connaît pas n\'a été validé par personne : il ne part pas', () => {
  writeFileSync(join(dir, 'tools', 'outil ajouté.mjs'), 'export const ajout = true;\n');
  governance.relock(cfg());
  assert.equal(config.changeConfig((raw) => { raw.limits.diffLines = 450; }).ok, true);
  assert.equal(toSend().files.some((f) => f.includes('outil')), false);
  const r = send();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(sentFiles(), ['checks/integrity.lock', 'project.config.json']);
  assert.equal(existsSync(join(dir, 'tools', 'outil ajouté.mjs')), true);
});

test('un refus qui n\'est pas une protection de branche est rapporté tel quel, sans branche de secours', () => {
  const hook = join(origin, 'hooks', 'pre-receive');
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\necho "disque plein" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, false);
  assert.equal(remote('for-each-ref', 'refs/heads/reglages'), '');
  assert.equal(toSend().commits, 1);
});

test('un enregistrement qui ne vient pas du tableau de bord ne part pas par cet envoi', () => {
  writeFileSync(join(dir, 'notes.txt'), 'travail en cours\n');
  git('add', '--', 'notes.txt'); git('commit', '-q', '-m', 'feat: travail local');
  assert.equal(config.setMode('simple').ok, true);
  const r = send();
  assert.equal(r.ok, false);
  assert.match(r.error, /feat: travail local/);
  assert.equal(remote('rev-parse', 'main'), start);
});

test('ailleurs que sur la branche principale, rien n\'est proposé ni envoyé', () => {
  git('checkout', '-q', '-b', 'travail');
  assert.equal(config.setMode('simple').ok, true);
  assert.deepEqual(toSend(), { files: [], commits: 0, side: null });
  assert.equal(send().ok, false);
  assert.equal(remote('rev-parse', 'main'), start);
});

test('retard du dossier : rien tant que le dépôt distant n\'a pas avancé, puis le nombre de changements à récupérer', () => {
  assert.deepEqual(branches.folderLag({ fresh: true }), { git: true, remote: 'origin', base: 'main', onBase: true, reached: true, behind: 0 });
  elsewhere('docs/ailleurs.md', 'un\n'); elsewhere('docs/ailleurs-2.md', 'deux\n');
  assert.equal(branches.folderLag().behind, 0, 'sans interroger le dépôt distant, le retard est le dernier connu');
  assert.equal(branches.folderLag({ fresh: true }).behind, 2);
  assert.deepEqual(branches.updateFolder(), { ok: true, branch: 'main', updated: 2 });
  assert.equal(branches.folderLag({ fresh: true }).behind, 0);
  assert.equal(readFileSync(join(dir, 'docs', 'ailleurs-2.md'), 'utf8'), 'deux\n');
});

test('retard du dossier : un enregistrement fait ici et pas encore envoyé ne compte pas comme du retard', () => {
  writeFileSync(join(dir, 'docs', 'ici.md'), 'ici\n');
  git('add', '--', 'docs/ici.md'); git('commit', '-q', '--no-verify', '-m', 'docs: note locale');
  assert.equal(branches.folderLag({ fresh: true }).behind, 0);
});

test('retard du dossier : ailleurs que sur la branche principale, aucun retard n\'est annoncé', () => {
  elsewhere('docs/ailleurs.md', 'un\n');
  git('checkout', '-q', '-b', 'claude/essai');
  assert.deepEqual(branches.folderLag({ fresh: true }), { git: true, remote: 'origin', base: 'main', onBase: false, reached: true, behind: 0 });
});

test('retard du dossier : si le dépôt distant ne répond pas, c\'est dit et rien n\'est inventé', () => {
  git('remote', 'set-url', 'origin', join(top, 'introuvable.git'));
  try {
    const lag = branches.folderLag({ fresh: true });
    assert.equal(lag.reached, false);
    assert.equal(lag.behind, 0);
  } finally { git('remote', 'set-url', 'origin', origin); }
});

test('retard du dossier : en avance et en retard à la fois, le retard est annoncé et la mise à jour refuse sans rien toucher', () => {
  writeFileSync(join(dir, 'docs', 'ici.md'), 'ici\n');
  git('add', '--', 'docs/ici.md'); git('commit', '-q', '--no-verify', '-m', 'docs: note locale');
  const head = git('rev-parse', 'HEAD');
  elsewhere('docs/ailleurs.md', 'un\n');
  assert.equal(branches.folderLag({ fresh: true }).behind, 1);
  assert.equal(branches.updateFolder().ok, false);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
});
