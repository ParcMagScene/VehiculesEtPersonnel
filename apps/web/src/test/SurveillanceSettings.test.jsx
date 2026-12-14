// Test de rendu — réglages de surveillance vidéo (par caméra et alertes).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SurveillanceSettings from '../components/video/SurveillanceSettings';
import api from '../utils/api';

vi.mock('../utils/api', () => ({
  default: {
    getSurveillance: vi.fn(),
    setCameraSurveillance: vi.fn(),
    savePlateUnknownRules: vi.fn(),
    savePlateRetention: vi.fn(),
    savePlateAlertWindows: vi.fn(),
  },
}));

const cameras = [
  {
    id: 1,
    name: 'Entrée',
    enabled: true,
    status: 'online',
    recordEnabled: true,
    personDetectEnabled: true,
    plateDetectEnabled: true,
    alertNotifyEnabled: true,
  },
  {
    id: 2,
    name: 'Atelier',
    enabled: true,
    status: 'offline',
    recordEnabled: false,
    personDetectEnabled: false,
    plateDetectEnabled: false,
    alertNotifyEnabled: false,
  },
];

const payload = {
  success: true,
  cameras,
  watcher: { enabled: true, limit: 4 },
  alerts: {
    plateRetentionDays: 30,
    unknownRules: { maxPerHour: 5, cooldownMinutes: 10 },
    watchWindows: [],
    unknownWindows: [],
  },
};

describe('SurveillanceSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getSurveillance.mockResolvedValue(payload);
    api.setCameraSurveillance.mockResolvedValue({ ...cameras[0], plateDetectEnabled: false });
  });

  it('affiche les quatre interrupteurs pour chaque caméra', async () => {
    render(<SurveillanceSettings />);

    expect(await screen.findByLabelText('Entrée — Enregistrement')).toBeTruthy();
    expect(screen.getByLabelText('Entrée — Personnes')).toBeTruthy();
    expect(screen.getByLabelText('Entrée — Plaques')).toBeTruthy();
    expect(screen.getByLabelText('Entrée — Notifications')).toBeTruthy();
    expect(screen.getByLabelText('Atelier — Plaques').checked).toBe(false);
  });

  it('enregistre le changement par l API quand on coupe une fonction', async () => {
    render(<SurveillanceSettings />);

    const plaque = await screen.findByLabelText('Entrée — Plaques');
    expect(plaque.checked).toBe(true);
    fireEvent.click(plaque);

    await waitFor(() =>
      expect(api.setCameraSurveillance).toHaveBeenCalledWith(1, { plateDetectEnabled: false }),
    );
  });

  it('capte le clic sur la case visible, pas seulement sur l entrée cachée', async () => {
    render(<SurveillanceSettings />);

    const input = await screen.findByLabelText('Entrée — Plaques');
    // La case visible est le carré du design system, pas l'entrée de 1 px.
    const box = input.closest('label').querySelector('.ui-checkbox__box');
    expect(box).toBeTruthy();
    fireEvent.click(box);

    await waitFor(() =>
      expect(api.setCameraSurveillance).toHaveBeenCalledWith(1, { plateDetectEnabled: false }),
    );
  });

  it('remet l interrupteur en place si le serveur refuse', async () => {
    api.setCameraSurveillance.mockRejectedValue(new Error('Caméra inconnue'));
    render(<SurveillanceSettings />);

    fireEvent.click(await screen.findByLabelText('Entrée — Plaques'));

    expect(await screen.findByText(/Enregistrement impossible/)).toBeTruthy();
    expect(screen.getByLabelText('Entrée — Plaques').checked).toBe(true);
  });

  it('affiche les réglages globaux des alertes', async () => {
    render(<SurveillanceSettings />);

    expect(await screen.findByLabelText('Conservation des plaques (jours)')).toBeTruthy();
    expect(screen.getByLabelText('Plaques inconnues : plafond par heure').value).toBe('5');
    expect(screen.getByLabelText('Plaques inconnues : délai anti-doublon (minutes)').value).toBe(
      '10',
    );
    expect(screen.getByRole('button', { name: 'Enregistrer les alertes' })).toBeTruthy();
  });

  it('enregistre les plages horaires des alertes', async () => {
    api.savePlateAlertWindows.mockResolvedValue({
      success: true,
      kind: 'watch',
      windows: [{ start: '08:00', end: '12:00' }],
    });
    render(<SurveillanceSettings />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Ajouter une plage — Plaques suivies' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Enregistrer les plages — Plaques suivies' }),
    );

    await waitFor(() =>
      expect(api.savePlateAlertWindows).toHaveBeenCalledWith(
        [{ start: '08:00', end: '12:00' }],
        'watch',
      ),
    );
  });

  it('affiche les plages déjà enregistrées', async () => {
    api.getSurveillance.mockResolvedValue({
      ...payload,
      alerts: {
        ...payload.alerts,
        watchWindows: [{ start: '00:00', end: '08:00' }],
        unknownWindows: [{ start: '18:00', end: '00:00' }],
      },
    });
    render(<SurveillanceSettings />);

    expect(await screen.findByLabelText('Plaques suivies — début de la plage 1')).toBeTruthy();
    expect(screen.getByLabelText('Plaques inconnues — fin de la plage 1').value).toBe('00:00');
  });

  it('signale que l analyse est arrêtée sur le serveur', async () => {
    api.getSurveillance.mockResolvedValue({
      ...payload,
      watcher: { enabled: false, limit: 4 },
    });
    render(<SurveillanceSettings />);

    expect(await screen.findByText(/L'analyse en direct est arrêtée/)).toBeTruthy();
  });
});
