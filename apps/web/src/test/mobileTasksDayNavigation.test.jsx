import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { addDays, format, parseISO } from 'date-fns';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/api', () => ({
  default: {
    getPersons: vi.fn(),
    getTasks: vi.fn(),
    updateTask: vi.fn(),
  },
  getApiUrl: () => '',
}));

import MobileTasks from '../components/mobile/MobileTasks';
import api from '../utils/api';
import { getTodayLocal } from '../utils/dateUtils';

describe('MobileTasks — navigation par jour', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPersons.mockResolvedValue([{ id: 5, userId: 1 }]);
    api.getTasks.mockResolvedValue([]);
  });

  it('charge les tâches du jour suivant puis revient à aujourd’hui', async () => {
    const today = getTodayLocal();
    const tomorrow = format(addDays(parseISO(today), 1), 'yyyy-MM-dd');

    render(<MobileTasks currentUser={{ id: 1, name: 'Jean', isAdmin: false }} />);

    await waitFor(() => {
      expect(api.getTasks).toHaveBeenCalledWith({ date: today });
    });

    fireEvent.click(screen.getByLabelText('Jour suivant'));

    await waitFor(() => {
      expect(api.getTasks).toHaveBeenCalledWith({ date: tomorrow });
    });

    fireEvent.click(screen.getByText("Aujourd'hui"));

    await waitFor(() => {
      const calls = api.getTasks.mock.calls.map((call) => call[0].date);
      expect(calls[calls.length - 1]).toBe(today);
    });
  });
});
