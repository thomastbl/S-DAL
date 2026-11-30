---
name: review
description: Porte de qualité locale avant PR — contrôles stricts, puis critique indépendant par le sous-agent reviewer (contexte propre, note chiffrée), puis résumé pour l'humain.
argument-hint: SPEC-NNNN
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Edit, Write, Bash, Agent
---

# /review — vérification indépendante

Spec : $ARGUMENTS

1. Passe le statut de la spec à `en revue`.
2. `node checks/run.mjs --strict`. Tant qu'il reste un échec, corrige et relance. Ne passe pas à l'étape 3 avec un
   contrôle rouge.
3. Délègue au sous-agent **reviewer** en lui donnant **uniquement** l'identifiant `$ARGUMENTS` et la branche de base.
   Ne lui résume pas ce que tu as fait ni pourquoi : il reconstruit son propre contexte à partir de la spec et du
   diff. Son verdict chiffré est enregistré par un hook dans `docs/traces/$ARGUMENTS.review.json` ; tu ne peux
   pas écrire ce fichier. Le verdict est lié au commit relu : commite tout le code avant de déléguer. Tout
   changement de code après la revue (hors `docs/`) l'annule, et le contrôle `review` en redemande une.
4. Pour chaque point `BLOQUANT` ou `À CORRIGER` : corrige, relance l'étape 2, puis redemande une revue. Si tu n'es
   pas d'accord avec un point, ne l'écarte pas : écris ton argument dans la trace et laisse l'humain trancher.
5. Complète la section « Revue indépendante » de `docs/traces/$ARGUMENTS.md`.
6. Prépare la description de PR selon `.github/pull_request_template.md` et présente à l'humain : le résumé pour
   humain ; le verdict et la note du reviewer ; ce qui reste ouvert ; les critères à vérifier à la main ; ce que
   ni les contrôles ni la revue n'ont pu vérifier.
7. Ne pousse pas et n'ouvre pas la PR sans accord explicite : `node tools/risk.mjs <10 notes>` d'abord.
