/**
 * État d'une affaire déduit du workflow de ses tâches liées.
 *
 * Le classement suit les étapes réelles des tâches (fiche affaire et planning,
 * cf. apps/api/services/planning/taskPhaseOrder.js) :
 *   préparation → Prête
 *   chargement → Chargée
 *   départ / livraison / installation / montage → Livrée
 *   récupération / enlèvement / retour client / retour → Récupérée
 *   déchargement / décharge → Déchargée
 *
 * Les tâches du planning en section `courses` portent leur type dans le titre
 * (« 🚚 Livraison », « 📥 Récupération », « ↩️ Retour »…) : le premier mot-clé
 * reconnu du titre décide de l'étape, sinon la tâche vaut Livrée.
 *
 * Une étape est atteinte quand toutes ses tâches non annulées sont terminées.
 * Une installation, un montage ou un démontage terminé confirme aussi la
 * livraison, sans exiger qu'il soit terminé pour la valider.
 * Les tâches hors workflow (RDV, priorités, divers) et les tâches annulées
 * sont ignorées. L'état retenu est l'étape la plus avancée atteinte.
 */

// Couleurs des badges : texte foncé sur fond pastel, contraste >= 6:1 (WCAG AA).
export const AFFAIRE_TASK_STATES = [
  { key: 'en_attente', label: 'En attente', order: 0, color: '#475569', bg: '#f1f5f9' },
  { key: 'prete', label: 'Prête', order: 1, color: '#3730a3', bg: '#eef2ff' },
  { key: 'chargee', label: 'Chargée', order: 2, color: '#92400e', bg: '#fef3c7' },
  { key: 'livree', label: 'Livrée', order: 3, color: '#1e40af', bg: '#dbeafe' },
  { key: 'recuperee', label: 'Récupérée', order: 4, color: '#155e75', bg: '#cffafe' },
  { key: 'dechargee', label: 'Déchargée', order: 5, color: '#065f46', bg: '#d1fae5' },
];

const PREP_SECTIONS = [
  'prep_locations',
  'prep_prestations',
  'prep_ventes',
  'prep_installations',
  'prep_tournees',
];

const SECTION_CATEGORIES = new Map([
  ...PREP_SECTIONS.map((section) => [section, { state: 'prete' }]),
  ['chargement', { state: 'chargee' }],
  ...['depart', 'livraison', 'retrait_client'].map((section) => [section, { state: 'livree' }]),
  ...['installation', 'montage', 'demontage'].map((section) => [
    section,
    { state: 'livree', evidence: true },
  ]),
  ...['recuperation', 'enlevement', 'retour', 'retour_client'].map((section) => [
    section,
    { state: 'recuperee' },
  ]),
  ...['dechargement', 'decharge'].map((section) => [section, { state: 'dechargee' }]),
]);

// Le premier mot-clé trouvé dans le titre donne l'étape. Exemple :
// « 🚚 Livraison — récup andrézieux + liv » reste Livrée (livraison en tête).
const TITLE_RULES = [
  { pattern: /\bretour client\b/, state: 'recuperee' },
  { pattern: /\bdechargement\b|\bdecharge\b/, state: 'dechargee' },
  { pattern: /\b(recuperation|recup|retour)\b|\benlevement\b/, state: 'recuperee' },
  { pattern: /\bretrait client\b|\blivraison\b/, state: 'livree' },
  { pattern: /\bchargement\b/, state: 'chargee' },
  { pattern: /\b(prepa|prepas|preparation|preparations)\b/, state: 'prete' },
  { pattern: /\bdepart\b/, state: 'livree' },
  { pattern: /\b(installation|montage|demontage)\b/, state: 'livree', evidence: true },
];

const normalize = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Étape décrite par le titre seul (sections « courses » ou hors workflow). */
function classifyTitle(title) {
  const text = normalize(title);
  if (!text) return null;
  let best = null;
  let bestIndex = Infinity;
  for (const rule of TITLE_RULES) {
    const match = rule.pattern.exec(text);
    if (match && match.index < bestIndex) {
      bestIndex = match.index;
      best = { state: rule.state, evidence: rule.evidence };
    }
  }
  return best;
}

/** Catégorie d'état d'une tâche, ou null si elle est hors workflow. */
function classifyTask(task) {
  const section = normalize(task?.section).trim();
  if (section === 'courses') return classifyTitle(task?.title) || { state: 'livree' };
  return SECTION_CATEGORIES.get(section) || classifyTitle(task?.title);
}

/**
 * Retourne l'état du workflow d'une affaire à partir de ses tâches liées.
 * @param {Array<{section?: string, title?: string, status?: string}>} tasks
 */
export function getAffaireTaskState(tasks = []) {
  const groups = new Map();
  let evidenceDone = false;

  for (const task of Array.isArray(tasks) ? tasks : []) {
    const status = String(task?.status || 'pending').toLowerCase();
    if (status === 'cancelled') continue;
    const category = classifyTask(task);
    if (!category) continue;
    if (category.evidence) {
      if (status === 'done') evidenceDone = true;
      continue;
    }
    const group = groups.get(category.state) || { total: 0, done: 0 };
    group.total += 1;
    if (status === 'done') group.done += 1;
    groups.set(category.state, group);
  }

  const isComplete = (stateKey) => {
    const group = groups.get(stateKey);
    return Boolean(group && group.total > 0 && group.done === group.total);
  };

  let current = AFFAIRE_TASK_STATES[0];
  for (const state of AFFAIRE_TASK_STATES.slice(1)) {
    const reached = isComplete(state.key) || (state.key === 'livree' && evidenceDone);
    if (reached) current = state;
  }
  return current;
}
