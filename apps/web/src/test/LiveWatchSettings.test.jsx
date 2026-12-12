// Test de rendu — choix des caméras surveillées par l'IA.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import LiveWatchSettings from '../components/video/LiveWatchSettings';
import api from '../utils/api';

vi.mock('../utils/api', () => ({
  default: {
    getLiveWatch: vi.fn(),
    setLiveWatch: vi.fn(),
  },
}));

const cameras = [
  { id: 1, name: 'Entrée', watched: false },
  { id: 4, name: 'Ext portail', watched: true },
  { id: 5, name: 'CAM 3 hall', watched: false },
  { id: 6, name: 'CAM 4 quais', watched: false },
  { id: 7, name: 'Atelier', watched: false },
];

describe('LiveWatchSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getLiveWatch.mockResolvedValue({
      enabled: true,
      limit: 4,
      cameraIds: [4],
      cameras,
    });
  });

  it('coche les caméras déjà surveillées', async () => {
    render(<LiveWatchSettings open onClose={() => {}} />);

    expect(await screen.findByLabelText('Ext portail')).toBeTruthy();
    expect(screen.getByLabelText('Ext portail').checked).toBe(true);
    expect(screen.getByLabelText('Entrée').checked).toBe(false);
    expect(screen.getByText('1 caméra sur 4')).toBeTruthy();
  });

  it('enregistre le nouveau choix par l API', async () => {
    api.setLiveWatch.mockResolvedValue({ success: true, cameraIds: [4, 5] });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<LiveWatchSettings open onClose={onClose} onSaved={onSaved} />);

    fireEvent.click(await screen.findByLabelText('CAM 3 hall'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(api.setLiveWatch).toHaveBeenCalledWith([4, 5]));
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('bloque une cinquième caméra et affiche le plafond', async () => {
    render(<LiveWatchSettings open onClose={() => {}} />);

    fireEvent.click(await screen.findByLabelText('Entrée'));
    fireEvent.click(screen.getByLabelText('CAM 3 hall'));
    fireEvent.click(screen.getByLabelText('CAM 4 quais'));

    expect(screen.getByText('4 caméras sur 4')).toBeTruthy();
    expect(screen.getByLabelText('Atelier').disabled).toBe(true);
  });

  it('signale que la surveillance est arrêtée sur le serveur', async () => {
    api.getLiveWatch.mockResolvedValue({
      enabled: false,
      limit: 4,
      cameraIds: [],
      cameras,
    });
    render(<LiveWatchSettings open onClose={() => {}} />);

    expect(await screen.findByText(/La surveillance est arrêtée sur le serveur/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enregistrer' }).disabled).toBe(true);
  });

  it('affiche l erreur quand l enregistrement échoue', async () => {
    api.setLiveWatch.mockRejectedValue(new Error('4 caméras au maximum'));
    render(<LiveWatchSettings open onClose={() => {}} />);

    fireEvent.click(await screen.findByLabelText('Entrée'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('4 caméras au maximum')).toBeTruthy();
  });
});
