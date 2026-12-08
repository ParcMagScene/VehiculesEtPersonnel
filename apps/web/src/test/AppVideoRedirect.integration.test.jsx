import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../App';

const authState = vi.hoisted(() => ({ currentUser: null }));

const appData = vi.hoisted(() => ({
  isDataLoading: false,
  vehicles: [],
  reservations: [],
  maintenances: [],
  persons: [],
  clients: [],
  locations: [],
  users: [],
  ensureData: vi.fn(),
  setReservations: vi.fn(),
  loadMaintenances: vi.fn(),
  handleUpdateIntervention: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => ({
    isAuthenticated: true,
    currentUser: authState.currentUser,
    isAuthLoading: false,
    login: vi.fn(),
    loginPin: vi.fn(),
    logout: vi.fn(),
    updateUser: vi.fn(),
    tabPrefs: {},
    userPrefsRef: { current: {} },
    updatePreferences: vi.fn(),
  }),
}));

vi.mock('../contexts/PersonalAuthContext.jsx', () => ({
  PersonalAuthProvider: ({ children }) => children,
}));

vi.mock('../hooks/useAppData', () => ({ useAppData: () => appData }));
vi.mock('../hooks/useSilentRefresh', () => ({ useSilentRefresh: () => {} }));
vi.mock('../hooks/useDraggableModals', () => ({ useDraggableModals: () => {} }));
vi.mock('../hooks/useDocumentBadge', () => ({ useDocumentBadge: () => {} }));
vi.mock('../hooks/useKeyboardShortcuts', () => ({ useKeyboardShortcuts: () => {} }));
vi.mock('../hooks/useFeedback', () => ({
  useFeedback: () => ({
    toastRef: { current: null },
    toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  }),
}));
vi.mock('../hooks/useTheme', () => ({
  useTheme: () => ({
    theme: 'dark',
    toggleTheme: vi.fn(),
    isDark: true,
    palette: 'default',
    setPalette: vi.fn(),
  }),
}));
vi.mock('../hooks/useVSCodeTheme', () => ({ useVSCodeTheme: () => ({ isVSCode: false }) }));
vi.mock('../hooks/useGoogleCalendar', () => ({
  useGoogleCalendar: () => ({
    googleEvents: [],
    allGoogleEvents: [],
    handleGoogleEventsChange: vi.fn(),
  }),
}));
vi.mock('../hooks/useMessagingStream', () => ({
  useMessagingStream: () => ({ unreadMsgCount: 0 }),
}));
vi.mock('../hooks/useGoogleBannerOrchestration', () => ({
  default: () => ({
    showGoogleBanner: false,
    handleCalendarScroll: vi.fn(),
    googleBannerProps: {},
  }),
}));

vi.mock('../components/app/AppChrome', () => ({
  default: ({ children }) => <div>{children}</div>,
}));
vi.mock('../components/app/GlobalOverlays', () => ({ default: () => null }));
vi.mock('../components/app/ModuleHost', () => ({
  default: ({ activeModule }) => <div data-testid="module-host">{activeModule}</div>,
}));
vi.mock('../components/vehicles/GoogleCalendarBanner', () => ({ default: () => null }));
vi.mock('../components/UpdateAvailableBanner', () => ({ default: () => null }));

const normalUser = { id: 2, name: 'Utilisateur', isAdmin: false };

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

beforeEach(() => {
  authState.currentUser = normalUser;
});

describe('App — accès direct à Vidéo', () => {
  it('redirige un non-admin de ?module=video vers le module par défaut', async () => {
    render(
      <MemoryRouter initialEntries={['/?module=video']}>
        <App />
      </MemoryRouter>,
    );

    const moduleHost = await screen.findByTestId('module-host');
    await waitFor(() => expect(moduleHost).toHaveTextContent('vehicles'));
  });
});
