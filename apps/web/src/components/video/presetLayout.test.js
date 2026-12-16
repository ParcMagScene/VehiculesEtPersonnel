import { describe, expect, it } from 'vitest';

import { normalizePresetSize, PRESET_SIZES, presetColumns, presetSlots } from './presetLayout';

describe('presetLayout', () => {
  it('expose toutes les tailles de preset de 2 à 4', () => {
    expect(PRESET_SIZES).toEqual([2, 3, 4]);
  });

  it('normalise une taille valide et borne les valeurs hors plage', () => {
    expect(normalizePresetSize(3)).toBe(3);
    expect(normalizePresetSize('4')).toBe(4);
    expect(normalizePresetSize(1)).toBe(4);
    expect(normalizePresetSize(6)).toBe(4);
    expect(normalizePresetSize(9)).toBe(4);
    expect(normalizePresetSize(null)).toBe(4);
  });

  it('déduit une taille depuis le nombre de caméras quand elle manque', () => {
    expect(normalizePresetSize(undefined, 3)).toBe(3);
    expect(normalizePresetSize(undefined, 10)).toBe(4);
    expect(normalizePresetSize(undefined, 1)).toBe(2);
  });

  it('conserve les emplacements vides et complète jusqu’à la taille demandée', () => {
    expect(presetSlots([11, 12], 4)).toEqual([11, 12, null, null]);
    expect(presetSlots([11, 12, 13], 2)).toEqual([11, 12]);
    expect(presetSlots([], 3)).toEqual([null, null, null]);
    expect(presetSlots([11, 12, 13, 14, 15], 8)).toEqual([11, 12, 13, 14]);
  });

  it('choisit des colonnes compatibles avec la mosaïque', () => {
    expect(presetColumns(2)).toBe(2);
    expect(presetColumns(3)).toBe(3);
    expect(presetColumns(4)).toBe(2);
  });
});
