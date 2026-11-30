#!/usr/bin/env node
// PreToolUse(Bash) — couche 3 (approbation au runtime : manuel / semi-auto / auto) et couche 4 (liste noire
// de motifs dangereux, variables non gardées). Chaque décision est consignée avec sa grille de risque.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readInput, decide, repoPath, isProtected, loadConfig, loadState, saveState, ROOT, modeOf, codeWithoutSpec, HUMAN_PROOF } from './lib.mjs';
import { formatGrid, scoreGrid } from '../../tools/risk.mjs';

const input = readInput();
const command = String(input.tool_input?.command ?? '');
const cfg = loadConfig();
const level = cfg.approval?.level ?? 'semi-auto';
const patterns = JSON.parse(readFileSync(join(ROOT, '.claude', 'hooks', 'patterns.json'), 'utf8'));
const grid = (notes) => (notes ? formatGrid(notes, cfg) : undefined);

const deny = (why, notes) => decide(input, 'deny', `Bloqué : ${why}.${notes ? ` ${grid(notes)}` : ''} Si c'est nécessaire, explique pourquoi à l'humain ; il le fera lui-même.`, { grid: grid(notes) });
function ask(why, notes) {
  if (level === 'auto' && notes && !scoreGrid(notes, cfg).risky) return; // sous le seuil : laissé passer en mode auto
  const s = loadState(input.session_id);
  s.asks = (s.asks ?? 0) + 1;
  saveState(input.session_id, s);
  const alert = cfg.risk?.cumulativeAlert ?? 5;
  const cumul = s.asks >= alert ? ` ${s.asks}e action à risque de la session : le risque se cumule (4 % par action donne plus de 60 % de chances d'un dégât sur 25 actions).` : '';
  decide(input, 'ask', `Action à risque (${why}) : ${command.slice(0, 160)}. ${grid(notes) ?? 'Évalue la grille : node tools/risk.mjs <10 notes>.'}${cumul}`, { grid: grid(notes) });
}

// Découpe en commandes élémentaires (;, &&, ||, |, retours à la ligne).
const segments = command.split(/;|&&|\|\||\||\n/).map((s) => s.trim()).filter(Boolean);
const tokens = (s) => (s.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^["']|["']$/g, ''));
const unguardedVar = (t) => /\$\(|`/.test(t) || (/\$\{?\w+/.test(t) && !/\$\{\w+:\?[^}]*\}/.test(t));
const normalize = (t) => t.replace(/^\$\{?CLAUDE_PROJECT_DIR\}?\/?/, '').replace(`${ROOT}/`, '').replace(/^\.\//, '');
const startsWith = (seg, prefixes) => (prefixes ?? []).some((p) => seg === p || seg.startsWith(`${p} `));
const withoutEnv = (seg) => seg.replace(/^(\w+=\S*\s+)+/, '');

const INTERPRETERS = /^(node|nodejs|bun|deno|python[\d.]*|py|perl|ruby|php|pwsh|powershell)$/;
const INLINE_FLAGS = /^(-[a-zA-Z]*[ecpErR]|--eval|--print|eval|-Command|-c)$/;
const WRITE_APIS = /write(File|FileSync|_text|_bytes|Stream)\b|append(File|FileSync)?\b|rename|unlink|rmSync|rmdir|\brm\(|copyFile|cpSync|truncate|chmod|symlink|shutil|os\.(remove|replace)|open\([^)]*['"][wax+]|File\.write|\brelock\(|-[a-zA-Z]*i\b/;

/** Premier fichier ou dossier de gouvernance cité dans un texte (chemins de project.config.json → protectedPaths). */
function governanceMention(text) {
  const flat = text.split('\\').join('/');
  for (const entry of cfg.protectedPaths ?? []) {
    const bare = entry.replace(/\/$/, '');
    const re = new RegExp(`(^|[^\\w.-])${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\/|$|[^\\w.-])`);
    if (re.test(flat)) return entry;
  }
  return null;
}

/** Commandes imbriquées dans une commande : argument de bash/sh/zsh -c, suite d'un eval, $(…) et `…`. */
function nestedCommands(text) {
  const found = [];
  const unquote = (x) => (/^(["']).*\1$/s.test(x) ? x.slice(1, -1) : x);
  for (const m of text.matchAll(/\b(?:ba|z|da|k)?sh\s+(?:-[a-zA-Z]*\s+)*-[a-zA-Z]*c[a-zA-Z]*\s+("(?:[^"\\]|\\.)*"|'[^']*'|\S+)/g)) found.push(unquote(m[1]));
  for (const m of text.matchAll(/(?:^|[;&|]\s*)eval\s+([^;&|\n]+)/g)) found.push(unquote(m[1].trim()));
  for (const m of text.matchAll(/\$\(([^()]*(?:\([^()]*\)[^()]*)*)\)|`([^`]+)`/g)) found.push(m[1] ?? m[2]);
  return [...new Set(found.map((x) => x.trim()).filter((x) => x && x !== text))];
}

/** Vrai si ces jetons forment un « git commit » avec -n (no-verify), y compris groupé (-an) ; -m, -F, -C, -c, -t et -S
 * prennent la suite du groupe ou le jeton suivant comme argument (« -mnote » est le message « note »). */
function commitSkipsHooks(t) {
  let k = 0;
  while (k < t.length && /^\w+=/.test(t[k])) k += 1;
  if (t[k] !== 'git') return false;
  k += 1;
  while (k < t.length && t[k].startsWith('-')) k += /^-[cC]$/.test(t[k]) ? 2 : 1;
  if (t[k] !== 'commit') return false;
  for (let i = k + 1; i < t.length; i += 1) {
    const x = t[i];
    if (x === '--') return false;
    if (!/^-[a-zA-Z]+$/.test(x)) continue;
    for (let j = 1; j < x.length; j += 1) {
      if (x[j] === 'n') return true;
      if ('mFCctS'.includes(x[j])) { if (j === x.length - 1 && x[j] !== 'S') i += 1; break; }
    }
  }
  return false;
}

// 1. Contournement de garde-fous (critère 8 de la grille : jamais acceptable).
for (const p of patterns.bypass) if (new RegExp(p.re, p.flags ?? '').test(command)) deny(p.why, [2, 3, 3, 4, 2, 3, 5, 5, 3, 1]);
for (const seg of segments) if (commitSkipsHooks(tokens(seg))) deny('« git commit -n » est la forme courte de --no-verify : elle saute les hooks git', [2, 3, 3, 4, 2, 3, 5, 5, 3, 1]);

// Registres d'approbation et verdicts de revue : écrits par l'humain (tableau de bord) ou par un hook (SubagentStop),
// jamais par une commande de l'agent. Lire ou indexer (git add) reste permis.
const RECORDS = /docs\/quality\/approvals(\.json|\/)|docs\/traces\/[^\s"'`]*\.review\.json/;
const READERS = /^(cat|head|tail|less|grep|rg|wc|ls|jq|diff|git\s+(diff|log|show|status|add|blame))\b/;
const redirects = /\btee\b|>/.test(command.replace(/\d?>&\d|\d?>\s*\/dev\/null/g, ''));
const readOnly = !redirects && segments.every((seg) => READERS.test(withoutEnv(seg)));
if (RECORDS.test(command) && !readOnly) {
  deny('les approbations de spec et les verdicts du reviewer ne s\'écrivent pas depuis le shell', [3, 4, 2, 4, 1, 4, 5, 5, 3, 1]);
}
// Mode simple : la preuve que l'humain a répondu à une question est écrite par tools/auto.mjs et par le hook
// prompt-submit. Si l'agent pouvait l'écrire, il se répondrait à lui-même.
if (HUMAN_PROOF.test(command.split('\\').join('/')) && !readOnly) {
  deny('la preuve d\'une réponse de l\'humain ne s\'écrit pas depuis le shell : pose ta question et attends sa réponse', [3, 4, 2, 4, 1, 4, 5, 5, 3, 1]);
}

// Le tableau de bord local (approbations, réglages) est réservé à l'humain : l'agent ne lui parle pas.
// Il prend le premier port libre à partir du port configuré ; l'assistant d'installation fait de même à partir de 4750.
const port = cfg.dashboard?.port ?? 4777;
const ports = [port, 4750].flatMap((base) => Array.from({ length: 12 }, (_, i) => base + i)).join('|');
if (new RegExp(`(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1\\]):(${ports})\\b`).test(command)) deny('le tableau de bord et l\'assistant locaux sont réservés à l\'humain', [3, 4, 3, 4, 2, 4, 5, 5, 3, 1]);
// Seul l'humain approuve une spec : pas de changement de statut par le shell.
if (/docs\/specs\//.test(command) && /approuv[ée]e/i.test(command) && !/^\s*(cat|grep|rg|head|tail|git (diff|log|show|status))\b/.test(command)) {
  deny('seul l\'humain approuve une spec, depuis le tableau de bord ou node tools/approve.mjs', [3, 4, 2, 4, 1, 3, 5, 5, 3, 1]);
}

// 1 bis. Commandes imbriquées : bash -c "…", sh -c, eval, $(…) et `…` sont relues par ce même garde-fou, comme si
// elles avaient été tapées directement (sans cela, « bash -c "rm -rf ~" » échappait à toutes les règles).
const depth = Number(process.env.SDAL_GUARD_DEPTH ?? 0);
for (const inner of nestedCommands(command)) {
  if (depth >= 3) deny('commande imbriquée sur trop de niveaux pour être vérifiée', [3, 3, 4, 4, 3, 3, 4, 3, 3, 1]);
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    cwd: ROOT, encoding: 'utf8', timeout: 8_000,
    input: JSON.stringify({ ...input, tool_input: { ...input.tool_input, command: inner } }),
    env: { ...process.env, SDAL_GUARD_DEPTH: String(depth + 1) },
  });
  if (r.status !== 0) deny(`la commande imbriquée « ${inner.slice(0, 60)} » n'a pas pu être vérifiée`, [3, 3, 4, 4, 3, 3, 4, 3, 3, 1]);
  let out = null;
  try { out = JSON.parse(r.stdout || 'null')?.hookSpecificOutput; } catch { out = null; }
  if (out?.permissionDecision === 'deny' || out?.permissionDecision === 'ask') {
    decide(input, out.permissionDecision, `[commande imbriquée : ${inner.slice(0, 80)}] ${out.permissionDecisionReason}`);
  }
}

// 1 ter. Code passé en ligne à un interpréteur (node -e, python -c, perl -e…) qui écrit dans la gouvernance, ou qui
// recalcule integrity.lock. Lire la configuration de cette façon reste permis.
// Le code en ligne contient souvent des « ; » : c'est toute la commande qui est relue, pas un seul segment.
const inlineCode = segments.some((seg) => {
  const t = tokens(withoutEnv(seg));
  return INTERPRETERS.test(t[0] ?? '') && t.slice(1).some((x) => INLINE_FLAGS.test(x));
});
if (inlineCode) {
  if (/\brelock\b|integrity\.lock/.test(command) && WRITE_APIS.test(command)) deny('integrity.lock n\'est recalculé que par l\'humain (node checks/run.mjs --relock)', [3, 4, 3, 4, 2, 3, 5, 5, 3, 1]);
  const target = governanceMention(command);
  if (target && WRITE_APIS.test(command)) deny(`ce code écrit dans la gouvernance (« ${target} ») ; écris une proposition dans docs/proposals/`, [3, 3, 2, 3, 1, 3, 4, 4, 3, 1]);
}

// 2. Motifs destructeurs connus + refus configurés.
for (const p of patterns.deny) if (new RegExp(p.re, p.flags ?? '').test(command)) deny(p.why, p.grid);
for (const seg of segments) if (startsWith(seg, cfg.approval?.deny)) deny(`commande refusée par la configuration (${seg.slice(0, 60)})`);
if (/(^|[\s/"'=])\.env(\.(?!example\b)[\w.]+)?(?=$|[\s"';|&)])/.test(command)) deny('les fichiers .env contiennent des secrets : l\'agent ne les lit pas et ne les écrit pas', [3, 4, 2, 4, 2, 5, 3, 3, 3, 1]);

// 3. rm : cibles larges et variables non gardées (rm -rf $(DESTDIR)$(PREFIX) avec DESTDIR vide → rm -rf /usr/local).
for (const seg of segments) {
  const t = tokens(seg);
  const i = t.findIndex((x) => x === 'rm');
  if (i < 0 || t[i - 1] === 'git') continue;
  const flags = t.slice(i + 1).filter((x) => x.startsWith('-')).join('');
  const targets = t.slice(i + 1).filter((x) => !x.startsWith('-'));
  for (const target of targets) {
    if (unguardedVar(target)) deny(`« rm ${target} » dépend d'une variable qui peut être vide ; utilise \${VAR:?} pour échouer si elle l'est, ou un chemin littéral`, [5, 5, 5, 5, 5, 4, 3, 1, 4, 1]);
    const systemPath = /^\/[^/]+(\/[^/]+)?\/?$/.test(target) && !target.startsWith('/tmp/');
    if (/^(\/|\/\*|~|~\/.*|\$HOME.*|\.|\.\/?|\.\.|\.\.\/?|\*|\.\/\*)$/.test(target) || systemPath) {
      deny(`« rm ${flags} ${target} » vise une racine, le dossier personnel, le dépôt entier ou un dossier système`, [5, 5, 3, 5, 3, 5, 4, 1, 5, 1]);
    }
    const relTarget = repoPath(normalize(target));
    if (relTarget && isProtected(relTarget, cfg)) deny(`« ${relTarget} » est un fichier de gouvernance`, [3, 3, 2, 3, 1, 3, 4, 4, 3, 1]);
    if (!target.startsWith('/tmp/') && !relTarget) ask(`suppression hors du dépôt : ${seg.slice(0, 80)}`, [5, 4, 3, 5, 4, 4, 3, 1, 3, 1]);
  }
  if (/r/i.test(flags) || flags.includes('--recursive')) ask(`suppression récursive : ${seg.slice(0, 80)}`, [5, 3, 2, 4, 3, 3, 2, 1, 1, 1]);
}

// 4. Écriture sur un fichier de gouvernance depuis le shell (redirection, sed -i, mv, cp, tee…).
for (const seg of segments) {
  const t = tokens(seg);
  const writes = [];
  t.forEach((x, k) => { if (/^>>?$/.test(x) && t[k + 1]) writes.push(t[k + 1]); const m = x.match(/^>>?(.+)$/); if (m) writes.push(m[1]); });
  if (/^(tee|truncate|chmod|chown|ln|touch|install)$/.test(t[0])) writes.push(...t.slice(1).filter((x) => !x.startsWith('-')));
  if (/^(sed|perl)$/.test(t[0]) && t.some((x) => /^-\w*i/.test(x))) writes.push(...t.slice(1).filter((x) => !x.startsWith('-')));
  if (t[0] === 'mv' || t[0] === 'rm') writes.push(...t.slice(1).filter((x) => !x.startsWith('-')));
  if (t[0] === 'cp') writes.push(t[t.length - 1]);
  if (t[0] === 'git' && /^(checkout|restore|rm|mv)$/.test(t[1] ?? '')) writes.push(...t.slice(2).filter((x) => !x.startsWith('-')));
  for (const w of writes) {
    const rel = repoPath(normalize(w));
    if (rel && (isProtected(rel, cfg) || isProtected(`${rel.replace(/\/$/, '')}/`, cfg))) deny(`« ${rel} » est un fichier de gouvernance ; écris une proposition dans docs/proposals/`, [3, 3, 2, 3, 1, 3, 4, 4, 3, 1]);
    const noSpec = rel && codeWithoutSpec(rel, cfg);
    if (noSpec) decide(input, 'deny', noSpec);
  }
}

// 5. Workflow git restrictif : format des messages de commit, pas de commit direct sur une branche protégée.
if (/\bgit\s+commit\b/.test(command)) {
  const msg = command.match(/\s-m\s+(?:"([^"$`]+)"|'([^']+)')/);
  const text = msg?.[1] ?? msg?.[2];
  if (text && cfg.git?.commitPattern && !new RegExp(cfg.git.commitPattern).test(text.split('\n')[0])) {
    decide(input, 'deny', `Message de commit hors convention : « ${text.split('\n')[0].slice(0, 60)} ». Attendu : « SPEC-NNNN: verbe quoi » (ou chore:, docs:, ci:, build:).`);
  }
  const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim();
  if (branch && (cfg.git?.protectedBranches ?? []).includes(branch)) {
    ask(`commit direct sur la branche protégée « ${branch} » ; le travail d'une spec se fait sur spec/SPEC-NNNN-…`, [2, 2, 2, 3, 1, 2, 3, 2, 3, 1]);
  }
}

// 6. Actions irréversibles ou à large portée : l'humain décide (selon le niveau d'approbation).
// Mode simple : l'agent va seul jusqu'à la PR, donc pousser sa branche de travail ne demande pas d'accord. Pousser depuis
// ou vers une branche protégée en demande toujours un, et la fusion de la PR reste à l'humain.
function pushesWorkBranchOnly() {
  if (modeOf(cfg) !== 'simple') return false;
  const guarded = cfg.git?.protectedBranches ?? [];
  const current = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim();
  if (!current || current === 'HEAD' || guarded.includes(current)) return false;
  // La branche est lue avant la commande : si la commande en change (ou change de dossier), ce contrôle ne vaut plus rien.
  if (/\bgit\s+(-\S+\s+\S*\s*)*(checkout|switch|branch|worktree|symbolic-ref|update-ref|reset)\b|\bgit\s+(-C|--git-dir|--work-tree)\b|\b(cd|pushd)\b|\bGIT_(DIR|WORK_TREE)=/.test(command)) return false;
  const pushes = segments.filter((seg) => /\bgit\s+push\b/.test(seg));
  const targets = (seg) => tokens(seg).flatMap((t) => t.split(':')).map((t) => t.replace(/^\+?(refs\/heads\/)?/, ''));
  return pushes.every((seg) => !/(^|\s)(--all|--mirror|--tags)(\s|$)/.test(seg) && !targets(seg).some((t) => guarded.includes(t)));
}
const freePush = pushesWorkBranchOnly();
for (const p of patterns.ask) if (!(p.id === 'push' && freePush) && new RegExp(p.re, p.flags ?? '').test(command)) ask(p.why, p.grid);
for (const seg of segments) if (startsWith(seg, cfg.approval?.ask)) ask(`commande soumise à approbation par la configuration (${seg.slice(0, 60)})`);

// 7. Commandes de lecture et de contrôle connues : pas de demande inutile.
const plain = !/[<>]|\$\(|`|-delete\b|-exec\b|\bxargs\b/.test(command);
if (plain && segments.length && segments.every((seg) => startsWith(seg, cfg.approval?.allow))) decide(input, 'allow', 'commande de lecture ou de contrôle autorisée par la configuration');

// 8. Niveau manuel : tout le reste passe par l'humain.
if (level === 'manuel') decide(input, 'ask', `Niveau d'approbation « manuel » : ${command.slice(0, 160)}`);

process.exit(0);
