// Briques communes aux deux interfaces locales réservées à l'humain : le tableau de bord (un projet) et l'assistant
// (installation). Tout ce qui touche à la sécurité de ces pages est ici, pour n'exister qu'en un exemplaire.
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const HOST = '127.0.0.1';
export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store',
};
export const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { ...HEADERS, 'Content-Type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
export const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export function readBody(req, max = 200_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

/**
 * Appairage du navigateur. Deux preuves possibles :
 *  - le code à six chiffres, affiché seulement dans le terminal (cinq essais) ;
 *  - une clé à usage unique, glissée dans l'adresse que le lanceur ouvre lui-même (valable deux minutes). Elle évite
 *    de recopier le code. Si elle a déjà servi, la page le signale : quelqu'un d'autre s'est appairé avant elle.
 */
export function createPairing({ auto = true, say = () => {}, onLockout = () => {} } = {}) {
  const token = randomBytes(32).toString('base64url');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  let key = auto ? randomBytes(24).toString('base64url') : null;
  const born = Date.now();
  let failed = 0; let keyUsed = false; let locked = false;
  const LOCKED = { ok: false, status: 403, error: 'Trop d\'essais. L\'interface s\'arrête.' };
  const fail = (error) => {
    failed += 1;
    say(`appairage refusé (${failed}/5)`);
    if (failed >= 5) { locked = true; say('5 essais refusés : arrêt par sécurité.'); setTimeout(onLockout, 100); return LOCKED; }
    return { ok: false, status: 403, error };
  };
  return {
    token, code,
    /** Fragment à ajouter à l'adresse ouverte par le lanceur. Il n'est jamais envoyé au serveur par le navigateur. */
    fragment: () => (key ? `#k=${key}` : ''),
    pair({ code: given, key: givenKey }) {
      if (locked) return LOCKED;
      if (givenKey !== undefined) {
        if (keyUsed) { say('ALERTE : la clé d\'ouverture a déjà servi. Si la première page n\'était pas la tienne, ferme cette fenêtre.'); return { ok: false, status: 409, used: true, error: 'Cette ouverture automatique a déjà servi.' }; }
        if (!key || Date.now() - born > 120_000 || !same(String(givenKey), key)) return fail('Ouverture automatique refusée : saisis le code affiché dans la fenêtre noire.');
        key = null; keyUsed = true;
        say('navigateur appairé automatiquement');
        return { ok: true, token };
      }
      if (!same(String(given ?? '').replace(/\D/g, ''), code)) return fail('Code incorrect. Il est affiché dans la fenêtre où l\'interface a été lancée.');
      say('navigateur appairé');
      return { ok: true, token };
    },
    valid: (given) => !locked && same(given ?? '', token),
  };
}

/** Écoute sur le premier port libre à partir de `port`. Renvoie le port retenu. */
export function listenOnFreePort(server, port, tries = 1) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryNext = () => {
      const candidate = port + attempt;
      const onListening = () => { server.off('error', onError); resolve(candidate); };
      function onError(e) {
        server.off('listening', onListening);
        if (e.code === 'EADDRINUSE' && attempt + 1 < tries) { attempt += 1; tryNext(); } else reject(Object.assign(e, { port: candidate }));
      }
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(candidate, HOST);
    };
    tryNext();
  });
}

const detach = (cmd, args, options = {}) => new Promise((resolve) => {
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, ...options });
    child.on('error', () => resolve(false));
    child.on('spawn', () => { child.unref(); resolve(true); });
  } catch { resolve(false); }
});

export function openBrowser(url) {
  if (process.platform === 'win32') return detach('cmd', ['/c', 'start', '', url], { windowsHide: true });
  return detach(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}

export function openFolder(dir) {
  if (process.platform === 'win32') return detach('explorer.exe', [dir]);
  return detach(process.platform === 'darwin' ? 'open' : 'xdg-open', [dir]);
}

/**
 * Ouvre une nouvelle fenêtre de terminal dans `cwd` et y lance un lanceur du projet (`launcher`, sans extension) ou,
 * à défaut, une commande. Une vraie fenêtre est nécessaire : le tableau de bord refuse de tourner sans terminal.
 */
export async function openTerminal(cwd, { launcher, command }) {
  if (process.platform === 'win32') {
    const target = launcher && existsSync(join(cwd, `${launcher}.cmd`)) ? `${launcher}.cmd` : command;
    // « start » ouvre une vraie fenêtre de console, avec son propre clavier et son propre écran : sans elle,
    // le tableau de bord se croirait lancé par un programme et refuserait de démarrer.
    return detach('cmd.exe', ['/c', 'start', '"S-DAL"', '/d', `"${cwd}"`, 'cmd.exe', '/k', target], { windowsVerbatimArguments: true, windowsHide: true });
  }
  if (process.platform === 'darwin') {
    const file = launcher && join(cwd, `${launcher}.command`);
    if (file && existsSync(file)) return detach('open', ['-a', 'Terminal', file]);
    const script = `tell application "Terminal" to do script "cd " & quoted form of ${JSON.stringify(cwd)} & " && ${command.replace(/"/g, '\\"')}"`;
    return detach('osascript', ['-e', script, '-e', 'tell application "Terminal" to activate']);
  }
  const line = launcher && existsSync(join(cwd, `${launcher}.sh`)) ? `sh ./${launcher}.sh` : command;
  const shell = `${line}; printf '\\nFenêtre à fermer.\\n'; exec sh`;
  for (const [term, flag] of [['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xfce4-terminal', '-x'], ['xterm', '-e']]) {
    if (await detach(term, [flag, 'sh', '-c', shell], { cwd })) return true;
  }
  return false;
}
