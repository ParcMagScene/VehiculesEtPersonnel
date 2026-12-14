// Test — un véhicule est libre à l'instant de consultation, pas sur la journée.
import { describe, expect, it } from 'vitest';

import {
  availableVehiclesAt,
  isVehicleAvailableAt,
  maintenanceCovers,
  nextReservationToday,
} from '../utils/vehicleAvailability';

const VEHICLES = [
  { id: 1, name: 'Fourgon', type: 'utilitaire' },
  { id: 2, name: 'Voiture', type: 'vehicule' },
  { id: 3, name: 'Location', type: 'location' },
];

const AT_MORNING = new Date('2026-12-14T09:00:00');
const AT_AFTERNOON = new Date('2026-12-14T14:00:00');
const AT_EVENING = new Date('2026-12-14T18:00:00');

describe('disponibilité à un instant', () => {
  it('rend le véhicule indisponible sur sa demi-journée seulement', () => {
    const reservations = [
      {
        vehicleId: 1,
        startDate: '2026-12-14',
        startPeriod: 'AM',
        endDate: '2026-12-14',
        endPeriod: 'AM',
      },
    ];

    expect(isVehicleAvailableAt(1, AT_MORNING, { reservations })).toBe(false);
    expect(isVehicleAvailableAt(1, AT_AFTERNOON, { reservations })).toBe(true);
  });

  it("garde le véhicule pris jusqu'à la fin de la réservation", () => {
    const reservations = [
      {
        vehicleId: 1,
        startDate: '2026-12-14',
        startPeriod: 'PM',
        endDate: '2026-12-15',
        endPeriod: 'PM',
      },
    ];

    expect(isVehicleAvailableAt(1, AT_EVENING, { reservations })).toBe(false);
    expect(isVehicleAvailableAt(1, new Date('2026-12-16T09:00:00'), { reservations })).toBe(true);
  });

  it('ignore une réservation passée', () => {
    const reservations = [
      {
        vehicleId: 1,
        startDate: '2026-12-12',
        startPeriod: 'AM',
        endDate: '2026-12-13',
        endPeriod: 'PM',
      },
    ];

    expect(isVehicleAvailableAt(1, AT_MORNING, { reservations })).toBe(true);
  });

  it('rend le véhicule indisponible pendant une intervention', () => {
    const maintenances = [
      { vehicleId: 2, status: 'in_progress', startDate: '2026-12-14', endDate: '2026-12-14' },
    ];

    expect(isVehicleAvailableAt(2, AT_MORNING, { maintenances })).toBe(false);
    expect(maintenanceCovers(maintenances[0], AT_EVENING)).toBe(true);
  });

  it('ignore une intervention terminée', () => {
    const maintenances = [
      { vehicleId: 2, status: 'completed', startDate: '2026-12-14', endDate: '2026-12-14' },
    ];

    expect(isVehicleAvailableAt(2, AT_MORNING, { maintenances })).toBe(true);
  });

  it('signale la réservation qui commence plus tard dans la journée', () => {
    const reservations = [
      {
        vehicleId: 1,
        startDate: '2026-12-14',
        startPeriod: 'PM',
        endDate: '2026-12-14',
        endPeriod: 'PM',
      },
    ];

    expect(nextReservationToday(1, AT_MORNING, reservations)?.startPeriod).toBe('PM');
    expect(nextReservationToday(1, AT_EVENING, reservations)).toBeNull();
    expect(nextReservationToday(2, AT_MORNING, reservations)).toBeNull();
  });

  it('liste les véhicules libres sans les locations', () => {
    const reservations = [
      {
        vehicleId: 1,
        startDate: '2026-12-14',
        startPeriod: 'AM',
        endDate: '2026-12-14',
        endPeriod: 'AM',
      },
    ];

    const libres = availableVehiclesAt(VEHICLES, AT_MORNING, { reservations });
    expect(libres.map((v) => v.id)).toEqual([2]);
  });
});
