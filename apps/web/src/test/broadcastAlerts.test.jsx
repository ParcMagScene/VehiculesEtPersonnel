import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/api', () => ({
  default: {
    getActiveBroadcastAlerts: vi.fn(),
    getUsers: vi.fn(),
    createBroadcastAlert: vi.fn(),
  },
  getApiUrl: () => '',
}));

import BroadcastAlertBanner from '../components/alerts/BroadcastAlertBanner';
import BroadcastAlertModal from '../components/alerts/BroadcastAlertModal';
import api from '../utils/api';

describe('BroadcastAlertBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('affiche les alertes actives et permet de les masquer', async () => {
    api.getActiveBroadcastAlerts.mockResolvedValue([
      {
        id: 1,
        message: 'Réunion à 14 h',
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      },
    ]);

    render(<BroadcastAlertBanner />);

    expect(await screen.findByText('Réunion à 14 h')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Masquer cette alerte'));
    expect(screen.queryByText('Réunion à 14 h')).toBeNull();
  });
});

describe('BroadcastAlertModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getUsers.mockResolvedValue([
      { id: 1, name: 'Alice', email: 'alice@example.com', isBlocked: false },
      { id: 2, name: 'Bob', email: 'bob@example.com', isBlocked: false },
    ]);
    api.createBroadcastAlert.mockResolvedValue({ id: 1 });
  });

  it('diffuse une alerte à tous les utilisateurs avec la durée choisie', async () => {
    const onClose = vi.fn();
    render(<BroadcastAlertModal open onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Alerte importante' },
    });
    fireEvent.change(screen.getByLabelText('Durée de diffusion'), {
      target: { value: '60' },
    });

    await waitFor(() => expect(api.getUsers).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Diffuser/i }));

    await waitFor(() => {
      expect(api.createBroadcastAlert).toHaveBeenCalledWith({
        message: 'Alerte importante',
        durationMinutes: 60,
        targetAll: true,
        userIds: [],
      });
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('permet de cibler une liste d’utilisateurs', async () => {
    const onClose = vi.fn();
    render(<BroadcastAlertModal open onClose={onClose} />);
    await waitFor(() => expect(api.getUsers).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Alerte ciblée' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sélection' }));
    const aliceCheckbox = await screen.findByRole('checkbox', { name: /Alice/ });
    fireEvent.click(aliceCheckbox);
    fireEvent.click(screen.getByRole('button', { name: /Diffuser/i }));

    await waitFor(() => {
      expect(api.createBroadcastAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Alerte ciblée',
          targetAll: false,
          userIds: [1],
        }),
      );
    });
  });
});
