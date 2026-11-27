# Domaine (mémoire niveau 2 — chargée à la demande)

Un fichier par sujet métier (`facturation.md`, `combat.md`, `economie-du-jeu.md`…) : vocabulaire, règles, cas
limites. Deux mécanismes le chargent au bon moment, sans le garder en permanence dans le contexte :

- **par mots-clés** : `memory.triggers` dans `project.config.json`, par exemple
  `{ "keywords": ["facture", "tva"], "load": "docs/domain/facturation.md" }` — quand ta demande contient un de
  ces mots, l'agent reçoit la consigne de lire le document ;
- **par chemins** : une règle de `.claude/rules/` avec un en-tête `paths:` se charge quand l'agent touche les
  fichiers correspondants (c'est ainsi que sont chargées les règles de chaque couche).

Règle d'écriture : des règles et des faits, pas un historique de conversation ni des ordres adressés à un agent.
Si un fichier dépasse la limite (`limits.knowledgeFileLines`), le découper par sous-sujet.
