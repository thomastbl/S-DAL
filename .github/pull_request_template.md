## Spec
SPEC-NNNN — <!-- obligatoire : le contrôle spec-link échoue sans spec approuvée -->

## Résumé pour humain
<!-- Ce qui change pour l'utilisateur ou le joueur, en langage courant. Pas de jargon. -->

## Ce qui n'a pas pu être vérifié
<!-- Ni par les contrôles automatiques ni par la revue. « Rien » est une réponse acceptable si c'est vrai. -->

## À vérifier à la main
<!-- Les critères (manuel) de la spec : ressenti, rendu visuel. Comment les vérifier. -->

## Trace
`docs/traces/SPEC-NNNN.md` — décisions, alternatives rejetées, risques évalués, graphe d'exécution.
Verdict du critique indépendant : `docs/traces/SPEC-NNNN.review.json` (note : __/100).

## Vérifications
- [ ] `node checks/run.mjs --strict` au vert en local
- [ ] Revue indépendante (`/review`) faite, points bloquants traités
- [ ] Chaque critère d'acceptation automatisable est cité par un test (`SPEC-NNNN/CA-n`)
- [ ] Aucun test affaibli, aucune règle désactivée sans justification dans la trace
- [ ] Aucune nouvelle dépendance non justifiée dans la spec
- [ ] Si des fichiers de gouvernance changent : relus par l'humain, qui a fait lui-même le `--relock`
