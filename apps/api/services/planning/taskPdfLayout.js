import { getTaskPhase } from './taskPhaseOrder.js';

const EXTRA_WORKFLOW_RANKS = {
  depot: 7,
  taches_prioritaires: 8,
  taches_secondaires: 9,
  evenements: 10,
  rdv: 11,
  manual: 12,
};

/** Rang de workflow d'une tâche pour l'ordre d'affichage du PDF. */
export function getPdfWorkflowRank(section, title) {
  const phase = getTaskPhase(section, title);
  if (phase) return phase.rank * 10;
  const key = String(section || 'manual').trim();
  return (EXTRA_WORKFLOW_RANKS[key] ?? EXTRA_WORKFLOW_RANKS.manual) * 10;
}

/** Clé de tri horaire d'une tâche (HH:MM, puis période). */
export function pdfTimeSortKey(task) {
  const match = String(task?.time || '').match(/(?:^|\s)(\d{1,2}):(\d{2})/);
  if (match) return `${match[1].padStart(2, '0')}:${match[2]}`;
  if (task?.all_day === 1 || task?.all_day === true) return '00:00';
  if (task?.period === 'AM') return '12:00';
  if (task?.period === 'PM') return '18:00';
  return '99:99';
}

/** Compare deux tâches d'une même affaire : workflow, puis heure, puis titre. */
export function comparePdfAffaireTasks(a, b) {
  const rank = getPdfWorkflowRank(a?.section, a?.title) - getPdfWorkflowRank(b?.section, b?.title);
  if (rank) return rank;
  const time = pdfTimeSortKey(a).localeCompare(pdfTimeSortKey(b));
  if (time) return time;
  return String(a?.title || '').localeCompare(String(b?.title || ''), 'fr');
}

function comparePdfAffaireItems(a, b) {
  return comparePdfAffaireTasks(a?.data, b?.data);
}

/**
 * Construit les groupes d'affichage du PDF journalier :
 * - les tâches d'une même affaire (au moins deux tâches le même jour) forment
 *   un bloc « Affaire AFxxxxx », trié dans l'ordre du workflow ;
 * - les autres tâches et événements restent dans leur vraie section.
 * Les blocs d'affaires passent avant les sections, elles-mêmes dans l'ordre
 * fourni par `sectionOrder`.
 */
export function buildDailyPdfGroups({ grouped, sectionOrder, sections, sectionColors }) {
  const entries = [];
  sectionOrder.forEach((sectionKey) => {
    (grouped[sectionKey] || []).forEach((item) => entries.push({ item, sectionKey }));
  });

  const affaireKeyFor = (entry) => {
    if (entry.item?.type !== 'task') return '';
    const num = String(entry.item.data?.affaire_num || '')
      .trim()
      .toUpperCase();
    if (!num) return '';
    const date = String(entry.item.data?.date || '').slice(0, 10);
    return `${num}|${date}`;
  };

  const counts = new Map();
  entries.forEach((entry) => {
    const key = affaireKeyFor(entry);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  });
  const multiAffaires = new Set(
    [...counts.entries()].filter(([, count]) => count >= 2).map(([key]) => key),
  );

  const groups = new Map();
  entries.forEach((entry) => {
    const affaireKey = affaireKeyFor(entry);
    const inAffaireGroup = affaireKey && multiAffaires.has(affaireKey);
    const groupKey = inAffaireGroup ? `affaire:${affaireKey}` : `section:${entry.sectionKey}`;
    if (!groups.has(groupKey)) {
      if (inAffaireGroup) {
        const num = affaireKey.split('|')[0];
        groups.set(groupKey, {
          key: `affaire:${affaireKey}`,
          kind: 'affaire',
          affaireNum: num,
          label: `Affaire ${num}`,
          color: [71, 85, 105],
          items: [],
          sortRank: 0,
          sortTime: '99:99',
        });
      } else {
        const info = sections?.[entry.sectionKey] || { label: entry.sectionKey };
        groups.set(groupKey, {
          key: entry.sectionKey,
          kind: 'section',
          section: entry.sectionKey,
          label: info.label || entry.sectionKey,
          color: sectionColors?.[entry.sectionKey] || [100, 116, 139],
          items: [],
          sortRank: 0,
          sortTime: '99:99',
        });
      }
    }
    groups.get(groupKey).items.push(entry.item);
  });

  const list = [...groups.values()];
  list.forEach((group) => {
    if (group.kind !== 'affaire') return;
    group.items.sort(comparePdfAffaireItems);
    const first = group.items[0]?.data;
    group.sortRank = getPdfWorkflowRank(first?.section, first?.title);
    group.sortTime = pdfTimeSortKey(first);
  });

  const sectionIndex = new Map(sectionOrder.map((key, index) => [key, index]));
  list.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'affaire' ? -1 : 1;
    if (a.kind === 'affaire') {
      return (
        a.sortRank - b.sortRank ||
        a.sortTime.localeCompare(b.sortTime) ||
        a.affaireNum.localeCompare(b.affaireNum)
      );
    }
    return (sectionIndex.get(a.section) ?? 9999) - (sectionIndex.get(b.section) ?? 9999);
  });
  return list;
}

/** Trie les lignes d'un bloc d'affaire dans la grille hebdomadaire. */
export function sortWeeklyAffaireRows(rows) {
  return [...rows].sort((a, b) => {
    const rank = (a.workflowRank ?? 999) - (b.workflowRank ?? 999);
    if (rank) return rank;
    return String(a.sortTime || '99:99').localeCompare(String(b.sortTime || '99:99'));
  });
}
