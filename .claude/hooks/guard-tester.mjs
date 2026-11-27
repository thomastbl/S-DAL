#!/usr/bin/env node
// Hook propre au sous-agent « tester » (déclaré dans son en-tête) : il n'écrit que des fichiers de test.
import { readInput, emit, repoPath, isTestFile, loadConfig } from './lib.mjs';

const input = readInput();
const rel = repoPath(input.tool_input?.file_path);
if (rel && isTestFile(rel, loadConfig())) process.exit(0);
emit({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: `Le sous-agent tester n'écrit que des fichiers de test (${rel ?? 'chemin hors dépôt'} n'en est pas un). Le code de production est écrit par l'agent principal.`,
  },
});
