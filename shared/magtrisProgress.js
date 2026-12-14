// Progression Magtris partagée entre l'API et les tests.
// Un score de duel ne compte pas : il ne donne ni record, ni véhicule.

/**
 * Meilleur score et véhicules terminés, en solo uniquement.
 * @param {Array<{level: string, score?: number, rowsLoaded?: number, completed?: boolean, mode?: string}>} rows
 * @returns {{best: Record<string, {score: number, rowsLoaded: number, completed: boolean}>, completedIds: string[]}}
 */
export function computeSoloProgress(rows) {
  const best = {};
  const completedIds = [];
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (!row || row.mode !== 'solo' || !row.level) return;
    best[row.level] = {
      score: Number(row.score) || 0,
      rowsLoaded: Number(row.rowsLoaded) || 0,
      completed: Boolean(row.completed),
    };
    if (row.completed) completedIds.push(row.level);
  });
  return { best, completedIds };
}

/**
 * Véhicules ouverts : le premier toujours, puis un par véhicule terminé.
 * @param {string[]} completedIds
 * @param {string[]} levelIds ordre des véhicules
 * @returns {string[]}
 */
export function unlockFromCompleted(completedIds, levelIds) {
  const done = new Set(Array.isArray(completedIds) ? completedIds : []);
  const ids = Array.isArray(levelIds) ? levelIds : [];
  return ids.filter((id, index) => index === 0 || done.has(ids[index - 1]));
}
