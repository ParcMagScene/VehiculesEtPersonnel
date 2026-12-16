// ─────────────────────────────────────────────────────────────
// services/planning/taskPhaseOrder.js
// Ordre des phases d'une affaire dans le planning.
//
// Une tâche ne peut pas être programmée avant une tâche d'une phase
// antérieure de la même affaire. L'ordre est :
//   préparation → chargement → départ / livraison → installation →
//   démontage → récupération / retour → déchargement
//
// La préparation est optionnelle : s'il n'y a pas de préparation
// programmée, les autres phases ne sont pas bloquées.
// ─────────────────────────────────────────────────────────────

/**
 * Phases d'une affaire, dans l'ordre du terrain.
 * `sections` = valeurs de task_assignments.section.
 * `pattern` = repli sur le titre (tâches manuelles, sections absentes).
 */
export const TASK_PHASES = Object.freeze([
  {
    key: 'preparation',
    label: 'préparation',
    sections: [
      'prep_locations',
      'prep_prestations',
      'prep_ventes',
      'prep_installations',
      'prep_tournees',
    ],
    pattern: /\b(prepa|prepas|preparation|preparations)\b/,
  },
  {
    key: 'chargement',
    label: 'chargement',
    sections: ['chargement'],
    pattern: /\bchargement\b/,
  },
  {
    key: 'route',
    label: 'départ / livraison',
    sections: ['depart', 'livraison', 'courses', 'retrait_client'],
    pattern: /\b(depart|livraison|retrait client)\b/,
  },
  {
    key: 'installation',
    label: 'installation',
    sections: ['installation', 'montage'],
    pattern: /\b(installation|montage)\b/,
  },
  {
    key: 'demontage',
    label: 'démontage',
    sections: ['demontage', 'enlevement'],
    pattern: /\b(demontage|enlevement)\b/,
  },
  {
    key: 'retour',
    label: 'récupération / retour',
    sections: ['recuperation', 'retour', 'retour_client'],
    pattern: /\b(recuperation|recup|retour)\b/,
  },
  {
    key: 'dechargement',
    label: 'déchargement',
    sections: ['dechargement', 'decharge'],
    pattern: /\b(dechargement|decharge)\b/,
  },
]);

const PHASE_BY_SECTION = new Map();
TASK_PHASES.forEach((phase, rank) => {
  for (const section of phase.sections) PHASE_BY_SECTION.set(section, { ...phase, rank });
});

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Phase d'une tâche, ou null si la section n'entre pas dans le workflow.
 * @param {string} [section]
 * @param {string} [title]
 * @returns {{ key: string, label: string, rank: number } | null}
 */
export function getTaskPhase(section, title) {
  const bySection = PHASE_BY_SECTION.get(normalize(section));
  if (bySection) return bySection;
  const text = normalize(title);
  if (!text) return null;
  for (const [rank, phase] of TASK_PHASES.entries()) {
    if (phase.pattern.test(text)) return { ...phase, rank };
  }
  return null;
}

/** Créneau d'une tâche : sa date, et son heure si elle en a une. */
export function taskSlot({ date, time } = {}) {
  return { date: date || '', time: time || null };
}

/**
 * Vrai si `a` est strictement avant `b`.
 * Deux tâches le même jour sans heure ne sont pas comparables : on
 * laisse passer (l'ordre dans la journée n'est pas connu).
 */
export function isSlotBefore(a, b) {
  if (!a?.date || !b?.date) return false;
  if (a.date !== b.date) return a.date < b.date;
  if (!a.time || !b.time) return false;
  return a.time < b.time;
}

/** `{date:'2026-12-12', time:'14:00'}` → `12/12 14:00`. */
function formatSlot(slot) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(slot?.date || ''));
  if (!match) return '—';
  return slot.time ? `${match[3]}/${match[2]} ${slot.time}` : `${match[3]}/${match[2]}`;
}

/**
 * Vérifie qu'une tâche respecte l'ordre des phases de son affaire.
 * @param {import('better-sqlite3').Database} database
 * @param {{ taskId?: string|null, affaireNum?: string|null, section?: string, title?: string,
 *           date?: string, time?: string|null, status?: string }} task
 * @returns {string|null} message d'erreur, ou null si l'ordre est respecté
 */
export function checkTaskPhaseOrder(
  database,
  { taskId = null, affaireNum, section, title, date, time, status } = {},
) {
  if (!affaireNum || !date) return null;
  if (String(status || 'pending') === 'cancelled') return null;
  const phase = getTaskPhase(section, title);
  if (!phase) return null;

  const rows = database
    .prepare(
      `SELECT id, section, title, date, time, period
         FROM task_assignments
        WHERE affaire_num = ?
          AND deleted_at IS NULL
          AND COALESCE(status, 'pending') <> 'cancelled'`,
    )
    .all(affaireNum);
  if (rows.length === 0) return null;

  const slot = taskSlot({ date, time });
  for (const row of rows) {
    if (taskId && row.id === taskId) continue;
    const other = getTaskPhase(row.section, row.title);
    if (!other || other.rank === phase.rank) continue;
    const otherSlot = taskSlot(row);
    if (!otherSlot.date) continue;
    if (other.rank < phase.rank && isSlotBefore(slot, otherSlot)) {
      return (
        `La phase « ${phase.label} » ne peut pas être programmée avant ` +
        `« ${other.label} » (${formatSlot(otherSlot)}, affaire ${affaireNum}).`
      );
    }
    if (other.rank > phase.rank && isSlotBefore(otherSlot, slot)) {
      return (
        `La phase « ${phase.label} » ne peut pas être programmée après ` +
        `« ${other.label} » déjà planifiée (${formatSlot(otherSlot)}, affaire ${affaireNum}).`
      );
    }
  }
  return null;
}
