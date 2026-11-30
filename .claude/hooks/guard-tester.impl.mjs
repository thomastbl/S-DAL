// Hook propre au sous-agent « tester » (déclaré dans son en-tête) : il n'écrit que des fichiers de test, et son shell
// ne sert qu'à lancer les tests et à lire. Sans ce filtre, Bash lui permettrait d'écrire du code de production.
import { readInput, emit, repoPath, isTestFile, loadConfig } from './lib.mjs';

const input = readInput();
const cfg = loadConfig();
const deny = (reason) => emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

if (input.tool_name === 'Bash') {
  const command = String(input.tool_input?.command ?? '');
  // Lanceurs de tests : ceux déclarés par les piles du projet, plus les plus courants.
  const runners = new Set(['pytest', 'python -m pytest', 'python3 -m pytest', 'go test', 'npm test', 'npm run test', 'npx --no-install vitest',
    'npx --no-install jest', 'dotnet test', 'cargo test', 'node checks/run.mjs', 'node tools/ctx.mjs']);
  for (const stack of cfg.stacks ?? []) {
    for (const part of String(stack.commands?.tests ?? '').split(/&&|;/)) {
      const t = part.trim().split(/\s+/).filter(Boolean);
      if (t.length) runners.add(t[1] && !t[1].startsWith('-') ? `${t[0]} ${t[1]}` : t[0]);
    }
  }
  const READERS = /^(cd|cat|head|tail|grep|rg|ls|wc|tree|pwd|echo|git\s+(diff|log|show|status))(\s|$)/;
  const plain = (seg) => seg.replace(/^(\w+=\S*\s+)+/, '');
  const allowed = (seg) => READERS.test(seg) || [...runners].some((r) => seg === r || seg.startsWith(`${r} `));
  const writes = /\btee\b|>|-delete\b|-exec\b|\bxargs\b/.test(command.replace(/\d?>&\d|\d?>\s*\/dev\/null/g, ''));
  const segments = command.split(/;|&&|\|\||\||\n/).map((s) => plain(s.trim())).filter(Boolean);
  if (!writes && segments.length && segments.every(allowed)) process.exit(0);
  deny(`Le sous-agent tester n'utilise le shell que pour lancer les tests et lire (${[...runners].slice(0, 4).join(', ')}…). `
    + 'Pour écrire un test, utilise Write ou Edit ; le code de production est écrit par l\'agent principal.');
}

const rel = repoPath(input.tool_input?.file_path ?? input.tool_input?.notebook_path);
if (rel && isTestFile(rel, cfg)) process.exit(0);
deny(`Le sous-agent tester n'écrit que des fichiers de test (${rel ?? 'chemin hors dépôt'} n'en est pas un). Le code de production est écrit par l'agent principal.`);
