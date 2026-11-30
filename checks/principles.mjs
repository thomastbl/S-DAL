// Principes de développement par défaut (project.config.json → principles) : leur texte, injecté dans
// docs/architecture.md, et les contrôles déterministes qui les font respecter. Chaque projet peut les désactiver,
// les régler ou en réécrire le texte ; une configuration sans section « principles » n'en applique aucun.
import { posix } from 'node:path';
import { read, exists, ok, fail, skipped, langOf, stackFiles, stripCode, matchGlob } from './lib.mjs';
import { buildIndex, dirPrefix } from './index.mjs';

/** Options d'un principe actif, ou null s'il est désactivé ou absent de la configuration. */
export function principle(cfg, id) {
  const p = cfg.principles?.[id];
  if (p === undefined || p === null || p === false || p.enabled === false) return null;
  return p === true ? {} : p;
}

/** Vrai si la configuration désactive explicitement ce principe (absent ≠ désactivé). */
export const principleOff = (cfg, id) => cfg.principles?.[id] !== undefined && !principle(cfg, id);

/* ---------- textes (docs/architecture.md, section générée) ---------- */

const code = (s) => `\`${s}\``;
const list = (items) => items.map(code).join(', ');

function modulesLine(stack) {
  const m = stack.modules ?? {};
  if (!m.paths?.length) return null;
  const entry = m.entry?.length ? `, point d'entrée ${list(m.entry)}` : '';
  const shared = m.shared?.length ? `, partagés : ${list(m.shared)}` : '';
  return `${list(m.paths)}${entry}${shared}`;
}

const DEFAULT_TEXT = {
  modularity: (cfg) => {
    const where = cfg.stacks.map((s) => [s, modulesLine(s)]).filter(([, l]) => l)
      .map(([s, l]) => `pile « ${s.name ?? s.preset ?? s.path} » : ${l}`);
    return [
      '**Modules débranchables.** Chaque fonctionnalité vit dans son propre module, avec ses couches et un point',
      'd\'entrée unique qui l\'assemble. Un module dépend du noyau (le code hors modules) et des modules déclarés',
      'partagés, jamais d\'un autre module ; le noyau ne connaît aucun module. Seule la racine de composition branche',
      'un module, par son point d\'entrée et à un seul endroit : le débrancher revient à retirer cette ligne et son',
      `dossier. Contrôle ${code('modularity')}.`,
      ...(where.length ? [`Modules : ${where.join(' ; ')}.`] : []),
    ];
  },
  cleanArchitecture: () => [
    '**Clean architecture.** Les dépendances pointent vers l\'intérieur (tableau des couches). Le domaine et les cas',
    'd\'usage n\'importent ni framework ni bibliothèque d\'entrée/sortie ; l\'application définit les ports (interfaces)',
    'que l\'infrastructure implémente ; seule la racine de composition assemble les couches et lit la configuration,',
    `variables d'environnement comprises. Contrôle ${code('architecture')}.`,
  ],
  noComments: (cfg, p) => [
    '**Zéro commentaire.** Le code s\'explique par ses noms, ses types, ses petites fonctions et ses tests ; le',
    'pourquoi d\'une décision va dans la spec ou la trace. Aucun commentaire dans le code, tests compris'
      + `${p.docComments ? ',' : ', ni docstring.'}`,
    ...(p.docComments ? ['sauf la documentation attachée à une déclaration (docstring, `/** */`, `///`).'] : []),
    'Exceptions : les directives lues par un outil (shebang, encodage, pragma de lint ou de typage justifié,',
    `${code('//go:build')}, ${code('--!strict')}, SPDX, référence ${code('SPEC-NNNN/CA-n')} seule dans un test). `
      + `Contrôle ${code('no-comments')}.`,
  ],
};
export const PRINCIPLE_IDS = Object.keys(DEFAULT_TEXT);

/** Section « Principes de développement » de docs/architecture.md. */
export function principlesBlock(cfg) {
  if (!cfg.principles) return '_Aucun principe par défaut : section `principles` absente de `project.config.json`._';
  const out = [];
  for (const id of PRINCIPLE_IDS) {
    const p = principle(cfg, id);
    if (!p) continue;
    const lines = p.text ? [String(p.text)] : DEFAULT_TEXT[id](cfg, p);
    out.push(`- ${lines.join('\n  ')}`);
  }
  if (!out.length) return '_Tous les principes par défaut sont désactivés (`project.config.json` → `principles`)._';
  return [...out, '', 'Ce que la machine ne voit pas (couplage caché entre modules, ports mal découpés, logique métier',
    'dans un adaptateur, nom qui ment) est jugé par le reviewer (`docs/quality/review-criteria.md`).'].join('\n');
}

/* ---------- no-comments ---------- */

// Directives lues par un outil : elles ont la forme d'un commentaire mais ne sont pas des explications.
const DIRECTIVES = [
  /^!/,
  /^\s*-\*-.*-\*-\s*$/,
  /^\s*(?:vim?|ex):/,
  /^\s*coding[:=]/,
  /^\s*(?:eslint|eslint-disable|eslint-enable|eslint-disable-line|eslint-disable-next-line|globals?|exported)\b/,
  /^\s*@ts-(?:expect-error|ignore|nocheck|check)\b/,
  /^\s*\/\s*<(?:reference|amd-module)\b/,
  /^\s*(?:prettier-ignore|biome-ignore|deno-lint-ignore|deno-fmt-ignore|@vite-ignore|webpack\w+:)/,
  /^\s*(?:istanbul|c8|v8)\s+ignore\b/,
  /^\s*[#@]__(?:PURE|NO_SIDE_EFFECTS)__\s*$/,
  /^\s*@(?:jsx|jsxImportSource|jsxFrag|jsxRuntime|vitest-environment|jest-environment)\b/,
  /^\s*(?:noqa|nosec|type:\s*ignore|pragma:|pylint:|mypy:|pyright:|ruff:|isort:|fmt:\s*(?:off|on|skip))/,
  /^(?:go:\w+|line\s)/,
  /^\s*\+build\b/,
  /^\s*(?:nolint|lint:ignore|NOLINT|NOSONAR)\b/,
  /^\s*(?:gdlint|selene|stylua):/,
  /^\s*(?:ReSharper\s+(?:disable|restore)|clang-format\s+(?:off|on)|IWYU\s+pragma)\b/,
  /^\s*SPDX-(?:License-Identifier|FileCopyrightText):/,
  /^\s*(?:SPEC-\d{4,}\/CA-\d+[\s,;]*)+$/,
];
const DOC_OPENERS = ['/**', '///', '##', '---'];
const DOCSTRING = /^[rRuUbB]{0,2}("""|''')/;

function commentBody(text, lang) {
  const block = lang.blockComment;
  if (block && text.startsWith(block[0])) return text.slice(block[0].length, text.endsWith(block[1]) ? -block[1].length : undefined);
  return lang.lineComment && text.startsWith(lang.lineComment) ? text.slice(lang.lineComment.length) : text;
}

function documents(lines, after, lang) {
  const next = lines.slice(after).find((l) => l.trim());
  return Boolean(next && [...(lang.defs ?? []), ...(lang.funcs ?? [])].some((p) => new RegExp(p).test(next)));
}

/** Docstrings Python : chaîne seule en tête de module, de classe ou de fonction (une instruction sans effet). */
function docstrings(code) {
  const found = [];
  let previous = null;
  code.split('\n').forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    if (DOCSTRING.test(t) && (previous === null || previous.endsWith(':'))) found.push(i + 1);
    previous = t;
  });
  return found;
}

export function commentProblems(file, text, lang, options = {}) {
  const allow = (options.allow ?? []).map((p) => new RegExp(p));
  const { code: stripped, comments } = stripCode(text, lang);
  const lines = stripped.split('\n');
  const problems = [];
  for (const c of comments) {
    const body = commentBody(c.text, lang);
    if (DIRECTIVES.some((re) => re.test(body)) || allow.some((re) => re.test(body))) continue;
    const span = (c.text.match(/\n/g) ?? []).length;
    if (options.docComments && (DOC_OPENERS.some((o) => c.text.startsWith(o) && c.text !== '/**/') || documents(lines, c.line + span, lang))) continue;
    const excerpt = body.replace(/^[*/#!\s-]+/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    problems.push(`${file}:${c.line} commentaire « ${excerpt}${excerpt.length >= 60 ? '…' : ''} »`);
  }
  if (lang.docstrings && !options.docComments) {
    for (const line of docstrings(stripped)) problems.push(`${file}:${line} docstring : une chaîne seule tient lieu de commentaire`);
  }
  return problems;
}

const noComments = {
  id: 'no-comments',
  run({ cfg, files }) {
    const p = principle(cfg, 'noComments');
    if (!p) return skipped('principe désactivé ou absent (project.config.json → principles.noComments)');
    if (!cfg.stacks.length) return skipped('aucune pile initialisée');
    const problems = []; let n = 0;
    for (const stack of cfg.stacks) {
      for (const f of stackFiles(stack, cfg)) {
        if ((files && !files.includes(f)) || matchGlob(f, p.exclude ?? []) || !exists(f)) continue;
        const l = langOf(f, cfg);
        if (!l) continue;
        n += 1;
        problems.push(...commentProblems(f, read(f), l[1], p));
      }
    }
    return problems.length
      ? fail(`${problems.length} commentaire(s) dans le code`, [...problems, '→ Renommer, extraire une fonction ou écrire un test ; le pourquoi va dans la spec ou la trace.'])
      : ok(`${n} fichier(s) sans commentaire`);
  },
};

/* ---------- modularity ---------- */

/** Dossier du module qui contient ce fichier (ou ce dossier, pour un import de paquet Go), ou null. */
function moduleOf(path, stack, isDir = false) {
  for (const p of stack.modules?.paths ?? []) {
    const d = dirPrefix(path, p);
    if (d && (isDir || d !== path)) return d;
  }
  return null;
}

function isEntry(target, mod, isDir, entries) {
  if (!entries?.length) return true;
  if (isDir) return target === mod;
  return posix.dirname(target) === mod && matchGlob(posix.basename(target), entries);
}

function edgeProblem({ from, fromMod, target, mod, isDir, composition, stack }) {
  const name = posix.basename(mod);
  const where = `${from} → ${target}`;
  if (fromMod && !(stack.modules.shared ?? []).includes(name)) {
    return `${where} : le module « ${posix.basename(fromMod)} » dépend du module « ${name} » — passer par un port du noyau, ou déclarer « ${name} » dans modules.shared`;
  }
  if (!fromMod && !composition) return `${where} : le noyau dépend du module « ${name} », qui ne serait plus débranchable — seule la racine de composition branche un module`;
  if (!isEntry(target, mod, isDir, stack.modules.entry)) return `${where} : entre dans le module « ${name} » sans passer par son point d'entrée (${stack.modules.entry.join(', ')})`;
  return null;
}

export function modularityProblems(cfg, index, { onlyFiles = null } = {}) {
  const problems = [];
  const plugs = new Map();
  const modules = new Map();
  for (const [f, info] of Object.entries(index.files)) {
    const m = moduleOf(f, info.stack);
    if (m) modules.set(m, { stack: info.stack, files: [...(modules.get(m)?.files ?? []), ...(info.test ? [] : [f])] });
  }
  for (const e of index.edges) {
    const info = index.files[e.from];
    const stack = info.stack;
    if (info.test || !stack.modules?.paths?.length) continue;
    const isDir = !e.to && Boolean(e.toDir);
    const target = e.to ?? e.toDir;
    const mod = target ? moduleOf(target, stack, isDir) : null;
    const fromMod = moduleOf(e.from, stack);
    if (!mod || mod === fromMod || index.files[target]?.test) continue;
    const composition = matchGlob(e.from, stack.composition ?? []);
    if (!fromMod && composition) (plugs.get(mod) ?? plugs.set(mod, new Set()).get(mod)).add(e.from);
    if (onlyFiles && !onlyFiles.includes(e.from)) continue;
    const problem = edgeProblem({ from: `${e.from}${e.line ? `:${e.line}` : ''}`, fromMod, target, mod, isDir, composition, stack });
    if (problem) problems.push(problem);
  }
  for (const [mod, { stack, files }] of modules) {
    const at = [...(plugs.get(mod) ?? [])];
    if (onlyFiles && ![...files, ...at].some((f) => onlyFiles.includes(f))) continue;
    const entries = stack.modules.entry ?? [];
    if (entries.length && !files.some((f) => isEntry(f, mod, false, entries))) problems.push(`${mod} : module sans point d'entrée (${entries.join(', ')})`);
    const max = stack.modules.plugPointsMax ?? 1;
    if (at.length > max) problems.push(`${mod} : branché à ${at.length} endroits (${at.join(', ')}, max ${max}) — le débrancher demanderait plusieurs retouches`);
  }
  return { problems, modules: [...modules.keys()].sort(), plugs };
}

const modularity = {
  id: 'modularity',
  run({ cfg, files }) {
    if (!principle(cfg, 'modularity')) return skipped('principe désactivé ou absent (project.config.json → principles.modularity)');
    if (!cfg.stacks.some((s) => s.modules?.paths?.length)) return skipped('aucun dossier de modules déclaré (stacks[].modules.paths)');
    const { problems, modules, plugs } = modularityProblems(cfg, buildIndex(cfg), { onlyFiles: files });
    if (problems.length) return fail(`${problems.length} violation(s) de modularité`, problems);
    if (!modules.length) return ok('aucun module pour l\'instant');
    const unplugged = modules.filter((m) => !plugs.has(m));
    return ok(`${modules.length} module(s) débranchable(s)${unplugged.length ? `, dont ${unplugged.length} non branché(s) : ${unplugged.map((m) => posix.basename(m)).join(', ')}` : ''}`);
  },
};

export const principleChecks = [noComments, modularity];
