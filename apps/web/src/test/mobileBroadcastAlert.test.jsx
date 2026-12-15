import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMock = vi.hoisted(() => ({
  navigate: vi.fn(),
  goBack: vi.fn(),
}));

vi.mock('../utils/api', () => ({
  default: {
    isAuthenticated: vi.fn(),
    getCurrentUser: vi.fn(),
    getActiveBroadcastAlerts: vi.fn(),
    getDisplayPendingAlerts: vi.fn(),
    getUsers: vi.fn(),
    createBroadcastAlert: vi.fn(),
    getPreferences: vi.fn(),
    savePreferences: vi.fn(),
    request: vi.fn(),
    logout: vi.fn(),
    getVehicles: vi.fn(),
    getReservations: vi.fn(),
    getMaintenances: vi.fn(),
    getAllClients: vi.fn(),
    getDrivers: vi.fn(),
    getGarages: vi.fn(),
  },
  getApiUrl: () => '',
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    userPrefsRef: { current: {} },
    updatePreferences: vi.fn(),
  }),
}));

vi.mock('../hooks/useTheme', () => ({
  PALETTES: [],
  useTheme: () => ({
    theme: 'light',
    isDark: false,
    toggleTheme: vi.fn(),
    palette: 'default',
    setPalette: vi.fn(),
  }),
}));

vi.mock('../hooks/useMobileRouter', () => ({
  default: () => ({
    currentScreen: 'home',
    qrUid: null,
    qrRef: null,
    params: {},
    navigate: routerMock.navigate,
    goBack: routerMock.goBack,
  }),
}));

vi.mock('../hooks/useSwipeBack', () => ({
  default: () => ({ swipeBackProps: {}, swipeProgress: 0 }),
}));

vi.mock('../hooks/useTaskNotifications', () => ({
  useTaskNotifications: () => {},
}));

vi.mock('../hooks/useMessagingStream', () => ({
  useMessagingStream: () => ({ unreadMsgCount: 0 }),
}));

vi.mock('../hooks/useMagtrisInvites', () => ({
  useMagtrisInvites: () => ({ inviteCount: 0 }),
}));

vi.mock('../components/alerts/TaskAlertPill', () => ({
  default: () => null,
}));

import MobileApp from '../components/mobile/MobileApp';
import MobileHeader from '../components/mobile/MobileHeader';
import api from '../utils/api';

const ADMIN_USER = { id: 1, name: 'Admin Test', email: 'admin@example.com', isAdmin: true };
const REGULAR_USER = { id: 2, name: 'Simple Test', email: 'simple@example.com', isAdmin: false };

function setViewport(width, height) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
}

function renderHeader({ currentUser, onBroadcastAlert = vi.fn() }) {
  render(
    <MobileHeader
      currentScreen="home"
      currentUser={currentUser}
      onHome={vi.fn()}
      onMessaging={vi.fn()}
      onUserMenu={vi.fn()}
      onBroadcastAlert={onBroadcastAlert}
    />,
  );
  return { onBroadcastAlert };
}

describe('MobileHeader — pastille admin', () => {
  it('affiche la pastille admin et lance la diffusion au clic', () => {
    const { onBroadcastAlert } = renderHeader({ currentUser: ADMIN_USER });

    const trigger = screen.getByRole('button', { name: 'Diffuser une alerte' });
    expect(trigger).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(onBroadcastAlert).toHaveBeenCalledTimes(1);
  });

  it('reste absente pour un non-admin', () => {
    renderHeader({ currentUser: REGULAR_USER });

    expect(screen.queryByRole('button', { name: 'Diffuser une alerte' })).toBeNull();
    expect(screen.getByRole('banner')).not.toHaveClass('mobile-header--admin');
  });
});

describe('MobileApp — diffusion sur petit écran', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setViewport(390, 780);

    api.isAuthenticated.mockReturnValue(true);
    api.getCurrentUser.mockReturnValue(ADMIN_USER);
    api.getActiveBroadcastAlerts.mockResolvedValue([]);
    api.getUsers.mockResolvedValue([
      { id: 1, name: 'Alice', email: 'alice@example.com', isBlocked: false },
    ]);
    api.createBroadcastAlert.mockResolvedValue({ id: 1 });
    api.getPreferences.mockResolvedValue({});
    api.request.mockResolvedValue({ settings: { options: {} } });
    api.getVehicles.mockResolvedValue([]);
    api.getReservations.mockResolvedValue([]);
    api.getMaintenances.mockResolvedValue([]);
    api.getAllClients.mockResolvedValue([]);
    api.getDrivers.mockResolvedValue([]);
    api.getGarages.mockResolvedValue([]);
  });

  it('ouvre la modal de diffusion depuis la pastille admin', async () => {
    render(<MobileApp />);

    const trigger = await screen.findByRole('button', { name: 'Diffuser une alerte' });
    fireEvent.click(trigger);

    expect(await screen.findByRole('dialog', { name: 'Diffuser une alerte' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Diffuser une alerte' })).toBeInTheDocument();
  });

  it('ne montre pas la pastille pour un non-admin connecté', async () => {
    api.getCurrentUser.mockReturnValue(REGULAR_USER);

    render(<MobileApp />);

    expect(await screen.findByRole('button', { name: 'Messagerie' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Diffuser une alerte' })).toBeNull();
  });
});
