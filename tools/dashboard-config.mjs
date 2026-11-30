// Écriture de project.config.json depuis le tableau de bord. C'est l'humain qui agit (session appairée) : le
// changement est donc légitime, et le verrou d'intégrité le suit sans lui redemander de le valider. Mais il ne suit
// que ce changement-là : un fichier de gouvernance déjà modifié avant, et pas encore relu, reste à valider.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, CONFIG_FILE, loadConfig } from '../checks/lib.mjs';
import { integrityDiff } from '../checks/governance.mjs';
import { MODES, modeOf } from './dashboard-simple.mjs';

const LOCK = join(ROOT, 'checks', 'integrity.lock');
const FILE = join(ROOT, CONFIG_FILE);
const run = (file, ...args) => spawnSync(process.execPath, [join(ROOT, file), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120_000, windowsHide: true });
const readLock = () => (existsSync(LOCK) ? readFileSync(LOCK, 'utf8') : null);
/** Remet le verrou exactement comme il était. S'il n'existait pas, il n'existe toujours pas : seul l'humain le crée. */
const restoreLock = (text) => { if (text === null) rmSync(LOCK, { force: true }); else writeFileSync(LOCK, text); };

/** Remet dans le verrou l'ancienne empreinte des fichiers qui attendaient déjà une validation : ils l'attendent toujours. */
function keepPending(lockBefore, pending) {
  if (!pending.length) return;
  const old = JSON.parse(lockBefore);
  const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
  for (const d of pending) { if (d.file in old) lock[d.file] = old[d.file]; else delete lock[d.file]; }
  const sorted = Object.fromEntries(Object.keys(lock).sort().map((f) => [f, lock[f]]));
  writeFileSync(LOCK, `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * Applique un changement à la configuration : `mutate` reçoit la configuration et la modifie (ou en renvoie une autre).
 * Les fichiers dérivés sont régénérés et la configuration vérifiée ; si elle est refusée, tout revient comme avant.
 * Sans verrou d'intégrité (jamais créé, ou supprimé), le changement s'applique mais n'en crée pas : rien n'est validé.
 */
export function changeConfig(mutate) {
  const before = readFileSync(FILE, 'utf8');
  const lockBefore = readLock();
  const pending = integrityDiff(loadConfig({ fresh: true })) ?? [];
  const raw = JSON.parse(before);
  const next = mutate(raw) ?? raw;
  writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
  const conf = run('scripts/configure.mjs');
  const check = run('checks/run.mjs', '--only', 'config', '--strict');
  if (conf.status !== 0 || check.status !== 0) {
    writeFileSync(FILE, before);
    run('scripts/configure.mjs');
    restoreLock(lockBefore);
    loadConfig({ fresh: true });
    return { ok: false, error: `Configuration refusée, l'ancienne a été rétablie : ${(check.stdout || conf.stderr || '').split('\n').slice(1, 4).join(' ').trim()}` };
  }
  loadConfig({ fresh: true });
  // La régénération vient de refaire le verrou sur tous les fichiers. On n'en garde que ce que ce changement justifie ;
  // au moindre doute, le verrou revient tel qu'il était et tout ce qui a bougé reste à valider.
  try {
    if (lockBefore === null) restoreLock(null); else keepPending(lockBefore, pending);
  } catch {
    restoreLock(lockBefore);
    return { ok: true, kept: pending.length, warning: 'Le réglage est enregistré, mais le verrou d\'intégrité n\'a pas pu le suivre : les fichiers modifiés restent à valider.' };
  }
  return { ok: true, kept: pending.length };
}

/** Bascule le projet entre le mode simple et le mode complet. */
export function setMode(mode) {
  if (!MODES.includes(mode)) return { ok: false, error: 'Mode inconnu : « simple » ou « complet » attendu.' };
  if (modeOf(JSON.parse(readFileSync(FILE, 'utf8'))) === mode) return { ok: true, mode, unchanged: true };
  const r = changeConfig((raw) => {
    if ('mode' in raw) { raw.mode = mode; return raw; }
    const { project, ...rest } = raw;
    return { project, mode, ...rest };
  });
  return r.ok ? { ...r, mode } : r;
}
