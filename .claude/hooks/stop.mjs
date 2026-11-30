#!/usr/bin/env node
// Stop — application des todos : l'agent ne s'arrête pas en laissant du code modifié sans contrôles,
// ni une spec entièrement cochée sans trace. Une seule relance par arrêt (stop_hook_active).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readInput, emit, loadState, loadConfig, activeSpec, trace, modeOf, ROOT } from './lib.mjs';
import { pendingHuman } from '../../tools/auto.mjs';

const input = readInput();
if (input.stop_hook_active) process.exit(0);
const cfg = loadConfig();
if ((cfg.reminders?.disabled ?? []).includes('todo.arret-incomplet')) process.exit(0);

const s = loadState(input.session_id);
const spec = activeSpec();
const reasons = [];
if ((s.editsSinceCheck ?? 0) > 0) reasons.push(`${s.editsSinceCheck} modification(s) de code n'ont pas été contrôlées : lance node checks/run.mjs --changed et corrige ce qui échoue.`);
if (spec) {
  const body = readFileSync(join(ROOT, spec.path), 'utf8');
  const open = (body.match(/^- \[ \] T\d+/gm) ?? []).length;
  const done = (body.match(/^- \[[xX]\] T\d+/gm) ?? []).length;
  if (done > 0 && open === 0 && !existsSync(join(ROOT, `docs/traces/${spec.id}.md`))) reasons.push(`toutes les tâches de ${spec.id} sont cochées mais la trace docs/traces/${spec.id}.md manque.`);
  // Mode simple : l'agent va au bout seul. Il ne s'arrête au milieu que s'il attend une réponse de l'humain sur cette
  // spec ; une question restée sur une autre spec, ou déjà répondue, ne l'excuse pas.
  const pending = pendingHuman();
  const waiting = pending?.spec === spec.id && !pending.answeredAt;
  if (modeOf(cfg) === 'simple' && !waiting) {
    if (spec.statut === 'en cours' && open > 0) reasons.push(`mode simple : il reste ${open} tâche(s) dans ${spec.id}. Continue (skill auto), ou explique à l'humain ce qui te bloque.`);
    else if (spec.statut === 'en cours') reasons.push(`mode simple : toutes les tâches de ${spec.id} sont cochées. Enchaîne avec la revue indépendante, puis la PR (skill auto).`);
    else if (!existsSync(join(ROOT, `docs/traces/${spec.id}.review.json`))) reasons.push(`mode simple : ${spec.id} est en revue mais le sous-agent reviewer n'a pas encore rendu son verdict.`);
  }
}
if (!reasons.length) process.exit(0);
trace(input.session_id, { ev: 'rappel', id: 'todo.arret-incomplet' });
emit({ decision: 'block', reason: `[Rappel système — application des todos · todo.arret-incomplet] Avant de t'arrêter : ${reasons.join(' ')} Si tu es bloqué, dis-le à l'humain au lieu de t'arrêter en silence.` });
