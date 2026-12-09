import { describe, expect, it } from 'vitest';

import { resolveNavIndex } from './useTableKeyboardNav';

const keys = ['a', 'b', 'c', 'd'];

describe('resolveNavIndex', () => {
  it('descend et remonte depuis la ligne active', () => {
    expect(resolveNavIndex(keys, 'b', 'next')).toBe(2);
    expect(resolveNavIndex(keys, 'b', 'prev')).toBe(0);
  });

  it('ne sort pas de la liste', () => {
    expect(resolveNavIndex(keys, 'd', 'next')).toBe(3);
    expect(resolveNavIndex(keys, 'a', 'prev')).toBe(0);
  });

  it('démarre sur la première ligne quand rien n’est sélectionné', () => {
    expect(resolveNavIndex(keys, null, 'next')).toBe(0);
    expect(resolveNavIndex(keys, null, 'prev')).toBe(-1);
    expect(resolveNavIndex(keys, null, 'last')).toBe(3);
  });

  it('retrouve la ligne active quand la clé est numérique', () => {
    expect(resolveNavIndex([1, 2, 3], 2, 'next')).toBe(2);
    expect(resolveNavIndex([1, 2, 3], '2', 'next')).toBe(2);
  });

  it('saute à la première et à la dernière ligne', () => {
    expect(resolveNavIndex(keys, 'c', 'first')).toBe(0);
    expect(resolveNavIndex(keys, 'c', 'last')).toBe(3);
  });

  it('renvoie -1 pour une liste vide', () => {
    expect(resolveNavIndex([], 'a', 'next')).toBe(-1);
  });
});
