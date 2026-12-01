# S-DAL — Spec-Driven Agentic Lifecycle

**S-DAL** est un template de projet piloté par agents, pour Claude Code : un dépôt de départ pour **n'importe quel type de projet** (web, API, programme Python, jeu Godot, Unity ou Roblox,
ou tout autre langage), qui encadre un agent de code pour qu'il ne dérive pas : le code part d'une spec approuvée
par l'humain, il est jugé par des contrôles automatiques que l'agent ne peut pas modifier, relu par un critique
indépendant, et chaque décision laisse une trace lisible.

Il applique les mesures contre l'« entropie agentique » — la dérive progressive d'un code écrit par des actions
autonomes, rapides et à vue courte. La correspondance mesure par mesure est dans
[`docs/CONFORMITE.md`](docs/CONFORMITE.md).

**Tout se règle dans un seul fichier : `project.config.json`.**

---

## Démarrage

Prérequis : [Claude Code](https://code.claude.com), Node.js ≥ 20 (hooks, contrôles et outils sont en Node, sans
dépendance), git.

### Sans ligne de commande : l'assistant

Double-clique sur **`S-DAL`** dans ce dossier (`S-DAL.cmd` sous Windows, `S-DAL.command` sous macOS, `S-DAL.sh` sous
Linux). Une page s'ouvre dans ton navigateur et te guide, étape par étape :

- **Créer un nouveau projet** : type de projet, nom, emplacement, vérification, création. Le dossier S-DAL n'est pas
  modifié : le projet est créé ailleurs, à partir d'une copie.
- **Équiper un projet existant** : tu choisis le dossier, le type est reconnu d'après ses fichiers, une copie de
  sécurité est faite avant toute modification, et l'installation s'annule d'un clic.
- **Tes projets** : la liste des projets créés ou équipés, avec pour chacun un bouton *Tableau de bord*, *Claude Code*
  et *Dossier*.

Dans chaque projet, le fichier **`Tableau-de-bord`** (même principe : `.cmd`, `.command`, `.sh`) ouvre son tableau de
bord d'un double-clic.

L'assistant est réservé à l'humain, comme le tableau de bord : il refuse de démarrer dans un terminal ouvert par un
agent, et l'agent ne peut ni le lancer ni lui parler. Il garde la liste de tes projets dans ton dossier personnel
(`.s-dal/projects.json`), hors de tout projet.

### En ligne de commande

1. **Créer le dépôt** : pousse ce dossier sur GitHub, puis *Settings → General → Template repository*. Pour chaque
   projet : *Use this template*, puis clone.
2. **Choisir le type de projet** (une seule fois, toi, pas l'agent) :
   ```bash
   node scripts/init.mjs --list
   node scripts/init.mjs game-godot --name mon-jeu
   node scripts/init.mjs web-ts --name mon-app
   node scripts/init.mjs api-go:api web-ts:web --name mon-app    # plusieurs piles, chacune dans son dossier
   node scripts/init.mjs generic                                 # tout autre projet
   ```
3. **Installer les outils** indiqués par le script, puis premier commit.
4. **Vérifier** : `node checks/run.mjs` — tout doit être vert ou « ignoré » (outil pas encore installé).
5. **Protéger `main`** sur GitHub (*Settings → Branches*) : PR obligatoire, contrôles « Porte de qualité » et
   « Gouvernance » requis. « Gouvernance » échoue dès qu'une PR touche les règles du jeu : tu relis, puis tu fusionnes
   toi-même. Vérifie que `.github/CODEOWNERS` désigne ton identifiant GitHub.

| Type | Pour | Couches par défaut | Outils de la pile |
|---|---|---|---|
| `web-ts` | application web ou service Node en TypeScript | domain → application → infrastructure / presentation | ESLint, tsc, Vitest, npm audit |
| `api-go` | API ou service en Go | idem, sous `internal/` | golangci-lint, go build, go test, govulncheck |
| `python` | service, outil ou programme IA | idem, sous `src/app/` | ruff, mypy, pytest, pip-audit |
| `game-godot` | jeu Godot 4 (GDScript) | core → gameplay → services / ui | gdlint, gdformat |
| `game-unity` | jeu Unity (C#) | Core → Gameplay → Services / UI, plus assembly definitions | à renseigner |
| `game-roblox` | jeu Roblox (Luau, Rojo) | shared → server / client | selene, stylua |
| `generic` | tout le reste | aucune (à déclarer si voulu) | à renseigner |

Chaque type fournit un petit exemple de code rangé en couches, les règles de la pile et ses conventions. Les
contrôles universels (couches, cycles, couplage, lisibilité, duplication, secrets, règles du projet) fonctionnent
pour tous les types, y compris `generic`, sans outil externe.

## Sur un projet existant

Le template s'installe aussi sur un projet déjà commencé, sans copier d'exemple de code et sans rien détruire.
Le plus simple : l'assistant (double-clic sur `S-DAL`, puis « Équiper un projet existant »). En ligne de commande,
depuis le dossier du template (vierge), pas depuis le projet :

```bash
node scripts/adopt.mjs /chemin/vers/mon-projet game-godot --name mon-jeu
node scripts/adopt.mjs /chemin/vers/mon-projet api-go:api web-ts:web      # piles dans des sous-dossiers
```

Ce que fait la commande, dans l'ordre :

1. **Sauvegarde** : copie complète du projet à côté de lui (`mon-projet-avant-template-<date>`), `.git` et
   modifications non commitées compris, puis vérification fichier par fichier. Si la copie est incomplète, rien
   n'est touché. Les dossiers régénérables (`node_modules`, `.godot`, `Library`, caches) ne sont pas copiés.
2. **Point de retour git** (si le projet est un dépôt) : étiquette `avant-template-<date>` et branche
   `chore/adoption-template`. Rien n'est commité à ta place.
3. **Installation de la gouvernance.** Un fichier du projet n'est jamais écrasé : s'il doit être remplacé
   (`CLAUDE.md`, `.claude/settings.json`…), l'ancien est d'abord déplacé dans `docs/adoption/anciens/`. Ton
   `README.md` reste le tien ; le guide du template devient `docs/TEMPLATE.md`.
4. **Déclaration de la pile en mode adoption** : aucune couche imposée, seules les commandes dont l'outillage existe
   déjà sont retenues, et les contrôles que le code existant ne peut pas encore respecter démarrent en `warn`.
5. **Rapport** : `docs/adoption/RAPPORT.md` — ce qui a été fait, ce qui reste à faire à la main, état des lieux.

Si le projet a déjà un dossier `scripts/`, `tools/`, `checks/` ou `presets/`, tes fichiers y restent modifiables et
analysés ; seuls les fichiers du template y sont protégés.

**Revenir en arrière**, à tout moment :

```bash
node scripts/adopt.mjs --revert /chemin/vers/mon-projet
```

Le projet est remis exactement dans l'état de la sauvegarde. L'état équipé est mis de côté dans
`mon-projet-equipe-<date>` (le retour arrière est lui-même réversible) et la sauvegarde est conservée. Les
dépendances et caches d'avant ne sont pas touchés ; ceux apparus depuis sont retirés.

## Utilisation au quotidien

| Étape | Qui | Commande |
|---|---|---|
| Partir d'une idée encore floue | toi | `/vision un jeu où…` : l'agent t'interroge, écrit la vision (`docs/domain/vision.md`) et propose la feuille de route (`docs/specs/feuille-de-route.md`) |
| Décrire le besoin | toi | `/spec je veux que le joueur puisse…`, ou `/spec F1` pour une ligne de la feuille de route |
| Relire et approuver la spec | **toi uniquement** | bouton « Approuver » du tableau de bord, ou `node tools/approve.mjs SPEC-0001` |
| Implémenter, tâche par tâche | agent + sous-agent tester | `/implement SPEC-0001` |
| Lancer la revue indépendante | toi | `/review SPEC-0001` : le sous-agent reviewer note le travail et te le résume |
| Pousser, ouvrir la PR, fusionner | toi (l'agent demande) | la CI bloque si un contrôle échoue |
| Avant de compacter une longue session | agent | `/flush`, puis `/compact` |

Ce tableau décrit le **mode complet**, celui du départ. En **mode simple**, tu écris seulement ta demande : voir la
section suivante.

Tu n'as pas besoin de lire le code. Ce que tu relis : la spec (deux pages, en langage courant), le **résumé pour
humain** de la PR, la note du reviewer, les critères marqués `(manuel)` — utiles pour un jeu, où le ressenti ne se
teste pas — et `docs/CARTE.md`, la carte du projet.

## Mode simple : tu écris ta demande, l'agent fait le reste

Réglage `mode` de `project.config.json` : `"complet"` (valeur de départ) ou `"simple"`. Il se change dans le tableau
de bord, ou à la main puis `node scripts/configure.mjs`. L'agent ne peut pas le changer lui-même. Il prend effet à
la session suivante.

En mode simple, tu écris ce que tu veux, en langage courant, sans commande. L'agent applique `/auto` de lui-même :

| Étape | Qui | Ce qui se passe |
|---|---|---|
| Écrire la demande | toi | « je veux que le joueur puisse… » |
| Écrire la spec | agent + planner | la spec commence par ta demande, recopiée mot pour mot |
| Valider la spec | la machine | `node tools/auto.mjs engage` : demande claire et peu risquée, l'agent avance ; sinon il te pose une ou deux questions simples et attend ta réponse |
| Tests, puis code | agent + tester | une tâche à la fois, contrôles après chaque tâche |
| Revue | reviewer | il vérifie aussi que la spec dit bien ce que tu as demandé |
| PR | agent | résumé en langage courant, qui commence par « Ce que j'ai compris de ta demande » |
| Fusionner | **toi uniquement** | c'est là que tu gardes le dernier mot |

**Ce qui est gardé**, parce que c'est ce qui empêche un projet de se dégrader : la spec écrite avant le code et qui
reste la référence, les tests écrits avant le code, les contrôles automatiques, la protection des règles, le critique
indépendant, les traces et la mémoire du projet.

**Ce qui est allégé** : tu n'enchaînes plus `/spec`, `/implement` et `/review`, tu n'approuves plus chaque spec, et
un ADR n'est écrit que pour un vrai choix d'architecture.

**Ce qui devient plus strict**, pour compenser l'absence de ta relecture de la spec :

- Sans spec validée, l'écriture de code est refusée, par l'éditeur comme par le shell (en mode complet, c'est un
  rappel).
- La porte de qualité est toujours bloquante, quel que soit `gate.mode`, et les contrôles `integrity`, `secrets`,
  `spec-link`, `spec-approval`, `spec-coverage`, `review` et `tests` valent toujours `error`.
- Une PR n'est verte que si sa spec est `en revue` : toutes les tâches faites, chaque critère cité par un test, et le
  verdict du critique indépendant enregistré.
- L'agent ne peut pas se répondre à ta place : quand une question t'est posée, la validation attend un message de ta
  part. Il ne peut pas non plus fusionner, ni pousser sur la branche principale sans ton accord.

**Quand l'agent te pose-t-il une question ?** Quand le planner relève une ambiguïté, quand la grille de risque
(`docs/quality/risk-grid.md`) dépasse le seuil, quand le plan compte plus de `simple.tasksMax` tâches (6), ou quand
ta demande touche un sujet sensible (mots de passe, paiement, données personnelles, migration, mise en production,
suppression de données… : liste `simple.sensitive`). Ce dernier filet ne dépend pas du jugement de l'agent : la
machine lit ta demande. Il te pose la question en langage courant, avec les réponses possibles.

**Limites.** Les notes de risque sont données par l'agent : c'est la machine qui calcule et tranche, mais c'est lui
qui évalue. Personne ne relit la spec avant le code ; si l'agent a mal compris sans s'en douter, tu le vois dans le
résumé de la PR, avant de fusionner, et non avant le code. Pour un changement délicat, repasse en mode complet.
Le critique indépendant réévalue ces notes et refuse une spec sous-notée. Dans une session où les garde-fous ne
tournent pas (ni réglages du dépôt, ni plugin), ta réponse à une question ne peut pas être vérifiée : l'agent ne
valide alors rien à ta place, il te demande de valider la spec toi-même (tableau de bord ou
`node tools/approve.mjs SPEC-NNNN`).

## Mettre à jour S-DAL dans un projet

Quand ce dossier S-DAL reçoit une nouvelle version, reporte-la dans chaque projet : dans l'assistant, *Mettre à jour
S-DAL* en face du projet ; ou `node scripts/update.mjs /chemin/vers/le-projet` (`--check` pour voir sans écrire,
`--commit --push` pour enregistrer et envoyer). Le code de S-DAL est remplacé ; ton code, tes specs, tes décisions,
`CLAUDE.md` et `project.config.json` ne sont pas touchés. La mise à jour est refusée si des fichiers du projet sont
modifiés sans être enregistrés, ou si le projet n'est pas sur sa branche principale.

Le dossier S-DAL lui-même doit d'abord avoir cette nouvelle version. S'il a du retard sur GitHub (une PR fusionnée
en ligne, par exemple), l'assistant l'affiche en haut de sa page avec un bouton **Mettre à jour le dossier S-DAL** :
pas de `git pull` à taper. Tant que ce retard existe, *Mettre à jour S-DAL* n'apporte rien de neuf aux projets, et
l'assistant le dit.

## Dans le cloud : les fils de Projects

Un fil cloud de Projects ne lit pas les réglages du dépôt : ni les commandes, ni les sous-agents, ni les garde-fous.
Le **plugin S-DAL** (`plugin/s-dal/`, voir son `README.md`) les y apporte : il retrouve le projet dans le fil et lance
ses propres garde-fous. Ce dépôt sert aussi de catalogue de plugins (`.claude-plugin/marketplace.json`).

- **Installer, une seule fois** : sur claude.ai, *Customize > Plugins > Add > Add marketplace* avec `thomastbl/S-DAL`,
  active *Sync automatically*, puis active `s-dal` dans *Project settings > Plugins* du projet. Le plugin se met
  ensuite à jour tout seul (détail : `plugin/s-dal/README.md`).
- **Commandes** : `/s-dal:spec`, `/s-dal:implement`, `/s-dal:review`… Les sous-agents s'appellent `s-dal:planner`,
  `s-dal:tester`, `s-dal:reviewer`.
- **Approuver et piloter** : toujours sur ton ordinateur. Dans le tableau de bord, le panneau **Fils cloud** liste
  chaque branche qui porte une spec, dit où elle en est et ce qui t'attend, avec une action principale : *Ouvrir cette
  branche* puis approuver, *Envoyer et relancer le fil*, *Fusionner la PR*, *Mettre à jour ce dossier*.
- **Relancer un fil sans ouvrir Claude Code** : le tableau de bord lui écrit avec la commande `claude` (il lit
  l'identifiant du fil dans la ligne `Claude-Session:` de ses enregistrements) ; à défaut, il commente sa PR ; à
  défaut encore, il te donne le message à coller. Le texte envoyé est fixé par le tableau de bord, jamais par la page.
- **Outil GitHub (`gh`), facultatif** : il sert à afficher l'état des PR et à les fusionner d'ici.
  `winget install --id GitHub.cli`, puis `gh auth login`.
- **Vérifications de la PR** : si un contrôle a tourné sur GitHub et refuse, le panneau le nomme et ne fusionne pas.
  Si GitHub n'a rien lancé (paiement en échec, plafond de dépense de GitHub Actions), il le dit et propose *Vérifier
  sur cet ordinateur* : la branche, fusionnée avec la branche principale, est sortie dans un dossier temporaire et
  `node checks/run.mjs` y tourne. Le verdict vaut tant que ni la branche ni la branche principale ne bougent. Une
  branche qui modifie des fichiers protégés ne se vérifie pas d'ici.
- **En parallèle** : dans un fil cloud, les specs sont numérotées par l'heure (`SPEC-AAMMJJHHMMSS`), et chaque
  approbation est un fichier à part (`docs/quality/approvals/SPEC-….json`) : deux branches se fusionnent sans conflit.
  `specs.numbering` vaut `auto` (par l'heure dans le cloud, en suite ailleurs), `suite` ou `horodatage`.

Après une modification d'une commande ou d'un sous-agent du template : `node scripts/build-plugin.mjs` régénère ceux
du plugin et relève sa version si son contenu a changé ; la porte de qualité refuse une PR qui l'oublie. Les projets créés avec S-DAL ne contiennent ni le plugin ni ce script.

## Tableau de bord

Double-clique sur **`Tableau-de-bord`** dans le dossier du projet, ou clique sur *Tableau de bord* dans l'assistant.
Une fenêtre noire s'ouvre (garde-la ouverte : la fermer arrête le tableau de bord), puis la page s'ouvre toute seule
dans ton navigateur, déjà connectée. En ligne de commande : `node tools/dashboard.mjs`, dans un terminal à toi.

Si la page demande un code, c'est le **code à six chiffres affiché dans la fenêtre noire**. Deux tableaux de bord
peuvent tourner en même temps : chacun prend le premier port libre.

**Deux pages, selon le mode de travail du projet** (réglage `mode` de `project.config.json`, `"simple"` ou
`"complet"`). Le mode se change depuis le tableau de bord lui-même : bouton *Réglages* de la page simple, ou onglet
*Réglages* de la page complète. Le changement est écrit pour toi, les fichiers dérivés sont régénérés et le verrou
d'intégrité suit ; un fichier de gouvernance déjà modifié et pas encore relu reste, lui, à valider. Claude prend le
nouveau mode en compte à sa prochaine conversation.

**Envoyer sur GitHub.** Un changement de mode, un réglage ou une validation des fichiers de règles faits dans le
tableau de bord n'existent d'abord que sur ton ordinateur ; les conversations Claude en ligne lisent le projet sur
GitHub. Tant que ce n'est pas envoyé, les deux pages l'affichent avec un bouton **Envoyer sur GitHub** (depuis la
branche principale). Seuls partent les fichiers de gouvernance que tu as validés ; les contrôles du projet passent
avant l'envoi, comme pour tout envoi. Si la branche principale n'accepte que des PR, tes réglages partent sur une
branche `reglages/…` et la page te donne le lien pour la fusionner.

**Page du mode simple.** Une seule colonne, sans commande à retenir :

| Partie | Ce que tu y lis |
|---|---|
| La phrase du haut | à qui c'est le tour : toi, Claude, ou personne |
| À toi | ce qui attend ton action : des réglages ou validations à **envoyer sur GitHub**, une question de Claude avant de coder, ton **accord** quand il ne veut pas démarrer seul (demande risquée, sujet sensible, gros chantier), une demande prête à **fusionner** (avec ce qu'il te reste à essayer toi-même), des fichiers de règles à relire et **valider**, un contrôle rouge à faire corriger, ton dossier en retard sur GitHub |
| En cours | chaque demande, étape par étape (compris, tests et code, relecture, à fusionner, livré), et **ce que Claude a compris** : ta demande mot pour mot, l'objectif, ce qui sera fait ou non, les critères |
| Contrôles | vert, ambre ou rouge, regroupés par ce qu'ils protègent ; le détail de chaque contrôle se déplie |
| Livré | les demandes terminées |

**Page du mode complet.** Elle montre tout, onglet par onglet :

| Onglet | Ce que tu y fais |
|---|---|
| Specs | voir chaque spec avancer de station en station, avec une couleur par état ; chercher, filtrer par état, trier, consulter les archives ; voir, en tête de page et dans chaque spec, **l'étape qui t'attend** ; lire une spec et l'**approuver** ; la marquer terminée ou l'abandonner |
| Signaux | l'état de chaque contrôle (vert, ambre, rouge) et le détail des échecs ; relancer les contrôles |
| Activité | les actions à risque que les garde-fous ont refusées ou t'ont soumises |
| Carte | comment le code est rangé, qui dépend de qui, quels fichiers sont trop couplés |
| Gouvernance | les fichiers protégés modifiés depuis ta dernière validation, avec leur diff ; les propositions de l'agent |
| Réglages | les réglages courants, sans éditer le fichier JSON |
| Specs (suite) | la **feuille de route** issue de `/vision` : ce qui est lancé, la prochaine fonctionnalité et sa commande à copier |
| Guide | par où commencer selon ta situation : partir d'une idée, créer une fonctionnalité, bien formuler une demande ; des exemples à copier et, pour chaque étape, les specs qui s'y trouvent |

**Tes étapes.** En tête de l'onglet Specs, le panneau « À toi de jouer » liste ce qui attend une action de ta part,
toutes specs confondues : une ligne apparaît quand l'étape arrive et disparaît une fois faite. Dans chaque spec,
« Tes étapes » montre le parcours complet : ce qui est fait, l'étape à faire maintenant avec son bouton ou sa commande
à copier, ce qui viendra ensuite (approuver, lancer `/implement`, laisser l'agent travailler, lancer `/review`,
cocher les critères à vérifier à la main, clore). Quand une étape arrive pendant que la page est ouverte, un message
s'affiche et le titre de l'onglet du navigateur indique le nombre d'actions en attente.

Le tableau de bord peut approuver une spec, changer la configuration et valider des fichiers de gouvernance : il est
donc **réservé à l'humain**, et l'agent ne doit pas pouvoir s'en servir. Les protections, par couches :

- **Il refuse de démarrer** dans un terminal ouvert par un agent, ou sans terminal interactif.
- **L'agent ne peut pas le lancer ni lui parler** : les hooks et les permissions refusent `node tools/dashboard.mjs`,
  `node tools/approve.mjs`, les lanceurs `Tableau-de-bord` et `S-DAL`, et toute commande visant son adresse locale.
- **Appairage** : au lancement, la page reçoit une clé à usage unique, valable deux minutes, jamais écrite sur disque ;
  si elle sert une deuxième fois, la fenêtre noire affiche une alerte. À défaut, la page demande le code à six
  chiffres, affiché seulement dans cette fenêtre. Cinq essais faux et il s'arrête. Pour exiger le code à chaque
  fois : `dashboard.autoPair: false` dans `project.config.json`, ou `node tools/dashboard.mjs --code`.
- **Il n'écoute que ta machine** (`127.0.0.1`), vérifie le nom d'hôte et l'origine de chaque écriture, et exige le
  jeton de session sur chaque appel : une page web ouverte dans un autre onglet ne peut rien lui faire faire.
- **Rien de ce que l'agent écrit n'est exécuté** : le texte des specs, des traces et des diffs est affiché comme du
  texte, jamais comme du HTML, et la page interdit tout script qui ne vient pas d'elle.
- **Tu approuves ce que tu as lu** : si une spec ou un fichier a changé entre ta lecture et ton clic, l'action est
  refusée. Pour valider des fichiers de gouvernance, il faut avoir ouvert le diff de chacun.
- **Approbation enregistrée** : chaque approbation est inscrite dans `docs/quality/approvals/` (un fichier par spec), avec l'empreinte
  du contrat approuvé (sections 1 à 5 de la spec). Le contrôle `spec-approval` refuse une spec dont le statut a été
  changé autrement, ou dont le contrat a été réécrit après coup.

Sans navigateur : `node tools/approve.mjs` liste les specs, `node tools/approve.mjs SPEC-0001` affiche le contrat
et demande confirmation.

---

## Configuration : `project.config.json`

Après toute modification : `node scripts/configure.mjs`, qui régénère les fichiers dérivés (réglages Claude Code,
règles par couche, tableau de `docs/architecture.md`, modèles des sous-agents) et revalide les fichiers de
gouvernance. Puis redémarre Claude Code. L'agent ne peut ni modifier ce fichier ni lancer ce script.

| Clé | Rôle | Valeurs |
|---|---|---|
| `mode` | qui enchaîne les étapes : toi (`complet`) ou l'agent, de ta demande à la PR (`simple`) | `complet` (départ), `simple` |
| `simple` | réglages du mode simple : tâches par spec, tours de revue avant de demander de l'aide, sujets toujours confirmés avec toi | `tasksMax` (6), `reviewRoundsMax` (3), `sensitive` (liste par défaut) |
| `gate.mode` | la porte de qualité bloque-t-elle ? Toujours bloquante en mode simple | `warn` (départ), `enforce` |
| `gate.checks.<contrôle>` | niveau de chaque contrôle | `error`, `warn`, `off` |
| `principles` | règles de développement par défaut : modules débranchables, clean architecture, zéro commentaire | voir ci-dessous |
| `limits` | tailles : mémoire, duplication, PR, couplage, durée des tests | nombres |
| `readability` | seuils de lisibilité (ligne, identifiants, imbrication, complexité) | nombres |
| `stacks[]` | piles du projet : `path`, `languages`, `source`, `layers`, `composition`, `modules`, `commands`, `conventions` | voir ci-dessous |
| `approval.level` | approbation des commandes | `manuel`, `semi-auto`, `auto` |
| `approval.allow` / `ask` / `deny` | préfixes de commandes autorisés, soumis, refusés | listes |
| `risk` | seuil de la grille de risque, alerte de risque cumulé | nombres |
| `reminders` | seuils et désactivation des rappels système | `thresholds`, `disabled`, `cooldown` |
| `context` | troncature des sorties, délais, lecture bornée, taille de la carte | nombres |
| `roles` | modèles du planner, du tester et du reviewer ; tester activé ou non ; gardien | voir ci-dessous |
| `git` | branches protégées, format des branches et des commits | expressions |
| `specs.keepClosed` | nombre de specs closes gardées dans `docs/specs/` ; les plus anciennes vont dans `docs/specs/archive/` | entier (20) |
| `memory.triggers` | documents de domaine à charger selon les mots de la demande | `{ keywords, load }` |
| `rules` | règles propres au projet, sans écrire de code | `{ id, message, paths, pattern \| requires }` |
| `skills.allowedTools` | outils qu'une skill a le droit de déclarer | liste |
| `languages` | ajouter ou ajuster un langage (extensions, imports, commentaires) | voir `checks/languages.json` |
| `ci` | options de CI (`codeql`) | booléens |
| `protectedPaths` | fichiers que l'agent ne peut pas modifier | chemins |

**Principes de développement par défaut.** Trois règles s'appliquent à tout projet créé avec S-DAL. Leur texte est
écrit dans `docs/architecture.md` (toujours chargé par l'agent) et une machine les fait respecter. Chaque projet peut
en couper une (`"enabled": false` : le texte disparaît et le contrôle est ignoré), en régler la sévérité
(`gate.checks`) ou en réécrire le texte (`"text": "…"`).

| Principe | Ce que la machine bloque | Ce qui reste au reviewer |
|---|---|---|
| `modularity` — chaque fonctionnalité est un module débranchable | contrôle `modularity` : un module n'importe pas un autre module (sauf `modules.shared`) ; le noyau n'importe aucun module ; seule la racine de composition le branche, par son point d'entrée (`modules.entry`), en au plus `modules.plugPointsMax` endroits ; chaque module a son point d'entrée | couplage caché : événements ou clés nommés par chaîne, tables ou état global partagés, réflexion |
| `cleanArchitecture` — les dépendances pointent vers l'intérieur | contrôle `architecture` : sens des dépendances entre couches, domaine et cas d'usage purs (`pure`, `allowExternal`), aucun fichier hors couche, aucune lecture de variable d'environnement hors de la racine de composition, pas de cycle | ports bien découpés, logique métier restée dans le domaine, adaptateurs minces |
| `noComments` — zéro commentaire dans le code | contrôle `no-comments`, pour tous les langages, tests compris, docstrings Python comprises ; règle ESLint `s-dal/no-comments` dans le kit web-ts pour l'éditeur | noms qui mentent, code qui aurait eu besoin d'une explication : le pourquoi va dans la spec ou la trace |

Exceptions admises par `no-comments` : les directives lues par un outil (shebang, encodage, `eslint-disable … -- raison`,
`@ts-expect-error`, `# noqa`, `# type: ignore`, `//go:build`, `//nolint:… // raison`, `--!strict`, `gdlint:`, SPDX,
et un commentaire réduit à `SPEC-NNNN/CA-n` dans un test). Réglages :
```json
"principles": {
  "modularity": { "enabled": true },
  "cleanArchitecture": { "enabled": true },
  "noComments": { "enabled": true, "docComments": false, "allow": ["^\\s*TODO\\(#\\d+\\)"], "exclude": ["src/generated/**"] }
}
```
`docComments: true` admet la documentation attachée à une déclaration (docstring, `/** */`, `///`), utile pour une
bibliothèque publique. `allow` ajoute des motifs de commentaires admis, `exclude` des fichiers ignorés (code généré).
Sans section `principles` (projet équipé avant cette version), aucun de ces trois contrôles ne s'applique : ajouter
la section pour les activer.

**Modules.** Dans `stacks[].modules` : `paths` (dossiers de modules, `*` = un module), `entry` (fichier par lequel
on entre dans un module), `shared` (modules que les autres peuvent importer), `plugPointsMax` (1 par défaut). Les
presets web-ts, python, api-go et game-godot rangent une fonctionnalité dans `src/features/<nom>/` (ou équivalent),
avec ses propres couches (`src/features/*/domain`…) et un `module.ts` qui l'assemble ; `src/main.ts` la branche en
une ligne. Pour Unity, un `.asmdef` par fonctionnalité fait respecter la même règle à la compilation.

**Adapter les couches.** Dans `stacks[].layers`, chaque couche a ses dossiers (`paths`), une `description`, la liste
des couches dont elle peut dépendre (`mayImport`) et, si besoin, `pure: true` (aucune bibliothèque externe, sauf
celles que l'expression `allowExternal` admet) ou
`importPatterns` (pour les langages qui importent par nom plutôt que par chemin). Exemple, pour ajouter une couche
`ia` à un jeu :
```json
"ia": { "paths": ["ia"], "description": "Comportements des personnages non joueurs.", "mayImport": ["core"] }
```

**Adapter les commandes.** `stacks[].commands` accepte `lint`, `lintFiles` (avec `{files}` ou `{dirs}`), `types`,
`tests`, `security`, `bench`. Une commande absente est simplement ignorée ; un outil absent est signalé sans bloquer
en local, et bloque en CI. La commande de tests se règle aussi sans ouvrir le fichier : case **Commande de
tests** des *Réglages* du tableau de bord (page simple et page complète), une par pile ; pense ensuite à **Envoyer
sur GitHub**.

**Ajouter une règle du projet**, par exemple interdire un appel dans une couche :
```json
"rules": [{ "id": "pas-de-get-node", "paths": ["core/**"], "pattern": "get_node\\(", "message": "Le cœur ne touche pas à l'arbre de scène." }]
```

**Rôles.** `roles.reviewer.model` doit désigner un modèle **différent** de celui avec lequel tu codes (`opus`,
`sonnet`, `haiku`, ou un identifiant complet). Par défaut `sonnet`, parce qu'on code le plus souvent avec
`opus` : si tu codes avec Sonnet, mets `opus` ici. `roles.guardian` active un modèle dédié qui inspecte les commandes
sensibles avant exécution (`patterns` vide = toutes les commandes ; `enabled: false` pour le couper).
`roles.tester.enabled: false` laisse l'agent écrire lui-même ses tests.

---

## Ce que fait chaque mécanisme

| Manifestation de l'entropie | Contre-mesures | Où |
|---|---|---|
| Dérive par rapport à l'intention architecturale | spec approuvée par l'humain, ou en mode simple validée par la machine et relue par le critique contre la demande d'origine ; planificateur en lecture seule ; couches vérifiées ; règles par couche chargées à la demande | `docs/specs/`, `.claude/agents/planner.md`, contrôles `spec-link`, `architecture` |
| Défauts invisibles aux tests | couches, cycles, couplage, lisibilité, duplication, sécurité contrôlés à part ; code turnover | `checks/code.mjs`, `scripts/metrics/turnover.mjs` |
| Oubli des instructions | 26 rappels en 6 catégories, déclenchés par des événements ; ré-ancrage après compaction | `.claude/hooks/reminders.json`, `.claude/hooks/post-tool.mjs` |
| Saturation du contexte | carte du dépôt classée, extraction ciblée, lecture bornée, troncature, sorties compactes | `tools/ctx.mjs`, `.claude/hooks/guard-read.mjs` |
| Mémoire qui grossit ou se contredit | trois niveaux, faits typés, pierres tombales, portées, recherche dédiée, `/flush` | `docs/knowledge/`, `tools/mcp-server.mjs`, contrôles `memory`, `context-budget` |
| Redondance entre agents | trois couches de rôles, un seul agent écrit le code de production | `.claude/agents/`, `CLAUDE.md` §7 |
| Auto-vérification bruitée | juge déterministe ; critique indépendant noté, sur un autre modèle ; porte en CI | `checks/run.mjs`, `.claude/agents/reviewer.md`, `.github/workflows/quality-gate.yml` |
| Actions dangereuses qui s'accumulent | 5 couches de sécurité, grille de risque calculée, gardien, risque cumulé | `.claude/hooks/guard-bash.mjs`, `.claude/hooks/patterns.json`, `tools/risk.mjs` |
| Contamination par des skills ou du contenu externe | registre, audit des skills, mémoire sans instructions, réglages figés en session | contrôle `skills-audit`, `docs/quality/skills-registry.md`, `.claude/hooks/config-change.mjs` |
| Dette de prompt | gabarits centralisés, variables déclarées, structure standard | `prompts/`, contrôle `prompts` |
| Dette cognitive | traces de raisonnement et graphe d'exécution, petites PR, résumé pour humain, carte du projet | `tools/trace.mjs`, `docs/traces/`, contrôle `diff-size` |

## Déploiement progressif de la porte de qualité

1. **Avertissement** (`gate.mode: "warn"`, état initial) : tout est mesuré, rien ne bloque en CI. Les hooks font déjà
   corriger l'agent au fil de l'eau.
2. **Revue de PR par règles** : active `.github/workflows/ai-review.yml` (secret `CLAUDE_CODE_OAUTH_TOKEN` généré
   par `claude setup-token`, variable de dépôt `AI_REVIEW=true`).
3. **Validation locale** : hooks git (`.githooks/`), `/review`, contrôles après chaque écriture — déjà en place.
4. **Mode bloquant** (`gate.mode: "enforce"`) : les contrôles à `error` bloquent la fusion.
   `node checks/run.mjs --report` montre lesquels sont assez fiables pour passer de `warn` à `error`.
5. **Audit continu** : note les faux positifs dans `docs/quality/false-positives.md` et ajuste par PR dédiée.

## Commandes

```bash
node checks/run.mjs                    # tous les contrôles (--changed, --strict, --only a,b, --fast, --report)
node checks/run.mjs --relock           # toi uniquement : valider des fichiers de gouvernance relus
node scripts/configure.mjs             # toi uniquement : appliquer project.config.json (--check pour prévisualiser)
node scripts/adopt.mjs <projet> <type> # toi uniquement, depuis le template : équiper un projet existant (--revert)
node tools/dashboard.mjs               # toi uniquement : tableau de bord (approuver, voir, régler)
node tools/assistant.mjs               # toi uniquement, depuis le dossier S-DAL : créer ou équiper un projet (double-clic sur S-DAL)
node tools/approve.mjs SPEC-0001       # toi uniquement : approuver une spec depuis le terminal
node tools/ctx.mjs map                 # carte du dépôt classée   | symbol <Nom> | kb <mots> | diagram --write
node tools/trace.mjs report SPEC-0001  # graphe d'exécution d'une spec | tail
node tools/specs.mjs next              # prochain numéro de spec | path SPEC-0001 | archive | roadmap
node tools/auto.mjs mode               # mode simple : réglages | engage SPEC-0001 <10 notes> | close
node --test selftest/*.test.mjs        # depuis le dossier S-DAL : tests de S-DAL lui-même
node tools/risk.mjs 2 3 2 4 5 1 1 1 3 1   # grille de risque
node scripts/metrics/turnover.mjs      # code turnover, agent contre humain
```

**Modifier une règle protégée** : édite le fichier toi-même, ou lance une session de maintenance
`CLAUDE_GUARD_UNLOCK=1 claude` où l'agent peut l'éditer. Dans les deux cas, relis le diff puis
`node checks/run.mjs --relock`.

**Specs et passage à l'échelle.** Les numéros commencent à `SPEC-0001` et continuent au-delà de `SPEC-9999`
(`SPEC-10000`, …). Les specs terminées ou abandonnées restent dans `docs/specs/` tant qu'elles font partie des 20
plus récentes (`specs.keepClosed`) ; les plus anciennes sont rangées dans `docs/specs/archive/` au début de chaque
session, quand tu clos une spec depuis le tableau de bord, ou avec `node tools/specs.mjs archive`. Une spec archivée
garde son numéro, son approbation et sa trace ; elle reste trouvable (`node tools/ctx.mjs kb`, puce « Archives » du
tableau de bord) et reste vérifiée par le contrôle complet, mais l'agent ne peut plus la modifier. Pour en reprendre
une, remets toi-même son fichier dans `docs/specs/`. Les hooks retrouvent la spec active par un pointeur
(`.claude/state/active-spec.json`) : leur durée ne dépend plus du nombre de specs.

## Limites à connaître

- **Analyse par expressions régulières.** L'index (imports, symboles) et les métriques de lisibilité ne passent pas
  par un compilateur : ils sont approximatifs, surtout pour la complexité par fonction. Les linters des piles donnent
  les valeurs exactes quand ils existent.
- **Les hooks sont des garde-fous, pas un bac à sable.** Un agent qui contournerait une protection par un moyen
  détourné serait repéré ensuite par le contrôle `integrity`, en local comme en CI, mais pas empêché sur le moment.
- **Skills installées hors du dépôt** (niveau utilisateur, plugins) : elles échappent au registre et à l'audit.
- **Jeux** : pas de tests fournis pour Godot, Unity et Roblox (ajoute GUT, le Test Framework Unity ou TestEZ, puis
  renseigne `commands.tests`) ; aucun analyseur de sécurité automatique pour GDScript et Luau.
- **Réglages figés en session** : un changement de `.claude/settings.json` ou d'une skill pendant une session
  n'est pas appliqué à cette session. Redémarre Claude Code.
- **Commandes réservées à l'humain** : le tableau de bord et `approve` exigent un terminal interactif. Sous Windows,
  les lancer depuis l'invite de commandes, PowerShell ou Windows Terminal plutôt que depuis Git Bash.
- **Approbations** : un agent qui écrirait lui-même, par un script détourné, le registre des approbations et le
  fichier d'empreintes ne serait pas détecté par les contrôles. C'est la limite déjà citée : les hooks ne sont pas
  un bac à sable. L'historique git montre qui a commité chaque approbation.
- **Le gardien** consomme un appel à un petit modèle pour chaque commande sensible.
- **CodeQL** est gratuit pour les dépôts publics ; un dépôt privé demande l'offre GitHub Code Security.
