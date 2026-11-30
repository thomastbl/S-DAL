// Lanceur des garde-fous PreToolUse. Claude Code traite une sortie en code 1 comme une erreur non bloquante : un
// garde-fou qui plante (configuration illisible, fichier abîmé) laisserait donc passer l'action. Ici, toute erreur
// devient un refus (code 2). Ce fichier n'importe rien d'autre, pour qu'aucune erreur de chargement ne lui échappe.
export async function failClosed(name, load) {
  const refuse = (err) => {
    const why = String(err?.stack ?? err).split('\n').slice(0, 2).join(' | ').slice(0, 300);
    process.stderr.write(`Bloqué par sécurité : le garde-fou « ${name} » a planté (${why}). L'action n'a pas été exécutée. `
      + 'Signale-le à l\'humain : project.config.json ou .claude/hooks/ sont peut-être abîmés.\n');
    process.exit(2);
  };
  process.on('uncaughtException', refuse);
  process.on('unhandledRejection', refuse);
  try { await load(); } catch (err) { refuse(err); }
}
