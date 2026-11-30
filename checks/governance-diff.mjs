#!/usr/bin/env node
// Garde-fou de CI qui ne se trouve pas dans la PR : lancé par .github/workflows/governance.yml (pull_request_target),
// il tourne avec le code et la configuration de la branche de base. Il liste, par l'API GitHub, les fichiers que la
// PR modifie et échoue si l'un d'eux est un fichier de gouvernance (project.config.json → protectedPaths de la base).
// Une PR ne peut donc ni assouplir un contrôle ni recalculer integrity.lock sans qu'un humain le voie : elle reste
// rouge, et c'est l'humain qui décide de la fusionner. Le code de la PR n'est jamais exécuté.
import { appendFileSync } from 'node:fs';
import { APPROVALS_DIR, isProtected, loadConfig } from './lib.mjs';

const { GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, GITHUB_STEP_SUMMARY, GITHUB_API_URL = 'https://api.github.com' } = process.env;
if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !/^\d+$/.test(PR_NUMBER ?? '')) {
  console.error('GITHUB_TOKEN, GITHUB_REPOSITORY et PR_NUMBER sont requis (ce script tourne en CI).');
  process.exit(1);
}

async function changedFiles() {
  const files = [];
  for (let page = 1; page <= 30; page += 1) {
    const res = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/pulls/${PR_NUMBER}/files?per_page=100&page=${page}`, {
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (!res.ok) throw new Error(`API GitHub : ${res.status} ${await res.text()}`);
    const batch = await res.json();
    files.push(...batch);
    if (batch.length < 100) return files;
  }
  throw new Error('plus de 3 000 fichiers modifiés : liste incomplète, vérification impossible');
}

const cfg = loadConfig();
const touched = [];
const approvals = [];
for (const f of await changedFiles()) {
  for (const path of [f.filename, f.previous_filename].filter(Boolean)) {
    // Les approbations de specs sont écrites par l'humain depuis son tableau de bord et voyagent avec la PR de la spec :
    // elles sont signalées sans faire échouer le contrôle (elles sont aussi hors de integrity.lock).
    if (path.startsWith(`${APPROVALS_DIR}/`)) approvals.push(`${f.status.padEnd(9)} ${path}`);
    else if (isProtected(path, cfg)) touched.push(`${f.status.padEnd(9)} ${path}`);
  }
}

const summary = touched.length
  ? [`### Gouvernance : ${touched.length} fichier(s) modifié(s)`, '',
    'Cette PR change les règles du jeu (constitution, configuration, contrôles, garde-fous, CI). Relis ces fichiers, puis',
    'fusionne toi-même si le changement est voulu. L\'agent ne peut pas faire passer ce contrôle au vert.', '',
    '```', ...touched, '```']
  : ['### Gouvernance : inchangée', '', 'Aucun fichier de gouvernance modifié.'];
if (approvals.length) summary.push('', `Approbations de spec dans cette PR (à reconnaître comme les tiennes) :`, '', '```', ...approvals, '```');
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
console.log(summary.join('\n'));
if (touched.length) {
  console.log(`::error title=Changement de gouvernance::${touched.length} fichier(s) de gouvernance modifié(s) : validation humaine requise avant fusion.`);
  process.exit(1);
}
