# Approbations des specs

Un fichier par spec approuvée : `SPEC-NNNN.json`. Chaque approbation y est inscrite par le tableau de bord ou par
`node tools/approve.mjs`, avec l'empreinte du contrat lu par l'humain, la date et son nom.

- Seul l'humain écrit ici : les garde-fous refusent toute écriture de l'agent dans ce dossier.
- Un fichier par spec, pour que deux branches qui approuvent chacune leur spec se fusionnent sans conflit.
- L'ancien registre unique, `docs/quality/approvals.json`, est encore lu s'il existe ; il n'est plus écrit.
