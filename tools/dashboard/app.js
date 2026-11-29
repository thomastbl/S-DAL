// Tableau de bord — page. Aucun contenu de fichier n'est injecté comme HTML : tout passe par des nœuds texte.
(() => {
  'use strict';
  const STATIONS = ['brouillon', 'approuvée', 'en cours', 'en revue', 'terminée'];
  const TABS = [['specs', 'Specs'], ['signaux', 'Signaux'], ['activite', 'Activité'], ['carte', 'Carte'], ['gouvernance', 'Gouvernance'], ['reglages', 'Réglages'], ['guide', 'Guide']];
  let token = sessionStorage.getItem('jeton');
  let state = null; let tab = 'specs'; let selected = null; let detail = null; let diff = null; const viewed = new Set(); let pending = {}; let settings = null; let map = null; let proposal = null; let archive = null;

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
      await refresh();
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

  /* ------------------------------------------------------------ vues */
  const head = (title, sub, ...actions) => h('div', { class: 'head' }, h('div', null, h('h1', null, title), sub && h('p', { class: 'muted' }, sub)), h('div', { class: 'actions' }, actions));
  const approvalText = (a) => ({ valide: `Approuvée le ${day(a.date)}${a.par ? ` par ${a.par}` : ''}`, modifiée: 'Contrat modifié depuis l\'approbation', aucune: 'Jamais approuvée' }[a.state]);

  /* Tri et filtrage des specs (mémorisés pour l'onglet du navigateur). */
  const SORTS = [['todo', 'À traiter d\'abord'], ['recent', 'Plus récentes d\'abord'], ['old', 'Plus anciennes d\'abord'], ['progress', 'Les plus avancées d\'abord'], ['title', 'Titre, de A à Z']];
  const PAGE = 100;
  let filters = { q: '', statuts: [], todo: false, sort: 'todo', archives: false }; let shown = PAGE;
  try { filters = { ...filters, ...JSON.parse(sessionStorage.getItem('filtres') || '{}') }; } catch { /* filtres par défaut */ }
  const slug = (statut) => String(statut).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '-');
  const pill = (statut) => h('span', { class: `pill st-${slug(statut)}` }, statut);
  const nb = (x) => Number(x).toLocaleString('fr-FR');
  const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  const fold = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const num = (s) => Number(String(s.id).replace(/\D/g, ''));
  const station = (s) => (s.statut === 'abandonnée' ? -1 : STATIONS.indexOf(s.statut));
  /*
   * Le parcours d'une spec, vu de l'humain : ce qui est fait, l'étape qui lui revient maintenant, ce qui viendra
   * ensuite. Une seule étape est « à toi » à la fois ; quand c'est à l'agent d'avancer, aucune ne l'est.
   */
  const reviewOk = (s) => Boolean(s.review) && s.review.verdict !== 'REFUSÉ' && !s.review.bloquants && s.review.score >= (state.minScore ?? 70);
  function steps(s) {
    if (s.statut === 'abandonnée') return [];
    const at = Math.max(0, STATIONS.indexOf(s.statut));
    const closed = at === 4; const a = s.approval;
    const reviewed = Boolean(s.review); const passed = reviewOk(s);
    const many = (n, one, more) => `${n} ${n > 1 ? more : one}`;
    const list = [
      { key: 'approuver', who: 'toi', done: closed || (at >= 1 && a.state === 'valide'),
        title: at === 0 ? 'Relire et approuver la spec' : a.state === 'modifiée' ? 'Relire et réapprouver le contrat modifié' : 'Approuver la spec',
        short: at === 0 ? 'à approuver' : 'à réapprouver', doneTitle: a.state === 'valide' ? approvalText(a) : 'Spec approuvée',
        help: at === 0 ? 'Lis le contrat jusqu\'à la ligne pointillée. En l\'approuvant, tu autorises l\'agent à l\'implémenter tel quel.'
          : a.state === 'modifiée' ? 'Le contrat a changé depuis ton approbation. L\'agent est arrêté tant que tu ne l\'as pas relu et réapprouvé.'
            : 'Cette spec a un statut engagé sans approbation enregistrée : son statut a été changé hors du tableau de bord.' },
      { key: 'implementer', who: 'toi', done: at >= 2, title: 'Lancer l\'implémentation', short: 'lancer /implement', doneTitle: 'Implémentation lancée',
        help: 'Dans Claude Code, envoie cette commande :', command: `/implement ${s.id}` },
      { key: 'agent', who: 'agent', done: at >= 3 || (at === 2 && s.tasksTotal > 0 && s.tasksDone === s.tasksTotal), title: 'L\'agent implémente, tâche par tâche',
        doneTitle: `${many(s.tasksTotal, 'tâche implémentée', 'tâches implémentées')}`,
        help: `${s.tasksDone} sur ${many(s.tasksTotal, 'tâche', 'tâches')}. Rien à faire ici : il te soumet les actions à risque dans Claude Code.` },
      { key: 'revue', who: 'toi', done: closed || passed, title: reviewed && !passed ? 'Faire corriger, puis relancer la revue' : 'Lancer la revue indépendante',
        short: reviewed && !passed ? 'revue à faire corriger' : 'lancer /review', doneTitle: reviewed ? `Revue passée : ${s.review.verdict}, ${s.review.score}/100` : 'Revue passée',
        help: reviewed && !passed ? `Verdict ${s.review.verdict}, ${s.review.score}/100${s.review.bloquants ? `, ${many(s.review.bloquants, 'point bloquant', 'points bloquants')}` : ''}. Demande à l'agent de corriger ces points, puis relance :`
          : 'Un autre modèle note le travail et te le résume. Dans Claude Code :', command: `/review ${s.id}` },
      s.manual ? { key: 'manuel', who: 'toi', done: closed || s.manualDone === s.manual, title: 'Vérifier à la main', short: 'à vérifier à la main',
        doneTitle: `${many(s.manual, 'critère vérifié', 'critères vérifiés')} à la main`,
        help: `${s.manualDone} sur ${many(s.manual, 'critère', 'critères')}. Essaie toi-même, puis coche ce qui est conforme.` } : null,
      { key: 'clore', who: 'toi', done: closed, title: 'Fusionner la PR, puis clore la spec', short: 'à fusionner et clore', doneTitle: 'Spec close',
        help: 'Demande à l\'agent de pousser et d\'ouvrir la PR. Une fois la PR fusionnée, clos la spec ici.' },
    ].filter(Boolean);
    let current = false;
    for (const st of list) {
      if (st.done) st.state = 'done';
      else if (!current) { current = true; st.state = st.who === 'toi' ? 'now' : 'agent'; } else st.state = 'later';
    }
    return list;
  }
  /** L'étape qui attend l'humain sur cette spec, s'il y en a une. */
  const turn = (s) => (s.archived ? null : steps(s).find((st) => st.state === 'now') ?? null);
  // Ordre d'urgence : ce qui bloque un travail entamé passe avant ce qui n'a pas commencé.
  const URGENCY = ['revue', 'manuel', 'clore', 'implementer', 'approuver'];
  const urgency = (s) => { const t = turn(s); return !t ? 9 : t.key === 'approuver' && s.statut !== 'brouillon' ? -1 : URGENCY.indexOf(t.key); };
  // Ce qui attend une action de l'humain d'abord, puis le travail en cours, puis ce qui est clos.
  const rank = (s) => (s.statut === 'abandonnée' ? 6 : turn(s) ? 0 : { 'en revue': 1, 'en cours': 2, approuvée: 3, terminée: 5 }[s.statut] ?? 4);
  // Les archives ne sont chargées que si on les demande, puis seulement quand leur nombre change.
  const universe = () => (filters.archives && archive ? [...archive.specs, ...state.specs] : state.specs);
  async function loadArchive() {
    if (!filters.archives || !state.archived) { archive = null; return; }
    if (archive && archive.count === state.archived) return;
    try { archive = { count: state.archived, specs: (await api('/api/archive')).specs }; } catch { archive = null; }
  }
  async function setFilters(patch) {
    filters = { ...filters, ...patch }; shown = PAGE; sessionStorage.setItem('filtres', JSON.stringify(filters));
    if ('archives' in patch) { render(); await loadArchive(); }
    render();
  }
  function visibleSpecs() {
    const words = fold(filters.q).split(/\s+/).filter(Boolean);
    const list = universe().filter((s) => (!filters.statuts.length || filters.statuts.includes(s.statut))
      && (!filters.todo || turn(s)) && words.every((w) => fold(`${s.id} ${s.titre}`).includes(w)));
    const by = {
      todo: (x, y) => rank(x) - rank(y) || num(y) - num(x),
      recent: (x, y) => num(y) - num(x),
      old: (x, y) => num(x) - num(y),
      progress: (x, y) => station(y) - station(x) || (y.tasksTotal ? y.tasksDone / y.tasksTotal : 0) - (x.tasksTotal ? x.tasksDone / x.tasksTotal : 0) || num(y) - num(x),
      title: (x, y) => x.titre.localeCompare(y.titre, 'fr'),
    };
    return list.sort(by[filters.sort] || by.todo);
  }

  function viewSpecs() {
    const all = universe();
    const list = visibleSpecs();
    const loading = filters.archives && state.archived && !archive;
    const waiting = all.filter(turn).length;
    const active = filters.q || filters.statuts.length || filters.todo;
    const toggle = (st) => setFilters({ statuts: filters.statuts.includes(st) ? filters.statuts.filter((x) => x !== st) : [...filters.statuts, st] });
    const count = (st) => all.filter((s) => s.statut === st).length;
    const bar = h('div', { class: 'filters' },
      h('div', { class: 'filter-row' },
        h('label', { class: 'search' }, h('span', null, 'Chercher'), h('input', { id: 'spec-search', type: 'search', placeholder: 'Numéro ou mot du titre', value: filters.q, oninput: (e) => setFilters({ q: e.target.value }) })),
        h('label', { class: 'sort' }, h('span', null, 'Trier'), h('select', { id: 'spec-sort', onchange: (e) => setFilters({ sort: e.target.value }) }, SORTS.map(([id, label]) => h('option', { value: id, selected: filters.sort === id }, label))))),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrer par état' },
        h('button', { class: 'chip todo', 'aria-pressed': filters.todo ? 'true' : 'false', disabled: !waiting && !filters.todo, title: 'Les specs qui attendent une action de ta part', onclick: () => setFilters({ todo: !filters.todo }) }, `À toi ${waiting}`),
        [...STATIONS, 'abandonnée'].map((st) => h('button', { class: `chip st-${slug(st)}`, 'aria-pressed': filters.statuts.includes(st) ? 'true' : 'false', disabled: !count(st) && !filters.statuts.includes(st), onclick: () => toggle(st) }, `${st} ${nb(count(st))}`)),
        state.archived || filters.archives ? h('button', { class: 'chip archives', 'aria-pressed': filters.archives ? 'true' : 'false', title: 'Specs closes plus anciennes, rangées dans docs/specs/archive/', onclick: () => setFilters({ archives: !filters.archives }) }, `Archives ${nb(state.archived)}`) : null,
        active && h('button', { class: 'chip clear', onclick: () => setFilters({ q: '', statuts: [], todo: false }) }, 'Effacer les filtres')));
    const rows = list.slice(0, shown).map((s) => {
      const at = station(s); const mine = turn(s);
      const track = h('div', { class: `track st-${slug(s.statut)}${at < 0 ? ' off' : ''}`, title: s.statut },
        at > 0 && h('i', { class: 'done' }),
        STATIONS.map((_, i) => h('span', { class: `stop${i < at ? ' passed' : ''}${i === at ? ` here${i === 4 ? ' final' : ''}${mine ? ' yours' : ''}` : ''}` })));
      if (at > 0) track.querySelector('.done').style.width = `${at * 20}%`;
      const sub = s.statut === 'abandonnée' ? '' : s.statut === 'brouillon' ? 'à relire' : `${s.tasksDone}/${s.tasksTotal} tâches${s.review ? `, revue ${s.review.score}/100` : ''}`;
      return h('div', { class: 'spec-row', role: 'row', 'aria-selected': selected === s.id ? 'true' : 'false' },
        h('button', { class: 'spec-name', onclick: () => openSpec(s.id) }, h('b', null, `${s.id}  ${s.titre}`),
          h('small', null, pill(s.statut), s.archived && h('span', { class: 'pill neutral' }, 'archivée'), mine && h('span', { class: 'pill warn' }, `à toi : ${mine.short.replace(/^à /, '')}`), sub)), track);
    });
    const hidden = filters.archives ? 0 : state.archived;
    const summary = !all.length ? null : loading ? 'Chargement des archives…' : active ? `${nb(list.length)} sur ${nb(all.length)} spec${all.length > 1 ? 's' : ''}` : `${nb(all.length)} spec${all.length > 1 ? 's' : ''}${waiting ? `, dont ${waiting} ${waiting > 1 ? 'attendent' : 'attend'} une action de ta part` : ''}`;
    return [
      head('Ligne des specs', summary),
      viewTodo(),
      viewBranches(),
      viewRoadmap(),
      h('section', { class: 'panel' },
        all.length || state.archived ? bar : null,
        !all.length && !state.archived ? h('p', { class: 'empty' }, `Aucune spec pour l'instant. ${nextStepHint()} `,
          h('button', { class: 'link', onclick: () => openGuide() }, 'Par où commencer ? Ouvrir le guide'))
          : !list.length ? h('p', { class: 'empty' }, active ? 'Aucune spec ne correspond à ces filtres.' : 'Aucune spec ouverte.',
            hidden && active ? [' ', h('button', { class: 'link', onclick: () => setFilters({ archives: true }) }, `Chercher aussi dans les ${nb(hidden)} archives`)] : null)
            : h('div', { class: 'line', role: 'table' }, h('div', { class: 'stations', 'aria-hidden': 'true' }, STATIONS.map((st) => h('span', { class: `st-${slug(st)}` }, st))), rows),
        list.length > shown ? h('div', { class: 'actions' }, h('button', { onclick: () => { shown += PAGE; render(); } }, `Afficher les ${Math.min(PAGE, list.length - shown)} suivantes`)) : null),
      detail && viewSpecDetail(),
    ];
  }

  /** Par quoi commencer quand aucune spec n'attend : la prochaine ligne de la feuille de route, ou /vision. */
  /** La feuille de route, complétée par ce que les branches des fils cloud en disent (spec déjà écrite mais pas encore fusionnée). */
  const cmd = (name) => `/${branches?.cloud ? 's-dal:' : ''}${name}`;
  function roadmapItems() {
    const local = state.roadmap;
    const items = local.length ? local : (branches?.roadmapPreview?.items ?? []).map((f) => ({ ...f, spec: null }));
    return items.map((f) => { const far = !f.spec ? branches?.features?.[f.id] : null; return far ? { ...f, spec: far.spec, statut: far.statut, branch: far.branch } : f; });
  }
  const nextFeature = () => roadmapItems().find((f) => !f.spec) ?? null;
  function nextStepHint() {
    const f = nextFeature();
    if (f) return `Ta feuille de route continue avec ${f.id}, ${lower(f.titre)} : dans Claude Code, lance ${cmd('spec')} ${f.id}.`;
    if (!state.vision && !state.roadmap.length) return 'Tu as une idée, mais pas encore de liste de fonctionnalités ? Dans Claude Code, lance /vision suivi de ton idée : l\'agent t\'interroge et propose les premières. Si tu sais déjà ce que tu veux : /spec je veux que…';
    return 'Pour lancer un nouveau travail, décris ton besoin dans Claude Code : /spec je veux que…';
  }

  /**
   * Branches en attente : une spec écrite ailleurs que sur cet ordinateur (fil cloud de Projects) arrive sur une
   * branche du dépôt distant. On l'ouvre ici, on approuve sa spec comme d'habitude, puis on renvoie l'approbation.
   */
  let branches = null; let branchBusy = false; let nudgeHelp = null;
  let branchBusyPath = null;   // l'action en cours, pour dire ce qu'on attend
  async function loadBranches() { try { branches = await api('/api/branches'); } catch { /* le panneau reste tel quel */ } }
  async function branchAction(path, body, okMsg) {
    if (branchBusy) return null;
    branchBusy = true; branchBusyPath = path; render();
    const r = await act(() => api(path, body), okMsg);
    branchBusyPath = null;
    if (r?.warning) toast(r.warning, true);
    branchBusy = false;
    await loadBranches(); await refresh();
    return r;
  }
  /** Relance le fil d'une branche. S'il n'est pas joignable d'ici, on garde le message à lui coller dans Claude Code. */
  async function nudge(branch) {
    if (branchBusy) return;
    branchBusy = true; nudgeHelp = null; render();
    try {
      const r = await api('/api/nudge', { branch });
      toast(r.via === 'fil' ? 'Message envoyé au fil : il reprend' : `Commentaire posté sur la PR #${r.pr} : le fil reprend`);
    } catch (e) {
      if (e.data?.copy) nudgeHelp = { branch, text: e.data.copy, thread: e.data.thread, why: e.message }; else toast(e.message, true);
    }
    branchBusy = false;
    await loadBranches(); render();
  }
  /** Envoie l'approbation, puis prévient le fil : un seul geste pour l'humain. */
  async function sendAndNudge(branch) {
    const r = await branchAction('/api/send', {}, 'Approbation envoyée');
    if (r?.ok) await nudge(branch);
  }
  function viewBranches() {
    const b = branches;
    if (!b || !b.git || !b.remote) return null;
    const list = b.branches ?? [];
    const send = b.toSend ?? { files: [], commits: 0 };
    const pending = send.files.length || (send.commits && !b.onBase);
    const busyLabel = (label) => (!branchBusy ? label : branchBusyPath === '/api/verify' ? 'Contrôles en cours, patiente…' : 'Un instant…');
    const refreshButton = h('button', { disabled: branchBusy, onclick: () => branchAction('/api/fetch', {}, 'Liste des branches actualisée') }, busyLabel('Actualiser'));
    const behind = b.behind ? h('div', { class: 'note' },
      `Ton dossier a ${b.behind} enregistrement${b.behind > 1 ? 's' : ''} de retard sur GitHub pour ${b.base}. `,
      b.onBase ? h('button', { class: 'primary', disabled: branchBusy, onclick: () => branchAction('/api/update', {}, 'Dossier mis à jour') }, busyLabel('Mettre à jour ce dossier'))
        : `Reviens sur ${b.base} pour le mettre à jour.`) : null;
    // Rien en attente : une seule ligne, pour pouvoir vérifier après le passage d'un fil cloud.
    if (!list.length && !pending && b.onBase) {
      return h('section', { class: `panel branches${behind ? '' : ' quiet'}` }, h('div', { class: 'branches-head' },
        h('p', { class: 'muted' }, 'Fils cloud : aucune branche en attente.'), refreshButton), behind);
    }
    const dateOf = (d) => { const t = new Date(d); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); };
    const github = b.github === 'prêt' ? null : h('p', { class: 'muted' },
      b.github === 'absent' ? 'Pour voir l\'état des PR et les fusionner d\'ici, installe l\'outil GitHub : dans un terminal, winget install --id GitHub.cli, puis gh auth login. '
        : 'L\'outil GitHub est installé mais pas connecté : dans un terminal, lance gh auth login. ',
      h('button', { class: 'link', disabled: branchBusy, onclick: () => branchAction('/api/github', {}, 'Outil GitHub vérifié') }, 'Vérifier de nouveau'));
    const mine = list.filter((br) => br.step?.you).length;
    // GitHub n'a pas lancé les vérifications : dit une fois pour tout le panneau, avec ce qu'on peut faire en attendant.
    const idle = list.filter((br) => br.pr?.checks === 'non démarrées');
    const notStarted = idle.length ? h('div', { class: 'note' },
      h('p', null, idle.some((br) => br.pr.cause === 'compte')
        ? `GitHub n'a pas lancé les vérifications de ${idle.length > 1 ? `${idle.length} PR` : 'cette PR'} : ton compte GitHub signale un paiement en échec ou un plafond de dépense atteint pour GitHub Actions. Les branches ne sont pas en cause. `
        : `GitHub n'a pas lancé les vérifications de ${idle.length > 1 ? `${idle.length} PR` : 'cette PR'}. Les branches ne sont pas en cause. `,
      h('a', { href: 'https://github.com/settings/billing', target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir la facturation GitHub')),
      h('p', null, 'En attendant, pour une branche à fusionner, le tableau de bord passe les mêmes contrôles sur cet ordinateur, puis te laisse fusionner. Ton dossier ne change pas : la branche est sortie dans un dossier temporaire.')) : null;

    // Ce que disent les vérifications d'une PR quand elles ne sont pas vertes, et le résultat des contrôles passés ici.
    function checksNote(pr) {
      if (!pr) return null;
      const names = (items) => items.map((x) => x.label).join(', ');
      const local = pr.local ? h('p', { class: pr.local.ok ? 'muted' : 'problem' },
        `Contrôles passés sur cet ordinateur à ${new Date(pr.local.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} : ${pr.local.passed} réussi${pr.local.passed > 1 ? 's' : ''}`,
        pr.local.blocking.length ? `, en échec : ${pr.local.blocking.map((x) => `${x.label} (${x.summary})`).join(' ; ')}` : '',
        pr.local.blocking.length && pr.local.ok ? ' — signalé sans bloquer, car la porte de qualité du projet est en mode avertissement' : '',
        pr.local.warnings.length ? `, avertissement${pr.local.warnings.length > 1 ? 's' : ''} : ${names(pr.local.warnings)}` : '',
        pr.local.idle ? `, ${pr.local.idle} sans objet pour cette branche` : '',
        pr.local.missing.length ? `. Non passé${pr.local.missing.length > 1 ? 's' : ''} ici, faute d'outil sur cet ordinateur : ${pr.local.missing.map((x) => `${x.label} (${x.summary})`).join(' ; ')}` : '', '.') : null;
      // Ce que chaque contrôle en échec ou en avertissement a écrit : c'est là que se lit le problème.
      const told = pr.local ? [...pr.local.blocking, ...pr.local.warnings].filter((x) => x.details) : [];
      const more = told.length ? h('details', { class: 'more' }, h('summary', null, 'Voir ce que disent les contrôles'),
        told.map((x) => h('div', null, h('p', null, h('b', null, x.label), ` — ${x.summary}`), h('pre', { class: 'check-output' }, x.details)))) : null;
      const ran = pr.checks === 'en échec' ? pr.failed.filter((f) => !f.notStarted) : [];
      const onGithub = ran.length ? h('div', { class: 'note' }, h('p', null, 'A échoué sur GitHub : ',
        ran.flatMap((f, i) => [i ? ', ' : '', f.url ? h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer' }, f.name) : f.name]),
        '. Relance le fil pour qu\'il corrige, ou ouvre le détail.')) : null;
      return [onGithub, local, more];
    }

    function actions(br) {
      const open = h('button', { disabled: branchBusy, onclick: () => branchAction('/api/checkout', { branch: br.name }, `Branche ${br.name} ouverte`) }, 'Ouvrir cette branche');
      const relaunch = (label, primary) => h('button', { class: primary ? 'primary' : null, disabled: branchBusy, onclick: () => nudge(br.name) }, busyLabel(label));
      const key = br.step?.key;
      if (br.current && pending) return [h('button', { class: 'primary', disabled: branchBusy, onclick: () => sendAndNudge(br.name) }, busyLabel('Envoyer et relancer le fil'))];
      if (key === 'approuver' || key === 'essayer') return br.current ? [h('span', { class: 'muted' }, key === 'approuver' ? 'Lis la spec dans la ligne ci-dessous et approuve-la.' : 'Essaie le résultat, coche les critères dans la spec ci-dessous, puis marque-la terminée.')] : [open];
      if (key === 'coder') return [relaunch('Relancer le fil', true), br.current ? null : open];
      if (key === 'en-cours') return [relaunch('Relancer le fil', false)];
      if (key === 'fusionner') {
        if (!(br.pr && b.github === 'prêt')) return [b.pulls ? h('a', { class: 'button-link', href: b.pulls, target: '_blank', rel: 'noopener noreferrer' }, 'Fusionner sur GitHub') : h('span', { class: 'muted' }, 'Fusionne sa PR sur GitHub.')];
        const doMerge = async () => { const r = await branchAction('/api/merge', { branch: br.name }, 'PR fusionnée'); if (r?.ok) await branchAction('/api/fetch', {}, null); };
        const merge = h('button', { class: 'primary', disabled: branchBusy, onclick: doMerge }, busyLabel('Fusionner la PR'));
        const verify = (label, primary) => h('button', { class: primary ? 'primary' : null, disabled: branchBusy, onclick: () => branchAction('/api/verify', { branch: br.name }, 'Vérifiée sur cet ordinateur') }, busyLabel(label));
        // Un contrôle a tourné sur GitHub et refuse : la fusion ne se fait pas d'ici.
        if (br.pr.checks === 'en échec') return [h('a', { class: 'button-link', href: br.pr.url, target: '_blank', rel: 'noopener noreferrer' }, 'Voir la PR sur GitHub')];
        // GitHub n'a rien lancé : les mêmes contrôles passent ici, puis la fusion s'ouvre.
        if (br.pr.checks === 'non démarrées') {
          if (!br.pr.local?.ok) return [verify(br.pr.local ? 'Vérifier de nouveau' : 'Vérifier sur cet ordinateur', true)];
          // Porte en mode avertissement : un problème bloquant est signalé sans bloquer. La fusion reste possible, mais plus mise en avant.
          return br.pr.local.blocking.length ? [h('button', { disabled: branchBusy, onclick: doMerge }, busyLabel('Fusionner quand même'))] : [merge];
        }
        return [merge];
      }
      return [br.current ? null : open];
    }

    return h('section', { class: 'panel branches' },
      h('div', { class: 'branches-head' },
        h('h2', null, 'Fils cloud', mine ? h('span', { class: 'pill warn' }, `${mine} à toi`) : null),
        refreshButton),
      h('p', { class: 'muted' }, 'Chaque fil travaille sur sa branche. Cette liste dit où en est chacun et ce qui t\'attend.'),
      h('p', { class: 'branch-here' }, 'Branche ouverte sur cet ordinateur : ', h('b', null, b.current ?? 'aucune'), b.onBase ? ' (la branche principale)' : null,
        !b.onBase && b.base ? [' ', h('button', { class: 'link', disabled: branchBusy, onclick: () => branchAction('/api/checkout', { branch: b.base }, `Retour sur ${b.base}`) }, `Revenir sur ${b.base}`)] : null),
      behind,
      notStarted,
      pending && b.onBase ? h('div', { class: 'note' }, 'Des approbations ou des statuts de specs sont modifiés sur la branche principale : ils partiront avec ton prochain envoi habituel.') : null,
      pending && !b.onBase && !list.some((br) => br.current) ? h('div', { class: 'note' }, 'Des changements de cette branche ne sont pas encore envoyés. ',
        h('button', { class: 'primary', disabled: branchBusy, onclick: () => branchAction('/api/send', {}, 'Envoyé') }, busyLabel('Envoyer'))) : null,
      nudgeHelp ? h('div', { class: 'note' },
        h('p', null, nudgeHelp.why),
        h('pre', { class: 'copy-text' }, nudgeHelp.text),
        h('div', { class: 'actions' },
          h('button', { onclick: async () => { try { await navigator.clipboard.writeText(nudgeHelp.text); toast('Message copié'); } catch { toast('Sélectionne le texte et copie-le', true); } } }, 'Copier le message'),
          nudgeHelp.thread ? h('a', { class: 'button-link', href: nudgeHelp.thread, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir le fil') : null,
          h('button', { class: 'link', onclick: () => { nudgeHelp = null; render(); } }, 'Fermer'))) : null,
      list.length ? h('ul', { class: 'branch-list' }, list.map((br) => h('li', { class: br.current ? 'current' : null },
        h('div', { class: 'branch-id' },
          h('b', null, br.name),
          h('span', { class: `pill ${br.step?.you ? 'warn' : 'neutral'}` }, br.step?.you ? `à toi : ${br.step.label}` : br.step?.label ?? ''),
          br.current ? h('span', { class: 'pill good' }, 'ouverte') : null,
          br.pr ? h('a', { href: br.pr.url, target: '_blank', rel: 'noopener noreferrer' }, `PR #${br.pr.number}`) : null,
          br.pr && br.pr.checks !== 'aucune' ? h('span', { class: `pill ${br.pr.checks === 'réussies' ? 'good' : br.pr.checks === 'en échec' ? 'bad' : br.pr.checks === 'non démarrées' ? 'warn' : 'neutral'}` },
            br.pr.checks === 'non démarrées' ? 'vérifications non lancées par GitHub' : `vérifications ${br.pr.checks}`) : null,
          br.pr?.local ? h('span', { class: `pill ${!br.pr.local.ok ? 'bad' : br.pr.local.blocking.length ? 'warn' : 'good'}` },
            !br.pr.local.ok ? 'en échec sur cet ordinateur' : br.pr.local.blocking.length ? 'vérifiée ici : un problème signalé' : 'vérifiée sur cet ordinateur') : null,
          br.thread ? h('a', { href: br.thread, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir le fil') : null,
          h('span', { class: 'muted' }, dateOf(br.date))),
        h('div', { class: 'branch-body' },
          br.specs.length ? h('ul', { class: 'branch-specs' }, br.specs.map((sp) => h('li', null, h('span', { class: `pill st-${slug(sp.statut)}` }, sp.statut), ' ', h('b', null, sp.id), ` ${sp.titre ?? ''}`))) : null,
          br.step?.text ? h('p', { class: 'muted' }, br.current && pending ? 'Ton approbation est prête : envoie-la pour que le fil continue.' : br.step.text) : null,
          checksNote(br.pr)),
        h('div', { class: 'actions' }, actions(br)))))
        : h('p', { class: 'muted' }, 'Aucune branche distante ne porte de spec pour l\'instant. Clique sur Actualiser après le passage d\'un fil.'),
      github);
  }

  /** La feuille de route écrite par /vision : ce qui est lancé, et la prochaine fonctionnalité avec sa commande. */
  let roadmapOpen = false;
  function viewRoadmap() {
    const items = roadmapItems();
    if (!items.length) return null;
    const pendingRoadmap = !state.roadmap.length ? branches?.roadmapPreview?.branch : null;   // écrite par un fil, pas encore fusionnée
    const next = pendingRoadmap ? null : nextFeature();
    const launched = items.filter((f) => f.spec).length;
    const copy = async (cmd, el) => {
      try { await navigator.clipboard.writeText(cmd); toast('Commande copiée : colle-la dans Claude Code'); } catch {
        const range = document.createRange(); range.selectNodeContents(el);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
        toast('Commande sélectionnée : copie-la avec Ctrl+C');
      }
    };
    const command = (f) => { const text = `${cmd('spec')} ${f.id}`; const code = h('code', null, text); return h('div', { class: 'command' }, code, h('button', { onclick: () => copy(text, code) }, 'Copier')); };
    const status = (f) => (!f.spec ? h('span', { class: 'pill later' }, 'à lancer')
      : f.branch ? h('span', { class: `pill st-${slug(f.statut)}`, title: `Sur la branche ${f.branch}, pas encore fusionnée` }, `${f.spec} · ${f.statut} · dans un fil`)
        : f.statut ? h('button', { class: `pill st-${slug(f.statut)}`, title: `Ouvrir ${f.spec}`, onclick: () => openSpec(f.spec, true) }, `${f.spec} · ${f.statut}`) : h('span', { class: 'pill neutral' }, f.spec));
    const row = (f) => h('li', { class: `feature${f === next ? ' next' : ''}` },
      h('div', { class: 'step-title' }, h('span', null, h('b', null, `${f.id}  ${f.titre}`), f.texte ? ` ${f.texte}` : ''), status(f)),
      f === next ? h('div', { class: 'feature-go' }, h('span', { class: 'muted' }, 'Prochaine fonctionnalité. Dans Claude Code :'), command(f)) : null);
    return h('section', { class: 'panel roadmap' },
      h('div', { class: 'step-title' }, h('h2', null, 'Feuille de route'),
        h('button', { class: 'link', 'aria-expanded': roadmapOpen ? 'true' : 'false', onclick: () => { roadmapOpen = !roadmapOpen; render(); } }, roadmapOpen ? 'Réduire' : `Afficher les ${items.length} fonctionnalités`)),
      h('p', { class: 'muted' }, `${launched} sur ${items.length} ${launched > 1 ? 'lancées' : 'lancée'}. Cette liste de travail vient de /vision et peut changer ; seule une spec approuvée engage l'agent.`),
      pendingRoadmap ? h('p', { class: 'note' }, `Cette feuille de route a été écrite par un fil, sur la branche ${pendingRoadmap}. Elle n'est pas encore fusionnée : fusionne sa PR (panneau « Fils cloud »), puis mets ton dossier à jour, avant de lancer la première fonctionnalité.`) : null,
      h('ol', { class: 'features' }, (roadmapOpen || pendingRoadmap ? items : next ? [next] : []).map(row)),
      !next && !roadmapOpen && !pendingRoadmap ? h('p', null, 'Toutes les fonctionnalités de la liste sont lancées. Pour la prolonger, relance /vision dans Claude Code.') : null);
  }

  /** Ce qui attend l'humain en ce moment, toutes specs confondues. Une ligne apparaît quand l'étape arrive, et disparaît une fois faite. */
  function viewTodo() {
    if (!state.specs.length && !state.integrity.length) return null;
    const rows = [];
    const n = state.integrity.length;
    if (n) rows.push(h('li', null, h('button', { class: 'todo-item', onclick: () => { tab = 'gouvernance'; render(); $('view').focus(); } },
      h('span', { class: 'mark', 'aria-hidden': 'true' }), h('span', null, h('b', null, 'Gouvernance'), ` ${n} fichier${n > 1 ? 's protégés modifiés' : ' protégé modifié'} à relire et valider`), h('span', { class: 'go' }, 'Ouvrir'))));
    const mine = state.specs.filter(turn).sort((x, y) => urgency(x) - urgency(y) || num(x) - num(y));
    const cap = mine.length > 6 ? 5 : 6;
    for (const s of mine.slice(0, cap)) {
      rows.push(h('li', null, h('button', { class: 'todo-item', onclick: () => openSpec(s.id, true) },
        h('span', { class: 'mark', 'aria-hidden': 'true' }), h('span', null, h('b', null, `${s.id}  ${s.titre}`), ` ${lower(turn(s).title)}`), h('span', { class: 'go' }, 'Ouvrir'))));
    }
    if (mine.length > cap) rows.push(h('li', null, h('button', { class: 'link', onclick: () => setFilters({ todo: true, q: '', statuts: [] }) }, `et ${mine.length - cap} autres : les afficher`)));
    if (rows.length) return h('section', { class: 'panel todo' }, h('h2', null, 'À toi de jouer'), h('ol', { class: 'todo-list' }, rows));
    const busy = state.specs.find((s) => steps(s).some((st) => st.state === 'agent'));
    return h('section', { class: 'panel todo calm' }, h('h2', null, 'Rien n\'attend ton action'),
      h('p', { class: 'muted' }, busy ? `L'agent implémente ${busy.id} : ${busy.tasksDone} sur ${busy.tasksTotal} tâche${busy.tasksTotal > 1 ? 's' : ''}. Ta prochaine étape apparaîtra ici.`
        : `${nextStepHint()} `,
      h('button', { class: 'link', onclick: () => openGuide() }, 'Voir le guide')));
  }

  /* Guide : les explications, rangées par situation. Le texte est dans guide.js. */
  let guidePath = sessionStorage.getItem('guide');
  function openGuide(path) { if (path) guidePath = path; tab = 'guide'; render(); scrollTo(0, 0); $('view').focus(); }
  async function goSpec(id) { tab = 'specs'; await openSpec(id, true); }
  function viewGuide() {
    const stacks = state.stacks.map((s) => s.name).join(', ');
    const paths = window.GUIDE({ game: /game/.test(state.project.type ?? '') || /godot|unity|roblox/.test(stacks), minScore: state.minScore ?? 70, diffLines: state.diffLines ?? 400, stacks, next: nextFeature()?.id ?? 'F1' });
    // Sans spec ni vision écrite, on commence par l'idée ; sinon par la fonctionnalité.
    const start = !state.specs.length && !state.archived && !state.domainDocs && !state.roadmap.length ? 'idee' : 'fonction';
    const path = paths.find((p) => p.id === guidePath) ?? paths.find((p) => p.id === start);
    const choose = (id) => { guidePath = id; sessionStorage.setItem('guide', id); render(); };
    const copy = async (cmd, el) => {
      try { await navigator.clipboard.writeText(cmd); toast('Copié : colle-le dans Claude Code'); } catch {
        const range = document.createRange(); range.selectNodeContents(el);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
        toast('Texte sélectionné : copie-le avec Ctrl+C');
      }
    };
    // Les specs du projet, rangées à l'étape du guide où elles se trouvent.
    const here = {};
    for (const s of state.specs) {
      const st = steps(s).find((x) => x.state === 'now' || x.state === 'agent');
      if (st) (here[st.key === 'agent' ? 'implementer' : st.key] ??= []).push(s);
    }
    const stepView = (st, i) => {
      const code = st.command ? h('code', null, st.command) : null;
      const live = st.key && here[st.key];
      return h('li', { class: 'gstep' },
        h('span', { class: 'num', 'aria-hidden': 'true' }, String(i + 1)),
        h('div', { class: 'gstep-body' },
          h('div', { class: 'step-title' }, h('h3', null, st.title), h('span', { class: 'pill neutral' }, st.where)),
          h('p', null, st.you),
          code && h('div', { class: `command${st.copy ? '' : ' shown'}` }, code, st.copy ? h('button', { onclick: () => copy(st.command, code) }, st.copyLabel ?? 'Copier') : null),
          st.then && h('p', { class: 'muted' }, st.then),
          st.next && h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => choose(st.next) }, 'Voir comment créer une fonctionnalité')),
          st.key === 'roadmap' && state.roadmap.length ? h('p', { class: 'live' }, h('b', null, 'Chez toi en ce moment : '), `${state.roadmap.length} fonctionnalités, dont ${state.roadmap.filter((f) => f.spec).length} lancées. `, h('button', { class: 'link', onclick: () => { roadmapOpen = true; tab = 'specs'; render(); scrollTo(0, 0); } }, 'Voir la feuille de route')) : null,
          live && h('p', { class: 'live' }, h('b', null, 'Chez toi en ce moment : '), live.slice(0, 6).map((s) => h('button', { class: 'link', title: s.titre, onclick: () => goSpec(s.id) }, s.id)), live.length > 6 ? ` et ${live.length - 6} autres` : null)));
    };
    return [
      head('Guide', 'Comment demander un travail à l\'agent, de l\'idée à la fonctionnalité livrée'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Ta situation' }, paths.map((p) => h('button', { 'aria-pressed': p.id === path.id ? 'true' : 'false', onclick: () => choose(p.id) }, p.label))),
      h('section', { class: 'panel guide' },
        h('h2', null, path.title),
        path.intro.map((t) => h('p', { class: 'lead' }, t)),
        path.steps && h('ol', { class: 'gsteps' }, path.steps.map(stepView)),
        path.examples && h('ul', { class: 'examples' }, path.examples.map((e) => h('li', null,
          h('span', { class: `pill ${e.tone}` }, e.verdict), h('p', { class: 'quote' }, `« ${e.text} »`),
          h('p', { class: 'muted' }, e.why, e.next ? [' ', h('button', { class: 'link', onclick: () => choose(e.next) }, 'Ouvrir')] : null)))),
        path.split && h('div', { class: 'split' }, [path.split.yours, path.split.agent].map((col) => h('div', null, h('h3', null, col.title), h('ul', null, col.items.map((t) => h('li', null, t)))))),
        path.glossary && h('div', null, h('h3', null, 'Les mots du tableau de bord'), h('dl', { class: 'glossary' }, path.glossary.flatMap(([term, def]) => [h('dt', null, term), h('dd', null, def)])))),
    ];
  }

  const lastStep = new Map();
  /** Le parcours de la spec ouverte : étapes faites, étape à faire maintenant avec son action, étapes à venir. */
  function viewSteps(d) {
    const list = steps(d);
    if (!list.length) return h('p', { class: 'note' }, 'Spec abandonnée : plus rien à faire.');
    const now = list.find((st) => st.state === 'now' || st.state === 'agent');
    const fresh = lastStep.has(d.id) && lastStep.get(d.id) !== (now?.key ?? 'fin');
    lastStep.set(d.id, now?.key ?? 'fin');
    const closed = d.archived || ['terminée', 'abandonnée'].includes(d.statut);
    const copy = async (cmd, el) => {
      try { await navigator.clipboard.writeText(cmd); toast('Commande copiée : colle-la dans Claude Code'); } catch {
        // Presse-papiers refusé par le navigateur : la commande est sélectionnée, prête pour Ctrl+C.
        const range = document.createRange(); range.selectNodeContents(el);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
        toast('Commande sélectionnée : copie-la avec Ctrl+C');
      }
    };
    const tick = (c, done) => act(async () => { await api('/api/criterion', { id: d.id, ca: c.ca, done }); await refresh(); await openSpec(d.id); });
    const action = (st) => {
      if (st.key === 'approuver') return h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => approve(d) }, d.statut === 'brouillon' ? 'Approuver cette spec' : 'Réapprouver le contrat modifié'));
      if (st.command) { const code = h('code', null, st.command); return h('div', { class: 'command' }, code, h('button', { onclick: () => copy(st.command, code) }, 'Copier')); }
      if (st.key === 'clore' && d.statut === 'en revue') return h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => setStatus(d, 'terminée') }, 'Marquer comme terminée'));
      return null;
    };
    const checklist = (st) => st.key === 'manuel' && !closed && (st.state === 'now' || st.state === 'done') ? h('ul', { class: 'manual' }, (d.manualCriteria ?? []).map((c) => h('li', null,
      h('label', null, h('input', { type: 'checkbox', checked: c.done, onchange: (e) => tick(c, e.target.checked) }), h('span', null, h('b', null, c.ca), ` ${c.text}`))))) : null;
    const label = { done: ['good', 'fait'], now: ['warn', 'à toi'], agent: ['agent', 'agent'], later: ['later', 'ensuite'] };
    return h('div', null, h('h3', { class: 'with-link' }, 'Tes étapes', h('button', { class: 'link', onclick: () => openGuide('fonction') }, 'Comprendre ces étapes')),
      h('ol', { class: 'steps' }, list.map((st) => h('li', { class: `step ${st.state}${fresh && st === now ? ' fresh' : ''}`, 'aria-current': st.state === 'now' ? 'step' : null },
        h('span', { class: 'mark', 'aria-hidden': 'true' }),
        h('div', { class: 'step-body' },
          h('div', { class: 'step-title' }, h('b', null, st.state === 'done' ? st.doneTitle : st.title), h('span', { class: `pill ${label[st.state][0]}` }, label[st.state][1])),
          (st.state === 'now' || st.state === 'agent') && h('p', null, st.help),
          st.state === 'now' && action(st), checklist(st))))));
  }

  function viewSpecDetail() {
    const d = detail; const a = d.approval;
    const actions = [];
    if (d.statut === 'approuvée') actions.push(h('button', { onclick: () => setStatus(d, 'brouillon') }, 'Renvoyer en brouillon'));
    if (!d.archived && !['terminée', 'abandonnée'].includes(d.statut)) actions.push(h('button', { class: 'danger', onclick: () => setStatus(d, 'abandonnée') }, 'Abandonner'));
    const t = d.trace;
    return h('section', { class: 'panel' },
      h('div', { class: 'detail' },
        h('div', null, markdown(d.text, { contractLimit: true })),
        h('aside', { class: 'side' },
          viewSteps(d), actions.length ? h('div', { class: 'actions' }, actions) : null,
          h('dl', { class: 'facts' },
            h('dt', null, 'Statut'), h('dd', null, pill(d.statut), d.archived ? [' ', h('span', { class: 'pill neutral' }, 'archivée')] : null),
            h('dt', null, 'Approbation'), h('dd', null, h('span', { class: `pill ${{ valide: 'good', modifiée: 'bad', aucune: d.statut === 'brouillon' ? 'neutral' : 'bad' }[a.state]}` }, { valide: 'valide', modifiée: 'à refaire', aucune: 'aucune' }[a.state]), ' ', a.state === 'valide' ? approvalText(a) : ''),
            h('dt', null, 'Tâches'), h('dd', null, `${d.tasksDone} sur ${d.tasksTotal}`),
            h('dt', null, 'Critères'), h('dd', null, `${d.criteria}${d.manual ? `, dont ${d.manual} à vérifier à la main` : ''}`),
            h('dt', null, 'Revue'), h('dd', null, d.review ? [h('span', { class: `pill ${d.review.verdict === 'REFUSÉ' || d.review.bloquants ? 'bad' : d.review.verdict === 'OK' ? 'good' : 'warn'}` }, d.review.verdict), ` ${d.review.score}/100${d.review.bloquants ? `, ${d.review.bloquants} point(s) bloquant(s)` : ''}`] : 'pas encore faite')),
          t.tasks.some((x) => x.calls) ? h('div', null, h('h3', null, 'Travail de l\'agent'),
            h('table', null, h('thead', null, h('tr', null, h('th', null, 'Tâche'), h('th', { class: 'n' }, 'Appels'), h('th', { class: 'n' }, 'Échecs'), h('th', { class: 'n' }, 'Garde-fous'), h('th', { class: 'n' }, 'Rappels'))),
              h('tbody', null, t.tasks.map((x) => h('tr', null, h('td', null, x.task, x.title ? ` — ${x.title}` : ''), h('td', { class: 'n' }, x.calls), h('td', { class: 'n' }, x.failures), h('td', { class: 'n' }, x.guards), h('td', { class: 'n' }, x.reminders)))))) : null,
          t.guards.length ? h('div', null, h('h3', null, 'Actions à risque interceptées'), guardList(t.guards)) : null)));
  }

  const guardList = (guards) => h('table', null, h('tbody', null, guards.map((g) => h('tr', null,
    h('td', null, day(g.t)), h('td', null, h('span', { class: `pill ${g.decision === 'deny' ? 'bad' : 'warn'}` }, g.decision === 'deny' ? 'refusée' : 'soumise à toi')),
    h('td', null, h('code', null, g.target), h('div', { class: 'muted' }, g.reason.replace(/^Bloqué : /, '').slice(0, 220)))))));

  function viewSignals() {
    const c = state.checks;
    const run = h('button', { class: 'primary', disabled: state.checksRunning, onclick: runChecks }, state.checksRunning ? 'Contrôles en cours…' : 'Lancer les contrôles');
    if (!c) return [head('Signaux', 'Les contrôles n\'ont pas encore été lancés sur ce poste.', run)];
    const order = { échec: 0, avertissement: 1, ok: 2, ignoré: 3 };
    const list = [...c.results].sort((x, y) => order[x.state] - order[y.state]);
    return [
      head('Signaux', `Dernier passage : ${day(c.t)}. ${c.blocking} bloquant${c.blocking > 1 ? 's' : ''}, ${c.warnings} avertissement${c.warnings > 1 ? 's' : ''}. Mode ${state.mode === 'enforce' ? 'bloquant' : 'avertissement'}.`, run),
      h('section', { class: 'panel' }, h('div', { class: 'signals' }, list.map((r) => h('div', { class: 'signal' },
        h('i', { class: `lamp ${r.state}`, title: r.state }), h('b', null, r.label), h('span', { class: r.state === 'ignoré' ? 'muted' : null }, r.summary),
        r.details && r.state !== 'ok' ? h('pre', null, r.details) : null)))),
    ];
  }

  function viewActivity() {
    return [
      head('Activité', 'Les actions à risque que les garde-fous ont refusées ou t\'ont soumises, les plus récentes d\'abord.'),
      h('section', { class: 'panel' }, state.guards.length ? guardList(state.guards) : h('p', { class: 'empty' }, 'Aucune action à risque interceptée pour l\'instant.')),
    ];
  }

  function viewMap() {
    if (!map) { act(async () => { map = await api('/api/map'); render(); }); return [head('Carte', 'Lecture du code…')]; }
    if (!map.length) return [head('Carte', 'Aucune pile initialisée.')];
    return [head('Carte', 'Comment le code est rangé, et qui dépend de qui.'), ...map.map((s) => {
      const max = Math.max(1, ...s.top.map((x) => x.n));
      const names = s.declared.length ? s.declared.map((l) => l.name) : Object.keys(s.layers);
      const extra = Object.keys(s.layers).filter((n) => !names.includes(n));
      return h('section', { class: 'panel' },
        h('h2', null, `${s.name} — ${s.files} fichier${s.files > 1 ? 's' : ''}`),
        h('div', { class: 'layers' }, [...names, ...extra].map((n) => {
          const def = s.declared.find((l) => l.name === n);
          return h('div', { class: 'layer' }, h('b', null, n), h('span', { class: 'muted' }, def ? def.description : ''), h('span', null, `${s.layers[n] || 0} fichier${(s.layers[n] || 0) > 1 ? 's' : ''}`));
        })),
        !s.declared.length && h('p', { class: 'muted' }, 'Aucune couche n\'est déclarée pour cette pile : seuls les cycles et le couplage sont vérifiés.'),
        s.links.length ? h('div', null, h('h3', null, 'Dépendances entre couches'), h('table', null, h('tbody', null, s.links.map((l) => h('tr', null,
          h('td', null, `${l.from} dépend de ${l.to}`), h('td', { class: 'n' }, `${l.n} import${l.n > 1 ? 's' : ''}`), h('td', null, l.allowed ? 'autorisé' : h('b', null, 'interdit'))))))) : null,
        s.top.length ? h('div', null, h('h3', null, 'Fichiers qui dépendent du plus grand nombre d\'autres'), s.top.map((x) => h('div', { class: 'bar' }, h('span', null, x.file), h('i', { style: null, 'data-w': x.n / max }), h('span', null, x.n)))) : null);
    })];
  }

  function viewGovernance() {
    const files = state.integrity;
    const openDiff = (f) => act(async () => { diff = await api(`/api/diff?file=${encodeURIComponent(f)}`); viewed.add(`${f}:${diff.hash}`); proposal = null; render(); });
    const unread = files.filter((f) => !viewed.has(`${f.file}:${f.hash}`)).length;
    const openProposal = (f) => act(async () => { proposal = await api(`/api/proposal?file=${encodeURIComponent(f)}`); diff = null; render(); });
    const diffEl = diff && h('pre', { class: 'diff' }, diff.text.split('\n').map((l) => h('span', { class: /^\+(?!\+\+)/.test(l) ? 'add' : /^-(?!--)/.test(l) ? 'del' : null }, `${l}\n`)));
    return [
      head('Gouvernance', 'Les règles, hooks, skills et réglages que l\'agent n\'a pas le droit de modifier.'),
      h('section', { class: 'panel' },
        h('h2', null, files.length ? `${files.length} fichier${files.length > 1 ? 's' : ''} modifié${files.length > 1 ? 's' : ''} depuis ta dernière validation` : 'Aucun changement en attente'),
        files.length ? h('p', { class: 'note' }, 'Ouvre chaque fichier pour voir ce qui a changé. Valide seulement si tu es à l\'origine de ces changements ou si tu les as compris.') : h('p', { class: 'muted' }, 'Tous les fichiers de gouvernance correspondent à ce que tu as validé.'),
        files.length ? h('div', { class: 'files' }, files.map((f) => h('button', { 'aria-pressed': diff && diff.file === f.file ? 'true' : 'false', onclick: () => openDiff(f.file) }, h('span', null, f.change), h('span', null, f.file)))) : null,
        diffEl,
        files.length ? h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: unread > 0, onclick: () => relock(files) },
          unread ? `Ouvre encore ${unread} fichier${unread > 1 ? 's' : ''} avant de valider` : files.length > 1 ? `J'ai relu ces ${files.length} fichiers, valider` : 'J\'ai relu ce fichier, valider')) : null),
      h('section', { class: 'panel' },
        h('h2', null, 'Propositions de l\'agent'),
        state.proposals.length ? h('div', { class: 'files' }, state.proposals.map((f) => h('button', { 'aria-pressed': proposal && proposal.file === f ? 'true' : 'false', onclick: () => openProposal(f) }, f)))
          : h('p', { class: 'muted' }, 'Quand l\'agent pense qu\'une règle est fausse ou manque, il l\'écrit ici au lieu de la modifier. Rien pour l\'instant.'),
        proposal && markdown(proposal.text)),
    ];
  }

  function viewSettings() {
    if (!settings) { act(async () => { settings = await api('/api/settings'); render(); }); return [head('Réglages', 'Lecture de la configuration…')]; }
    const field = (s) => {
      const id = `f-${s.path}`;
      const change = (v) => { if (v === s.value) delete pending[s.path]; else pending[s.path] = v; render(); };
      const current = s.path in pending ? pending[s.path] : s.value;
      let input;
      if (s.type === 'select') input = h('select', { id, onchange: (e) => change(e.target.value) }, s.options.map((o) => h('option', { value: o, selected: o === current }, o)));
      else if (s.type === 'boolean') input = h('select', { id, onchange: (e) => change(e.target.value === 'oui') }, ['oui', 'non'].map((o) => h('option', { value: o, selected: (o === 'oui') === Boolean(current) }, o === 'oui' ? 'activé' : 'désactivé')));
      else if (s.type === 'number') input = h('input', { id, type: 'number', min: s.min, max: s.max, step: s.step, value: current, onchange: (e) => change(Number(e.target.value)) });
      else input = h('input', { id, type: 'text', value: current, onchange: (e) => change(e.target.value.trim()) });
      return h('div', { class: `field${s.path in pending ? ' changed' : ''}` }, h('label', { for: id }, s.label), input, h('small', null, s.help || ''));
    };
    const n = Object.keys(pending).length;
    return [
      head('Réglages', 'Chaque changement régénère les réglages de Claude Code. Redémarre Claude Code ensuite pour qu\'il les prenne en compte.',
        h('button', { class: 'primary', disabled: !n, onclick: saveSettings }, n ? `Enregistrer ${n} changement${n > 1 ? 's' : ''}` : 'Aucun changement')),
      h('section', { class: 'panel' }, h('h2', null, 'Fonctionnement'), h('div', { class: 'form' }, settings.filter((s) => !s.group).map(field))),
      h('section', { class: 'panel' }, h('h2', null, 'Niveau de chaque contrôle'),
        h('p', { class: 'muted' }, 'error : bloque en mode bloquant. warn : signale sans bloquer. off : coupé.'), h('div', { class: 'form' }, settings.filter((s) => s.group === 'checks').map(field))),
    ];
  }

  /* ------------------------------------------------------------ actions */
  async function openSpec(id, reveal = false) {
    selected = id; await act(async () => { detail = await api(`/api/spec?id=${encodeURIComponent(id)}`); }); render();
    if (reveal) document.querySelector('.detail')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  async function approve(d) {
    const r = await act(() => api('/api/approve', { id: d.id, hash: d.hash }), `${d.id} approuvée`);
    await refresh(); if (r) openSpec(d.id); else openSpec(d.id);
  }
  async function setStatus(d, statut) { await act(() => api('/api/status', { id: d.id, statut }), `${d.id} : ${statut}`); await refresh(); openSpec(d.id); }
  async function runChecks() { await act(() => api('/api/checks', {}), 'Contrôles lancés'); await refresh(); }
  async function relock(files) { const r = await act(() => api('/api/relock', { seen: files }), 'Fichiers de gouvernance validés'); if (r) diff = null; await refresh(); }
  async function saveSettings() {
    const r = await act(() => api('/api/settings', { changes: pending }), 'Réglages enregistrés. Redémarre Claude Code.');
    if (r) { pending = {}; settings = null; }
    await refresh();
  }

  /* ------------------------------------------------------------ boucle */
  function render() {
    if (!state) return;
    $('project-name').textContent = state.project.name || 'Projet';
    $('project-type').textContent = state.project.type || 'type non défini';
    const waiting = state.specs.filter(turn).length;
    const due = waiting + state.integrity.length;
    document.title = `${due ? `(${due}) ` : ''}${state.project.name || 'Projet'} — tableau de bord`;
    const red = state.checks ? state.checks.results.filter((r) => r.state === 'échec').length : 0;
    const badges = { specs: waiting && h('span', { class: 'badge' }, waiting), signaux: red && h('span', { class: 'badge rouge' }, red), gouvernance: state.integrity.length && h('span', { class: 'badge rouge' }, state.integrity.length) };
    $('tabs').replaceChildren(...TABS.map(([id, label]) => h('button', { 'aria-current': tab === id ? 'page' : null, onclick: () => { tab = id; render(); $('view').focus(); } }, label, badges[id] || null)));
    $('rail-foot').replaceChildren(
      h('span', null, `Porte de qualité : ${state.mode === 'enforce' ? 'bloquante' : 'avertissement'}`),
      h('span', null, `Approbation : ${state.approvalLevel}`),
      h('span', null, state.stacks.length ? `Piles : ${state.stacks.map((s) => s.name).join(', ')}` : 'Aucune pile initialisée'));
    const views = { specs: viewSpecs, signaux: viewSignals, activite: viewActivity, carte: viewMap, gouvernance: viewGovernance, reglages: viewSettings, guide: viewGuide };
    const focused = document.activeElement;
    const keep = focused && focused.id && $('view').contains(focused) ? { id: focused.id, start: focused.selectionStart, end: focused.selectionEnd } : null;
    $('view').replaceChildren(...views[tab]().flat().filter(Boolean));
    if (keep && $(keep.id)) { $(keep.id).focus(); try { $(keep.id).setSelectionRange(keep.start, keep.end); } catch { /* champ sans curseur */ } }
    for (const el of document.querySelectorAll('[data-w]')) el.style.width = `${Math.max(4, Number(el.dataset.w) * 100)}%`;
  }
  async function refresh(force = true) {
    try {
      const next = await api('/api/state');
      const json = JSON.stringify(next);
      const same = json === refresh.last && !force;
      const before = state && new Map(state.specs.map((s) => [s.id, turn(s)?.key ?? null]));
      refresh.last = json; state = next;
      if (same) return;
      // Une étape vient d'arriver pour l'humain pendant qu'il regardait ailleurs : on le lui dit.
      const arrived = before && !force ? state.specs.filter((s) => turn(s) && before.get(s.id) !== turn(s).key) : [];
      if (arrived.length) toast(`À toi : ${arrived[0].id}, ${lower(turn(arrived[0]).title)}${arrived.length > 1 ? ` (et ${arrived.length - 1} autre${arrived.length > 2 ? 's' : ''})` : ''}`);
      if (selected && detail && !detail.archived && arrived.some((s) => s.id === selected)) { try { detail = await api(`/api/spec?id=${encodeURIComponent(selected)}`); } catch { /* la spec a disparu */ } }
      await loadArchive();
      if (!branches || force) await loadBranches();
      if (selected && !detail?.archived && !universe().some((s) => s.id === selected)) { selected = null; detail = null; }
      const editing = tab === 'reglages' && (Object.keys(pending).length || document.activeElement?.closest?.('.form'));
      if (!editing) render();
    } catch { /* l'appairage a pris la main */ }
  }
  autoPair().then(() => { if (token) { $('app').hidden = false; refresh(); } else showPairing(); });
  setInterval(() => { if (token && document.visibilityState === 'visible') refresh(false); }, 8000);
})();
