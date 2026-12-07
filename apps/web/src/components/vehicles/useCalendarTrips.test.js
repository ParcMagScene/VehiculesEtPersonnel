import { describe, expect, it } from 'vitest';

import { overlapsRange, selectPreloadReservationIds, visibleDateRange } from './useCalendarTrips';

// Mercredi 9 décembre 2026 (semaine ISO du 7 au 13).
const MERCREDI = new Date(2026, 11, 9, 12, 0, 0);

describe('visibleDateRange', () => {
  it('borne la vue jour à la journée demandée', () => {
    expect(visibleDateRange('day', MERCREDI)).toEqual({
      from: '2026-12-09',
      to: '2026-12-09',
    });
  });

  it('borne la vue semaine du lundi au dimanche (semaine ISO)', () => {
    expect(visibleDateRange('week', MERCREDI)).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
    });
  });

  it('borne la vue affaire comme une semaine', () => {
    expect(visibleDateRange('affaire', MERCREDI)).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
    });
    expect(visibleDateRange(undefined, MERCREDI)).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
    });
  });

  it('borne la vue mois au premier et dernier jour du mois', () => {
    expect(visibleDateRange('month', MERCREDI)).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('borne la vue année au 1er janvier et au 31 décembre', () => {
    expect(visibleDateRange('year', MERCREDI)).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    });
  });
});

describe('overlapsRange', () => {
  const jour = visibleDateRange('day', MERCREDI);

  it('accepte une réservation dans la fenêtre', () => {
    expect(overlapsRange({ date: '2026-12-09' }, jour)).toBe(true);
  });

  it('accepte une réservation à cheval sur la fenêtre', () => {
    expect(overlapsRange({ date: '2026-12-05', endDate: '2026-12-10' }, jour)).toBe(true);
    expect(overlapsRange({ date: '2026-12-08', endDate: '2026-12-20' }, jour)).toBe(true);
  });

  it('refuse une réservation hors fenêtre', () => {
    expect(overlapsRange({ date: '2026-12-20' }, jour)).toBe(false);
    expect(overlapsRange({ date: '2026-12-01', endDate: '2026-12-02' }, jour)).toBe(false);
  });

  it('refuse une réservation sans date', () => {
    expect(overlapsRange({}, jour)).toBe(false);
  });
});

describe('selectPreloadReservationIds', () => {
  const reservations = [
    { id: 'jour', date: '2026-12-09', isTournee: true },
    { id: 'semaine', date: '2026-12-11', googleEventId: 'evt-1' },
    { id: 'mois', date: '2026-12-28', isTournee: true },
    { id: 'autre-annee', date: '2025-10-02', isTournee: true },
    { id: 'sans-lien', date: '2026-12-10' },
  ];

  it('ne garde que les trajets de la vue jour', () => {
    expect(selectPreloadReservationIds(reservations, {}, 'day', MERCREDI)).toEqual(['jour']);
  });

  it('ne garde que les trajets de la vue semaine', () => {
    expect(selectPreloadReservationIds(reservations, {}, 'week', MERCREDI)).toEqual([
      'jour',
      'semaine',
    ]);
  });

  it('ne garde que les trajets du mois affiché', () => {
    expect(selectPreloadReservationIds(reservations, {}, 'month', MERCREDI)).toEqual([
      'jour',
      'semaine',
      'mois',
    ]);
  });

  it('prend tous les trajets de l’année sans sortir de l’année', () => {
    expect(selectPreloadReservationIds(reservations, {}, 'year', MERCREDI)).toEqual([
      'jour',
      'semaine',
      'mois',
    ]);
  });

  it('ignore les trajets déjà en cache et les réservations sans tournée ni événement', () => {
    expect(
      selectPreloadReservationIds(reservations, { jour: [{ id: 1 }] }, 'month', MERCREDI),
    ).toEqual(['semaine', 'mois']);
  });

  it('ne renvoie pas de doublon', () => {
    const doublon = [{ id: 'mixte', date: '2026-12-09', isTournee: true, googleEventId: 'evt-2' }];
    expect(selectPreloadReservationIds(doublon, {}, 'day', MERCREDI)).toEqual(['mixte']);
  });

  it('tolère une liste absente', () => {
    expect(selectPreloadReservationIds(null, {}, 'day', MERCREDI)).toEqual([]);
  });
});
