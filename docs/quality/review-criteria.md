# Critères de revue (utilisés par le sous-agent `reviewer`)

Fichier protégé : ni l'agent qui code ni ses prompts ne peuvent modifier ces critères. Le reviewer juge le code
**par rapport à la spec**, pas par rapport à la conversation qui l'a produit (il ne la voit pas).

Les contrôles automatiques (`node checks/run.mjs --strict`) passent avant la revue. Le reviewer ne refait pas
leur travail : il cherche ce qu'une machine ne voit pas.

## 1. Conformité à la spec — 30 points
- Chaque critère d'acceptation est couvert par au moins un test qui échouerait si le critère n'était pas tenu.
- Rien n'a été ajouté hors périmètre. Les écarts sont documentés dans la spec.
- Les contrats (signatures, types) correspondent à la section 3 de la spec.
- **Mode simple** (la spec a une section « 0. Demande d'origine » et a été validée par l'agent, pas par l'humain) :
  la spec traduit la demande d'origine, sans rien ajouter ni oublier ; les réponses de l'humain notées en section 9
  sont respectées. Une spec qui construit autre chose que ce qui est demandé est un point `BLOQUANT`, même si le
  code lui est conforme. Les notes de risque enregistrées avec la validation (`docs/quality/approvals/`, champ
  `risque`) correspondent au changement réel : un changement nettement sous-noté, qui aurait dû passer par une
  question à l'humain, est un point `BLOQUANT`.

## 2. Structure — 25 points (ce que les tests ne voient pas)
- La logique est dans la bonne couche (`docs/architecture.md`).
- Duplication masquée : même logique réécrite ailleurs sous d'autres noms.
- Abstractions à usage unique, couches d'indirection sans raison.
- Respect des conventions du code voisin (nommage, gestion d'erreurs).
- Principes de `docs/architecture.md` que la machine ne voit pas : couplage caché entre modules (événements ou
  clés nommés par chaîne, état ou tables partagés), ports mal découpés, logique métier dans un adaptateur ou une
  présentation.

## 3. Tests — 20 points
- Les tests vérifient un comportement, pas l'implémentation. Pas de test tautologique.
- Aucun test existant affaibli, supprimé ou contourné.

## 4. Sécurité — 15 points (familles de faiblesses fréquentes dans le code généré)
- Entrées non validées (injection SQL, de commande, de chemin), XSS, désérialisation non sûre.
- Secrets ou identifiants écrits en dur, journaux contenant des données personnelles.
- Contrôle d'accès manquant sur une nouvelle route ou action ; confiance accordée au client (jeu en ligne).

## 5. Performances et ressources — 5 points
- Requêtes ou calculs en boucle, chargement complet de collections, allocations dans une boucle chaude ou à
  chaque image (jeu).
- Ressources non libérées (fichiers, connexions, abonnements, timers, signaux).

## 6. Lisibilité pour un humain — 5 points
- Noms explicites, fonctions courtes : le code se lit sans commentaire. Si le principe « zéro commentaire » est
  actif, le *pourquoi* d'une décision est dans la spec ou la trace, pas dans le code.
- Le « résumé pour humain » de la trace est compréhensible sans connaître le code.

## Format du rapport
Pour chaque point : `BLOQUANT` / `À CORRIGER` / `SUGGESTION`, fichier:ligne, problème, conséquence concrète.
Puis la table « critère d'acceptation → test ».

## Verdict chiffré
Note sur 100 = somme des points ci-dessus. Verdict : `OK`, `OK avec corrections` ou `REFUSÉ` (tout point
`BLOQUANT` impose `REFUSÉ`). Le rapport se termine par le bloc `json` décrit dans `.claude/agents/reviewer.md`.
Un hook l'enregistre dans `docs/traces/SPEC-NNNN.review.json` ; le contrôle `review` exige une note d'au moins
`roles.reviewer.minScore` (configuration) et aucun point bloquant.
