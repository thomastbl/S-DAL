# Matrice de conformité — mesures du document de référence → template

Document de référence : « Synthèse technique sur les architectures d'agents de codage, l'ingénierie du contexte et
la qualité logicielle ». Chaque mesure du document est reliée au fichier qui l'applique. Le contrôle `conformite`
vérifie que les fichiers cités existent.

Statuts : **Appliqué** = mis en œuvre tel que décrit · **Adapté** = même but, moyen différent (expliqué) ·
**Partiel** = une partie seulement, limite indiquée · **Hors périmètre** = ne relève pas d'un dépôt de projet.

## 1. Constats (§1.2)

| Mesure du document | Statut | Où |
|---|---|---|
| Garde-fous exécutables plutôt qu'échanges informels | Appliqué | `checks/run.mjs`, `.claude/hooks/guard-bash.impl.mjs`, `.claude/hooks/guard-files.impl.mjs` |
| Charge de revue des PR co-écrites par des agents | Appliqué | contrôle `diff-size` (`checks/governance.mjs`), `.github/pull_request_template.md` (résumé pour humain) |
| Redondance entre agents : hiérarchie coordonnée à trois couches | Adapté | planification / exécution / vérification : `.claude/agents/planner.md`, `.claude/agents/tester.md`, `.claude/agents/reviewer.md`, `CLAUDE.md` §7. Un seul agent écrit le code de production |
| Tests réussis ≠ qualité : ne pas se fier au seul passage des tests | Appliqué | contrôles `architecture`, `readability`, `duplication` distincts de `tests` (`checks/code.mjs`) |
| Garde-fous déterministes plutôt qu'auto-critique du modèle | Appliqué | `checks/run.mjs` est le juge ; retour immédiat après chaque écriture (`.claude/hooks/post-tool.mjs`) |
| Failles du standard Agent Skills | Voir §5.3 | |

## 2. Paradigmes et rôles (§2)

| Mesure du document | Statut | Où |
|---|---|---|
| Développement piloté par la spec : la spec est le contrat unique de vérité | Appliqué | `docs/specs/_TEMPLATE.md`, `docs/specs/README.md`, `.claude/skills/spec/SKILL.md`, `CLAUDE.md` §2 |
| Code vérifié en continu par rapport à la spec | Appliqué | contrôles `spec-link`, `spec-coverage`, `review` (`checks/governance.mjs`) ; rappels `phase.*` |
| Incompatibilités interceptées à la revue de la spec, avant tout code | Partiel | en mode simple, la revue humaine de la spec est remplacée par un tri fait par la machine (`tools/auto.mjs` : questions ouvertes, grille de risque, taille du plan), qui arrête l'agent et fait poser la question à l'humain ; la fusion de la PR reste à l'humain. En mode complet : approbation réservée à l'humain et enregistrée (`checks/approvals.mjs`, `docs/quality/approvals/`, contrôle `spec-approval`) ; une commande qui cite le registre ne peut que le lire (`.claude/hooks/guard-bash.impl.mjs`) ; rappels `phase.sans-spec`, `phase.spec-non-approuvee`. Limite : un interpréteur qui compose le chemin peut encore écrire une approbation (lot 2 : sandbox) |
| Outils Spec Kit, Kiro, Archiet | Adapté | même principe, sans dépendre d'un outil tiers |
| Agent généraliste bridé par des garde-fous, plutôt que multi-agents | Appliqué | `CLAUDE.md` §7 ; sous-agents limités à la planification, aux tests et à la revue |
| Gestion fine des budgets d'outils | Appliqué | `project.config.json` → `context` (troncature, délais, lecture bornée), rappel `todo.stabiliser-contexte` |
| Boucle par phases, avec des jeux d'outils distincts | Appliqué | phases spec / implémentation / revue : `.claude/skills/spec/SKILL.md`, `.claude/skills/implement/SKILL.md`, `.claude/skills/review/SKILL.md` ; en mode simple, les mêmes phases enchaînées par `.claude/skills/auto/SKILL.md` ; outils par rôle dans `.claude/agents/` |
| Critique par un modèle distinct, avec récompense numérique (recherche arborescente, MCTS) | Adapté | note sur 100 du `reviewer`, enregistrée par `.claude/hooks/subagent-stop.mjs`, exigée par le contrôle `review`. La recherche arborescente elle-même relève du moteur de l'agent : hors périmètre |
| Séparation stricte planification / exécution | Appliqué | `.claude/agents/planner.md` |
| Trois niveaux de planification (objectif, contrats, directives atomiques) | Appliqué | méthode du planner ; sections 1-2, 3 et 6 de `docs/specs/_TEMPLATE.md` ; en amont, `.claude/skills/vision/SKILL.md` découpe une idée en fonctionnalités (`docs/specs/README.md`, feuille de route) |
| Rôle Tester distinct, en environnement isolé | Partiel | `.claude/agents/tester.md` : n'écrit que des tests, et son shell ne sert qu'à lancer les tests et à lire (`.claude/hooks/guard-tester.impl.mjs`). Il travaille dans le même dossier ; pour l'isoler, ajouter `isolation: worktree` à son en-tête |
| Planificateur en lecture seule : outils d'écriture retirés de son schéma | Appliqué | champ `tools` de `.claude/agents/planner.md` |

## 3. Contexte et mémoire (§3)

| Mesure du document | Statut | Où |
|---|---|---|
| Sorties d'outils = 70 à 80 % du contexte | Appliqué | troncature native réglée par `.claude/settings.json` (`env`), lecture bornée (`.claude/hooks/guard-read.mjs`), sorties de contrôles compactes (`checks/run.mjs`), rappel `comportement.sortie-volumineuse` |
| Catalogue de rappels système en 6 catégories | Appliqué | `.claude/hooks/reminders.json` : 26 rappels (contrôle de phase, cycle de vie des tâches, application des todos, récupération d'erreurs, correction comportementale, retentatives d'analyse) |
| Événement détecté → rappel injecté au plus récent → tour suivant | Adapté | `.claude/hooks/post-tool.mjs`, `.claude/hooks/stop.mjs`, `.claude/hooks/prompt-submit.mjs`. Le rappel arrive comme contexte ajouté au résultat de l'outil, pas comme message de rôle utilisateur |
| Stabilisation sémantique avant compaction | Partiel | `.claude/skills/flush/SKILL.md`, `.claude/hooks/pre-compact.mjs`, réinjection par `.claude/hooks/session-start.mjs`. Limite : la compaction automatique n'a pas de flush, seulement un instantané factuel |
| Artefacts typés, références ancrées sur des identifiants | Appliqué | faits typés `[K-NNNN] (type)` : `docs/knowledge/README.md`, contrôle `memory` |
| Mémoire niveau 1 (constitution, toujours chargée) | Appliqué | `CLAUDE.md`, `docs/architecture.md`, budget vérifié par `context-budget` |
| Mémoire niveau 2 (spécialistes du domaine, injectés à la demande) | Appliqué | règles par chemin générées par `checks/generate.mjs` ; déclencheurs par mots-clés (`memory.triggers`, `.claude/hooks/prompt-submit.mjs`) ; `docs/domain/README.md` |
| Mémoire niveau 3 (froide, interrogée par un serveur de recherche dédié) | Appliqué | `tools/mcp-server.mjs` (outil `kb_search`), `tools/ctx.mjs`, `.mcp.json` ; les specs closes anciennes rejoignent cet historique (dossier d'archives des specs, `tools/specs.mjs`) |
| Séparation état courant / base long terme / unités de croissance (Cogito) | Adapté | état de session local, `docs/knowledge/facts.md`, faits de type `leçon` et `docs/proposals/README.md` |
| Instructions séparées du stockage, contenu ordonné par unités de programme (L2MAC) | Adapté | instructions dans `CLAUDE.md` et les règles, données dans `docs/` ; une tâche atomique à la fois (`tools/trace.mjs`) |
| Mémoire isolée par portée (tenant, utilisateur, session) | Adapté | portées projet / utilisateur / session : `docs/knowledge/README.md`, contrôle `memory`. La portée « tenant » ne s'applique pas à un dépôt |
| Pierres tombales et invalidation des copies dérivées | Partiel | `docs/knowledge/tombstones.md`, contrôle `memory`. Limite : les copies sont détectées (fichiers `.md`), pas invalidées automatiquement |
| Graphe de symboles et PageRank personnalisé (d = 0,85 ; ×50 fichiers ouverts ou modifiés ; ×10 symboles mentionnés) | Adapté | `tools/ctx.mjs` (`map`), index dans `checks/index.mjs`. Symboles extraits par expressions régulières (`checks/languages.json`), pas par Tree-sitter : moins précis, mais sans dépendance et pour tout langage |
| Extraction ciblée en seconde passe | Appliqué | `tools/ctx.mjs` (`symbol`) |
| Détection des deltas pour réutiliser l'index | Adapté | cache par empreinte (date + taille) dans `checks/index.mjs`, pas un arbre de Merkle |
| Indexation au niveau compilateur (SCIP) | Hors périmètre | demande un outillage par langage |

## 4. Qualité, entropie et dette (§4)

| Mesure du document | Statut | Où |
|---|---|---|
| Qualité structurale mesurée à part des tests | Appliqué | `checks/code.mjs` |
| Vulnérabilités du code généré (CWE) | Partiel | contrôle `secrets` ; commande `security` par pile (`presets/web-ts.json`, `presets/api-go.json`, `presets/python.json`) ; règles de sécurité des linters ; `.github/workflows/codeql.yml` (optionnel) ; critères du reviewer. Rien d'automatique pour GDScript et Luau |
| Imports cycliques | Appliqué | contrôle `architecture`, pour tous les langages |
| Empreinte mémoire et temps d'exécution | Partiel | contrôle `perf` : budget de durée des tests et commande `bench` optionnelle. Pas de profilage mémoire intégré |
| Entropie : dérive par rapport à l'intention architecturale | Appliqué | spec, couches (`docs/architecture.md`), rappels |
| Dette : clones, violations de style, couplage fort | Appliqué | contrôles `duplication`, `lint`, `architecture` (couches, fichiers hors couche, `limits.fanOutMax`) |
| Dette cognitive du relecteur humain | Appliqué | `docs/traces/_TEMPLATE.md`, `.github/pull_request_template.md`, contrôle `diff-size`, carte du projet (`tools/ctx.mjs`, commande `diagram`) |
| Taux de renouvellement du code | Partiel | `scripts/metrics/turnover.mjs`, `.github/workflows/turnover.yml`. Limite : ne tourne que si GitHub Actions est actif ; l'agent est reconnu au seul trailer `Co-Authored-By: Claude` |
| Lisibilité : densité de commentaires, longueur des identifiants (TF) | Appliqué | contrôle `readability` (`checks/code.mjs`) |
| Lisibilité : complexité cyclomatique, profondeur d'imbrication (PF) | Appliqué | idem, valeurs approchées pour tout langage ; valeurs exactes par les linters des piles |
| Lisibilité : fréquence des structures de contrôle, identifiants par ligne (BWF) | Appliqué | idem |
| Lisibilité : longueur de ligne et identifiants par ligne maximaux (DF) | Appliqué | idem |
| Sélection des métriques par régression (SFS) | Hors périmètre | méthode de recherche. À la place : seuils réglables (`readability`) et `node checks/run.mjs --report` |
| Dette de prompt : gabarits centralisés et dynamiques | Appliqué | `prompts/README.md`, `prompts/_example.md`, contrôle `prompts` |
| Dette de prompt : pas de valeur contextuelle en dur | Appliqué | contrôle `prompts` |
| Dette de prompt : structure de conversation standardisée | Appliqué | sections `## system` / `## user` / `## assistant`, contrôle `prompts` |
| Principes de développement par défaut, réglables par projet : modules débranchables, clean architecture, zéro commentaire | Appliqué | `project.config.json` → `principles`, texte généré dans `docs/architecture.md` (`checks/generate.mjs`) ; contrôles `modularity` et `no-comments` (`checks/principles.mjs`), `architecture` (`checks/code.mjs`) ; ce que la machine ne voit pas : critères du reviewer (`docs/quality/review-criteria.md`) |

## 5. Sécurité (§5)

| Mesure du document | Statut | Où |
|---|---|---|
| Couche 1 — règles du prompt système : politique de sécurité | Appliqué | `CLAUDE.md` §1 et §6 |
| Couche 1 — pas d'édition sans lecture préalable | Appliqué | `.claude/hooks/guard-files.impl.mjs` |
| Couche 1 — workflows git restrictifs | Appliqué | `.claude/hooks/guard-bash.impl.mjs` (convention de commit, branche protégée, pas de push forcé ni de `+branche`, pas de `--no-verify` ni `commit -n`), `.githooks/commit-msg` |
| Couche 2 — liste blanche d'outils en phase de plan | Appliqué | `.claude/agents/planner.md` |
| Couche 2 — outils filtrés par sous-agent | Appliqué | champ `tools` exigé par le contrôle `skills-audit` |
| Couche 2 — découplage MCP | Appliqué | `.mcp.json`, `enabledMcpjsonServers` dans `.claude/settings.json` |
| Couche 3 — approbation manuelle, semi-automatique ou automatique, par règles et préfixes | Appliqué | `project.config.json` → `approval`, `.claude/hooks/guard-bash.impl.mjs` |
| Couche 4 — liste noire de motifs dangereux | Partiel | `.claude/hooks/patterns.json`, `.claude/hooks/guard-bash.impl.mjs` : les commandes imbriquées (`bash -c`, `sh -c`, `eval`, `$(…)`) sont relues comme des commandes directes ; le code en ligne d'un interpréteur (`node -e`, `python -c`, `perl -e`…) qui écrit dans la gouvernance est refusé. Limite : analyse du texte, un chemin composé à l'exécution lui échappe ; la gouvernance reste couverte par le contrôle « Gouvernance » en CI |
| Couche 4 — détection de lectures obsolètes | Appliqué | `.claude/hooks/guard-files.impl.mjs` |
| Couche 4 — troncature des sorties, délais d'expiration | Appliqué | `env` de `.claude/settings.json`, `.claude/hooks/guard-read.mjs` |
| Couche 5 — hooks : blocage avant exécution (code 2), mutation d'arguments, JSON sur l'entrée standard | Appliqué | `.claude/hooks/pre-compact.mjs`, `.claude/hooks/guard-read.mjs`, tous les hooks ; un garde-fou qui plante refuse l'action en code 2 (`.claude/hooks/fail-closed.mjs`) |
| Grille de risque à 10 critères, risqué dès 3/5 | Appliqué | `tools/risk.mjs`, `docs/quality/risk-grid.md` |
| Chaque action proposée est soumise à la grille | Partiel | automatique pour les commandes reconnues (`.claude/hooks/patterns.json`) ; pour le reste, l'agent doit lancer l'outil lui-même |
| Commandes dépendant de variables non initialisées | Partiel | `.claude/hooks/guard-bash.impl.mjs` (y compris dans `bash -c`, `eval`, `$(…)`), `CLAUDE.md` §6. Limite : seulement pour `rm` |
| Risque cumulé sur une session | Appliqué | compteur `risk.cumulativeAlert` dans `.claude/hooks/guard-bash.impl.mjs` |
| Requêtes statiques, interception du shell à l'exécution, validateurs d'architecture déterministes | Adapté | `checks/code.mjs`, `.claude/hooks/guard-bash.impl.mjs`. Analyse par expressions régulières et non par arbre syntaxique |
| Contraintes des fichiers d'instructions rendues exécutables | Appliqué | `rules` de `project.config.json` (contrôle `custom-rules`) ; chaque règle de `docs/architecture.md` a son contrôle |
| Retour court et rapide à l'agent | Appliqué | sortie compacte, détail dans les journaux locaux (`checks/run.mjs`) |
| T1 — dépôt de skills compromis | Appliqué | `checks/integrity.lock`, `docs/quality/skills-registry.md` ; en local, recalculer le lock depuis le shell est refusé ; en CI, toute skill ou tout fichier de gouvernance modifié par une PR fait échouer « Gouvernance » (`.github/workflows/governance.yml`) |
| T2 — installation par ingénierie sociale | Partiel | registre et relecture obligatoires ; demande d'approbation pour toute installation de dépendance. Une skill installée hors du dépôt (niveau utilisateur, plugin) échappe à ces contrôles |
| T3 — métadonnées d'en-tête empoisonnées | Appliqué | contrôle `skills-audit` (clés autorisées, description bornée) |
| T4 — instructions indirectes dans SKILL.md | Appliqué | contrôle `skills-audit` (motifs d'injection, caractères invisibles) |
| T5 — abus des ressources jointes | Appliqué | contrôle `skills-audit` (ressources non textuelles signalées) |
| T6 — altération de la mémoire persistante ou de la configuration | Appliqué | `.claude/hooks/guard-files.impl.mjs`, `.claude/hooks/guard-bash.impl.mjs` (interpréteurs compris), `.claude/hooks/config-change.mjs`, contrôles `integrity` et `memory` ; en CI, `checks/governance-diff.mjs` lancé depuis la branche de base |
| T7 — propagation de prompts malveillants entre agents | Partiel | entrées minimales des sous-agents, rappel `comportement.injection-suspecte` sur les résultats d'outils et de sous-agents |
| Absence de frontière données / instructions | Partiel | règle de la constitution, balises dans les prompts, détection des motifs d'injection. La plateforme ne fournit pas de séparation technique |
| Confiance accordée une fois pour toutes | Adapté | l'approbation est liée à l'empreinte du contenu : toute modification la révoque (`integrity`, `.claude/hooks/config-change.mjs`) |
| `allowed-tools` non contraignant | Adapté | déclaration vérifiée par `skills-audit` ; les permissions et les hooks s'appliquent quelle que soit la skill |

## 6. Vérification indépendante et gouvernance (§6)

| Mesure du document | Statut | Où |
|---|---|---|
| Séparer la génération du contrôle | Appliqué | `.claude/agents/reviewer.md`, `docs/quality/review-criteria.md` |
| Modèle d'évaluation distinct | Appliqué | `roles.reviewer.model` dans `project.config.json`, `sonnet` par défaut (on code le plus souvent avec Opus ; si tu codes avec Sonnet, mets `opus`) ; `sonnet` aussi dans le plugin (`scripts/build-plugin.mjs`) |
| Modèle tuteur dédié qui inspecte les appels d'outils | Partiel | hook de type prompt généré par `checks/generate.mjs` (`roles.guardian`). Limite : 12 motifs, muet sur `bash -c` ; absent du plugin, car un hook de type prompt ne peut pas se limiter aux projets S-DAL |
| Porte de qualité : indépendance | Appliqué | `.github/workflows/quality-gate.yml`, à condition que GitHub Actions soit actif sur le dépôt |
| Porte de qualité : contexte propre | Appliqué | la CI repart d'un clone ; le reviewer ne reçoit que la spec et le diff |
| Porte de qualité : critères non modifiables par l'agent | Appliqué | `.github/workflows/governance.yml` (`pull_request_target`) : le workflow et `checks/governance-diff.mjs` viennent de la branche de base, jamais de la PR ; toute PR qui touche un fichier de `protectedPaths` échoue et attend l'humain. À déclarer requis dans la protection de branche. Aussi `protectedPaths`, `checks/integrity.lock`, `.github/CODEOWNERS` |
| Porte de qualité : pouvoir de blocage | Partiel | `gate.mode` à `enforce` ; contrôle requis dans la protection de branche ; en mode simple la porte est toujours bloquante (`effectiveGate` dans `checks/lib.mjs`). Limite : `warn` par défaut en mode complet, protection de branche à régler à la main |
| Étape 1 — mode avertissement | Appliqué | `gate.mode` à `warn` (valeur initiale) |
| Étape 2 — revue de PR guidée par les règles | Appliqué | `.github/workflows/ai-review.yml` |
| Étape 3 — validation locale | Appliqué | `.githooks/pre-commit`, `.githooks/pre-push`, `.claude/skills/review/SKILL.md` |
| Étape 4 — passage au blocage des contrôles fiables | Appliqué | niveau par contrôle (`gate.checks`), `node checks/run.mjs --report` |
| Étape 5 — audit des faux positifs, politiques par PR dédiées | Appliqué | `docs/quality/false-positives.md`, `docs/proposals/README.md` |
| Traces de raisonnement : arbre de décision | Adapté | table « décisions et alternatives rejetées » de `docs/traces/_TEMPLATE.md` |
| Traces de raisonnement : appels d'outils, hiérarchie des plans, évaluations de sécurité | Appliqué | `.claude/hooks/post-tool.mjs`, `.claude/hooks/lib.mjs`, `tools/trace.mjs` |
| Traces exposées dans des graphes d'exécution | Appliqué | `tools/trace.mjs` (commande `report`) |

## Ajouts (absents du document)
- Mode simple (`project.config.json` → `mode`) : l'humain écrit sa demande, l'agent enchaîne seul jusqu'à la PR (`.claude/skills/auto/SKILL.md`). Sont gardés : la spec avant le code (écriture de code refusée sans spec validée, `.claude/hooks/guard-files.impl.mjs`), les tests d'abord, les contrôles déterministes rendus bloquants, la protection de la gouvernance, le critique indépendant (qui juge aussi la spec contre la demande d'origine, `docs/quality/review-criteria.md`), les traces et la mémoire. Est allégée : l'approbation humaine de chaque spec, remplacée par `tools/auto.mjs` et par la fusion de la PR, qui reste à l'humain. La réponse de l'humain à une question est prouvée par `.claude/hooks/prompt-submit.mjs`, jamais par l'agent. Tests : `selftest/mode-simple.test.mjs`.
- Un critère de risque noté 5 suffit à demander l'accord humain (`risk.anyCriterionAt`). Mettre `null` pour s'en tenir à la note globale.
- Le verdict du reviewer est écrit par un hook, pas par l'agent qui code : refusé à Edit/Write et à toute commande qui l'écrit (`.claude/hooks/guard-bash.impl.mjs`). Il est lié au commit relu : tout changement de code après la revue l'annule (contrôle `review`).
- Approbation vérifiable : registre `docs/quality/approvals/` (un fichier par spec) avec l'empreinte du contrat approuvé ; une spec dont le contrat change après coup doit être réapprouvée.
- Tableau de bord local réservé à l'humain (`tools/dashboard.mjs`) : clé d'ouverture à usage unique ou code d'appairage, jeton de session, refus dans un shell d'agent, contenu jamais interprété comme du HTML.
- Assistant d'installation réservé à l'humain (`tools/assistant.mjs`) : mêmes protections ; il crée un projet ou en équipe un existant sans ligne de commande, et ne modifie jamais le dossier du template.
- Plugin Claude Code (dossier plugin/s-dal du dépôt S-DAL) pour les sessions qui ne lisent pas les réglages du dépôt (fils cloud de Projects) : il lance les garde-fous du projet, refuse l'action si l'un d'eux manque, et l'approbation reste faite par l'humain sur son ordinateur (panneau « Fils cloud » du tableau de bord).
- Approbations enregistrées une par fichier (`docs/quality/approvals/`) et specs numérotées par l'heure en travail parallèle : deux branches approuvées se fusionnent sans conflit.
- Contrôle `config` : les fichiers dérivés de la configuration ne peuvent pas diverger d'elle.
