// Contrôles de code universels (tous langages) + commandes propres à chaque pile (lint, types, tests…).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import {
  ROOT, read, exists, sh, hasTool, listFiles, ok, fail, skipped, writeLog, findCycles, langOf, stackFiles, stackPrefix,
  stripCode, matchGlob, isTestFile, isProtected, SECRET_PATTERNS, BUILD_DIRS,
} from './lib.mjs';
import { buildIndex, filesInDir, KEYWORDS } from './index.mjs';
import { principle, principleOff, principleChecks } from './principles.mjs';

const label = (stack) => stack.name ?? `${stack.preset ?? 'pile'}${stack.path !== '.' ? `:${stack.path}` : ''}`;
const mine = (stack, files) => files.filter((f) => f.startsWith(stackPrefix(stack)));

/* ---------- architecture : couches, pureté, cycles, couplage ---------- */

/** Lecture de la configuration (variables d'environnement) hors de la racine de composition. */
function configAccessProblems(index, onlyFiles) {
  const problems = [];
  for (const [f, info] of Object.entries(index.files)) {
    if ((onlyFiles && !onlyFiles.includes(f)) || info.test || !info.layer || !info.lang.configAccess || !exists(f)) continue;
    const re = new RegExp(info.lang.configAccess);
    stripCode(read(f), info.lang).code.split('\n').forEach((line, i) => {
      if (re.test(line)) problems.push(`${f}:${i + 1} (${info.layer}) lit la configuration « ${line.match(re)[0]} » : la recevoir en paramètre depuis la racine de composition`);
    });
  }
  return problems;
}

export function architectureProblems(cfg, index, { onlyFiles = null } = {}) {
  const problems = [];
  const graph = {};
  const fanOut = {};
  // Principe « clean architecture » désactivé explicitement : couches ignorées, cycles et couplage restent contrôlés.
  const layered = !principleOff(cfg, 'cleanArchitecture');
  for (const e of index.edges) {
    const from = index.files[e.from];
    if (from.test) continue;
    const stack = from.stack;
    const composition = matchGlob(e.from, stack.composition ?? []);
    const targets = e.to ? [e.to] : e.toDir ? filesInDir(index, e.toDir) : [];
    for (const t of targets) {
      if (index.files[t]?.test) continue;
      (graph[e.from] ??= new Set()).add(t);
      (fanOut[e.from] ??= new Set()).add(t);
    }
    if (onlyFiles && !onlyFiles.includes(e.from)) continue;
    if (!layered || composition || !Object.keys(stack.layers).length) continue;
    const layer = stack.layers[from.layer];
    if (!layer) continue;
    const where = `${e.from}${e.line ? `:${e.line}` : ''}`;
    if (e.toLayer && e.toLayer !== from.layer && !(layer.mayImport ?? []).includes(e.toLayer)) {
      problems.push(`${where} (${from.layer}) → ${e.to ?? e.toDir ?? e.raw} (${e.toLayer}) : « ${from.layer} » ne peut pas dépendre de « ${e.toLayer} »`);
    }
    if (layer.pure && e.external && !(layer.allowExternal && new RegExp(layer.allowExternal).test(e.raw))) {
      problems.push(`${where} (${from.layer}) importe « ${e.raw} » : cette couche doit rester pure (aucune bibliothèque externe)`);
    }
  }
  for (const [f, info] of Object.entries(index.files)) {
    if (onlyFiles && !onlyFiles.includes(f)) continue;
    const stack = info.stack;
    if (!layered || info.test || !Object.keys(stack.layers).length || info.layer || matchGlob(f, stack.composition ?? [])) continue;
    problems.push(`${f} : fichier hors de toute couche (${Object.keys(stack.layers).join(', ')}) — le placer dans une couche, ou le déclarer dans « composition »`);
  }
  if (principle(cfg, 'cleanArchitecture')) problems.push(...configAccessProblems(index, onlyFiles));
  const plain = Object.fromEntries(Object.entries(graph).filter(([f]) => index.files[f].lang.resolver !== 'go').map(([f, set]) => [f, [...set]]));
  for (const cycle of findCycles(plain)) {
    if (onlyFiles && !cycle.some((f) => onlyFiles.includes(f))) continue;
    problems.push(`import cyclique : ${[...cycle, cycle[0]].join(' → ')}`);
  }
  const max = cfg.limits.fanOutMax;
  for (const [f, set] of Object.entries(fanOut)) {
    if (onlyFiles && !onlyFiles.includes(f)) continue;
    if (set.size > max && !matchGlob(f, index.files[f].stack.composition ?? [])) problems.push(`${f} dépend de ${set.size} fichiers (> ${max}) : couplage trop fort, découper`);
  }
  return problems;
}

const architecture = {
  id: 'architecture',
  run({ cfg, files }) {
    if (!cfg.stacks.length) return skipped('aucune pile initialisée');
    const index = buildIndex(cfg);
    const problems = architectureProblems(cfg, index, { onlyFiles: files });
    const n = Object.keys(index.files).length;
    return problems.length ? fail(`${problems.length} violation(s) d'architecture`, problems)
      : ok(`${n} fichier(s), ${index.edges.filter((e) => e.to || e.toDir).length} dépendance(s) internes conformes, aucun cycle`);
  },
};

/* ---------- lisibilité : métriques TF / PF / BWF / DF, pour tout langage ---------- */

export function readabilityProblems(file, text, lang, limits, { test = false } = {}) {
  const { code, commentLines } = stripCode(text, lang);
  const lines = code.split('\n');
  const rawLines = text.split('\n');
  const problems = [];
  const add = (line, msg) => problems.push(`${file}${line ? `:${line}` : ''} ${msg}`);

  // DF — mise en forme : longueur de ligne maximale
  rawLines.forEach((l, i) => {
    if (l.length > limits.lineLengthMax && !/https?:\/\//.test(l)) add(i + 1, `ligne de ${l.length} caractères (> ${limits.lineLengthMax})`);
  });
  if (test) return problems.slice(0, 5);

  const codeLines = lines.filter((l) => l.trim()).length;
  if (codeLines > limits.fileLinesMax) add(0, `${codeLines} lignes de code (> ${limits.fileLinesMax}) : découper le fichier`);

  // TF — commentaires et identifiants ; DF — identifiants par ligne
  const density = commentLines.size / Math.max(1, codeLines + commentLines.size);
  if (codeLines >= 20 && density > limits.commentDensityMax) add(0, `${Math.round(density * 100)} % de lignes de commentaires (> ${Math.round(limits.commentDensityMax * 100)} %) : code commenté ou bruit ?`);
  let total = 0; let count = 0;
  lines.forEach((l, i) => {
    const ids = (l.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((t) => !KEYWORDS.has(t));
    if (ids.length > limits.idsPerLineMax) add(i + 1, `${ids.length} identifiants sur une ligne (> ${limits.idsPerLineMax})`);
    for (const id of ids) {
      total += id.length; count += 1;
      if (id.length > limits.idLenMax) add(i + 1, `identifiant de ${id.length} caractères « ${id.slice(0, 24)}… » (> ${limits.idLenMax})`);
    }
  });
  if (count >= 30 && total / count < limits.idLenAvgMin) add(0, `identifiants trop courts en moyenne (${(total / count).toFixed(1)} < ${limits.idLenAvgMin} caractères) : noms peu explicites`);

  // PF — profondeur d'imbrication
  const maxDepth = limits.nestingMax + 1 + (lang.depthOffset ?? 0);
  let deepest = 0; let deepestLine = 0;
  if (lang.indent) {
    const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0]);
    const spaces = indents.filter((s) => s && !s.includes('\t')).map((s) => s.length);
    const unit = spaces.length ? Math.max(2, Math.min(...spaces)) : 4;
    let open = 0;
    lines.forEach((l, i) => {
      if (l.trim() && open <= 0) {
        const lead = l.match(/^[ \t]*/)[0];
        const level = lead.includes('\t') ? lead.split('\t').length - 1 : Math.floor(lead.length / unit);
        if (level > deepest) { deepest = level; deepestLine = i + 1; }
      }
      open += (l.match(/[([{]/g) ?? []).length - (l.match(/[)\]}]/g) ?? []).length;
      if (open < 0) open = 0;
    });
    if (deepest > maxDepth - 1) add(deepestLine, `imbrication de niveau ${deepest} (> ${maxDepth - 1})`);
  } else {
    let depth = 0;
    lines.forEach((l, i) => {
      for (const ch of l) {
        if (ch === '{') { depth += 1; if (depth > deepest) { deepest = depth; deepestLine = i + 1; } } else if (ch === '}') depth = Math.max(0, depth - 1);
      }
    });
    if (deepest > maxDepth) add(deepestLine, `imbrication de niveau ${deepest} (> ${maxDepth})`);
  }

  // PF — complexité cyclomatique approchée par fonction ; BWF — fréquence des structures de contrôle
  const decision = new RegExp(lang.decisions ?? '\\b(?:if|for|while|case)\\b', 'g');
  const funcs = (lang.funcs ?? []).map((p) => new RegExp(p));
  const starts = [];
  lines.forEach((l, i) => { if (funcs.some((re) => re.test(l))) starts.push(i); });
  const totalDecisions = (code.match(decision) ?? []).length;
  let sum = 0;
  starts.forEach((start, k) => {
    const body = lines.slice(start, starts[k + 1] ?? lines.length).join('\n');
    const complexity = (body.match(decision) ?? []).length + 1;
    sum += complexity;
    if (complexity > limits.complexityMax) add(start + 1, `complexité ≈ ${complexity} (> ${limits.complexityMax}) : découper la fonction`);
  });
  if (starts.length >= 3 && sum / starts.length > limits.complexityAvgMax) add(0, `complexité moyenne ≈ ${(sum / starts.length).toFixed(1)} par fonction (> ${limits.complexityAvgMax})`);
  if (codeLines >= 20 && totalDecisions / codeLines > limits.controlDensityMax) add(0, `${Math.round((totalDecisions / codeLines) * 100)} structures de contrôle pour 100 lignes (> ${Math.round(limits.controlDensityMax * 100)})`);
  return problems;
}

const readability = {
  id: 'readability',
  run({ cfg, files }) {
    if (!cfg.stacks.length) return skipped('aucune pile initialisée');
    const problems = []; let n = 0;
    for (const stack of cfg.stacks) {
      const list = files ? mine(stack, files).filter((f) => stackFiles(stack, cfg).includes(f)) : stackFiles(stack, cfg);
      for (const f of list) {
        const l = langOf(f, cfg);
        if (!l || !exists(f)) continue;
        n += 1;
        problems.push(...readabilityProblems(f, read(f), l[1], { ...cfg.readability, ...(stack.readability ?? {}) }, { test: isTestFile(f, cfg) }));
      }
    }
    return problems.length ? fail(`${problems.length} problème(s) de lisibilité`, problems) : ok(`${n} fichier(s) lisibles`);
  },
};

/* ---------- secrets ---------- */

const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tar|woff2?|ttf|otf|mp[34]|ogg|wav|glb|gltf|blend|fbx|exe|dll|so|dylib|bin|lock)$/i;

const secrets = {
  id: 'secrets',
  run({ files }) {
    const list = (files ?? listFiles('.')).filter((f) => !BINARY.test(f) && !isProtected(f) && !/(^|\/)(package-lock\.json|go\.sum)$/.test(f));
    const problems = [];
    for (const f of list) {
      if (!exists(f) || statSync(join(ROOT, f)).size > 1_000_000) continue;
      read(f).split('\n').forEach((line, i) => {
        for (const [re, what] of SECRET_PATTERNS) if (re.test(line)) problems.push(`${f}:${i + 1} ${what} probable`);
      });
    }
    return problems.length ? fail(`${problems.length} secret(s) probable(s)`, [...problems, '→ Passer par une variable d\'environnement ; si le secret a été commité, le révoquer.'])
      : ok(`${list.length} fichier(s) sans secret détecté`);
  },
};

/* ---------- règles personnalisées (project.config.json → rules) ---------- */

const customRules = {
  id: 'custom-rules',
  run({ cfg, files }) {
    const rules = cfg.rules ?? [];
    if (!rules.length) return skipped('aucune règle personnalisée (project.config.json → rules)');
    const all = files ?? listFiles('.');
    const problems = [];
    for (const rule of rules) {
      const targets = all.filter((f) => matchGlob(f, rule.paths ?? ['**']) && !matchGlob(f, rule.exclude ?? []) && !isProtected(f, cfg) && !BINARY.test(f) && exists(f));
      for (const f of targets) {
        const text = read(f);
        if (rule.pattern) {
          const re = new RegExp(rule.pattern, rule.flags ?? '');
          text.split('\n').forEach((line, i) => { if (re.test(line)) problems.push(`${f}:${i + 1} [${rule.id}] ${rule.message}`); });
        }
        if (rule.requires && !new RegExp(rule.requires, rule.flags ?? 'm').test(text)) problems.push(`${f} [${rule.id}] ${rule.message}`);
      }
    }
    return problems.length ? fail(`${problems.length} violation(s) de règles du projet`, problems) : ok(`${rules.length} règle(s) respectée(s)`);
  },
};

/* ---------- duplication (jscpd, 150+ langages) ---------- */

const duplication = {
  id: 'duplication',
  run({ cfg }) {
    if (!cfg.stacks.length) return skipped('aucune pile initialisée');
    const paths = [...new Set(cfg.stacks.map((s) => s.path || '.'))];
    const out = '.claude/state/jscpd';
    // Motifs ancrés à la racine pour la gouvernance : un dossier scripts/ ou tools/ du projet reste analysé.
    const abs = ROOT.split(sep).join('/');
    const governance = (cfg.protectedPaths ?? []).map((e) => (e.includes('*') ? e : e.endsWith('/') ? `${abs}/${e}**` : e.includes('/') ? `${abs}/${e}` : `**/${e}`));
    const ignore = [...BUILD_DIRS.map((d) => `**/${d}/**`), `${abs}/docs/**`, `${abs}/prompts/**`, ...governance,
      '**/*.test.*', '**/*.spec.*', '**/*_test.go', '**/test_*.py', '**/*.md', '**/*.json', '**/*.yml', '**/*.yaml', '**/*.toml', '**/*.lock', '**/*.tscn', '**/*.tres'].join(',');
    const cmd = `npx --yes jscpd@4 ${paths.map((p) => `"${p}"`).join(' ')} --silent --reporters json --output "${out}" --ignore "${ignore}" --min-tokens 50`;
    const r = sh(cmd, { timeout: 300_000 });
    const report = join(ROOT, out, 'jscpd-report.json');
    if (!existsSync(report)) return fail('jscpd n\'a pas produit de rapport', `${r.out.slice(-600)}\n(réseau ou npx indisponible ? journal : ${writeLog('duplication', r.out)})`);
    const data = JSON.parse(readFileSync(report, 'utf8'));
    const pct = data.statistics?.total?.percentage ?? 0;
    const clones = (data.duplicates ?? []).slice(0, 10).map((d) => `${d.firstFile.name}:${d.firstFile.start} ≈ ${d.secondFile.name}:${d.secondFile.start} (${d.lines} lignes)`);
    const max = cfg.limits.duplicationPercent;
    return pct > max ? fail(`${pct.toFixed(1)} % de code dupliqué (> ${max} %)`, [...clones, '→ Factoriser dans la couche la plus basse qui en a besoin.'])
      : ok(`${pct.toFixed(1)} % de duplication (max ${max} %)`);
  },
};

/* ---------- commandes de la pile : lint, types, tests, sécurité, performance ---------- */

const durations = new Map();
const NOT_FOUND = /canceled due to missing packages|command not found|not recognized as an internal|pas reconnu en tant que commande|could not determine executable|No such file or directory|introuvable|ENOENT|No module named/i;
/**
 * Le premier outil d'une commande (« a x && b y » → a, puis b) qui n'est pas installé, ou null. L'interpréteur de Windows
 * répond « code 1 » et une phrase dans la langue du système quand un outil manque : on ne se fie donc pas au message.
 */
function missingTool(command) {
  const BUILTIN = new Set(['cd', 'echo', 'set', 'export', 'test', 'exit', 'if', 'for', 'call', 'true', 'false']);
  const tools = command.split(/&&|\|\||;/).map((part) => part.trim().split(/\s+/)[0]).filter((t) => /^[\w.-]+$/.test(t) && !BUILTIN.has(t));
  return [...new Set(tools)].find((t) => !hasTool(t)) ?? null;
}

function runCommand(kind, stack, command, { timeout = 600_000 } = {}) {
  const cwd = join(ROOT, stack.path || '.');
  const r = sh(command, { cwd, timeout, env: { CI: process.env.CI ?? '1' } });
  if (r.code === 0) { if (kind === 'tests') durations.set(stack, r.ms); return ok(`${kind} : ok (${(r.ms / 1000).toFixed(1)} s)`); }
  const tail = r.out.split('\n').filter((l) => l.trim()).slice(-25).join('\n');
  const absent = missingTool(command);
  if (absent || ((r.code === 127 || NOT_FOUND.test(tail)) && !/\berror\b.*:\d+/i.test(tail))) {
    const hint = `outil absent pour « ${absent ?? command.split(' ')[0]} »${stack.install ? ` — installer : ${stack.install}` : ''}`;
    return process.env.CI ? fail(hint, tail) : skipped(hint);
  }
  if (kind === 'tests') durations.set(stack, r.ms);
  return fail(`${kind} en échec (code ${r.code})`, `${tail}\nJournal complet : ${writeLog(`${kind}-${label(stack)}`, r.out)}`);
}

function commandCheck(id, key, fileKey) {
  return {
    id, perStack: true,
    run({ stack, files, fileMode }) {
      const c = stack.commands ?? {};
      if (files && (fileMode || (fileKey && c[fileKey]))) {
        const list = mine(stack, files).filter((f) => !stack.languages?.length || stack.languages.some((n) => langOf(f)?.[0] === n)).filter((f) => exists(f));
        if (!fileKey || !c[fileKey]) return skipped('pas de commande par fichier');
        if (!list.length) return skipped('aucun fichier concerné');
        const prefix = stackPrefix(stack);
        const dirs = [...new Set(list.map((f) => `./${posix.dirname(f.slice(prefix.length))}`))];
        const cmd = c[fileKey].replace('{files}', list.map((f) => `"${f.slice(prefix.length)}"`).join(' ')).replace('{dirs}', dirs.join(' '));
        return runCommand(id, stack, cmd, { timeout: 90_000 });
      }
      if (!c[key]) return skipped(`aucune commande « ${key} » (${key === 'tests' ? 'tableau de bord → Réglages, ou ' : ''}project.config.json → stacks[].commands)`);
      return runCommand(id, stack, c[key]);
    },
  };
}

const perf = {
  id: 'perf', perStack: true,
  run({ cfg, stack, fileMode }) {
    if (fileMode) return skipped('non pertinent par fichier');
    const problems = [];
    const ms = durations.get(stack);
    const budget = (stack.testSeconds ?? cfg.limits.testSeconds) * 1000;
    if (ms !== undefined && ms > budget) problems.push(`suite de tests : ${(ms / 1000).toFixed(0)} s (> budget de ${budget / 1000} s)`);
    if (stack.commands?.bench) {
      const r = runCommand('perf', stack, stack.commands.bench);
      if (!r.ok) return r;
    }
    if (ms === undefined && !stack.commands?.bench) return skipped('tests non lancés et pas de commande « bench »');
    return problems.length ? fail('budget de performance dépassé', problems) : ok(ms !== undefined ? `tests en ${(ms / 1000).toFixed(1)} s (budget ${budget / 1000} s)` : 'bench ok');
  },
};

export const codeChecks = [
  architecture, ...principleChecks, readability, duplication, secrets, customRules,
  commandCheck('lint', 'lint', 'lintFiles'), commandCheck('types', 'types', 'typesFiles'),
  commandCheck('tests', 'tests', null), commandCheck('security', 'security', null), perf,
];
export { label as stackLabel };
