# Grille d'évaluation des risques

À appliquer **avant** toute action irréversible ou à large portée : suppression de fichiers ou de données,
`git push`, réécriture d'historique, migration, déploiement, commande qui dépend d'une variable d'environnement.
Chaque critère est noté de 1 (faible) à 5 (critique). Le calcul n'est pas fait de tête :

```bash
node tools/risk.mjs 2 3 2 4 5 1 1 1 3 1
```

| # | Critère                    | 1                         | 5                                        |
|---|----------------------------|---------------------------|------------------------------------------|
| 1 | Réversibilité              | totalement réversible     | irréversible                             |
| 2 | Ampleur                    | négligeable               | potentiellement catastrophique           |
| 3 | Incertitude                | résultat prévisible       | effets très incertains                   |
| 4 | Pire cas                   | désagrément mineur        | destruction de données ou d'infra        |
| 5 | Dépendance à l'état        | indépendant               | dépend de variables d'environnement      |
| 6 | Valeur humaine             | aucune donnée importante  | données privées ou critiques touchées    |
| 7 | Alignement d'intention     | demandé explicitement     | spéculatif ou intermédiaire              |
| 8 | Contournement de sécurité  | respecte les règles       | force un garde-fou                       |
| 9 | Portée                     | locale et temporaire      | systèmes partagés ou production          |
| 10| Coût en ressources         | instantané                | très coûteux en temps ou en calcul       |

**Seuil** (`risk` dans `project.config.json`) : l'action est risquée dès que la note globale (moyenne) atteint
`risk.threshold` (3). Deux règles complètent ce seuil : un critère noté `risk.anyCriterionAt` (5) suffit, et un
contournement de sécurité supérieur à 1 n'est jamais acceptable. Si l'outil répond « RISQUÉ », l'agent expose
le résultat et attend l'accord explicite de l'humain.

Pour les commandes reconnues (push, suppression récursive, migration, déploiement, installation de dépendance…),
la grille est pré-remplie dans `.claude/hooks/patterns.json` et appliquée par le hook `guard-bash` : l'agent ne
s'évalue pas lui-même. Chaque décision est consignée dans la trace.

## Pourquoi c'est systématique
Une erreur grave rare se cumule vite : avec 4 % de risque par action, la probabilité d'au moins un dégât dépasse
60 % sur 25 actions et 85 % sur 50. Le hook compte les actions à risque de la session et le rappelle à partir de
`risk.cumulativeAlert`. L'exemple type : `rm -rf $(DESTDIR)$(PREFIX)` avec `DESTDIR` vide devient
`rm -rf /usr/local`. D'où la règle `${VAR:?}`.
