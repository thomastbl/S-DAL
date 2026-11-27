# Architecture (mémoire niveau 1)

Fichier protégé, chargé en permanence via `CLAUDE.md`. Le tableau des couches est **généré** à partir de
`project.config.json` : pour le changer, modifier la configuration puis lancer `node scripts/configure.mjs`.

## Couches
Les dépendances vont uniquement dans le sens autorisé ci-dessous. Le contrôle `architecture` le vérifie pour tous
les langages ; ce fichier explique, la configuration fait respecter.

<!-- couches:début (généré par scripts/configure.mjs) -->
_Aucune pile initialisée : lancer `node scripts/init.mjs --list`._
<!-- couches:fin -->

Un fichier de code placé hors de toute couche est refusé, sauf la racine de composition, seul endroit qui
assemble les couches.

## Règles structurelles (vérifiées automatiquement, seuils dans `project.config.json`)
- Aucun import cyclique. Pas plus de `limits.fanOutMax` dépendances sortantes par fichier.
- Fonctions courtes et peu imbriquées, fichiers de taille raisonnable, lignes lisibles, identifiants explicites
  (`readability`).
- Duplication sous `limits.duplicationPercent`. Un bloc copié deux fois devient une fonction partagée dans la
  couche la plus basse qui en a besoin.
- Règles propres au projet : `rules` dans la configuration (motif interdit ou exigé, par dossier).

## Conventions du projet
<!-- À compléter par l'humain : nommage, gestion des erreurs, journalisation, format des dates… -->
- Pas de valeur de configuration écrite en dur dans une couche interne : elle passe par la racine de composition.
