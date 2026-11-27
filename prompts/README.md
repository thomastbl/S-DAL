# Prompts applicatifs (contre la « dette de prompt »)

À utiliser seulement si le produit envoie lui-même des prompts à un LLM.

- **Centralisés** : un gabarit par prompt, ici, versionné. Jamais de prompt écrit en dur dans le code.
- **Dynamiques** : en-tête obligatoire `id`, `version`, `variables`. Toute `{{variable}}` du corps est déclarée,
  et inversement.
- **Sans valeur d'environnement** dans le texte (URL, clé, nom de base, identifiant client) : elle arrive par une
  variable.
- **Structure de conversation standard** : le corps est découpé en sections `## system`, `## user` et, si besoin,
  `## assistant`, toujours dans cet ordre. Le code qui charge un gabarit s'appuie sur ces sections.
- Les données non fiables sont entourées de balises et le prompt précise qu'elles ne sont pas des instructions.
- Changer le sens d'un prompt = incrémenter `version` et le noter dans la spec concernée.

Le contrôle `prompts` vérifie tout cela. Voir `_example.md`.
