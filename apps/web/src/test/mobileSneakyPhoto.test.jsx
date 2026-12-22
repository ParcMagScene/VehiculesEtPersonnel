// Test — Photo furtive mobile : accès appareil photo/fichier et durée stylisée.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('affiche un flux actif de plusieurs photos et permet de l’alimenter', async () => {
    api.getDisplaySneakyPhotoStatus.mockResolvedValue({
      active: true,
      expiresAt: '2026-12-22T12:00:00.000Z',
      path: '/display-sneaky/a.png',
      photos: ['/display-sneaky/a.png', '/display-sneaky/b.png'],
      maxPhotos: 10,
    });
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() };
    render(
      <ToastProvider toast={toast}>
        <MobileSneakyPhoto currentUser={{ isAdmin: true }} />
      </ToastProvider>,
    );

    expect(await screen.findByText('Flux actif (2/10 photos)')).toBeInTheDocument();
    expect(screen.getByAltText('Contenu actif 1')).toBeInTheDocument();
    expect(screen.getByAltText('Contenu actif 2')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: "Durée d'affichage" })).toBeNull();
    expect(screen.getByRole('button', { name: /Ajouter la photo/ })).toBeInTheDocument();
  });

  it('remplace la première photo quand le flux a atteint 10 photos', async () => {
    const photos = Array.from({ length: 10 }, (_, i) => `/display-sneaky/p${i}.png`);
    api.getDisplaySneakyPhotoStatus.mockResolvedValue({
      active: true,
      expiresAt: '2026-12-22T12:00:00.000Z',
      path: photos[0],
      photos,
      maxPhotos: 10,
    });
    api.uploadDisplaySneakyPhoto.mockResolvedValue({ success: true });
    if (!URL.createObjectURL) URL.createObjectURL = vi.fn(() => 'blob:preview');
    if (!URL.revokeObjectURL) URL.revokeObjectURL = vi.fn();
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() };
    const { container } = render(
      <ToastProvider toast={toast}>
        <MobileSneakyPhoto currentUser={{ isAdmin: true }} />
      </ToastProvider>,
    );

    expect(await screen.findByText('Flux actif (10/10 photos)')).toBeInTheDocument();
    expect(
      screen.getByText('Flux complet (10/10) : une nouvelle photo remplacera la première.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Le flux contient 10 photos. Une nouvelle photo remplacera la première/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Appareil photo/ })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Fichier' })).not.toBeDisabled();

    const inputs = container.querySelectorAll('input[type="file"]');
    fireEvent.change(inputs[1], {
      target: { files: [new File(['photo'], 'onzieme.png', { type: 'image/png' })] },
    });
    const addButton = screen.getByRole('button', { name: /Ajouter la photo/ });
    expect(addButton).not.toBeDisabled();
    fireEvent.click(addButton);
    await waitFor(() => expect(api.uploadDisplaySneakyPhoto).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith(
      'Photo ajoutée : la première photo a été remplacée.',
    );
  });
});
