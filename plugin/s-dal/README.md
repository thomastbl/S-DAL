# Plugin S-DAL

Ce plugin fait fonctionner un projet S-DAL dans les sessions où Claude Code ne lit pas les réglages du dépôt,
en particulier **les fils cloud de Projects**. Sur ton ordinateur, dans une session simple, tu n'en as pas besoin :
le dépôt suffit.

## Ce qu'il apporte

| Élément | Détail |
|---|---|
| Commandes | `/s-dal:vision`, `/s-dal:spec`, `/s-dal:implement`, `/s-dal:review`, `/s-dal:flush`, `/s-dal:adr`, `/s-dal:auto` |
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

## Installer (une seule fois)

Le plugin s'installe depuis ce dépôt GitHub, qui sert de catalogue : il se met ensuite à jour tout seul.

1. Sur claude.ai : *Customize > Plugins*, puis *Add > Add marketplace*. Saisis `thomastbl/S-DAL` et valide.
2. Sur la ligne du catalogue `s-dal` qui apparaît, active *Sync automatically*. Installe le plugin `s-dal` s'il ne
   l'est pas déjà.
3. Si tu avais installé l'ancien fichier `s-dal-plugin.zip`, supprime cette copie : elle ne se met jamais à jour.
4. Dans chaque projet qui l'utilise : *Project settings > Plugins*, active `s-dal`. Il vaut pour les **nouveaux** fils.

Pour forcer une mise à jour sans attendre : *Check for updates* (ou *Update*) sur le catalogue.

Dans Claude Code sur ton ordinateur, si tu en as besoin hors du dépôt :

```
/plugin install s-dal --marketplace thomastbl/S-DAL
```

## Mise à jour automatique

Ceux qui ont installé le plugin depuis le catalogue reçoivent une nouvelle version dès que son numéro monte sur la
branche principale. Ce numéro est relevé par la machine, pas à la main : `node scripts/build-plugin.mjs` régénère le
plugin et relève la version si son contenu diffère de la branche principale, et la porte de qualité refuse une PR qui
modifie le plugin sans relever sa version.

## Travailler dans un fil, en mode simple

Si le projet est en mode simple (`mode: "simple"` dans son `project.config.json`), écris simplement ta demande dans
le fil. Claude applique `/s-dal:auto` de lui-même : spec, validation par la machine, tests, code, revue, puis PR. S'il
a besoin de ton avis, il te pose une ou deux questions dans le fil et attend ta réponse. Tu n'as rien à approuver sur
ton ordinateur : tu fusionnes la PR quand elle te convient.

## Travailler dans un fil, en mode complet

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
