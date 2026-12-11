import { describe, expect, it } from 'vitest';

import {
  dayIndex,
  dayReservationsWithConflict,
  periodEndMin,
  periodStartMin,
  taskRange,
} from '../utils/reservationConflict';

const DAY = dayIndex('2026-12-11');

// Réservation courte : même jour, période paramétrable.
const resa = (over = {}) => ({
  id: 'r1',
  vehicleName: 'Sprinter',
  immatriculation: 'EB-855-VR',
  startDate: '2026-12-11',
  endDate: '2026-12-11',
  startPeriod: 'AM',
  endPeriod: 'PM',
  ...over,
});

const conflictOf = (task, reservation) => {
  const date = task.date || '2026-12-11';
  const [found] = dayReservationsWithConflict([reservation], date, taskRange({ ...task, date }));
  return found?.conflict;
};

describe('reservationConflict — périodes', () => {
  it('début et fin d’une demi-journée en minutes', () => {
    expect(periodStartMin('AM')).toBe(0);
    expect(periodEndMin('AM')).toBe(720);
    expect(periodStartMin('PM')).toBe(720);
    expect(periodEndMin('PM')).toBe(1440);
    // Période absente : matin par défaut.
    expect(periodStartMin(null)).toBe(0);
    expect(periodEndMin(undefined)).toBe(1440);
  });

  it('jour indexé ou null pour une date invalide', () => {
    expect(DAY).toBe(dayIndex('2026-12-11'));
    expect(dayIndex('')).toBeNull();
    expect(dayIndex('pas-une-date')).toBeNull();
  });
});

describe('reservationConflict — période de la tâche', () => {
  it('tâche du matin sans heure : 0 h → 12 h', () => {
    expect(taskRange({ date: '2026-12-11', period: 'AM' })).toEqual([DAY * 1440, DAY * 1440 + 720]);
  });

  it('tâche de l’après-midi sans heure : 12 h → 24 h', () => {
    expect(taskRange({ date: '2026-12-11', period: 'PM' })).toEqual([
      DAY * 1440 + 720,
      DAY * 1440 + 1440,
    ]);
  });

  it('tâche avec heures : de l’heure de début à l’heure de fin', () => {
    expect(
      taskRange({ date: '2026-12-11', period: 'PM', time: '14:00', endTime: '17:00' }),
    ).toEqual([DAY * 1440 + 840, DAY * 1440 + 1020]);
  });

  it('tâche avec début mais sans fin : jusqu’à la fin de la demi-journée', () => {
    expect(taskRange({ date: '2026-12-11', period: 'AM', time: '09:00' })).toEqual([
      DAY * 1440 + 540,
      DAY * 1440 + 720,
    ]);
  });

  it('sans date, il n’y a pas de période', () => {
    expect(taskRange({ date: '', period: 'AM' })).toBeNull();
  });
});

describe('reservationConflict — chevauchement', () => {
  it('tâche du matin : la réservation du matin est en conflit', () => {
    expect(conflictOf({ period: 'AM' }, resa({ startPeriod: 'AM', endPeriod: 'PM' }))).toBe(true);
  });

  it('tâche du matin : la réservation de l’après-midi est libre', () => {
    expect(conflictOf({ period: 'AM' }, resa({ startPeriod: 'PM', endPeriod: 'PM' }))).toBe(false);
  });

  it('tâche de l’après-midi : la réservation du matin est libre', () => {
    expect(conflictOf({ period: 'PM' }, resa({ startPeriod: 'AM', endPeriod: 'AM' }))).toBe(false);
  });

  it('tâche de l’après-midi : la réservation du matin au soir est en conflit', () => {
    expect(conflictOf({ period: 'PM' }, resa({ startPeriod: 'AM', endPeriod: 'PM' }))).toBe(true);
  });

  it('tâche de 14 h à 17 h : la journée entière est en conflit', () => {
    expect(
      conflictOf(
        { period: 'PM', time: '14:00', endTime: '17:00' },
        resa({ startPeriod: 'AM', endPeriod: 'PM' }),
      ),
    ).toBe(true);
  });

  it('tâche de 14 h à 17 h : la réservation du matin est libre', () => {
    expect(
      conflictOf(
        { period: 'PM', time: '14:00', endTime: '17:00' },
        resa({ startPeriod: 'AM', endPeriod: 'AM' }),
      ),
    ).toBe(false);
  });

  it('une fin égale à un début ne se chevauche pas', () => {
    // Tâche 12 h → 17 h, réservation du matin (0 h → 12 h).
    expect(
      conflictOf(
        { period: 'PM', time: '12:00', endTime: '17:00' },
        resa({ startPeriod: 'AM', endPeriod: 'AM' }),
      ),
    ).toBe(false);
    // Tâche 9 h → 12 h, réservation de l’après-midi (12 h → 24 h).
    expect(
      conflictOf(
        { period: 'AM', time: '09:00', endTime: '12:00' },
        resa({ startPeriod: 'PM', endPeriod: 'PM' }),
      ),
    ).toBe(false);
  });

  it('réservation sur plusieurs jours : conflit avec une tâche au milieu', () => {
    expect(
      conflictOf({ period: 'AM' }, resa({ startDate: '2026-01-01', endDate: '2026-12-31' })),
    ).toBe(true);
  });

  it('réservation qui finit la veille : ignorée', () => {
    const found = dayReservationsWithConflict(
      [resa({ startDate: '2026-12-09', endDate: '2026-12-10' })],
      '2026-12-11',
      taskRange({ date: '2026-12-11', period: 'AM' }),
    );
    expect(found).toHaveLength(0);
  });

  it('sans période de tâche, aucune réservation n’est en conflit', () => {
    const found = dayReservationsWithConflict([resa()], '2026-12-11', null);
    expect(found).toHaveLength(1);
    expect(found[0].conflict).toBe(false);
  });
});

describe('reservationConflict — ordre de la liste', () => {
  it('les réservations libres passent avant celles en conflit', () => {
    const found = dayReservationsWithConflict(
      [
        resa({ id: 'pris', vehicleName: 'Zeta', startPeriod: 'AM', endPeriod: 'PM' }),
        resa({ id: 'libre', vehicleName: 'Alpha', startPeriod: 'PM', endPeriod: 'PM' }),
      ],
      '2026-12-11',
      taskRange({ date: '2026-12-11', period: 'AM' }),
    );
    expect(found.map((r) => r.id)).toEqual(['libre', 'pris']);
  });
});
