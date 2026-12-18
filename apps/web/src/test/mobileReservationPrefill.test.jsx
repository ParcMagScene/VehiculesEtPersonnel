// Test — le bouton Réserver de Disponibilité ouvre le formulaire prérempli.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import MobileReservations from '../components/mobile/MobileReservations';

const VEHICLES = [
  { id: 1, name: 'Fourgon A', type: 'utilitaire', registration: 'AB-123-CD' },
  { id: 2, name: 'Voiture B', type: 'vehicule', registration: 'EF-456-GH' },
];

const ADMIN_USER = { id: 1, name: 'Admin Test', isAdmin: true };

const renderReservations = (reservationPrefill, onConsumed = vi.fn()) =>
  render(
    <MobileReservations
      vehicles={VEHICLES}
      reservations={[]}
      clients={[]}
      drivers={[]}
      currentUser={ADMIN_USER}
      reservationPrefill={reservationPrefill}
      onReservationPrefillConsumed={onConsumed}
      onReservationCreated={vi.fn()}
      onRefresh={vi.fn()}
    />,
  );

describe('préremplissage depuis Disponibilité', () => {
  it('ouvre le formulaire avec le véhicule et le jour choisis', () => {
    const onConsumed = vi.fn();
    renderReservations({ vehicleId: 1, date: new Date('2026-12-20T00:00:00') }, onConsumed);

    expect(screen.getByText('Nouvelle réservation')).toBeTruthy();
    expect(screen.getByText('Fourgon A')).toBeTruthy();
    expect(document.getElementById('resa-start-date')?.getAttribute('data-value')).toBe(
      '2026-12-20',
    );
    expect(document.getElementById('resa-end-date')?.getAttribute('data-value')).toBe('2026-12-20');
    expect(onConsumed).toHaveBeenCalledTimes(1);
  });

  it('accepte une date ISO et retombe sur aujourd hui si elle est invalide', () => {
    const { unmount } = renderReservations({ vehicleId: 2, date: '2026-12-21' });
    expect(screen.getByText('Voiture B')).toBeTruthy();
    expect(document.getElementById('resa-start-date')?.getAttribute('data-value')).toBe(
      '2026-12-21',
    );
    unmount();

    renderReservations({ vehicleId: 1, date: 'invalide' });
    expect(document.getElementById('resa-start-date')?.getAttribute('data-value')).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });

  it('garde le formulaire fermé sans demande de préremplissage', () => {
    renderReservations(null);
    expect(screen.queryByText('Nouvelle réservation')).toBeNull();
    expect(screen.getByText('Créer une réservation')).toBeTruthy();
  });
});
