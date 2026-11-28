#!/usr/bin/env node
// Met à jour les fichiers de S-DAL dans un projet déjà équipé, à partir de ce dossier S-DAL.
// À lancer par l'humain, depuis le dossier S-DAL (pas depuis le projet) :
//
//   node scripts/update.mjs /chemin/vers/le-projet            met à jour, sans rien enregistrer dans git
//   node scripts/update.mjs /chemin/vers/le-projet --check    montre ce qui changerait, sans rien écrire
//   node scripts/update.mjs /chemin/vers/le-projet --commit   met à jour et enregistre le résultat dans git
//   … --commit --push                                         et l'envoie au dépôt distant
//
// Ce qui est mis à jour : le code de S-DAL (contrôles, outils, scripts, garde-fous, commandes, sous-agents, hooks git,
// workflows, lanceurs) et ses modes d'emploi. Ce qui n'est jamais touché : ton code, tes specs, tes décisions, ta
// mémoire de projet, CLAUDE.md, et tes réglages (project.config.json).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const target = args.find((a) => !a.startsWith('--')) ? resolve(args.find((a) => !a.startsWith('--'))) : null;
const die = (msg) => { console.error(`Arrêt : ${msg}`); process.exit(1); };
const posix = (p) => p.split(sep).join('/');
const git = (...a) => spawnSync('git', a, { cwd: target, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });

// Dossiers entièrement fournis par S-DAL, et fichiers isolés qu'il fournit dans des dossiers qui t'appartiennent.
const DIRS = ['checks', 'tools', 'scripts', '.claude/hooks', '.claude/skills', '.claude/agents', '.githooks', '.github/workflows', 'presets'];
const FILES = ['docs/specs/README.md', 'docs/specs/_TEMPLATE.md', 'docs/adr/_TEMPLATE.md', 'docs/quality/approvals/README.md', 'docs/CONFORMITE.md'];
const LAUNCHERS = ['Tableau-de-bord.cmd', 'Tableau-de-bord.command', 'Tableau-de-bord.sh'];
// Jamais copiés dans un projet ; ou seulement s'ils y sont déjà.
const NEVER = (rel) => rel === 'checks/integrity.lock' || rel.startsWith('presets/kits/') || rel === 'scripts/build-plugin.mjs';
const ONLY_IF_PRESENT = new Set(['scripts/adopt.mjs', 'scripts/update.mjs']);

if (!target) die('indique le dossier du projet : node scripts/update.mjs /chemin/vers/le-projet');
if (!existsSync(target) || !statSync(target).isDirectory()) die(`${target} n'est pas un dossier.`);
if (target === TEMPLATE) die('ce dossier est le dossier S-DAL lui-même. Indique le dossier d\'un projet.');
let cfg = null;
try { cfg = JSON.parse(readFileSync(join(target, 'project.config.json'), 'utf8')); } catch { cfg = null; }
if (!cfg || !existsSync(join(target, 'checks', 'lib.mjs'))) die('ce dossier n\'est pas équipé de S-DAL. Utilise « Équiper un projet existant ».');
if (!Array.isArray(cfg.stacks) || !cfg.stacks.length) die('ce dossier S-DAL n\'a aucun type de projet : c\'est un modèle, pas un projet.');

const check = flags.has('--check');
const inGit = git('rev-parse', '--is-inside-work-tree').status === 0;
if (!check && inGit) {
  const dirty = git('status', '--porcelain', '--untracked-files=no').stdout.split('\n').filter(Boolean);
  if (dirty.length) die(`des fichiers du projet sont modifiés et pas encore enregistrés (${dirty.slice(0, 3).map((l) => l.slice(3)).join(', ')}${dirty.length > 3 ? '…' : ''}). Enregistre-les d'abord : la mise à jour doit rester un changement à part, facile à annuler.`);
}

if (!check && inGit) {
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
  const head = git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD').stdout.trim().replace('origin/', '');
  const main = head || (['main', 'master'].includes(branch) ? branch : 'main');
  if (branch !== main && !flags.has('--any-branch')) die(`le projet est sur la branche « ${branch} ». Reviens sur « ${main} » avant de mettre S-DAL à jour, pour que tous les fils partent de la nouvelle version.`);
}

function walk(dir, base = dir) {
  const out = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, d.name);
    if (d.isDirectory()) { if (d.name !== 'node_modules' && d.name !== 'state') out.push(...walk(abs, base)); } else out.push(posix(abs.slice(base.length + 1)));
  }
  return out;
}
const same = (a, b) => readFileSync(a, 'utf8').replace(/\r\n/g, '\n') === readFileSync(b, 'utf8').replace(/\r\n/g, '\n');

const plan = [];   // { from, rel, kind }
const consider = (from, rel) => {
  if (NEVER(rel)) return;
  const to = join(target, rel);
  const present = existsSync(to);
  if (!present && ONLY_IF_PRESENT.has(rel)) return;
  if (present && same(from, to)) return;
  plan.push({ from, rel, kind: present ? 'mis à jour' : 'ajouté' });
};
for (const dir of DIRS) {
  const from = join(TEMPLATE, dir);
  if (!existsSync(from)) continue;
  for (const rel of walk(from)) consider(join(from, rel), `${dir}/${rel}`);
}
for (const rel of FILES) if (existsSync(join(TEMPLATE, rel))) consider(join(TEMPLATE, rel), rel);
for (const name of LAUNCHERS) if (existsSync(join(TEMPLATE, 'presets', 'launchers', name))) consider(join(TEMPLATE, 'presets', 'launchers', name), name);

const updated = plan.filter((p) => p.kind === 'mis à jour');
const added = plan.filter((p) => p.kind === 'ajouté');
console.log(`Projet : ${target}`);
console.log(`  fichiers de S-DAL à mettre à jour : ${updated.length}`);
console.log(`  fichiers de S-DAL à ajouter       : ${added.length}`);
for (const p of plan.slice(0, 40)) console.log(`    ${p.kind === 'ajouté' ? '+' : '~'} ${p.rel}`);
if (plan.length > 40) console.log(`    … et ${plan.length - 40} autres`);
if (!plan.length) { console.log('Ce projet a déjà la version de S-DAL de ce dossier.'); process.exit(0); }
if (check) { console.log('Rien n\'a été écrit (--check).'); process.exit(0); }

for (const p of plan) { mkdirSync(dirname(join(target, p.rel)), { recursive: true }); cpSync(p.from, join(target, p.rel)); }

// Les fichiers dérivés (réglages de Claude Code, consignes) et le verrou d'intégrité sont refaits par le projet lui-même.
const run = (script, ...a) => spawnSync(process.execPath, [script, ...a], { cwd: target, encoding: 'utf8', windowsHide: true, timeout: 5 * 60_000 });
const conf = run('scripts/configure.mjs');
if (conf.status !== 0) die(`les fichiers sont copiés, mais la configuration du projet n'a pas pu être régénérée :\n${(conf.stderr || conf.stdout).trim().split('\n').slice(-5).join('\n')}\nPour annuler : git checkout -- . dans le dossier du projet.`);
const verify = run('checks/run.mjs', '--only', 'integrity,config');
const ok = verify.status === 0 && !/ÉCHEC/.test(verify.stdout);
console.log(`  configuration régénérée et fichiers de gouvernance validés : ${ok ? 'oui' : 'à vérifier (node checks/run.mjs)'}`);

if (flags.has('--commit') && inGit) {
  git('add', '-A');
  const c = git('commit', '--no-verify', '-m', 'chore: mise à jour de S-DAL');
  if (c.status !== 0) die(`les fichiers sont à jour, mais l'enregistrement dans git a échoué : ${(c.stderr || c.stdout).trim().split('\n').pop()}`);
  console.log('  enregistré dans git : oui (pour annuler : git revert HEAD)');
  if (flags.has('--push')) {
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
    const hasRemote = git('remote').stdout.trim().length > 0;
    if (!hasRemote) console.log('  envoyé au dépôt distant : non (ce projet n\'en a pas)');
    else {
      const p = spawnSync('git', ['push', '--no-verify', '--set-upstream', git('remote').stdout.trim().split('\n')[0], branch], { cwd: target, encoding: 'utf8', windowsHide: true, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
      console.log(`  envoyé au dépôt distant : ${p.status === 0 ? `oui (${branch})` : `non (${(p.stderr || '').trim().split('\n').pop()})`}`);
    }
  }
} else {
  console.log('  enregistré dans git : non. Vérifie, puis enregistre (ou annule avec : git checkout -- .).');
}
console.log(`Terminé : ${updated.length} fichier(s) mis à jour, ${added.length} ajouté(s).`);
