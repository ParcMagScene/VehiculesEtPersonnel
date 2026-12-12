// Test de rendu — écran des personnes détectées sur le direct.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import LiveEventsPanel from '../components/video/LiveEventsPanel';
import api from '../utils/api';

vi.mock('../utils/api', () => ({
  default: {
    getLiveEvents: vi.fn(),
    getLiveWatch: vi.fn(),
    getLiveEventStillUrl: (id) => `/api/video/live-events/${id}/still`,
    getLiveEventClipUrl: (id) => `/api/video/live-events/${id}/clip`,
  },
}));

function event(overrides = {}) {
  return {
    id: 7,
    cameraId: 4,
    cameraName: 'Ext portail',
    detectedAt: '2026-12-12T12:30:00.000Z',
    score: 0.82,
    still: true,
    clip: true,
    ...overrides,
  };
}

describe('LiveEventsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getLiveWatch.mockResolvedValue({ enabled: true, limit: 4, cameraIds: [4], cameras: [] });
  });

  it('affiche une carte par personne, avec la caméra, l heure et le score', async () => {
    api.getLiveEvents.mockResolvedValue([event()]);
    render(<LiveEventsPanel />);

    expect(await screen.findByText('Ext portail')).toBeTruthy();
    expect(screen.getByText('82 %')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Voir l'extrait/ })).toBeTruthy();
    expect(screen.getByText('1 personne détectée')).toBeTruthy();
  });

  it('ouvre l extrait quand on clique sur l image', async () => {
    api.getLiveEvents.mockResolvedValue([event({ id: 8 })]);
    const { container } = render(<LiveEventsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: /Voir l'extrait/ }));

    await waitFor(() => expect(container.querySelector('video')).toBeTruthy());
    expect(container.querySelector('video').getAttribute('src')).toContain('live-events/8/clip');
  });

  it('dit quand aucune personne n a été détectée', async () => {
    api.getLiveEvents.mockResolvedValue([]);
    render(<LiveEventsPanel />);

    expect(await screen.findByText('Aucune personne détectée sur cette date.')).toBeTruthy();
    expect(screen.getByText('0 personne détectée')).toBeTruthy();
  });

  it('affiche l erreur de chargement', async () => {
    api.getLiveEvents.mockRejectedValue(new Error('Serveur indisponible'));
    render(<LiveEventsPanel />);

    expect(await screen.findByText('Serveur indisponible')).toBeTruthy();
  });

  it('ouvre la fenêtre des caméras surveillées', async () => {
    api.getLiveEvents.mockResolvedValue([]);
    render(<LiveEventsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: /Caméras surveillées/ }));

    expect(await screen.findByRole('heading', { name: 'Caméras surveillées' })).toBeTruthy();
    expect(api.getLiveWatch).toHaveBeenCalled();
  });
});
