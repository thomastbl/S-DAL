# Specs — source unique de vérité

Une spec par fonctionnalité ou changement : `SPEC-NNNN-titre-court.md`, à partir de `_TEMPLATE.md`. Le numéro suivant
est donné par `node tools/specs.mjs next` : quatre chiffres au minimum, puis `SPEC-10000` et au-delà.

## Cycle de vie (champ `statut` de l'en-tête)
`brouillon` → `approuvée` → `en cours` → `en revue` → `terminée` (ou `abandonnée`)

- `brouillon` : rédigée par l'agent, conçue par le sous-agent `planner` (lecture seule).
- `approuvée` : **seul l'humain** approuve, depuis le tableau de bord (double-clic sur `Tableau-de-bord`) ou avec
  `node tools/approve.mjs SPEC-NNNN`. L'approbation est enregistrée dans `docs/quality/approvals/` (un fichier par spec) avec
  l'empreinte du contrat (sections 1 à 5). Changer le statut à la main ne suffit pas : le contrôle `spec-approval`
  refuse une spec engagée sans approbation enregistrée, ou dont le contrat a changé depuis.
- `en cours` : l'agent la passe à ce statut quand il commence `/implement`. Une seule à la fois.
- `en revue` : posée par `/review`. Dès ce statut, chaque critère d'acceptation automatisable doit être cité par
  un test (`spec-coverage`) et le verdict du critique indépendant doit exister (`review`).
- `terminée` : après fusion de la PR.

## Feuille de route
`feuille-de-route.md` est la liste de travail produite par `/vision` : les prochaines fonctionnalités, de la plus
petite chose qu'on peut essayer à la suite. Elle peut changer à tout moment ; seule une spec approuvée engage
l'agent. `/spec F1` transforme une ligne en spec et la relie à son numéro. Le tableau de bord l'affiche dans
l'onglet Specs ; `node tools/specs.mjs roadmap` la liste dans un terminal. Format d'une ligne :

`- **F1 — Titre court** : ce que la personne pourra faire, en une phrase vérifiable en une minute. (SPEC-0001)`

## Archives
Ce dossier ne contient que les specs ouvertes et les dernières specs closes (`specs.keepClosed`, 20 par défaut). Les
specs terminées ou abandonnées plus anciennes sont déplacées telles quelles dans `archive/` : au début d'une session,
à la clôture d'une spec depuis le tableau de bord, ou avec `node tools/specs.mjs archive`. Une spec archivée garde son
numéro, son approbation, sa revue et sa trace. Elle est close : l'agent ne peut plus la modifier, et un nouveau besoin
passe par une nouvelle spec, qui peut citer l'ancienne. `node tools/specs.mjs path SPEC-NNNN` donne son emplacement ;
le contrôle complet continue de la vérifier (approbation, critères cités par un test, revue).

Le code est vérifié en continu par rapport à la spec : branche et PR reliées à une spec approuvée (`spec-link`),
critères reliés aux tests (`spec-coverage`), revue faite contre la spec et non contre la conversation.

Pourquoi : une incompatibilité d'architecture coûte beaucoup moins cher à corriger dans une spec de deux pages que
dans 2 000 lignes de code générées.
