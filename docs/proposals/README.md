# Propositions de l'agent

Les fichiers de gouvernance (liste : `protectedPaths` dans `project.config.json` — configuration, constitution,
critères de qualité, contrôles, outils, hooks, CI) sont protégés : l'agent ne peut pas les modifier. S'il pense
qu'une règle est fausse ou manque, il écrit ici une proposition (`AAAA-MM-JJ-sujet.md` : constat, règle proposée,
exemple concret). L'humain décide et applique lui-même, par une PR dédiée.

C'est aussi par là que le projet apprend : une erreur qui se répète devient une règle (`rules` dans la
configuration), puis un contrôle automatique.
