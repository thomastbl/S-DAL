#!/usr/bin/env node
// Traces de raisonnement (explicabilité orientée processus) : hiérarchie du plan, appels d'outils, garde-fous,
// rappels et contrôles, rattachés à la spec et à la tâche en cours.
//   node tools/trace.mjs task SPEC-0001 T2        déclare la tâche en cours (les hooks étiquettent ensuite chaque appel)
//   node tools/trace.mjs done                     termine la tâche en cours
//   node tools/trace.mjs report SPEC-0001 [--write]   graphe d'exécution + synthèse (→ docs/traces/SPEC-0001.md)
//   node tools/trace.mjs tail [n]                 dernières entrées de la trace brute
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, STATE_DIR, read, exists, findSpec, SPEC_ID } from '../checks/lib.mjs';

const CURRENT = join(STATE_DIR, 'current-task.json');
const START = '<!-- graphe:début (généré par tools/trace.mjs) -->';
const END = '<!-- graphe:fin -->';

export function currentTask() {
  try { return JSON.parse(readFileSync(CURRENT, 'utf8')); } catch { return null; }
}

export function allEntries() {
  if (!existsSync(STATE_DIR)) return [];
  const entries = [];
  for (const f of readdirSync(STATE_DIR).filter((x) => /^trace-.*\.jsonl$/.test(x))) {
    for (const line of readFileSync(join(STATE_DIR, f), 'utf8').split('\n').filter(Boolean)) {
      try { entries.push(JSON.parse(line)); } catch { /* ligne partielle */ }
    }
  }
  return entries.sort((a, b) => (a.t < b.t ? -1 : 1));
}

export function report(specId) {
  const spec = findSpec(specId);
  const entries = allEntries().filter((e) => e.spec === specId);
  const titles = {};
  if (spec) for (const m of read(spec.path).matchAll(/^- \[[ xX]\] (T\d+)\s*[—-]\s*([^\n]*)/gm)) titles[m[1]] = m[2].trim();
  const tasks = [...new Set([...Object.keys(titles), ...entries.map((e) => e.task).filter(Boolean)])];
  const by = (task) => entries.filter((e) => (e.task ?? 'hors tâche') === task);
  const node = (s) => s.replace(/"/g, "'").slice(0, 60);
  const graph = ['```mermaid', 'graph TD', `  S["${specId}${spec ? ` — ${node(spec.titre ?? '')}` : ''}"]`];
  const rows = [];
  for (const task of [...tasks, 'hors tâche']) {
    const list = by(task);
    if (!list.length && task === 'hors tâche') continue;
    const tools = list.filter((e) => e.ev === 'outil' || e.ev === 'échec');
    const edited = [...new Set(tools.filter((e) => /Edit|Write/.test(e.tool) && e.ev === 'outil').map((e) => e.target))];
    const guards = list.filter((e) => e.ev === 'garde');
    const reminders = list.filter((e) => e.ev === 'rappel');
    const checks = list.filter((e) => e.ev === 'contrôle');
    const failures = tools.filter((e) => e.ev === 'échec').length;
    const id = task.replace(/\W+/g, '_');
    graph.push(`  S --> ${id}["${task}${titles[task] ? ` — ${node(titles[task])}` : ''}"]`);
    if (tools.length) graph.push(`  ${id} --> ${id}_o(["${tools.length} appels d'outils<br/>${edited.length} fichier(s) modifié(s)${failures ? `<br/>${failures} échec(s)` : ''}"])`);
    if (guards.length) graph.push(`  ${id} --> ${id}_g{{"${guards.length} garde-fou(x)<br/>${guards.filter((g) => g.decision === 'deny').length} refus, ${guards.filter((g) => g.decision === 'ask').length} demande(s)"}}`);
    if (checks.length) graph.push(`  ${id} --> ${id}_c[/"${checks.length} contrôle(s) en échec corrigés"/]`);
    rows.push(`| ${task} | ${tools.length} | ${edited.length} | ${failures} | ${guards.length} | ${reminders.length} | ${checks.length} |`);
  }
  graph.push('```');
  const guards = entries.filter((e) => e.ev === 'garde');
  const out = [
    START, '## Graphe d\'exécution', '', ...graph, '',
    '| Tâche | Appels d\'outils | Fichiers modifiés | Échecs | Garde-fous | Rappels | Contrôles en échec |', '|---|---|---|---|---|---|---|', ...rows, '',
    '### Évaluations de sécurité', '',
    ...(guards.length ? guards.map((g) => `- ${g.t.slice(0, 16).replace('T', ' ')} — **${g.decision === 'deny' ? 'refusé' : 'soumis à l\'humain'}** : \`${String(g.target).slice(0, 100)}\` — ${g.reason ?? ''}${g.grid ? ` (${g.grid})` : ''}`) : ['Aucune action à risque interceptée.']),
    '', '### Rappels système déclenchés', '',
    ...(Object.entries(entries.filter((e) => e.ev === 'rappel').reduce((acc, e) => ({ ...acc, [e.id]: (acc[e.id] ?? 0) + 1 }), {})).map(([id, n]) => `- ${id} × ${n}`)),
    END,
  ];
  return out.join('\n').replace(/\n### Rappels système déclenchés\n\n<!--/, '\n### Rappels système déclenchés\n\nAucun.\n<!--');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'task' && SPEC_ID.test(a ?? '') && /^T\d+$/.test(b ?? '')) {
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(CURRENT, JSON.stringify({ spec: a, task: b, since: new Date().toISOString() }));
    console.log(`Tâche en cours : ${a} ${b}`);
  } else if (cmd === 'done') {
    const cur = currentTask();
    if (cur) writeFileSync(CURRENT, JSON.stringify({ spec: cur.spec, task: null, since: new Date().toISOString() }));
    console.log('Tâche terminée.');
  } else if (cmd === 'report' && SPEC_ID.test(a ?? '')) {
    const text = report(a);
    if (!process.argv.includes('--write')) { console.log(text); process.exit(0); }
    const p = `docs/traces/${a}.md`;
    const doc = exists(p) ? read(p) : read('docs/traces/_TEMPLATE.md').replace(/SPEC-NNNN/g, a);
    const i = doc.indexOf(START); const j = doc.indexOf(END);
    writeFileSync(join(ROOT, p), i >= 0 && j > i ? `${doc.slice(0, i)}${text}${doc.slice(j + END.length)}` : `${doc.trimEnd()}\n\n${text}\n`);
    console.log(`${p} mis à jour (graphe d'exécution).`);
  } else if (cmd === 'tail') {
    for (const e of allEntries().slice(-(Number(a) || 20))) console.log(`${e.t.slice(11, 19)} ${String(e.ev).padEnd(8)} ${e.task ?? '-'} ${e.tool ?? e.id ?? ''} ${String(e.target ?? e.reason ?? '').slice(0, 100)}`);
  } else {
    console.log('Usage : node tools/trace.mjs task SPEC-NNNN Tn | done | report SPEC-NNNN [--write] | tail [n]');
    process.exit(1);
  }
}

/** Même contenu que report(), sous forme de données (pour le tableau de bord). */
export function reportData(specId) {
  const spec = findSpec(specId);
  const entries = allEntries().filter((e) => e.spec === specId);
  const titles = {};
  if (spec) for (const m of read(spec.path).matchAll(/^- \[([ xX])\] (T\d+)\s*[—-]\s*([^\n]*)/gm)) titles[m[2]] = { title: m[3].trim(), done: m[1] !== ' ' };
  const names = [...new Set([...Object.keys(titles), ...entries.map((e) => e.task).filter(Boolean)])];
  const tasks = [...names, null].map((task) => {
    const list = entries.filter((e) => (e.task ?? null) === task);
    const tools = list.filter((e) => e.ev === 'outil' || e.ev === 'échec');
    return {
      task: task ?? 'hors tâche', title: titles[task]?.title ?? '', done: titles[task]?.done ?? false,
      calls: tools.length, failures: tools.filter((e) => e.ev === 'échec').length,
      edited: [...new Set(tools.filter((e) => /Edit|Write/.test(e.tool) && e.ev === 'outil').map((e) => e.target))],
      guards: list.filter((e) => e.ev === 'garde').length, reminders: list.filter((e) => e.ev === 'rappel').length, checks: list.filter((e) => e.ev === 'contrôle').length,
    };
  }).filter((t) => t.task !== 'hors tâche' || t.calls);
  const reminders = {};
  for (const e of entries.filter((x) => x.ev === 'rappel')) reminders[e.id] = (reminders[e.id] ?? 0) + 1;
  return {
    tasks, reminders,
    guards: entries.filter((e) => e.ev === 'garde').map((g) => ({ t: g.t, decision: g.decision, target: String(g.target ?? '').slice(0, 160), reason: g.reason ?? '', grid: g.grid ?? null, task: g.task })),
  };
}

/** Dernières décisions des garde-fous, toutes specs confondues. */
export const recentGuards = (n = 30) => allEntries().filter((e) => e.ev === 'garde').slice(-n).reverse()
  .map((g) => ({ t: g.t, decision: g.decision, target: String(g.target ?? '').slice(0, 160), reason: g.reason ?? '', grid: g.grid ?? null, spec: g.spec, task: g.task }));
