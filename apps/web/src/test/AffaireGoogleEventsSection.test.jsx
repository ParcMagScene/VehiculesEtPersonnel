import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fmtDate } from '../components/affaires/affaireDetailUtils';
import AffaireGoogleEventsSection from '../components/affaires/AffaireGoogleEventsSection';

describe('AffaireGoogleEventsSection', () => {
  it('ne rend rien sans identifiant d événement Google', () => {
    const { container } = render(<AffaireGoogleEventsSection />);

    expect(container).toBeEmptyDOMElement();
  });

  it('affiche le chargement', () => {
    render(<AffaireGoogleEventsSection googleEventIds={['ev1']} googleEvents={[]} isLoading />);

    expect(screen.getByText('Événements Google')).toBeInTheDocument();
    expect(screen.getByText('Chargement des événements...')).toBeInTheDocument();
  });

  it('affiche le message quand aucun événement n est chargé', () => {
    render(<AffaireGoogleEventsSection googleEventIds={['ev1']} googleEvents={[]} />);

    expect(
      screen.getByText('Aucun événement chargé (vérifiez la connexion Google)'),
    ).toBeInTheDocument();
  });

  it('affiche les événements et sélectionne un événement au clic et au clavier', () => {
    const onSelectEvent = vi.fn();
    const longDescription = 'Description très longue '.repeat(8);
    const event = {
      id: 'ev1',
      summary: 'KZEMOS HARRY POTTER LYON',
      start: { date: '2026-07-09' },
      end: { dateTime: '2026-07-12T18:00:00' },
      location: 'Lyon',
      description: longDescription,
    };
    render(
      <AffaireGoogleEventsSection
        googleEventIds={['ev1']}
        googleEvents={[event]}
        onSelectEvent={onSelectEvent}
      />,
    );

    const item = screen.getByRole('button', { name: /KZEMOS HARRY POTTER LYON/ });
    expect(screen.getByText('KZEMOS HARRY POTTER LYON')).toBeInTheDocument();
    expect(screen.getByText(/Lyon/)).toBeInTheDocument();
    expect(screen.getByText(`${longDescription.slice(0, 100)}…`)).toBeInTheDocument();
    expect(item).toHaveTextContent(fmtDate('2026-07-09'));
    expect(item).toHaveTextContent(fmtDate('2026-07-12'));

    fireEvent.click(item);
    expect(onSelectEvent).toHaveBeenCalledWith(event);

    fireEvent.keyDown(item, { key: 'Enter' });
    expect(onSelectEvent).toHaveBeenCalledTimes(2);
  });

  it('utilise les libellés de repli pour un événement incomplet', () => {
    render(<AffaireGoogleEventsSection googleEventIds={['ev2']} googleEvents={[{ id: 'ev2' }]} />);

    expect(screen.getByText('Événement')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});
