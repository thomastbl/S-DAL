---
name: adr
description: Documente une décision d'architecture (ADR) avec options étudiées et conséquences, dans docs/adr/. À n'utiliser que si l'humain ou la tâche reçue le demande explicitement.
argument-hint: <décision à documenter>
allowed-tools: Read, Grep, Glob, Write, Edit, Bash
---

> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.
> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,
> demande à l'humain lequel est visé.
>
> **Approbation.** Tu n'approuves jamais une spec. Dans une session cloud, pousse la branche, puis demande à
> l'humain de l'approuver sur son ordinateur : tableau de bord du projet, panneau « Fils cloud ».


# /s-dal:adr — enregistrer une décision d'architecture

Décision : $ARGUMENTS

1. Identifiant : `node tools/specs.mjs next-adr`. N'en invente pas un : dans une session cloud il vient de l'heure,
   pour que deux fils qui écrivent un ADR en même temps n'aient pas le même.
2. Vérifie qu'aucun ADR ne traite déjà la question : `node tools/ctx.mjs kb <mots-clés>`. S'il y en a un, le nouvel
   ADR le remplace : passe l'ancien en `remplacée par ADR-NNNN`.
3. Rédige `docs/adr/ADR-NNNN-titre-court.md` à partir de `docs/adr/_TEMPLATE.md`, avec au moins deux options
   réellement envisageables, statut `proposée`.
4. Si la décision change une règle de `docs/architecture.md` ou de `project.config.json`, tu ne modifies pas ces
   fichiers (ils sont protégés) : écris la proposition dans `docs/proposals/` et signale-la.
5. Explique la décision à l'humain en trois phrases et demande s'il l'accepte.
