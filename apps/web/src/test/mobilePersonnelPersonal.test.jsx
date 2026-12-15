import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { guardRun } = vi.hoisted(() => ({ guardRun: vi.fn() }));

vi.mock('../utils/api', () => ({
  default: {
    getPersons: vi.fn(),
    getPersonnelPlanning: vi.fn(),
    createAvailability: vi.fn(),
  },
  getApiUrl: () => '',
}));

vi.mock('../hooks/usePersonalActionGuard', () => ({
  default: () => ({ run: guardRun, dialogProps: {}, isTeamAccount: false }),
}));

import MobilePersonnel from '../components/mobile/MobilePersonnel';
import api from '../utils/api';

const ASYNC_TIMEOUT = 5000;

const MY_PERSON = {
  id: 5,
  userId: 1,
  firstName: 'Jean',
  lastName: 'Test',
  status: 'active',
  type: 'permanent',
};

describe('MobilePersonnel — planning personnel et indisponibilités', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPersons.mockResolvedValue([MY_PERSON]);
    api.getPersonnelPlanning.mockResolvedValue({
      missions: [],
      availabilities: [],
      taskAssignments: [],
    });
    api.createAvailability.mockResolvedValue({ id: 10 });
    guardRun.mockImplementation(async ({ direct, onSuccess }) => {
      const result = await direct();
      onSuccess?.(result);
      return result;
    });
  });

  it('affiche le planning personnel et enregistre une indisponibilité', async () => {
    render(<MobilePersonnel currentUser={{ id: 1, name: 'Jean Test', isAdmin: false }} />);

    await waitFor(
      () => {
        expect(api.getPersonnelPlanning).toHaveBeenCalledWith(
          expect.objectContaining({ personId: MY_PERSON.id }),
        );
      },
      { timeout: ASYNC_TIMEOUT },
    );

    const button = await screen.findByRole(
      'button',
      { name: /Déclarer une indisponibilité/i },
      { timeout: ASYNC_TIMEOUT },
    );
    expect(button).toBeInTheDocument();
    expect(screen.getByText('Jean Test')).toBeInTheDocument();

    fireEvent.click(button);
    expect(
      await screen.findByRole(
        'heading',
        { name: /Déclarer une indisponibilité/i },
        { timeout: ASYNC_TIMEOUT },
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(
      () => {
        expect(api.createAvailability).toHaveBeenCalledWith(
          expect.objectContaining({
            person_id: MY_PERSON.id,
            type: 'absence',
            start_period: 'AM',
            end_period: 'PM',
            source: 'personal',
          }),
        );
      },
      { timeout: ASYNC_TIMEOUT },
    );
  }, 15000);
});
