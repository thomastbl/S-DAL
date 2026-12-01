// Ces tests travaillent sur une copie jetable du dossier, jamais sur le projet : ils y changent la configuration
// comme le ferait l'humain depuis son tableau de bord, et regardent ce que devient le verrou d'intégrité.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', 'node_modules']);
let dir; let lib; let governance; let configFile; let lockFile; let cleanConfig;
const load = (file) => import(pathToFileURL(join(dir, file)).href);
const pending = () => governance.integrityDiff(lib.loadConfig({ fresh: true })).map((d) => `${d.change} ${d.file}`).sort();
const config = () => JSON.parse(readFileSync(configFile, 'utf8'));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sdal-reglage-'));
  cpSync(TEMPLATE, dir, { recursive: true, filter: (src) => { const rel = src.slice(TEMPLATE.length + 1); return !SKIP.has(rel.split(sep)[0]) && rel !== join('.claude', 'state'); } });
  lib = await load('checks/lib.mjs');
  governance = await load('checks/governance.mjs');
  configFile = join(dir, 'project.config.json'); lockFile = join(dir, 'checks', 'integrity.lock');
  cleanConfig = readFileSync(configFile, 'utf8');
});
after(() => rmSync(dir, { recursive: true, force: true }));
// CLAUDE.md et .claude/settings.json sont régénérés d'après le mode : après un test qui a basculé en mode simple,
// remettre la configuration ne suffit pas, il faut aussi régénérer ces fichiers pour repartir d'un dossier cohérent.
const regenerate = () => spawnSync(process.execPath, [join(dir, 'scripts', 'configure.mjs')], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
beforeEach(() => {
  writeFileSync(configFile, cleanConfig);
  assert.equal(regenerate().status, 0, 'la régénération des fichiers dérivés a échoué');
  rmSync(join(dir, 'tools', 'intrus.mjs'), { force: true });
  for (const f of ['risk-grid.md', 'false-positives.md']) cpSync(join(TEMPLATE, 'docs', 'quality', f), join(dir, 'docs', 'quality', f));
  governance.relock(lib.loadConfig({ fresh: true }));
});

test('changer de mode : le réglage est écrit et le verrou suit, rien ne reste à valider', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  assert.deepEqual(pending(), []);
  const r = setMode('simple');
  assert.equal(r.ok, true, r.error);
  assert.equal(config().mode, 'simple');
  assert.deepEqual(pending(), []);
  assert.equal(setMode('complet').ok, true);
  assert.equal(config().mode, 'complet');
  assert.deepEqual(pending(), []);
});

test('changer de mode réécrit les consignes données à Claude, et revenir en arrière les remet à l\'identique', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  const derived = () => ['CLAUDE.md', join('.claude', 'settings.json')].map((f) => readFileSync(join(dir, f), 'utf8'));
  const before = derived();
  assert.match(before[0], /Mode \*\*complet\*\*/);
  assert.equal(setMode('simple').ok, true);
  assert.match(derived()[0], /Mode \*\*simple\*\*/);
  assert.deepEqual(pending(), [], 'les fichiers régénérés par la bascule ne restent pas à valider');
  assert.equal(setMode('complet').ok, true);
  assert.deepEqual(derived(), before);
  assert.deepEqual(pending(), []);
});

test('le réglage « mode » se place juste après « project » s\'il n\'existait pas, et reste à sa place sinon', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  const { mode: _absent, ...sans } = config();
  writeFileSync(configFile, `${JSON.stringify(sans, null, 2)}\n`);
  governance.relock(lib.loadConfig({ fresh: true }));
  setMode('simple');
  assert.deepEqual(Object.keys(config()).slice(0, 2), ['project', 'mode']);
  const order = Object.keys(config());
  setMode('complet');
  assert.deepEqual(Object.keys(config()), order);
});

test('demander le mode déjà en place ne réécrit rien', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  const lock = readFileSync(lockFile, 'utf8');
  const r = setMode('complet');
  assert.equal(r.ok, true);
  assert.equal(r.unchanged, true);
  assert.equal(readFileSync(configFile, 'utf8'), cleanConfig);
  assert.equal(readFileSync(lockFile, 'utf8'), lock);
});

test('une valeur de mode inconnue est refusée sans rien écrire', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  for (const bad of ['rapide', '', null, 3]) assert.equal(setMode(bad).ok, false);
  assert.equal(readFileSync(configFile, 'utf8'), cleanConfig);
});

test('ce que l\'humain n\'a pas encore relu reste à valider après un changement de mode', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  appendFileSync(join(dir, 'docs', 'quality', 'risk-grid.md'), '\nligne ajoutée sans validation\n');
  writeFileSync(join(dir, 'tools', 'intrus.mjs'), 'export const intrus = true;\n');
  const before = pending();
  assert.deepEqual(before, ['ajouté tools/intrus.mjs', 'modifié docs/quality/risk-grid.md']);
  const r = setMode('simple');
  assert.equal(r.ok, true, r.error);
  assert.equal(r.kept, 2);
  assert.equal(config().mode, 'simple');
  assert.deepEqual(pending(), before);
});

test('une configuration déjà modifiée hors du tableau de bord reste à valider', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  const raw = config(); raw.limits.diffLines = 4000;
  writeFileSync(configFile, `${JSON.stringify(raw, null, 2)}\n`);
  assert.deepEqual(pending(), ['modifié project.config.json']);
  assert.equal(setMode('simple').ok, true);
  assert.equal(config().mode, 'simple');
  assert.deepEqual(pending(), ['modifié project.config.json']);
});

test('une configuration refusée par les contrôles est annulée : réglages et verrou reviennent tels quels', async () => {
  const { changeConfig } = await load('tools/dashboard-config.mjs');
  appendFileSync(join(dir, 'docs', 'quality', 'risk-grid.md'), '\nligne ajoutée sans validation\n');
  const lock = readFileSync(lockFile, 'utf8');
  const r = changeConfig((raw) => { raw.gate.mode = 'n\'importe quoi'; });
  assert.equal(r.ok, false);
  assert.match(r.error, /rétablie/);
  assert.equal(readFileSync(configFile, 'utf8'), cleanConfig);
  assert.equal(readFileSync(lockFile, 'utf8'), lock);
  assert.deepEqual(pending(), ['modifié docs/quality/risk-grid.md']);
});

test('un fichier de gouvernance supprimé sans validation reste signalé après un changement de mode', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  rmSync(join(dir, 'docs', 'quality', 'false-positives.md'));
  assert.deepEqual(pending(), ['supprimé docs/quality/false-positives.md']);
  assert.equal(setMode('simple').ok, true);
  assert.deepEqual(pending(), ['supprimé docs/quality/false-positives.md']);
});

test('sans verrou d\'intégrité, changer de mode n\'en crée pas : rien n\'est validé à la place de l\'humain', async () => {
  const { setMode, changeConfig } = await load('tools/dashboard-config.mjs');
  writeFileSync(join(dir, 'tools', 'intrus.mjs'), 'export const intrus = true;\n');
  rmSync(lockFile);
  const r = setMode('simple');
  assert.equal(r.ok, true, r.error);
  assert.equal(config().mode, 'simple');
  assert.equal(existsSync(lockFile), false);
  assert.equal(governance.integrityDiff(lib.loadConfig({ fresh: true })), null);
  assert.equal(changeConfig((raw) => { raw.gate.mode = 'n\'importe quoi'; }).ok, false);
  assert.equal(existsSync(lockFile), false, 'une configuration refusée ne crée pas de verrou non plus');
});

test('un verrou illisible arrête tout avant la moindre écriture', async () => {
  const { setMode } = await load('tools/dashboard-config.mjs');
  writeFileSync(lockFile, '{ verrou abîmé');
  assert.throws(() => setMode('simple'));
  assert.equal(readFileSync(configFile, 'utf8'), cleanConfig);
  assert.equal(readFileSync(lockFile, 'utf8'), '{ verrou abîmé');
});

const withStacks = (...stacks) => {
  const raw = { ...config(), stacks };
  writeFileSync(configFile, `${JSON.stringify(raw, null, 2)}\n`);
  assert.equal(regenerate().status, 0, 'la régénération des fichiers dérivés a échoué');
  governance.relock(lib.loadConfig({ fresh: true }));
};
const DOTNET = 'dotnet test tests/ADeepArrow.Simulation.Tests';

test('commande de tests : une case par pile, avec la commande déjà réglée', async () => {
  const { commandSettings } = await load('tools/dashboard-config.mjs');
  assert.deepEqual(commandSettings({ stacks: [] }), []);
  assert.deepEqual(commandSettings({}), []);
  const [one] = commandSettings({ stacks: [{ preset: 'generic', path: '.', commands: {} }] });
  assert.equal(one.path, 'stacks.0.commands.tests');
  assert.equal(one.type, 'command');
  assert.equal(one.label, 'Commande de tests');
  assert.equal(one.value, '');
  assert.match(one.help, /racine du projet/);
  const two = commandSettings({ stacks: [{ name: 'api', path: 'api', commands: { tests: 'go test ./...' } }, { name: 'web', path: 'web' }] });
  assert.deepEqual(two.map((s) => [s.path, s.label, s.value]), [['stacks.0.commands.tests', 'Commande de tests (api)', 'go test ./...'], ['stacks.1.commands.tests', 'Commande de tests (web)', '']]);
  assert.match(two[0].help, /dossier api/);
});

test('commande de tests : une seule ligne de longueur raisonnable, rien d\'autre n\'est accepté', async () => {
  const { commandProblem } = await load('tools/dashboard-config.mjs');
  for (const good of [DOTNET, 'npm test --silent', 'ruff check . && pytest -q', '', '   ']) assert.equal(commandProblem(good), null, good);
  for (const bad of [null, undefined, 3, ['npm test'], { tests: 'npm test' }, 'npm test\nrm -rf .', 'npm test\r\nx', 'a\tb', 'a\u0000b', 'a\u2028b', 'x'.repeat(301)]) assert.equal(typeof commandProblem(bad), 'string', JSON.stringify(bad));
});

test('commande de tests : enregistrée depuis le tableau de bord, le verrou suit et rien ne reste à valider', async () => {
  const { changeConfig, writeCommand, commandSettings } = await load('tools/dashboard-config.mjs');
  withStacks({ name: 'generic', path: '.', languages: [], layers: {}, commands: { lint: 'echo lint' } });
  assert.deepEqual(pending(), []);
  const r = changeConfig((raw) => writeCommand(raw, 0, `  ${DOTNET}  `));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(config().stacks[0].commands, { lint: 'echo lint', tests: DOTNET }, 'les autres commandes de la pile sont gardées');
  assert.equal(commandSettings(config())[0].value, DOTNET);
  assert.equal(lib.loadConfig({ fresh: true }).stacks[0].commands.tests, DOTNET, 'c\'est bien la commande que les contrôles liront');
  assert.deepEqual(pending(), []);
});

test('commande de tests : la vider retire le réglage au lieu de laisser une commande vide', async () => {
  const { changeConfig, writeCommand } = await load('tools/dashboard-config.mjs');
  withStacks({ name: 'generic', path: '.', languages: [], layers: {}, commands: { tests: DOTNET } });
  assert.equal(changeConfig((raw) => writeCommand(raw, 0, '')).ok, true);
  assert.deepEqual(config().stacks[0].commands, {});
  assert.deepEqual(pending(), []);
});

test('commande de tests : une pile sans bloc « commands » le reçoit, une autre pile n\'est pas touchée', async () => {
  const { writeCommand } = await load('tools/dashboard-config.mjs');
  const raw = { stacks: [{ name: 'api', path: 'api', commands: { tests: 'go test ./...' } }, { name: 'web', path: 'web' }] };
  writeCommand(raw, 1, 'npm test');
  assert.deepEqual(raw.stacks, [{ name: 'api', path: 'api', commands: { tests: 'go test ./...' } }, { name: 'web', path: 'web', commands: { tests: 'npm test' } }]);
  writeCommand(raw, 1, '');
  assert.deepEqual(raw.stacks[1].commands, {});
});

test('commande de tests : une configuration déjà modifiée hors du tableau de bord reste à valider', async () => {
  const { changeConfig, writeCommand } = await load('tools/dashboard-config.mjs');
  withStacks({ name: 'generic', path: '.', languages: [], layers: {}, commands: {} });
  const raw = config(); raw.stacks[0].commands.tests = 'commande posée sans validation';
  writeFileSync(configFile, `${JSON.stringify(raw, null, 2)}\n`);
  assert.deepEqual(pending(), ['modifié project.config.json']);
  assert.equal(changeConfig((next) => writeCommand(next, 0, DOTNET)).ok, true);
  assert.equal(config().stacks[0].commands.tests, DOTNET);
  assert.deepEqual(pending(), ['modifié project.config.json']);
});

const DIFF_LINES = { path: 'limits.diffLines', label: 'Taille maximale d\'une PR', type: 'number', min: 50, max: 5000 };
const GATE_MODE = { path: 'gate.mode', label: 'Porte de qualité', type: 'select', options: ['warn', 'enforce'] };

test('réglages : une commande de tests et un réglage ordinaire s\'enregistrent ensemble', async () => {
  const { applySettings, commandSettings } = await load('tools/dashboard-config.mjs');
  withStacks({ name: 'generic', path: '.', languages: [], layers: {}, commands: {} });
  const view = [DIFF_LINES, GATE_MODE, ...commandSettings(config())];
  const r = applySettings(view, { 'stacks.0.commands.tests': DOTNET, 'limits.diffLines': 600 });
  assert.equal(r.ok, true, r.error);
  assert.equal(config().stacks[0].commands.tests, DOTNET);
  assert.equal(config().limits.diffLines, 600);
  assert.deepEqual(pending(), []);
  assert.equal(applySettings(view, { 'stacks.0.commands.tests': '' }).ok, true);
  assert.deepEqual(config().stacks[0].commands, {});
});

test('réglages : seuls les chemins proposés par le serveur sont acceptés, et un refus n\'écrit rien', async () => {
  const { applySettings, commandSettings } = await load('tools/dashboard-config.mjs');
  withStacks({ name: 'generic', path: '.', languages: [], layers: {}, commands: {} });
  const view = [DIFF_LINES, GATE_MODE, ...commandSettings(config())];
  const before = readFileSync(configFile, 'utf8'); const lock = readFileSync(lockFile, 'utf8');
  const refused = [
    { 'stacks.9.commands.tests': DOTNET }, { 'stacks.0.commands.lint': DOTNET }, { 'stacks.0.install': DOTNET }, { 'approval.allow': ['rm'] },
    JSON.parse('{"__proto__": {"polluted": true}}'), { constructor: 'x' }, { toString: 'x' },
    { 'stacks.0.commands.tests': 'npm test\nrm -rf .' }, { 'stacks.0.commands.tests': ['npm test'] }, { 'stacks.0.commands.tests': 'x'.repeat(301) },
    { 'limits.diffLines': 600, 'stacks.0.commands.tests': 'a\tb' }, { 'limits.diffLines': '600' }, { 'gate.mode': 'off' },
  ];
  for (const changes of refused) {
    const r = applySettings(view, changes);
    assert.equal(r.ok, false, JSON.stringify(changes));
    assert.equal(typeof r.error, 'string');
  }
  assert.equal(readFileSync(configFile, 'utf8'), before);
  assert.equal(readFileSync(lockFile, 'utf8'), lock);
  assert.equal({}.polluted, undefined);
});

test('commande de tests : une pile mal formée ne fait pas tomber les réglages', async () => {
  const { commandSettings, writeCommand } = await load('tools/dashboard-config.mjs');
  const raw = { stacks: [null, 'web', { name: 'api', path: 'api', commands: 'go test' }] };
  const view = commandSettings(raw);
  assert.deepEqual(view.map((s) => [s.path, s.stack, s.value]), [['stacks.2.commands.tests', 2, '']]);
  writeCommand(raw, 2, 'go test ./...');
  assert.deepEqual(raw.stacks[2].commands, { tests: 'go test ./...' });
});
