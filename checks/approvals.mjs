// Approbation vérifiable des specs. Une spec n'est « approuvée » que si un humain l'a validée depuis le tableau de
// bord ou la commande tools/approve.mjs : l'approbation est enregistrée, avec l'empreinte du contrat approuvé, dans un
// registre que l'agent ne peut pas modifier. Changer le statut à la main, ou réécrire le contrat après coup, se voit.
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, read, frontmatter, listSpecs, findSpec, APPROVALS_DIR, loadConfig, modeOf } from './lib.mjs';

/** Ancien registre unique : encore lu, plus jamais écrit. */
export const REGISTRY = 'docs/quality/approvals.json';
/** Une approbation par fichier (SPEC-NNNN.json) : deux branches qui approuvent chacune une spec ne se gênent pas. */
export const REGISTRY_DIR = APPROVALS_DIR;
export const APPROVED_STATES = ['approuvée', 'en cours', 'en revue', 'terminée'];
/** Marque d'une validation faite par l'agent en mode simple (tools/auto.mjs engage), par opposition à une approbation humaine. */
export const AGENT_VIA = 'mode simple';

/**
 * Empreinte du contrat : sections 1 à 5 de la spec (objectif, périmètre, contrats, contraintes, critères).
 * Le plan, les risques, les écarts, le statut et les cases cochées peuvent évoluer sans nouvelle approbation.
 */
export function contractHash(text) {
  const { body } = frontmatter(text.replace(/\r\n/g, '\n'));
  const end = body.search(/^##\s*6\./m);
  const contract = (end >= 0 ? body.slice(0, end) : body)
    .replace(/^(\s*-\s*)\[[ xX]\]/gm, '$1[ ]').split('\n').map((l) => l.trimEnd()).join('\n').trim();
  return createHash('sha256').update(contract).digest('hex');
}

export function loadApprovals() {
  let all = {};
  try { all = JSON.parse(read(REGISTRY)) ?? {}; } catch { all = {}; }
  let files = [];
  try { files = readdirSync(join(ROOT, REGISTRY_DIR)).filter((f) => /^SPEC-\d{4,}\.json$/.test(f)); } catch { files = []; }
  for (const f of files) {
    const id = f.replace(/\.json$/, '');
    try {
      const history = JSON.parse(read(`${REGISTRY_DIR}/${f}`));
      if (Array.isArray(history)) all[id] = [...(all[id] ?? []), ...history].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    } catch { /* fichier illisible : la spec est alors « sans approbation » et le contrôle le signale */ }
  }
  return all;
}

/**
 * État d'approbation d'une spec : 'aucune' | 'valide' | 'modifiée' | 'agent', avec la dernière approbation.
 * 'agent' : validée par l'agent en mode simple alors que le projet est en mode complet ; cela ne vaut pas approbation
 * humaine, sauf pour une spec terminée (sa PR a été fusionnée par l'humain).
 */
export function approvalOf(spec, approvals = loadApprovals(), cfg = loadConfig()) {
  const history = approvals[spec.id] ?? [];
  const last = history[history.length - 1] ?? null;
  if (!last) return { state: 'aucune', last: null };
  if (last.hash !== contractHash(read(spec.path))) return { state: 'modifiée', last };
  const byAgent = last.via === AGENT_VIA && modeOf(cfg) !== 'simple' && spec.statut !== 'terminée';
  return { state: byAgent ? 'agent' : 'valide', last };
}

/**
 * Enregistre l'approbation d'une spec par un humain. `seenHash` est l'empreinte de ce que l'humain a lu : si la
 * spec a changé entre la lecture et le clic, l'approbation est refusée. `extra` complète l'entrée du registre :
 * tools/auto.mjs s'en sert en mode simple (par: 'agent', risque évalué, confirmation de l'humain).
 */
export function approve(specId, seenHash, via, extra = {}) {
  const spec = findSpec(specId);
  if (!spec) return { ok: false, error: `Spec ${specId} introuvable.` };
  if (spec.archived) return { ok: false, error: 'Cette spec est archivée : elle est close.' };
  const text = read(spec.path);
  const hash = contractHash(text);
  if (seenHash && seenHash !== hash) return { ok: false, error: 'La spec a changé depuis que tu l\'as lue. Relis-la avant de l\'approuver.' };
  if (spec.statut === 'abandonnée') return { ok: false, error: 'Cette spec est abandonnée.' };
  const who = spawnSync('git', ['config', 'user.name'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim() || 'humain';
  const file = `${REGISTRY_DIR}/${specId}.json`;
  let history = [];
  try { history = JSON.parse(read(file)); } catch { history = []; }
  if (!Array.isArray(history)) history = [];
  history.push({ hash, date: new Date().toISOString(), par: who, via, statut: spec.statut, ...extra });
  mkdirSync(join(ROOT, REGISTRY_DIR), { recursive: true });
  writeFileSync(join(ROOT, file), `${JSON.stringify(history, null, 2)}\n`);
  if (spec.statut === 'brouillon') writeFileSync(join(ROOT, spec.path), text.replace(/^statut:.*$/m, 'statut: approuvée'));
  return { ok: true, statut: spec.statut === 'brouillon' ? 'approuvée' : spec.statut, hash };
}

/** Change le statut d'une spec pour une transition réservée à l'humain. */
export function setStatus(specId, statut) {
  const spec = findSpec(specId);
  if (!spec) return { ok: false, error: `Spec ${specId} introuvable.` };
  if (spec.archived) return { ok: false, error: 'Cette spec est archivée : elle est close.' };
  const allowed = { terminée: ['en revue'], abandonnée: ['brouillon', 'approuvée', 'en cours', 'en revue'], brouillon: ['approuvée'] };
  if (!allowed[statut]?.includes(spec.statut)) return { ok: false, error: `Passage de « ${spec.statut} » à « ${statut} » non prévu.` };
  writeFileSync(join(ROOT, spec.path), read(spec.path).replace(/^statut:.*$/m, `statut: ${statut}`));
  return { ok: true, statut };
}

/** Problèmes d'approbation des specs censées être approuvées (par défaut : les specs vivantes). */
export function approvalProblems(specs = listSpecs()) {
  const approvals = loadApprovals();
  const problems = [];
  for (const spec of specs.filter((s) => s.archived && !['terminée', 'abandonnée'].includes(s.statut))) {
    problems.push(`${spec.id} : archivée avec le statut « ${spec.statut} » — une spec archivée est close ; pour la reprendre, remettre ${spec.path} dans docs/specs/`);
  }
  for (const spec of specs.filter((s) => APPROVED_STATES.includes(s.statut))) {
    const { state } = approvalOf(spec, approvals);
    if (state === 'aucune') {
      problems.push(modeOf() === 'simple'
        ? `${spec.id} : statut « ${spec.statut} » sans validation enregistrée — repasser par node tools/auto.mjs engage ${spec.id} <10 notes>`
        : `${spec.id} : statut « ${spec.statut} » sans approbation enregistrée — l'approuver depuis le tableau de bord (node tools/dashboard.mjs) ou node tools/approve.mjs ${spec.id}`);
    }
    if (state === 'modifiée') {
      problems.push(modeOf() === 'simple'
        ? `${spec.id} : le contrat (sections 0 à 5) a changé depuis sa validation — relancer node tools/auto.mjs engage ${spec.id} <10 notes>`
        : `${spec.id} : le contrat (sections 1 à 5) a changé depuis son approbation — le faire réapprouver par l'humain`);
    }
    if (state === 'agent') problems.push(`${spec.id} : validée par l'agent en mode simple, mais le projet est en mode complet — la faire approuver par l'humain (tableau de bord ou node tools/approve.mjs ${spec.id})`);
  }
  return problems;
}
