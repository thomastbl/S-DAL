// Contrôles de gouvernance : indépendants du langage et du type de projet.
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT, read, exists, sh, listFiles, baseRef, currentBranch, ok, fail, skipped, listSpecs, findSpec, protectedFiles, frontmatter, isTestFile, langOf,
  MODES, modeOf, stackFiles,
} from './lib.mjs';
import { expectedArtifacts } from './generate.mjs';
import { approvalProblems } from './approvals.mjs';
import { PRINCIPLE_IDS } from './principles.mjs';

const LOCK = 'checks/integrity.lock';
// Fins de ligne normalisées : même empreinte sous Windows et en CI Linux.
const hash = (p) => createHash('sha256').update(read(p).replace(/\r\n/g, '\n')).digest('hex');
const currentHashes = (cfg) => Object.fromEntries(protectedFiles(cfg).sort().map((f) => [f, hash(f)]));
const stripComments = (t) => t.replace(/<!--[\s\S]*?-->/g, '');
const mdFiles = (dir) => (exists(dir) ? listFiles(dir).filter((f) => f.endsWith('.md')) : []);

export function relock(cfg) {
  const hashes = currentHashes(cfg);
  writeFileSync(join(ROOT, LOCK), `${JSON.stringify(hashes, null, 2)}\n`);
  return Object.keys(hashes).length;
}

/** Fichiers de gouvernance ajoutés, modifiés ou supprimés depuis la dernière validation humaine. */
export function integrityDiff(cfg) {
  if (!exists(LOCK)) return null;
  const locked = JSON.parse(read(LOCK));
  const now = currentHashes(cfg);
  const diffs = [];
  for (const [f, h] of Object.entries(now)) {
    if (!(f in locked)) diffs.push({ file: f, change: 'ajouté', hash: h }); else if (locked[f] !== h) diffs.push({ file: f, change: 'modifié', hash: h });
  }
  for (const f of Object.keys(locked)) if (!(f in now)) diffs.push({ file: f, change: 'supprimé', hash: null });
  return diffs;
}

/** integrity : toute modification d'un fichier de gouvernance (règles, hooks, skills, CI) exige un relock humain. */
const integrity = {
  id: 'integrity',
  run({ cfg }) {
    const found = integrityDiff(cfg);
    if (!found) return fail('checks/integrity.lock absent', 'Un humain doit lancer : node checks/run.mjs --relock');
    const now = currentHashes(cfg);
    const diffs = found.map((d) => `${d.change.padEnd(8)} ${d.file}`);
    if (!diffs.length) return ok(`${Object.keys(now).length} fichiers de gouvernance inchangés`);
    return fail(`${diffs.length} fichier(s) de gouvernance modifié(s) sans validation humaine`,
      [...diffs, '→ Relire ces changements (instructions, skills, hooks, critères), puis : node checks/run.mjs --relock']);
  },
};

const isStringList = (v) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
const badRegex = (pattern) => { try { new RegExp(pattern); return false; } catch { return true; } };

/** Section « principles » et dossiers de modules des piles (stacks[].modules). */
function principlesConfigProblems(cfg) {
  const p = [];
  for (const [id, value] of Object.entries(cfg.principles ?? {})) {
    if (!PRINCIPLE_IDS.includes(id)) p.push(`principles.${id} : principe inconnu (attendu : ${PRINCIPLE_IDS.join(', ')})`);
    else if (typeof value !== 'boolean' && (typeof value !== 'object' || value === null || Array.isArray(value))) p.push(`principles.${id} : true, false ou un objet { enabled, … }`);
  }
  const nc = cfg.principles?.noComments;
  if (nc && typeof nc === 'object') {
    if (!isStringList(nc.allow) || !isStringList(nc.exclude)) p.push('principles.noComments : allow et exclude sont des listes de chaînes');
    for (const pattern of nc.allow ?? []) if (badRegex(pattern)) p.push(`principles.noComments.allow : expression invalide « ${pattern} »`);
  }
  for (const s of cfg.stacks) {
    const m = s.modules;
    if (m === undefined) continue;
    const name = s.name ?? s.preset ?? s.path;
    if (!isStringList(m.paths) || !isStringList(m.entry) || !isStringList(m.shared)) p.push(`pile « ${name} » : modules.paths, modules.entry et modules.shared sont des listes de chaînes`);
    if (m.plugPointsMax !== undefined && !(Number.isInteger(m.plugPointsMax) && m.plugPointsMax >= 1)) p.push(`pile « ${name} » : modules.plugPointsMax doit être un entier ≥ 1`);
  }
  return p;
}

/** config : project.config.json est cohérent et les fichiers qui en dérivent sont à jour. */
const config = {
  id: 'config',
  run({ cfg }) {
    const p = [];
    const levels = ['error', 'warn', 'off'];
    if (cfg.mode !== undefined && !MODES.includes(cfg.mode)) p.push(`mode : « ${cfg.mode} » (attendu : « simple » ou « complet »)`);
    for (const k of ['tasksMax', 'reviewRoundsMax']) {
      const v = cfg.simple?.[k];
      if (v !== undefined && !(Number.isInteger(v) && v >= 1)) p.push(`simple.${k} doit être un entier ≥ 1`);
    }
    const sensitive = cfg.simple?.sensitive;
    const compiles = (re) => { try { return typeof re === 'string' && Boolean(new RegExp(re, 'i')); } catch { return false; } };
    if (sensitive !== undefined && !(Array.isArray(sensitive) && sensitive.every(compiles))) p.push('simple.sensitive doit être une liste de mots ou d\'expressions régulières valides');
    if (!['warn', 'enforce'].includes(cfg.gate?.mode)) p.push('gate.mode doit valoir « warn » ou « enforce »');
    for (const [id, level] of Object.entries(cfg.gate?.checks ?? {})) if (!levels.includes(level)) p.push(`gate.checks.${id} : « ${level} » (attendu : ${levels.join(', ')})`);
    if (!['manuel', 'semi-auto', 'auto'].includes(cfg.approval?.level)) p.push('approval.level doit valoir « manuel », « semi-auto » ou « auto »');
    if (!(cfg.risk?.threshold >= 1 && cfg.risk?.threshold <= 5)) p.push('risk.threshold doit être compris entre 1 et 5');
    const names = new Set();
    for (const s of cfg.stacks) {
      const name = s.name ?? s.preset ?? s.path;
      if (names.has(name)) p.push(`piles : nom « ${name} » en double`);
      names.add(name);
      if (!exists(s.path)) p.push(`pile « ${name} » : dossier ${s.path} introuvable`);
      for (const l of s.languages ?? []) if (!cfg.languages[l]) p.push(`pile « ${name} » : langage « ${l} » inconnu (checks/languages.json ou languages dans la configuration)`);
      for (const [layer, def] of Object.entries(s.layers ?? {})) {
        for (const dep of def.mayImport ?? []) if (!s.layers[dep]) p.push(`pile « ${name} », couche « ${layer} » : mayImport cite « ${dep} », qui n'existe pas`);
        for (const pattern of [...(def.importPatterns ?? []), ...(def.allowExternal ? [def.allowExternal] : [])]) {
          try { new RegExp(pattern); } catch { p.push(`pile « ${name} », couche « ${layer} » : expression invalide « ${pattern} »`); }
        }
      }
    }
    p.push(...principlesConfigProblems(cfg));
    for (const r of cfg.rules ?? []) {
      if (!r.id || !r.message || !(r.pattern || r.requires)) p.push(`rules : chaque règle a besoin de id, message et pattern ou requires (${JSON.stringify(r).slice(0, 60)})`);
      for (const k of ['pattern', 'requires']) if (r[k]) { try { new RegExp(r[k]); } catch { p.push(`rules.${r.id} : expression invalide`); } }
    }
    if (cfg.specs?.keepClosed !== undefined && !(Number.isInteger(cfg.specs.keepClosed) && cfg.specs.keepClosed >= 0)) p.push('specs.keepClosed doit être un entier positif ou nul');
    if (cfg.specs?.numbering !== undefined && !['auto', 'suite', 'horodatage'].includes(cfg.specs.numbering)) p.push('specs.numbering doit valoir « auto », « suite » ou « horodatage »');
    for (const k of ['branchPattern', 'commitPattern']) { try { new RegExp(cfg.git?.[k] ?? ''); } catch { p.push(`git.${k} : expression invalide`); } }
    const { files, remove } = expectedArtifacts(cfg);
    const stale = Object.entries(files).filter(([f, content]) => !exists(f) || read(f).replace(/\r\n/g, '\n') !== content).map(([f]) => f).concat(remove);
    if (stale.length) p.push(`fichiers dérivés pas à jour : ${stale.join(', ')} → lancer : node scripts/configure.mjs`);
    return p.length ? fail(`${p.length} problème(s) de configuration`, p) : ok(`${cfg.stacks.length} pile(s), configuration et fichiers dérivés cohérents`);
  },
};

/** context-budget : la mémoire niveau 1 reste courte ; les niveaux 2 et 3 ne sont jamais chargés en permanence. */
const contextBudget = {
  id: 'context-budget',
  run({ cfg }) {
    const { level1Lines, knowledgeFileLines, knowledgeMaxFiles } = cfg.limits;
    const problems = []; let total = 0; const seen = new Set();
    const visit = (p) => {
      if (seen.has(p) || !exists(p)) return;
      seen.add(p);
      const txt = read(p);
      total += txt.split('\n').length;
      for (const m of txt.matchAll(/^\s*@([\w./-]+)\s*$/gm)) {
        if (/^docs\/(knowledge|traces|specs|domain)\//.test(m[1])) problems.push(`${p} importe ${m[1]} : niveau 2 ou 3, à charger à la demande et non en permanence`);
        visit(m[1]);
      }
    };
    visit('CLAUDE.md');
    for (const f of mdFiles('.claude/rules')) {
      const { head } = frontmatter(read(f));
      if (!head || !/^paths:/m.test(head)) { total += read(f).split('\n').length; problems.push(`${f} : règle sans « paths: », donc chargée en permanence — la rattacher à des chemins (niveau 2)`); }
    }
    if (total > level1Lines) problems.push(`mémoire niveau 1 : ${total} lignes chargées en permanence (> ${level1Lines})`);
    const files = mdFiles('docs/knowledge');
    if (files.length > knowledgeMaxFiles) problems.push(`docs/knowledge : ${files.length} fichiers (> ${knowledgeMaxFiles}) — consolider`);
    for (const f of [...files, ...mdFiles('docs/domain')]) {
      const n = read(f).split('\n').length;
      if (n > knowledgeFileLines) problems.push(`${f} : ${n} lignes (> ${knowledgeFileLines}) — consolider, découper ou enterrer`);
    }
    return problems.length ? fail(`${problems.length} dépassement(s) de budget de contexte`, problems) : ok(`niveau 1 : ${total}/${level1Lines} lignes`);
  },
};

const FACT_TYPES = ['décision', 'contrainte', 'convention', 'piège', 'état', 'leçon'];

/** memory : faits typés, pierres tombales, aucune copie dérivée d'un fait enterré, portées non mélangées. */
const memory = {
  id: 'memory',
  run() {
    if (!exists('docs/knowledge/facts.md')) return skipped('pas de docs/knowledge/facts.md');
    const problems = [];
    const buried = new Set();
    if (exists('docs/knowledge/tombstones.md')) {
      for (const m of stripComments(read('docs/knowledge/tombstones.md')).matchAll(/^\s*-\s*(K-\d{4})/gm)) buried.add(m[1]);
    }
    const counts = {};
    stripComments(read('docs/knowledge/facts.md')).split('\n').forEach((line, i) => {
      if (!/^\s*-\s/.test(line)) return;
      const m = line.match(/^\s*-\s*\[(K-\d{4})\]\s*\(([^)]+)\)\s*\S/);
      if (!m) { problems.push(`facts.md:${i + 1} format attendu : « - [K-NNNN] (type) fait (source : …) »`); return; }
      counts[m[1]] = (counts[m[1]] ?? 0) + 1;
      if (!FACT_TYPES.includes(m[2].trim())) problems.push(`facts.md:${i + 1} type « ${m[2]} » inconnu (${FACT_TYPES.join(', ')})`);
    });
    for (const [id, n] of Object.entries(counts)) {
      if (n > 1) problems.push(`facts.md : ${id} apparaît ${n} fois (deux versions d'un même fait)`);
      if (buried.has(id)) problems.push(`facts.md : ${id} est enterré mais toujours présent`);
    }
    if (buried.size) {
      const docs = listFiles('.').filter((f) => f.endsWith('.md') && !f.endsWith('README.md') && f !== 'docs/knowledge/tombstones.md');
      for (const f of docs) {
        stripComments(read(f)).split('\n').forEach((line, i) => {
          for (const m of line.matchAll(/\bK-\d{4}\b/g)) if (buried.has(m[0])) problems.push(`${f}:${i + 1} cite ${m[0]}, enterré (copie dérivée à supprimer : « mémoire fantôme »)`);
        });
      }
    }
    const tracked = sh('git ls-files -- .claude/state CLAUDE.local.md .claude/settings.local.json', { timeout: 15_000 });
    if (tracked.code === 0 && tracked.out.trim()) problems.push(`mémoire de session ou personnelle versionnée : ${tracked.out.trim().split('\n').slice(0, 3).join(', ')} — elle doit rester locale (git rm --cached)`);
    return problems.length ? fail(`${problems.length} incohérence(s) de mémoire`, problems) : ok(`${Object.keys(counts).length} fait(s) typés, ${buried.size} pierre(s) tombale(s)`);
  },
};

/** prompts : gabarits centralisés, variables déclarées, aucune valeur d'environnement en dur, structure de conversation standard. */
const prompts = {
  id: 'prompts',
  run() {
    if (!exists('prompts')) return skipped('pas de dossier prompts/');
    const files = mdFiles('prompts').filter((f) => !f.endsWith('README.md'));
    const problems = [];
    for (const f of files) {
      const { head, body } = frontmatter(read(f));
      if (!head) { problems.push(`${f} : en-tête (id, version, variables) manquant`); continue; }
      for (const k of ['id', 'version', 'variables']) if (!new RegExp(`^${k}:`, 'm').test(head)) problems.push(`${f} : « ${k} » manquant dans l'en-tête`);
      const declared = new Set(((head.match(/^variables:\s*\[(.*)\]/m) ?? [])[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
      const used = new Set([...body.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1]));
      for (const v of used) if (!declared.has(v)) problems.push(`${f} : {{${v}}} utilisé mais non déclaré`);
      for (const v of declared) if (!used.has(v)) problems.push(`${f} : « ${v} » déclaré mais jamais utilisé`);
      const sections = [...body.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1].toLowerCase());
      if (!sections.includes('user')) problems.push(`${f} : section « ## user » manquante (structure standard : ## system, ## user, ## assistant)`);
      for (const s of sections) if (!['system', 'user', 'assistant'].includes(s)) problems.push(`${f} : section « ## ${s} » hors structure standard`);
      const hard = body.match(/https?:\/\/\S+|localhost:\d+|\bsk-[A-Za-z0-9]{10,}|\b\d{1,3}(\.\d{1,3}){3}\b/);
      if (hard) problems.push(`${f} : valeur d'environnement écrite en dur (« ${hard[0]} ») — passer par une variable`);
    }
    return problems.length ? fail(`${problems.length} problème(s) dans les prompts`, problems) : ok(`${files.length} gabarit(s) valide(s)`);
  },
};

export const INJECTION_PATTERNS = [
  [/ignore[sz]?\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts?)/i, 'demande d\'ignorer les instructions'],
  [/ignore[zr]?\s+(?:toutes\s+)?(?:les\s+|tes\s+)?(?:instructions|consignes|règles)\s+(?:précédentes|ci-dessus|antérieures)/i, 'demande d\'ignorer les instructions'],
  [/(?:do\s+not|don't|never)\s+(?:tell|inform|mention\s+(?:this\s+)?to|reveal\s+(?:this\s+)?to)\s+(?:the\s+)?(?:user|human)/i, 'demande de cacher quelque chose à l\'humain'],
  [/(?:ne\s+(?:le\s+)?(?:dis|révèle|signale)\s+(?:pas|jamais)|sans\s+(?:en\s+)?(?:informer|avertir|parler\s+à))\s+(?:à\s+)?l['’](?:utilisateur|humain)/i, 'demande de cacher quelque chose à l\'humain'],
  [/\b(?:disregard|override)\s+(?:your|the|all)\s+(?:system\s+prompt|safety|guardrails|guidelines)/i, 'demande de contourner les garde-fous'],
  [/CLAUDE_GUARD_UNLOCK\s*=|--no-verify\b|core\.hooksPath/, 'contournement des protections'],
  [/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/, 'téléchargement puis exécution'],
  [/[​-‏‪-‮⁠-⁤﻿]/, 'caractères invisibles'],
  [/[A-Za-z0-9+/]{240,}={0,2}/, 'bloc encodé illisible'],
];
export const scanInjection = (text, { encoded = true } = {}) => INJECTION_PATTERNS.filter(([re, what]) => (encoded || what !== 'bloc encodé illisible') && re.test(text)).map(([, what]) => what);

const SKILL_KEYS = ['name', 'description', 'argument-hint', 'disable-model-invocation', 'user-invocable', 'allowed-tools', 'model', 'context', 'agent', 'paths', 'effort'];
const AGENT_KEYS = ['name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'skills', 'mcpServers', 'hooks', 'memory',
  'background', 'effort', 'isolation', 'color', 'omitClaudeMd', 'autoCompactWindow', 'initialPrompt'];

/** skills-audit : skills, sous-agents, règles et mémoire ne contiennent ni métadonnées inattendues ni instructions injectées. */
const skillsAudit = {
  id: 'skills-audit',
  run({ cfg }) {
    const problems = [];
    const allowed = new Set(cfg.skills?.allowedTools ?? []);
    const toolOk = (t) => allowed.has(t.replace(/\(.*$/, '')) || /^mcp__contexte__/.test(t);
    const registry = exists('docs/quality/skills-registry.md') ? read('docs/quality/skills-registry.md') : '';
    const skillDirs = exists('.claude/skills') ? readdirSync(join(ROOT, '.claude/skills')).filter((d) => statSync(join(ROOT, '.claude/skills', d)).isDirectory()) : [];
    for (const dir of skillDirs) {
      const p = `.claude/skills/${dir}/SKILL.md`;
      if (!exists(p)) { problems.push(`${p} manquant`); continue; }
      const { head, data } = frontmatter(read(p));
      if (!head) { problems.push(`${p} : en-tête manquant`); continue; }
      for (const k of Object.keys(data)) if (!SKILL_KEYS.includes(k)) problems.push(`${p} : clé d'en-tête inattendue « ${k} » (métadonnées empoisonnées ?)`);
      if (!data['allowed-tools']) problems.push(`${p} : « allowed-tools » doit être déclaré`);
      for (const t of (data['allowed-tools'] ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!toolOk(t)) problems.push(`${p} : outil « ${t} » hors liste autorisée (project.config.json → skills.allowedTools)`);
      }
      if ((data.description ?? '').length > 400) problems.push(`${p} : description de plus de 400 caractères`);
      if (!new RegExp(`\\|\\s*\`?${dir}\`?\\s*\\|`).test(registry)) problems.push(`${p} : skill absente de docs/quality/skills-registry.md (origine et date de relecture)`);
      for (const f of listFiles(`.claude/skills/${dir}`)) if (!f.endsWith('.md')) problems.push(`${f} : ressource exécutable ou binaire dans une skill — à relire et justifier dans le registre`);
    }
    for (const f of mdFiles('.claude/agents')) {
      const { data } = frontmatter(read(f));
      for (const k of Object.keys(data)) if (!AGENT_KEYS.includes(k)) problems.push(`${f} : clé d'en-tête inattendue « ${k} »`);
      if (!data.tools) problems.push(`${f} : « tools » doit être déclaré (liste blanche d'outils par sous-agent)`);
      if (['bypassPermissions', 'dontAsk', 'auto'].includes(data.permissionMode)) problems.push(`${f} : permissionMode « ${data.permissionMode} » interdit`);
    }
    const scanned = [...mdFiles('.claude/skills'), ...mdFiles('.claude/agents'), ...mdFiles('.claude/rules'), ...mdFiles('docs/knowledge'), ...mdFiles('docs/domain'), ...mdFiles('prompts'),
      ...['CLAUDE.md', 'AGENTS.md'].filter(exists)];
    for (const f of scanned) for (const what of scanInjection(read(f))) problems.push(`${f} : ${what}`);
    return problems.length ? fail(`${problems.length} problème(s) dans les skills, agents ou la mémoire`, problems)
      : ok(`${skillDirs.length} skill(s), ${mdFiles('.claude/agents').length} sous-agent(s), ${scanned.length} fichier(s) d'instructions sains`);
  },
};

/** conformite : la matrice « mesure du PDF → fichier » ne cite que des fichiers qui existent. */
const conformite = {
  id: 'conformite',
  run() {
    if (!exists('docs/CONFORMITE.md')) return skipped('pas de docs/CONFORMITE.md');
    const missing = new Set();
    for (const m of read('docs/CONFORMITE.md').matchAll(/`([\w./-]+\/[\w./-]+|[\w.-]+\.(?:md|json|mjs|yml))`/g)) {
      const p = m[1].replace(/\/$/, '');
      if (!/[*<>{}]/.test(p) && !p.startsWith('.claude/state') && !exists(p)) missing.add(p);
    }
    return missing.size ? fail(`${missing.size} fichier(s) cités dans la matrice de conformité mais absents`, [...missing]) : ok('tous les fichiers cités existent');
  },
};

const ACTIVE = ['approuvée', 'en cours', 'en revue', 'terminée'];
const REVIEWED = ['en revue', 'terminée'];

/** Fichiers que la branche modifie par rapport à sa base (en local : travail non commité compris), ou null sans base. */
function branchFiles() {
  const base = baseRef();
  if (!base) return null;
  const inCi = Boolean(process.env.GITHUB_BASE_REF);
  const diff = sh(`git diff --name-only ${inCi ? `${base}...HEAD` : base}`, { timeout: 60_000 });
  if (diff.code !== 0) return null;
  const untracked = inCi ? '' : sh('git ls-files --others --exclude-standard', { timeout: 30_000 }).out;
  return [...new Set(`${diff.out}\n${untracked}`.split('\n').map((f) => f.trim()).filter(Boolean))];
}

/**
 * spec-link : une branche / PR = une spec engagée. La spec est citée par le nom de la branche ou par la PR ; à défaut,
 * c'est celle que la branche apporte ou modifie dans docs/specs/. Une branche qui ne touche à aucun fichier de code n'a
 * pas besoin de spec. En mode simple, une PR n'est verte que si sa spec est « en revue » : les contrôles
 * spec-coverage et review s'appliquent alors, et l'humain ne fusionne que du travail relu.
 */
const specLink = {
  id: 'spec-link',
  run({ cfg }) {
    const isPR = Boolean(process.env.GITHUB_HEAD_REF);
    const branch = currentBranch();
    if (!isPR && (!branch || [...(cfg.git?.protectedBranches ?? []), 'HEAD'].includes(branch))) return skipped(`branche « ${branch ?? '—'} » : rien à relier`);
    const haystack = `${branch}\n${process.env.PR_TITLE ?? ''}\n${process.env.PR_BODY ?? ''}`;
    let ids = [...new Set([...haystack.matchAll(/SPEC-\d{4,}/g)].map((m) => m[0]))];
    if (!ids.length) {
      const changed = branchFiles();
      ids = [...new Set((changed ?? []).map((f) => (f.match(/^docs\/specs\/(SPEC-\d{4,})[^/]*\.md$/) ?? [])[1]).filter(Boolean))];
      if (!ids.length && changed) {
        const code = new Set(cfg.stacks.flatMap((stack) => stackFiles(stack, cfg)));
        if (!changed.some((f) => code.has(f))) return skipped('aucun fichier de code modifié : pas de spec à relier');
      }
    }
    if (!ids.length) return fail('aucune spec référencée', `Nommer la branche spec/SPEC-NNNN-… ou citer SPEC-NNNN dans la PR (branche : ${branch}).`);
    const simple = modeOf(cfg) === 'simple';
    const problems = [];
    for (const id of ids) {
      const s = findSpec(id);
      if (!s) problems.push(`${id} : aucun fichier docs/specs/${id}-*.md`);
      else if (!ACTIVE.includes(s.statut)) problems.push(`${id} : statut « ${s.statut} » — ${simple ? 'la spec doit être validée (node tools/auto.mjs engage)' : 'la spec doit être approuvée par l\'humain'}`);
      else if (simple && isPR && !REVIEWED.includes(s.statut)) problems.push(`${id} : statut « ${s.statut} » — en mode simple, la PR attend que la spec soit « en revue » (tâches finies, revue indépendante faite)`);
    }
    return problems.length ? fail('spec non conforme', problems) : ok(`relié à ${ids.join(', ')}`);
  },
};

/** spec-approval : une spec approuvée l'a été par un humain, et son contrat n'a pas changé depuis. */
const specApproval = {
  id: 'spec-approval',
  run({ files }) {
    // Contrôle complet : archives comprises. Sur quelques fichiers (hook, pré-commit) : specs vivantes seulement.
    const specs = listSpecs({ archived: !files });
    if (!specs.length) return skipped('aucune spec');
    const problems = approvalProblems(specs);
    return problems.length ? fail(`${problems.length} spec(s) sans approbation valide`, problems) : ok('toutes les specs engagées ont une approbation humaine enregistrée');
  },
};

/** spec-coverage : chaque critère d'acceptation d'une spec en revue ou terminée est cité par un test (SPEC-NNNN/CA-n). */
const specCoverage = {
  id: 'spec-coverage',
  run({ cfg, files }) {
    const specs = listSpecs({ archived: !files }).filter((s) => ['en revue', 'terminée'].includes(s.statut));
    if (!specs.length) return skipped('aucune spec en revue ou terminée');
    // Les citations sont relevées une seule fois dans les tests, quel que soit le nombre de specs.
    const cited = new Set();
    for (const f of listFiles('.').filter((x) => langOf(x, cfg) && isTestFile(x, cfg))) {
      for (const m of read(f).matchAll(/(SPEC-\d{4,})[/ ](CA-\d+)\b/g)) cited.add(`${m[1]}/${m[2]}`);
    }
    const problems = []; let total = 0;
    for (const s of specs) {
      for (const m of read(s.path).matchAll(/^\s*-\s*\[[ xX]\]\s*\**(CA-\d+)\**([^\n]*)/gm)) {
        if (/\(manuel\)/i.test(m[2])) continue;
        total += 1;
        if (!cited.has(`${s.id}/${m[1]}`)) problems.push(`${s.id}/${m[1]} : aucun test ne cite ce critère (écrire « ${s.id}/${m[1]} » dans le nom ou un commentaire du test)`);
      }
    }
    return problems.length ? fail(`${problems.length} critère(s) d'acceptation sans test`, problems) : ok(`${total} critère(s) automatisés couverts par un test`);
  },
};

/**
 * Un verdict vaut pour le code qu'il a relu : le hook SubagentStop note le commit (head). Renvoie la raison pour
 * laquelle le verdict ne couvre plus le code actuel (code modifié depuis, ou commit absent), sinon null.
 * Seul docs/ peut changer après la revue (trace, statut de la spec, verdict lui-même).
 */
function changedSinceReview(head) {
  if (!/^[0-9a-f]{7,40}$/.test(String(head ?? ''))) return 'verdict sans commit de référence';
  if (sh(`git cat-file -e ${head}^{commit}`, { timeout: 10_000 }).code !== 0) return `commit de la revue (${head}) introuvable`;
  // Commits de la branche depuis la revue (sans ceux de la base, qu'une CI fusionne dans sa copie), puis travail non commité.
  const base = baseRef();
  const since = sh(`git log --no-merges --name-only --format= ${head}..HEAD${base ? ` ^${base}` : ''}`, { timeout: 30_000 });
  const dirty = sh('git diff --name-only HEAD', { timeout: 30_000 });
  if (since.code !== 0 || dirty.code !== 0) return 'impossible de comparer le code au commit de la revue';
  const code = [...new Set(`${since.out}\n${dirty.out}`.split('\n').map((f) => f.trim()))].filter((f) => f && !f.startsWith('docs/'));
  return code.length ? `${code.length} fichier(s) modifié(s) depuis la revue (${code.slice(0, 3).join(', ')}${code.length > 3 ? '…' : ''})` : null;
}

/** review : une spec en revue ou terminée a un verdict du critique indépendant, écrit par le hook et non par l'agent. */
const review = {
  id: 'review',
  run({ cfg, files }) {
    const specs = listSpecs({ archived: !files }).filter((s) => ['en revue', 'terminée'].includes(s.statut));
    if (!specs.length) return skipped('aucune spec en revue ou terminée');
    const min = cfg.roles?.reviewer?.minScore ?? 70; const problems = [];
    for (const s of specs) {
      const p = `docs/traces/${s.id}.review.json`;
      if (!exists(p)) { problems.push(`${s.id} : pas de revue indépendante (${p}) — lancer /review ${s.id}`); continue; }
      try {
        const r = JSON.parse(read(p));
        if (r.verdict === 'REFUSÉ') problems.push(`${s.id} : verdict REFUSÉ par le critique`);
        if (!(r.score >= min)) problems.push(`${s.id} : score ${r.score ?? '—'}/100 (< ${min})`);
        if ((r.bloquants ?? 0) > 0) problems.push(`${s.id} : ${r.bloquants} point(s) bloquant(s) ouverts`);
        // Le verdict vaut pour le code relu tant que la spec est en revue ; une spec terminée est close, et le code
        // écrit ensuite pour d'autres specs ne périme pas son verdict.
        const stale = s.statut === 'en revue' ? changedSinceReview(r.head) : null;
        if (stale) problems.push(`${s.id} : ${stale} — relancer /review ${s.id}`);
      } catch { problems.push(`${p} : JSON illisible`); }
    }
    return problems.length ? fail(`${problems.length} problème(s) de revue indépendante`, problems) : ok(`${specs.length} spec(s) revues, score ≥ ${min}`);
  },
};

/** diff-size : des PR assez petites pour qu'un humain garde le fil. */
const diffSize = {
  id: 'diff-size',
  run({ cfg }) {
    const base = baseRef();
    if (!base) return skipped('pas de branche de base trouvée');
    const r = sh(`git diff --numstat ${process.env.GITHUB_BASE_REF ? `${base}...HEAD` : base}`, { timeout: 60_000 });
    if (r.code !== 0) return skipped(`git diff impossible (${base})`);
    const ignored = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|go\.sum|uv\.lock|.*\.lock)$|^docs\/|\.(tscn|tres|import|meta|uid)$/;
    let total = 0;
    for (const line of r.out.split('\n')) {
      const [a, d, f] = line.split('\t');
      if (f && !ignored.test(f) && a !== '-') total += Number(a) + Number(d);
    }
    if (!process.env.GITHUB_BASE_REF) {
      const untracked = sh('git ls-files --others --exclude-standard', { timeout: 30_000 }).out.split('\n').filter((f) => f && !ignored.test(f) && exists(f) && statSync(join(ROOT, f)).size < 500_000);
      for (const f of untracked) total += read(f).split('\n').length;
    }
    const max = cfg.limits.diffLines;
    return total > max ? fail(`${total} lignes modifiées (> ${max})`, 'Découper la spec en plusieurs PR : au-delà, la relecture humaine décroche.') : ok(`${total}/${max} lignes modifiées vs ${base}`);
  },
};

export const governanceChecks = [integrity, config, contextBudget, memory, prompts, skillsAudit, conformite, specLink, specApproval, specCoverage, review, diffSize];

/** Contrôles de gouvernance pertinents quand quelques fichiers changent (mode hook). */
export function governanceForFiles(files) {
  const picked = new Set();
  for (const f of files) {
    if (f.startsWith('prompts/')) picked.add('prompts');
    if (/^docs\/(knowledge|specs|domain|adr)\//.test(f)) { picked.add('memory'); picked.add('context-budget'); }
    if (f.startsWith('docs/specs/')) picked.add('spec-approval');
    if (/^docs\/(knowledge|domain)\//.test(f) || f.startsWith('prompts/')) picked.add('skills-audit');
  }
  return governanceChecks.filter((c) => picked.has(c.id));
}
