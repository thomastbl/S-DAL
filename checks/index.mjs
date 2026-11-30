// Index du dépôt, indépendant du langage : imports résolus, symboles définis et référencés, couches.
// Sert au contrôle d'architecture, à la carte du dépôt (PageRank) et au diagramme des dépendances.
// Les extractions par fichier sont mises en cache et ne sont refaites que pour les fichiers dont
// l'empreinte (date + taille) a changé.
import { statSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ROOT, STATE_DIR, loadConfig, read, exists, langOf, stackFiles, stackPrefix, stripCode, lineOf, isTestFile } from './lib.mjs';

const CACHE_FILE = join(STATE_DIR, 'index-cache.json');
const CACHE_VERSION = 3;
export const KEYWORDS = new Set(('if else elif elseif for foreach while do end then return function func def fn class const let var local import from export '
  + 'public private protected internal static void int float string bool boolean true false null nil None undefined self this new in and or not package type '
  + 'struct interface extends implements async await try catch except finally switch case break continue default pass with as is using namespace signal match when '
  + 'throw raise yield lambda readonly override virtual abstract enum super typeof instanceof of number any unknown never object range defer go chan map select '
  + 'require module print pub mut impl use mod trait where loop repeat until goto').split(' '));

function extract(text, lang) {
  const withStrings = stripCode(text, lang, { keepStrings: true }).code;
  const { code, commentLines } = stripCode(text, lang);
  const imports = [];
  if (lang.resolver === 'go') {
    for (const block of withStrings.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) {
      for (const m of block[1].matchAll(/"([^"]+)"/g)) imports.push({ raw: m[1], line: lineOf(withStrings, block.index + block[0].indexOf(m[0])) });
    }
    for (const m of withStrings.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) imports.push({ raw: m[1], line: lineOf(withStrings, m.index) });
  }
  for (const pattern of lang.imports ?? []) {
    for (const m of withStrings.matchAll(new RegExp(pattern, 'gm'))) {
      const entry = { raw: m[1], line: lineOf(withStrings, m.index + m[0].search(/\S/)) };
      if (m[2]) entry.names = m[2].split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      imports.push(entry);
    }
  }
  const defs = [];
  const globals = new Set();
  for (const pattern of lang.globalDefs ?? []) for (const m of code.matchAll(new RegExp(pattern, 'gm'))) globals.add(m[1]);
  for (const pattern of lang.defs ?? []) {
    for (const m of code.matchAll(new RegExp(pattern, 'gm'))) {
      const name = m[1].split(/[.:]/).pop();
      if (name && !KEYWORDS.has(name)) defs.push({ name, line: lineOf(code, m.index + m[0].search(/\S/)), global: globals.has(m[1]) });
    }
  }
  const idents = {};
  for (const m of code.matchAll(/[A-Za-z_$][\w$]*/g)) if (m[0].length >= 3 && !KEYWORDS.has(m[0])) idents[m[0]] = (idents[m[0]] ?? 0) + 1;
  return { imports, defs, idents, lines: text.split('\n').length, commentLines: commentLines.size };
}

function loadCache() {
  try { const c = JSON.parse(readFileSync(CACHE_FILE, 'utf8')); return c.version === CACHE_VERSION ? c.files : {}; } catch { return {}; }
}

/** Résout un import vers un fichier ou un dossier du dépôt. Renvoie { files } | { dir } | { external } | {}. */
function resolveImport(imp, file, lang, stack, ctx) {
  const prefix = stackPrefix(stack);
  const dir = posix.dirname(file);
  const tryFile = (base, exts) => {
    for (const e of exts) if (ctx.fileSet.has(base + e)) return base + e;
    return null;
  };
  const raw = imp.raw.trim();
  if (lang.resolver === 'relative') {
    let base = null;
    if (raw.startsWith('.')) base = posix.normalize(posix.join(dir, raw));
    else for (const [alias, target] of Object.entries(stack.aliases ?? {})) if (raw.startsWith(alias)) base = posix.normalize(prefix + target + raw.slice(alias.length));
    if (base === null && lang.ext.includes('.h')) base = posix.normalize(posix.join(dir, raw));
    if (base === null) return { external: true };
    const exts = lang.resolveExt ?? [''];
    const found = tryFile(base, exts) ?? tryFile(base.replace(/\.(js|jsx|mjs|cjs)$/, ''), exts);
    return found ? { files: [found] } : {};
  }
  if (lang.resolver === 'root') {
    const found = tryFile(prefix + raw, ['']);
    return found ? { files: [found] } : {};
  }
  if (lang.resolver === 'go') {
    const mod = ctx.goModule(stack);
    if (mod && (raw === mod || raw.startsWith(`${mod}/`))) return { dir: (prefix + raw.slice(mod.length + 1)).replace(/\/$/, '') || '.' };
    return { external: true };
  }
  if (lang.resolver === 'python') {
    const dots = raw.match(/^\.+/)?.[0].length ?? 0;
    const mod = raw.slice(dots).replace(/\./g, '/');
    const bases = [];
    if (dots) bases.push(posix.normalize(posix.join(dir, '../'.repeat(dots - 1), mod)));
    else for (const root of [prefix, `${prefix}src/`, ...(stack.sourceRoots ?? []).map((r) => `${prefix}${r.replace(/\/$/, '')}/`)]) bases.push(root + mod);
    for (const base of bases) {
      const files = (imp.names ?? []).map((n) => tryFile(`${base}/${n}`, ['.py', '/__init__.py'])).filter(Boolean);
      if (files.length) return { files };
      const found = tryFile(base, ['.py', '/__init__.py']);
      if (found) return { files: [found] };
    }
    const top = mod.split('/')[0];
    const internal = dots || [prefix, `${prefix}src/`].some((root) => ctx.dirSet.has(root + top));
    return internal ? {} : { external: true };
  }
  if (lang.resolver === 'lua') {
    const exts = ['.lua', '.luau', '/init.lua', '/init.luau', '.server.luau', '.client.luau', '.server.lua', '.client.lua'];
    const literal = raw.match(/^["'](.+)["']$/);
    if (literal) {
      const p = literal[1].replace(/\./g, '/');
      const found = tryFile(prefix + p, exts) ?? tryFile(posix.normalize(posix.join(dir, p)), exts);
      return found ? { files: [found] } : {};
    }
    const parts = raw.split('.').map((s) => s.trim());
    if (parts[0] === 'script') {
      let at = /(^|\/)init\.luau?$/.test(file) ? dir : file;
      for (const part of parts.slice(1)) at = part === 'Parent' ? posix.dirname(at) : posix.join(at, part);
      const found = tryFile(at, exts);
      if (found) return { files: [found] };
    }
    return {};
  }
  return {};
}

// Dossier déclaré qui contient le chemin : la partie du chemin qui correspond, ou null. Un « * » vaut un seul
// niveau de dossier : « src/features/*/domain » désigne la couche domaine de chaque module.
export function dirPrefix(path, pattern) {
  const d = pattern.replace(/\/$/, '');
  if (!d.includes('*')) return path === d || path.startsWith(`${d}/`) ? d : null;
  const re = new RegExp(`^${d.split('*').map((s) => s.replace(/[.+?^$()|[\]\\{}]/g, '\\$&')).join('[^/]+')}(?=/|$)`);
  return path.match(re)?.[0] ?? null;
}

/** Couche d'un chemin dans une pile : dossier déclaré le plus précis. */
export function layerOfPath(path, stack) {
  let best = null;
  for (const [name, layer] of Object.entries(stack.layers ?? {})) {
    for (const p of layer.paths ?? []) {
      const len = dirPrefix(path, p) === null ? -1 : p.length;
      if (len >= 0 && (!best || len > best.len)) best = { name, len };
    }
  }
  return best?.name ?? null;
}
function layerOfRaw(raw, stack) {
  for (const [name, layer] of Object.entries(stack.layers ?? {})) {
    if ((layer.importPatterns ?? []).some((p) => new RegExp(p).test(raw))) return name;
  }
  return null;
}

/**
 * Construit l'index. Renvoie { files: { chemin: { stack, lang, layer, test, defs, idents, lines } }, edges }.
 * Une arête : { from, to?, toLayer?, raw, line, external?, symbol? }.
 */
export function buildIndex(cfg = loadConfig()) {
  const cache = loadCache();
  const nextCache = {};
  const files = {};
  for (const stack of cfg.stacks) {
    for (const f of stackFiles(stack, cfg)) {
      const l = langOf(f, cfg);
      if (!l) continue;
      const st = statSync(join(ROOT, f));
      const key = `${Math.round(st.mtimeMs)}:${st.size}`;
      const data = cache[f]?.key === key ? cache[f].data : extract(read(f), l[1]);
      nextCache[f] = { key, data };
      files[f] = { ...data, stack, langName: l[0], lang: l[1], layer: layerOfPath(f, stack), test: isTestFile(f, cfg) };
    }
  }
  try { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(CACHE_FILE, JSON.stringify({ version: CACHE_VERSION, files: nextCache })); } catch { /* cache facultatif */ }

  const fileSet = new Set(Object.keys(files));
  const dirSet = new Set();
  for (const f of fileSet) { const parts = f.split('/'); for (let i = 1; i < parts.length; i += 1) dirSet.add(parts.slice(0, i).join('/')); }
  const modules = new Map();
  const ctx = {
    fileSet, dirSet,
    goModule: (stack) => {
      if (!modules.has(stack)) {
        const p = `${stackPrefix(stack)}go.mod`;
        modules.set(stack, exists(p) ? (read(p).match(/^module\s+(\S+)/m) ?? [])[1] : null);
      }
      return modules.get(stack);
    },
  };

  const edges = [];
  const linked = new Set();
  const globalDefs = new Map();
  for (const [f, info] of Object.entries(files)) {
    for (const d of info.defs) if (d.global) globalDefs.set(`${info.langName}:${d.name}`, [...(globalDefs.get(`${info.langName}:${d.name}`) ?? []), f]);
  }
  for (const [f, info] of Object.entries(files)) {
    for (const imp of info.imports) {
      const r = resolveImport(imp, f, info.lang, info.stack, ctx);
      if (r.files) for (const to of r.files) { linked.add(`${f}>${to}`); edges.push({ from: f, to, toLayer: files[to]?.layer ?? null, raw: imp.raw, line: imp.line }); }
      else if (r.dir) edges.push({ from: f, toDir: r.dir, toLayer: layerOfPath(r.dir, info.stack), raw: imp.raw, line: imp.line });
      else edges.push({ from: f, toLayer: layerOfRaw(imp.raw, info.stack), raw: imp.raw, line: imp.line, external: Boolean(r.external) });
    }
    if (info.lang.globalDefs) {
      for (const name of Object.keys(info.idents)) {
        const owners = globalDefs.get(`${info.langName}:${name}`);
        if (owners?.length === 1 && owners[0] !== f && !linked.has(`${f}>${owners[0]}`)) {
          edges.push({ from: f, to: owners[0], toLayer: files[owners[0]].layer, raw: name, line: 0, symbol: true });
        }
      }
    }
  }
  return { files, edges };
}

/** Fichiers du dossier (paquet Go) : utile pour étendre une arête de dossier en arêtes de fichiers. */
export const filesInDir = (index, dir) => Object.keys(index.files).filter((f) => posix.dirname(f) === dir && !index.files[f].test);
