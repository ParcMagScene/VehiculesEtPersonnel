/**
 * Clés de cache inter-modules du planning (cf. `utils/moduleCache.js`).
 *
 * Toutes les listes du planning sont mises en cache par **période** : deux
 * composants qui demandent la même plage obtiennent la même clé, donc une
 * seule requête serveur (partage de la requête en vol) et une seule entrée.
 * Deux plages différentes ne partagent évidemment rien.
 *
 * Clés produites :
 *   planning:tasks:week:2026-12-07:2026-12-13
 *   planning:tasks:day:2026-12-07
 *   planning:display-events:<période>
 *   planning:affaires:<période>
 *   planning:event-statuses        (pas de période)
 *   planning:assignments           (pas de période)
 */

/** TTL des listes du planning : court, la revalidation de fond rafraîchit. */
export const PLANNING_CACHE_TTL = 60_000;

/** Listes mises en cache et partagées par période. */
export const PLANNING_RANGE_LISTS = ['tasks', 'display-events', 'affaires'];

/**
 * Identifiant de période, stable pour une même plage affichée.
 * @param {'week'|'day'} viewMode
 * @param {string[]} weekDays 7 jours `yyyy-MM-dd` (semaine ISO)
 * @param {string} selectedDate journée `yyyy-MM-dd`
 * @returns {string} `week:<lundi>:<dimanche>` ou `day:<date>`
 */
export function planningRangeKey(viewMode, weekDays, selectedDate) {
  if (viewMode === 'week' && Array.isArray(weekDays) && weekDays.length >= 7) {
    return `week:${weekDays[0]}:${weekDays[6]}`;
  }
  return `day:${selectedDate}`;
}

/**
 * Clé de cache d'une liste du planning pour une période donnée.
 * @param {'tasks'|'display-events'|'affaires'} list
 * @param {string} rangeKey
 * @returns {string}
 */
export function planningCacheKey(list, rangeKey) {
  return `planning:${list}:${rangeKey}`;
}
