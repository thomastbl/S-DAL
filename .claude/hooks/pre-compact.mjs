#!/usr/bin/env node
// PreCompact — protocole de stabilisation sémantique avant élagage du contexte.
// Compaction manuelle sans /flush : bloquée une fois, avec explication (relancer /compact pour passer outre).
// Compaction automatique : jamais bloquée ; un instantané factuel est sauvegardé puis réinjecté par session-start.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readInput, readTrace, loadState, saveState, activeSpec, currentTask, ROOT, STATE_DIR } from './lib.mjs';

const input = readInput();
const sid = input.session_id;
const entries = readTrace(sid);
const s = loadState(sid);
const lastCompact = s.lastCompactAt ?? '';
const since = entries.filter((e) => e.t > lastCompact);
const flushed = since.some((e) => e.tool === 'Skill' && /flush/.test(e.target ?? '')) || since.some((e) => /^docs\/knowledge\//.test(e.target ?? '') && /Edit|Write/.test(e.tool));

if (input.trigger === 'manual' && !flushed && !s.flushWarned) {
  s.flushWarned = true;
  saveState(sid, s);
  process.stderr.write('Compaction suspendue : la stabilisation sémantique n\'a pas été faite. Lance /flush (faits structurés '
    + 'vers docs/knowledge/, références ambiguës résolues), puis /compact. Relance /compact directement pour passer outre.\n');
  process.exit(2);
}

const edited = [...new Set(since.filter((e) => /Edit|Write/.test(e.tool) && e.ev === 'outil').map((e) => e.target))].slice(-20);
const failures = since.filter((e) => e.ev === 'échec').slice(-5).map((e) => `${e.tool} ${e.target}`.slice(0, 140));
const guards = since.filter((e) => e.ev === 'garde').slice(-5).map((e) => `${e.decision} : ${String(e.target).slice(0, 80)}`);
const status = spawnSync('git', ['status', '--short'], { cwd: ROOT, encoding: 'utf8' }).stdout?.split('\n').filter(Boolean).slice(0, 20) ?? [];
const spec = activeSpec(); const task = currentTask();

const snapshot = [
  'Instantané pris avant compaction (faits, pas d\'interprétation) :',
  `- Spec : ${spec ? `${spec.id} (${spec.path}), statut ${spec.statut}` : 'aucune'}${task?.task ? ` ; tâche déclarée : ${task.task}` : ''}`,
  `- Fichiers modifiés depuis la dernière compaction : ${edited.join(', ') || 'aucun'}`,
  `- Derniers échecs d'outils : ${failures.join(' ; ') || 'aucun'}`,
  `- Garde-fous déclenchés : ${guards.join(' ; ') || 'aucun'}`,
  `- git status : ${status.join(' | ') || 'propre'}`,
  `- /flush effectué : ${flushed ? 'oui' : 'NON — des décisions ont pu être perdues : relis la spec et docs/traces/'}`,
].join('\n');

mkdirSync(STATE_DIR, { recursive: true });
writeFileSync(join(STATE_DIR, `pre-compact-${String(sid ?? 'local').replace(/[^\w-]/g, '')}.md`), `${snapshot}\n`);
s.lastCompactAt = new Date().toISOString();
s.flushWarned = false;
s.outChars = 0; s.budgetStep = 0;
saveState(sid, s);
process.exit(0);
