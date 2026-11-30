// Utilitaires partagés par les contrôles, les outils et les hooks. Aucune dépendance externe (Node >= 20).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_DIR = join(ROOT, '.claude', 'state');
export const CONFIG_FILE = 'project.config.json';

/** Dossiers de dépendances ou générés : jamais analysés, à n'importe quelle profondeur. */
export const BUILD_DIRS = ['node_modules', '.git', '.godot', 'addons', 'vendor', 'third_party', 'Library', 'Temp', '.venv', 'venv', '__pycache__', 'dist', 'coverage'];
/** Dossiers de documentation du template : ignorés seulement à la racine du dépôt. */
const ROOT_DOC_DIRS = ['docs', 'prompts'];

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function deepMerge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(v) && isObject(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

let cached = null;
/** Configuration du projet : project.config.json, complété par la table des langages. */
export function loadConfig({ fresh = false } = {}) {
  if (cached && !fresh) return cached;
  const cfg = JSON.parse(readFileSync(join(ROOT, CONFIG_FILE), 'utf8'));
  const languages = deepMerge(JSON.parse(readFileSync(join(ROOT, 'checks', 'languages.json'), 'utf8')), cfg.languages ?? {});
  cfg.languages = languages;
  cfg.stacks = (cfg.stacks ?? []).map((s) => ({ path: '.', layers: {}, commands: {}, languages: [], ...s }));
  cached = cfg;
  return cfg;
}

/**
 * Mode de travail (project.config.json → mode). « complet » : l'humain enchaîne /spec, l'approbation, /implement et
 * /review. « simple » : l'humain écrit sa demande, l'agent enchaîne seul jusqu'à la PR (skill auto). Sans réglage, ou
 * avec une valeur inconnue (signalée par le contrôle « config ») : complet.
 */
export const MODES = ['complet', 'simple'];
export const modeOf = (cfg = loadConfig()) => (cfg.mode === 'simple' ? 'simple' : 'complet');
/** Réglages propres au mode simple, avec leurs valeurs par défaut. */
/** Sujets pour lesquels le mode simple confirme toujours avec l'humain, quelles que soient les notes que l'agent se donne. */
export const SENSITIVE_TOPICS = ['mot de passe', 'authentif', 'paiement', 'bancaire', 'factur', 'migration', 'données personnelles', 'rgpd',
  'mise en production', 'déploie', 'secret', 'clé d.api', 'droits d.accès', 'supprim\\w* (toutes? |tous )?(les |des )?(données|comptes?|utilisateurs?)'];
export const simpleSettings = (cfg = loadConfig()) => ({ tasksMax: 6, reviewRoundsMax: 3, sensitive: SENSITIVE_TOPICS, ...(cfg.simple ?? {}) });
/**
 * En mode simple, personne ne relit la spec avant le code : ce qui reste doit bloquer. La porte est donc toujours
 * bloquante et ces contrôles valent « error », quoi que dise gate.* dans la configuration.
 */
export const SIMPLE_FLOOR = ['integrity', 'secrets', 'spec-link', 'spec-approval', 'spec-coverage', 'review', 'tests'];
/** Porte de qualité réellement appliquée : { mode: 'warn' | 'enforce', checks: { contrôle: niveau } }. */
export function effectiveGate(cfg = loadConfig()) {
  const checks = { ...(cfg.gate?.checks ?? {}) };
  if (modeOf(cfg) !== 'simple') return { mode: cfg.gate?.mode, checks };
  for (const id of SIMPLE_FLOOR) checks[id] = 'error';
  return { mode: 'enforce', checks };
}

/** Chemin relatif au dépôt, toujours avec des « / » (Windows compris). */
export const rel = (p) => relative(ROOT, resolve(ROOT, p)).split(sep).join('/');
export const read = (p) => readFileSync(join(ROOT, p), 'utf8');
export const exists = (p) => existsSync(join(ROOT, p));

/** Lance une commande et renvoie { code, out, ms }. Jamais d'exception. */
export function sh(cmd, { cwd = ROOT, timeout = 300_000, env } = {}) {
  const start = Date.now();
  const r = spawnSync(cmd, {
    cwd, shell: true, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env },
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const ms = Date.now() - start;
  if (r.error) return { code: 127, out: `${out}\n${r.error.message}`, ms };
  return { code: r.status ?? 1, out, ms };
}

export function hasTool(name) {
  const probe = process.platform === 'win32' ? `where ${name}` : `command -v ${name}`;
  return sh(probe, { timeout: 10_000 }).code === 0;
}

/** Fichiers suivis ou non ignorés par git ; repli sur un parcours du disque hors dépôt git. */
export function listFiles(dir = '.') {
  const r = sh(`git ls-files --cached --others --exclude-standard -- "${dir}"`, { timeout: 30_000 });
  if (r.code === 0) return r.out.split('\n').map((l) => l.trim()).filter(Boolean).filter((f) => exists(f));
  const found = [];
  const skip = new Set(['node_modules', '.git', '.godot', 'dist', 'build', '.venv', '__pycache__']);
  const walk = (d) => {
    for (const name of readdirSync(join(ROOT, d))) {
      if (skip.has(name)) continue;
      const p = d === '.' ? name : `${d}/${name}`;
      if (p === '.claude/state') continue;
      if (statSync(join(ROOT, p)).isDirectory()) walk(p); else found.push(p);
    }
  };
  if (exists(dir)) walk(dir);
  return found;
}

/** Fichiers modifiés par rapport à HEAD, plus les fichiers non suivis. */
export function changedFiles() {
  const files = new Set();
  for (const cmd of ['git diff --name-only HEAD', 'git ls-files --others --exclude-standard']) {
    const r = sh(cmd, { timeout: 30_000 });
    if (r.code === 0) r.out.split('\n').map((l) => l.trim()).filter(Boolean).forEach((f) => files.add(f));
  }
  return [...files].filter((f) => exists(f));
}

export function baseRef() {
  if (process.env.GITHUB_BASE_REF) return `origin/${process.env.GITHUB_BASE_REF}`;
  for (const ref of ['origin/main', 'main', 'origin/master', 'master']) {
    if (sh(`git rev-parse --verify --quiet ${ref}`, { timeout: 10_000 }).code === 0) return ref;
  }
  return null;
}

export function currentBranch() {
  if (process.env.GITHUB_HEAD_REF) return process.env.GITHUB_HEAD_REF;
  const r = sh('git rev-parse --abbrev-ref HEAD', { timeout: 10_000 });
  return r.code === 0 ? r.out.trim() : null;
}

export function writeLog(name, content) {
  const dir = join(STATE_DIR, 'logs');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, `${name.replace(/[^\w.-]+/g, '-').replace(/-+$/, '')}.log`);
  writeFileSync(p, content);
  return rel(p);
}

export const ok = (summary = 'ok') => ({ ok: true, summary, details: '' });
export const fail = (summary, details = '') => ({ ok: false, summary, details: Array.isArray(details) ? details.join('\n') : details });
export const skipped = (summary) => ({ ok: true, skipped: true, summary, details: '' });

/** Glob minimal : **, *, ?, {a,b}. */
export function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { const end = glob.indexOf('}', i); re += `(?:${glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`; i = end; }
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
export const matchGlob = (path, globs) => [globs].flat().some((g) => globToRegex(g).test(path));

/**
 * Fichiers de gouvernance. Une entrée finissant par « / » protège un dossier ; une entrée sans « / »
 * protège ce nom de fichier partout dans le dépôt ; sinon chemin exact.
 */
export function isProtected(relPath, cfg = loadConfig()) {
  const p = relPath.replace(/^\.\//, '');
  if (p.startsWith('.claude/state/') || p === '.claude/settings.local.json') return false;
  const base = p.split('/').pop();
  return (cfg.protectedPaths ?? []).some((entry) => {
    if (entry.includes('*')) return globToRegex(entry).test(p);
    if (entry.endsWith('/')) return p.startsWith(entry);
    if (!entry.includes('/')) return base === entry;
    return p === entry;
  });
}
/**
 * Fichiers suivis par integrity.lock. Les approbations (une par spec) sont protégées en écriture comme le reste, mais
 * restent hors du verrou : deux branches qui approuvent chacune une spec ne doivent pas modifier le même fichier.
 */
export const APPROVALS_DIR = 'docs/quality/approvals';
export const protectedFiles = (cfg = loadConfig()) => listFiles('.').filter((f) => isProtected(f, cfg) && f !== 'checks/integrity.lock' && !f.startsWith(`${APPROVALS_DIR}/`));

/** En-tête YAML simple (clé: valeur) d'un fichier markdown. */
export function frontmatter(text) {
  if (!text.startsWith('---')) return { head: null, data: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end < 0) return { head: null, data: {}, body: text };
  const head = text.slice(3, end);
  const data = {};
  for (const m of head.matchAll(/^([\w-]+):[ \t]*(.*)$/gm)) data[m[1]] = m[2].trim();
  return { head, data, body: text.slice(end + 4) };
}

export function specMeta(path) {
  const { data } = frontmatter(read(path));
  return { id: data.id, titre: data.titre, statut: data.statut, path };
}
/* Specs : les specs ouvertes et les dernières specs closes vivent dans docs/specs/ ; les autres dans docs/specs/archive/. */
export const SPEC_DIR = 'docs/specs';
export const ARCHIVE_DIR = 'docs/specs/archive';
export const SPEC_ID = /^SPEC-\d{4,}$/;
const SPEC_FILE = /^SPEC-(\d{4,})(?:\D.*)?\.md$/;
const CLOSED = ['terminée', 'abandonnée'];
const specNumber = (name) => Number((String(name).match(/SPEC-(\d{4,})/) ?? [])[1]);
function specFiles(dir) {
  if (!exists(dir)) return [];
  return readdirSync(join(ROOT, dir)).filter((f) => SPEC_FILE.test(f)).sort((a, b) => specNumber(a) - specNumber(b) || (a < b ? -1 : 1));
}

/** Specs par numéro croissant. Sans option : les specs vivantes seulement ; { archived: true } ajoute les archives. */
export function listSpecs({ archived = false } = {}) {
  const live = specFiles(SPEC_DIR).map((f) => ({ ...specMeta(`${SPEC_DIR}/${f}`), archived: false }));
  if (!archived) return live;
  return [...specFiles(ARCHIVE_DIR).map((f) => ({ ...specMeta(`${ARCHIVE_DIR}/${f}`), archived: true })), ...live].sort((a, b) => specNumber(a.path) - specNumber(b.path));
}
export const archivedCount = () => specFiles(ARCHIVE_DIR).length;

/** Une spec par son identifiant, vivante ou archivée, sans ouvrir les autres. */
export function findSpec(id) {
  if (!SPEC_ID.test(String(id))) return null;
  const named = new RegExp(`^${id}(?!\\d)`);
  for (const dir of [SPEC_DIR, ARCHIVE_DIR]) {
    const f = specFiles(dir).find((x) => named.test(x));
    if (f) return { ...specMeta(`${dir}/${f}`), archived: dir === ARCHIVE_DIR };
  }
  return listSpecs().find((s) => s.id === id) ?? null;
}

/** Au-delà de cette valeur, un numéro de spec est un horodatage (AAMMJJHHMMSS), pas un rang dans la suite. */
const SEQUENCE_LIMIT = 100_000_000;
/** Vrai si les identifiants doivent venir de l'heure : plusieurs sessions créent des specs en même temps. */
export function stampedSpecIds(cfg = loadConfig(), env = process.env) {
  const mode = cfg.specs?.numbering ?? 'auto';
  return mode === 'horodatage' || (mode === 'auto' && env.CLAUDE_CODE_REMOTE === 'true');
}
/**
 * Prochain identifiant libre, archives comprises.
 * - En suite (travail local) : SPEC-0001 … SPEC-9999, SPEC-10000, …
 * - En horodatage (fils cloud en parallèle, ou specs.numbering = "horodatage") : SPEC-AAMMJJHHMMSS, en temps
 *   universel. Deux fils qui créent une spec au même moment, chacun sur sa branche, ne tirent pas le même numéro,
 *   et l'ordre numérique reste l'ordre de création.
 */
export function nextSpecId({ cfg = loadConfig(), env = process.env, now = new Date() } = {}) {
  const numbers = [SPEC_DIR, ARCHIVE_DIR].flatMap(specFiles).map(specNumber);
  if (stampedSpecIds(cfg, env)) {
    const two = (n) => String(n).padStart(2, '0');
    let n = Number(`${two(now.getUTCFullYear() % 100)}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}${two(now.getUTCHours())}${two(now.getUTCMinutes())}${two(now.getUTCSeconds())}`);
    while (numbers.includes(n)) n += 1;
    return `SPEC-${n}`;
  }
  const max = Math.max(0, ...numbers.filter((n) => n < SEQUENCE_LIMIT));
  return `SPEC-${String(max + 1).padStart(4, '0')}`;
}
/** Prochain identifiant d'ADR : même principe que les specs (suite en local, heure dans un fil cloud). */
export function nextAdrId({ cfg = loadConfig(), env = process.env, now = new Date() } = {}) {
  let names = [];
  try { names = readdirSync(join(ROOT, 'docs', 'adr')); } catch { names = []; }
  const numbers = names.map((n) => Number((n.match(/^ADR-(\d{4,})/) ?? [])[1])).filter(Number.isFinite);
  if (stampedSpecIds(cfg, env)) {
    const two = (n) => String(n).padStart(2, '0');
    let n = Number(`${two(now.getUTCFullYear() % 100)}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}${two(now.getUTCHours())}${two(now.getUTCMinutes())}${two(now.getUTCSeconds())}`);
    while (numbers.includes(n)) n += 1;
    return `ADR-${n}`;
  }
  const max = Math.max(0, ...numbers.filter((n) => n < SEQUENCE_LIMIT));
  return `ADR-${String(max + 1).padStart(4, '0')}`;
}

/* Feuille de route : la liste de travail écrite par /vision, une ligne « - **F1 — Titre** : phrase (SPEC-NNNN) ». */
export const ROADMAP_FILE = 'docs/specs/feuille-de-route.md';
const ROADMAP_LINE = /^(\s*-\s*(?:\[[ xX]\]\s*)?\*\*(F\d+)\s*[—–-]\s*(.+?)\*\*\s*:?\s*(.*?))(?:\s*\((SPEC-\d{4,})\))?\s*$/;
/** Les lignes d'une feuille de route, à partir de son texte (celui du dossier, ou celui d'une branche distante). */
export const parseRoadmap = (text) => String(text).split('\n').map((line) => line.match(ROADMAP_LINE)).filter(Boolean)
  .map((m) => ({ id: m[2], titre: m[3].trim(), texte: m[4].trim(), spec: m[5] ?? null }));
export function roadmap() {
  if (!exists(ROADMAP_FILE)) return [];
  return parseRoadmap(read(ROADMAP_FILE));
}
/** Relie une ligne de la feuille de route à sa spec. */
export function linkRoadmap(featureId, specId) {
  if (!exists(ROADMAP_FILE)) return { ok: false, error: `${ROADMAP_FILE} n'existe pas.` };
  if (!SPEC_ID.test(String(specId)) || !findSpec(specId)) return { ok: false, error: `La spec ${specId ?? ''} n'existe pas.` };
  const other = roadmap().find((f) => f.spec === specId && f.id !== featureId);
  if (other) return { ok: false, error: `${specId} est déjà reliée à ${other.id}.` };
  let found = null;
  const lines = read(ROADMAP_FILE).split('\n').map((line) => {
    const m = line.match(ROADMAP_LINE);
    if (!m || m[2] !== featureId) return line;
    found = m[5] ?? '';
    return m[5] ? line : `${m[1]} (${specId})`;
  });
  if (found === null) return { ok: false, error: `${featureId} est absent de la feuille de route.` };
  if (found && found !== specId) return { ok: false, error: `${featureId} est déjà reliée à ${found}.` };
  writeFileSync(join(ROOT, ROADMAP_FILE), lines.join('\n'));
  return { ok: true };
}

/*
 * Spec active : celle qui est « en cours », sinon celle qui est « en revue ». Les hooks la demandent après chaque
 * action de l'agent : un pointeur dans .claude/state/ évite de rouvrir toutes les specs. Le pointeur n'est jamais cru
 * sur parole : la spec désignée est relue, et l'empreinte du dossier (noms, dates, tailles) détecte tout changement
 * fait ailleurs (éditeur, git, tableau de bord).
 */
const ACTIVE_FILE = join(STATE_DIR, 'active-spec.json');
const LIVE_PATH = /^docs\/specs\/SPEC-\d{4,}[^/]*\.md$/;
function liveSignature() {
  return specFiles(SPEC_DIR).map((f) => { const st = statSync(join(ROOT, SPEC_DIR, f)); return `${f}:${st.mtimeMs}:${st.ctimeMs}:${st.size}`; }).join('|');
}
export function activeSpec() {
  let ptr = null;
  try { ptr = JSON.parse(readFileSync(ACTIVE_FILE, 'utf8')); } catch { /* pas encore de pointeur */ }
  const pointed = ptr?.path && LIVE_PATH.test(ptr.path) && exists(ptr.path) ? { ...specMeta(ptr.path), archived: false } : null;
  if (pointed?.statut === 'en cours') return pointed;
  const sig = liveSignature();
  if (ptr && ptr.sig === sig && (ptr.path ? pointed?.statut === 'en revue' : true)) return pointed;
  const live = listSpecs();
  const found = live.find((s) => s.statut === 'en cours') ?? live.find((s) => s.statut === 'en revue') ?? null;
  try { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(ACTIVE_FILE, JSON.stringify({ path: found?.path ?? null, sig })); } catch { /* état non inscriptible : on recalculera */ }
  return found;
}

/**
 * Archive les specs closes (terminées ou abandonnées) au-delà des `specs.keepClosed` plus récentes, pour que le
 * dossier vivant reste petit quel que soit l'âge du projet. Renvoie les specs déplacées.
 */
export function archiveClosedSpecs(cfg = loadConfig()) {
  const keep = Math.max(0, Number(cfg.specs?.keepClosed ?? 20));
  const closed = listSpecs().filter((s) => CLOSED.includes(s.statut));
  const moved = [];
  for (const s of closed.slice(0, Math.max(0, closed.length - keep))) {
    const to = `${ARCHIVE_DIR}/${s.path.split('/').pop()}`;
    if (exists(to)) continue;
    mkdirSync(join(ROOT, ARCHIVE_DIR), { recursive: true });
    renameSync(join(ROOT, s.path), join(ROOT, to));
    moved.push({ id: s.id, from: s.path, to });
  }
  return moved;
}

/** Composantes fortement connexes de taille > 1 (Tarjan) dans { noeud: [voisins] }. */
export function findCycles(graph) {
  let index = 0;
  const stack = []; const onStack = new Set(); const idx = new Map(); const low = new Map(); const cycles = [];
  const strong = (v) => {
    idx.set(v, index); low.set(v, index); index += 1; stack.push(v); onStack.add(v);
    for (const w of graph[v] ?? []) {
      if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1 || (graph[v] ?? []).includes(v)) cycles.push(comp.reverse());
    }
  };
  for (const v of Object.keys(graph)) if (!idx.has(v)) strong(v);
  return cycles;
}

/** Langage d'un fichier d'après son extension : [nom, définition] ou null. */
export function langOf(file, cfg = loadConfig()) {
  for (const [name, lang] of Object.entries(cfg.languages)) if (lang.ext?.some((e) => file.endsWith(e))) return [name, lang];
  return null;
}
export const isTestFile = (file, cfg = loadConfig()) => {
  const l = langOf(file, cfg);
  return Boolean(l?.[1].test && new RegExp(l[1].test).test(file));
};

/** Pile à laquelle appartient un fichier (préfixe de chemin le plus long), ou null. */
export function stackOf(file, cfg = loadConfig()) {
  let best = null;
  for (const s of cfg.stacks) {
    const prefix = s.path === '.' ? '' : `${s.path.replace(/\/$/, '')}/`;
    if (file.startsWith(prefix) && (!best || prefix.length > best.prefix.length)) best = { stack: s, prefix };
  }
  return best?.stack ?? null;
}
export const stackPrefix = (stack) => (stack.path && stack.path !== '.' ? `${stack.path.replace(/\/$/, '')}/` : '');

/**
 * Vrai si le fichier n'est pas du code du projet : fichier de gouvernance (protégé), documentation du template,
 * dépendance ou dossier généré. Un dossier du projet qui s'appelle scripts/ ou tools/ reste analysé.
 */
export function isIgnoredPath(file, stack, cfg = loadConfig()) {
  if (isProtected(file, cfg) || ROOT_DOC_DIRS.includes(file.split('/')[0])) return true;
  const ignored = new Set([...BUILD_DIRS, ...(stack?.ignore ?? [])]);
  return file.slice(stack ? stackPrefix(stack).length : 0).split('/').slice(0, -1).some((seg) => ignored.has(seg));
}

/** Fichiers de code d'une pile : extensions de ses langages, hors fichiers ignorés. */
export function stackFiles(stack, cfg = loadConfig()) {
  const prefix = stackPrefix(stack);
  const names = stack.languages?.length ? stack.languages : Object.keys(cfg.languages);
  const exts = names.flatMap((n) => cfg.languages[n]?.ext ?? []);
  const others = cfg.stacks.filter((s) => s !== stack && stackPrefix(s).startsWith(prefix) && stackPrefix(s) !== prefix).map(stackPrefix);
  const roots = (stack.source ?? []).map((d) => `${d.replace(/\/$/, '')}/`);
  return listFiles(stack.path || '.').filter((f) => {
    if (!exts.some((e) => f.endsWith(e))) return false;
    if (roots.length && !roots.some((r) => f.startsWith(r))) return false;
    if (others.some((o) => f.startsWith(o))) return false;
    return !isIgnoredPath(f, stack, cfg);
  });
}

/**
 * Neutralise commentaires et (option) contenus de chaînes en conservant les retours à la ligne, pour que les
 * numéros de ligne restent valables. Renvoie { code, commentLines, comments } ; chaque commentaire : { line, text }.
 */
export function stripCode(text, lang, { keepStrings = false } = {}) {
  const block = lang.blockComment; const line = lang.lineComment;
  const strings = lang.strings ?? ['"', "'"];
  let out = ''; let i = 0; const commentLines = new Set(); const comments = []; let lineNo = 1;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < text.length) {
    if (block && text.startsWith(block[0], i)) {
      const end = text.indexOf(block[1], i + block[0].length);
      const stop = end < 0 ? text.length : end + block[1].length;
      const chunk = text.slice(i, stop);
      for (let k = 0; k <= (chunk.match(/\n/g) ?? []).length; k += 1) commentLines.add(lineNo + k);
      comments.push({ line: lineNo, text: chunk });
      lineNo += (chunk.match(/\n/g) ?? []).length; out += blank(chunk); i = stop; continue;
    }
    if (line && text.startsWith(line, i)) {
      const end = text.indexOf('\n', i); const stop = end < 0 ? text.length : end;
      commentLines.add(lineNo); comments.push({ line: lineNo, text: text.slice(i, stop) });
      out += blank(text.slice(i, stop)); i = stop; continue;
    }
    const quote = strings.find((q) => text.startsWith(q, i));
    if (quote) {
      let j = i + quote.length; let closed = true;
      while (j < text.length && !text.startsWith(quote, j)) {
        if (quote.length === 1 && quote !== '`' && text[j] === '\n') { closed = false; break; }
        if (text[j] === '\\') j += 1;
        j += 1;
      }
      if (j >= text.length) closed = false;
      const stop = closed ? j + quote.length : Math.min(j, text.length);
      const chunk = text.slice(i, stop);
      lineNo += (chunk.match(/\n/g) ?? []).length;
      const inner = chunk.slice(quote.length, closed ? chunk.length - quote.length : chunk.length);
      out += keepStrings ? chunk : quote + blank(inner) + (closed ? quote : '');
      i = stop; continue;
    }
    if (text[i] === '\n') lineNo += 1;
    out += text[i]; i += 1;
  }
  return { code: out, commentLines, comments };
}

export const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** Motifs de secrets courants (clé, jeton, identifiant écrit en dur). */
export const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'clé AWS'],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}/, "clé d'API (OpenAI / Anthropic)"],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/, 'jeton GitHub'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'jeton Slack'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'clé Google'],
  [/\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["'][^"'\s${}<>]{12,}["']/i, 'identifiant écrit en dur'],
];
