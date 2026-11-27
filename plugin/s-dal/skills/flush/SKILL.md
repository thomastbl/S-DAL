---
name: flush
description: Stabilisation sémantique avant compaction — convertit la session en faits typés dans docs/knowledge, enterre les faits obsolètes, résume les traces d'outils, résout les références ambiguës. À lancer avant /compact ou en fin de session. À n'utiliser que si l'humain ou la tâche reçue le demande explicitement.
allowed-tools: Read, Grep, Glob, Edit, Write, Bash
---

> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.
> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,
> demande à l'humain lequel est visé.
>
> **Approbation.** Tu n'approuves jamais une spec. Dans une session cloud, pousse la branche, puis demande à
> l'humain de l'approuver sur son ordinateur : tableau de bord du projet, panneau « Branches en attente ».


# /s-dal:flush — stabiliser avant d'élaguer le contexte

But : qu'aucune décision utile ne disparaisse avec la compaction, et qu'aucun fait périmé ne survive.

1. **Faits durables.** Liste ce que la session a établi et qui restera vrai. Pas d'historique, pas de « on a
   essayé X ». Pour chacun, cherche s'il existe déjà : `node tools/ctx.mjs kb <mots-clés>`. Puis :
   - nouveau : ajoute `- [K-NNNN] (type) fait (source : SPEC-NNNN, date)` dans `docs/knowledge/facts.md` ;
     types : décision, contrainte, convention, piège, état, leçon ;
   - remplace un fait existant : supprime l'ancienne ligne, ajoute la pierre tombale dans
     `docs/knowledge/tombstones.md`, et supprime toute mention de l'ancien identifiant ailleurs.
2. **Décisions d'architecture.** Si la session en a pris une, propose un ADR (`/s-dal:adr`) plutôt qu'un fait.
3. **Spec.** Coche les tâches terminées, complète la section 8 « Écarts ».
4. **Références ambiguës.** Dans ce que tu viens d'écrire, remplace « ce fichier », « la fonction de tout à l'heure »,
   « le bug » par des chemins, noms de symboles et identifiants exacts (SPEC, CA, K, ADR).
5. **Traces d'outils.** Ne recopie aucune sortie de commande : résume en une phrase ce qu'elle a appris, avec la
   commande qui permet de la reproduire.
6. **Leçons.** Une erreur répétée pendant la session devient un fait de type `leçon`, ou une proposition de règle
   dans `docs/proposals/` si elle mérite un contrôle automatique.
7. `node checks/run.mjs --only memory,context-budget,skills-audit`. Corrige jusqu'au vert.
8. Dis à l'humain : « Mémoire stabilisée (N faits ajoutés, M enterrés). Tu peux lancer /compact. »
