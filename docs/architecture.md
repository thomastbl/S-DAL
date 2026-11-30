# Architecture (mémoire niveau 1)

Fichier protégé, chargé en permanence via `CLAUDE.md`. Le tableau des couches et les principes sont **générés** à
partir de `project.config.json` : pour les changer, modifier la configuration puis lancer `node scripts/configure.mjs`.

## Couches
Les dépendances vont uniquement dans le sens autorisé ci-dessous. Le contrôle `architecture` le vérifie pour tous
les langages ; ce fichier explique, la configuration fait respecter.

<!-- couches:début (généré par scripts/configure.mjs) -->
_Aucune pile initialisée : lancer `node scripts/init.mjs --list`._
<!-- couches:fin -->

Un fichier de code placé hors de toute couche est refusé, sauf la racine de composition, seul endroit qui
assemble les couches.

## Principes de développement (par défaut, réglables : `project.config.json` → `principles`)
<!-- principes:début (généré par scripts/configure.mjs) -->
- **Modules débranchables.** Chaque fonctionnalité vit dans son propre module, avec ses couches et un point
  d'entrée unique qui l'assemble. Un module dépend du noyau (le code hors modules) et des modules déclarés
  partagés, jamais d'un autre module ; le noyau ne connaît aucun module. Seule la racine de composition branche
  un module, par son point d'entrée et à un seul endroit : le débrancher revient à retirer cette ligne et son
  dossier. Contrôle `modularity`.
- **Clean architecture.** Les dépendances pointent vers l'intérieur (tableau des couches). Le domaine et les cas
  d'usage n'importent ni framework ni bibliothèque d'entrée/sortie ; l'application définit les ports (interfaces)
  que l'infrastructure implémente ; seule la racine de composition assemble les couches et lit la configuration,
  variables d'environnement comprises. Contrôle `architecture`.
- **Zéro commentaire.** Le code s'explique par ses noms, ses types, ses petites fonctions et ses tests ; le
  pourquoi d'une décision va dans la spec ou la trace. Aucun commentaire dans le code, tests compris, ni docstring.
  Exceptions : les directives lues par un outil (shebang, encodage, pragma de lint ou de typage justifié,
  `//go:build`, `--!strict`, SPDX, référence `SPEC-NNNN/CA-n` seule dans un test). Contrôle `no-comments`.

Ce que la machine ne voit pas (couplage caché entre modules, ports mal découpés, logique métier
dans un adaptateur, nom qui ment) est jugé par le reviewer (`docs/quality/review-criteria.md`).
<!-- principes:fin -->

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
