import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { guardRun } = vi.hoisted(() => ({ guardRun: vi.fn() }));

vi.mock('../utils/api', () => ({
  default: {
    getPersons: vi.fn(),
    getPersonnelPlanning: vi.fn(),
  },
  getApiUrl: () => '',
}));

vi.mock('../hooks/usePersonalActionGuard', () => ({
  default: () => ({ run: guardRun, dialogProps: {} }),
}));

import MobilePersonnel from '../components/mobile/MobilePersonnel';
import api from '../utils/api';

const ASYNC_TIMEOUT = 5000;

const ADMIN_PERSON = {
  id: 5,
  userId: 1,
  firstName: 'Admin',
  lastName: 'Test',
  status: 'active',
  type: 'permanent',
};

const TEAM_PERSON = {
  id: 6,
  userId: 2,
  firstName: 'Jean',
  lastName: 'Terrain',
  status: 'active',
  type: 'permanent',
};

describe('MobilePersonnel — vue Équipe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPersons.mockResolvedValue([ADMIN_PERSON, TEAM_PERSON]);
    api.getPersonnelPlanning.mockResolvedValue({
      missions: [],
      availabilities: [],
      taskAssignments: [],
    });
  });

  it('charge mon planning puis celui de l’équipe quand un admin choisit Équipe', async () => {
    render(<MobilePersonnel currentUser={{ id: 1, name: 'Admin Test', isAdmin: true }} />);

    await waitFor(
      () => {
        expect(api.getPersonnelPlanning).toHaveBeenCalledWith(
          expect.objectContaining({ personId: ADMIN_PERSON.id }),
        );
      },
      { timeout: ASYNC_TIMEOUT },
    );

    const teamButton = await screen.findByRole(
      'button',
      { name: 'Équipe' },
      { timeout: ASYNC_TIMEOUT },
    );
    fireEvent.click(teamButton);

    await waitFor(
      () => {
        const calls = api.getPersonnelPlanning.mock.calls.map(([params]) => params);
        expect(
          calls.some(
            (params) => params && !Object.prototype.hasOwnProperty.call(params, 'personId'),
          ),
        ).toBe(true);
      },
      { timeout: ASYNC_TIMEOUT },
    );

    expect(teamButton).toHaveAttribute('aria-pressed', 'true');
  }, 15000);
});
