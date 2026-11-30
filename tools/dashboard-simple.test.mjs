import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeOf, plainSpec, plainReason, stageOf, healthView, simpleView, simpleNudge, unsentView, fileKind, mergeGuard } from './dashboard-simple.mjs';

const SPEC = `---
id: SPEC-0003
titre: Export en PDF
statut: brouillon
---

# SPEC-0003 — Export en PDF

## 0. Demande d'origine
Je veux pouvoir télécharger mes factures en PDF.

## 1. Objectif (en langage courant)
La personne pourra télécharger sa facture en PDF
depuis la page de la commande.

## 2. Périmètre
- **Inclus** : le bouton de téléchargement, la mise en page de la facture
- **Exclu** (explicitement hors sujet) :
  - l'envoi par e-mail
  - les avoirs

## 3. Contrats
\`\`\`text
application/export
  exporterFacture(id: string): Pdf | Erreur
\`\`\`

## 5. Critères d'acceptation
- [x] **CA-1** Étant donné une commande payée, quand je clique sur « Télécharger », alors un PDF s'ouvre.
- [ ] **CA-2** Cas d'erreur : une commande non payée affiche un message.
- [ ] **CA-3** (manuel) La facture est lisible une fois imprimée.

## 6. Plan (tâches atomiques, une par commit)
- [x] T1 — bouton  (CA-1)
- [ ] T2 — message d'erreur  (CA-2)

## 9. Questions
- [ ] **Q1** Faut-il le logo de l'entreprise sur la facture ?
- [x] **Q2** En quelle langue ? — Réponse : en français
`;

const spec = (over = {}) => ({ id: 'SPEC-0003', titre: 'Export en PDF', statut: 'brouillon', text: SPEC, review: null, ...over });
const sansQuestion = SPEC.replace('- [ ] **Q1**', '- [x] **Q1**');
const passed = { score: 88, verdict: 'OK', bloquants: 0 };

test('modeOf : « complet » tant que le réglage ne dit pas « simple »', () => {
  assert.equal(modeOf({}), 'complet');
  assert.equal(modeOf({ mode: 'complet' }), 'complet');
  assert.equal(modeOf({ mode: 'simple' }), 'simple');
  assert.equal(modeOf({ mode: 'autre' }), 'complet');
  assert.equal(modeOf(null), 'complet');
});

test('plainSpec : objectif, périmètre, critères, questions et tâches en clair', () => {
  const p = plainSpec(SPEC);
  assert.equal(p.demande, 'Je veux pouvoir télécharger mes factures en PDF.');
  assert.equal(p.objectif, 'La personne pourra télécharger sa facture en PDF depuis la page de la commande.');
  assert.deepEqual(p.inclus, ['le bouton de téléchargement, la mise en page de la facture']);
  assert.deepEqual(p.exclu, ['l\'envoi par e-mail', 'les avoirs']);
  assert.equal(p.criteres.length, 3);
  assert.deepEqual(p.criteres[0], { ca: 'CA-1', done: true, manual: false, text: 'Étant donné une commande payée, quand je clique sur « Télécharger », alors un PDF s\'ouvre.' });
  assert.equal(p.criteres[2].manual, true);
  assert.equal(p.criteres[2].text, 'La facture est lisible une fois imprimée.');
  assert.deepEqual(p.questions, [
    { id: 'Q1', done: false, text: 'Faut-il le logo de l\'entreprise sur la facture ?' },
    { id: 'Q2', done: true, text: 'En quelle langue ? — Réponse : en français' },
  ]);
  assert.deepEqual(p.taches, { done: 1, total: 2 });
});

test('plainSpec : une spec vide ou sans sections ne casse rien', () => {
  const p = plainSpec('');
  assert.equal(p.objectif, '');
  assert.deepEqual([p.inclus, p.exclu, p.criteres, p.questions], [[], [], [], []]);
  assert.equal(plainSpec('## 1. Objectif\nCe que l\'utilisateur ou le joueur pourra faire après ce changement, en deux ou trois phrases sans jargon.').objectif, '');
});

test('stageOf : chaque statut donne une étape lisible et dit à qui c\'est le tour', () => {
  const at = (s, ctx) => { const st = stageOf(s, { minScore: 70, ...ctx }); return [st.key, st.index, st.who]; };
  assert.deepEqual(at(spec()), ['question', 0, 'toi']);
  assert.deepEqual(at(spec({ text: sansQuestion })), ['compris', 0, 'claude']);
  assert.deepEqual(at(spec({ statut: 'approuvée' })), ['code', 1, 'claude']);
  assert.deepEqual(at(spec({ statut: 'en cours' })), ['code', 1, 'claude']);
  assert.deepEqual(at(spec({ statut: 'en revue' })), ['relecture', 2, 'claude']);
  assert.deepEqual(at(spec({ statut: 'en revue', review: { score: 40, verdict: 'REFUSÉ', bloquants: 2 } })), ['relecture', 2, 'claude']);
  assert.deepEqual(at(spec({ statut: 'en revue', review: passed })), ['fusion', 3, 'toi']);
  assert.deepEqual(at(spec({ statut: 'terminée' })), ['livre', 4, null]);
  assert.deepEqual(at(spec({ statut: 'terminée' }), { unmerged: true }), ['fusion', 3, 'toi']);
  assert.deepEqual(at(spec({ statut: 'en revue', review: passed }), { merged: true }), ['livre', 4, null]);
  assert.deepEqual(at(spec({ statut: 'abandonnée' })), ['abandon', -1, null]);
});

test('healthView : les contrôles sont regroupés par famille, l\'état d\'une famille est le pire de ses contrôles', () => {
  assert.equal(healthView(null).state, 'inconnu');
  const h = healthView({ t: '2026-11-30T10:00:00Z', blocking: 1, warnings: 1, results: [
    { id: 'integrity', label: 'integrity', state: 'ok', summary: '164 fichiers inchangés', details: '' },
    { id: 'tests', label: 'tests [web]', state: 'échec', summary: '2 tests en échec', details: 'a\nb' },
    { id: 'lint', label: 'lint [web]', state: 'ok', summary: 'ok', details: '' },
    { id: 'readability', label: 'readability', state: 'avertissement', summary: '1 fonction trop longue', details: '' },
    { id: 'perf', label: 'perf [web]', state: 'ignoré', summary: 'aucune commande', details: '' },
    { id: 'inconnu-demain', label: 'inconnu-demain', state: 'ok', summary: 'ok', details: '' },
  ] });
  assert.equal(h.state, 'rouge');
  assert.equal(h.at, '2026-11-30T10:00:00Z');
  const byKey = Object.fromEntries(h.families.map((f) => [f.key, f]));
  assert.equal(byKey.regles.state, 'ok');
  assert.equal(byKey.fonctionne.state, 'rouge');
  assert.equal(byKey.fonctionne.items.length, 3);
  assert.equal(byKey.range.state, 'avert');
  assert.equal(byKey.autres.items[0].label, 'inconnu-demain');
  assert.ok(!byKey.securite, 'une famille sans contrôle n\'est pas affichée');
  assert.equal(healthView({ t: 'x', results: [{ id: 'perf', label: 'perf', state: 'ignoré', summary: '', details: '' }] }).state, 'ok');
});

test('fileKind : un fichier de gouvernance est décrit avec des mots courants', () => {
  assert.equal(fileKind('project.config.json'), 'les réglages du projet');
  assert.equal(fileKind('.claude/hooks/guard-bash.mjs'), 'un garde-fou');
  assert.equal(fileKind('checks/code.mjs'), 'un contrôle automatique');
  assert.equal(fileKind('CLAUDE.md'), 'les consignes données à Claude');
  assert.equal(fileKind('quelque/part.txt'), 'un fichier protégé');
});

const base = { specs: [], branches: null, integrity: [], checks: null, checksRunning: false, guards: [], roadmap: [], minScore: 70, archived: 0 };

test('simpleView : projet vide — rien à faire, et une invitation à demander quelque chose', () => {
  const v = simpleView(base);
  assert.deepEqual([v.todo, v.work, v.done], [[], [], []]);
  assert.equal(v.headline.tone, 'calme');
});

test('simpleView : une question ouverte passe dans « À toi »', () => {
  const v = simpleView({ ...base, specs: [spec()] });
  assert.equal(v.todo.length, 1);
  assert.equal(v.todo[0].kind, 'question');
  assert.equal(v.todo[0].spec, 'SPEC-0003');
  assert.deepEqual(v.todo[0].questions.map((q) => q.id), ['Q1']);
  assert.equal(v.work[0].stage.key, 'question');
  assert.equal(v.headline.tone, 'toi');
});

test('simpleView : une demande que Claude n\'a pas pu engager seul attend l\'humain, avec ses raisons', () => {
  const waiting = [{ spec: 'SPEC-0003', since: '2026-11-30T10:00:00Z', raisons: ['Cette demande supprime des données : je préfère ton accord.'] }];
  const v = simpleView({ ...base, specs: [spec({ text: sansQuestion })], waiting });
  assert.deepEqual(v.todo.map((t) => t.kind), ['question']);
  assert.deepEqual(v.todo[0].questions, []);
  assert.deepEqual(v.todo[0].raisons, waiting[0].raisons);
  assert.equal(v.work[0].stage.key, 'question');
  const answered = simpleView({ ...base, specs: [spec({ text: sansQuestion })], waiting: [{ ...waiting[0], answeredAt: '2026-11-30T11:00:00Z' }] });
  assert.deepEqual(answered.todo, []);
  const engaged = simpleView({ ...base, specs: [spec({ text: sansQuestion, statut: 'en cours' })], waiting });
  assert.deepEqual(engaged.todo, [], 'une attente périmée ne retient pas une spec déjà engagée');
});

test('simpleView : fichiers de gouvernance modifiés, retard du dossier et contrôle rouge deviennent des actions', () => {
  const checks = { t: 'x', blocking: 1, warnings: 0, results: [{ id: 'tests', label: 'tests', state: 'échec', summary: '2 tests en échec', details: '' }] };
  const v = simpleView({ ...base, checks, integrity: [{ file: 'CLAUDE.md', change: 'modifié', hash: 'abc' }], branches: { git: true, remote: 'origin', base: 'main', onBase: true, behind: 3, branches: [] } });
  assert.deepEqual(v.todo.map((t) => t.kind), ['regles', 'controles', 'retard']);
  assert.equal(v.todo[0].files[0].kind, 'les consignes données à Claude');
  assert.equal(v.todo[2].behind, 3);
  assert.match(v.todo[1].message, /tests/);
  const ailleurs = simpleView({ ...base, branches: { git: true, remote: 'origin', base: 'main', onBase: false, behind: 3, branches: [] } });
  assert.deepEqual(ailleurs.todo, [], 'hors de la branche principale, le retard n\'est pas rattrapable : pas d\'action');
});

test('simpleView : un contrôle rouge pendant que Claude code n\'est pas une action pour l\'humain', () => {
  const checks = { t: 'x', blocking: 1, warnings: 0, results: [{ id: 'tests', label: 'tests', state: 'échec', summary: '2 tests en échec', details: '' }] };
  const v = simpleView({ ...base, checks, specs: [spec({ statut: 'en cours' })] });
  assert.deepEqual(v.todo, []);
  assert.equal(v.health.state, 'rouge');
  assert.equal(v.headline.tone, 'claude');
});

test('simpleView : le contrôle « integrity » seul ne double pas la carte des fichiers à valider', () => {
  const checks = { t: 'x', blocking: 1, warnings: 0, results: [{ id: 'integrity', label: 'integrity', state: 'échec', summary: '1 fichier modifié', details: '' }] };
  const v = simpleView({ ...base, checks, integrity: [{ file: 'CLAUDE.md', change: 'modifié', hash: 'abc' }] });
  assert.deepEqual(v.todo.map((t) => t.kind), ['regles']);
});

test('simpleView : une spec relue sur la branche d\'un fil devient une PR à fusionner', () => {
  const branches = { git: true, remote: 'origin', base: 'main', onBase: true, behind: 0, github: 'prêt', pulls: 'https://github.com/a/b/pulls', branches: [
    { name: 'claude/fil-1', current: false, thread: 'https://claude.ai/code/session_1', pr: { number: 7, url: 'https://github.com/a/b/pull/7', checks: 'réussies', failed: [], local: null },
      specs: [spec({ statut: 'en revue', review: passed })] },
    { name: 'claude/fil-2', current: false, thread: null, pr: null, specs: [spec({ id: 'SPEC-0004', titre: 'Recherche', statut: 'en cours' })] },
  ] };
  const v = simpleView({ ...base, branches });
  assert.deepEqual(v.todo.map((t) => t.kind), ['fusion']);
  const f = v.todo[0];
  assert.equal(f.branch, 'claude/fil-1');
  assert.equal(f.pr.number, 7);
  assert.equal(f.canMerge, true);
  assert.deepEqual(f.manual.map((c) => c.ca), ['CA-3']);
  assert.deepEqual(v.work.map((w) => [w.id, w.stage.key, w.branch]), [['SPEC-0003', 'fusion', 'claude/fil-1'], ['SPEC-0004', 'code', 'claude/fil-2']]);
  assert.equal(v.work[1].thread, null);
});

test('simpleView : une PR dont les vérifications ont échoué n\'est pas fusionnable d\'ici', () => {
  const branches = { git: true, remote: 'origin', base: 'main', onBase: true, behind: 0, github: 'prêt', branches: [
    { name: 'claude/fil-1', current: false, thread: null, pr: { number: 7, url: 'u', checks: 'en échec', failed: [{ name: 'Porte de qualité', url: 'u2', notStarted: false }], local: null }, specs: [spec({ statut: 'en revue', review: passed })] },
  ] };
  const f = simpleView({ ...base, branches }).todo[0];
  assert.equal(f.canMerge, false);
  assert.match(f.blocked, /Porte de qualité/);
});

test('simpleView : une branche sans spec mais avec des documents à relire reste une PR à fusionner', () => {
  const branches = { git: true, remote: 'origin', base: 'main', onBase: true, behind: 0, github: 'prêt', branches: [
    { name: 'claude/vision', current: false, thread: null, docs: ['la vision'], step: { key: 'fusionner', you: true }, pr: { number: 9, url: 'u', title: 'Vision du projet', checks: 'réussies', failed: [], local: null }, specs: [] },
  ] };
  const v = simpleView({ ...base, branches });
  assert.deepEqual(v.todo.map((t) => [t.kind, t.titre]), [['fusion', 'Vision du projet']]);
});

test('simpleView : la spec du dossier local l\'emporte sur sa copie de branche, et garde la PR de la branche ouverte ici', () => {
  const branches = { git: true, remote: 'origin', base: 'main', onBase: false, behind: 0, github: 'prêt', branches: [
    { name: 'spec/SPEC-0003', current: true, thread: null, pr: { number: 7, url: 'u', checks: 'réussies', failed: [], local: null }, specs: [spec({ statut: 'en cours' })] },
  ] };
  const v = simpleView({ ...base, branches, specs: [spec({ statut: 'en revue', review: passed })] });
  assert.equal(v.work.length, 1);
  assert.equal(v.work[0].stage.key, 'fusion');
  assert.equal(v.todo[0].pr.number, 7);
});

test('simpleView : sur la branche principale, une spec « en revue » est déjà fusionnée, donc livrée', () => {
  const branches = { git: true, remote: 'origin', base: 'main', onBase: true, behind: 0, branches: [] };
  const v = simpleView({ ...base, branches, specs: [spec({ statut: 'en revue', review: passed }), spec({ id: 'SPEC-0001', titre: 'Accueil', statut: 'terminée' }), spec({ id: 'SPEC-0002', titre: 'Vieux', statut: 'abandonnée' })], archived: 4 });
  assert.deepEqual(v.todo, []);
  assert.deepEqual(v.work, []);
  assert.deepEqual(v.done.map((d) => d.id), ['SPEC-0003', 'SPEC-0001']);
  assert.equal(v.archived, 4);
});

test('simpleView : la suite prévue vient de la feuille de route, sans ce qui est déjà lancé', () => {
  const v = simpleView({ ...base, roadmap: [{ id: 'F1', titre: 'Accueil', texte: 'voir la page', spec: 'SPEC-0001' }, { id: 'F2', titre: 'Recherche', texte: 'chercher', spec: null }] });
  assert.deepEqual(v.next.map((f) => f.id), ['F2']);
});

test('simpleView : sur une branche de travail avec PR, les specs déjà livrées restent livrées', () => {
  const branches = { git: true, remote: 'origin', base: 'main', onBase: false, behind: 0, github: 'prêt', branches: [
    { name: 'spec/SPEC-0003', current: true, thread: null, pr: { number: 7, url: 'u', checks: 'réussies', failed: [], local: null }, specs: [spec({ statut: 'en revue', review: passed })] },
  ] };
  const v = simpleView({ ...base, branches, specs: [spec({ id: 'SPEC-0001', titre: 'Accueil', statut: 'terminée' }), spec({ statut: 'en revue', review: passed })] });
  assert.deepEqual(v.done.map((d) => d.id), ['SPEC-0001']);
  assert.deepEqual(v.todo.map((t) => [t.kind, t.titre, t.specs]), [['fusion', 'Export en PDF', ['SPEC-0003']]]);
});

test('simpleView : une spec présente sur deux branches distantes n\'apparaît qu\'une fois', () => {
  const far = (name) => ({ name, current: false, thread: null, pr: null, specs: [spec({ statut: 'en cours' })] });
  const v = simpleView({ ...base, branches: { git: true, remote: 'origin', base: 'main', onBase: true, behind: 0, branches: [far('claude/a'), far('claude/b')] } });
  assert.deepEqual(v.work.map((w) => [w.id, w.branch]), [['SPEC-0003', 'claude/a']]);
});

test('simpleView : une spec sans texte ne casse rien', () => {
  const v = simpleView({ ...base, specs: [{ id: 'SPEC-0009', titre: '', statut: 'brouillon' }] });
  assert.deepEqual(v.work.map((w) => [w.id, w.titre, w.stage.key]), [['SPEC-0009', 'SPEC-0009', 'compris']]);
});

test('mergeGuard : on ne fusionne en mode simple qu\'une branche connue dont la relecture est passée', () => {
  const view = (specs) => ({ branches: [{ name: 'claude/fil-1', specs }] });
  assert.equal(mergeGuard(view([spec({ statut: 'en revue', review: passed })]), 'claude/fil-1', 70).ok, true);
  assert.equal(mergeGuard(view([spec({ statut: 'terminée' })]), 'claude/fil-1', 70).ok, true);
  assert.match(mergeGuard(view([spec({ statut: 'en revue' })]), 'claude/fil-1', 70).error, /relecture indépendante de SPEC-0003/);
  assert.equal(mergeGuard(view([spec({ statut: 'en revue', review: { score: 60, verdict: 'OK', bloquants: 0 } })]), 'claude/fil-1', 70).ok, false);
  assert.equal(mergeGuard(view([spec({ statut: 'en revue', review: { score: 95, verdict: 'REFUSÉ', bloquants: 0 } })]), 'claude/fil-1', 70).ok, false);
  assert.match(mergeGuard(view([spec({ statut: 'en revue', review: passed })]), 'claude/absente', 70).error, /n'est pas dans la liste/);
  assert.equal(mergeGuard({ git: false }, 'claude/fil-1', 70).ok, false);
  assert.equal(mergeGuard(null, 'claude/fil-1', 70).ok, false);
});

test('plainReason : les raisons du moteur sont redites pour l\'humain, une question ouverte n\'est pas répétée', () => {
  assert.equal(plainReason('Q1 — Faut-il garder les factures ?'), null);
  assert.match(plainReason('Changement risqué. Grille de risque : 1 2 5 2 1 1 1 1 2 1 → note globale 1.7/5'), /^Claude juge ce changement risqué/);
  assert.match(plainReason('Sujet sensible (« paiement », « mot de passe ») : redis à l\'humain, en une phrase, ce que tu vas faire.'), /sujet sensible \(« paiement », « mot de passe »\) : Claude veut ta confirmation/);
  assert.match(plainReason('Chantier trop gros : 14 tâches (8 au plus par spec). Propose à l\'humain de le découper.'), /gros chantier \(14 tâches\)/);
  assert.equal(plainReason('Une raison que la page ne connaît pas.'), 'Une raison que la page ne connaît pas.');
  assert.equal(plainReason(''), null);
});

test('simpleView : l\'humain peut donner son accord à un brouillon complet et sans question, sur le texte affiché', () => {
  const hashOf = (text) => `empreinte:${text.length}`;
  const waiting = [{ spec: 'SPEC-0003', since: '2026-11-30T10:00:00Z', raisons: ['Changement risqué. Grille de risque : …'], cles: ['risque'] }];
  const held = simpleView({ ...base, specs: [spec({ text: sansQuestion })], waiting, hashOf });
  const accord = { id: 'SPEC-0003', titre: 'Export en PDF', hash: hashOf(sansQuestion), local: true, branch: null, thread: null };
  assert.deepEqual(held.todo[0].accord, accord);
  assert.deepEqual(held.work[0].accord, accord);
  assert.match(held.todo[0].objectif, /télécharger sa facture/);
  assert.deepEqual(held.todo[0].raisons, ['Claude juge ce changement risqué : il veut ton accord avant de commencer.']);

  const libre = simpleView({ ...base, specs: [spec({ text: sansQuestion })], hashOf });
  assert.equal(libre.work[0].stage.key, 'compris');
  assert.deepEqual(libre.work[0].accord, accord, 'sans attente notée, l\'accord reste possible (garde-fous inactifs)');

  const question = simpleView({ ...base, specs: [spec()], hashOf });
  assert.equal(question.todo[0].accord, null, 'on répond d\'abord aux questions');
  assert.equal(question.work[0].accord, null);

  for (const statut of ['approuvée', 'en cours', 'en revue', 'terminée', 'abandonnée']) {
    const v = simpleView({ ...base, specs: [spec({ text: sansQuestion, statut })], hashOf });
    assert.deepEqual([...v.work, ...v.todo].filter((x) => x.accord), [], statut);
  }
  assert.equal(simpleView({ ...base, specs: [spec({ text: sansQuestion })] }).work[0].accord, null, 'sans empreinte, pas d\'accord possible');
  assert.equal(simpleView({ ...base, specs: [{ id: 'SPEC-0009', titre: '', statut: 'brouillon', text: '## 1. Objectif\n' }], hashOf }).work[0].accord, null, 'rien à approuver tant que Claude n\'a rien écrit');
});

test('simpleView : l\'accord sur une spec qui vit sur la branche d\'un fil dit quelle branche ouvrir et où revenir', () => {
  const hashOf = () => 'abc';
  const branches = { git: true, remote: 'origin', base: 'main', current: 'main', onBase: true, behind: 0, branches: [
    { name: 'claude/fil-1', current: false, thread: 'https://claude.ai/code/session_1', pr: null, specs: [spec({ text: sansQuestion })] },
  ] };
  const v = simpleView({ ...base, branches, hashOf });
  assert.deepEqual(v.work[0].accord, { id: 'SPEC-0003', titre: 'Export en PDF', hash: 'abc', local: false, branch: 'claude/fil-1', thread: 'https://claude.ai/code/session_1' });
  assert.equal(v.home, 'main');
  assert.equal(simpleView(base).home, null);
});

test('simpleView : un accord resté sur cet ordinateur, dossier ouvert sur la branche d\'un fil, est proposé à l\'envoi', () => {
  const on = (over) => ({ git: true, remote: 'origin', base: 'main', current: 'claude/fil-1', onBase: false, behind: 0, toSend: { files: [' M docs/specs/SPEC-0003.md'], commits: 0 },
    branches: [{ name: 'claude/fil-1', current: true, thread: 'https://claude.ai/code/session_1', pr: null, specs: [spec({ text: sansQuestion, statut: 'approuvée' })] }], ...over });
  const v = simpleView({ ...base, branches: on(), specs: [spec({ text: sansQuestion, statut: 'approuvée' })] });
  assert.deepEqual(v.todo.filter((t) => t.kind === 'envoi'), [{ kind: 'envoi', branch: 'claude/fil-1', base: 'main', thread: 'https://claude.ai/code/session_1' }]);
  const commis = simpleView({ ...base, branches: on({ toSend: { files: [], commits: 1 } }) });
  assert.equal(commis.todo.filter((t) => t.kind === 'envoi').length, 1, 'enregistré mais pas encore poussé');
  const rien = simpleView({ ...base, branches: on({ toSend: { files: [], commits: 0 } }) });
  assert.deepEqual(rien.todo.filter((t) => t.kind === 'envoi'), []);
  const sansFil = on(); sansFil.branches[0].thread = null;
  assert.deepEqual(simpleView({ ...base, branches: sansFil }).todo.filter((t) => t.kind === 'envoi'), [], 'une branche de travail locale n\'est pas un accord en attente');
  const surMain = on({ current: 'main', onBase: true }); surMain.branches[0].current = false;
  assert.deepEqual(simpleView({ ...base, branches: surMain }).todo.filter((t) => t.kind === 'envoi'), []);
});

test('simpleNudge : après un accord, le fil reprend avec la commande du mode simple ; sinon le message habituel', () => {
  const text = simpleNudge('claude/fil-1', { approved: ['SPEC-0003'], running: [], review: [] });
  assert.match(text, /^Tu as mon accord sur SPEC-0003 : il est sur la branche claude\/fil-1\./);
  assert.match(text, /reprends avec \/s-dal:auto\.$/);
  assert.doesNotMatch(text, /implement/);
  assert.equal(simpleNudge('claude/fil-1', { approved: [], running: ['SPEC-0003'], review: [] }), null);
  assert.equal(simpleNudge('claude/fil-1'), null);
});

test('unsentView : ce qui a été réglé ou validé ici et n\'est pas encore sur GitHub, dit en clair', () => {
  assert.equal(unsentView(null), null);
  assert.equal(unsentView({ files: [], commits: 0, side: null }), null);
  const names = ['project.config.json', 'CLAUDE.md', '.claude/settings.json', 'checks/integrity.lock'];
  assert.deepEqual(unsentView({ files: names, commits: 0, side: null, base: 'main' }),
    { toSend: true, what: ['les réglages du projet', 'les consignes données à Claude', 'un réglage de Claude Code', 'ta validation des fichiers de règles'], names, saved: false, side: null, base: 'main' });
  assert.deepEqual(unsentView({ files: ['.claude/hooks/a.mjs', '.claude/hooks/b.mjs'], commits: 0 }).what, ['un garde-fou'], 'pas de doublon');
  assert.deepEqual(unsentView({ files: [], commits: 1, base: 'main' }), { toSend: true, what: [], names: [], saved: true, side: null, base: 'main' });
  const side = { branch: 'reglages/20261130-160052', base: 'main', link: null };
  assert.deepEqual(unsentView({ files: [], commits: 0, side, base: 'main' }), { toSend: false, what: [], names: [], saved: false, side, base: 'main' }, 'déjà parti sur une branche : il reste à la fusionner');
});

test('simpleView : des réglages pas encore envoyés deviennent une action, après les fichiers de règles à valider', () => {
  const settings = { files: ['project.config.json', 'checks/integrity.lock'], commits: 0, base: 'main' };
  const v = simpleView({ ...base, settings, integrity: [{ file: 'CLAUDE.md', change: 'modifié', hash: 'abc' }] });
  assert.deepEqual(v.todo.map((t) => t.kind), ['regles', 'reglages']);
  assert.deepEqual(v.todo[1].what, ['les réglages du projet', 'ta validation des fichiers de règles']);
  assert.deepEqual(v.todo[1].names, settings.files);
  assert.equal(v.headline.tone, 'toi');
  assert.deepEqual(simpleView({ ...base, settings: { files: [], commits: 0, side: null } }).todo, []);
  const merged = simpleView({ ...base, settings: { files: [], commits: 0, side: { branch: 'reglages/x', base: 'main', link: null }, base: 'main' } });
  assert.deepEqual(merged.todo.map((t) => [t.kind, t.toSend, t.side.branch]), [['reglages', false, 'reglages/x']]);
});
