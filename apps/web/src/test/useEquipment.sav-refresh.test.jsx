import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useEquipment } from '../components/equipment/useEquipment';
import { refreshBus } from '../utils/refresh-bus';

const apiMock = vi.hoisted(() => ({
  getEquipment: vi.fn(),
  getEquipmentCategories: vi.fn(),
  getSavTickets: vi.fn(),
  getPersons: vi.fn(),
  getEquipmentPhotos: vi.fn(),
  getEquipmentLists: vi.fn(),
  getEquipmentLocationStats: vi.fn(),
  getBrands: vi.fn(),
}));

vi.mock('../utils/api', () => ({ default: apiMock }));
vi.mock('../hooks/useConfirmDialog', () => ({
  useConfirmDialog: () => ({ confirm: vi.fn(), ConfirmDialogRenderer: null }),
}));
vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}));
vi.mock('../utils/locations/fetchDepotZones', () => ({
  fetchAllDepotZones: vi.fn().mockResolvedValue(null),
  fetchDepotZones: vi.fn().mockResolvedValue(null),
  readLocationsV2ClientFlag: vi.fn().mockReturnValue(false),
}));
vi.mock('../utils/permissions', () => ({
  userHasPermission: vi.fn().mockReturnValue(false),
  userIsAdmin: vi.fn().mockReturnValue(false),
}));

describe('useEquipment SAV refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getEquipment.mockResolvedValue([
      { id: 1, name: 'Console', savTickets: [{ id: 101, status: 'open' }] },
      { id: 2, name: 'Projecteur', savTickets: [{ id: 102, status: 'open' }] },
    ]);
    apiMock.getEquipmentCategories.mockResolvedValue([]);
    apiMock.getSavTickets.mockResolvedValue([
      { id: 101, equipment_id: 1, status: 'open' },
      { id: 102, equipment_id: 2, status: 'open' },
    ]);
    apiMock.getPersons.mockResolvedValue([]);
    apiMock.getEquipmentPhotos.mockResolvedValue({ photos: [], logos: [] });
    apiMock.getEquipmentLists.mockResolvedValue([]);
    apiMock.getEquipmentLocationStats.mockResolvedValue(null);
    apiMock.getBrands.mockResolvedValue([]);
  });

  it('refreshes SAV tickets only and preserves nested equipment details', async () => {
    const updatedTickets = [{ id: 201, equipment_id: 1, status: 'closed' }];
    const { result } = renderHook(() => useEquipment({ currentUser: null }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => {
      result.current.setSelectedEquipment({
        id: 1,
        name: 'Console détail',
        notes: 'Keep this detail',
        savTickets: [{ id: 101, status: 'open' }],
      });
      result.current.setDialogEquipment({
        id: 2,
        name: 'Projecteur détail',
        savTickets: [{ id: 102, status: 'open' }],
      });
    });
    apiMock.getSavTickets.mockResolvedValueOnce(updatedTickets);

    act(() => refreshBus.publish('sav'));
    await waitFor(() => expect(apiMock.getSavTickets).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.savTickets).toEqual(updatedTickets));

    expect(apiMock.getEquipment).toHaveBeenCalledTimes(1);
    expect(result.current.equipment[0].savTickets).toEqual(updatedTickets);
    expect(result.current.equipment[1].savTickets).toEqual([]);
    expect(result.current.selectedEquipment).toMatchObject({
      name: 'Console détail',
      notes: 'Keep this detail',
      savTickets: updatedTickets,
    });
    expect(result.current.dialogEquipment).toMatchObject({
      name: 'Projecteur détail',
      savTickets: [],
    });
  });
});
