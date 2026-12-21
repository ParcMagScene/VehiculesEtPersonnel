import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    isAuthLoading: false,
    currentUser: { id: 1, isAdmin: true },
  }),
}));

vi.mock('../utils/api', () => ({
  default: {
    request: vi.fn().mockResolvedValue({ settings: { options: { publicAccess: false } } }),
  },
}));

vi.mock('../components/mobile/MagtrisGame', () => ({
  default: () => <div>Jeu TetriMag</div>,
}));

import MagtrisDetachedView from '../components/magtris/MagtrisDetachedView';

describe('MagtrisDetachedView', () => {
  beforeEach(() => {
    localStorage.clear();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-palette');
    document.documentElement.removeAttribute('data-density');
    localStorage.clear();
  });

  it('applique le mode sombre enregistré à la fenêtre détachée', async () => {
    localStorage.setItem('emag-theme', 'dark');

    render(<MagtrisDetachedView />);

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
    expect(await screen.findByText('Jeu TetriMag')).toBeInTheDocument();
  });
});
