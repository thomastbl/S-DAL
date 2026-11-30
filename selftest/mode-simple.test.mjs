// Tests du template lui-même : le réglage « mode » (simple | complet) de project.config.json.
// Chaque test travaille dans une copie jetable du template, équipée d'une pile minimale. Lancer : node --test selftest/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT_MARKS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR', 'CLAUDE_GUARD_UNLOCK', 'CLAUDE_CODE_REMOTE', 'SDAL_VIA_PLUGIN',
  'GITHUB_ACTIONS', 'GITHUB_HEAD_REF', 'GITHUB_BASE_REF', 'GITHUB_STEP_SUMMARY', 'PR_TITLE', 'PR_BODY'];
const baseEnv = () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  for (const k of AGENT_MARKS) delete env[k];
  return env;
};
const LOW = ['1', '1', '1', '1', '1', '1', '1', '1', '1', '1'];
const HIGH = ['5', '4', '3', '5', '2', '4', '2', '1', '3', '1'];

class Sandbox {
  constructor(mode) {
    this.dir = mkdtempSync(join(tmpdir(), 'sdal-selftest-'));
    const skipped = new Set(['.git', 'node_modules', 'selftest']);
    cpSync(TEMPLATE, this.dir, {
      recursive: true,
      filter: (src) => { const rel = relative(TEMPLATE, src); return !skipped.has(rel.split(sep)[0]) && rel !== join('.claude', 'state'); },
    });
    this.config((cfg) => {
      if (mode === undefined) delete cfg.mode; else cfg.mode = mode;
      cfg.stacks = [{ name: 'app', path: '.', languages: ['typescript'], source: ['src'] }];
    });
    mkdirSync(join(this.dir, 'src'), { recursive: true });
    this.git('init', '-q', '-b', 'main');
    this.node('scripts/configure.mjs');
    this.commit('chore: départ');
  }

  config(change) {
    const p = join(this.dir, 'project.config.json');
    const cfg = JSON.parse(readFileSync(p, 'utf8'));
    change(cfg);
    writeFileSync(p, `${JSON.stringify(cfg, null, 2)}\n`);
  }

  run(cmd, args, { input, env } = {}) {
    const r = spawnSync(cmd, args, { cwd: this.dir, encoding: 'utf8', input, env: { ...baseEnv(), ...env }, timeout: 120_000 });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  }

  node(script, ...args) { return this.run(process.execPath, [script, ...args]); }

  nodeEnv(env, script, ...args) { return this.run(process.execPath, [script, ...args], { env }); }

  git(...args) { return this.run('git', ['-c', 'core.hooksPath=/dev/null', ...args]); }

  commit(message) { this.git('add', '-A'); return this.git('commit', '-q', '-m', message); }

  read(rel) { return readFileSync(join(this.dir, rel), 'utf8'); }

  write(rel, text) { mkdirSync(dirname(join(this.dir, rel)), { recursive: true }); writeFileSync(join(this.dir, rel), text); }

  exists(rel) { return existsSync(join(this.dir, rel)); }

  hook(name, input) {
    const r = this.run(process.execPath, [join('.claude', 'hooks', `${name}.mjs`)], { input: JSON.stringify({ session_id: 'selftest', ...input }) });
    let json = null;
    try { json = JSON.parse(r.stdout || 'null'); } catch { json = null; }
    return { ...r, json, decision: json?.hookSpecificOutput?.permissionDecision ?? null, reason: json?.hookSpecificOutput?.permissionDecisionReason ?? json?.reason ?? '' };
  }

  humanSpeaks(prompt = 'oui, vas-y') { return this.hook('prompt-submit', { prompt }); }

  spec(id, { statut = 'brouillon', demande = '« Ajoute un bouton pour exporter la liste en CSV. »', questions = [], tasks = 1, objectif = 'Exporter la liste en CSV.' } = {}) {
    const lines = [
      '---', `id: ${id}`, 'titre: Export CSV', `statut: ${statut}`, '---', '', `# ${id} — Export CSV`, '',
      ...(demande === null ? [] : ['## 0. Demande d\'origine', demande, '']),
      '## 1. Objectif (en langage courant)', objectif, '',
      '## 2. Périmètre', '- **Inclus** : export CSV', '- **Exclu** : export PDF', '',
      '## 3. Contrats', '```text', 'application/export', '  exporterCsv(liste: Ligne[]): string', '```', '',
      '## 4. Contraintes', 'Aucune dépendance nouvelle.', '',
      '## 5. Critères d\'acceptation', '- [ ] **CA-1** Étant donné une liste, quand on exporte, alors un CSV est produit.', '',
      '## 6. Plan (tâches atomiques, une par commit)', ...Array.from({ length: tasks }, (_, i) => `- [ ] T${i + 1} — étape ${i + 1}  (CA-1)`), '',
      '## 7. Risques', 'Aucune action à risque.', '',
      '## 8. Écarts', '',
      '## 9. Questions', ...questions, '',
    ];
    this.write(`docs/specs/${id}-export-csv.md`, lines.join('\n'));
    return `docs/specs/${id}-export-csv.md`;
  }

  setStatus(path, statut) { this.write(path, this.read(path).replace(/^statut:.*$/m, `statut: ${statut}`)); }

  approvals(id) { return JSON.parse(this.read(`docs/quality/approvals/${id}.json`)); }

  engage(id, notes = LOW) { return this.node('tools/auto.mjs', 'engage', id, ...notes); }

  destroy() { rmSync(this.dir, { recursive: true, force: true }); }
}

let simple; let complet;
before(() => { simple = new Sandbox('simple'); complet = new Sandbox('complet'); });
after(() => { simple?.destroy(); complet?.destroy(); });

const resetSpecs = (box) => {
  for (const dir of ['docs/specs', 'docs/quality/approvals', 'docs/traces']) {
    const r = box.run('git', ['ls-files', '--others', '--modified', '--exclude-standard', '--', dir]);
    for (const f of r.stdout.split('\n').filter(Boolean)) rmSync(join(box.dir, f), { force: true });
  }
  box.git('checkout', '-q', '--', 'docs');
  rmSync(join(box.dir, '.claude', 'state'), { recursive: true, force: true });
};

/* ------------------------------------------------------------------ réglage et fichiers dérivés */

test('config : une valeur de mode inconnue est refusée', () => {
  const box = new Sandbox('complet');
  try {
    box.config((cfg) => { cfg.mode = 'rapide'; });
    const r = box.node('checks/run.mjs', '--only', 'config');
    assert.match(r.out, /mode/);
    assert.match(r.out, /simple/);
    assert.match(r.out, /ÉCHEC/);
  } finally { box.destroy(); }
});

test('config : sans réglage « mode », le projet est en mode complet', () => {
  const box = new Sandbox(undefined);
  try {
    assert.match(box.node('tools/auto.mjs', 'mode').out, /complet/);
    box.spec('SPEC-0001');
    assert.equal(box.engage('SPEC-0001').status, 3);
    assert.equal(box.exists('docs/quality/approvals/SPEC-0001.json'), false);
  } finally { box.destroy(); }
});

test('fichiers dérivés : la constitution et les réglages suivent le mode', () => {
  assert.match(simple.read('CLAUDE.md'), /tools\/auto\.mjs engage/);
  assert.doesNotMatch(simple.read('CLAUDE.md'), /seul l'humain approuve une spec/);
  assert.match(complet.read('CLAUDE.md'), /seul l'humain approuve une spec/);
  const ask = (box) => JSON.parse(box.read('.claude/settings.json')).permissions.ask;
  assert.ok(ask(complet).includes('Bash(git push *)'));
  assert.ok(!ask(simple).includes('Bash(git push *)'));
  assert.ok(ask(simple).includes('Bash(gh pr merge *)'));
  assert.match(simple.node('checks/run.mjs', '--only', 'config').out, /\[ok/);
});

test('fichiers dérivés : une constitution d\'avant le réglage reçoit la section du mode', () => {
  const box = new Sandbox('complet');
  try {
    const legacy = box.read('CLAUDE.md').replace(/<!-- mode:début[^\n]*\n/, '').replace(/<!-- mode:fin -->\n/, '');
    assert.doesNotMatch(legacy, /mode:début/);
    box.write('CLAUDE.md', legacy);
    box.config((cfg) => { cfg.mode = 'simple'; });
    box.node('scripts/configure.mjs');
    const next = box.read('CLAUDE.md');
    assert.match(next, /mode:début/);
    assert.match(next, /tools\/auto\.mjs engage/);
    assert.match(next, /^## 3\. Architecture/m);
    assert.equal((next.match(/^## 2\./gm) ?? []).length, 1);
  } finally { box.destroy(); }
});

/* ------------------------------------------------------------------ validation automatique d'une spec */

test('engage : une demande claire et peu risquée est validée sans l\'humain', () => {
  resetSpecs(simple);
  const path = simple.spec('SPEC-0001');
  const r = simple.engage('SPEC-0001');
  assert.equal(r.status, 0, r.out);
  assert.match(simple.read(path), /^statut: approuvée$/m);
  const last = simple.approvals('SPEC-0001').pop();
  assert.equal(last.par, 'agent');
  assert.equal(last.via, 'mode simple');
  assert.deepEqual(last.risque.notes, LOW.map(Number));
  assert.match(simple.node('checks/run.mjs', '--only', 'spec-approval').out, /\[ok/);
});

test('engage : une question ouverte arrête l\'agent et laisse la spec en brouillon', () => {
  resetSpecs(simple);
  const path = simple.spec('SPEC-0001', { questions: ['- [ ] **Q1** Faut-il exporter aussi les lignes masquées ?'] });
  const r = simple.engage('SPEC-0001');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /lignes masquées/);
  assert.match(simple.read(path), /^statut: brouillon$/m);
  const pending = JSON.parse(simple.read('.claude/state/attente-humain.json'));
  assert.equal(pending.spec, 'SPEC-0001');
  assert.ok(pending.raisons.length >= 1);
  assert.equal(simple.exists('docs/quality/approvals/SPEC-0001.json'), false);
});

test('engage : une question ne se ferme pas sans réponse de l\'humain', () => {
  resetSpecs(simple);
  simple.humanSpeaks('ajoute un export CSV');
  const path = simple.spec('SPEC-0001', { questions: ['- [ ] **Q1** Faut-il exporter aussi les lignes masquées ?'] });
  assert.equal(simple.engage('SPEC-0001').status, 2);
  simple.write(path, simple.read(path).replace('- [ ] **Q1** Faut-il exporter aussi les lignes masquées ?', '- [x] **Q1** Faut-il exporter aussi les lignes masquées ? — Réponse : non'));
  const early = simple.engage('SPEC-0001');
  assert.equal(early.status, 2, early.out);
  simple.humanSpeaks('non, pas les lignes masquées');
  const r = simple.engage('SPEC-0001');
  assert.equal(r.status, 0, r.out);
  assert.equal(simple.exists('.claude/state/attente-humain.json'), false);
});

test('engage : un risque au-dessus du seuil attend la confirmation de l\'humain', () => {
  resetSpecs(simple);
  simple.humanSpeaks('supprime les anciens exports');
  const path = simple.spec('SPEC-0001');
  const first = simple.engage('SPEC-0001', HIGH);
  assert.equal(first.status, 2, first.out);
  assert.match(first.out, /RISQUÉ/);
  assert.equal(simple.engage('SPEC-0001', HIGH).status, 2);
  simple.humanSpeaks('oui, supprime-les');
  const r = simple.engage('SPEC-0001', HIGH);
  assert.equal(r.status, 0, r.out);
  assert.equal(simple.approvals('SPEC-0001').pop().confirmation, 'humain');
  assert.match(simple.read(path), /^statut: approuvée$/m);
});

test('engage : sans garde-fous actifs, rien ne vaut réponse et l\'humain valide lui-même', () => {
  resetSpecs(simple);
  simple.spec('SPEC-0001');
  assert.equal(simple.engage('SPEC-0001', HIGH).status, 2);
  const r = simple.engage('SPEC-0001', HIGH);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /valider lui-même/);
  assert.equal(simple.exists('docs/quality/approvals/SPEC-0001.json'), false);
});

test('engage : effacer la trace du dernier message de l\'humain ne débloque rien', () => {
  resetSpecs(simple);
  simple.humanSpeaks('supprime les anciens exports');
  simple.spec('SPEC-0001');
  assert.equal(simple.engage('SPEC-0001', HIGH).status, 2);
  rmSync(join(simple.dir, '.claude', 'state', 'dernier-message-humain.json'));
  assert.equal(simple.engage('SPEC-0001', HIGH).status, 2);
  assert.equal(simple.exists('docs/quality/approvals/SPEC-0001.json'), false);
});

test('engage : un sujet sensible est confirmé par l\'humain même si l\'agent le note sans risque', () => {
  resetSpecs(simple);
  simple.humanSpeaks('ajoute la connexion par mot de passe');
  simple.spec('SPEC-0001', { demande: '« Ajoute la connexion par mot de passe. »' });
  const first = simple.engage('SPEC-0001', LOW);
  assert.equal(first.status, 2, first.out);
  assert.match(first.out, /Sujet sensible \(« mot de passe »\)/);
  simple.humanSpeaks('oui, c\'est bien ça');
  const r = simple.engage('SPEC-0001', LOW);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(simple.approvals('SPEC-0001').pop().motifs, ['sensible']);
});

test('config : la liste des sujets sensibles se règle, et une expression invalide est refusée', () => {
  resetSpecs(simple);
  simple.config((cfg) => { cfg.simple = { ...cfg.simple, sensitive: [] }; });
  try {
    simple.spec('SPEC-0001', { demande: '« Ajoute la connexion par mot de passe. »' });
    assert.equal(simple.engage('SPEC-0001', LOW).status, 0);
    simple.config((cfg) => { cfg.simple.sensitive = ['(']; });
    assert.match(simple.node('checks/run.mjs', '--only', 'config').out, /simple\.sensitive/);
  } finally { simple.config((cfg) => { delete cfg.simple.sensitive; }); }
});

test('engage : un chantier trop gros demande à être découpé', () => {
  resetSpecs(simple);
  simple.spec('SPEC-0001', { tasks: 9 });
  const r = simple.engage('SPEC-0001');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /9 tâches/);
});

test('engage : une spec sans demande d\'origine est une erreur de format, pas une question', () => {
  resetSpecs(simple);
  simple.spec('SPEC-0001', { demande: null });
  const r = simple.engage('SPEC-0001');
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /Demande d'origine/);
  assert.equal(simple.exists('.claude/state/attente-humain.json'), false);
});

test('engage : le contrat modifié après coup doit être revalidé', () => {
  resetSpecs(simple);
  const path = simple.spec('SPEC-0001');
  assert.equal(simple.engage('SPEC-0001').status, 0);
  simple.setStatus(path, 'en cours');
  simple.write(path, simple.read(path).replace('Exporter la liste en CSV.', 'Exporter la liste en CSV et en PDF.'));
  assert.match(simple.node('checks/run.mjs', '--only', 'spec-approval').out, /ÉCHEC/);
  assert.equal(simple.engage('SPEC-0001').status, 0);
  assert.match(simple.node('checks/run.mjs', '--only', 'spec-approval').out, /\[ok/);
  assert.match(simple.read(path), /^statut: en cours$/m);
});

test('mode complet : une validation faite par l\'agent ne vaut pas approbation humaine', () => {
  const box = new Sandbox('simple');
  try {
    const path = box.spec('SPEC-0001');
    assert.equal(box.engage('SPEC-0001').status, 0);
    box.setStatus(path, 'en cours');
    box.config((cfg) => { cfg.mode = 'complet'; });
    const r = box.node('checks/run.mjs', '--only', 'spec-approval');
    assert.match(r.out, /ÉCHEC/);
    assert.match(r.out, /mode simple/);
  } finally { box.destroy(); }
});

/* ------------------------------------------------------------------ garde-fous */

const bash = (box, command) => box.hook('guard-bash', { tool_name: 'Bash', tool_input: { command } });
const editSource = (box) => box.hook('guard-files', { tool_name: 'Write', tool_input: { file_path: join(box.dir, 'src', 'export.ts'), content: 'export const exporterCsv = () => "";\n' } });

test('garde-fou : en mode simple, pas de code sans spec validée', () => {
  resetSpecs(simple);
  const none = editSource(simple);
  assert.equal(none.decision, 'deny', none.out);
  assert.match(none.reason, /auto/);
  const path = simple.spec('SPEC-0001');
  simple.setStatus(path, 'en cours');
  assert.equal(editSource(simple).decision, 'deny');
  simple.setStatus(path, 'brouillon');
  assert.equal(simple.engage('SPEC-0001').status, 0);
  simple.setStatus(path, 'en cours');
  assert.notEqual(editSource(simple).decision, 'deny');
});

test('garde-fou : en mode simple, le shell n\'écrit pas de code sans spec non plus', () => {
  resetSpecs(simple);
  assert.equal(bash(simple, 'echo "export const a = 1;" > src/export.ts').decision, 'deny');
  assert.equal(bash(simple, 'sed -i s/a/b/ src/export.ts').decision, 'deny');
  assert.notEqual(bash(complet, 'echo "export const a = 1;" > src/export.ts').decision, 'deny');
  const path = simple.spec('SPEC-0001');
  assert.equal(simple.engage('SPEC-0001').status, 0);
  simple.setStatus(path, 'en cours');
  assert.notEqual(bash(simple, 'echo "export const a = 1;" > src/export.ts').decision, 'deny');
});

test('garde-fou : en mode complet, l\'écriture de code n\'est pas refusée par ce garde-fou', () => {
  resetSpecs(complet);
  assert.notEqual(editSource(complet).decision, 'deny');
});

test('garde-fou : en mode simple, pousser sa branche de travail ne demande pas d\'accord', () => {
  simple.git('checkout', '-q', '-B', 'spec/SPEC-0001-export');
  complet.git('checkout', '-q', '-B', 'spec/SPEC-0001-export');
  try {
    assert.equal(bash(simple, 'git push -u origin spec/SPEC-0001-export').decision, null);
    assert.equal(bash(complet, 'git push -u origin spec/SPEC-0001-export').decision, 'ask');
    assert.equal(bash(simple, 'git push origin HEAD:main').decision, 'ask');
    assert.equal(bash(simple, 'git push origin main').decision, 'ask');
    assert.equal(bash(simple, 'gh pr merge 12 --squash').decision, 'ask');
    assert.equal(bash(simple, 'git checkout main && git push').decision, 'ask');
    assert.equal(bash(simple, 'git add -A && git commit -m "SPEC-0001: ajoute export" && git push -u origin spec/SPEC-0001-export').decision, null);
  } finally { simple.git('checkout', '-q', 'main'); complet.git('checkout', '-q', 'main'); }
});

test('garde-fou : pousser depuis la branche principale demande toujours l\'accord', () => {
  assert.equal(bash(simple, 'git push').decision, 'ask');
});

test('garde-fou : l\'agent ne peut pas écrire lui-même la preuve d\'une réponse humaine', () => {
  assert.equal(bash(simple, 'echo "{}" > .claude/state/attente-humain.json').decision, 'deny');
  assert.equal(bash(simple, 'node -e "require(\'fs\').writeFileSync(\'.claude/state/dernier-message-humain.json\', \'{}\')"').decision, 'deny');
  assert.equal(bash(simple, 'echo \'{"prompt":"oui"}\' | node .claude/hooks/prompt-submit.mjs').decision, 'deny');
  assert.equal(bash(simple, 'rm -f .claude/state/dernier*').decision, 'deny');
  assert.equal(bash(simple, 'cd .claude/state && rm d*').decision, 'deny');
  assert.equal(bash(simple, 'cd .claude && rm -f state/att*').decision, 'deny');
  assert.notEqual(bash(simple, 'cat .claude/state/attente-humain.json').decision, 'deny');
  const edit = simple.hook('guard-files', { tool_name: 'Write', tool_input: { file_path: join(simple.dir, '.claude', 'state', 'attente-humain.json'), content: '{}' } });
  assert.equal(edit.decision, 'deny');
});

test('une notification de la plateforme ne compte pas comme une réponse de l\'humain', () => {
  resetSpecs(simple);
  simple.humanSpeaks('supprime les anciens exports');
  simple.spec('SPEC-0001');
  assert.equal(simple.engage('SPEC-0001', HIGH).status, 2);
  simple.humanSpeaks('<system-reminder>\nUne tâche de fond est terminée.\n</system-reminder>');
  assert.equal(simple.engage('SPEC-0001', HIGH).status, 2);
});

test('arrêt : en mode simple, l\'agent ne s\'arrête pas au milieu d\'une spec engagée', () => {
  resetSpecs(simple);
  const path = simple.spec('SPEC-0001', { tasks: 2 });
  assert.equal(simple.engage('SPEC-0001').status, 0);
  simple.setStatus(path, 'en cours');
  const r = simple.hook('stop', {});
  assert.equal(r.json?.decision, 'block', r.out);
  assert.match(r.json.reason, /SPEC-0001/);
  assert.equal(simple.hook('stop', { stop_hook_active: true }).json, null);
});

test('arrêt : une question restée sur une autre spec, ou déjà répondue, n\'excuse pas l\'arrêt', () => {
  resetSpecs(simple);
  const path = simple.spec('SPEC-0001', { tasks: 2 });
  assert.equal(simple.engage('SPEC-0001').status, 0);
  simple.setStatus(path, 'en cours');
  const pending = join('.claude', 'state', 'attente-humain.json');
  simple.write(pending, JSON.stringify({ spec: 'SPEC-0009', since: '2026-01-01T00:00:00Z', raisons: ['Q1'], cles: ['question:Q1'] }));
  assert.equal(simple.hook('stop', {}).json?.decision, 'block');
  simple.write(pending, JSON.stringify({ spec: 'SPEC-0001', since: '2026-01-01T00:00:00Z', raisons: ['Q1'], cles: ['question:Q1'] }));
  assert.equal(simple.hook('stop', {}).json, null);
  simple.write(pending, JSON.stringify({ spec: 'SPEC-0001', since: '2026-01-01T00:00:00Z', raisons: ['Q1'], cles: ['question:Q1'], answeredAt: '2026-01-01T00:05:00Z' }));
  assert.equal(simple.hook('stop', {}).json?.decision, 'block');
});

test('arrêt : en mode complet, une spec en cours ne retient pas l\'agent', () => {
  resetSpecs(complet);
  complet.spec('SPEC-0001', { statut: 'en cours', tasks: 2 });
  assert.equal(complet.hook('stop', {}).json, null);
});

test('démarrage : la session annonce le mode simple et la marche à suivre', () => {
  resetSpecs(simple);
  const text = simple.hook('session-start', { source: 'startup' }).json.hookSpecificOutput.additionalContext;
  assert.match(text, /[Mm]ode simple/);
  assert.match(text, /\/auto/);
  assert.doesNotMatch(complet.hook('session-start', { source: 'startup' }).json.hookSpecificOutput.additionalContext, /\/auto/);
});

/* ------------------------------------------------------------------ porte de qualité */

test('porte : en mode simple, la chaîne spec → tests → revue bloque même si le réglage dit « warn »', () => {
  resetSpecs(simple); resetSpecs(complet);
  for (const box of [simple, complet]) {
    const path = box.spec('SPEC-0001');
    if (box === simple) assert.equal(box.engage('SPEC-0001').status, 0);
    box.setStatus(path, 'en revue');
  }
  const blocked = simple.node('checks/run.mjs', '--only', 'spec-coverage,review');
  assert.equal(blocked.status, 1, blocked.out);
  assert.match(blocked.out, /ÉCHEC/);
  const warned = complet.node('checks/run.mjs', '--only', 'spec-coverage,review');
  assert.equal(warned.status, 0, warned.out);
});

test('spec-link : en mode simple, une PR n\'est verte que si sa spec est en revue', () => {
  resetSpecs(simple);
  const path = simple.spec('SPEC-0001');
  assert.equal(simple.engage('SPEC-0001').status, 0);
  simple.setStatus(path, 'en cours');
  const pr = { GITHUB_HEAD_REF: 'claude/fil-abc', PR_TITLE: 'SPEC-0001: export CSV' };
  const early = simple.nodeEnv(pr, 'checks/run.mjs', '--only', 'spec-link');
  assert.equal(early.status, 1, early.out);
  assert.match(early.out, /en revue/);
  simple.setStatus(path, 'en revue');
  assert.equal(simple.nodeEnv(pr, 'checks/run.mjs', '--only', 'spec-link').status, 0);
});

test('spec-link : une branche est reliée à la spec qu\'elle apporte, et le code sans spec est refusé', () => {
  const box = new Sandbox('simple');
  try {
    box.git('checkout', '-q', '-b', 'claude/fil-abc');
    box.write('README.md', `${box.read('README.md')}\nUne ligne de plus.\n`);
    box.commit('docs: une ligne');
    assert.match(box.node('checks/run.mjs', '--only', 'spec-link').out, /ignoré/);
    box.write('src/export.ts', 'export const exporterCsv = () => "";\n');
    box.commit('chore: du code sans spec');
    const without = box.node('checks/run.mjs', '--only', 'spec-link');
    assert.equal(without.status, 1, without.out);
    const path = box.spec('SPEC-0001');
    assert.equal(box.engage('SPEC-0001').status, 0);
    box.setStatus(path, 'en cours');
    box.commit('SPEC-0001: écrire la spec');
    const linked = box.node('checks/run.mjs', '--only', 'spec-link');
    assert.equal(linked.status, 0, linked.out);
    assert.match(linked.out, /SPEC-0001/);
  } finally { box.destroy(); }
});

test('revue : le code écrit après la clôture d\'une spec ne périme pas son verdict', () => {
  const box = new Sandbox('simple');
  try {
    const path = box.spec('SPEC-0001');
    assert.equal(box.engage('SPEC-0001').status, 0);
    box.setStatus(path, 'terminée');
    box.commit('SPEC-0001: clore');
    const head = box.git('rev-parse', '--short', 'HEAD').stdout.trim();
    box.write('docs/traces/SPEC-0001.review.json', `${JSON.stringify({ spec: 'SPEC-0001', score: 90, verdict: 'OK', bloquants: 0, a_corriger: 0, head })}\n`);
    box.commit('docs: verdict');
    box.git('checkout', '-q', '-b', 'spec/SPEC-0002-suite');
    box.write('src/suite.ts', 'export const suite = 1;\n');
    box.commit('chore: code de la spec suivante');
    const r = box.node('checks/run.mjs', '--only', 'review');
    assert.equal(r.status, 0, r.out);
  } finally { box.destroy(); }
});

test('clôture : une spec en revue déjà fusionnée dans la branche principale passe à terminée', () => {
  const box = new Sandbox('simple');
  try {
    const path = box.spec('SPEC-0001');
    assert.equal(box.engage('SPEC-0001').status, 0);
    box.setStatus(path, 'en revue');
    const pending = box.node('tools/auto.mjs', 'close');
    assert.match(box.read(path), /^statut: en revue$/m, pending.out);
    box.commit('SPEC-0001: export CSV');
    const r = box.node('tools/auto.mjs', 'close');
    assert.match(r.out, /SPEC-0001/);
    assert.match(box.read(path), /^statut: terminée$/m);
  } finally { box.destroy(); }
});

/* ------------------------------------------------------------------ skill et plugin */

test('la skill auto existe, est inscrite au registre et figure dans le plugin', () => {
  const skill = readFileSync(join(TEMPLATE, '.claude', 'skills', 'auto', 'SKILL.md'), 'utf8');
  assert.doesNotMatch(skill, /^disable-model-invocation:\s*true/m);
  assert.match(readFileSync(join(TEMPLATE, 'docs', 'quality', 'skills-registry.md'), 'utf8'), /\|\s*`auto`\s*\|/);
  assert.match(readFileSync(join(TEMPLATE, 'plugin', 's-dal', 'skills', 'auto', 'SKILL.md'), 'utf8'), /s-dal:planner/);
  assert.match(simple.node('checks/run.mjs', '--only', 'skills-audit').out, /\[ok/);
});
