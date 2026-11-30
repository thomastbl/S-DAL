// Briques communes aux deux pages du tableau de bord : la page complète (app.js) et celle du mode simple (simple.js).
// Appairage, appels au serveur, création d'éléments, rendu sûr du Markdown, choix du mode de travail.
// Aucun contenu de fichier n'est injecté comme HTML : tout passe par des nœuds texte.
window.DASH = (() => {
  'use strict';
  let token = sessionStorage.getItem('jeton');
  let onReady = () => {};

  const $ = (id) => document.getElementById(id);
  /** Crée un élément. Les enfants de type chaîne deviennent des nœuds texte, jamais du HTML. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const day = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  function toast(msg, bad) { const t = $('toast'); t.textContent = msg; t.className = `toast show${bad ? ' bad' : ''}`; clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.className = 'toast'; }, bad ? 7000 : 3500); }

  async function api(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Dashboard-Token': token || '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { token = null; sessionStorage.removeItem('jeton'); showPairing(); throw new Error('Session non appairée.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error(data.error || `Erreur ${res.status}`); err.data = data; throw err; }
    return data;
  }
  const act = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); return null; } };

  /** Copie un texte. Si le navigateur refuse le presse-papiers, le texte de `el` est sélectionné, prêt pour Ctrl+C. */
  async function copy(text, el, okMsg = 'Copié : colle-le dans Claude Code') {
    try { await navigator.clipboard.writeText(text); toast(okMsg); } catch {
      if (!el) { toast('Copie refusée par le navigateur', true); return; }
      const range = document.createRange(); range.selectNodeContents(el);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
      toast('Texte sélectionné : copie-le avec Ctrl+C');
    }
  }

  /* ------------------------------------------------------------ appairage */
  function showPairing() { $('app').hidden = true; $('pairing').hidden = false; $('code').focus(); }
  /** Le lanceur ouvre la page avec une clé à usage unique dans l'adresse : elle remplace la saisie du code. */
  async function autoPair() {
    const m = location.hash.match(/^#k=([\w-]+)$/);
    if (!m) return;
    history.replaceState(null, '', location.pathname);
    try {
      const res = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: m[1] }) });
      const data = await res.json();
      if (res.ok) { token = data.token; sessionStorage.setItem('jeton', token); return; }
      if (!token) $('pair-error').textContent = data.used
        ? 'Cette ouverture automatique a déjà servi dans une autre page. Si ce n\'était pas toi, ferme la fenêtre du tableau de bord. Sinon, saisis le code.'
        : data.error;
    } catch { /* saisie du code */ }
  }
  $('pair-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('pair-error').textContent = '';
    try {
      const res = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: $('code').value }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      token = data.token; sessionStorage.setItem('jeton', token);
      $('pairing').hidden = true; $('app').hidden = false; $('code').value = '';
      await onReady();
    } catch (e) { $('pair-error').textContent = e.message; }
  });

  /* ------------------------------------------------------------ rendu sûr d'un texte Markdown simple */
  function inline(text) {
    const out = [];
    for (const part of String(text).split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
      if (/^`[^`]+`$/.test(part)) out.push(h('code', null, part.slice(1, -1)));
      else if (/^\*\*[^*]+\*\*$/.test(part)) out.push(h('b', null, part.slice(2, -2)));
      else if (part) out.push(part);
    }
    return out;
  }
  function markdown(text, { contractLimit = false } = {}) {
    const root = h('div', { class: 'doc' });
    const lines = text.replace(/^---[\s\S]*?\n---\n?/, '').split('\n');
    let list = null; let code = null; let para = [];
    const flush = () => { if (para.length) { root.append(h('p', null, inline(para.join(' ')))); para = []; } list = null; };
    for (const line of lines) {
      if (code) { if (/^```/.test(line)) { root.append(h('pre', null, code.join('\n'))); code = null; } else code.push(line); continue; }
      if (/^```/.test(line)) { flush(); code = []; continue; }
      const head = line.match(/^(#{1,4})\s+(.*)$/);
      if (head) {
        flush();
        if (contractLimit && /^6\./.test(head[2])) root.append(h('div', { class: 'limit' }, 'Fin du contrat. Ce qui suit peut évoluer sans nouvelle approbation.'));
        root.append(h(head[1].length === 1 ? 'h2' : 'h3', null, inline(head[2]))); continue;
      }
      const item = line.match(/^\s*[-*]\s+(?:\[([ xX])\]\s+)?(.*)$/);
      if (item) {
        if (para.length) { root.append(h('p', null, inline(para.join(' ')))); para = []; }
        if (!list) { list = h('ul'); root.append(list); }
        list.append(h('li', { class: item[1] === undefined ? null : `check${item[1] !== ' ' ? ' on' : ''}` }, h('span', null, inline(item[2])))); continue;
      }
      if (!line.trim() || /^<!--/.test(line)) { flush(); continue; }
      list = null; para.push(line.trim());
    }
    if (code) root.append(h('pre', null, code.join('\n')));
    flush();
    return root;
  }

  /* ------------------------------------------------------------ mode de travail : simple ou complet */
  const MODES = [
    { id: 'simple', name: 'Mode simple', lead: 'Tu demandes, Claude s\'occupe du reste.',
      points: ['Tu décris ce que tu veux avec tes mots, sans commande à retenir.', 'Claude écrit lui-même ce qu\'il a compris, puis les tests, puis le code, et se fait relire.',
        'Il ne t\'arrête que si ta demande est floue ou risquée.', 'Tu gardes le dernier mot : c\'est toi qui fusionnes.'] },
    { id: 'complet', name: 'Mode complet', lead: 'Tu pilotes chaque étape.',
      points: ['Tu lances chaque étape avec sa commande : /spec, /implement, /review.', 'Tu relis et approuves chaque spec avant que Claude ne code.',
        'Tu vois tous les contrôles, la carte du code et tous les réglages.', 'Tu clos toi-même chaque spec après avoir essayé.'] },
  ];
  let switching = false;
  async function switchMode(mode) {
    if (switching) return;
    switching = true;
    const r = await act(() => api('/api/mode', { mode }));
    switching = false;
    if (!r) return;
    if (r.warning) sessionStorage.setItem('mode-warning', r.warning);
    sessionStorage.setItem('mode-change', mode);
    location.reload();
  }
  /** Le panneau qui présente les deux modes et permet de passer de l'un à l'autre. `blocked` : pourquoi ce n'est pas possible maintenant. */
  function modeChoice(current, blocked = null) {
    return h('section', { class: 'panel modes' },
      h('h2', null, 'Mode de travail'),
      h('p', { class: 'muted' }, 'Dans les deux modes, la spec est écrite avant le code, les tests avant l\'implémentation, les contrôles automatiques et la relecture indépendante s\'appliquent, et les règles du projet restent protégées.'),
      h('div', { class: 'mode-cards' }, MODES.map((m) => h('article', { class: `mode-card${m.id === current ? ' current' : ''}`, 'aria-current': m.id === current ? 'true' : null },
        h('div', { class: 'mode-head' }, h('h3', null, m.name), m.id === current ? h('span', { class: 'pill good' }, 'mode actuel') : null),
        h('p', null, m.lead),
        h('ul', null, m.points.map((p) => h('li', null, p))),
        m.id === current ? null : h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: Boolean(blocked), onclick: () => switchMode(m.id) }, `Passer en ${m.name.toLowerCase()}`),
          blocked ? h('span', { class: 'muted' }, blocked) : null)))));
  }
  /** Juste après un changement de mode : ce qu'il reste à faire pour que Claude le prenne en compte. */
  function modeNotice(rerender) {
    const mode = sessionStorage.getItem('mode-change');
    if (!mode) return null;
    const warning = sessionStorage.getItem('mode-warning');
    return h('div', { class: 'note vert mode-notice', role: 'status' },
      h('p', null, h('b', null, `Mode ${mode} activé. `), 'Claude le prendra en compte à sa prochaine conversation : ferme et rouvre Claude Code, ou démarre un nouveau fil. Les conversations Claude en ligne ne le voient qu\'une fois envoyé sur GitHub : si cette page affiche « Envoyer sur GitHub », clique dessus.', warning ? ` ${warning}` : ''),
      h('button', { onclick: () => { sessionStorage.removeItem('mode-change'); sessionStorage.removeItem('mode-warning'); rerender(); } }, 'Compris'));
  }
  /* ------------------------------------------------------------ réglages et validations pas encore sur GitHub */
  /** Ce qui a été réglé ou validé sur cet ordinateur et n'est pas encore sur GitHub, en une phrase. */
  const unsentText = (u) => `${u.saved ? 'Ce que tu as réglé ou validé ici est enregistré sur cet ordinateur, mais pas encore envoyé.' : `Ce que tu as changé ou validé ici n'existe que sur cet ordinateur : ${u.what.join(', ')}.`} Les conversations Claude en ligne lisent le projet sur GitHub : tant que ce n'est pas envoyé, elles ne le voient pas.`;
  /** L'envoi direct a été refusé (branche principale protégée) : les réglages attendent sur une branche à fusionner. */
  const sideText = (side) => `GitHub n'accepte pas d'envoi direct sur ${side.base} : tes réglages sont partis sur la branche ${side.branch}. Ouvre la demande de fusion sur GitHub et fusionne-la : ils ne comptent qu'après.`;
  const sentText = (r) => (r.via === 'branche' ? `GitHub n'accepte pas d'envoi direct sur ${r.base} : tes réglages sont partis sur une branche, à fusionner.`
    : r.sent ? 'Envoyé sur GitHub. Les conversations Claude en ligne le verront à leur prochain démarrage.' : 'Tout était déjà sur GitHub.');
  /** Les fichiers qui partiront, par leur nom : rien n'est envoyé sans pouvoir être vu. */
  const unsentFiles = (u) => (u.names.length ? h('details', { class: 'unsent-files' }, h('summary', null, u.names.length > 1 ? `Voir les ${u.names.length} fichiers` : 'Voir le fichier'),
    h('ul', null, u.names.map((name) => h('li', null, h('code', null, name))))) : null);

  /** La page ouverte ne correspond plus au mode du projet (changé ailleurs) : on la recharge. */
  function followMode(pageMode, projectMode) { if (projectMode && projectMode !== pageMode) location.reload(); }

  /** Démarre la page : appairage, premier chargement, puis rafraîchissement tant que l'onglet est visible. */
  function start(refresh, every = 8000) {
    onReady = refresh;
    autoPair().then(() => { if (token) { $('app').hidden = false; refresh(); } else showPairing(); });
    setInterval(() => { if (token && document.visibilityState === 'visible') refresh(false); }, every);
  }

  return { $, h, day, toast, api, act, copy, inline, markdown, modeChoice, modeNotice, followMode, unsentText, unsentFiles, sideText, sentText, start };
})();
