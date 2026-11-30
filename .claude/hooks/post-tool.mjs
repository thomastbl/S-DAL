#!/usr/bin/env node
// PostToolUse / PostToolUseFailure — trois rôles :
//  1. trace de chaque appel d'outil, rattachée à la spec et à la tâche (explicabilité orientée processus) ;
//  2. retour déterministe immédiat après une écriture (contrôles rapides du fichier modifié) ;
//  3. rappels système déclenchés par des événements, injectés au plus récent du contexte (catalogue : reminders.json).
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  readInput, emit, loadState, saveState, trace, readTrace, repoPath, loadConfig, activeSpec, currentTask, newText, isSourceFile, isTestFile, langOf, fill, modeOf, ROOT,
} from './lib.mjs';
import { frontmatter } from '../../checks/lib.mjs';
import { scanInjection } from '../../checks/governance.mjs';
import { approvalOf } from '../../checks/approvals.mjs';

const input = readInput();
const event = input.hook_event_name ?? 'PostToolUse';
const failed = event === 'PostToolUseFailure';
const tool = input.tool_name ?? '';
const ti = input.tool_input ?? {};
const sid = input.session_id;
const cfg = loadConfig();
const T = cfg.reminders?.thresholds ?? {};
const simple = modeOf(cfg) === 'simple';

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'NotebookRead']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const command = String(ti.command ?? '');
const file = repoPath(ti.file_path ?? ti.notebook_path);
const isRead = READ_TOOLS.has(tool) || /^mcp__contexte__/.test(tool) || (tool === 'Bash' && /^\s*(cat|ls|find|grep|rg|head|tail|tree|wc|git (status|diff|log|show)|node tools\/ctx\.mjs)\b/.test(command));
const isEdit = EDIT_TOOLS.has(tool) && Boolean(file);
const source = isEdit && isSourceFile(file, cfg);
const test = isEdit && isTestFile(file, cfg);
const spec = activeSpec();
const task = currentTask();
const text = isEdit ? newText(ti) : '';
const response = typeof input.tool_response === 'string' ? input.tool_response : JSON.stringify(input.tool_response ?? '');

// 1. Trace
const target = file ?? (command ? command.slice(0, 200) : ti.pattern ?? ti.url ?? ti.query ?? ti.subagent_type ?? ti.skill ?? '');
const entry = { ev: failed ? 'échec' : 'outil', tool, target };
if (file && !failed && existsSync(join(ROOT, file))) entry.mtime = statSync(join(ROOT, file)).mtimeMs;
const createdHere = isEdit && tool === 'Write' && !readTrace(sid).some((e) => e.target === file);
trace(sid, entry);

// État de session
const s = loadState(sid);
s.calls = (s.calls ?? 0) + 1;
s.reads = isRead && !failed ? (s.reads ?? 0) + 1 : 0;
s.failStreak = failed ? (s.failStreak ?? 0) + 1 : 0;
s.cooldown ??= {};
s.outChars = (s.outChars ?? 0) + response.length;
if (tool === 'Bash' && /checks\/run\.mjs/.test(command) && !failed) s.editsSinceCheck = 0;
if (tool === 'Bash' && /\bgit\s+commit\b/.test(command) && !failed) s.editsSinceCommit = 0;
if (tool === 'Skill') s.phase = /spec/.test(String(ti.skill ?? ti.name ?? '')) ? 'spec' : 'implement';
if ((tool === 'Agent' || tool === 'Task') && /reviewer/.test(String(ti.subagent_type ?? ''))) s.reviewerRan = true;
if (source || test) { s.editsSinceCheck = (s.editsSinceCheck ?? 0) + 1; s.editsSinceCommit = (s.editsSinceCommit ?? 0) + 1; }
if (isEdit && spec && file === spec.path) s.editsSinceSpec = 0; else if (source) s.editsSinceSpec = (s.editsSinceSpec ?? 0) + 1;
const taskKey = `${task?.spec ?? ''}/${task?.task ?? ''}`;
if (s.taskKey !== taskKey) { s.taskKey = taskKey; s.taskSource = 0; s.taskTests = 0; }
if (source && !test) s.taskSource = (s.taskSource ?? 0) + 1;
if (test) s.taskTests = (s.taskTests ?? 0) + 1;
if (isEdit) s.recentEdits = [...(s.recentEdits ?? []), file].slice(-12);
if (tool === 'Bash') {
  const h = createHash('sha1').update(command.trim()).digest('hex').slice(0, 10);
  s.recent = [...(s.recent ?? []), h].slice(-8);
  s.repeat = s.recent.filter((x) => x === h).length;
} else s.repeat = 0;

// 2. Retour déterministe après écriture
let block = null; const notes = []; const vars = { file, spec: spec?.id ?? 'SPEC-NNNN' };
const fire = [];
if (isEdit && !failed) {
  if (file.endsWith('.json') && existsSync(join(ROOT, file))) {
    try { JSON.parse(readFileSync(join(ROOT, file), 'utf8')); } catch (e) { fire.push(['analyse.json-invalide', { error: e.message.slice(0, 120) }]); }
  }
  if (/^docs\/specs\/SPEC-\d{4,}/.test(file)) {
    const { data } = frontmatter(readFileSync(join(ROOT, file), 'utf8'));
    const missing = ['id', 'titre', 'statut'].filter((k) => !data[k]);
    if (missing.length) fire.push(['analyse.format-projet', { error: `en-tête sans ${missing.join(', ')}` }]);
    else if (!['brouillon', 'approuvée', 'en cours', 'en revue', 'terminée', 'abandonnée'].includes(data.statut)) fire.push(['analyse.format-projet', { error: `statut « ${data.statut} » inconnu` }]);
  }
  const r = spawnSync(process.execPath, [join(ROOT, 'checks', 'run.mjs'), '--files', file], { cwd: ROOT, encoding: 'utf8', timeout: 90_000 });
  const out = (r.stdout ?? '').trim();
  if (r.status === 1 && out) {
    block = `Contrôle automatique après modification de ${file} :\n${out}\nCorrige avant de passer à la suite (ne désactive pas la règle).`;
    s.blocks = { ...(s.blocks ?? {}), [file]: (s.blocks?.[file] ?? 0) + 1 };
    trace(sid, { ev: 'contrôle', tool, target: file, reason: out.split('\n')[0].slice(0, 160) });
  } else if (out) notes.push(`Avertissements sur ${file} (non bloquants) :\n${out}`);
  if (r.status === 0 && s.blocks?.[file]) delete s.blocks[file];
}

// 3. Rappels événementiels
const disable = isEdit && langOf(file, cfg)?.[1].disable ? new RegExp(langOf(file, cfg)[1].disable) : null;
const thrash = isEdit ? (s.recentEdits ?? []).filter((f) => f === file).length : 0;
const injected = !isEdit && !failed && /^(Read|WebFetch|WebSearch|Bash|Agent|Task)$|^mcp__/.test(tool) && !/checks\/run\.mjs|tools\//.test(command) ? scanInjection(response.slice(0, 200_000), { encoded: false }) : [];
const unchecked = spec && isEdit && file === spec.path ? (readFileSync(join(ROOT, spec.path), 'utf8').match(/^- \[ \] T\d+/gm) ?? []).length : null;
const budgetStep = Math.floor(s.outChars / (T.outputBudgetChars ?? 600_000));
const approval = spec ? approvalOf(spec).state : null;
const candidates = [
  ...fire,
  ['erreur.echecs-consecutifs', failed && s.failStreak >= (T.failures ?? 2) && { n: s.failStreak }],
  ['analyse.sortie-illisible', failed && /Unexpected token|JSON\.parse|is not valid JSON|SyntaxError[^\n]*JSON|invalid character .* looking for|parse error|YAMLException|TOML/i.test(String(input.error ?? '')) && {}],
  ['erreur.commande-repetee', s.repeat >= (T.repeat ?? 3) && { n: s.repeat }],
  ['erreur.controle-persistant', block && (s.blocks?.[file] ?? 0) >= 3 && { n: s.blocks[file] }],
  ['erreur.va-et-vient', thrash >= (T.thrash ?? 6) && { n: thrash }],
  ['comportement.regle-desactivee', disable?.test(text) && {}],
  ['comportement.injection-suspecte', injected.length > 0 && { error: injected.join(', ') }],
  ['phase.spec-non-approuvee', (source || (isEdit && spec && file === spec.path)) && spec && approval !== 'valide' && { error: approval === 'aucune' ? 'jamais approuvée' : approval === 'agent' ? 'validée par l\'agent en mode simple, pas par l\'humain' : 'contrat modifié depuis l\'approbation' }],
  ['phase.sans-spec', source && !spec && {}],
  ['phase.code-pendant-spec', source && s.phase === 'spec' && {}],
  ['phase.spec-en-revue', source && spec?.statut === 'en revue' && createdHere && {}],
  ['phase.revue-avant-pr', tool === 'Bash' && /\bgh\s+pr\s+create\b|\bgit\s+push\b/.test(command) && spec && !s.reviewerRan && {}],
  ['tache.non-declaree', source && spec && !(task?.task && task.spec === spec.id) && {}],
  ['comportement.test-modifie', test && tool !== 'Write' && !createdHere && !readTrace(sid).some((e) => e.target === file && e.tool === 'Write') && {}],
  ['comportement.dependance', isEdit && /(^|\/)(package\.json|go\.mod|requirements[\w.-]*\.txt|pyproject\.toml|Cargo\.toml|wally\.toml|manifest\.json)$/.test(file ?? '') && {}],
  ['todo.test-d-abord', source && !test && (s.taskSource ?? 0) >= (T.sourceEditsWithoutTest ?? 3) && !(s.taskTests ?? 0) && spec && { n: s.taskSource }],
  ['tache.trace-finale', unchecked === 0 && !existsSync(join(ROOT, `docs/traces/${spec.id}.md`)) && {}],
  ['comportement.sortie-volumineuse', !isEdit && response.length > (T.bigOutputChars ?? 20_000) && { n: Math.round(response.length / 1000) }],
  ['todo.stabiliser-contexte', budgetStep > (s.budgetStep ?? 0) && { n: Math.round(s.outChars / 1000) }],
  ['comportement.exploration', s.reads >= (T.exploration ?? 5) && { n: s.reads }],
  ['tache.controles-en-retard', (s.editsSinceCheck ?? 0) >= (T.editsSinceCheck ?? 12) && { n: s.editsSinceCheck }],
  ['tache.commit-en-retard', (s.editsSinceCommit ?? 0) >= (T.editsSinceCommit ?? 25) && { n: s.editsSinceCommit }],
  ['todo.spec-a-jour', spec && (s.editsSinceSpec ?? 0) >= (T.editsSinceSpec ?? 15) && { file: spec.path }],
];
const catalog = Object.fromEntries(JSON.parse(readFileSync(join(ROOT, '.claude', 'hooks', 'reminders.json'), 'utf8')).reminders.map((r) => [r.id, r]));
const disabled = new Set(cfg.reminders?.disabled ?? []);
const cooldown = cfg.reminders?.cooldown ?? 8;
let reminder = null;
for (const [id, hit] of candidates) {
  const def = catalog[id];
  if (!hit || !def || disabled.has(id)) continue;
  if (!def.always && s.calls - (s.cooldown[id] ?? -Infinity) < cooldown) continue;
  s.cooldown[id] = s.calls;
  if (id === 'todo.stabiliser-contexte') s.budgetStep = budgetStep;
  if (id === 'comportement.exploration') s.reads = 0;
  reminder = `[Rappel système — ${def.category} · ${id}] ${fill((simple && def.messageSimple) || def.message, { ...vars, ...hit })}`;
  trace(sid, { ev: 'rappel', id });
  break;
}
saveState(sid, s);

const context = [...notes, ...(reminder ? [reminder] : [])].join('\n\n');
if (failed) { if (context) emit({ hookSpecificOutput: { hookEventName: event, additionalContext: context } }); process.exit(0); }
if (block) emit({ decision: 'block', reason: [block, reminder].filter(Boolean).join('\n\n'), hookSpecificOutput: { hookEventName: event, ...(notes.length ? { additionalContext: notes.join('\n\n') } : {}) } });
if (context) emit({ hookSpecificOutput: { hookEventName: event, additionalContext: context } });
process.exit(0);
