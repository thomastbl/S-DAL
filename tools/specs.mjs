#!/usr/bin/env node
// Numérotation, archivage des specs et feuille de route.
//   node tools/specs.mjs next              prochain identifiant libre (archives comprises)
//   node tools/specs.mjs next-adr          prochain identifiant d'ADR libre
//   node tools/specs.mjs path SPEC-0001    chemin d'une spec, vivante ou archivée
//   node tools/specs.mjs archive           range dans docs/specs/archive/ les specs closes au-delà des
//                                          `specs.keepClosed` plus récentes (fait aussi à chaque début de session)
//   node tools/specs.mjs roadmap           la feuille de route, ligne par ligne
//   node tools/specs.mjs feature F3        la phrase d'une ligne, à utiliser comme besoin de /spec
//   node tools/specs.mjs link F3 SPEC-0007 relie une ligne de la feuille de route à sa spec
import { nextSpecId, nextAdrId, findSpec, archiveClosedSpecs, archivedCount, roadmap, linkRoadmap, ROADMAP_FILE } from '../checks/lib.mjs';

const [cmd, arg, arg2] = process.argv.slice(2);
if (cmd === 'next') {
  console.log(nextSpecId());
} else if (cmd === 'next-adr') {
  console.log(nextAdrId());
} else if (cmd === 'path') {
  const spec = findSpec(arg);
  if (!spec) { console.error(`Spec ${arg ?? ''} introuvable.`); process.exit(1); }
  console.log(`${spec.path}  (${spec.statut}${spec.archived ? ', archivée' : ''})`);
} else if (cmd === 'archive') {
  const moved = archiveClosedSpecs();
  for (const m of moved) console.log(`${m.id} → ${m.to}`);
  console.log(moved.length ? `${moved.length} spec(s) archivée(s) ; ${archivedCount()} au total. Ajoute docs/specs/ au prochain commit.` : `Rien à archiver (${archivedCount()} spec(s) déjà archivée(s)).`);
} else if (cmd === 'roadmap') {
  const items = roadmap();
  if (!items.length) { console.log(`Pas de feuille de route (${ROADMAP_FILE}). Elle est écrite par /vision.`); process.exit(0); }
  for (const f of items) console.log(`${f.id.padEnd(4)} ${f.spec ? `${f.spec}  ` : 'à lancer  '} ${f.titre} : ${f.texte}`);
  const next = items.find((f) => !f.spec);
  console.log(next ? `Prochaine : /spec ${next.id}` : 'Toutes les lignes sont reliées à une spec.');
} else if (cmd === 'feature') {
  const f = roadmap().find((x) => x.id === arg);
  if (!f) { console.error(`${arg ?? ''} est absent de la feuille de route.`); process.exit(1); }
  if (f.spec) { console.error(`${f.id} est déjà reliée à ${f.spec}.`); process.exit(1); }
  console.log(`${f.titre} : ${f.texte}`);
} else if (cmd === 'link') {
  const r = linkRoadmap(arg, arg2);
  if (!r.ok) { console.error(r.error); process.exit(1); }
  console.log(`${arg} → ${arg2}`);
} else {
  console.log('Usage : node tools/specs.mjs next | path SPEC-NNNN | archive | roadmap | feature F1 | link F1 SPEC-NNNN');
  process.exit(1);
}
