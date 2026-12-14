// Test de rendu — bandeau de surveillance des chemins d'archive.
// Vérifie les quatre états : archive active, chemins arrêtés, archive
// désactivée, statut illisible.
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ArchiveWatchBanner from '../components/video/ArchiveWatchBanner';
import api from '../utils/api';

vi.mock('../utils/api', () => ({
  default: { getArchiveStatus: vi.fn() },
}));

function archiveStatus(overrides = {}) {
  return {
    enabled: true,
    freeGb: 392,
    watch: {
      enabled: true,
      checkedAt: '2026-12-12T10:00:00.000Z',
      expected: 16,
      active: 16,
      missing: [],
      notRecording: [],
      error: null,
    },
    paths: [],
    ...overrides,
  };
}

describe('ArchiveWatchBanner', () => {
  beforeEach(() => {
    api.getArchiveStatus.mockReset();
  });

  it('affiche une archive active', async () => {
    api.getArchiveStatus.mockResolvedValue(archiveStatus());

    render(<ArchiveWatchBanner />);

    await waitFor(() => expect(screen.getByText('Archivage actif, 16/16 chemins')).toBeTruthy());
    expect(screen.getByText(/392 Go libres/)).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('nomme chaque chemin arrêté et sa raison', async () => {
    api.getArchiveStatus.mockResolvedValue(
      archiveStatus({
        watch: {
          ...archiveStatus().watch,
          active: 14,
          missing: ['prod-cam-4-sub'],
          notRecording: ['prod-cam-7-sub'],
        },
        paths: [
          { name: 'prod-cam-4-sub', state: 'absent' },
          { name: 'prod-cam-7-sub', state: 'sans_enregistrement' },
        ],
      }),
    );

    render(<ArchiveWatchBanner />);

    await waitFor(() => expect(screen.getByText('2 chemins arrêtés sur 16')).toBeTruthy());
    expect(screen.getByText('prod-cam-4-sub')).toBeTruthy();
    expect(screen.getByText(/absent du proxy/)).toBeTruthy();
    expect(screen.getByText('prod-cam-7-sub')).toBeTruthy();
    expect(screen.getByText(/sans enregistrement/)).toBeTruthy();
  });

  it('affiche la date du dernier fichier écrit', async () => {
    api.getArchiveStatus.mockResolvedValue(
      archiveStatus({
        watch: {
          ...archiveStatus().watch,
          active: 15,
          notRecording: ['prod-cam-7-sub'],
        },
        paths: [
          { name: 'prod-cam-3-sub', state: 'ok', newestAt: '2026-12-14T11:05:00.000Z' },
          {
            name: 'prod-cam-7-sub',
            state: 'sans_enregistrement',
            newestAt: '2026-12-14T08:16:50.000Z',
          },
        ],
      }),
    );

    render(<ArchiveWatchBanner />);

    await waitFor(() => expect(screen.getByText('1 chemin arrêté sur 16')).toBeTruthy());
    expect(screen.getByText(/Dernier fichier écrit/)).toBeTruthy();
  });

  it('affiche une archive désactivée sur le serveur', async () => {
    api.getArchiveStatus.mockResolvedValue(
      archiveStatus({
        enabled: false,
        watch: { ...archiveStatus().watch, enabled: false, active: 0 },
      }),
    );

    render(<ArchiveWatchBanner />);

    await waitFor(() =>
      expect(screen.getByText('Archivage désactivé sur ce serveur')).toBeTruthy(),
    );
    expect(screen.getByText(/VIDEO_ARCHIVE_ENABLED=false/)).toBeTruthy();
  });

  it('affiche une erreur quand le statut est illisible', async () => {
    api.getArchiveStatus.mockRejectedValue(new Error('Proxy injoignable'));

    render(<ArchiveWatchBanner />);

    await waitFor(() => expect(screen.getByText("État de l'archivage illisible")).toBeTruthy());
    expect(screen.getByText(/Proxy injoignable/)).toBeTruthy();
  });
});
