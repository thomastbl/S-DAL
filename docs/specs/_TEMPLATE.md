---
id: SPEC-0000
titre: Titre court
statut: brouillon
---

# SPEC-0000 — Titre court

## 1. Objectif (en langage courant)
Ce que l'utilisateur ou le joueur pourra faire après ce changement, en deux ou trois phrases sans jargon.

## 2. Périmètre
- **Inclus** :
- **Exclu** (explicitement hors sujet) :

## 3. Contrats
Signatures, types de données, routes, signaux ou événements que ce changement crée ou modifie, avec la couche de
chaque élément (voir `docs/architecture.md`) et les dépendances entre modules.

```text
<couche>/<module>
  nomDeLOperation(entrée: Type): Résultat | Erreur
```

## 4. Contraintes
Règles d'architecture concernées, performances attendues, sécurité, dépendances autorisées (toute nouvelle
dépendance se justifie ici).

## 5. Critères d'acceptation
Chaque critère a un identifiant. Un test le cite sous la forme `SPEC-0000/CA-1`. Un critère qui ne se vérifie
qu'à la main (ressenti, rendu visuel) porte la mention `(manuel)`.
- [ ] **CA-1** Étant donné …, quand …, alors …
- [ ] **CA-2** Cas d'erreur : …
- [ ] **CA-3** (manuel) …

## 6. Plan (tâches atomiques, une par commit)
- [ ] T1 — …  (CA-1)
- [ ] T2 — …  (CA-2)

## 7. Risques
Actions à risque prévues (migration, suppression, déploiement) et leur note : `node tools/risk.mjs <10 notes>`.

## 8. Écarts
Ce qui a changé par rapport à la version approuvée, et pourquoi. Vide au départ.
