# Registre des skills (chaîne d'approvisionnement)

Toute skill présente dans `.claude/skills/` doit figurer ici, avec son origine et la date de sa dernière relecture
par l'humain. Le contrôle `skills-audit` échoue pour une skill absente du registre. Une skill tierce est du code
qui s'exécute avec les droits de l'agent : la lire en entier avant de l'ajouter (fichier `SKILL.md` **et**
ressources jointes), puis `node checks/run.mjs --relock`.

L'approbation n'est pas permanente : elle vaut pour le contenu relu. Dès qu'un fichier de skill change, son
empreinte ne correspond plus à `checks/integrity.lock` et le contrôle `integrity` bloque jusqu'à nouvelle relecture.

| Skill | Origine | Outils déclarés | Relue le |
|---|---|---|---|
| `spec` | template | Read, Grep, Glob, Write, Bash, Agent | à l'initialisation |
| `implement` | template | Read, Grep, Glob, Edit, Write, Bash, Agent | à l'initialisation |
| `review` | template | Read, Grep, Glob, Edit, Write, Bash, Agent | à l'initialisation |
| `flush` | template | Read, Grep, Glob, Edit, Write, Bash | à l'initialisation |
| `adr` | template | Read, Grep, Glob, Write, Edit, Bash | à l'initialisation |
| `vision` | template | Read, Grep, Glob, Write, Edit, Bash | à l'initialisation |
| `auto` | template | Read, Grep, Glob, Edit, Write, Bash, Agent | à l'initialisation |
