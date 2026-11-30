// Utilitaires des hooks Claude Code. Aucune dépendance externe.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, isAbsolute, relative, resolve, sep } from 'node:path';
import { ROOT, STATE_DIR, loadConfig, isProtected, listSpecs, activeSpec, archiveClosedSpecs, langOf, isTestFile, stackOf, isIgnoredPath, modeOf } from '../../checks/lib.mjs';

import { approvalOf } from '../../checks/approvals.mjs';

export { ROOT, STATE_DIR, loadConfig, isProtected, listSpecs, activeSpec, archiveClosedSpecs, langOf, isTestFile, modeOf };

/**
 * Preuves d'une réponse de l'humain (mode simple) : écrites par tools/auto.mjs et par le hook prompt-submit, jamais par
 * l'agent. Le motif couvre le dossier d'état entier (un joker comme « dernier* » vise le fichier sans le nommer) et ce
 * qui fabriquerait la preuve depuis le shell : relancer le hook, ou appeler sa fonction.
 */
export const HUMAN_PROOF_FILE = /^\.claude\/state\/(attente-humain|dernier-message-humain)\.json$/;
export const HUMAN_PROOF = /\.claude\/+state(\/|\b)|(^|[\s"'/])state\/[^\s"']*[*?[]|attente-humain|dernier-message-humain|hooks\/prompt-submit|noteHumanMessage/;

/**
 * Entrée du hook. Quand le garde-fou est lancé par les réglages du dépôt (et non par le plugin S-DAL), il laisse une
 * marque pour la session : le plugin, s'il est aussi chargé, la voit et n'exécute pas les garde-fous une deuxième fois.
 */
export function readInput() {
  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { input = {}; }
  if (!process.env.SDAL_VIA_PLUGIN && input.session_id) {
    const mark = join(STATE_DIR, `native-${String(input.session_id).replace(/[^\w-]/g, '')}`);
    try { if (!existsSync(mark)) { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(mark, new Date().toISOString()); } } catch { /* marque facultative */ }
  }
  return input;
}

/** Chemin relatif au dépôt ; null si le chemin sort du dépôt. */
export function repoPath(p) {
  if (!p) return null;
  const abs = isAbsolute(p) ? p : resolve(ROOT, p);
  const r = relative(ROOT, abs);
  if (r.startsWith('..') || isAbsolute(r)) return null;
  return r.split(sep).join('/');
}

const clean = (id) => String(id ?? 'local').replace(/[^\w-]/g, '');
const stateFile = (id) => join(STATE_DIR, `session-${clean(id)}.json`);
const traceFile = (id) => join(STATE_DIR, `trace-${clean(id)}.jsonl`);

export function loadState(id) {
  try { return JSON.parse(readFileSync(stateFile(id), 'utf8')); } catch { return {}; }
}
export function saveState(id, state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(stateFile(id), JSON.stringify(state));
}

export function currentTask() {
  try { return JSON.parse(readFileSync(join(STATE_DIR, 'current-task.json'), 'utf8')); } catch { return null; }
}

/** Trace de raisonnement : chaque entrée est rattachée à la spec et à la tâche en cours. */
export function trace(id, entry) {
  const cur = currentTask();
  const spec = cur?.spec ?? activeSpec()?.id ?? null;
  mkdirSync(STATE_DIR, { recursive: true });
  appendFileSync(traceFile(id), `${JSON.stringify({ t: new Date().toISOString(), spec, task: cur?.task ?? null, ...entry })}\n`);
}
export function readTrace(id) {
  if (!existsSync(traceFile(id))) return [];
  return readFileSync(traceFile(id), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Session de maintenance lancée par l'humain : CLAUDE_GUARD_UNLOCK=1 claude */
export const unlocked = () => process.env.CLAUDE_GUARD_UNLOCK === '1';

export function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}
/** Décision d'un garde-fou PreToolUse, consignée dans la trace (évaluations de sécurité). */
export function decide(input, decision, reason, extra = {}) {
  const target = input.tool_input?.command ?? input.tool_input?.file_path ?? '';
  if (decision !== 'allow') trace(input.session_id, { ev: 'garde', tool: input.tool_name, target: String(target).slice(0, 200), decision, reason, ...extra });
  emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
}

/** Texte que l'outil va écrire (Write, Edit, MultiEdit, NotebookEdit). */
export function newText(toolInput = {}) {
  if (typeof toolInput.content === 'string') return toolInput.content;
  if (typeof toolInput.new_string === 'string') return toolInput.new_string;
  if (Array.isArray(toolInput.edits)) return toolInput.edits.map((e) => e.new_string ?? '').join('\n');
  if (typeof toolInput.new_source === 'string') return toolInput.new_source;
  return '';
}

/** Vrai si le fichier est du code d'une pile déclarée (et pas de la gouvernance ni une dépendance). */
export function isSourceFile(rel, cfg = loadConfig()) {
  if (!rel || !langOf(rel, cfg) || isProtected(rel, cfg)) return false;
  const stack = stackOf(rel, cfg);
  if (!stack) return false;
  if (stack.languages?.length && !stack.languages.includes(langOf(rel, cfg)[0])) return false;
  if (stack.source?.length && !stack.source.some((d) => rel.startsWith(`${d.replace(/\/$/, '')}/`))) return false;
  return !isIgnoredPath(rel, stack, cfg);
}

/**
 * Mode simple : personne ne relit la spec avant le code, donc le code n'existe pas sans spec validée. Renvoie la raison
 * de refuser l'écriture de ce fichier, ou null. C'est ce refus qui garde le développement piloté par la spec quand
 * l'humain n'enchaîne plus les commandes lui-même.
 */
export function codeWithoutSpec(rel, cfg = loadConfig()) {
  if (modeOf(cfg) !== 'simple' || !isSourceFile(rel, cfg)) return null;
  const spec = activeSpec();
  if (!spec) return `Mode simple : pas de code sans spec. Aucune spec n'est « en cours » : passe par la skill auto (/auto <demande>), qui écrit la spec, la valide (node tools/auto.mjs engage), puis la passe à « en cours » avant ${rel}.`;
  const { state } = approvalOf(spec, undefined, cfg);
  if (state === 'valide') return null;
  return `Mode simple : ${spec.id} n'a pas de validation à jour (${state === 'aucune' ? 'jamais validée' : 'contrat modifié depuis la validation'}). Relance node tools/auto.mjs engage ${spec.id} <10 notes de risque> avant de modifier ${rel}.`;
}

export const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
