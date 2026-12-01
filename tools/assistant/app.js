/* Assistant S-DAL — page unique, sans dépendance. Aucun texte venu du disque n'est interprété comme du HTML. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  let token = sessionStorage.getItem('jeton-assistant');
  let state = null;
  let screen = { name: 'home' };
  let confirming = null;
  let source = null;                                // retard du dossier S-DAL sur son dépôt distant (GitHub)

  function toast(msg, bad) { const t = $('toast'); t.textContent = msg; t.className = `toast show${bad ? ' bad' : ''}`; clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.className = 'toast'; }, bad ? 8000 : 3500); }
  function busy(text) { $('busy-text').textContent = text; $('busy').hidden = false; }
  function idle() { $('busy').hidden = true; }
  async function api(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Dashboard-Token': token || '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { token = null; sessionStorage.removeItem('jeton-assistant'); showPairing(); throw new Error('Session non appairée.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
    return data;
  }

  /* ------------------------------------------------------------ appairage */
  function showPairing() { $('app').hidden = true; $('pairing').hidden = false; $('code').focus(); }
  async function pair(body) {
    const res = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (res.ok) { token = data.token; sessionStorage.setItem('jeton-assistant', token); }
    return { ok: res.ok, ...data };
  }
  $('pair-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('pair-error').textContent = '';
    try {
      const r = await pair({ code: $('code').value });
      if (!r.ok) throw new Error(r.error || 'Code refusé.');
      $('pairing').hidden = true; $('code').value = ''; start();
    } catch (e) { $('pair-error').textContent = e.message; }
  });
  async function autoPair() {
    const m = location.hash.match(/^#k=([\w-]+)$/);
    if (!m) return;
    history.replaceState(null, '', location.pathname);
    try {
      const r = await pair({ key: m[1] });
      if (!r.ok && !token) $('pair-error').textContent = r.used ? 'Cette ouverture automatique a déjà servi dans une autre page. Si ce n\'était pas toi, ferme la fenêtre de l\'assistant. Sinon, saisis le code.' : r.error;
    } catch { /* saisie du code */ }
  }

  /* ------------------------------------------------------------ briques */
  const typeOf = (id) => state.presets.find((p) => p.id === id);
  const typeLabel = (id) => (id ? String(id).split(' + ').map((t) => typeOf(t)?.titre ?? t).join(' + ') : 'type inconnu');
  const NAME = /^[a-z0-9][a-z0-9-]{0,48}$/;
  const join = (dir, name) => `${dir}${dir.endsWith(state.sep) ? '' : state.sep}${name}`;
  const go = (next) => { screen = next; confirming = null; render(); scrollTo(0, 0); $('view').focus(); };
  const home = async () => { try { state = await api('/api/state'); } catch { return; } go({ name: 'home' }); };

  /** La ligne du parcours : une station par étape. */
  function route(labels, at) {
    const fill = h('i', { class: 'fill' });
    fill.style.width = `${(at / labels.length) * 100}%`;
    const line = h('ol', { class: 'route', 'aria-label': 'Étapes' }, labels.map((label, i) => h('li', { class: `${i < at ? 'done' : ''}${i === at ? ' here' : ''}${i === labels.length - 1 ? ' end' : ''}`, 'aria-current': i === at ? 'step' : null }, label)));
    line.prepend(fill);
    line.style.setProperty('--n', String(labels.length));
    return line;
  }

  /** Sélecteur de dossier : on navigue dans les dossiers de la machine, ou on colle un chemin. */
  function picker(start, pickLabel, onPick) {
    const box = h('div', { class: 'picker' });
    let cur = null;
    async function open(path) {
      try { cur = await api(`/api/ls?path=${encodeURIComponent(path || '')}`); draw(); return true; } catch (e) { toast(e.message, true); return false; }
    }
    const typedPath = (input) => input.value.trim().replace(/^"|"$/g, '');
    /** Un chemin collé dans le champ compte, même sans passer par « Aller ». */
    async function pick(input) {
      if (typedPath(input) && !(await open(typedPath(input)))) return;
      onPick(cur.path);
    }
    function draw() {
      const input = h('input', { type: 'text', placeholder: 'Ou colle ici le chemin du dossier', 'aria-label': 'Chemin du dossier' });
      box.replaceChildren(
        h('div', { class: 'picker-head' },
          h('button', { disabled: !cur.parent, onclick: () => open(cur.parent) }, 'Dossier parent'),
          h('span', { class: 'path' }, cur.path)),
        h('div', { class: 'picker-short' }, [...cur.shortcuts, ...(cur.roots.length > 1 ? cur.roots : [])].map((s) => h('button', { onclick: () => open(s.path) }, s.name))),
        cur.dirs.length
          ? h('ul', { class: 'picker-list' }, cur.dirs.map((d) => h('li', null, h('button', { onclick: () => open(d.path) }, d.name))), cur.more ? h('li', { class: 'muted' }, `… et ${cur.more} autres dossiers`) : null)
          : h('p', { class: 'empty muted' }, 'Ce dossier ne contient aucun sous-dossier.'),
        h('div', { class: 'picker-foot' },
          h('form', { onsubmit: (e) => { e.preventDefault(); if (typedPath(input)) open(typedPath(input)); } }, input, h('button', { type: 'submit' }, 'Aller')),
          h('button', { class: 'primary', onclick: () => pick(input) }, pickLabel)));
    }
    open(start);
    return box;
  }

  function typeCards(selected, onSelect, detected = []) {
    return h('div', { class: 'types', role: 'group', 'aria-label': 'Type de projet' }, state.presets.map((p) => {
      const hit = detected.find((d) => d.id === p.id);
      return h('button', { class: 'type', 'aria-pressed': selected === p.id ? 'true' : 'false', onclick: () => onSelect(p.id) },
        h('b', null, p.titre, hit ? h('span', { class: 'pill good' }, 'détecté') : null),
        h('span', null, p.pour),
        h('small', null, hit ? `Reconnu grâce à : ${hit.indice}` : `Outils : ${p.outils}`));
    }));
  }

  async function launch(path, what) {
    try { const r = await api('/api/open', { path, what }); if (r.message) toast(r.message); } catch (e) { toast(e.message, true); }
  }
  const launchers = (path, primary = true) => h('div', { class: 'big-actions' },
    h('button', { class: primary ? 'primary' : null, onclick: () => launch(path, 'dashboard') }, 'Ouvrir le tableau de bord'),
    h('button', { onclick: () => launch(path, 'claude') }, 'Ouvrir Claude Code'),
    h('button', { onclick: () => launch(path, 'folder') }, 'Ouvrir le dossier'));

  async function revert(path) {
    busy('Retour à l\'état d\'avant l\'installation… Ne ferme pas cette page.');
    try { const r = await api('/api/revert', { path }); idle(); state = await api('/api/state'); go({ name: 'reverted', result: r }); } catch (e) { idle(); toast(e.message, true); }
  }
  const revertControl = (path) => (confirming === path
    ? h('span', null, 'Le projet reviendra exactement à son état d\'avant S-DAL. Ferme d\'abord son tableau de bord, Claude Code et l\'éditeur du projet. ', h('button', { class: 'danger', onclick: () => revert(path) }, 'Confirmer l\'annulation'), ' ', h('button', { class: 'link', onclick: () => { confirming = null; render(); } }, 'Garder S-DAL'))
    : h('button', { class: 'link', onclick: () => { confirming = path; render(); } }, 'Annuler l\'installation de S-DAL'));

  /* Le dossier S-DAL lui-même peut avoir du retard sur GitHub (une PR fusionnée, par exemple) : tant qu'il en a,
     « Mettre à jour S-DAL » ne reporte rien de neuf dans les projets. */
  async function checkSource() {
    try { source = await api('/api/source'); } catch { source = null; }
    if (screen.name === 'home') render();
  }
  async function updateSource() {
    busy('Mise à jour de ton dossier S-DAL depuis GitHub… Ne ferme pas cette page.');
    try {
      await api('/api/update-source', {}); idle();
      source = null; render();
      toast('Ton dossier S-DAL est à jour. Tu peux maintenant mettre à jour tes projets.');
      checkSource();
    } catch (e) { idle(); toast(e.message, true); }
  }
  function sourceNotice() {
    if (!source?.behind) return null;
    const n = source.behind;
    return h('div', { class: 'note mode-notice', role: 'status' },
      h('p', null, h('b', null, 'Ton dossier S-DAL a du retard sur GitHub. '), `${n > 1 ? `${n} changements fusionnés ne sont` : 'Un changement fusionné n\'est'} pas encore sur cet ordinateur : récupère-${n > 1 ? 'les' : 'le'} avant de mettre à jour tes projets.`),
      h('button', { class: 'primary', onclick: updateSource }, 'Mettre à jour le dossier S-DAL'));
  }

  async function updateProject(path) {
    busy('Mise à jour de S-DAL dans le projet… Ne ferme pas cette page.');
    try {
      const r = await api('/api/update', { path }); idle();
      if (r.upToDate) {
        await checkSource();
        if (source?.behind) toast('Ce projet a la version de ton dossier S-DAL, mais ce dossier a du retard sur GitHub : mets-le d\'abord à jour, en haut de la page.', true);
        else if (source && !source.reached) toast('Ce projet a déjà la version de ton dossier S-DAL. GitHub n\'a pas répondu : impossible de savoir si ce dossier est lui-même à jour.', true);
        else toast('Ce projet a déjà la version de S-DAL de ton dossier.');
      }
      else toast(`S-DAL mis à jour : ${r.updated} fichier(s) remplacé(s), ${r.added} ajouté(s). Envoi sur GitHub : ${r.pushed ?? 'non'}.`);
    } catch (e) { idle(); toast(e.message, true); }
  }

  /* ------------------------------------------------------------ accueil */
  function toolsLine() {
    const t = state.tools;
    return h('div', { class: 'tools' }, 'Sur cet ordinateur :',
      h('span', { class: 'pill good' }, `Node.js ${t.node}`),
      h('span', { class: `pill ${t.git ? 'good' : 'warn'}` }, t.git ? 'git trouvé' : 'git introuvable'),
      h('span', { class: `pill ${t.claude ? 'good' : 'warn'}` }, t.claude ? 'Claude Code trouvé' : 'Claude Code introuvable'),
      !t.git ? h('span', null, 'Sans git, un projet peut être créé mais rien n\'est enregistré.') : null,
      !t.claude ? h('span', null, 'Installe Claude Code pour travailler avec l\'agent.') : null);
  }

  function projectRow(p) {
    return h('li', { class: 'project' },
      h('div', { class: 'project-id' },
        h('b', null, p.name, h('span', { class: 'pill neutral' }, typeLabel(p.type)), !p.exists ? h('span', { class: 'pill bad' }, 'dossier introuvable') : !p.equipped ? h('span', { class: 'pill warn' }, 'S-DAL absent') : null),
        h('span', { class: 'path' }, p.path)),
      p.exists && p.equipped ? h('div', { class: 'actions' },
        h('button', { class: 'primary', onclick: () => launch(p.path, 'dashboard') }, 'Tableau de bord'),
        h('button', { onclick: () => launch(p.path, 'claude') }, 'Claude Code'),
        h('button', { onclick: () => launch(p.path, 'folder') }, 'Dossier')) : h('span'),
      h('div', { class: 'project-more' },
        p.exists && p.equipped ? h('button', { class: 'link', title: 'Reporte dans ce projet la version de S-DAL de ton dossier S-DAL. Ton code, tes specs et tes réglages ne sont pas touchés.', onclick: () => updateProject(p.path) }, 'Mettre à jour S-DAL') : null,
        p.exists && p.backup ? revertControl(p.path) : null,
        h('button', { class: 'link', onclick: async () => { await api('/api/forget', { path: p.path }).catch(() => {}); await home(); } }, 'Retirer de la liste')));
  }

  function viewHome() {
    if (state.project) {
      return [
        h('h1', null, `Projet « ${state.project.name} »`),
        h('section', { class: 'panel' },
          h('p', null, 'Ce dossier est un projet équipé de S-DAL. Tu peux ouvrir son tableau de bord ou lancer Claude Code.'),
          launchers(state.project.path),
          h('p', { class: 'note' }, 'Pour créer un autre projet ou en équiper un, lance l\'assistant depuis ton dossier S-DAL d\'origine : un projet ne sert pas de modèle à un autre.')),
        toolsLine(),
      ];
    }
    const adding = screen.adding;
    return [
      sourceNotice(),
      h('div', null, h('h1', null, 'Que veux-tu faire ?'), h('p', { class: 'lead' }, 'S-DAL s\'installe en quelques étapes. Rien n\'est envoyé en ligne.')),
      h('div', { class: 'doors' },
        h('button', { class: 'door', onclick: () => go({ name: 'new', step: 0, type: null, projName: '', parent: state.suggestedParent, inPlace: false }) },
          h('b', null, 'Créer un nouveau projet'), h('span', null, 'Un dossier neuf, équipé de S-DAL et prêt pour Claude Code.'), h('span', { class: 'go' }, 'Commencer')),
        h('button', { class: 'door', onclick: () => go({ name: 'adopt', step: 0, info: null, type: null, projName: '', withLayers: false }) },
          h('b', null, 'Équiper un projet existant'), h('span', null, 'S-DAL s\'installe dans ton projet. Une copie de sécurité est faite avant, et tout peut être annulé.'), h('span', { class: 'go' }, 'Commencer'))),
      h('section', { class: 'panel' },
        h('h2', null, 'Tes projets'),
        state.projects.length ? h('ul', { class: 'projects' }, state.projects.map(projectRow))
          : h('p', { class: 'muted' }, 'Aucun projet pour l\'instant. Ceux que tu crées ou équipes ici apparaîtront dans cette liste, avec un accès direct à leur tableau de bord.'),
        adding ? picker(state.suggestedParent, 'Ajouter ce dossier à ma liste', async (path) => { try { await api('/api/add', { path }); toast('Projet ajouté.'); await home(); } catch (e) { toast(e.message, true); } })
          : h('div', null, h('button', { class: 'link', onclick: () => { screen.adding = true; render(); } }, 'Ajouter un projet déjà équipé de S-DAL'))),
      toolsLine(),
    ];
  }

  /* ------------------------------------------------------------ nouveau projet */
  const NEW = ['Type de projet', 'Nom et emplacement', 'Vérification', 'Terminé'];
  function viewNew() {
    const s = screen;
    const back = (label = 'Retour') => h('button', { onclick: () => (s.step === 0 ? home() : go({ ...s, step: s.step - 1 })) }, s.step === 0 ? 'Annuler' : label);
    if (s.step === 0) {
      return [route(NEW, 0), h('section', { class: 'panel step-panel' },
        h('h2', null, 'Quel type de projet ?'),
        h('p', { class: 'muted' }, 'Le type règle les contrôles et fournit un petit exemple de code bien rangé. Il se complète plus tard si besoin.'),
        typeCards(s.type, (id) => go({ ...s, type: id })),
        h('div', { class: 'nav' }, back(), h('button', { class: 'primary', disabled: !s.type, onclick: () => go({ ...s, step: 1 }) }, 'Continuer')))];
    }
    if (s.step === 1) {
      const hint = h('span', { class: 'hint' });
      const preview = h('span', { class: 'path' });
      const next = h('button', { class: 'primary', onclick: () => go({ ...s, step: 2 }) }, 'Continuer');
      const sync = () => {
        const ok = NAME.test(s.projName);
        hint.textContent = !s.projName ? 'Minuscules, chiffres et tirets. Exemple : mon-jeu' : ok ? 'Nom valide.' : 'Seulement des minuscules, des chiffres et des tirets, sans espace ni accent.';
        hint.className = `hint${s.projName && !ok ? ' bad' : ''}`;
        preview.textContent = s.inPlace ? state.template : join(s.parent, s.projName || '…');
        next.disabled = !ok;
      };
      const input = h('input', { id: 'proj-name', type: 'text', value: s.projName, placeholder: 'mon-jeu', autocomplete: 'off', spellcheck: 'false', oninput: (e) => { s.projName = e.target.value.trim(); sync(); } });
      sync();
      setTimeout(() => input.focus(), 0);
      return [route(NEW, 1), h('section', { class: 'panel step-panel' },
        h('h2', null, 'Comment s\'appelle le projet, et où le créer ?'),
        h('div', { class: 'fieldset' }, h('label', { for: 'proj-name' }, 'Nom du projet'), input, hint),
        h('div', { class: 'fieldset' }, h('span', { class: 'label' }, s.inPlace ? 'Le projet sera initialisé ici' : 'Le projet sera créé ici'),
          h('div', { class: 'where' }, preview, !s.inPlace ? h('button', { onclick: () => go({ ...s, picking: !s.picking }) }, s.picking ? 'Fermer' : 'Changer d\'emplacement') : null),
          s.picking && !s.inPlace ? picker(s.parent, 'Créer le projet dans ce dossier', (path) => go({ ...s, parent: path, picking: false })) : null),
        h('details', { class: 'more', open: s.inPlace },
          h('summary', null, 'Cas particulier : ce dossier vient de GitHub (« Use this template »)'),
          state.canInitHere
            ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.inPlace, onchange: (e) => go({ ...s, inPlace: e.target.checked, picking: false }) }),
              h('span', null, h('b', null, 'Initialiser ce dossier-ci au lieu d\'en créer un nouveau'), h('br'), h('span', { class: 'muted' }, 'Le dossier depuis lequel tu as lancé l\'assistant deviendra lui-même le projet. À ne cocher que s\'il vient d\'être créé sur GitHub avec « Use this template ».')))
            : h('p', { class: 'muted' }, 'Indisponible ici : ce dossier a déjà servi à créer ou équiper d\'autres projets, c\'est donc ton dossier S-DAL d\'origine. Il reste intact, et chaque projet est créé dans son propre dossier.')),
        h('div', { class: 'nav' }, back(), next))];
    }
    if (s.step === 2) {
      const dest = s.inPlace ? state.template : join(s.parent, s.projName);
      const t = typeOf(s.type);
      const create = async () => {
        busy('Création du projet… Cela prend quelques secondes.');
        try { const r = await api('/api/create', { parent: s.parent, name: s.projName, type: s.type, inPlace: s.inPlace }); idle(); state = await api('/api/state'); go({ ...s, step: 3, result: r }); } catch (e) { idle(); toast(e.message, true); }
      };
      return [route(NEW, 2), h('section', { class: 'panel step-panel' },
        h('h2', null, 'Vérifie avant de créer'),
        h('dl', { class: 'facts2' }, h('dt', null, 'Projet'), h('dd', null, s.projName), h('dt', null, 'Type'), h('dd', null, t.titre), h('dt', null, 'Dossier'), h('dd', { class: 'path' }, dest)),
        s.inPlace ? h('p', { class: 'note' }, 'Ce dossier-ci va devenir le projet : il ne pourra plus servir de modèle pour en créer d\'autres. Si c\'est ton dossier S-DAL d\'origine, reviens en arrière et décoche la case.') : null,
        h('h3', null, 'Ce qui va se passer'),
        h('ol', { class: 'plan' },
          h('li', null, h('i'), h('div', null, h('b', null, s.inPlace ? 'S-DAL est réglé pour ce dossier' : 'Le dossier est créé avec les fichiers de S-DAL'), h('span', null, 'Consignes de l\'agent, garde-fous, contrôles, tableau de bord.'))),
          h('li', null, h('i'), h('div', null, h('b', null, 'Un petit exemple de code est ajouté'), h('span', null, `Il montre l'organisation attendue pour : ${t.pour.toLowerCase()}`))),
          h('li', null, h('i'), h('div', null, h('b', null, 'Le projet est enregistré dans git'), h('span', null, 'Sur ta machine seulement. Rien n\'est envoyé en ligne.')))),
        h('div', { class: 'nav' }, back('Modifier'), h('button', { class: 'primary', onclick: create }, 'Créer le projet')))];
    }
    const r = s.result;
    return [route(NEW, 3), h('section', { class: 'panel step-panel result' },
      h('h2', null, `Le projet « ${r.name} » est prêt`),
      h('p', { class: 'path' }, r.path),
      r.warning ? h('p', { class: 'note' }, r.warning) : null,
      h('h3', null, 'Et maintenant'),
      h('p', null, 'Ouvre le tableau de bord : son onglet Guide t\'explique par où commencer. Ouvre ensuite Claude Code pour décrire ton idée.'),
      launchers(r.path),
      r.steps.length ? h('div', { class: 'fieldset' }, h('span', { class: 'label' }, 'Outils à installer quand tu voudras'),
        h('ul', { class: 'todo-list2' }, r.steps.map((x) => h('li', null, h('code', null, x)))),
        h('span', { class: 'hint' }, 'Rien ne presse : tant qu\'un outil manque, les contrôles qui en dépendent sont simplement ignorés.')) : null,
      h('p', { class: 'muted' }, 'La prochaine fois, ouvre le tableau de bord d\'un double-clic sur « Tableau-de-bord » dans le dossier du projet, ou depuis cet assistant.'),
      h('div', { class: 'nav' }, h('span'), h('button', { onclick: home }, 'Revenir à l\'accueil')))];
  }

  /* ------------------------------------------------------------ projet existant */
  const ADOPT = ['Dossier du projet', 'Type de projet', 'Vérification', 'Terminé'];
  function manualSteps(report) {
    const part = (report.split('## À faire à la main')[1] ?? '').split('\n## ')[0];
    return part.split('\n').filter((l) => /^\d+\.\s/.test(l)).map((l) => l.replace(/^\d+\.\s*/, '').replace(/\*\*/g, '').replace(/`/g, ''));
  }
  function viewAdopt() {
    const s = screen;
    const back = (label = 'Retour') => h('button', { onclick: () => (s.step === 0 ? home() : go({ ...s, step: s.step - 1 })) }, s.step === 0 ? 'Annuler' : label);
    if (s.step === 0) {
      const pick = async (path) => {
        try {
          const info = await api('/api/inspect', { path });
          if (info.equipped) { await api('/api/add', { path }); toast(`« ${info.name} » est déjà équipé de S-DAL : il est ajouté à ta liste.`); return home(); }
          go({ ...s, step: 1, info, type: info.detected[0]?.id ?? null, projName: info.name });
        } catch (e) { toast(e.message, true); }
      };
      return [route(ADOPT, 0), h('section', { class: 'panel step-panel' },
        h('h2', null, 'Où est ton projet ?'),
        h('p', { class: 'muted' }, 'Ouvre le dossier du projet, puis choisis-le. Rien n\'est modifié à cette étape.'),
        picker(state.suggestedParent, 'Choisir ce dossier', pick),
        h('div', { class: 'nav' }, back(), h('span')))];
    }
    const info = s.info;
    if (s.step === 1) {
      const hint = h('span', { class: 'hint' });
      const next = h('button', { class: 'primary', onclick: () => go({ ...s, step: 2 }) }, 'Continuer');
      const sync = () => { const ok = NAME.test(s.projName); hint.textContent = ok ? 'Ce nom sert à l\'affichage : ton dossier n\'est pas renommé.' : 'Seulement des minuscules, des chiffres et des tirets, sans espace ni accent.'; hint.className = `hint${ok ? '' : ' bad'}`; next.disabled = !ok || !s.type; };
      const input = h('input', { id: 'proj-name', type: 'text', value: s.projName, autocomplete: 'off', spellcheck: 'false', oninput: (e) => { s.projName = e.target.value.trim(); sync(); } });
      sync();
      return [route(ADOPT, 1), h('section', { class: 'panel step-panel' },
        h('h2', null, 'De quel type de projet s\'agit-il ?'),
        h('p', { class: 'muted' }, info.detected.length ? 'Le type a été reconnu d\'après les fichiers du projet. Change-le s\'il est faux.' : 'Le type n\'a pas pu être reconnu : choisis celui qui convient, ou « Autre projet ».'),
        typeCards(s.type, (id) => go({ ...s, type: id }), info.detected),
        h('div', { class: 'fieldset' }, h('label', { for: 'proj-name' }, 'Nom affiché'), input, hint),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.withLayers, onchange: (e) => { s.withLayers = e.target.checked; } }),
          h('span', null, h('b', null, 'Appliquer tout de suite l\'organisation du code par défaut'), h('br'), h('span', { class: 'muted' }, 'Laisse décoché si ton code est déjà organisé à ta façon : aucune organisation ne lui sera imposée, et tu pourras en déclarer une plus tard.'))),
        h('div', { class: 'nav' }, back(), next))];
    }
    if (s.step === 2) {
      const install = async () => {
        busy('Sauvegarde puis installation… Selon la taille du projet, cela peut prendre une minute. Ne ferme pas cette page.');
        try { const r = await api('/api/adopt', { path: info.path, type: s.type, name: s.projName, withLayers: s.withLayers }); idle(); state = await api('/api/state'); go({ ...s, step: 3, result: r }); } catch (e) { idle(); toast(e.message, true); }
      };
      return [route(ADOPT, 2), h('section', { class: 'panel step-panel' },
        h('h2', null, 'Vérifie avant d\'installer'),
        h('dl', { class: 'facts2' }, h('dt', null, 'Projet'), h('dd', { class: 'path' }, info.path), h('dt', null, 'Type'), h('dd', null, typeOf(s.type).titre), h('dt', null, 'Nom affiché'), h('dd', null, s.projName)),
        h('p', { class: 'note' }, 'Avant de continuer, ferme l\'éditeur du projet (Godot, Unity…) et Claude Code s\'il est ouvert sur ce projet.'),
        h('h3', null, 'Ce qui va se passer'),
        h('ol', { class: 'plan' },
          h('li', null, h('i'), h('div', null, h('b', null, 'Une copie de sécurité complète est faite et vérifiée'), h('span', { class: 'path' }, info.backup), info.dirty ? h('span', null, ` Tes ${info.dirty} modifications non enregistrées dans git sont incluses.`) : null)),
          h('li', null, h('i'), h('div', null, h('b', null, 'S-DAL est installé dans le projet'), h('span', null, info.present.length ? `Ces éléments existent déjà chez toi : ${info.present.join(', ')}. Aucun n'est écrasé : un fichier remplacé est d'abord mis de côté dans docs/adoption/anciens/.` : 'Aucun de tes fichiers ne porte le nom d\'un fichier de S-DAL.'))),
          h('li', null, h('i'), h('div', null, h('b', null, 'Ton code n\'est pas modifié'), h('span', null, s.withLayers ? 'L\'organisation par défaut est déclarée ; les contrôles signaleront ce qui ne la respecte pas, sans rien déplacer.' : 'Aucune organisation n\'est imposée, et les contrôles démarrent en simple avertissement.'))),
          h('li', null, h('i'), h('div', null, h('b', null, 'Un rapport t\'indique la suite'), h('span', null, 'Rien n\'est enregistré dans git ni envoyé en ligne à ta place. Tout peut être annulé.')))),
        h('div', { class: 'nav' }, back('Modifier'), h('button', { class: 'primary', onclick: install }, 'Installer S-DAL dans ce projet')))];
    }
    const r = s.result; const todo = manualSteps(r.report);
    return [route(ADOPT, 3), h('section', { class: 'panel step-panel result' },
      h('h2', null, `S-DAL est installé dans « ${r.name} »`),
      h('dl', { class: 'facts2' },
        h('dt', null, 'Projet'), h('dd', { class: 'path' }, r.path),
        h('dt', null, 'Sauvegarde'), h('dd', { class: 'path' }, r.backup ?? 'voir le rapport'),
        r.git ? [h('dt', null, 'Repère git'), h('dd', null, r.git)] : null,
        h('dt', null, 'Installés'), h('dd', null, r.installed ?? ''),
        h('dt', null, 'Mis de côté'), h('dd', null, r.setAside ?? '')),
      h('h3', null, 'Et maintenant'),
      h('p', null, 'Ouvre le tableau de bord pour voir l\'état du projet, puis Claude Code pour reprendre le travail.'),
      launchers(r.path),
      h('p', { class: 'muted' }, 'Rien d\'autre n\'est urgent. Les réglages qui pourront être repris plus tard sont notés dans le projet : docs/adoption/RAPPORT.md'),
      todo.length ? h('details', { class: 'more' }, h('summary', null, `Voir les ${todo.length} points du rapport`), h('ul', { class: 'todo-list2' }, todo.map((x) => h('li', null, x)))) : null,
      h('div', { class: 'nav' }, revertControl(r.path), h('button', { onclick: home }, 'Revenir à l\'accueil')))];
  }

  function viewReverted() {
    const r = screen.result;
    return [h('section', { class: 'panel step-panel result' },
      h('h2', null, 'L\'installation est annulée'),
      h('p', null, 'Ton projet est revenu exactement à son état d\'avant S-DAL.'),
      h('dl', { class: 'facts2' },
        h('dt', null, 'Projet'), h('dd', { class: 'path' }, r.path),
        r.backup ? [h('dt', null, 'Sauvegarde'), h('dd', { class: 'path' }, r.backup)] : null,
        r.aside ? [h('dt', null, 'Version équipée'), h('dd', { class: 'path' }, r.aside)] : null),
      h('p', { class: 'note' }, 'Deux dossiers restent à côté du projet : la sauvegarde d\'origine et la version équipée de S-DAL, mise de côté. Rien n\'est supprimé à ta place : efface-les toi-même quand tu n\'en as plus besoin.'),
      h('div', { class: 'nav' }, h('span'), h('button', { class: 'primary', onclick: home }, 'Revenir à l\'accueil')))];
  }

  /* ------------------------------------------------------------ rendu */
  function render() {
    const views = { home: viewHome, new: viewNew, adopt: viewAdopt, reverted: viewReverted };
    $('view').replaceChildren(...views[screen.name]().flat().filter(Boolean));
  }
  async function start() {
    try { state = await api('/api/state'); } catch { return; }
    $('app').hidden = false;
    render();
    if (!state.project) checkSource();
  }
  $('brand').addEventListener('click', () => { if (state) home(); });
  autoPair().then(() => { if (token) start(); else showPairing(); });
})();
