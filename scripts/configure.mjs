#!/usr/bin/env node
// Applique project.config.json : régénère les fichiers qui en dérivent, puis valide les fichiers de gouvernance.
// À lancer par l'humain après chaque modification de la configuration.
//
//   node scripts/configure.mjs           applique et valide (relock)
//   node scripts/configure.mjs --check   montre ce qui changerait, sans rien écrire
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadConfig, read, exists, sh, modeOf, effectiveGate } from '../checks/lib.mjs';
import { expectedArtifacts } from '../checks/generate.mjs';
import { relock } from '../checks/governance.mjs';

export function configure({ check = false } = {}) {
  const cfg = loadConfig({ fresh: true });
  const { files, remove } = expectedArtifacts(cfg);
  const changed = [];
  for (const [p, content] of Object.entries(files)) {
    if (exists(p) && read(p).replace(/\r\n/g, '\n') === content) continue;
    changed.push(p);
    if (!check) { mkdirSync(dirname(join(ROOT, p)), { recursive: true }); writeFileSync(join(ROOT, p), content); }
  }
  for (const p of remove) { changed.push(`${p} (supprimé)`); if (!check) rmSync(join(ROOT, p), { force: true }); }
  let hooks = null; let locked = null;
  if (!check) {
    if (existsSync(join(ROOT, '.git'))) hooks = sh('git config core.hooksPath .githooks', { timeout: 10_000 }).code === 0;
    locked = relock(cfg);
  }
  return { cfg, changed, hooks, locked };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const { cfg, changed, hooks, locked } = configure({ check });
  const g = cfg.roles?.guardian ?? {};
  console.log([
    check ? 'Vérification (rien n\'a été écrit).' : 'Configuration appliquée.',
    changed.length ? `  fichiers ${check ? 'à régénérer' : 'régénérés'} : ${changed.join(', ')}` : '  fichiers dérivés déjà à jour',
    ...(check ? [] : [
      `  hooks git : ${hooks === null ? 'pas de dépôt git (relancer après « git init »)' : hooks ? '.githooks activé (pre-commit, commit-msg, pre-push)' : 'échec de « git config core.hooksPath »'}`,
      `  integrity.lock : ${locked} fichiers de gouvernance validés`,
    ]),
    '',
    `  mode : ${modeOf(cfg) === 'simple' ? 'simple (l\'agent va seul de la demande à la PR ; la porte de qualité est toujours bloquante)' : 'complet (tu approuves chaque spec)'}`,
    `  porte de qualité : ${effectiveGate(cfg).mode === 'enforce' ? 'bloquante' : 'avertissement'} · approbation : ${cfg.approval.level} · gardien : ${g.enabled ? `activé (${g.patterns?.length ? `${g.patterns.length} motifs` : 'toutes les commandes'})` : 'désactivé'}`,
    `  modèles : planner ${cfg.roles?.planner?.model}, tester ${cfg.roles?.tester?.enabled ? cfg.roles.tester.model : 'désactivé'}, reviewer ${cfg.roles?.reviewer?.model}`,
    '  → Le reviewer doit utiliser un modèle différent de celui avec lequel tu codes (roles.reviewer.model).',
    ...(check ? [] : ['  → Redémarre Claude Code pour que les nouveaux réglages s\'appliquent, puis commite.']),
  ].join('\n'));
}
