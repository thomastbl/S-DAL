---
name: auto
description: Mode simple — mène seul une demande écrite en langage courant jusqu'à la PR. Spec conçue par le planner, validée par la machine (ou une question à l'humain si la demande est floue ou risquée), tests d'abord, code, revue indépendante, PR. À utiliser pour toute demande qui change le code quand le projet est en mode simple.
argument-hint: <la demande, en langage courant>
allowed-tools: Read, Grep, Glob, Edit, Write, Bash, Agent
---

> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.
> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,
> demande à l'humain lequel est visé.
>
> **Validation.** Tu ne passes jamais une spec à « approuvée » à la main : en mode simple, c'est
> `node tools/auto.mjs engage` qui la valide, ou qui te dit quoi demander à l'humain dans ce fil.


# /s-dal:auto — de la demande à la PR, sans commande intermédiaire (mode simple)

Demande : $ARGUMENTS

Tu enchaînes seul toutes les étapes. Tu ne t'arrêtes que dans trois cas : l'outil de validation te dit de poser une
question (étape 2) ; un blocage que tu ne sais pas lever, que tu expliques ; la PR est ouverte (étape 7). L'humain
n'est pas développeur : tu lui parles sans jargon, et tu ne lui demandes jamais de lancer une commande à ta place.

## 0. Vérifier où on en est
1. `node tools/auto.mjs mode`. S'il répond « complet », arrête-toi : dis à l'humain que le projet est en mode complet
   (il lance `/s-dal:spec`) et que le mode se change dans le tableau de bord. Sinon, retiens les réglages affichés.
2. `node tools/auto.mjs close` : les specs dont la PR a été fusionnée passent à « terminée ».
3. Reprends ce qui est en route au lieu de repartir de zéro : une spec « en cours », ou une question restée sans
   réponse, se poursuit à son étape. Une spec « en revue » dont la PR est ouverte attend la fusion par l'humain : une
   nouvelle demande repart de la branche principale, avec une nouvelle spec. Si le message de l'humain est une
   question, ou ne change aucun code : réponds simplement, sans spec.

## 1. Comprendre la demande
- Un projet entier ou une idée encore vague (« je veux un jeu de… ») : propose `/s-dal:vision` et arrête-toi.
- Plusieurs changements indépendants : une spec et une PR par changement. Traite le premier, annonce les suivants.
- Garde la demande mot pour mot : elle ouvre la spec.

## 2. Écrire la spec, puis la faire valider par la machine
1. Identifiant : `node tools/specs.mjs next`.
2. Délègue la conception au sous-agent **s-dal:planner** avec seulement : la demande mot pour mot, l'identifiant, la mention
   « mode simple », et les chemins des documents de `docs/domain/` qui concernent le sujet (dont `vision.md`).
3. Écris `docs/specs/SPEC-NNNN-titre-court.md` avec ce qu'il renvoie, `statut: brouillon`. Section 0 : la demande,
   mot pour mot. Section 9 : ses questions, deux au plus, les plus importantes.
4. Note le risque du changement dans son ensemble, sur les dix critères de `docs/quality/risk-grid.md`, puis lance
   `node tools/auto.mjs engage SPEC-NNNN <10 notes>`. Son code de sortie décide :
   - **0** : la spec est validée, continue.
   - **1** : la spec est incomplète. Corrige-la et relance.
   - **2** : il faut l'avis de l'humain. Pose-lui les questions affichées (une ou deux), en langage courant, avec les
     réponses possibles et ce que tu ferais par défaut, puis **arrête-toi**. Quand il a répondu : note sa réponse en
     section 9 (`- [x] **Q1** … — Réponse : …`), ajuste les sections 1 à 5, et relance la commande avec les mêmes notes.
     Si la commande dit que les garde-fous ne tournent pas, elle ne validera rien à sa place : demande à l'humain de
     valider lui-même la spec (tableau de bord ou `node tools/approve.mjs SPEC-NNNN`).
5. Tu ne coches jamais une question à la place de l'humain, et tu ne baisses pas une note pour passer : une note se
   justifie par ce que le changement fait vraiment (suppression de données : réversibilité 4 ou 5).

## 3. Préparer
Passe la spec à `en cours`. Branche `spec/SPEC-NNNN-titre-court` depuis la branche principale à jour ; dans une
session cloud, garde la branche qui t'a été attribuée (si sa PR précédente n'est pas encore fusionnée, préviens
l'humain que ce changement s'y ajoutera). Commit `SPEC-NNNN: écrire la spec`. Oriente-toi avec
`node tools/ctx.mjs map --mention <symboles de la spec>` plutôt qu'en lisant des fichiers entiers.

## 4. Implémenter, une tâche à la fois (section 6 de la spec)
1. `node tools/trace.mjs task SPEC-NNNN Tn`.
2. **Test d'abord.** Si le sous-agent s-dal:tester est activé, délègue-lui les tests de la tâche avec seulement la spec, la
   tâche et ses critères ; sinon écris-les toi-même. Chaque test cite `SPEC-NNNN/CA-n`. Vérifie qu'ils échouent.
3. Avant d'écrire une fonction : `node tools/ctx.mjs symbol <Nom>`. Puis le minimum de code pour faire passer les
   tests, dans la couche prévue par la spec.
4. `node checks/run.mjs --changed` jusqu'au vert, avertissements compris. Aucune règle désactivée, aucun test affaibli.
5. Coche la tâche dans la spec. Commit `SPEC-NNNN: <verbe> <quoi>`.
6. Si la tâche montre que la spec est fausse ou incomplète : écris l'écart en section 8. Si le contrat (sections 0
   à 5) doit changer, modifie-le puis repasse par `engage` ; un code 2 veut dire, là aussi, une question à l'humain.

Quand tout est coché : `node tools/trace.mjs done`, rédige `docs/traces/SPEC-NNNN.md` à partir de
`docs/traces/_TEMPLATE.md`, puis `node tools/trace.mjs report SPEC-NNNN --write` et `node tools/ctx.mjs diagram --write`.
Un ADR (`node tools/specs.mjs next-adr`, `docs/adr/_TEMPLATE.md`, statut `proposée`) ne s'écrit que pour un vrai choix
d'architecture, coûteux à défaire : nouvelle dépendance ou technologie, façon de garder les données, protocole,
changement de couches. Toute autre décision va dans la trace.

## 5. Revue indépendante
1. Passe la spec à `en revue` et commite tout : le verdict est lié au commit relu.
2. `node checks/run.mjs --strict` jusqu'au vert.
3. Délègue au sous-agent **s-dal:reviewer** avec **uniquement** l'identifiant et la branche de base. Ne lui résume rien :
   il juge la spec par rapport à la demande d'origine, puis le code par rapport à la spec.
4. Pour chaque point `BLOQUANT` ou `À CORRIGER` : corrige, reprends au point 2, commite, redemande une revue. Si tu
   n'es pas d'accord avec un point, écris ton argument dans la trace : l'humain tranchera. Au-delà du nombre de tours
   de revue affiché à l'étape 0, arrête-toi et explique à l'humain ce qui résiste.
5. Complète la section « Revue indépendante » de la trace.

## 6. Mémoire
Ce que la session a établi et qui restera vrai va dans `docs/knowledge/facts.md` (format et types :
`docs/knowledge/README.md` ; cherche d'abord l'existant avec `node tools/ctx.mjs kb <mots>` ; un fait remplacé reçoit
sa pierre tombale). Puis `node checks/run.mjs --only memory,context-budget`.

## 7. Ouvrir la PR et rendre la main
1. `node checks/run.mjs` au vert, tout commité.
2. Pousse ta branche de travail, jamais la branche principale. Ouvre la PR : titre `SPEC-NNNN: …`, description selon
   `.github/pull_request_template.md`. Le résumé pour humain commence par « Ce que j'ai compris de ta demande », en
   deux phrases, puis : ce qui change pour l'utilisateur, les questions posées et les réponses reçues, la note du
   reviewer, ce qui n'a pas pu être vérifié, ce qui reste à vérifier à la main.
3. Tu ne fusionnes jamais. Termine par un message court à l'humain, en langage courant : ce qui est fait, le lien de
   la PR, ce qu'il doit essayer lui-même, et « fusionne la PR si cela te convient ».
