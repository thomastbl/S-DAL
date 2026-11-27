// Garde « réservé à l'humain » pour les commandes qui peuvent approuver une spec, changer la configuration ou valider
// des fichiers de gouvernance. C'est une couche parmi d'autres : les hooks et les permissions refusent déjà ces
// commandes à l'agent ; ici, la commande elle-même refuse de tourner dans un shell lancé par un agent.
export function agentShell() {
  const marks = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR', 'CURSOR_AGENT', 'CODEX_SANDBOX'];
  return marks.filter((k) => process.env[k]);
}

export function assertHuman(what, { tty = true } = {}) {
  const reasons = [];
  const marks = agentShell();
  if (marks.length) reasons.push(`ce terminal a été ouvert par un agent (${marks.join(', ')})`);
  if (tty && !(process.stdin.isTTY && process.stdout.isTTY)) reasons.push('ce n\'est pas un terminal interactif');
  if (!reasons.length) return;
  process.stderr.write(`Refusé (${what}) : action réservée à l'humain — ${reasons.join(' ; ')}.\n`
    + 'Ouvre toi-même une fenêtre de terminal (invite de commandes, PowerShell, Terminal) dans le dossier du projet et relance la commande.\n');
  process.exit(3);
}
