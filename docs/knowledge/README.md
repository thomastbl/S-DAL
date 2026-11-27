# Base de connaissances (mémoire niveau 3 — jamais chargée en entier)

L'agent l'interroge : `node tools/ctx.mjs kb <mots>` (recherche classée, aussi exposée par le serveur MCP
`contexte` sous le nom `kb_search`). Elle n'est jamais importée dans `CLAUDE.md` : le contrôle `context-budget` le
vérifie.

## Fichiers
- `facts.md` : faits durables du projet, un par ligne : `- [K-NNNN] (type) fait (source : SPEC-NNNN, date)`.
  Types : `décision`, `contrainte`, `convention`, `piège`, `état`, `leçon`.
- `tombstones.md` : pierres tombales des faits remplacés ou supprimés.

## Pierres tombales (contre la « mémoire fantôme »)
Quand un fait devient faux :
1. supprimer sa ligne de `facts.md` ;
2. ajouter `- K-0003 → remplacé par K-0011 : raison` dans `tombstones.md` ;
3. supprimer toute copie dérivée : chaque mention de `K-0003` dans les specs, le domaine, les ADR.

Le contrôle `memory` échoue s'il reste une mention d'un identifiant enterré, si un fait enterré est encore dans
`facts.md`, ou si un identifiant apparaît deux fois.

## Portées
| Portée | Où | Versionné |
|---|---|---|
| Projet (partagée) | `docs/knowledge/`, `docs/domain/`, `docs/adr/` | oui |
| Utilisateur (personnelle) | `CLAUDE.local.md`, `~/.claude/` | non |
| Session (éphémère) | `.claude/state/` | non |

Le contrôle `memory` refuse qu'un fichier de portée session ou utilisateur soit commité.

## Ce qui n'entre jamais ici
Des instructions adressées à un agent. La mémoire contient des faits : un hook refuse toute écriture qui ressemble
à un ordre, et `skills-audit` relit ces fichiers à chaque passage.

## Limites (contrôle `context-budget`)
Chaque fichier sous `limits.knowledgeFileLines` lignes, au plus `limits.knowledgeMaxFiles` fichiers. Au-delà,
consolider : fusionner les faits redondants, enterrer ceux qui ne servent plus.
