// Test — Photo furtive mobile : accès appareil photo/fichier et durée stylisée.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../utils/api', () => ({
  default: {
    getDisplaySneakyPhotoStatus: vi.fn(),
    uploadDisplaySneakyPhoto: vi.fn(),
    deleteDisplaySneakyPhoto: vi.fn(),
  },
  getApiUrl: () => '',
}));

import MobileSneakyPhoto from '../components/mobile/MobileSneakyPhoto';
import { ToastProvider } from '../hooks/useToast';
import api from '../utils/api';

describe('MobileSneakyPhoto', () => {
  it('propose Appareil photo et Fichier avec la durée stylisée', async () => {
    api.getDisplaySneakyPhotoStatus.mockResolvedValue({ active: false });
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() };
    const { container } = render(
      <ToastProvider toast={toast}>
        <MobileSneakyPhoto currentUser={{ isAdmin: true }} />
      </ToastProvider>,
    );

    expect(await screen.findByRole('button', { name: /Appareil photo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fichier' })).toBeInTheDocument();

    const inputs = container.querySelectorAll('input[type="file"]');
    expect(inputs).toHaveLength(2);
    expect(inputs[0].getAttribute('capture')).toBe('environment');
    expect(inputs[0].getAttribute('accept')).toBe('image/*');
    expect(inputs[1].getAttribute('capture')).toBeNull();

    const select = screen.getByRole('combobox', { name: "Durée d'affichage" });
    expect(select.value).toBe('60');
    expect(select.closest('.msneaky-duration-select')).not.toBeNull();
  });
});
