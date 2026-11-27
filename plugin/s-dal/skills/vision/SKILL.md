---
name: vision
description: Part d'une idée encore floue — interroge l'humain une question à la fois, écrit la vision du projet (docs/domain/vision.md) et propose la liste ordonnée des premières fonctionnalités (docs/specs/feuille-de-route.md). N'écrit ni code ni spec. À n'utiliser que si l'humain ou la tâche reçue le demande explicitement.
argument-hint: <ton idée, même vague>
allowed-tools: Read, Grep, Glob, Write, Edit, Bash
---

> **Où travailler.** Cette commande agit sur un projet S-DAL : le dossier qui contient `project.config.json`.
> Place-toi à sa racine avant de lancer une commande `node …`. Si la session contient plusieurs projets S-DAL,
> demande à l'humain lequel est visé.
>
> **Approbation.** Tu n'approuves jamais une spec. Dans une session cloud, pousse la branche, puis demande à
> l'humain de l'approuver sur son ordinateur : tableau de bord du projet, panneau « Branches en attente ».


# /s-dal:vision — partir d'une idée encore floue

Idée : $ARGUMENTS

Tu aides l'humain à préciser son projet, puis tu écris deux documents. Tu n'écris **aucun code** et **aucune spec**.
L'humain n'est pas développeur : pas de jargon, et aucune question technique qu'il ne peut pas trancher.

## 1. Regarder l'existant
- Lis `docs/domain/vision.md` et `docs/specs/feuille-de-route.md` s'ils existent : tu es alors en **mise à jour**.
  Demande ce qui a changé, ne repose pas les questions déjà tranchées, et ne retire aucune ligne de la feuille de
  route déjà reliée à une spec.
- Lis `project` et `stacks` dans `project.config.json` : la technologie est déjà choisie, ne la redemande pas.

## 2. Interroger, une question à la fois
Pose **une seule question par message**, attends la réponse, puis passe à la suivante. Huit questions au plus ;
arrête-toi dès que tu peux écrire la vision. Pour chaque question, propose **deux à quatre réponses possibles**,
tirées de l'idée de départ, plus « autre chose » : une personne qui n'a pas encore d'avis choisit plus facilement
qu'elle n'invente. Si elle répond « je ne sais pas », propose le choix le plus simple à réaliser et note-le comme
hypothèse à confirmer.

Dans cet ordre, en sautant ce que l'idée de départ dit déjà :
1. En une phrase : c'est quoi, et pour qui ?
2. La première minute : que fait la personne, du lancement à sa première réussite ?
3. Ce qu'elle refait ensuite, encore et encore.
4. Ce qui donne envie d'y revenir, ou ce qui distingue le projet de ce qui existe.
5. Ce que le projet **n'est pas** : ce qu'on écarte, même si ce serait bien.
6. La taille visée : un prototype pour essayer l'idée, ou une première version montrable ? Seul ou à plusieurs ?
7. Les contraintes : temps disponible, images et sons (faits maison, achetés, provisoires), appareil visé.
8. À quoi reconnaîtra-t-on que la première version est réussie ?

## 3. Faire valider avant d'écrire
Résume ce que tu as compris en cinq lignes au plus et demande si c'est bien ça. Corrige jusqu'à un oui.

## 4. Écrire `docs/domain/vision.md`
Soixante lignes au plus, dans les mots de l'humain, avec ces sections : `# Vision`, `## En une phrase`,
`## Pour qui`, `## La première minute`, `## Ce qu'on refait`, `## Ce qui le distingue`,
`## Ce que le projet n'est pas`, `## Contraintes`, `## Première version réussie quand`, `## Hypothèses à confirmer`.
Des faits et des intentions : aucune consigne adressée à un agent, aucune solution technique.

## 5. Signaler les choix structurants
Liste les deux à quatre décisions que la vision impose et qui coûteraient cher à changer plus tard (par exemple
2D ou 3D, seul ou à plusieurs, où sont gardées les données). Pour chacune : la question, l'option la plus simple,
ce qu'elle interdit. Tu ne tranches pas et tu ne crées pas d'ADR toi-même : propose `/s-dal:adr <décision>` pour celles
que l'humain veut fixer maintenant.

## 6. Écrire `docs/specs/feuille-de-route.md`
Huit à douze fonctionnalités, de la plus petite chose qu'on peut essayer à la suite. Chaque ligne suit exactement
ce format, que le tableau de bord et `node tools/specs.mjs roadmap` savent lire :

`- **F1 — Titre court** : ce que la personne pourra faire, en une phrase qu'on peut vérifier en une minute d'essai.`

- **F1 est la plus petite chose utilisable de bout en bout** (on lance, on voit, on agit), jamais une fondation
  invisible : pas de ligne « mettre en place l'architecture ».
- Une ligne, un seul changement observable. Si la phrase contient « et aussi », fais deux lignes.
- Chaque ligne ne dépend que des précédentes.
- Chaque ligne tient dans une spec : `limits.diffLines` lignes modifiées et six tâches au plus. Sinon, découpe.
- Rien de ce que la vision écarte. Ce qui est tentant mais hors première version va sous `## Plus tard`, sans numéro.
- En mise à jour : garde les numéros existants et leurs mentions `(SPEC-NNNN)` ; les nouvelles lignes prennent les
  numéros suivants.

Structure du fichier : `# Feuille de route`, un paragraphe d'introduction (repris de `docs/specs/README.md`, section
« Feuille de route »), `## Fonctionnalités`, puis `## Plus tard`. Vérifie avec `node tools/specs.mjs roadmap` que
toutes les lignes sont lues.

## 7. Présenter
Montre la vision telle qu'écrite, puis la feuille de route numérotée, puis les choix structurants. Termine par :
« La liste peut changer : dis-moi ce que tu veux retirer, déplacer ou découper. Quand elle te convient, lance
`/s-dal:spec F1`. » Tu ne lances pas `/s-dal:spec` toi-même.
