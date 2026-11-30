#!/usr/bin/env node
// Mode simple (project.config.json → mode: "simple") : l'humain écrit sa demande, l'agent enchaîne seul la spec, les
// tests, le code, la revue et la PR (skill auto). Cet outil fait, à la place de l'impression de l'agent, le tri entre
// « demande claire et peu risquée : j'avance » et « demande floue ou risquée : je pose une question d'abord ».
//
//   node tools/auto.mjs mode                       mode du projet et réglages utiles à la skill auto
//   node tools/auto.mjs engage SPEC-NNNN <10 notes>  valide une spec brouillon à la place de l'humain, ou dit quoi lui demander
//   node tools/auto.mjs close                      passe à « terminée » les specs en revue dont la PR a été fusionnée
//
// Codes de sortie d'engage : 0 validée · 1 spec à corriger par l'agent · 2 arrêt, question à poser à l'humain ·
// 3 projet en mode complet (l'approbation reste humaine).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, STATE_DIR, SPEC_ID, read, sh, baseRef, findSpec, listSpecs, loadConfig, modeOf, simpleSettings, activeSpec, frontmatter } from '../checks/lib.mjs';
import { approve, approvalOf, contractHash, AGENT_VIA } from '../checks/approvals.mjs';
import { CRITERIA, scoreGrid, formatGrid } from './risk.mjs';

/** Question en attente de l'humain : écrite ici quand engage refuse, complétée par le hook prompt-submit quand il répond. */
export const PENDING_FILE = join(STATE_DIR, 'attente-humain.json');
/** Dernier message de l'humain, noté par le hook prompt-submit. Absent : les garde-fous ne tournent pas dans ce dossier. */
export const HEARTBEAT_FILE = join(STATE_DIR, 'dernier-message-humain.json');

const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
export const pendingHuman = () => readJson(PENDING_FILE);

/** Appelé par le hook prompt-submit à chaque message de l'humain : c'est la seule preuve qu'il a répondu. */
export function noteHumanMessage(now = new Date()) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(HEARTBEAT_FILE, JSON.stringify({ at: now.toISOString() }));
  const pending = pendingHuman();
  if (pending && !pending.answeredAt) writeFileSync(PENDING_FILE, JSON.stringify({ ...pending, answeredAt: now.toISOString() }));
  return pending;
}

/** Texte d'une section « ## N. Titre » de la spec, sans son titre ; null si la section manque. */
function section(body, number) {
  const m = body.match(new RegExp(`^##\\s*${number}\\.[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'm'));
  return m ? m[1].trim() : null;
}

/**
 * Tri d'une spec : { errors, reasons }. `errors` : la spec n'est pas prête, l'agent la corrige. `reasons` : la demande
 * est floue, risquée ou trop grosse, l'agent s'arrête et demande à l'humain. Chaque raison : { kind, text }.
 */
export function triage(text, notes, cfg = loadConfig()) {
  const { body } = frontmatter(text.replace(/\r\n/g, '\n'));
  const errors = []; const reasons = [];
  if (!section(body, 0)) errors.push('section « ## 0. Demande d\'origine » absente ou vide : recopie la demande de l\'humain, mot pour mot');
  for (const [n, name] of [[1, 'Objectif'], [2, 'Périmètre']]) if (!section(body, n)) errors.push(`section « ## ${n}. ${name} » absente ou vide`);
  if (!/^\s*-\s*\[[ xX]\]\s*\**CA-\d+/m.test(section(body, 5) ?? '')) errors.push('aucun critère d\'acceptation « CA-n » en section 5');
  const tasks = ((section(body, 6) ?? '').match(/^- \[[ xX]\] T\d+/gm) ?? []).length;
  if (!tasks) errors.push('aucune tâche « T1 — … » en section 6');
  if (notes.length !== CRITERIA.length || notes.some((n) => !(n >= 1 && n <= 5))) errors.push(`il faut 10 notes de risque de 1 à 5, dans l'ordre : ${CRITERIA.join(', ')}`);

  const open = [...body.matchAll(/^\s*-\s*\[ \]\s*\**(Q\d+)\**\s*(.+)$/gm)].map((m) => `${m[1]} — ${m[2].trim()}`);
  for (const q of open) reasons.push({ kind: 'question', text: q });
  if (!errors.length) {
    if (scoreGrid(notes, cfg).risky) reasons.push({ kind: 'risque', text: `Changement risqué. ${formatGrid(notes, cfg)}` });
    const { tasksMax, sensitive } = simpleSettings(cfg);
    // Les notes de risque sont données par l'agent : ce filet-là ne dépend pas de son jugement. Il lit la demande et le
    // contrat (sections 0 à 2), pas le plan.
    const asked = [0, 1, 2].map((n) => section(body, n) ?? '').join('\n');
    const topics = [...new Set(sensitive.flatMap((re) => asked.match(new RegExp(re, 'i'))?.[0] ?? []))];
    if (topics.length) reasons.push({ kind: 'sensible', text: `Sujet sensible (${topics.map((t) => `« ${t.toLowerCase()} »`).join(', ')}) : redis à l'humain, en une phrase, ce que tu vas faire et ce que tu ne toucheras pas, et demande-lui de confirmer.` });
    if (tasks > tasksMax) reasons.push({ kind: 'taille', text: `Chantier trop gros : ${tasks} tâches (${tasksMax} au plus par spec). Propose à l'humain de le découper et demande par quoi commencer.` });
  }
  return { errors, reasons, tasks };
}

const say = (lines, code) => { console.log(lines.join('\n')); process.exit(code); };

function engage(specId, notes) {
  const cfg = loadConfig();
  if (modeOf(cfg) !== 'simple') say([`Refusé : le projet est en mode complet. Seul l'humain approuve une spec (tableau de bord ou node tools/approve.mjs ${specId ?? 'SPEC-NNNN'}).`], 3);
  const spec = SPEC_ID.test(specId ?? '') ? findSpec(specId) : null;
  if (!spec) say([`Spec ${specId ?? ''} introuvable. Usage : node tools/auto.mjs engage SPEC-NNNN <10 notes de risque>`], 1);
  const state = approvalOf(spec, undefined, cfg).state;
  const pending = pendingHuman();
  const mine = pending?.spec === spec.id ? pending : null;
  if (spec.archived || ['terminée', 'abandonnée'].includes(spec.statut)) say([`${spec.id} est close (${spec.statut}) : un nouveau besoin passe par une nouvelle spec.`], 1);
  if (spec.statut !== 'brouillon' && state === 'valide') {
    if (mine) rmSync(PENDING_FILE, { force: true });
    say([`${spec.id} est déjà validée et son contrat n'a pas changé : rien à faire.`], 0);
  }

  const text = read(spec.path);
  const { errors, reasons } = triage(text, notes, cfg);
  if (errors.length) say([`${spec.id} n'est pas prête : corrige la spec, puis relance.`, ...errors.map((e) => `  - ${e}`)], 1);

  const hooksActive = existsSync(HEARTBEAT_FILE);
  const keys = reasons.map((r) => (r.kind === 'question' ? `question:${r.text}` : r.kind));
  // Un motif que l'humain n'a pas encore vu (nouvelle question, nouveau risque) rouvre l'attente.
  const known = mine && keys.every((k) => (mine.cles ?? []).includes(k)) ? mine : null;
  // Seul un message de l'humain, noté par le hook prompt-submit, vaut réponse. L'absence de trace ne prouve rien :
  // sans garde-fous actifs, c'est l'humain qui valide lui-même.
  const answered = Boolean(known?.answeredAt);
  if (reasons.some((r) => r.kind === 'question') || (reasons.length && !answered) || (mine && !answered)) {
    mkdirSync(STATE_DIR, { recursive: true });
    const raisons = reasons.length ? reasons.map((r) => r.text) : mine.raisons;
    writeFileSync(PENDING_FILE, JSON.stringify(known ? { ...known, raisons } : { spec: spec.id, since: new Date().toISOString(), raisons, cles: keys }));
    say([
      `${spec.id} n'est pas validée : il faut d'abord l'avis de l'humain. Arrête-toi ici, n'écris aucun code.`,
      ...raisons.map((r) => `  - ${r}`),
      'Pose-lui une ou deux questions simples, sans jargon, avec les réponses possibles, puis attends sa réponse.',
      ...(hooksActive
        ? ['Ensuite : note chaque réponse dans la section 9 de la spec (« - [x] **Q1** … — Réponse : … »), ajuste le contrat si besoin, et relance cette commande avec les mêmes notes.']
        : [`Les garde-fous ne tournent pas dans cette session : sa réponse ne peut pas être vérifiée ici. Note-la dans la section 9 de la spec, puis demande-lui de valider lui-même la spec (tableau de bord, ou node tools/approve.mjs ${spec.id}).`]),
    ], 2);
  }

  const score = scoreGrid(notes, cfg);
  const extra = { par: 'agent', risque: { notes, moyenne: Number(score.mean.toFixed(1)), max: score.max } };
  if (mine) extra.confirmation = 'humain';
  const confirmed = reasons.map((r) => r.kind);
  if (confirmed.length) extra.motifs = confirmed;
  const r = approve(spec.id, contractHash(text), AGENT_VIA, extra);
  if (!r.ok) say([`Refusé : ${r.error}`], 1);
  if (mine) rmSync(PENDING_FILE, { force: true });
  say([
    `${spec.id} validée en mode simple (statut : ${r.statut}). ${formatGrid(notes, cfg)}`,
    'Suite : passe la spec à « en cours », puis une tâche à la fois, test d\'abord.',
  ], 0);
}

/**
 * Une spec « en revue » déjà présente, dans cet état, sur la branche principale : sa PR a été fusionnée par l'humain.
 * Elle passe à « terminée ». Renvoie les identifiants clos.
 */
export function closeMergedSpecs(cfg = loadConfig()) {
  if (modeOf(cfg) !== 'simple') return [];
  const base = baseRef();
  if (!base) return [];
  const closed = [];
  for (const spec of listSpecs().filter((s) => s.statut === 'en revue')) {
    const merged = sh(`git show ${base}:"${spec.path}"`, { timeout: 15_000 });
    if (merged.code !== 0 || frontmatter(merged.out).data.statut !== 'en revue') continue;
    writeFileSync(join(ROOT, spec.path), read(spec.path).replace(/^statut:.*$/m, 'statut: terminée'));
    closed.push(spec.id);
  }
  return closed;
}

function showMode() {
  const cfg = loadConfig();
  if (modeOf(cfg) !== 'simple') say(['Mode : complet. L\'humain lance /spec, approuve la spec, puis lance /implement et /review. La skill auto ne s\'applique pas.'], 0);
  const s = simpleSettings(cfg);
  const spec = activeSpec();
  const pending = pendingHuman();
  say([
    'Mode : simple. Tu enchaînes seul : spec → validation → tests → code → revue → PR. L\'humain fusionne.',
    `Réglages : ${s.tasksMax} tâches au plus par spec ; ${s.reviewRoundsMax} tours de revue au plus avant de demander de l'aide ; sous-agent tester ${cfg.roles?.tester?.enabled ? 'activé' : 'désactivé (tu écris les tests d\'abord toi-même)'} ; note minimale du reviewer : ${cfg.roles?.reviewer?.minScore ?? 70}/100.`,
    `Spec active : ${spec ? `${spec.id} (${spec.statut}) — ${spec.path}` : 'aucune'}.`,
    ...(pending ? [`En attente de l'humain pour ${pending.spec}${pending.answeredAt ? ' (il a répondu : note sa réponse dans la spec, puis relance engage)' : ''} : ${pending.raisons.join(' | ')}`] : []),
  ], 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, id, ...rest] = process.argv.slice(2);
  if (cmd === 'mode') showMode();
  else if (cmd === 'engage') engage(id, rest.filter((a) => /^\d+$/.test(a)).map(Number));
  else if (cmd === 'close') {
    const closed = closeMergedSpecs();
    console.log(closed.length ? `Spec(s) fusionnée(s), passée(s) à « terminée » : ${closed.join(', ')}. Inclure docs/specs/ dans le prochain commit.` : 'Aucune spec en revue n\'est déjà fusionnée.');
  } else {
    console.log('Usage : node tools/auto.mjs mode | engage SPEC-NNNN <10 notes de risque> | close');
    process.exit(1);
  }
}
