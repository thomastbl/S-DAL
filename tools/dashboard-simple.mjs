// Tableau de bord du mode simple : ce que voit quelqu'un qui demande son travail à Claude avec ses mots et ne lit pas
// le code. Ce module ne lit aucun fichier : il transforme l'état du projet (specs, branches, contrôles, fichiers de
// gouvernance) en quatre réponses — ce qui t'attend, ce que Claude a compris et où il en est, ce qui est livré, et si
// les contrôles sont verts. Le serveur (dashboard.mjs) lui donne l'état ; la page (dashboard/simple.js) l'affiche.

export const MODES = ['simple', 'complet'];
/** Le mode de travail du projet. Tout ce qui n'est pas « simple » est le mode complet, réglage absent compris. */
export const modeOf = (cfg) => (cfg?.mode === 'simple' ? 'simple' : 'complet');

const clean = (text) => String(text).replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim();
// Le texte d'exemple du gabarit de spec, laissé tel quel, n'est pas un objectif.
const PLACEHOLDER = /^Ce que l'utilisateur ou le joueur pourra faire après ce changement/;

/** Découpe une spec en sections « ## … » : [{ title, lines }]. */
function sections(text) {
  const out = [];
  let inCode = false;
  for (const line of String(text).replace(/^---[\s\S]*?\n---\n?/, '').split('\n')) {
    if (/^```/.test(line)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const head = line.match(/^##\s+(.*)$/);
    if (head) out.push({ title: head[1].trim(), lines: [] }); else if (out.length) out[out.length - 1].lines.push(line);
  }
  return out;
}
const find = (list, number, word) => list.find((s) => new RegExp(`^${number}\\.`).test(s.title) || word.test(s.title));

function scope(section) {
  const buckets = { inclus: [], exclu: [] };
  let current = null;
  for (const line of section?.lines ?? []) {
    const head = line.match(/^\s*[-*]\s+\*\*(Inclus|Exclu)\*\*[^:]*:?\s*(.*)$/i);
    if (head) { current = buckets[head[1].toLowerCase()]; if (clean(head[2])) current.push(clean(head[2])); continue; }
    const item = line.match(/^\s+[-*]\s+(.*)$/);
    if (item && current && clean(item[1])) current.push(clean(item[1]));
  }
  return buckets;
}

/** Ce qu'une spec dit, en clair : l'objectif, ce qui est inclus ou non, les critères, les questions posées à l'humain. */
export function plainSpec(text) {
  const all = sections(text);
  const asIs = clean((find(all, 0, /demande d'origine/i)?.lines ?? []).join(' ')).replace(/^[«"]\s*|\s*[»"]$/g, '');
  const goal = clean((find(all, 1, /objectif/i)?.lines ?? []).filter((l) => !/^\s*<!--/.test(l)).join(' '));
  const { inclus, exclu } = scope(find(all, 2, /périmètre/i));
  const body = String(text);
  const criteres = [...body.matchAll(/^\s*-\s*\[([ xX])\]\s*\**(CA-\d+)\**([^\n]*)/gm)]
    .map((m) => ({ ca: m[2], done: m[1] !== ' ', manual: /\(manuel\)/i.test(m[3]), text: clean(m[3].replace(/\(manuel\)/i, '')) }));
  const asked = all.find((s) => /^questions?\b/i.test(s.title.replace(/^\d+\.\s*/, '')));
  const questions = [...(asked?.lines ?? []).join('\n').matchAll(/^\s*-\s*\[([ xX])\]\s*(?:\**(Q\d+)\**)?\s*([^\n]+)/gm)]
    .map((m, i) => ({ id: m[2] ?? `Q${i + 1}`, done: m[1] !== ' ', text: clean(m[3]) }));
  const tasks = [...body.matchAll(/^- \[([ xX])\] T\d+/gm)];
  return {
    demande: asIs, objectif: PLACEHOLDER.test(goal) ? '' : goal, inclus, exclu, criteres, questions,
    taches: { done: tasks.filter((m) => m[1] !== ' ').length, total: tasks.length },
  };
}

export const reviewPassed = (review, minScore = 70) => Boolean(review) && review.verdict !== 'REFUSÉ' && !review.bloquants && review.score >= minScore;

// Le parcours d'une demande en mode simple. Les étapes sont celles de la spec, dites avec les mots de l'humain.
export const TRACK = [['compris', 'Compris'], ['code', 'Tests et code'], ['relecture', 'Relecture'], ['fusion', 'À fusionner'], ['livre', 'Livré']];
const STAGES = {
  question: { index: 0, who: 'toi', label: 'Claude attend ta réponse' },
  compris: { index: 0, who: 'claude', label: 'Claude écrit ce qu\'il a compris' },
  code: { index: 1, who: 'claude', label: 'Claude écrit les tests, puis le code' },
  relecture: { index: 2, who: 'claude', label: 'Un autre modèle relit le travail' },
  fusion: { index: 3, who: 'toi', label: 'Prêt : à toi de fusionner' },
  livre: { index: 4, who: null, label: 'Livré' },
  abandon: { index: -1, who: null, label: 'Abandonné' },
};
const stage = (key) => ({ key, ...STAGES[key] });

/**
 * Où en est une demande. `unmerged` : la spec vit sur une branche dont la PR n'est pas fusionnée.
 * `merged` : elle est sur la branche principale, donc sa PR est déjà fusionnée même si son statut n'a pas été clos.
 * `held` : Claude n'a pas pu l'engager seul (risque, taille) et attend l'accord de l'humain.
 */
export function stageOf(spec, { minScore = 70, unmerged = false, merged = false, held = false } = {}) {
  if (spec.statut === 'abandonnée') return stage('abandon');
  if (spec.statut === 'terminée') return stage(unmerged ? 'fusion' : 'livre');
  if (spec.statut === 'en revue') return stage(merged ? 'livre' : reviewPassed(spec.review, minScore) ? 'fusion' : 'relecture');
  if (spec.statut === 'approuvée' || spec.statut === 'en cours') return stage('code');
  return stage(held || plainSpec(spec.text ?? '').questions.some((q) => !q.done) ? 'question' : 'compris');
}

// Les contrôles, regroupés par ce qu'ils protègent. Un identifiant inconnu (contrôle ajouté plus tard) va dans « autres ».
const FAMILIES = [
  ['regles', 'Les règles du projet sont intactes', ['integrity', 'config', 'skills-audit', 'conformite', 'prompts']],
  ['prevu', 'Le travail suit ce qui était prévu', ['spec-link', 'spec-approval', 'spec-coverage', 'review', 'diff-size']],
  ['fonctionne', 'Le code fonctionne', ['tests', 'types', 'lint', 'perf']],
  ['range', 'Le code est bien rangé', ['architecture', 'modularity', 'no-comments', 'readability', 'duplication', 'custom-rules']],
  ['securite', 'Aucun secret ni faille connue', ['secrets', 'security']],
  ['memoire', 'La mémoire du projet est en ordre', ['context-budget', 'memory']],
  ['autres', 'Autres contrôles', []],
];
const TONE = { échec: 'rouge', avertissement: 'avert', ok: 'ok', ignoré: 'ignore' };
const worst = (states) => (states.includes('rouge') ? 'rouge' : states.includes('avert') ? 'avert' : 'ok');

/** L'état des contrôles, lisible sans connaître leurs noms. */
export function healthView(checks) {
  if (!checks?.results) return { state: 'inconnu', at: null, families: [] };
  const known = new Set(FAMILIES.flatMap((f) => f[2]));
  const families = FAMILIES.map(([key, label, ids]) => {
    const items = checks.results.filter((r) => (key === 'autres' ? !known.has(r.id) : ids.includes(r.id)))
      .map((r) => ({ id: r.id, label: r.label, state: TONE[r.state] ?? 'ignore', summary: r.summary ?? '', details: r.state === 'ok' ? '' : r.details ?? '' }));
    return { key, label, items, state: worst(items.map((i) => i.state)) };
  }).filter((f) => f.items.length);
  return { state: worst(families.map((f) => f.state)), at: checks.t ?? null, families };
}

const KINDS = [
  [/^checks\/integrity\.lock$/, 'ta validation des fichiers de règles'],
  [/^project\.config\.json$/, 'les réglages du projet'],
  [/^(CLAUDE|AGENTS)\.md$/, 'les consignes données à Claude'],
  [/^docs\/architecture\.md$/, 'les règles d\'architecture'],
  [/^docs\/(quality\/|CONFORMITE\.md$)/, 'un critère de qualité'],
  [/^\.claude\/hooks\//, 'un garde-fou'],
  [/^\.claude\/(skills|agents)\//, 'une commande ou un sous-agent de Claude'],
  [/^\.claude\//, 'un réglage de Claude Code'],
  [/^\.mcp\.json$/, 'un réglage de Claude Code'],
  [/^checks\//, 'un contrôle automatique'],
  [/^\.git(hub|hooks)\//, 'une vérification avant envoi ou sur GitHub'],
  [/^(tools|scripts|presets|plugin|\.claude-plugin)\/|^(S-DAL|Tableau-de-bord)\./, 'un outil de S-DAL'],
];
/** Ce qu'est un fichier de gouvernance, pour quelqu'un qui ne connaît pas l'arborescence. */
export const fileKind = (file) => (KINDS.find(([re]) => re.test(file)) ?? [null, 'un fichier protégé'])[1];

/**
 * Ce que l'humain a réglé ou validé sur cet ordinateur et qui n'est pas encore sur GitHub, dit en clair. `null` : rien.
 * `what` : la nature des fichiers, sans doublon ; `names` : leurs noms ; `saved` : déjà enregistré ici, il ne reste
 * qu'à envoyer ; `side` : déjà parti sur une branche que l'humain doit fusionner (branche principale protégée).
 */
export function unsentView(settings) {
  const names = settings?.files ?? [];
  const side = settings?.side ?? null;
  const toSend = names.length > 0 || Boolean(settings?.commits);
  if (!toSend && !side) return null;
  return { toSend, what: [...new Set(names.map(fileKind))], names, saved: toSend && !names.length, side, base: settings.base ?? null };
}

const num = (id) => Number(String(id).replace(/\D/g, ''));

/** Les demandes du projet : celles du dossier local, puis celles qui vivent encore sur la branche d'un fil. */
function requests({ specs, branches, minScore, held }) {
  const onBase = Boolean(branches?.remote && branches.onBase);
  const here = (branches?.branches ?? []).find((br) => br.current) ?? null;
  // Sur une branche de travail, seules les specs que la branche apporte attendent sa PR : les autres sont déjà livrées.
  const brought = new Set((here?.specs ?? []).map((s) => s.id));
  const local = specs.map((s) => ({ ...s, local: true, branch: here?.name ?? null, pr: here?.pr ?? null, thread: here?.thread ?? null,
    stage: stageOf(s, { minScore, merged: onBase, unmerged: Boolean(here?.pr) && brought.has(s.id), held: held.has(s.id) }) }));
  const seen = new Set(local.map((s) => s.id));
  const far = [];
  for (const br of (branches?.branches ?? []).filter((b) => !b.current)) {
    for (const s of br.specs ?? []) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      far.push({ ...s, local: false, branch: br.name, pr: br.pr ?? null, thread: br.thread ?? null, stage: stageOf(s, { minScore, unmerged: true }) });
    }
  }
  return [...local, ...far];
}

function mergeState(pr, github) {
  if (!pr) {
    return { canMerge: false, blocked: github === 'prêt' ? 'La PR n\'est pas encore visible ici. Clique sur Actualiser dans un instant.'
      : 'Fusionne sa PR sur GitHub : l\'outil GitHub n\'est pas installé ou pas connecté sur cet ordinateur, ce tableau de bord ne voit donc pas les PR.' };
  }
  if (pr.checks === 'en échec') {
    const names = (pr.failed ?? []).filter((f) => !f.notStarted).map((f) => f.name).join(', ');
    return { canMerge: false, blocked: `Une vérification a échoué sur GitHub (${names || 'voir la PR'}) : Claude doit corriger avant la fusion.` };
  }
  if (pr.checks === 'en cours') return { canMerge: false, blocked: 'Les vérifications tournent encore sur GitHub. Reviens dans quelques minutes.' };
  if (pr.checks === 'non démarrées' && !pr.local?.ok) return { canMerge: false, verify: true, blocked: 'GitHub n\'a pas lancé ses vérifications. Passe-les sur cet ordinateur avant de fusionner.' };
  if (github !== 'prêt') return { canMerge: false, blocked: 'Fusionne sur GitHub : l\'outil GitHub n\'est pas connecté sur cet ordinateur.' };
  return { canMerge: true, blocked: null };
}

/**
 * Peut-on fusionner la PR de cette branche en mode simple ? Une spec relue y reste « en revue » jusqu'à la fusion :
 * il faut donc que le reviewer l'ait acceptée. Dans le doute (branche introuvable), c'est non.
 */
export function mergeGuard(branches, branch, minScore = 70) {
  const found = (branches?.branches ?? []).find((br) => br.name === branch);
  if (!found) return { ok: false, error: 'Fusion refusée : cette branche n\'est pas dans la liste des branches en attente. Clique sur Actualiser, ou fusionne sa PR sur GitHub.' };
  const unread = (found.specs ?? []).filter((sp) => sp.statut === 'en revue' && !reviewPassed(sp.review, minScore)).map((sp) => sp.id);
  if (unread.length) return { ok: false, error: `Fusion refusée : la relecture indépendante de ${unread.join(', ')} n'est pas encore passée.` };
  return { ok: true };
}

/**
 * Ce que l'humain dit au fil d'une branche après avoir donné son accord en mode simple : c'est la commande du mode
 * simple qui reprend, pas /implement. `null` : pas de texte propre au mode simple, le message habituel convient.
 */
export function simpleNudge(branch, { approved = [] } = {}) {
  if (!approved.length) return null;
  return `Tu as mon accord sur ${approved.join(', ')} : il est sur la branche ${branch}. Récupère la branche (git pull), puis reprends avec /s-dal:auto.`;
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

// Les raisons notées par le moteur du mode simple s'adressent à Claude : on les redit à l'humain. Une question ouverte
// n'est pas reprise ici, elle est déjà affichée avec les questions de la spec.
const REASONS = [
  [/^Q\d+ — /, () => null],
  [/^Changement risqué/, () => 'Claude juge ce changement risqué : il veut ton accord avant de commencer.'],
  [/^Sujet sensible \(([^)]*)\)/, (m) => `Ta demande touche un sujet sensible (${m[1]}) : Claude veut ta confirmation avant de commencer.`],
  [/^Chantier trop gros : (\d+) tâches/, (m) => `C'est un gros chantier (${m[1]} tâches) : Claude te propose de le découper, ou de tout faire d'un coup si tu préfères.`],
];
/** Pourquoi Claude attend l'humain, dit pour l'humain. `null` : rien à afficher. Une raison inconnue est gardée telle quelle. */
export function plainReason(text) {
  const raw = clean(text);
  for (const [re, say] of REASONS) { const m = raw.match(re); if (m) return say(m); }
  return raw || null;
}

/**
 * L'humain peut-il donner lui-même son accord à cette demande, depuis cette page ? Il faut un brouillon que Claude a
 * fini d'écrire (un objectif ou des critères), sans question ouverte, et l'empreinte du contrat affiché : l'accord
 * porte sur ce texte-là. `local` : la spec est dans le dossier de cet ordinateur ; sinon elle vit sur `branch`.
 */
function agreement(s, hash) {
  const written = Boolean(s.plain.objectif || s.plain.criteres.length);
  if (s.statut !== 'brouillon' || !hash || !written || s.plain.questions.some((q) => !q.done) || (!s.local && !s.branch)) return null;
  return { id: s.id, titre: s.titre || s.id, hash, local: s.local, branch: s.branch, thread: s.thread ?? null };
}

function headline({ todo, work, health }) {
  const busy = work.filter((w) => w.stage.who === 'claude');
  const sub = busy.length ? `Claude travaille sur « ${busy[0].titre} »${busy.length > 1 ? ` et ${plural(busy.length - 1, 'autre demande', 'autres demandes')}` : ''} : ${busy[0].stage.label.replace(/^Claude /, 'il ').replace(/^Un autre modèle relit le travail$/, 'relecture en cours')}.` : '';
  if (todo.length) return { tone: 'toi', text: todo.length > 1 ? `${todo.length} choses attendent ton action` : 'Une chose attend ton action', sub };
  if (busy.length) return { tone: 'claude', text: 'Rien n\'attend ton action', sub };
  return { tone: 'calme', text: 'Tout est calme', sub: health.state === 'inconnu' ? 'Dis à Claude ce que tu veux, avec tes mots. Ce qu\'il a compris s\'affichera ici.' : 'Rien en cours. Dis à Claude ce que tu veux ensuite, avec tes mots.' };
}

/** Tout ce que la page du mode simple affiche. */
export function simpleView({ specs = [], branches = null, integrity = [], checks = null, checksRunning = false, guards = [], roadmap = [], minScore = 70, archived = 0, waiting = [], hashOf = () => null, settings = null }) {
  // Demandes que Claude n'a pas engagées seul (.claude/state/attente-humain.json), tant que l'humain n'a pas répondu.
  const reasons = new Map(waiting.filter((w) => w?.spec && !w.answeredAt).map((w) => [w.spec, (w.raisons ?? []).map(String)]));
  const all = requests({ specs, branches, minScore, held: new Set(reasons.keys()) }).map((s) => ({ ...s, plain: plainSpec(s.text ?? '') }))
    .map((s) => ({ ...s, accord: agreement(s, hashOf(s.text ?? '')) }));
  const card = (s) => ({ id: s.id, titre: s.titre || s.id, statut: s.statut, stage: s.stage, plain: s.plain, review: s.review ?? null, local: s.local, branch: s.branch, thread: s.thread, pr: s.pr ? { number: s.pr.number, url: s.pr.url } : null, accord: s.accord });
  const work = all.filter((s) => s.stage.index >= 0 && s.stage.key !== 'livre').sort((a, b) => b.stage.index - a.stage.index || num(a.id) - num(b.id)).map(card);
  const done = all.filter((s) => s.stage.key === 'livre').sort((a, b) => num(b.id) - num(a.id)).map((s) => ({ id: s.id, titre: s.titre || s.id, objectif: s.plain.objectif }));
  const health = { ...healthView(checks), running: Boolean(checksRunning), guards: guards.length };

  const todo = [];
  if (integrity.length) todo.push({ kind: 'regles', files: integrity.map((f) => ({ ...f, kind: fileKind(f.file) })) });
  // Réglages et validations faits ici : les fils Claude en ligne ne les voient qu'une fois sur GitHub.
  const ownSettings = unsentView(settings);
  if (ownSettings) todo.push({ kind: 'reglages', ...ownSettings });
  for (const s of all.filter((x) => x.stage.key === 'question')) {
    todo.push({ kind: 'question', spec: s.id, titre: s.titre || s.id, questions: s.plain.questions.filter((q) => !q.done), raisons: (reasons.get(s.id) ?? []).map(plainReason).filter(Boolean),
      demande: s.plain.demande, objectif: s.plain.objectif, thread: s.thread, accord: s.accord });
  }
  // Une PR à fusionner par branche : plusieurs specs d'une même branche partent ensemble.
  const ready = all.filter((s) => s.stage.key === 'fusion');
  for (const key of [...new Set(ready.map((s) => s.branch ?? s.id))]) {
    const group = ready.filter((s) => (s.branch ?? s.id) === key);
    const pr = group[0].pr;
    todo.push({ kind: 'fusion', branch: group[0].branch, titre: group.map((s) => s.titre || s.id).join(', '), specs: group.map((s) => s.id), objectif: group[0].plain.objectif,
      manual: group.flatMap((s) => s.plain.criteres.filter((c) => c.manual).map((c) => ({ ...c, spec: s.id, local: s.local }))),
      review: group[0].review ?? null, thread: group[0].thread, pr: pr ?? null, pulls: branches?.pulls ?? null, ...mergeState(pr, branches?.github) });
  }
  // Une branche sans spec dont la PR attend l'humain (vision, feuille de route, décision écrite par un fil).
  for (const br of (branches?.branches ?? []).filter((b) => !(b.specs ?? []).length && b.step?.key === 'fusionner' && b.pr)) {
    todo.push({ kind: 'fusion', branch: br.name, titre: br.pr.title || `Ce fil a écrit ${(br.docs ?? []).join(', ')}`, specs: [], objectif: (br.docs ?? []).length ? `Ce fil a écrit ${br.docs.join(', ')}.` : '', manual: [], review: null,
      thread: br.thread ?? null, pr: br.pr, pulls: branches?.pulls ?? null, ...mergeState(br.pr, branches?.github) });
  }
  const red = health.families.flatMap((f) => f.items).filter((i) => i.state === 'rouge' && i.id !== 'integrity');
  const claudeBusy = work.some((w) => w.stage.who === 'claude');
  if (red.length && !claudeBusy) {
    todo.push({ kind: 'controles', items: red.map((i) => ({ label: i.label, summary: i.summary })),
      message: `Les contrôles sont rouges : ${red.map((i) => `${i.label} (${i.summary})`).join(' ; ')}. Corrige-les, puis relance les contrôles.` });
  }
  // Un accord donné depuis cette page sur la branche d'un fil part aussitôt. S'il est resté ici (envoi refusé, page
  // fermée trop tôt), le dossier est encore ouvert sur cette branche avec quelque chose à envoyer : on le propose.
  const here = (branches?.branches ?? []).find((br) => br.current);
  const unsent = (branches?.toSend?.files ?? []).length + (branches?.toSend?.commits ?? 0);
  if (branches?.remote && !branches.onBase && here?.thread && unsent) todo.push({ kind: 'envoi', branch: here.name, base: branches.base ?? null, thread: here.thread });
  // Le retard du dossier ne se rattrape que depuis la branche principale : ailleurs, ce n'est pas une action possible.
  if (branches?.behind && branches.onBase) todo.push({ kind: 'retard', behind: branches.behind, base: branches.base });

  return {
    headline: headline({ todo, work, health }), todo, work, done: done.slice(0, 12), doneTotal: done.length, archived,
    health, next: roadmap.filter((f) => !f.spec).map((f) => ({ id: f.id, titre: f.titre, texte: f.texte ?? '' })),
    track: TRACK.map(([key, label]) => ({ key, label })),
    // La branche ouverte dans le dossier de cet ordinateur : on y revient après un accord donné sur la branche d'un fil.
    home: branches?.current ?? null,
  };
}
