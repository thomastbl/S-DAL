#!/usr/bin/env node
// Hook propre au sous-agent « tester » — lance guard-tester.impl.mjs ; s'il plante, l'action est refusée.
import { failClosed } from './fail-closed.mjs';

await failClosed('guard-tester', () => import('./guard-tester.impl.mjs'));
