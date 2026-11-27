# Traces de raisonnement

Un diff montre *ce qui* a changé ; une trace montre *pourquoi* et *comment*. Trois niveaux :

1. **Trace brute, automatique** : chaque appel d'outil, chaque décision de garde-fou (avec sa grille de risque),
   chaque rappel système et chaque contrôle en échec est enregistré dans `.claude/state/trace-<session>.jsonl`,
   rattaché à la spec et à la tâche en cours. Local, non versionné. `node tools/trace.mjs tail`.
2. **Graphe d'exécution, versionné** : `node tools/trace.mjs report SPEC-NNNN --write` résume la trace brute dans
   `SPEC-NNNN.md` : hiérarchie spec → tâches → appels d'outils, garde-fous, contrôles, évaluations de sécurité.
3. **Trace de décision, versionnée** : le reste de `SPEC-NNNN.md`, rédigé par l'agent à partir de `_TEMPLATE.md` :
   résumé pour humain, décisions et alternatives rejetées, écarts.

`SPEC-NNNN.review.json` est le verdict chiffré du critique indépendant. Il est écrit par un hook à partir de la
réponse du sous-agent `reviewer` ; l'agent qui code n'a pas le droit de l'écrire.
