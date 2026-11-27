#!/usr/bin/env node
// SubagentStop(reviewer) — le verdict chiffré du critique indépendant est enregistré par ce hook, à partir de la
// réponse du sous-agent, et non par l'agent qui a écrit le code (qui n'a pas le droit d'écrire ce fichier).
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readInput, emit, loadState, saveState, trace, loadConfig, ROOT } from './lib.mjs';

const input = readInput();
const message = String(input.last_assistant_message ?? '');
const blocks = [...message.matchAll(/```json\s*([\s\S]*?)```/g)].map((m) => m[1]);
let verdict = null;
for (const b of blocks.reverse()) {
  try { const v = JSON.parse(b); if (v && /^SPEC-\d{4,}$/.test(v.spec ?? '') && typeof v.score === 'number') { verdict = v; break; } } catch { /* bloc suivant */ }
}
if (!verdict) {
  if (input.stop_hook_active) process.exit(0);
  emit({ decision: 'block', reason: 'Termine ton rapport par le bloc ```json du verdict : {"spec":"SPEC-NNNN","score":0-100,"verdict":"OK|OK avec corrections|REFUSÉ","bloquants":n,"a_corriger":n,"criteres":{…}}.' });
}
const head = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim() || null;
const record = { ...verdict, reviewedAt: new Date().toISOString(), head, reviewer: input.agent_type ?? 'reviewer', minScore: loadConfig().roles?.reviewer?.minScore ?? 70 };
mkdirSync(join(ROOT, 'docs', 'traces'), { recursive: true });
writeFileSync(join(ROOT, 'docs', 'traces', `${verdict.spec}.review.json`), `${JSON.stringify(record, null, 2)}\n`);
const s = loadState(input.session_id);
s.reviewerRan = true;
saveState(input.session_id, s);
trace(input.session_id, { ev: 'revue', tool: 'reviewer', target: verdict.spec, reason: `${verdict.verdict}, score ${verdict.score}/100` });
process.exit(0);
