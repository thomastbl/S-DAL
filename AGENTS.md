# Instructions pour les agents de code

Ce dépôt est piloté par sa constitution : lis `CLAUDE.md` puis `docs/architecture.md`. Les mêmes règles valent
pour tout agent (Codex, Cursor, Copilot…) : spec d'abord (`docs/specs/`), juge unique `node checks/run.mjs`,
contexte par `node tools/ctx.mjs`, aucun fichier de gouvernance modifié par un agent (liste : `protectedPaths`
dans `project.config.json`).
