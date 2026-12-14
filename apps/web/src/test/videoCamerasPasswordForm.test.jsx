// Test — le formulaire du mot de passe commun porte un champ identifiant
// (Chrome l'exige) et enregistre toujours le mot de passe saisi.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import VideoCamerasAdmin from '../components/video/VideoCamerasAdmin';

const { applyCommonPassword } = vi.hoisted(() => ({
  applyCommonPassword: vi.fn(() => Promise.resolve({ updated: 1 })),
}));

vi.mock('../hooks/useCameraList', () => ({
  useCameraList: () => ({
    cameras: [
      {
        id: 1,
        name: 'Caméra entrée',
        brand: 'Dahua',
        ip: '10.0.0.5',
        enabled: true,
        status: 'online',
        username: 'admin',
        hasPassword: true,
      },
    ],
    loading: false,
    error: null,
    refresh: vi.fn(),
    createCamera: vi.fn(),
    updateCamera: vi.fn(),
    deleteCamera: vi.fn(),
    testCamera: vi.fn(),
    testAll: vi.fn(),
    applyCommonPassword,
  }),
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

vi.mock('../hooks/useConfirmDialog', () => ({
  useConfirmDialog: () => ({ confirm: vi.fn(), ConfirmDialogRenderer: null }),
}));

vi.mock('../utils/api', () => ({
  default: { getSnapshotUrl: (id) => `/api/video/cameras/${id}/snapshot` },
}));

describe('formulaire du mot de passe commun', () => {
  it('porte un champ identifiant cache', () => {
    render(<VideoCamerasAdmin />);

    const form = document.querySelector('form.cam-admin__password');
    const user = form.querySelector('input[autocomplete="username"]');

    expect(user).toBeTruthy();
    expect(user.getAttribute('aria-hidden')).toBe('true');
    expect(user.getAttribute('tabindex')).toBe('-1');
    expect(user.value).toBe('admin');
    expect(user.type).toBe('text');
  });

  it('enregistre toujours le mot de passe saisi', async () => {
    render(<VideoCamerasAdmin />);

    const form = document.querySelector('form.cam-admin__password');
    fireEvent.change(screen.getByLabelText('Mot de passe commun des caméras'), {
      target: { value: 'Secret123' },
    });
    fireEvent.submit(form);

    await waitFor(() => expect(applyCommonPassword).toHaveBeenCalledWith('Secret123'));
  });
});
