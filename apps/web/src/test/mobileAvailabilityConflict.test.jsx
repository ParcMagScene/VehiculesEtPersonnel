// Test — l'écran Disponibilités prévient quand le véhicule est déjà réservé plus tard.
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MobileAvailability from '../components/mobile/MobileAvailability';

const TODAY = '2026-12-14';

const VEHICLES = [
  { id: 1, name: 'Fourgon A', type: 'utilitaire', registration: 'AB-123-CD' },
  { id: 2, name: 'Voiture B', type: 'vehicule', registration: 'EF-456-GH' },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T09:00:00'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('conflit au moment de réserver', () => {
  it('prévient quand le véhicule est déjà réservé plus tard', () => {
    const onCreateReservation = vi.fn();
    render(
      <MobileAvailability
        vehicles={VEHICLES}
        reservations={[
          {
            vehicleId: 1,
            startDate: TODAY,
            startPeriod: 'PM',
            endDate: TODAY,
            endPeriod: 'PM',
          },
        ]}
        maintenances={[]}
        onClose={vi.fn()}
        onCreateReservation={onCreateReservation}
      />,
    );

    // Le véhicule reste dans la liste : il est libre maintenant.
    expect(screen.getByText('Déjà réservé cet après-midi')).toBeTruthy();

    fireEvent.click(screen.getAllByText('Réserver')[0]);

    expect(onCreateReservation).not.toHaveBeenCalled();
    expect(screen.getByText(/Choisissez un autre véhicule/)).toBeTruthy();
  });

  it('ouvre la réservation quand il n y a pas de conflit', () => {
    const onCreateReservation = vi.fn();
    render(
      <MobileAvailability
        vehicles={VEHICLES}
        reservations={[]}
        maintenances={[]}
        onClose={vi.fn()}
        onCreateReservation={onCreateReservation}
      />,
    );

    fireEvent.click(screen.getAllByText('Réserver')[0]);

    expect(onCreateReservation).toHaveBeenCalledTimes(1);
  });
});
