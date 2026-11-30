# Plugin S-DAL

Ce plugin fait fonctionner un projet S-DAL dans les sessions où Claude Code ne lit pas les réglages du dépôt,
en particulier **les fils cloud de Projects**. Sur ton ordinateur, dans une session simple, tu n'en as pas besoin :
le dépôt suffit.

## Ce qu'il apporte

| Élément | Détail |
|---|---|
| Commandes | `/s-dal:vision`, `/s-dal:spec`, `/s-dal:implement`, `/s-dal:review`, `/s-dal:flush`, `/s-dal:adr` |
| Sous-agents | `s-dal:planner`, `s-dal:tester`, `s-dal:reviewer` |
| Garde-fous | ceux du projet lui-même : le plugin retrouve le projet et lance les fichiers de son dossier `.claude/hooks/` |

Le plugin ne contient donc pas de règles à lui : chaque projet garde les siennes, réglées par son
`project.config.json`. Le plugin ajoute seulement ce que les réglages du dépôt interdisent d'habitude et qu'un fil
cloud ne lit pas (`sudo`, `git push --force`, les commandes réservées à l'humain, la lecture des fichiers `.env`),
et protège son propre dossier.

## Trois règles de fonctionnement

1. **Hors d'un projet S-DAL, il ne fait rien.** Un projet S-DAL est un dossier qui contient `project.config.json`,
   `checks/` et `.claude/hooks/`, et qui a été initialisé pour un type de projet. Le dossier S-DAL d'origine, qui
   sert de modèle et n'a aucun type, n'est pas un projet : le plugin l'ignore.
2. **Si les garde-fous du dépôt tournent déjà**, il ne les relance pas. C'est le cas d'une session simple sur ton
   ordinateur ; le projet doit être en version 12 ou plus récente pour que le plugin le sache.
3. **Un garde-fou introuvable ou en panne refuse l'action** au lieu de la laisser passer.

## Installer

1. Sur claude.ai : *Customize > Plugins > Add > Upload plugin*, et choisis `s-dal-plugin.zip`.
2. Dans ton projet Claude Code : *Project settings > Plugins*, active `s-dal`.
3. Les réglages s'appliquent aux **nouveaux** fils.

## Travailler dans un fil

1. Demande au fil : « lance `/s-dal:spec` pour … » (ou `/s-dal:spec F3`). Le fil écrit la spec sur sa branche et la pousse.
2. Sur ton ordinateur, ouvre le tableau de bord du projet. Dans le panneau **Fils cloud** : *Actualiser*,
   *Ouvrir cette branche*, approuve la spec comme d'habitude, puis *Envoyer et relancer le fil*.
3. Le tableau de bord prévient le fil, qui lance `/s-dal:implement` puis `/s-dal:review`. S'il ne peut pas le joindre,
   il te donne le message à coller dans le fil.

Dans un fil cloud, les specs sont numérotées par l'heure (`SPEC-AAMMJJHHMMSS`) : deux fils qui travaillent en même
temps ne tirent pas le même numéro. Chaque approbation est un fichier à part dans `docs/quality/approvals/`, si bien
que deux branches approuvées se fusionnent sans conflit.

## Différences avec une session simple

- Les commandes portent le préfixe `s-dal:` et peuvent être appelées par Claude quand la tâche le demande
  explicitement (dans le dépôt, seul l'humain les lance).
- Le **gardien** (le petit modèle qui juge les commandes sensibles) n'est pas actif : il se règle dans les réglages
  du dépôt, que le fil ne lit pas. Les refus et les demandes d'accord des garde-fous restent actifs.
- Le modèle du reviewer est fixé à `sonnet` dans le plugin (distinct d'Opus, avec lequel on code le plus souvent) ; `roles.reviewer.model` ne s'applique pas ici.
- Le serveur d'outils « contexte » du dépôt n'est pas chargé : les sous-agents utilisent `node tools/ctx.mjs`.
- Une demande d'accord (par exemple avant un `git push`) met le fil en attente : tu réponds dans le fil. Pour
  l'éviter sur une commande précise, ajoute-la à `approval.allow` dans `project.config.json`.

## État de validation

Vérifié : la structure du plugin (`claude plugin validate`) ; chaque garde-fou, en simulant un fil cloud dont le
dépôt est cloné sous le dossier de travail ; le parcours d'approbation avec deux fils en parallèle et la fusion de
leurs branches. **Pas vérifié :** une vraie session de Projects avec ce plugin. La sonde `sdal-probe` a seulement
montré que les garde-fous, les commandes et les sous-agents d'un plugin s'exécutent dans un fil cloud.
