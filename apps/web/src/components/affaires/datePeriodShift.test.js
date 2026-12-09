import { describe, expect, it } from 'vitest';

import { periodShift, shiftISODate } from './datePeriodShift';

describe('shiftISODate', () => {
  it('décale de jours', () => {
    expect(shiftISODate('2026-12-07', { days: 7 })).toBe('2026-12-14');
    expect(shiftISODate('2026-12-07', { days: -7 })).toBe('2026-11-30');
  });

  it('décale de mois en gardant le jour', () => {
    expect(shiftISODate('2026-12-03', { months: 1 })).toBe('2027-01-03');
    expect(shiftISODate('2026-12-03', { months: -1 })).toBe('2026-11-03');
  });

  it('ramène au dernier jour du mois cible', () => {
    expect(shiftISODate('2027-01-31', { months: 1 })).toBe('2027-02-28');
    expect(shiftISODate('2026-03-31', { months: 1 })).toBe('2026-04-30');
  });

  it('décale de années', () => {
    expect(shiftISODate('2026-12-09', { years: 1 })).toBe('2027-12-09');
  });

  it('laisse une valeur vide inchangée', () => {
    expect(shiftISODate('', { days: 7 })).toBe('');
  });
});

describe('periodShift', () => {
  it('semaine : pas de 7 jours dans les deux sens', () => {
    expect(periodShift('week', new Date(2026, 11, 7), new Date(2026, 11, 14))).toEqual({
      days: 7,
    });
    expect(periodShift('week', new Date(2026, 11, 7), new Date(2026, 10, 30))).toEqual({
      days: -7,
    });
  });

  it('semaine : retour à aujourd’hui suit l’écart réel', () => {
    expect(periodShift('week', new Date(2026, 11, 1), new Date(2026, 11, 9))).toEqual({
      days: 8,
    });
  });

  it('mois : pas d’un mois, y compris au changement d’année', () => {
    expect(periodShift('month', new Date(2026, 11, 1), new Date(2027, 0, 1))).toEqual({
      months: 1,
    });
    expect(periodShift('month', new Date(2026, 0, 1), new Date(2025, 11, 1))).toEqual({
      months: -1,
    });
  });

  it('mois : même mois, aucun décalage', () => {
    expect(periodShift('month', new Date(2026, 11, 1), new Date(2026, 11, 9))).toEqual({});
  });

  it('année : pas d’un an, ou rien si l’année ne change pas', () => {
    expect(periodShift('year', new Date(2026, 0, 1), new Date(2027, 0, 1))).toEqual({
      years: 1,
    });
    expect(periodShift('year', new Date(2026, 0, 1), new Date(2026, 11, 9))).toEqual({});
  });
});
