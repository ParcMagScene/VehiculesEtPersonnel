import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fmtDate } from '../components/affaires/affaireDetailUtils';
import AffaireReservationsSection from '../components/affaires/AffaireReservationsSection';

describe('AffaireReservationsSection', () => {
  it('affiche l état vide', () => {
    const { container } = render(<AffaireReservationsSection />);

    expect(screen.getByText('Réservations liées')).toBeInTheDocument();
    expect(screen.getByText('Aucune réservation liée à cette affaire')).toBeInTheDocument();
    expect(container.querySelector('section')).toHaveClass('is-empty');
  });

  it('affiche les informations d une réservation', () => {
    const { container } = render(
      <AffaireReservationsSection
        reservations={[
          {
            id: 1,
            vehicleId: 42,
            vehicleName: 'Semi Samro 2',
            immatriculation: 'DX-631-VE',
            startDate: '2026-06-23',
            startPeriod: 'morning',
            endDate: '2026-07-13',
            endPeriod: 'afternoon',
            driverName: 'Jean Dupont',
            locationName: 'Lyon',
            comment: 'Livraison matin',
            status: 'confirmed',
          },
        ]}
      />,
    );

    expect(container.querySelector('section')).not.toHaveClass('is-empty');
    expect(screen.getByText('DX-631-VE')).toBeInTheDocument();
    expect(screen.getByText('Jean Dupont')).toBeInTheDocument();
    expect(screen.getByText('Lyon')).toBeInTheDocument();
    expect(screen.getByText('Livraison matin')).toBeInTheDocument();
    expect(screen.getByText('Confirmée')).toBeInTheDocument();

    const item = screen.getByRole('button', { name: /Semi Samro 2/ });
    expect(item).toHaveTextContent(fmtDate('2026-06-23'));
    expect(item).toHaveTextContent('matin');
    expect(item).toHaveTextContent(fmtDate('2026-07-13'));
    expect(item).toHaveTextContent('après-midi');
  });

  it('ouvre une réservation au clic et au clavier', () => {
    const onViewReservation = vi.fn();
    const reservation = { id: 1, vehicleName: 'Semi Samro 2', status: 'confirmed' };
    render(
      <AffaireReservationsSection
        reservations={[reservation]}
        onViewReservation={onViewReservation}
      />,
    );

    const item = screen.getByRole('button', { name: /Semi Samro 2/ });
    fireEvent.click(item);
    expect(onViewReservation).toHaveBeenCalledWith(reservation);

    fireEvent.keyDown(item, { key: 'Enter' });
    expect(onViewReservation).toHaveBeenCalledTimes(2);
  });

  it('navigue vers le véhicule sans ouvrir la réservation', () => {
    const onViewReservation = vi.fn();
    const onNavigateToEntity = vi.fn();
    render(
      <AffaireReservationsSection
        reservations={[{ id: 1, vehicleId: 42, vehicleName: 'Semi Samro 2', status: 'confirmed' }]}
        onViewReservation={onViewReservation}
        onNavigateToEntity={onNavigateToEntity}
      />,
    );

    const vehicle = screen.getByText('Semi Samro 2');
    expect(vehicle).toHaveAttribute('title', 'Voir le véhicule dans le module Parc');
    fireEvent.click(vehicle);

    expect(onNavigateToEntity).toHaveBeenCalledWith('vehicle', { id: 42 });
    expect(onViewReservation).not.toHaveBeenCalled();
  });

  it('affiche les statuts en attente et personnalisés', () => {
    render(
      <AffaireReservationsSection
        reservations={[
          { id: 1, vehicleName: 'Véhicule A', status: 'pending' },
          { id: 2, vehicleName: 'Véhicule B', status: 'brouillon' },
          { id: 3, vehicleName: 'Véhicule C' },
        ]}
      />,
    );

    expect(screen.getByText('En attente')).toBeInTheDocument();
    expect(screen.getByText('brouillon')).toBeInTheDocument();
    expect(screen.getByText('Confirmée')).toBeInTheDocument();
  });
});
