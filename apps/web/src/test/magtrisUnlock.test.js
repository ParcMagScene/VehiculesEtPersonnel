// Test — un score de duel ne donne ni record ni véhicule (règle de l'API).
import { describe, expect, it } from 'vitest';

import { computeSoloProgress, unlockFromCompleted } from '../../../../shared/magtrisProgress.js';

const LEVEL_IDS = ['vl', 'vl17', 'vl20', 'porteur', 'semi'];

describe('progression Magtris', () => {
  it('ignore un score de duel, même terminé', () => {
    const rows = [{ level: 'vl', score: 900, rowsLoaded: 6, completed: true, mode: 'battle' }];

    const { best, completedIds } = computeSoloProgress(rows);

    expect(completedIds).toEqual([]);
    expect(best).toEqual({});
    expect(unlockFromCompleted(completedIds, LEVEL_IDS)).toEqual(['vl']);
  });

  it('debloque le vehicule suivant avec une victoire solo', () => {
    const rows = [{ level: 'vl', score: 300, rowsLoaded: 6, completed: true, mode: 'solo' }];

    const { best, completedIds } = computeSoloProgress(rows);

    expect(best.vl).toEqual({ score: 300, rowsLoaded: 6, completed: true });
    expect(unlockFromCompleted(completedIds, LEVEL_IDS)).toEqual(['vl', 'vl17']);
  });

  it('ne compte pas un duel a cote d un solo incomplet', () => {
    const rows = [
      { level: 'vl', score: 500, rowsLoaded: 4, completed: false, mode: 'solo' },
      { level: 'vl', score: 950, rowsLoaded: 6, completed: true, mode: 'battle' },
    ];

    const { best, completedIds } = computeSoloProgress(rows);

    expect(best.vl).toEqual({ score: 500, rowsLoaded: 4, completed: false });
    expect(unlockFromCompleted(completedIds, LEVEL_IDS)).toEqual(['vl']);
  });
});
