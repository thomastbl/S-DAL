---
name: spec
description: Transforme un besoin en spec brouillon (docs/specs/SPEC-NNNN-*.md) via le sous-agent planner en lecture seule. À utiliser avant toute modification de code. À n'utiliser que si l'humain ou la tâche reçue le demande explicitement.
argument-hint: <besoin en langage courant, ou numéro de la feuille de route : F1>
allowed-tools: Read, Grep, Glob, Write, Bash, Agent
---

> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.
> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,
> demande à l'humain lequel est visé.
>
> **Approbation.** Tu n'approuves jamais une spec. Dans une session cloud, pousse la branche, puis demande à
> l'humain de l'approuver sur son ordinateur : tableau de bord du projet, panneau « Branches en attente ».


# /s-dal:spec — rédiger une spec (développement piloté par la spec)

Besoin : $ARGUMENTS

0. Si le besoin est un numéro de la feuille de route (`F3`) : `node tools/specs.mjs feature F3` te donne la phrase
   à utiliser comme besoin. Si la ligne est déjà reliée à une spec, dis-le et arrête-toi.
   Si le besoin décrit un projet entier (« je veux un jeu de… ») plutôt qu'un changement qu'on peut vérifier,
   n'écris pas de spec : propose `/s-dal:vision` et arrête-toi. S'il réunit plusieurs fonctionnalités (« et aussi »),
   propose de le découper et demande par laquelle commencer.
1. Si le besoin est vague (qui, quoi, pourquoi), pose au plus trois questions à l'humain et attends.
2. Prochain identifiant : `node tools/specs.mjs next` (il tient compte des specs archivées).
3. Délègue la conception au sous-agent **s-dal:planner** avec seulement : le besoin, l'identifiant, et les chemins des
   documents de `docs/domain/` qui concernent le sujet (sans les lire toi-même), dont toujours
   `docs/domain/vision.md` s'il existe. Il travaille en lecture seule.
4. Écris `docs/specs/SPEC-NNNN-titre-court.md` avec le contenu qu'il renvoie, `statut: brouillon`. Tu n'écris
   aucun code pendant cette phase. Si le besoin vient de la feuille de route : `node tools/specs.mjs link F3 SPEC-NNNN`.
5. Présente à l'humain, sans jargon : ce que l'utilisateur pourra faire après ; ce qui est exclu ; le nombre de
   tâches ; les critères à vérifier à la main ; les actions à risque ; les questions ouvertes du planner.
6. Termine par : « Pour l'approuver, ouvre le tableau de bord (double-clic sur `Tableau-de-bord` dans le dossier du projet) ou
   lance `node tools/approve.mjs SPEC-NNNN`, puis `/s-dal:implement SPEC-NNNN`. » Tu n'approuves jamais une spec toi-même :
   ces commandes te sont refusées, et un changement de statut fait autrement est détecté.
