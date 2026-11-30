#!/usr/bin/env node
// PreToolUse(Bash) — lance guard-bash.impl.mjs ; s'il plante, l'action est refusée (fail-closed.mjs).
import { failClosed } from './fail-closed.mjs';

await failClosed('guard-bash', () => import('./guard-bash.impl.mjs'));
