#!/usr/bin/env node
// Approuver une spec depuis le terminal (équivalent du bouton du tableau de bord). Réservé à l'humain.
//   node tools/approve.mjs                 liste les specs et leur état d'approbation
//   node tools/approve.mjs SPEC-0001       affiche le contrat, demande confirmation, enregistre l'approbation
import { createInterface } from 'node:readline';
import { read, listSpecs } from '../checks/lib.mjs';
import { approve, approvalOf, contractHash } from '../checks/approvals.mjs';
import { assertHuman } from './human-only.mjs';

assertHuman('l\'approbation d\'une spec');
const id = process.argv[2];
const specs = listSpecs();
if (!id) {
  if (!specs.length) console.log('Aucune spec pour l\'instant. Dans Claude Code : /spec <besoin>.');
  for (const s of specs) {
    const a = approvalOf(s);
    const label = { aucune: 'jamais approuvée', valide: `approuvée le ${a.last?.date.slice(0, 10)}`, modifiée: 'contrat modifié depuis l\'approbation', agent: 'validée par l\'agent (mode simple), pas par toi' }[a.state];
    console.log(`${s.id}  ${String(s.statut).padEnd(10)} ${label.padEnd(40)} ${s.titre ?? ''}`);
  }
  process.exit(0);
}
const spec = specs.find((s) => s.id === id);
if (!spec) { console.error(`Spec ${id} introuvable.`); process.exit(1); }
const text = read(spec.path);
const seen = contractHash(text);
const end = text.search(/^##\s*6\./m);
console.log(`\n${(end >= 0 ? text.slice(0, end) : text).trim()}\n\n— fin du contrat (sections 1 à 5) de ${spec.path} —\n`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
rl.question(`Approuver ${id} ? Tape « oui » pour confirmer : `, (answer) => {
  rl.close();
  if (answer.trim().toLowerCase() !== 'oui') { console.log('Rien n\'a été modifié.'); return; }
  const r = approve(id, seen, 'terminal');
  console.log(r.ok ? `${id} approuvée (statut : ${r.statut}). Dans Claude Code : /implement ${id}` : `Refusé : ${r.error}`);
  process.exit(r.ok ? 0 : 1);
});
