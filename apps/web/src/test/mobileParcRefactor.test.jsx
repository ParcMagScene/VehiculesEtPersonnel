import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  filterAvailableVehicles,
  isHiddenMaintenance,
  isInactiveMaintenance,
} from '../components/mobile/mobilePlanningFilter';
import { getParcTab, PARC_SCREENS, PARC_TABS } from '../components/mobile/parcTabs';
import { dayIndex } from '../utils/reservationConflict';

const routerMock = vi.hoisted(() => ({
  currentScreen: 'reservations',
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
    currentScreen: routerMock.currentScreen,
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

vi.mock('../components/mobile/MobileParcDashboard', () => ({
  default: ({ activeTab, onReservationCreated, onMaintenanceCreated }) => (
    <div>
      <span data-testid="active-tab">{activeTab}</span>
      <button type="button" onClick={() => onReservationCreated({ id: 'r-new', vehicleId: 1 })}>
        Créer réservation
      </button>
      <button type="button" onClick={() => onMaintenanceCreated({ id: 'm-new', vehicleId: 1 })}>
        Créer intervention
      </button>
    </div>
  ),
}));

import MobileApp from '../components/mobile/MobileApp';
import api from '../utils/api';

const ADMIN_USER = { id: 1, name: 'Admin Test', email: 'admin@example.com', isAdmin: true };

const dayRange = (date) => {
  const start = dayIndex(date) * 1440;
  return { rangeStart: start, rangeEnd: start + 1440 };
};

const weekRange = (monday) => {
  const start = dayIndex(monday) * 1440;
  return { rangeStart: start, rangeEnd: start + 7 * 1440 };
};

const VEHICLES = [
  { id: 1, name: 'Véhicule 1' },
  { id: 2, name: 'Véhicule 2' },
];

describe('mapping des onglets du parc', () => {
  it('associe chaque écran du parc à son onglet', () => {
    expect(getParcTab('parc-dashboard')).toBe('planning');
    expect(getParcTab('planning')).toBe('planning');
    expect(getParcTab('reservations')).toBe('reservations');
    expect(getParcTab('maintenances')).toBe('maintenances');
  });

  it('déclare les écrans du parc et exclut les autres écrans', () => {
    expect([...PARC_SCREENS].sort()).toEqual([
      'maintenances',
      'parc-dashboard',
      'planning',
      'reservations',
    ]);
    expect(PARC_SCREENS.has('availability')).toBe(false);
  });

  it('retombe sur planning pour un écran inconnu', () => {
    expect(getParcTab('home')).toBe('planning');
    expect(getParcTab('availability')).toBe('planning');
  });

  it('expose les trois onglets attendus', () => {
    expect(PARC_TABS.map((tab) => tab.value)).toEqual(['planning', 'reservations', 'maintenances']);
    expect(PARC_TABS.map((tab) => tab.label)).toEqual([
      'Planning',
      'Réservations',
      'Interventions',
    ]);
  });
});

describe('filtre Disponible du planning mobile', () => {
  it('masque un véhicule réservé sur le jour affiché', () => {
    const reservations = [
      { id: 'r1', vehicleId: 1, startDate: '2026-12-18', endDate: '2026-12-18' },
    ];
    const result = filterAvailableVehicles({
      vehicles: VEHICLES,
      reservations,
      maintenances: [],
      ...dayRange('2026-12-18'),
    });
    expect(result.map((vehicle) => vehicle.id)).toEqual([2]);
  });

  it('ne masque pas un véhicule réservé un autre jour en vue jour', () => {
    const reservations = [
      { id: 'r1', vehicleId: 1, startDate: '2026-12-19', endDate: '2026-12-19' },
    ];
    const result = filterAvailableVehicles({
      vehicles: VEHICLES,
      reservations,
      maintenances: [],
      ...dayRange('2026-12-18'),
    });
    expect(result.map((vehicle) => vehicle.id)).toEqual([1, 2]);
  });

  it('masque un véhicule réservé dans la semaine en vue semaine', () => {
    const reservations = [
      { id: 'r1', vehicleId: 1, startDate: '2026-12-19', endDate: '2026-12-19' },
    ];
    const result = filterAvailableVehicles({
      vehicles: VEHICLES,
      reservations,
      maintenances: [],
      ...weekRange('2026-12-14'),
    });
    expect(result.map((vehicle) => vehicle.id)).toEqual([2]);
  });

  it('applique la même règle en vue jour et en vue semaine', () => {
    const reservations = [
      { id: 'r1', vehicleId: 1, startDate: '2026-12-18', endDate: '2026-12-18' },
    ];
    const dayResult = filterAvailableVehicles({
      vehicles: VEHICLES,
      reservations,
      maintenances: [],
      ...dayRange('2026-12-18'),
    });
    const weekResult = filterAvailableVehicles({
      vehicles: VEHICLES,
      reservations,
      maintenances: [],
      ...weekRange('2026-12-14'),
    });
    expect(dayResult.map((vehicle) => vehicle.id)).toEqual([2]);
    expect(weekResult.map((vehicle) => vehicle.id)).toEqual([2]);
  });

  it('ignore les interventions masquées (reported et requested)', () => {
    for (const status of ['reported', 'requested']) {
      const maintenances = [
        { id: 'm1', vehicleId: 1, startDate: '2026-12-18', endDate: '2026-12-18', status },
      ];
      const result = filterAvailableVehicles({
        vehicles: VEHICLES,
        reservations: [],
        maintenances,
        ...dayRange('2026-12-18'),
      });
      expect(result.map((vehicle) => vehicle.id)).toEqual([1, 2]);
    }
  });

  it('ignore les interventions annulées et terminées', () => {
    for (const status of ['cancelled', 'CANCELLED', 'completed', 'COMPLETED']) {
      const maintenances = [
        { id: 'm1', vehicleId: 1, startDate: '2026-12-18', endDate: '2026-12-18', status },
      ];
      const result = filterAvailableVehicles({
        vehicles: VEHICLES,
        reservations: [],
        maintenances,
        ...dayRange('2026-12-18'),
      });
      expect(result.map((vehicle) => vehicle.id)).toEqual([1, 2]);
    }
  });

  it('masque un véhicule avec une intervention active', () => {
    for (const status of ['scheduled', 'pending', 'in_progress']) {
      const maintenances = [
        { id: 'm1', vehicleId: 1, startDate: '2026-12-18', endDate: '2026-12-18', status },
      ];
      const result = filterAvailableVehicles({
        vehicles: VEHICLES,
        reservations: [],
        maintenances,
        ...dayRange('2026-12-18'),
      });
      expect(result.map((vehicle) => vehicle.id)).toEqual([2]);
    }
  });

  it('classe les interventions masquées, annulées et terminées comme inactives', () => {
    expect(isHiddenMaintenance({ status: 'reported' })).toBe(true);
    expect(isHiddenMaintenance({ status: 'requested' })).toBe(true);
    expect(isHiddenMaintenance({ status: 'cancelled' })).toBe(true);
    expect(isHiddenMaintenance({ status: 'scheduled' })).toBe(false);
    expect(isInactiveMaintenance({ status: 'reported' })).toBe(true);
    expect(isInactiveMaintenance({ status: 'requested' })).toBe(true);
    expect(isInactiveMaintenance({ status: 'cancelled' })).toBe(true);
    expect(isInactiveMaintenance({ status: 'CANCELLED' })).toBe(true);
    expect(isInactiveMaintenance({ status: 'completed' })).toBe(true);
    expect(isInactiveMaintenance({ status: 'scheduled' })).toBe(false);
  });
});

describe('MobileApp — maintien sur l’onglet après création', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    routerMock.currentScreen = 'reservations';

    api.isAuthenticated.mockReturnValue(true);
    api.getCurrentUser.mockReturnValue(ADMIN_USER);
    api.getActiveBroadcastAlerts.mockResolvedValue([]);
    api.getDisplayPendingAlerts.mockResolvedValue([]);
    api.getUsers.mockResolvedValue([]);
    api.getPreferences.mockResolvedValue({});
    api.request.mockResolvedValue({ settings: { options: {} } });
    api.getVehicles.mockResolvedValue([]);
    api.getReservations.mockResolvedValue([]);
    api.getMaintenances.mockResolvedValue([]);
    api.getAllClients.mockResolvedValue([]);
    api.getDrivers.mockResolvedValue([]);
    api.getGarages.mockResolvedValue([]);
  });

  it('reste sur l’onglet Réservations après création d’une réservation', async () => {
    render(<MobileApp />);

    expect(await screen.findByTestId('active-tab')).toHaveTextContent('reservations');
    fireEvent.click(screen.getByRole('button', { name: 'Créer réservation' }));

    expect(routerMock.navigate).not.toHaveBeenCalledWith('home');
  });

  it('reste sur l’onglet Interventions après création d’une intervention', async () => {
    routerMock.currentScreen = 'maintenances';
    render(<MobileApp />);

    expect(await screen.findByTestId('active-tab')).toHaveTextContent('maintenances');
    fireEvent.click(screen.getByRole('button', { name: 'Créer intervention' }));

    expect(routerMock.navigate).not.toHaveBeenCalledWith('home');
  });
});
