import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ModuleHost from '../components/app/ModuleHost';
import Header from '../components/Header';

vi.mock('../utils/api', () => ({
  getApiUrl: () => 'http://localhost:3003/api',
  default: {
    getControlsDashboard: vi.fn().mockResolvedValue({ success: false, stats: {} }),
  },
}));

vi.mock('../components/header/HeaderActions', () => ({ default: () => null }));
vi.mock('../components/header/HeaderNotifications', () => ({ default: () => null }));
vi.mock('../components/video/VideoPanel', () => ({
  default: () => <div data-testid="video-panel" />,
}));

const adminUser = { id: 1, name: 'Admin', isAdmin: true };
const normalUser = { id: 2, name: 'Utilisateur', isAdmin: false };

const headerProps = {
  activeModule: 'vehicles',
  setActiveModule: vi.fn(),
  currentUser: normalUser,
  onOpenHelp: vi.fn(),
  tabPrefs: {},
  theme: 'dark',
  onToggleTheme: vi.fn(),
};

describe('Vidéo — accès réservé aux administrateurs', () => {
  it('masque l’onglet Vidéo dans le Header pour un non-admin', async () => {
    await act(async () => {
      render(<Header {...headerProps} />);
    });

    const tablist = screen.getByRole('tablist', { name: 'Module principal' });
    expect(within(tablist).queryByRole('tab', { name: /vidéo/i })).not.toBeInTheDocument();
  });

  it('ne rend pas VideoPanel pour un non-admin dans ModuleHost', () => {
    render(<ModuleHost activeModule="video" data={{}} currentUser={normalUser} />);

    expect(screen.queryByTestId('video-panel')).not.toBeInTheDocument();
  });

  it('rend VideoPanel pour un administrateur dans ModuleHost', async () => {
    render(<ModuleHost activeModule="video" data={{}} currentUser={adminUser} />);

    expect(await screen.findByTestId('video-panel')).toBeInTheDocument();
  });
});
