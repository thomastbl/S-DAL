#!/usr/bin/env node
// Régénère les commandes et les sous-agents du plugin S-DAL (plugin/s-dal/) à partir de ceux du template (.claude/).
// Les garde-fous ne sont pas copiés : le plugin lance ceux du projet (plugin/s-dal/hooks/dispatch.mjs).
// Quand le contenu du plugin diffère de la branche principale, sa version doit monter : c'est elle qui déclenche la mise
// à jour chez ceux qui l'ont installé depuis le catalogue GitHub (claude.ai, Claude Code).
//   node scripts/build-plugin.mjs           écrit plugin/s-dal/skills et plugin/s-dal/agents, et relève la version si besoin
//   node scripts/build-plugin.mjs --check   vérifie qu'ils sont à jour et que la version a monté (code de sortie 1 sinon)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'plugin', 's-dal');
const NAME = 's-dal';
const COMMANDS = ['vision', 'spec', 'implement', 'review', 'flush', 'adr', 'auto'];
/** Commandes que Claude lance de lui-même : en mode simple, toute demande qui change le code passe par /auto. */
const SELF_STARTED = new Set(['auto']);
const AGENTS = ['planner', 'tester', 'reviewer'];
const PLUGIN_DIR = `plugin/${NAME}`;
const MANIFEST = `${PLUGIN_DIR}/.claude-plugin/plugin.json`;

const PLACE = [
  '> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.',
  '> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,',
  '> demande à l\'humain lequel est visé.',
  '>',
];
const WHERE = [
  ...PLACE,
  '> **Approbation.** Tu n\'approuves jamais une spec. Dans une session cloud, pousse la branche, puis demande à',
  '> l\'humain de l\'approuver sur son ordinateur : tableau de bord du projet, panneau « Fils cloud ».',
].join('\n');
const WHERE_SELF_STARTED = [
  ...PLACE,
  '> **Validation.** Tu ne passes jamais une spec à « approuvée » à la main : en mode simple, c\'est',
  '> `node tools/auto.mjs engage` qui la valide, ou qui te dit quoi demander à l\'humain dans ce fil.',
].join('\n');

/** /spec → /s-dal:spec, sans toucher aux chemins (docs/specs, .claude/skills/spec). */
const prefixCommands = (text) => text.replace(new RegExp(`(?<![\\w/:.-])/(${COMMANDS.join('|')})\\b(?![/.-])`, 'g'), `/${NAME}:$1`);
/** « sous-agent planner » → « sous-agent s-dal:planner ». */
const prefixAgents = (text) => text.replace(new RegExp(`(sous-agent(?:s)?\\s+\\*{0,2})(${AGENTS.join('|')})\\b`, 'g'), `$1${NAME}:$2`);

function skill(name) {
  let text = readFileSync(join(ROOT, '.claude', 'skills', name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const end = text.indexOf('\n---', 3);
  let head = text.slice(0, end);
  const body = text.slice(end + 4);
  // Dans un fil cloud, la demande arrive souvent en clair (« lance la spec de F3 ») : Claude doit pouvoir appeler la
  // commande quand on la lui demande. La description le borne, et les garde-fous refusent tout code sans spec approuvée.
  head = head.replace(/^disable-model-invocation:.*\n?/m, '');
  if (SELF_STARTED.has(name)) return `${head.trimEnd()}\n---\n\n${WHERE_SELF_STARTED}\n${prefixAgents(prefixCommands(body))}`;
  head = head.replace(/^description:\s*(.*)$/m, (m, d) => `description: ${d.replace(/\s+$/, '')} À n'utiliser que si l'humain ou la tâche reçue le demande explicitement.`);
  return `${head.trimEnd()}\n---\n\n${WHERE}\n${prefixAgents(prefixCommands(body))}`;
}

function agent(name) {
  const text = readFileSync(join(ROOT, '.claude', 'agents', `${name}.md`), 'utf8').replace(/\r\n/g, '\n');
  const end = text.indexOf('\n---', 3);
  let head = text.slice(0, end);
  const body = text.slice(end + 4);
  // Un sous-agent de plugin ne peut pas déclarer ses propres garde-fous : celui du tester est lancé par l'aiguilleur.
  head = head.replace(/^hooks:\n(?:[ \t]+.*\n?)+/m, '');
  // Le serveur d'outils « contexte » du dépôt n'est pas chargé par un plugin : mêmes fonctions via node tools/ctx.mjs.
  head = head.replace(/^tools:\s*(.*)$/m, (m, list) => `tools: ${list.split(',').map((t) => t.trim()).filter((t) => t && !t.startsWith('mcp__')).join(', ')}`);
  // Le modèle se règle dans le plugin, pas dans project.config.json : le reviewer garde un modèle fixé, distinct de celui
  // qui code d'habitude (Opus), pour ne pas partager ses angles morts ; les autres suivent la session.
  head = head.replace(/^model:.*$/m, `model: ${name === 'reviewer' ? 'sonnet' : 'inherit'}`);
  const note = '> Les outils `mcp__contexte__*` ne sont pas disponibles ici : utilise `node tools/ctx.mjs map`, `symbol <Nom>` et `kb <mots>`\n> depuis la racine du projet (le dossier qui contient `project.config.json`).\n';
  return `${head.trimEnd()}\n---\n\n${note}${prefixAgents(prefixCommands(body))}`;
}

const files = {};
for (const name of COMMANDS) files[`skills/${name}/SKILL.md`] = skill(name);
for (const name of AGENTS) files[`agents/${name}.md`] = agent(name);

const git = (args) => {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
};

function baseRef() {
  const refs = [process.env.GITHUB_BASE_REF && `origin/${process.env.GITHUB_BASE_REF}`, 'origin/main', 'main'].filter(Boolean);
  return refs.find((ref) => git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null) ?? null;
}

function versionStatus() {
  const base = baseRef();
  const current = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8')).version;
  const baseManifest = base && git(['show', `${base}:${MANIFEST}`]);
  if (!baseManifest) return { base, current, baseVersion: null, changed: false };
  const scope = ['--', PLUGIN_DIR, `:(exclude)${MANIFEST}`];
  const changed = Boolean((git(['diff', '--name-only', base, ...scope]) ?? '').trim() || (git(['ls-files', '--others', '--exclude-standard', ...scope]) ?? '').trim());
  return { base, current, baseVersion: JSON.parse(baseManifest).version, changed };
}

const bumpPatch = (version) => version.replace(/^(\d+)\.(\d+)\.(\d+).*$/, (m, major, minor, patch) => `${major}.${minor}.${Number(patch) + 1}`);

function raiseVersionIfNeeded() {
  const { base, current, baseVersion, changed } = versionStatus();
  if (!changed || current !== baseVersion) return;
  const manifest = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8'));
  manifest.version = bumpPatch(baseVersion);
  writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Version du plugin relevée : ${baseVersion} → ${manifest.version} (contenu différent de ${base}).`);
}

if (process.argv.includes('--check')) {
  const stale = Object.entries(files).filter(([p, content]) => !existsSync(join(OUT, p)) || readFileSync(join(OUT, p), 'utf8').replace(/\r\n/g, '\n') !== content).map(([p]) => p);
  if (stale.length) { console.error(`Plugin à régénérer (node scripts/build-plugin.mjs) : ${stale.join(', ')}`); process.exit(1); }
  const { base, current, baseVersion, changed } = versionStatus();
  if (changed && current === baseVersion) { console.error(`Le plugin a changé par rapport à ${base} mais sa version est restée ${current} : lance node scripts/build-plugin.mjs pour la relever.`); process.exit(1); }
  console.log(`Plugin à jour : ${Object.keys(files).length} fichiers, version ${current}.`);
  process.exit(0);
}
for (const dir of ['skills', 'agents']) rmSync(join(OUT, dir), { recursive: true, force: true });
for (const [p, content] of Object.entries(files)) {
  mkdirSync(dirname(join(OUT, p)), { recursive: true });
  writeFileSync(join(OUT, p), content);
}
raiseVersionIfNeeded();
console.log(`Plugin régénéré : ${Object.keys(files).length} fichiers dans plugin/${NAME}/ (${readdirSync(join(OUT, 'skills')).length} commandes, ${readdirSync(join(OUT, 'agents')).length} sous-agents).`);
