#!/usr/bin/env node
// PreToolUse(Edit|Write|MultiEdit|NotebookEdit) — lance guard-files.impl.mjs ; s'il plante, l'action est refusée.
import { failClosed } from './fail-closed.mjs';

await failClosed('guard-files', () => import('./guard-files.impl.mjs'));
