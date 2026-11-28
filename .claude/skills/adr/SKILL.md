---
name: adr
description: Documente une décision d'architecture (ADR) avec options étudiées et conséquences, dans docs/adr/.
argument-hint: <décision à documenter>
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Write, Edit, Bash
---

# /adr — enregistrer une décision d'architecture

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
