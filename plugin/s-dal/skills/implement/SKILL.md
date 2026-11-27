---
name: implement
description: Implémente une spec approuvée, une tâche atomique à la fois — test d'abord, contrôles déterministes après chaque tâche, trace de raisonnement à la fin. À n'utiliser que si l'humain ou la tâche reçue le demande explicitement.
argument-hint: SPEC-NNNN
allowed-tools: Read, Grep, Glob, Edit, Write, Bash, Agent
---

> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.
> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,
> demande à l'humain lequel est visé.
>
> **Approbation.** Tu n'approuves jamais une spec. Dans une session cloud, pousse la branche, puis demande à
> l'humain de l'approuver sur son ordinateur : tableau de bord du projet, panneau « Branches en attente ».


# /s-dal:implement — implémenter une spec approuvée

Spec : $ARGUMENTS

## Préparation
1. Ouvre `docs/specs/$ARGUMENTS-*.md`. Si `statut` n'est pas `approuvée` ou `en cours`, arrête-toi et demande à
   l'humain de l'approuver (tableau de bord ou `node tools/approve.mjs`). Vérifie :
   `node checks/run.mjs --only spec-approval`. Si une autre spec est `en cours`, demande laquelle terminer d'abord.
2. Passe le statut à `en cours`. Crée la branche `spec/$ARGUMENTS-<titre-court>` depuis la branche principale.
3. Oriente-toi : `node tools/ctx.mjs map --mention <symboles de la spec>` plutôt que de lire des fichiers entiers.

## Boucle, pour chaque tâche non cochée du plan (section 6)
1. Déclare la tâche : `node tools/trace.mjs task $ARGUMENTS Tn`.
2. **Test d'abord.** Si le sous-agent s-dal:tester est activé (indiqué au démarrage de la session), délègue-lui les tests
   de la tâche en lui donnant seulement la spec, la tâche et ses critères ; sinon écris-les toi-même. Chaque test
   cite `$ARGUMENTS/CA-n`. Vérifie qu'ils échouent.
3. Avant d'écrire une fonction, cherche si elle existe : `node tools/ctx.mjs symbol <Nom>`.
4. Implémente le minimum pour faire passer les tests, dans la couche prévue par la spec.
5. `node checks/run.mjs --changed`. Corrige tout ce qui échoue, avertissements compris. Ne désactive aucune
   règle ; si une règle te semble fausse, note-le pour `docs/proposals/`.
6. Coche la tâche dans la spec. Commit : `$ARGUMENTS: <verbe> <quoi>`.
7. Si la tâche révèle que la spec est fausse ou incomplète : arrête-toi, écris l'écart en section 8, et demande à
   l'humain si le périmètre change. Toute modification des sections 1 à 5 (le contrat) annule l'approbation :
   l'humain doit la relire et la réapprouver avant que tu continues.

## Fin
1. `node tools/trace.mjs done`. Rédige `docs/traces/$ARGUMENTS.md` à partir de `docs/traces/_TEMPLATE.md` : résumé
   pour humain, décisions et alternatives rejetées, actions à risque et leur note, écarts, règles désactivées,
   critères vérifiés à la main.
2. `node tools/trace.mjs report $ARGUMENTS --write` (graphe d'exécution) et `node tools/ctx.mjs diagram --write`.
3. Demande à l'humain de lancer `/s-dal:review $ARGUMENTS` (c'est lui qui déclenche la revue).
