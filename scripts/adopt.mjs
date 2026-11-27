#!/usr/bin/env node
// Équipe un projet EXISTANT avec le template, sans copier d'exemple de code et sans rien détruire.
// Se lance depuis le dossier du template (vierge), par l'humain :
//
//   node scripts/adopt.mjs <dossier-du-projet> <type>[:sous-dossier] … [--name nom] [--with-layers] [--backup-dir dossier]
//   node scripts/adopt.mjs --revert <dossier-du-projet> [--from <dossier-de-sauvegarde>]
//
// Avant de toucher au projet, une copie complète est faite à côté de lui (<projet>-avant-template-<date>) et
// vérifiée. « --revert » remet le projet exactement dans cet état ; l'état équipé est lui aussi mis de côté.
import {
  cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Dossiers régénérables : ni sauvegardés ni effacés (dépendances, caches, fichiers générés par le moteur).
const REGENERABLE = new Set(['node_modules', '.godot', 'Library', 'Temp', 'Logs', '.venv', 'venv', '__pycache__', '.mypy_cache', '.ruff_cache', '.pytest_cache']);
const MANIFEST = '.sauvegarde-template.json';
const HOWTO = 'COMMENT-RESTAURER.txt';
const GOVERNANCE = ['project.config.json', 'CLAUDE.md', 'AGENTS.md', '.mcp.json', 'checks', 'tools', 'scripts', 'presets', '.claude', '.github', '.githooks', 'docs', 'prompts'];
// Fichiers pour lesquels la version du projet est conservée ; celle du template est proposée à côté.
const PROJECT_WINS = new Set(['.github/pull_request_template.md', '.github/CODEOWNERS']);
const MAY_COLLIDE = ['checks', 'tools', 'scripts', 'presets'];
const GITIGNORE_LINES = ['.claude/state/', '.claude/settings.local.json', 'CLAUDE.local.md', '.env', '.env.*', '!.env.example'];

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const valued = new Set(['--name', '--backup-dir', '--from']);
const positional = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1]));
const posix = (p) => p.split(sep).join('/');
const stamp = () => { const d = new Date(); const p2 = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`; };
const die = (msg) => { console.error(`Arrêt : ${msg}`); process.exit(1); };
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

/** Tous les fichiers et liens d'un dossier, hors dossiers régénérables. Renvoie des chemins relatifs. */
function walk(root, skip = () => false) {
  const out = [];
  const visit = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = posix(relative(root, full));
      if (REGENERABLE.has(name) || skip(rel)) continue;
      const st = lstatSync(full);
      if (st.isDirectory()) visit(full); else out.push({ rel, size: st.isSymbolicLink() ? 0 : st.size });
    }
  };
  visit(root);
  return out;
}
/** Dossiers régénérables présents (chemins relatifs), sans y descendre. */
function regenerableDirs(root) {
  const out = [];
  const visit = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (!lstatSync(full).isDirectory()) continue;
      if (REGENERABLE.has(name)) out.push(posix(relative(root, full))); else if (name !== '.git') visit(full);
    }
  };
  visit(root);
  return out;
}
const summary = (files) => ({ files: files.length, bytes: files.reduce((a, f) => a + f.size, 0) });
const copyTree = (from, to) => cpSync(from, to, {
  recursive: true, verbatimSymlinks: true, preserveTimestamps: true,
  filter: (src) => !REGENERABLE.has(basename(src)) && basename(src) !== MANIFEST && basename(src) !== HOWTO,
});

function checkTarget(raw) {
  if (!raw) die('indiquer le dossier du projet. Usage : node scripts/adopt.mjs <dossier-du-projet> <type> …');
  const target = resolve(raw);
  if (!existsSync(target) || !lstatSync(target).isDirectory()) die(`${target} n'est pas un dossier.`);
  if (target === parse(target).root || target === homedir()) die('ce dossier est trop large pour être un projet.');
  if (target === TEMPLATE || target.startsWith(TEMPLATE + sep) || TEMPLATE.startsWith(target + sep)) die('le projet et le dossier du template doivent être deux dossiers distincts, sans être l\'un dans l\'autre.');
  return target;
}

/* ------------------------------------------------------------------ retour arrière */

function revert() {
  const target = checkTarget(positional[0]);
  const parent = dirname(target); const base = basename(target);
  let backup = opt('--from') ? resolve(opt('--from')) : null;
  if (!backup) {
    const found = readdirSync(parent).filter((d) => d.startsWith(`${base}-avant-template-`) && existsSync(join(parent, d, MANIFEST))).sort();
    if (!found.length) die(`aucune sauvegarde « ${base}-avant-template-… » à côté du projet. Préciser --from <dossier>.`);
    backup = join(parent, found[found.length - 1]);
  }
  if (!existsSync(join(backup, MANIFEST))) die(`${backup} n'est pas une sauvegarde créée par ce script.`);
  const manifest = JSON.parse(readFileSync(join(backup, MANIFEST), 'utf8'));
  if (resolve(manifest.source) !== target) die(`cette sauvegarde vient de ${manifest.source}, pas de ${target}.`);

  // 1. L'état actuel est mis de côté : le retour arrière est lui-même réversible.
  const aside = join(parent, `${base}-equipe-${stamp()}`);
  copyTree(target, aside);
  const before = summary(walk(target)); const copied = summary(walk(aside));
  if (before.files !== copied.files || before.bytes !== copied.bytes) die(`la mise de côté de l'état actuel est incomplète (${copied.files}/${before.files} fichiers). Rien n'a été modifié.`);

  // 2. Le projet est vidé (sauf dossiers régénérables), puis la sauvegarde est recopiée.
  const clean = (dir) => {
    for (const name of readdirSync(dir)) {
      if (REGENERABLE.has(name)) continue;
      const full = join(dir, name);
      if (lstatSync(full).isDirectory()) { clean(full); if (!readdirSync(full).length) rmdirSync(full); } else {
        try { unlinkSync(full); } catch { rmSync(full, { force: true, maxRetries: 3 }); }
      }
    }
  };
  clean(target);
  // Les caches et dépendances apparus après l'adoption sont retirés ; ceux d'avant sont laissés tels quels.
  const removed = regenerableDirs(target).filter((d) => !(manifest.regenerable ?? []).includes(d));
  for (const d of removed) rmSync(join(target, d), { recursive: true, force: true, maxRetries: 3 });
  const prune = (dir) => { for (const name of readdirSync(dir)) { const full = join(dir, name); if (lstatSync(full).isDirectory() && !REGENERABLE.has(name)) { prune(full); if (!readdirSync(full).length) rmdirSync(full); } } };
  prune(target);
  copyTree(backup, target);
  const restored = summary(walk(target));
  const expected = { files: manifest.files, bytes: manifest.bytes };
  const exact = restored.files === expected.files && restored.bytes === expected.bytes;
  console.log([
    exact ? 'Projet remis dans son état d\'avant le template.' : 'ATTENTION : la restauration ne correspond pas exactement à la sauvegarde.',
    `  restauré      : ${restored.files} fichiers, ${restored.bytes} octets (sauvegarde : ${expected.files} fichiers, ${expected.bytes} octets)`,
    `  sauvegarde    : ${backup} (conservée)`,
    `  état équipé   : ${aside} (mis de côté, à supprimer quand tu n'en as plus besoin)`,
    `  dossiers régénérables (node_modules, .godot, Library, caches…) : ceux d'avant sont intacts${removed.length ? ` ; ${removed.length} apparu(s) depuis ont été retirés` : ''}`,
  ].join('\n'));
  process.exit(exact ? 0 : 1);
}

/* ------------------------------------------------------------------ adoption */

function adopt() {
  const target = checkTarget(positional[0]);
  const specs = positional.slice(1);
  const presets = Object.fromEntries(readdirSync(join(TEMPLATE, 'presets')).filter((f) => f.endsWith('.json')).map((f) => { const p = JSON.parse(readFileSync(join(TEMPLATE, 'presets', f), 'utf8')); return [p.id, p]; }));
  if (!specs.length) die(`indiquer au moins un type de projet : ${Object.keys(presets).join(', ')}.`);
  for (const s of specs) {
    const [id, sub = '.'] = s.split(':');
    if (!presets[id]) die(`type inconnu : ${id} (${Object.keys(presets).join(', ')}).`);
    if (!existsSync(join(target, sub))) die(`le sous-dossier ${sub} n'existe pas dans le projet.`);
  }
  const templateCfg = JSON.parse(readFileSync(join(TEMPLATE, 'project.config.json'), 'utf8'));
  if (templateCfg.stacks?.length) die('ce dossier de template a déjà été initialisé. Utiliser une copie vierge du template.');
  if (existsSync(join(target, 'project.config.json')) && existsSync(join(target, 'checks', 'run.mjs'))) {
    die('ce projet est déjà équipé du template. Pour ajouter une pile : node scripts/init.mjs <type>:<dossier> dans le projet.');
  }

  // 1. Sauvegarde complète, vérifiée, avant toute modification.
  const id = stamp();
  const backup = join(opt('--backup-dir') ? resolve(opt('--backup-dir')) : dirname(target), `${basename(target)}-avant-template-${id}`);
  if (existsSync(backup)) die(`${backup} existe déjà.`);
  const before = summary(walk(target));
  copyTree(target, backup);
  const copied = summary(walk(backup));
  if (before.files !== copied.files || before.bytes !== copied.bytes) {
    die(`la sauvegarde est incomplète (${copied.files}/${before.files} fichiers) : ${backup}. Le projet n'a pas été modifié.`);
  }
  writeFileSync(join(backup, MANIFEST), `${JSON.stringify({ source: target, date: new Date().toISOString(), ...before, excluded: [...REGENERABLE], regenerable: regenerableDirs(target) }, null, 2)}\n`);
  writeFileSync(join(backup, HOWTO), [
    `Sauvegarde de ${target}, faite le ${new Date().toLocaleString('fr-FR')} avant l'installation du template.`, '',
    'Pour remettre le projet dans cet état, depuis le dossier du template :',
    `  node scripts/adopt.mjs --revert "${target}"`, '',
    'Sans le template : supprimer le contenu du projet (sauf node_modules, .godot, Library…), puis y recopier le',
    `contenu de ce dossier, sauf ${MANIFEST} et ${HOWTO}.`, '',
  ].join('\n'));

  // 2. Point de retour git : étiquette sur l'état actuel, travail sur une branche à part.
  const gitInfo = { repo: existsSync(join(target, '.git')), tag: null, branch: null, dirty: false };
  if (gitInfo.repo && git(target, 'rev-parse', '--verify', 'HEAD').status === 0) {
    gitInfo.dirty = Boolean(git(target, 'status', '--porcelain').stdout.trim());
    if (git(target, 'tag', `avant-template-${id}`).status === 0) gitInfo.tag = `avant-template-${id}`;
    if (git(target, 'switch', '-c', 'chore/adoption-template').status === 0) gitInfo.branch = 'chore/adoption-template';
  }

  // 3. Installation de la gouvernance : rien n'est écrasé, un fichier remplacé est d'abord mis de côté.
  const preexisting = MAY_COLLIDE.filter((d) => existsSync(join(target, d)));
  const installed = []; const setAside = []; const proposed = []; const kept = [];
  const put = (from, relPath) => {
    const to = join(target, relPath);
    if (existsSync(to)) {
      if (readFileSync(to).equals(readFileSync(from))) { kept.push(relPath); return; }
      if (PROJECT_WINS.has(relPath)) {
        const alt = join(target, 'docs', 'adoption', 'proposes', relPath);
        mkdirSync(dirname(alt), { recursive: true }); cpSync(from, alt); proposed.push(relPath); return;
      }
      const old = join(target, 'docs', 'adoption', 'anciens', `${relPath}.avant-template`);
      mkdirSync(dirname(old), { recursive: true }); renameSync(to, old); setAside.push(relPath);
    }
    mkdirSync(dirname(to), { recursive: true }); cpSync(from, to); installed.push(relPath);
  };
  const skip = (rel) => rel === '.claude/state' || rel === '.claude/settings.local.json' || rel === 'checks/integrity.lock'
    || rel === 'presets/kits' || rel === 'scripts/adopt.mjs' || rel === 'scripts/build-plugin.mjs' || rel === 'docs/CARTE.md' || rel.startsWith('docs/adoption');
  for (const entry of GOVERNANCE) {
    const from = join(TEMPLATE, entry);
    if (!existsSync(from)) continue;
    if (lstatSync(from).isDirectory()) for (const f of walk(from, (rel) => skip(`${entry}/${rel}`))) put(join(from, f.rel), `${entry}/${f.rel}`);
    else put(from, entry);
  }
  // Le README du projet reste le sien ; celui du template devient docs/TEMPLATE.md.
  const guide = join(target, 'docs', 'TEMPLATE.md');
  if (!existsSync(guide)) {
    writeFileSync(guide, readFileSync(join(TEMPLATE, 'README.md'), 'utf8').replaceAll('(docs/CONFORMITE.md)', '(CONFORMITE.md)'));
    installed.push('docs/TEMPLATE.md');
  }

  // Configurations de linter du type choisi, seulement si le projet n'en a pas.
  const configs = [];
  for (const s of specs) {
    const [pid, sub = '.'] = s.split(':');
    const preset = presets[pid];
    for (const f of preset.adopt?.configFiles ?? []) {
      const from = join(TEMPLATE, 'presets', 'kits', preset.kit ?? '', f); const to = join(target, sub, f);
      if (existsSync(from) && !existsSync(to)) { cpSync(from, to); configs.push(posix(join(sub, f))); }
    }
  }

  // .gitignore : seules les lignes indispensables sont ajoutées.
  const ignorePath = join(target, '.gitignore');
  const current = existsSync(ignorePath) ? readFileSync(ignorePath, 'utf8') : '';
  const have = new Set(current.split('\n').map((l) => l.trim()));
  const missing = GITIGNORE_LINES.filter((l) => !have.has(l));
  if (missing.length) writeFileSync(ignorePath, `${current.trimEnd()}${current.trim() ? '\n\n' : ''}# Ajouté par le template : état local de l'agent et secrets\n${missing.join('\n')}\n`);

  // Un dossier du projet qui porte le même nom qu'un dossier du template (scripts/, tools/…) reste modifiable et
  // analysé : seuls les fichiers du template y sont protégés.
  const cfgPath = join(target, 'project.config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  for (const d of preexisting) {
    const mine = installed.filter((f) => f.startsWith(`${d}/`));
    cfg.protectedPaths = cfg.protectedPaths.flatMap((e) => (e === `${d}/` ? mine : [e]));
  }
  writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);

  // 4. Déclaration des piles en mode adoption, génération des fichiers dérivés, premier état des lieux.
  const initArgs = ['scripts/init.mjs', '--adopt', ...specs, ...(opt('--name') ? ['--name', opt('--name')] : []), ...(args.includes('--with-layers') ? ['--with-layers'] : [])];
  const init = spawnSync(process.execPath, initArgs, { cwd: target, encoding: 'utf8' });
  if (init.status !== 0) die(`l'initialisation a échoué :\n${init.stdout}${init.stderr}\nPour annuler : node scripts/adopt.mjs --revert "${target}"`);
  const checks = spawnSync(process.execPath, ['checks/run.mjs'], { cwd: target, encoding: 'utf8', timeout: 600_000 });
  const state = (checks.stdout ?? '').trim();

  // 5. Rapport, dans le projet et à l'écran.
  const list = (items, empty = 'aucun') => (items.length ? items.map((i) => `- \`${i}\``).join('\n') : `_${empty}_`);
  const revertCmd = `node scripts/adopt.mjs --revert "${target}"`;
  const report = [
    '# Rapport d\'adoption du template', '',
    `Projet équipé le ${new Date().toLocaleString('fr-FR')}. Guide d'utilisation : \`docs/TEMPLATE.md\`.`, '',
    '## Revenir en arrière', '',
    `- Copie complète du projet d'avant : \`${backup}\` (${before.files} fichiers, vérifiée).`,
    `- Depuis le dossier du template : \`${revertCmd}\` — remet le projet exactement dans cet état.`,
    ...(gitInfo.tag ? [`- Étiquette git \`${gitInfo.tag}\` sur le dernier commit d'avant.${gitInfo.branch ? ` L'adoption est sur la branche \`${gitInfo.branch}\` : rien n'est commité tant que tu ne le fais pas.` : ''}`] : []),
    ...(gitInfo.dirty ? ['- Le projet avait des modifications non commitées : elles sont dans la copie, pas dans l\'étiquette git.'] : []),
    '', '## Ce que le script a fait', '',
    `- ${installed.length} fichiers de gouvernance installés. Aucun exemple de code n'a été copié.`,
    ...init.stdout.split('\n').filter((l) => /^\s{2}(commande|contrôles|.* installé)/.test(l)).map((l) => `- ${l.trim()}`),
    '', '### Fichiers du projet remplacés (l\'ancienne version est dans `docs/adoption/anciens/`)', '', list(setAside),
    '', '### Fichiers du projet conservés (la version du template est dans `docs/adoption/proposes/`)', '', list(proposed),
    '', '### Configurations de linter ajoutées (le projet n\'en avait pas)', '', list(configs),
    ...(preexisting.length ? ['', '### Dossiers partagés avec le template', '',
      `Le projet avait déjà ${preexisting.map((d) => `\`${d}/\``).join(', ')}. Tes fichiers y restent modifiables et analysés ; seuls les fichiers du template y sont protégés.`] : []),
    '', '## À faire à la main', '',
    ...(setAside.includes('CLAUDE.md') ? ['1. **Ancien `CLAUDE.md`** : reporter ce qui est propre au projet dans `docs/architecture.md` (conventions) ou dans un fichier de `docs/domain/`, puis supprimer l\'ancienne version.'] : []),
    ...(setAside.includes('.claude/settings.json') ? ['1. **Anciens réglages Claude Code** : `.claude/settings.json` est désormais généré. Reporter tes réglages personnels dans `.claude/settings.local.json`.'] : []),
    '1. **Notes accumulées pour l\'agent** : ne pas les verser telles quelles dans `docs/knowledge/`. Garder les faits encore vrais sous forme de lignes typées dans `docs/knowledge/facts.md`, archiver le reste hors du dépôt.',
    '1. **Couches** : aucune n\'est déclarée. Quand tu veux en imposer, décris la structure réelle du projet dans `stacks[].layers` de `project.config.json`, puis `node scripts/configure.mjs`.',
    '1. **Commandes écartées** (ci-dessus) : les renseigner dans `stacks[].commands` quand l\'outil est en place.',
    '1. **Contrôles en « warn »** : les repasser à `error` un par un quand le code existant est assaini (`node checks/run.mjs --report`).',
    '1. Relire, puis commiter : `git add -A && git commit -m "chore: adoption du template"`.',
    '', '## État des lieux au moment de l\'adoption', '', '```text', state, '```', '',
  ].join('\n');
  mkdirSync(join(target, 'docs', 'adoption'), { recursive: true });
  writeFileSync(join(target, 'docs', 'adoption', 'RAPPORT.md'), report);

  const counts = state.split('\n').pop();
  console.log([
    'Projet équipé du template.',
    `  sauvegarde     : ${backup} (${before.files} fichiers, vérifiée)`,
    ...(gitInfo.tag ? [`  git            : étiquette ${gitInfo.tag}${gitInfo.branch ? `, branche ${gitInfo.branch}` : ''}`] : []),
    `  installés      : ${installed.length} fichiers de gouvernance, ${configs.length} configuration(s) de linter`,
    `  mis de côté    : ${setAside.length ? setAside.join(', ') : 'aucun fichier du projet'}`,
    ...(preexisting.length ? [`  dossiers partagés : ${preexisting.join(', ')} (tes fichiers y restent modifiables)`] : []),
    `  état des lieux : ${counts}`,
    `  rapport        : ${join(target, 'docs', 'adoption', 'RAPPORT.md')}`,
    '', `Pour tout annuler : ${revertCmd}`,
  ].join('\n'));
}

if (args.includes('--revert')) revert(); else adopt();
