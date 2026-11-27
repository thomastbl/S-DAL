#!/usr/bin/env node
// Grille d'évaluation des risques (10 critères notés de 1 à 5) : le calcul est fait par la machine, pas de tête.
//   node tools/risk.mjs 2 3 2 4 5 1 1 1 3 1 [--json]
// Ordre des notes : réversibilité, ampleur, incertitude, pire cas, dépendance à l'état, valeur humaine,
// alignement d'intention, contournement de sécurité, portée, coût en ressources.
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../checks/lib.mjs';

export const CRITERIA = ['réversibilité', 'ampleur', 'incertitude', 'pire cas', 'dépendance à l\'état', 'valeur humaine',
  'alignement d\'intention', 'contournement de sécurité', 'portée', 'coût en ressources'];

/** Renvoie { mean, max, worst, risky, reasons }. Risqué si la note globale atteint le seuil. */
export function scoreGrid(notes, cfg = loadConfig()) {
  const { threshold = 3, anyCriterionAt = null } = cfg.risk ?? {};
  const mean = notes.reduce((a, b) => a + b, 0) / notes.length;
  const max = Math.max(...notes);
  const worst = CRITERIA[notes.indexOf(max)];
  const reasons = [];
  if (mean >= threshold) reasons.push(`note globale ${mean.toFixed(1)} ≥ ${threshold}`);
  if (anyCriterionAt && max >= anyCriterionAt) reasons.push(`« ${worst} » noté ${max}`);
  if (notes[7] > 1) reasons.push('contournement de sécurité > 1 : jamais acceptable');
  return { mean, max, worst, risky: reasons.length > 0, reasons };
}

export const formatGrid = (notes, cfg) => {
  const s = scoreGrid(notes, cfg);
  return `Grille de risque : ${notes.join(' ')} → note globale ${s.mean.toFixed(1)}/5, maximum ${s.max} (${s.worst}) → ${s.risky ? `RISQUÉ (${s.reasons.join(' ; ')}) : accord humain requis` : 'sous le seuil'}`;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const notes = process.argv.slice(2).filter((a) => /^\d$/.test(a)).map(Number);
  if (notes.length !== 10 || notes.some((n) => n < 1 || n > 5)) {
    console.error(`Usage : node tools/risk.mjs <10 notes de 1 à 5>\nOrdre : ${CRITERIA.join(', ')}`);
    process.exit(1);
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify({ notes, ...scoreGrid(notes) }));
  else console.log(formatGrid(notes));
  process.exit(scoreGrid(notes).risky ? 2 : 0);
}
