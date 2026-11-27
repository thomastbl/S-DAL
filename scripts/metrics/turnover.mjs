#!/usr/bin/env node
// Taux de renouvellement du code (code turnover) : part des lignes ajoutées par un commit qui ont
// déjà été réécrites ou supprimées. Du code qui passe la CI puis disparaît deux semaines plus tard
// signale une duplication masquée ou des conventions non respectées.
//
//   node scripts/metrics/turnover.mjs [--min-age 14] [--max-age 60]
//
// Les commits de l'agent sont reconnus à leur trailer « Co-Authored-By: Claude » : la comparaison
// agent / humain est le chiffre à surveiller.
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sh } from '../../checks/lib.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i >= 0 ? Number(process.argv[i + 1]) : def; };
const minAge = arg('--min-age', 14);
const maxAge = arg('--max-age', 60);
const IGNORED = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|go\.sum|.*\.lock)$|^docs\/|\.md$/;

const log = sh(`git log --no-merges --since="${maxAge} days ago" --until="${minAge} days ago" "--format=%H%x09%ae%x09%s%x09%(trailers:key=Co-Authored-By,valueonly,separator=%x2C)"`);
if (log.code !== 0) { console.error(log.out); process.exit(1); }

const commits = new Map();
for (const line of log.out.split('\n').filter(Boolean)) {
  const [sha, email, subject, coauthors = ''] = line.split('\t');
  const agent = /claude|anthropic/i.test(`${email} ${coauthors}`);
  const files = {};
  const stat = sh(`git show --numstat --format= ${sha}`);
  for (const row of stat.out.split('\n').filter(Boolean)) {
    const [added, , file] = row.split('\t');
    if (!file || added === '-' || IGNORED.test(file)) continue;
    files[file] = Number(added);
  }
  const added = Object.values(files).reduce((a, b) => a + b, 0);
  if (added) commits.set(sha, { sha, subject, agent, added, files, surviving: 0 });
}

if (!commits.size) {
  console.log(`Aucun commit de code entre ${maxAge} et ${minAge} jours : rien à mesurer pour l'instant.`);
  process.exit(0);
}

// Lignes encore présentes dans HEAD, attribuées à leur commit d'origine (-M : déplacements ignorés).
const touched = new Set([...commits.values()].flatMap((c) => Object.keys(c.files)));
for (const file of touched) {
  if (!existsSync(join(ROOT, file))) continue;
  const blame = sh(`git blame -w -M --line-porcelain HEAD -- "${file}"`, { timeout: 120_000 });
  for (const m of blame.out.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) {
    const c = commits.get(m[1]);
    if (c) c.surviving += 1;
  }
}

const rate = (list) => {
  const added = list.reduce((a, c) => a + c.added, 0);
  const kept = list.reduce((a, c) => a + Math.min(c.surviving, c.added), 0);
  return added ? `${((1 - kept / added) * 100).toFixed(1)} % (${added} lignes ajoutées)` : '—';
};
const all = [...commits.values()];
const worst = all.map((c) => ({ ...c, t: 1 - Math.min(c.surviving, c.added) / c.added }))
  .sort((a, b) => b.t - a.t).slice(0, 10);

const md = [
  `### Code turnover — commits âgés de ${minAge} à ${maxAge} jours`, '',
  '| Population | Turnover |', '|---|---|',
  `| Tous | ${rate(all)} |`,
  `| Agent | ${rate(all.filter((c) => c.agent))} |`,
  `| Humain | ${rate(all.filter((c) => !c.agent))} |`, '',
  '**Commits les plus réécrits**', '',
  '| Commit | Auteur | Turnover | Sujet |', '|---|---|---|---|',
  ...worst.map((c) => `| ${c.sha.slice(0, 8)} | ${c.agent ? 'agent' : 'humain'} | ${(c.t * 100).toFixed(0)} % | ${c.subject.replace(/\|/g, '/')} |`),
  '', 'Lecture : un turnover agent nettement supérieur au turnover humain indique que la spec ou les règles',
  'd\'architecture laissent passer du code jetable. Regarder les commits ci-dessus en premier.',
].join('\n');

console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
