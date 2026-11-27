#!/usr/bin/env node
// Sélection de contexte sans saturer la fenêtre : au lieu de lire des fichiers entiers, l'agent demande
//   node tools/ctx.mjs map [--mention Nom,autre] [--focus chemin,…] [--budget 6000]   carte du dépôt classée (PageRank personnalisé)
//   node tools/ctx.mjs symbol <Nom>                                                  extraction ciblée d'une définition
//   node tools/ctx.mjs kb <mots…>                                                    recherche dans la mémoire froide
//   node tools/ctx.mjs diagram [--write]                                             diagramme des dépendances (docs/CARTE.md)
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, STATE_DIR, loadConfig, read, exists, changedFiles, listFiles, globToRegex } from '../checks/lib.mjs';
import { buildIndex, filesInDir } from '../checks/index.mjs';

const DAMPING = 0.85; // facteur d'amortissement d
const BOOST_FOCUS = 50; // fichiers ouverts ou modifiés
const BOOST_MENTION = 10; // symboles mentionnés dans la discussion

/** Dernière session : fichiers touchés et symboles mentionnés (écrits par les hooks). */
function sessionHints() {
  const hints = { focus: [], mentions: [] };
  if (!existsSync(STATE_DIR)) return hints;
  const newest = (prefix) => readdirSync(STATE_DIR).filter((f) => f.startsWith(prefix)).map((f) => ({ f, m: statSync(join(STATE_DIR, f)).mtimeMs })).sort((a, b) => b.m - a.m)[0]?.f;
  const trace = newest('trace-');
  if (trace) {
    const lines = readFileSync(join(STATE_DIR, trace), 'utf8').split('\n').filter(Boolean).slice(-200);
    for (const l of lines) { try { const e = JSON.parse(l); if (/^(Edit|Write|MultiEdit|Read)$/.test(e.tool) && e.target) hints.focus.push(e.target); } catch { /* ligne partielle */ } }
  }
  const state = newest('session-');
  if (state) { try { hints.mentions = JSON.parse(readFileSync(join(STATE_DIR, state), 'utf8')).mentions ?? []; } catch { /* état absent */ } }
  return hints;
}

/** PageRank personnalisé sur le graphe fichiers ↔ symboles : r = (1 - d)·p + d·M·r. */
export function repoMap({ mention = [], focus = [], budget } = {}) {
  const cfg = loadConfig();
  const index = buildIndex(cfg);
  const files = Object.keys(index.files);
  if (!files.length) return 'Aucun fichier de code indexé (pile non initialisée ?).';
  const hints = sessionHints();
  const focusSet = new Set([...focus, ...changedFiles(), ...hints.focus]);
  const mentions = new Set([...mention, ...hints.mentions]);

  const owners = new Map();
  for (const f of files) for (const d of index.files[f].defs) owners.set(d.name, [...(owners.get(d.name) ?? []), f]);
  const weights = new Map(files.map((f) => [f, new Map()]));
  const link = (from, to, w) => { if (from !== to && weights.has(to)) weights.get(from).set(to, (weights.get(from).get(to) ?? 0) + w); };
  for (const e of index.edges) for (const to of e.to ? [e.to] : e.toDir ? filesInDir(index, e.toDir) : []) link(e.from, to, 1);
  const refs = new Map();
  for (const f of files) {
    for (const [name, count] of Object.entries(index.files[f].idents)) {
      const own = owners.get(name);
      if (!own || own.length > 5) continue;
      const unique = [...new Set(own)];
      for (const to of unique) {
        if (to === f) continue;
        link(f, to, (Math.min(count, 5) / unique.length) * (name.length >= 8 ? 2 : 1) * (mentions.has(name) ? BOOST_MENTION : 1));
        refs.set(`${to}#${name}`, (refs.get(`${to}#${name}`) ?? 0) + count);
      }
    }
  }
  const p = new Map(files.map((f) => {
    let w = 1;
    if (focusSet.has(f)) w *= BOOST_FOCUS;
    if (index.files[f].defs.some((d) => mentions.has(d.name)) || [...mentions].some((m) => m.includes('/') && f.endsWith(m))) w *= BOOST_MENTION;
    return [f, w];
  }));
  const pSum = [...p.values()].reduce((a, b) => a + b, 0);
  for (const f of files) p.set(f, p.get(f) / pSum);
  let r = new Map(p);
  for (let iter = 0; iter < 40; iter += 1) {
    const next = new Map(files.map((f) => [f, (1 - DAMPING) * p.get(f)]));
    let dangling = 0;
    for (const f of files) {
      const out = weights.get(f);
      const total = [...out.values()].reduce((a, b) => a + b, 0);
      if (!total) { dangling += r.get(f); continue; }
      for (const [to, w] of out) next.set(to, next.get(to) + DAMPING * r.get(f) * (w / total));
    }
    for (const f of files) next.set(f, next.get(f) + DAMPING * dangling * p.get(f));
    r = next;
  }
  const ranked = files.sort((a, b) => r.get(b) - r.get(a));
  const limit = budget ?? cfg.context?.mapBudgetChars ?? 6000;
  const out = [`Carte du dépôt — ${files.length} fichiers, classés par pertinence (${focusSet.size} en cours, ${mentions.size} symbole(s) mentionné(s))`];
  let used = out[0].length;
  for (const f of ranked) {
    const info = index.files[f];
    const defs = [...info.defs].sort((a, b) => (refs.get(`${f}#${b.name}`) ?? 0) - (refs.get(`${f}#${a.name}`) ?? 0)).slice(0, 8);
    const block = [`${f}${info.layer ? ` [${info.layer}]` : ''}${focusSet.has(f) ? ' *' : ''}`, ...(defs.length ? [`    ${defs.map((d) => `${d.name}:${d.line}`).join('  ')}`] : [])].join('\n');
    if (used + block.length > limit) { out.push(`… ${ranked.length - ranked.indexOf(f)} fichier(s) de plus (augmenter --budget, ou cibler avec « symbol »)`); break; }
    out.push(block); used += block.length;
  }
  return out.join('\n');
}

/** Extraction ciblée : la définition d'un symbole, sans lire le fichier entier. */
export function symbol(name) {
  const cfg = loadConfig();
  const index = buildIndex(cfg);
  const out = [];
  for (const [f, info] of Object.entries(index.files)) {
    const sorted = [...info.defs].sort((a, b) => a.line - b.line);
    for (const d of sorted.filter((x) => x.name === name)) {
      const nextDef = sorted.find((x) => x.line > d.line)?.line ?? info.lines + 1;
      const end = Math.min(nextDef - 1, d.line + 39);
      const body = read(f).split('\n').slice(d.line - 1, end).map((l, i) => `${String(d.line + i).padStart(5)}  ${l}`);
      while (body.length && !body[body.length - 1].slice(7).trim()) body.pop();
      out.push(`${f}:${d.line}-${d.line + body.length - 1}${info.layer ? ` [${info.layer}]` : ''}`, ...body, '');
    }
  }
  if (!out.length) return `Aucune définition de « ${name} ». Essayer : node tools/ctx.mjs map --mention ${name}`;
  const users = Object.entries(index.files).filter(([, info]) => info.idents[name] && !info.defs.some((d) => d.name === name)).map(([f]) => f);
  out.push(`Utilisé dans ${users.length} fichier(s)${users.length ? ` : ${users.slice(0, 12).join(', ')}${users.length > 12 ? ' …' : ''}` : ''}`);
  return out.join('\n');
}

const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const tokens = (s) => fold(s).match(/[a-z0-9_-]{2,}/g) ?? [];

/** Mémoire froide : recherche classée (BM25) dans la base de connaissances, sans jamais la charger en entier. */
export function kbSearch(query, limit = 8) {
  const dirs = ['docs/knowledge', 'docs/adr', 'docs/domain', 'docs/specs', 'docs/traces'];
  const units = [];
  for (const f of dirs.filter(exists).flatMap((d) => listFiles(d)).filter((x) => x.endsWith('.md') && !/_TEMPLATE|README/.test(x))) {
    let heading = '';
    read(f).replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' ')).split('\n').forEach((line, i) => {
      if (/^#+\s/.test(line)) { heading = line.replace(/^#+\s*/, ''); return; }
      if (line.trim().length < 8 || /^[-|: ]+$/.test(line)) return;
      units.push({ f, line: i + 1, text: line.trim(), toks: tokens(`${heading} ${line}`) });
    });
  }
  const q = [...new Set(tokens(query))];
  if (!q.length || !units.length) return 'Aucun résultat.';
  const avg = units.reduce((a, u) => a + u.toks.length, 0) / units.length;
  const df = Object.fromEntries(q.map((t) => [t, units.filter((u) => u.toks.includes(t)).length]));
  const scored = units.map((u) => {
    let score = 0;
    for (const t of q) {
      const tf = u.toks.filter((x) => x === t).length;
      if (!tf) continue;
      const idf = Math.log(1 + (units.length - df[t] + 0.5) / (df[t] + 0.5));
      score += idf * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (u.toks.length / avg))));
    }
    return { ...u, score };
  }).filter((u) => u.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  if (!scored.length) return `Aucun résultat pour « ${query} ».`;
  return scored.map((u) => `${u.f}:${u.line}  ${u.text.slice(0, 220)}`).join('\n');
}

/** Diagramme des dépendances entre couches : garde le modèle mental de l'humain à jour. */
export function diagram({ write = false } = {}) {
  const cfg = loadConfig();
  const index = buildIndex(cfg);
  const out = ['# Carte du projet', '', '_Générée par `node tools/ctx.mjs diagram --write`. Ne pas modifier à la main._', ''];
  for (const stack of cfg.stacks) {
    const name = stack.name ?? stack.preset ?? stack.path;
    const mineFiles = Object.entries(index.files).filter(([, i]) => i.stack === stack && !i.test);
    const count = {}; const links = {};
    const group = (f, info) => info.layer ?? ((stack.composition ?? []).some((g) => globToRegex(g).test(f)) ? 'composition' : 'hors couche');
    for (const [f, info] of mineFiles) count[group(f, info)] = (count[group(f, info)] ?? 0) + 1;
    for (const e of index.edges) {
      const from = index.files[e.from];
      if (from.stack !== stack || from.test || !e.toLayer || !from.layer || e.toLayer === from.layer) continue;
      links[`${from.layer}>${e.toLayer}`] = (links[`${from.layer}>${e.toLayer}`] ?? 0) + 1;
    }
    out.push(`## Pile « ${name} » — ${mineFiles.length} fichiers`, '', '```mermaid', 'graph TD');
    const id = (l) => l.replace(/\W+/g, '_');
    for (const [layer, n] of Object.entries(count)) out.push(`  ${id(layer)}["${layer}<br/>${n} fichier(s)"]`);
    for (const [k, n] of Object.entries(links)) { const [a, b] = k.split('>'); out.push(`  ${id(a)} -->|${n}| ${id(b)}`); }
    out.push('```', '');
    const fan = {};
    for (const e of index.edges) if (index.files[e.from].stack === stack && (e.to || e.toDir)) (fan[e.from] ??= new Set()).add(e.to ?? e.toDir);
    const top = Object.entries(fan).sort((a, b) => b[1].size - a[1].size).slice(0, 8);
    if (top.length) out.push('Fichiers les plus couplés (dépendances sortantes) :', '', ...top.map(([f, s]) => `- \`${f}\` → ${s.size}`), '');
  }
  const text = out.join('\n');
  if (write) { writeFileSync(join(ROOT, 'docs/CARTE.md'), `${text}\n`); return 'docs/CARTE.md mis à jour.'; }
  return text;
}

/** Dépendances entre couches, sous forme de données (pour le tableau de bord). */
export function diagramData() {
  const cfg = loadConfig({ fresh: true });
  const index = buildIndex(cfg);
  return cfg.stacks.map((stack) => {
    const mine = Object.entries(index.files).filter(([, i]) => i.stack === stack && !i.test);
    const group = (f, info) => info.layer ?? ((stack.composition ?? []).some((g) => globToRegex(g).test(f)) ? 'composition' : Object.keys(stack.layers ?? {}).length ? 'hors couche' : 'code');
    const layers = {}; const links = {}; const fan = {};
    for (const [f, info] of mine) layers[group(f, info)] = (layers[group(f, info)] ?? 0) + 1;
    for (const e of index.edges) {
      const from = index.files[e.from];
      if (from.stack !== stack || from.test) continue;
      if (e.to || e.toDir) (fan[e.from] ??= new Set()).add(e.to ?? e.toDir);
      if (e.toLayer && from.layer && e.toLayer !== from.layer) links[`${from.layer}>${e.toLayer}`] = (links[`${from.layer}>${e.toLayer}`] ?? 0) + 1;
    }
    return {
      name: stack.name ?? stack.preset ?? stack.path, path: stack.path, files: mine.length,
      declared: Object.entries(stack.layers ?? {}).map(([name, l]) => ({ name, description: l.description ?? '', mayImport: l.mayImport ?? [] })),
      layers, links: Object.entries(links).map(([k, n]) => ({ from: k.split('>')[0], to: k.split('>')[1], n, allowed: (stack.layers[k.split('>')[0]]?.mayImport ?? []).includes(k.split('>')[1]) })),
      top: Object.entries(fan).sort((a, b) => b[1].size - a[1].size).slice(0, 8).map(([file, set]) => ({ file, n: set.size })),
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const list = (name) => (opt(name) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const positional = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1] ?? '').startsWith('--'));
  if (cmd === 'map') console.log(repoMap({ mention: list('--mention'), focus: list('--focus'), budget: opt('--budget') ? Number(opt('--budget')) : undefined }));
  else if (cmd === 'symbol' && positional[0]) console.log(symbol(positional[0]));
  else if (cmd === 'kb' && positional.length) console.log(kbSearch(positional.join(' ')));
  else if (cmd === 'diagram') console.log(diagram({ write: rest.includes('--write') }));
  else { console.log('Usage : node tools/ctx.mjs map | symbol <Nom> | kb <mots> | diagram [--write]'); process.exit(1); }
}
