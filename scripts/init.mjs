#!/usr/bin/env node
// Initialise le dépôt pour un ou plusieurs types de projet. À lancer UNE fois, par l'humain, après création du
// dépôt depuis le template.
//
//   node scripts/init.mjs --list
//   node scripts/init.mjs web-ts --name mon-app
//   node scripts/init.mjs game-godot --name mon-jeu
//   node scripts/init.mjs api-go:api web-ts:web --name mon-app     plusieurs piles, chacune dans son dossier
//   node scripts/init.mjs generic                                  tout autre projet : contrôles universels
//
// Options : --name <nom>   nom du projet ; --keep-kits   conserve presets/kits (pour ajouter une pile plus tard).
// Projet existant : ne pas lancer ce script directement, utiliser scripts/adopt.mjs depuis le dossier du template
// (il sauvegarde le projet, installe la gouvernance, puis appelle ce script avec --adopt).
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { ROOT, CONFIG_FILE } from '../checks/lib.mjs';
import { configure } from './configure.mjs';

const PRESETS = join(ROOT, 'presets');
const presets = Object.fromEntries(readdirSync(PRESETS).filter((f) => f.endsWith('.json')).map((f) => { const p = JSON.parse(readFileSync(join(PRESETS, f), 'utf8')); return [p.id, p]; }));
const args = process.argv.slice(2);

if (args.includes('--list') || !args.length) {
  console.log('Types de projet disponibles :\n');
  for (const p of Object.values(presets)) console.log(`  ${p.id.padEnd(13)} ${p.label}`);
  console.log('\nUsage : node scripts/init.mjs <type>[:dossier] … [--name nom] [--keep-kits]');
  console.log('Exemples : node scripts/init.mjs game-godot --name mon-jeu   |   node scripts/init.mjs api-go:api web-ts:web --name mon-app');
  process.exit(args.length ? 0 : 1);
}

const adopt = args.includes('--adopt');
const withLayers = args.includes('--with-layers');
const nameIdx = args.indexOf('--name');
const projectName = nameIdx >= 0 ? args[nameIdx + 1] : null;
const specs = args.filter((a, i) => !a.startsWith('--') && !(nameIdx >= 0 && i === nameIdx + 1));
if (projectName && !/^[a-z0-9][a-z0-9-]*$/.test(projectName)) { console.error('--name : lettres minuscules, chiffres et tirets uniquement.'); process.exit(1); }

const cfg = JSON.parse(readFileSync(join(ROOT, CONFIG_FILE), 'utf8'));
const report = []; const next = [];

/** Copie récursive sans écraser un fichier existant. */
function copyKit(src, dest) {
  for (const entry of readdirSync(src)) {
    const from = join(src, entry); const to = join(dest, entry);
    if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); copyKit(from, to); continue; }
    if (existsSync(to)) { report.push(`  conservé (existe déjà) : ${to.slice(ROOT.length + 1)}`); continue; }
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
  }
}

function rename(dir) {
  if (!projectName) return;
  for (const entry of readdirSync(dir, { recursive: true })) {
    const p = join(dir, String(entry));
    if (/node_modules|\.git\//.test(p) || statSync(p).isDirectory() || !/\.(json|mod|go|godot|toml)$/.test(p) || p.includes(`${join(ROOT, 'presets')}`)) continue;
    const txt = readFileSync(p, 'utf8');
    const out = txt.replaceAll('example.com/mon-projet', `example.com/${projectName}`)
      .replace(/"name": "mon-projet"/, `"name": "${projectName}"`).replace(/^name = "mon-projet"/m, `name = "${projectName}"`)
      .replace(/config\/name="Mon projet"/, `config/name="${projectName}"`);
    if (out !== txt) writeFileSync(p, out);
  }
}

const exportMarkers = [];
for (const spec of specs) {
  const [id, rawPath = '.'] = spec.split(':');
  const path = rawPath.replace(/\/$/, '') || '.';
  const preset = presets[id];
  if (!preset) { console.error(`Type inconnu : ${id}. Lancer : node scripts/init.mjs --list`); process.exit(1); }
  const name = path === '.' ? id : path;
  if (cfg.stacks.some((s) => s.name === name)) { report.push(`  pile « ${name} » déjà déclarée`); continue; }
  const dest = join(ROOT, path);
  mkdirSync(dest, { recursive: true });
  if (preset.kit && !adopt) {
    const kit = join(PRESETS, 'kits', preset.kit);
    if (!existsSync(kit)) { console.error(`Kit absent : presets/kits/${preset.kit}. Le récupérer depuis le template d'origine.`); process.exit(1); }
    copyKit(kit, dest);
    rename(dest);
  }
  const prefix = path === '.' ? '' : `${path}/`;
  const at = (p) => `${prefix}${p}`;
  const stack = { name, preset: id, path, ...structuredClone(preset.stack) };
  for (const layer of Object.values(stack.layers ?? {})) layer.paths = (layer.paths ?? []).map(at);
  if (stack.composition) stack.composition = stack.composition.map(at);
  if (stack.modules?.paths) stack.modules.paths = stack.modules.paths.map(at);
  if (stack.source) stack.source = stack.source.map(at);
  if (adopt) {
    // Projet existant : pas d'exemple de code ; on ne garde que les commandes dont l'outillage est déjà en place.
    const a = preset.adopt ?? {};
    const has = (rel) => existsSync(join(dest, rel));
    const commands = { ...stack.commands, ...(a.commands ?? {}) };
    stack.commands = {};
    for (const [key, cmd] of Object.entries(commands)) {
      const needs = a.requires?.[key]; const script = a.requiresScript?.[key];
      let scriptOk = true;
      if (script) { try { scriptOk = Boolean(JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8')).scripts?.[script]); } catch { scriptOk = false; } }
      if ((!needs || needs.some(has)) && scriptOk) { stack.commands[key] = cmd; report.push(`  commande retenue : ${key} = ${cmd}`); } else {
        report.push(`  commande écartée : ${key} (${!scriptOk ? `pas de script « ${script} » dans package.json` : `absent : ${needs.slice(0, 2).join(' ou ')}${needs.length > 2 ? ' …' : ''}`}) — à renseigner dans project.config.json`);
      }
    }
    if (!withLayers) { stack.layers = {}; delete stack.composition; delete stack.modules; }
    delete stack.source;
  }
  if (preset.conventions) stack.conventions = { paths: preset.conventions.paths.map(at), lines: preset.conventions.lines };
  cfg.stacks.push(stack);
  for (const entry of preset.protect ?? []) if (!cfg.protectedPaths.includes(entry)) cfg.protectedPaths.push(entry);
  if (preset.exportIgnore) exportMarkers.push({ dest, marker: preset.exportIgnore });
  report.push(`  ${id} installé dans ${path} (pile « ${name} »)`);
  if (stack.install) next.push(`${stack.install}${path === '.' ? '' : `   (dans ${path})`}`);
  if (preset.note) next.push(preset.note);
}

if (adopt) {
  // Le code existant n'a pas été écrit sous ces règles : on commence par mesurer, sans bloquer l'agent à chaque édition.
  for (const id of ['lint', 'types', 'architecture', 'modularity', 'no-comments', 'readability', 'duplication', 'prompts', 'skills-audit', 'context-budget']) cfg.gate.checks[id] = 'warn';
  report.push('  contrôles lint, types, architecture, modularité, commentaires, lisibilité, duplication, prompts, skills-audit et context-budget placés en « warn »');
}
// Lanceurs à double-clic du tableau de bord, à la racine du projet (aucun fichier existant n'est écrasé).
const launchers = join(PRESETS, 'launchers');
if (existsSync(launchers)) {
  for (const f of readdirSync(launchers)) {
    if (existsSync(join(ROOT, f))) continue;
    cpSync(join(launchers, f), join(ROOT, f));
    if (!f.endsWith('.cmd')) { try { chmodSync(join(ROOT, f), 0o755); } catch { /* système sans droits d'exécution */ } }
  }
  report.push('  lanceurs « Tableau-de-bord » installés à la racine (double-clic pour ouvrir le tableau de bord)');
}
if (projectName) cfg.project.name = projectName;
cfg.project.type = cfg.stacks.map((s) => s.preset).join(' + ') || null;
writeFileSync(join(ROOT, CONFIG_FILE), `${JSON.stringify(cfg, null, 2)}\n`);
if (!args.includes('--keep-kits') && !adopt) rmSync(join(PRESETS, 'kits'), { recursive: true, force: true });
// Le plugin et son catalogue appartiennent au dépôt S-DAL lui-même, pas aux projets créés avec lui.
if (!adopt) for (const own of ['plugin', '.claude-plugin', 'scripts/build-plugin.mjs', 'selftest']) rmSync(join(ROOT, own), { recursive: true, force: true });

// Certains moteurs embarquent dans le jeu exporté tout ce qu'ils trouvent dans le projet. Un fichier marqueur
// (.gdignore pour Godot) dans les dossiers propres à S-DAL les en écarte. Un dossier qui contient déjà des
// fichiers du moteur (un scripts/ existant, par exemple) n'est pas marqué.
for (const { dest, marker } of exportMarkers) {
  const engineFile = new RegExp(`\\.(${marker.unless.join('|')})$`, 'i');
  const hasEngineFiles = (dir) => readdirSync(dir, { withFileTypes: true }).some((d) => (d.isDirectory() ? hasEngineFiles(join(dir, d.name)) : engineFile.test(d.name)));
  const marked = [];
  for (const dir of marker.dirs) {
    const abs = join(dest, dir);
    if (!existsSync(abs) || !statSync(abs).isDirectory() || existsSync(join(abs, marker.file)) || hasEngineFiles(abs)) continue;
    writeFileSync(join(abs, marker.file), '');
    marked.push(dir);
  }
  if (marked.length) report.push(`  dossiers écartés de l'export du moteur (${marker.file}) : ${marked.join(', ')}`);
}
const { locked, hooks } = configure();

console.log([
  'Initialisation terminée.', ...report,
  `  fichiers dérivés générés (réglages Claude Code, règles par couche, docs/architecture.md)`,
  `  hooks git : ${hooks ? 'activés' : 'non activés (lancer « git init » puis « node scripts/configure.mjs »)'}`,
  `  integrity.lock : ${locked} fichiers de gouvernance validés`, '',
  'Étapes suivantes :', ...next.map((n) => `  - ${n}`),
  '  - git add -A && git commit -m "chore: initialisation du template"',
  '  - node checks/run.mjs                 premier passage, en mode avertissement',
  '  - ouvrir project.config.json : tout se règle là (README ou docs/TEMPLATE.md, § Configuration), puis node scripts/configure.mjs',
].join('\n'));
