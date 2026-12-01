// Tableau de bord — page du mode simple. Pensée pour quelqu'un qui demande son travail à Claude avec ses mots et ne
// lit pas le code : ce qui l'attend, ce que Claude a compris et où il en est, l'état des contrôles, ce qui est livré.
// Tout ce qui est affiché est calculé par le serveur (tools/dashboard-simple.mjs) ; ici, on ne fait que le montrer.
(() => {
  'use strict';
  const { $, h, day, toast, api, act, copy, markdown, modeChoice, modeNotice, followMode, unsentText, unsentFiles, sideText, sentText } = window.DASH;
  let view = null; let last = ''; let busy = null;
  let diff = null; const seen = new Set();          // fichiers de règles : celui qui est ouvert, ceux qui ont été regardés
  const unfolded = new Map();                       // sections dépliées ou repliées à la main, par identifiant
  let fullSpec = null; let settingsOpen = false; let fetched = false;
  let tell = null;                                  // accord envoyé, mais le fil n'a pas pu être prévenu d'ici : message à lui transmettre
  let commands = null; let typed = {};              // commande de tests : ce que dit le projet, ce qui est saisi et pas encore enregistré

  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const lamp = (state) => h('i', { class: `lamp s-${state}`, 'aria-hidden': 'true' });
  const external = (href, label, cls = 'button-link') => h('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer' }, label);
  const working = (label, key) => (busy === key ? 'Un instant…' : label);
  /** Un bloc repliable qui garde l'état choisi par la personne d'un rafraîchissement à l'autre. */
  function fold(id, summary, openByDefault, ...content) {
    const isOpen = unfolded.has(id) ? unfolded.get(id) : openByDefault;
    return h('details', { class: 'fold', open: isOpen, ontoggle: (e) => unfolded.set(id, e.currentTarget.open) }, h('summary', null, summary), h('div', { class: 'fold-body' }, content));
  }

  /* ------------------------------------------------------------ actions */
  async function run(key, fn, okMsg) {
    if (busy) return null;
    busy = key; render();
    const r = await act(fn, okMsg);
    busy = null;
    await refresh(true);
    return r;
  }
  const merge = (t) => run(`merge:${t.branch}`, async () => { const r = await api('/api/merge', { branch: t.branch }); await api('/api/fetch', {}).catch(() => null); return r; }, 'Fusionné. Claude clôt la demande à sa prochaine session.');
  const verify = (t) => run(`verify:${t.branch}`, () => api('/api/verify', { branch: t.branch }), 'Vérifié sur cet ordinateur');
  const update = () => run('update', () => api('/api/update', {}), 'Dossier mis à jour');
  const runChecks = () => run('checks', () => api('/api/checks', {}), 'Contrôles lancés : le résultat arrive dans un instant');
  const reload = () => run('fetch', () => api('/api/fetch', {}), null);
  const openDiff = (file) => act(async () => { diff = await api(`/api/diff?file=${encodeURIComponent(file)}`); seen.add(`${file}:${diff.hash}`); render(); });
  const validate = (files) => run('relock', async () => { const r = await api('/api/relock', { seen: files }); diff = null; return r; }, 'Règles validées');
  const tick = (c, done) => run(`tick:${c.spec}:${c.ca}`, () => api('/api/criterion', { id: c.spec, ca: c.ca, done }));
  /* L'accord de l'humain sur ce que Claude a compris. Il porte sur le texte affiché : si la spec a changé entre-temps,
     le serveur refuse. Pour une spec qui vit sur la branche d'un fil, un seul geste : le dossier s'ouvre sur cette
     branche, l'accord est enregistré et envoyé, le dossier revient où il était, et le fil est prévenu. */
  const goHome = (home) => (home ? api('/api/checkout', { branch: home }).catch((e) => toast(`Le dossier de cet ordinateur est resté sur la branche du fil : ${e.message}`, true)) : null);
  async function deliver(a, home) {
    await api('/api/send', {});
    if (home && home !== a.branch) await goHome(home);
    try {
      const r = await api('/api/nudge', { branch: a.branch });
      tell = null;
      toast(r.via === 'fil' ? 'Accord envoyé. Claude est prévenu : il commence.' : `Accord envoyé. Claude est prévenu sur la PR #${r.pr} : il commence.`);
    } catch (e) {
      tell = { titre: a.titre ?? null, why: e.message, text: e.data?.copy ?? null, thread: e.data?.thread ?? a.thread ?? null };
    }
  }
  async function during(key, fn) {
    if (busy) return;
    busy = key; render();
    try { await fn(); } catch (e) { toast(e.message, true); }
    busy = null;
    await refresh(true);
  }
  const agree = (a) => during(`accord:${a.id}`, async () => {
    if (a.local) { await api('/api/approve', { id: a.id, hash: a.hash }); toast('Accord enregistré. Dis-le à Claude dans ta conversation : il commence.'); return; }
    const home = view.home;
    await api('/api/checkout', { branch: a.branch });
    try { await api('/api/approve', { id: a.id, hash: a.hash }); } catch (e) { await goHome(home); throw e; }
    await deliver(a, home);
  });
  const sendSettings = () => during('reglages', async () => toast(sentText(await api('/api/send-settings', {}))));
  const sendAgreement = (t) => during('envoi', () => deliver({ branch: t.branch, thread: t.thread }, t.base));
  const fetchCommands = async () => (await api('/api/settings')).filter((s) => s.type === 'command');
  const loadCommands = () => act(async () => { commands = await fetchCommands(); render(); });
  const saveCommands = () => during('commandes', async () => {
    const r = await api('/api/settings', { changes: typed });
    typed = {}; commands = await fetchCommands();
    toast(r.warning ?? 'Commande de tests enregistrée.', Boolean(r.warning));
  });
  const readSpec = (id) => act(async () => { fullSpec = fullSpec?.id === id ? null : await api(`/api/spec?id=${encodeURIComponent(id)}`); render(); });

  /* ------------------------------------------------------------ « À toi » */
  function cardRules(t) {
    const n = t.files.length;
    const unread = t.files.filter((f) => !seen.has(`${f.file}:${f.hash}`)).length;
    return h('article', { class: 'card todo', 'data-key': 'todo:regles' },
      h('h3', null, n > 1 ? `${n} fichiers de règles ont changé` : 'Un fichier de règles a changé'),
      h('p', null, 'Ce sont les règles que Claude n\'a pas le droit de changer seul. Regarde ce qui a changé, puis valide si c\'est toi qui l\'as voulu (une mise à jour de S-DAL, un réglage) ou si tu comprends le changement. Dans le doute, ne valide pas et demande à Claude de t\'expliquer.'),
      h('ul', { class: 'rules' }, t.files.map((f) => h('li', null,
        h('span', { class: 'rule-what' }, h('b', null, f.kind), ' ', h('span', { class: 'muted' }, `${f.change} · `), h('code', null, f.file)),
        seen.has(`${f.file}:${f.hash}`) && diff?.file !== f.file ? h('span', { class: 'pill good' }, 'vu') : null,
        h('button', { 'aria-pressed': diff?.file === f.file ? 'true' : 'false', 'aria-label': `Voir ce qui a changé dans ${f.file}`, onclick: () => openDiff(f.file) }, diff?.file === f.file ? 'Affiché ci-dessous' : 'Voir ce qui a changé')))),
      diff ? h('pre', { class: 'diff' }, diff.text.split('\n').map((l) => h('span', { class: /^\+(?!\+\+)/.test(l) ? 'add' : /^-(?!--)/.test(l) ? 'del' : null }, `${l}\n`))) : null,
      h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: unread > 0 || Boolean(busy), onclick: () => validate(t.files) },
        unread ? `Regarde encore ${plural(unread, 'fichier', 'fichiers')} avant de valider` : working(n > 1 ? `J'ai regardé ces ${n} fichiers, valider` : 'J\'ai regardé ce fichier, valider', 'relock'))));
  }

  /** Le bouton d'accord, et ce qui se passe sur cet ordinateur quand la spec vit sur la branche d'un fil. */
  const agreeButton = (a, cls) => h('button', { class: cls, disabled: Boolean(busy), 'aria-label': `Donner mon accord pour « ${a.titre} »`, onclick: () => agree(a) }, working('Donner mon accord', `accord:${a.id}`));
  const agreeWhere = (a) => (a.local ? null : h('p', { class: 'muted' }, 'Ton accord est envoyé à Claude tout de suite. Le dossier de cet ordinateur passe un instant sur la branche de son fil, puis revient.'));

  function cardQuestion(t) {
    const draft = `Pour « ${t.titre} » (${t.spec}) :\n${t.questions.length ? t.questions.map((q) => `${q.id} — `).join('\n') : 'D\'accord, vas-y.'}`;
    return h('article', { class: 'card todo', 'data-key': `todo:question:${t.spec}` },
      h('h3', null, t.accord ? `Claude attend ton accord pour « ${t.titre} »` : `Claude a besoin de toi pour « ${t.titre} »`),
      t.demande ? h('p', { class: 'asked' }, 'Ta demande : ', h('q', null, t.demande)) : null,
      t.accord && t.objectif ? h('p', { class: 'asked' }, 'Ce qu\'il a compris : ', t.objectif) : null,
      t.raisons.length ? h('ul', { class: 'plain' }, t.raisons.map((r) => h('li', null, r))) : null,
      t.questions.length ? h('ol', { class: 'questions' }, t.questions.map((q) => h('li', null, h('span', { class: 'qid' }, q.id), h('span', null, q.text)))) : null,
      t.accord
        ? h('p', { class: 'muted' }, 'Le détail est plus bas, dans « En cours » : déplie « Ce que Claude a compris ». Si c\'est bien ce que tu veux, donne ton accord : il n\'écrit pas une ligne de code avant. Sinon, dis-lui ce qui ne va pas dans ta conversation avec lui.')
        : h('p', { class: 'muted' }, 'Réponds-lui dans ta conversation avec lui, avec tes mots. Il n\'écrit pas une ligne de code avant.'),
      t.accord ? agreeWhere(t.accord) : null,
      h('div', { class: 'actions' },
        t.accord ? agreeButton(t.accord, 'primary') : null,
        t.thread ? external(t.thread, 'Ouvrir la conversation', t.accord ? 'button-link' : 'button-link primary') : null,
        h('button', { onclick: () => copy(draft, null, 'Début de réponse copié : colle-le dans ta conversation avec Claude') }, 'Copier un début de réponse')));
  }

  function cardSettings(t) {
    if (!t.toSend) {
      return h('article', { class: 'card todo', 'data-key': 'todo:reglages' },
        h('h3', null, 'Tes réglages attendent d\'être fusionnés sur GitHub'),
        h('p', null, sideText(t.side)),
        h('p', { class: 'muted' }, 'Une fois la fusion faite, clique sur Actualiser, puis mets ton dossier à jour si la page te le propose.'),
        t.side.link ? h('div', { class: 'actions' }, external(t.side.link, 'Ouvrir la demande de fusion sur GitHub', 'button-link primary')) : null);
    }
    return h('article', { class: 'card todo', 'data-key': 'todo:reglages' },
      h('h3', null, 'Tes réglages ne sont pas encore sur GitHub'),
      h('p', null, unsentText(t)), unsentFiles(t),
      h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: Boolean(busy), onclick: sendSettings }, working('Envoyer sur GitHub', 'reglages'))));
  }

  function cardSend(t) {
    return h('article', { class: 'card todo', 'data-key': 'todo:envoi' },
      h('h3', null, 'Ton accord n\'est pas encore parti'),
      h('p', null, 'Tu as donné ton accord, mais il est resté sur cet ordinateur : Claude ne le voit pas. Envoie-le', t.base ? `, et le dossier reviendra sur ${t.base}.` : '.'),
      h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: Boolean(busy), onclick: () => sendAgreement(t) }, working('Envoyer mon accord', 'envoi')),
        t.thread ? external(t.thread, 'Ouvrir la conversation') : null));
  }

  /** Accord envoyé, mais le fil n'a pas pu être prévenu d'ici : le message à lui coller, jusqu'à ce que ce soit fait. */
  function cardTell() {
    const text = h('pre', { class: 'check-output' }, tell.text ?? 'J\'ai donné mon accord : il est sur ta branche. Récupère-le et continue.');
    return h('article', { class: 'card todo', 'data-key': 'todo:prevenir' },
      h('h3', null, tell.titre ? `Ton accord pour « ${tell.titre} » est envoyé : préviens Claude` : 'Ton accord est envoyé : préviens Claude'),
      h('p', null, tell.why), text,
      h('div', { class: 'actions' },
        h('button', { class: 'primary', onclick: () => copy(text.textContent, text, 'Message copié : colle-le dans ta conversation avec Claude') }, 'Copier le message pour Claude'),
        tell.thread ? external(tell.thread, 'Ouvrir la conversation') : null,
        h('button', { onclick: () => { tell = null; render(); } }, 'C\'est fait')));
  }

  function cardMerge(t) {
    const key = `merge:${t.branch}`;
    const facts = [
      t.review ? h('span', { class: 'pill good' }, `relecture indépendante : ${t.review.score}/100`) : null,
      t.pr?.checks && t.pr.checks !== 'aucune' ? h('span', { class: `pill ${t.pr.checks === 'réussies' ? 'good' : t.pr.checks === 'en échec' ? 'bad' : 'warn'}` },
        t.pr.checks === 'non démarrées' ? 'vérifications GitHub non lancées' : `vérifications GitHub ${t.pr.checks}`) : null,
      t.pr?.local ? h('span', { class: `pill ${t.pr.local.ok ? 'good' : 'bad'}` }, t.pr.local.ok ? 'vérifié sur cet ordinateur' : 'en échec sur cet ordinateur') : null,
    ].filter(Boolean);
    return h('article', { class: 'card todo', 'data-key': `todo:fusion:${t.branch ?? t.specs.join('+')}` },
      h('h3', null, `« ${t.titre} » est prêt`),
      t.objectif ? h('p', null, t.objectif) : null,
      facts.length ? h('div', { class: 'facts-row' }, facts) : null,
      t.manual.length ? h('div', { class: 'try' }, h('p', null, h('b', null, 'À essayer toi-même'), ' — ce qu\'aucun contrôle ne peut juger à ta place :'),
        h('ul', { class: 'manual' }, t.manual.map((c) => h('li', null, c.local
          ? h('label', null, h('input', { type: 'checkbox', checked: c.done, disabled: Boolean(busy), onchange: (e) => tick(c, e.target.checked) }), h('span', null, c.text))
          : h('label', null, h('input', { type: 'checkbox', disabled: true }), h('span', null, c.text)))))) : null,
      t.blocked ? h('p', { class: 'note' }, t.blocked) : h('p', { class: 'muted' }, 'Fusionner, c\'est accepter ce travail dans le projet. C\'est la seule étape qui te revient toujours.'),
      h('div', { class: 'actions' },
        t.canMerge ? h('button', { class: 'primary', disabled: Boolean(busy), onclick: () => merge(t) }, working('Fusionner', key)) : null,
        t.verify ? h('button', { class: 'primary', disabled: Boolean(busy), onclick: () => verify(t) }, working('Vérifier sur cet ordinateur', `verify:${t.branch}`)) : null,
        t.pr?.url ? external(t.pr.url, `Voir la PR #${t.pr.number} sur GitHub`) : t.pulls ? external(t.pulls, 'Voir les PR sur GitHub') : null,
        t.thread ? external(t.thread, 'Ouvrir la conversation') : null));
  }

  function cardChecks(t) {
    return h('article', { class: 'card todo', 'data-key': 'todo:controles' },
      h('h3', null, t.items.length > 1 ? `${t.items.length} contrôles sont rouges` : 'Un contrôle est rouge'),
      h('ul', { class: 'plain' }, t.items.map((i) => h('li', null, h('b', null, i.label), ` — ${i.summary}`))),
      h('p', { class: 'muted' }, 'Claude ne travaille sur rien en ce moment : demande-lui de corriger. Le message est prêt.'),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', onclick: () => copy(t.message, null, 'Message copié : colle-le dans ta conversation avec Claude') }, 'Copier le message pour Claude'),
        h('button', { disabled: Boolean(busy) || view.health.running, onclick: runChecks }, view.health.running ? 'Contrôles en cours…' : 'Relancer les contrôles')));
  }

  function cardBehind(t) {
    return h('article', { class: 'card todo', 'data-key': 'todo:retard' },
      h('h3', null, 'Ton dossier a du retard sur GitHub'),
      h('p', null, `${plural(t.behind, 'changement fusionné n\'est', 'changements fusionnés ne sont')} pas encore sur cet ordinateur. Tant que ton dossier n'est pas à jour, ce tableau de bord montre l'ancien état du projet.`),
      h('div', { class: 'actions' }, h('button', { class: 'primary', disabled: Boolean(busy), onclick: update }, working('Mettre à jour ce dossier', 'update'))));
  }

  const TODO = { regles: cardRules, reglages: cardSettings, question: cardQuestion, envoi: cardSend, fusion: cardMerge, controles: cardChecks, retard: cardBehind };

  /* ------------------------------------------------------------ « En cours » : ce que Claude a compris, où il en est */
  function track(w) {
    return h('ol', { class: `track5 who-${w.stage.who ?? 'personne'}`, 'aria-label': `Étape : ${w.stage.label}` }, view.track.map((st, i) =>
      h('li', { class: i < w.stage.index ? 'passed' : i === w.stage.index ? 'here' : 'later', 'aria-current': i === w.stage.index ? 'step' : null }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', { class: 'lbl' }, st.label))));
  }

  function understood(w) {
    const p = w.plain;
    const fix = `Pour « ${w.titre} » (${w.id}) : ce n'est pas tout à fait ce que je voulais. `;
    const empty = !p.objectif && !p.inclus.length && !p.criteres.length;
    return fold(`compris:${w.id}`, 'Ce que Claude a compris', false,
      p.demande ? h('p', { class: 'asked' }, 'Ta demande : ', h('q', null, p.demande)) : null,
      empty ? h('p', { class: 'muted' }, 'Claude est en train de l\'écrire. Reviens dans un instant.') : null,
      p.objectif ? h('p', { class: 'goal' }, p.objectif) : null,
      p.inclus.length || p.exclu.length ? h('div', { class: 'scope' },
        p.inclus.length ? h('div', null, h('h4', null, 'Ce sera fait'), h('ul', { class: 'plain' }, p.inclus.map((x) => h('li', null, x)))) : null,
        p.exclu.length ? h('div', null, h('h4', null, 'Ce ne sera pas fait'), h('ul', { class: 'plain' }, p.exclu.map((x) => h('li', null, x)))) : null) : null,
      p.criteres.length ? h('div', null, h('h4', null, 'Ce sera bon quand'),
        h('ul', { class: 'criteria' }, p.criteres.map((c) => h('li', { class: c.done ? 'on' : null }, h('span', null, c.text, c.manual ? h('span', { class: 'pill neutral' }, 'à essayer toi-même') : null))))) : null,
      empty ? null : h('div', { class: 'actions wrong' },
        h('span', { class: 'muted' }, 'Ce n\'est pas ce que tu voulais ? Dis-le à Claude maintenant, c\'est le moment le moins coûteux.'),
        h('button', { onclick: () => copy(fix, null, 'Début de message copié : complète-le dans ta conversation avec Claude') }, 'Copier un début de message'),
        w.local ? h('button', { class: 'link', onclick: () => readSpec(w.id) }, fullSpec?.id === w.id ? 'Fermer la spec complète' : 'Lire la spec complète') : null),
      // Claude démarre seul quand la demande est claire et sans risque. S'il renvoie vers l'accord de l'humain, c'est ici.
      w.accord && w.stage.key !== 'question' ? h('div', { class: 'actions wrong' },
        h('span', { class: 'muted' }, 'Claude démarre seul quand la demande est claire et sans risque. S\'il te demande de valider toi-même, c\'est ici.', w.accord.local ? '' : ' Le dossier de cet ordinateur passe un instant sur la branche de son fil, puis revient.'),
        agreeButton(w.accord, null)) : null,
      fullSpec?.id === w.id ? h('div', { class: 'full-spec' }, markdown(fullSpec.text)) : null);
  }

  function cardWork(w) {
    const mine = w.stage.who === 'toi';
    const tasks = w.plain.taches;
    const detail = w.stage.key === 'code' && tasks.total ? `${tasks.done} sur ${plural(tasks.total, 'tâche', 'tâches')}.`
      : w.stage.key === 'relecture' && w.review ? `Première relecture : ${w.review.score}/100${w.review.bloquants ? `, ${plural(w.review.bloquants, 'point à corriger', 'points à corriger')}` : ''}. Claude corrige, puis refait relire.`
        : w.stage.key === 'fusion' ? 'Voir « À toi », plus haut.' : w.stage.key === 'question' ? 'Voir « À toi », plus haut.' : '';
    return h('article', { class: `card work${mine ? ' mine' : ''}`, 'data-key': `work:${w.id}` },
      h('div', { class: 'work-head' },
        h('h3', null, w.titre, ' ', h('span', { class: 'ref' }, w.id)),
        h('span', { class: `pill ${mine ? 'warn' : 'agent'}` }, mine ? 'à toi' : 'Claude travaille')),
      track(w),
      h('p', { class: 'stage' }, h('b', null, `${w.stage.label}.`), detail ? ` ${detail}` : ''),
      understood(w),
      w.thread || w.pr ? h('div', { class: 'links' }, w.thread ? external(w.thread, 'Ouvrir la conversation', 'quiet') : null, w.pr ? external(w.pr.url, `PR #${w.pr.number}`, 'quiet') : null) : null);
  }

  /* ------------------------------------------------------------ contrôles */
  const HEALTH = { ok: 'Tous les contrôles sont verts', avert: 'Contrôles verts, avec des avertissements', rouge: 'Des contrôles sont rouges', inconnu: 'Les contrôles n\'ont pas encore été lancés sur cet ordinateur' };
  const TONE = { ok: 'vert', avert: 'avertissement', rouge: 'rouge', ignore: 'sans objet ici' };
  function sectionHealth() {
    const hl = view.health;
    const count = (f) => { const bad = f.items.filter((i) => i.state === 'rouge').length; const warn = f.items.filter((i) => i.state === 'avert').length;
      return bad ? plural(bad, 'rouge', 'rouges') : warn ? plural(warn, 'avertissement', 'avertissements') : f.items.every((i) => i.state === 'ignore') ? 'sans objet pour l\'instant' : 'vert'; };
    return h('section', { class: 'block', 'aria-labelledby': 'h-sante', 'data-key': 'controles' },
      h('div', { class: 'block-head' }, h('h2', { id: 'h-sante' }, 'Contrôles'),
        h('button', { disabled: Boolean(busy) || hl.running, onclick: runChecks }, hl.running ? 'Contrôles en cours…' : hl.state === 'inconnu' ? 'Lancer les contrôles' : 'Relancer les contrôles')),
      h('div', { class: 'card health' },
        h('div', { class: 'health-head' }, lamp(hl.state), h('div', null, h('b', null, HEALTH[hl.state]),
          h('p', { class: 'muted' }, hl.at ? `Dernier passage sur cet ordinateur : ${day(hl.at)}. Les mêmes contrôles tournent sur GitHub à chaque PR.` : 'Ils vérifient que le code fonctionne, qu\'il reste bien rangé et que les règles du projet n\'ont pas bougé.'))),
        hl.families.length ? h('div', { class: 'families' }, hl.families.map((f) => fold(`fam:${f.key}`, [lamp(f.state), h('span', { class: 'fam-label' }, f.label), h('span', { class: 'muted' }, count(f))], false,
          h('ul', { class: 'checks' }, f.items.map((i) => h('li', null, lamp(i.state), h('div', null, h('span', null, h('code', null, i.label), ` — ${i.summary || TONE[i.state]}`), i.details ? h('pre', { class: 'check-output' }, i.details) : null)))))) ) : null,
        hl.guards ? h('p', { class: 'muted guards' }, `Garde-fous : ${plural(hl.guards, 'action à risque a été arrêtée ou t\'a été soumise', 'actions à risque ont été arrêtées ou t\'ont été soumises')} récemment. Le détail est dans le tableau de bord complet.`) : null));
  }

  /* ------------------------------------------------------------ suite, livré, aide, réglages */
  function sectionNext() {
    if (!view.next.length) return null;
    return h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, 'La suite prévue')),
      h('div', { class: 'card' }, h('ol', { class: 'next' }, view.next.slice(0, 5).map((f) => h('li', null, h('b', null, f.titre), f.texte ? ` — ${f.texte}` : ''))),
        h('p', { class: 'muted' }, view.next.length > 5 ? `Et ${view.next.length - 5} autres. ` : '', 'Pour lancer la suivante, demande-la à Claude avec tes mots.')));
  }
  function sectionDone() {
    if (!view.done.length && !view.archived) return null;
    const hidden = view.doneTotal - view.done.length + view.archived;
    return h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, 'Livré')),
      h('div', { class: 'card' },
        view.done.length ? h('ul', { class: 'done' }, view.done.map((d) => h('li', null, h('span', null, h('b', null, d.titre), ' ', h('span', { class: 'ref' }, d.id)), d.objectif ? h('span', { class: 'muted' }, d.objectif) : null))) : null,
        hidden > 0 ? h('p', { class: 'muted' }, `${view.done.length ? 'Et ' : ''}${plural(hidden, 'demande plus ancienne', 'demandes plus anciennes')}, rangée${hidden > 1 ? 's' : ''} dans les archives.`) : null));
  }
  const HOW = [
    ['Tu demandes', 'Dans Claude Code, écris ce que tu veux avec tes mots. Pas de commande à retenir.'],
    ['Claude écrit ce qu\'il a compris', 'C\'est la spec : elle apparaît ici, en clair. Si ta demande est floue ou risquée, il te pose d\'abord une question.'],
    ['Il code et se fait relire', 'Les tests d\'abord, puis le code. Les contrôles automatiques tournent, et un autre modèle relit le travail.'],
    ['Tu fusionnes', 'Quand c\'est prêt, la demande arrive dans « À toi ». Tu essaies si besoin, puis tu fusionnes.'],
  ];
  function sectionHelp() {
    const empty = !view.work.length && !view.done.length && !view.archived;
    return h('section', { class: 'block', 'data-key': 'aide' }, fold('aide', 'Comment ça marche', empty,
      h('ol', { class: 'how' }, HOW.map(([title, text], i) => h('li', null, h('span', { class: 'num', 'aria-hidden': 'true' }, String(i + 1)), h('div', null, h('b', null, title), h('p', { class: 'muted' }, text)))))));
  }
  /** La commande qui lance les tests du projet : une case par pile, enregistrée par le serveur comme tout réglage. */
  function panelCommands() {
    if (!commands) return null;
    if (!commands.length) return h('section', { class: 'panel' }, h('h2', null, 'Tests du projet'), h('p', { class: 'muted' }, 'Ce projet n\'a pas encore de pile de code déclarée : la commande de tests se règle ici une fois la pile choisie.'));
    const save = h('button', { class: 'primary', disabled: !Object.keys(typed).length || Boolean(busy), onclick: saveCommands }, working('Enregistrer', 'commandes'));
    // La saisie ne redessine pas la page (le curseur quitterait la case) : seul le bouton suit ce qui a changé.
    const note = (s) => (e) => { const v = e.target.value.trim(); if (v === s.value) delete typed[s.path]; else typed[s.path] = v; save.disabled = !Object.keys(typed).length || Boolean(busy); };
    return h('section', { class: 'panel' }, h('h2', null, 'Tests du projet'),
      h('div', { class: 'form' }, commands.map((s) => h('div', { class: 'field wide' }, h('label', { for: `f-${s.path}` }, s.label),
        h('input', { id: `f-${s.path}`, type: 'text', class: 'command', 'aria-label': s.label, value: s.path in typed ? typed[s.path] : s.value, maxlength: s.max, spellcheck: 'false', autocomplete: 'off', placeholder: 'Exemple : npm test', oninput: note(s) }),
        h('small', null, s.help)))),
      h('div', { class: 'actions' }, save));
  }
  function sectionSettings() {
    if (!settingsOpen) return null;
    return h('section', { class: 'block', id: 'reglages', 'data-key': 'reglages' }, modeChoice('simple'), panelCommands(),
      h('p', { class: 'muted' }, 'Les autres réglages (niveau de chaque contrôle, modèle du reviewer, seuils) et la vue détaillée des specs sont dans le tableau de bord complet.'));
  }

  /* ------------------------------------------------------------ rendu */
  // Chaque rendu reconstruit la page. Pour ne pas renvoyer le clavier en haut, on note où était le focus : la carte
  // (data-key) et le libellé du bouton. On ne le remet que sur ce même bouton de cette même carte ; s'il n'existe plus,
  // le focus va sur la zone principale, jamais sur un bouton voisin qui déclencherait autre chose.
  let wanted = null;
  const labelOf = (el) => `${el.tagName}|${el.getAttribute('aria-label') ?? (el.tagName === 'INPUT' ? el.closest('label')?.textContent : el.textContent) ?? ''}`.trim();
  function focusPath() {
    const el = document.activeElement;
    const zone = el?.closest?.('[data-key]');
    return zone && $('app').contains(el) ? { zone: zone.dataset.key, label: labelOf(el) } : null;
  }
  function restoreFocus(keep) {
    if (!keep) return;
    const zone = [...document.querySelectorAll('[data-key]')].find((z) => z.dataset.key === keep.zone);
    const el = zone && [...zone.querySelectorAll('button, a, input, summary')].find((x) => labelOf(x) === keep.label && !x.disabled);
    // Pendant une action, le bouton est désactivé et son libellé change : on réessaiera au rendu qui suit l'action.
    wanted = el || !busy ? null : keep;
    (el ?? $('view')).focus();
  }

  function render() {
    if (!view) return;
    const name = view.project?.name || 'Projet';
    $('project-name').textContent = name;
    const keep = focusPath() ?? wanted;
    document.title = `${view.todo.length ? `(${view.todo.length}) ` : ''}${name} — tableau de bord`;
    $('top-actions').replaceChildren(
      h('button', { disabled: Boolean(busy), onclick: reload }, working('Actualiser', 'fetch')),
      h('button', { 'aria-expanded': settingsOpen ? 'true' : 'false', onclick: () => { settingsOpen = !settingsOpen; render(); if (settingsOpen) $('reglages')?.scrollIntoView({ block: 'start' }); if (settingsOpen && !Object.keys(typed).length) loadCommands(); } }, 'Réglages'));
    const hd = view.headline;
    $('view').replaceChildren(...[
      modeNotice(render),
      h('section', { class: `hero tone-${hd.tone}` }, h('h1', null, hd.text), hd.sub ? h('p', null, hd.sub) : null),
      view.todo.length || tell ? h('section', { class: 'block', 'aria-labelledby': 'h-toi' }, h('div', { class: 'block-head' }, h('h2', { id: 'h-toi' }, 'À toi')), tell ? cardTell() : null, view.todo.map((t) => TODO[t.kind]?.(t))) : null,
      view.work.length ? h('section', { class: 'block', 'aria-labelledby': 'h-cours' }, h('div', { class: 'block-head' }, h('h2', { id: 'h-cours' }, 'En cours')), view.work.map(cardWork)) : null,
      sectionHealth(), sectionNext(), sectionDone(), sectionHelp(), sectionSettings(),
    ].flat().filter(Boolean));
    restoreFocus(keep);
  }

  const todoKeys = (v) => new Set((v?.todo ?? []).map((t) => `${t.kind}:${t.spec ?? t.branch ?? ''}`));
  const ARRIVED = { regles: 'des règles du projet ont changé', reglages: 'tes réglages ne sont pas encore sur GitHub', question: 'Claude a une question', envoi: 'ton accord n\'est pas encore parti', fusion: 'une demande est prête à fusionner', controles: 'un contrôle est rouge', retard: 'ton dossier a du retard' };
  async function refresh(force = true) {
    try {
      const next = await api(`/api/simple${force ? '?frais=1' : ''}`);
      followMode('simple', next.workMode);
      const json = JSON.stringify(next);
      if (json === last && !force) return;
      const before = view ? todoKeys(view) : null;
      last = json; view = next;
      const fresh = before && !force ? view.todo.filter((t) => !before.has(`${t.kind}:${t.spec ?? t.branch ?? ''}`)) : [];
      if (fresh.length) toast(`À toi : ${ARRIVED[fresh[0].kind] ?? 'une action t\'attend'}`);
      if (diff && !view.todo.some((t) => t.kind === 'regles' && t.files.some((f) => f.file === diff.file))) diff = null;
      render();
      // Au premier affichage, on demande une fois au dépôt distant où en sont les fils, sans bloquer la page.
      if (!fetched) { fetched = true; api('/api/fetch', {}).then(() => refresh(true)).catch(() => null); }
    } catch { /* l'appairage a pris la main */ }
  }
  window.DASH.start(refresh);
})();
