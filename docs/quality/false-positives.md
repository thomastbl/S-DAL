# Journal des faux positifs (étape 5 : audit et ajustement continu)

Quand un contrôle bloque à tort, l'humain le note ici, puis ajuste `project.config.json` (seuil, niveau du
contrôle) ou la configuration du linter **dans une PR dédiée**, suivie de `node scripts/configure.mjs`.
`node checks/run.mjs --report` montre, contrôle par contrôle, la part d'échecs observée en local : un contrôle
qui ne produit que du bruit redescend en `warn` ; un contrôle fiable passe en `error`.

| Date | Contrôle | Fichier | Pourquoi c'est un faux positif | Action |
|------|----------|---------|--------------------------------|--------|
