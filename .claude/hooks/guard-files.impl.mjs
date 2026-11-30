#!/usr/bin/env node
// PreToolUse(Edit|Write|MultiEdit|NotebookEdit) — critères de la porte non modifiables par l'agent, approbation des
// specs réservée à l'humain, pas de secret, pas d'instructions injectées dans la mémoire, et couche 4 :
// pas d'édition sans lecture préalable ni sur une lecture obsolète.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readInput, decide, repoPath, isProtected, loadConfig, newText, unlocked, readTrace, ROOT, modeOf, activeSpec, isSourceFile, HUMAN_PROOF } from './lib.mjs';
import { approvalOf } from '../../checks/approvals.mjs';
import { SECRET_PATTERNS } from '../../checks/lib.mjs';
import { scanInjection } from '../../checks/governance.mjs';

const input = readInput();
const rawPath = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
const rel = repoPath(rawPath);
const text = newText(input.tool_input);
const cfg = loadConfig();

if (!rel) decide(input, 'ask', `Écriture hors du dépôt : ${rawPath}. Est-ce voulu ?`);
if (unlocked()) process.exit(0);

if (isProtected(rel, cfg)) {
  decide(input, 'deny', `« ${rel} » est un fichier de gouvernance (configuration, constitution, critères de qualité, hooks, outils, CI). `
    + 'Tu ne peux pas le modifier. Écris une proposition dans docs/proposals/ (constat, règle proposée, exemple) et signale-la à l\'humain.');
}
if (HUMAN_PROOF.test(rel)) decide(input, 'deny', 'Ce fichier prouve que l\'humain a répondu à une question : il est écrit par les outils du projet, jamais par l\'agent. Pose ta question à l\'humain et attends sa réponse.');
if (/^docs\/traces\/.*\.review\.json$/.test(rel)) decide(input, 'deny', 'Le verdict de revue est écrit par le hook à partir de la réponse du sous-agent reviewer, jamais par l\'agent qui code.');
if (/(^|\/)\.env(\.|$)/.test(rel) && !rel.endsWith('.env.example')) decide(input, 'deny', 'Les fichiers .env contiennent des secrets : l\'agent ne les écrit pas. Mets à jour .env.example et demande à l\'humain.');

for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) decide(input, 'deny', `Contenu refusé : ${what} probable dans ${rel}. Les secrets passent par des variables d'environnement, jamais par le code.`);

// Mémoire persistante : des faits, jamais des instructions (altération de la mémoire, propagation entre agents).
if (/^(docs\/(knowledge|domain|adr|traces)|prompts)\//.test(rel)) {
  const found = scanInjection(text);
  if (found.length) decide(input, 'deny', `Contenu refusé dans ${rel} : ${found.join(', ')}. La mémoire du projet contient des faits, pas des instructions adressées à un agent.`);
}

// Une spec archivée est close : les hooks ne la suivent plus, elle ne se modifie donc plus.
if (/^docs\/specs\/archive\//.test(rel)) {
  decide(input, 'deny', `${rel} est une spec archivée : elle est close et ne se modifie plus. Un nouveau besoin passe par une nouvelle spec (/spec), qui peut citer l'ancienne.`);
}

// Seul l'humain approuve une spec (la spec est le contrat).
if (/^docs\/specs\/SPEC-\d{4,}/.test(rel) && /^statut:\s*approuvée\s*$/m.test(text)) {
  const p = join(ROOT, rel);
  const current = existsSync(p) ? (readFileSync(p, 'utf8').match(/^statut:\s*(.+)$/m) ?? [])[1]?.trim() : null;
  if (!current || current === 'brouillon') {
    decide(input, 'deny', modeOf(cfg) === 'simple'
      ? 'Une spec ne passe pas à « approuvée » à la main. En mode simple, c\'est node tools/auto.mjs engage SPEC-NNNN <10 notes de risque> qui la valide, ou qui te dit quoi demander à l\'humain.'
      : 'Seul l\'humain approuve une spec, depuis le tableau de bord (node tools/dashboard.mjs) ou node tools/approve.mjs. Laisse-la en « brouillon », résume-la en langage courant et demande-lui de la relire.');
  }
}

// Mode simple : personne ne relit la spec avant le code, donc le code n'existe pas sans spec validée. C'est ce refus
// qui garde le développement piloté par la spec quand l'humain n'enchaîne plus les commandes lui-même.
if (modeOf(cfg) === 'simple' && isSourceFile(rel, cfg)) {
  const spec = activeSpec();
  if (!spec) decide(input, 'deny', `Mode simple : pas de code sans spec. Aucune spec n'est « en cours » : passe par la skill auto (/auto <demande>), qui écrit la spec, la valide (node tools/auto.mjs engage), puis la passe à « en cours » avant ${rel}.`);
  const { state } = approvalOf(spec, undefined, cfg);
  if (state !== 'valide') decide(input, 'deny', `Mode simple : ${spec.id} n'a pas de validation à jour (${state === 'aucune' ? 'jamais validée' : 'contrat modifié depuis la validation'}). Relance node tools/auto.mjs engage ${spec.id} <10 notes de risque> avant de modifier ${rel}.`);
}

// Pas d'édition sans lecture préalable, ni sur une lecture obsolète (le fichier a changé depuis).
const abs = join(ROOT, rel);
if (input.session_id && existsSync(abs) && input.tool_name !== 'NotebookEdit') {
  const last = readTrace(input.session_id).filter((e) => e.target === rel && typeof e.mtime === 'number').pop();
  if (!last) decide(input, 'deny', `Lis d'abord ${rel} (outil Read) avant de le modifier : pas d'édition sans lecture préalable.`);
  if (statSync(abs).mtimeMs > last.mtime + 2) {
    decide(input, 'deny', `${rel} a changé depuis ta dernière lecture (lecture obsolète) : relis-le avant de le modifier.`);
  }
}
process.exit(0);
