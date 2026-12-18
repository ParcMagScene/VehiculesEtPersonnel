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

describe('MobileTasks — navigation et choix des tâches', () => {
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

  it('donne à un compte non-admin le choix entre ses tâches et toutes les tâches', async () => {
    api.getTasks.mockResolvedValue([
      { id: 1, title: 'La mienne', personId: 5, status: 'pending' },
      { id: 2, title: 'Celle de l’autre', personId: 6, status: 'pending' },
      { id: 3, title: 'Non attribuée', personId: null, status: 'pending' },
    ]);

    render(<MobileTasks currentUser={{ id: 1, name: 'Jean', isAdmin: false }} />);

    expect(await screen.findByText('La mienne')).toBeInTheDocument();
    expect(screen.queryByText('Non attribuée')).not.toBeInTheDocument();
    expect(screen.queryByText('Celle de l’autre')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toutes les tâches' }));
    expect(await screen.findByText('Celle de l’autre')).toBeInTheDocument();
    expect(screen.getByText('Non attribuée')).toBeInTheDocument();
    expect(screen.getByText('La mienne')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mes tâches' }));
    await waitFor(() => {
      expect(screen.queryByText('Celle de l’autre')).not.toBeInTheDocument();
      expect(screen.queryByText('Non attribuée')).not.toBeInTheDocument();
    });
  });

  it('bloque la validation pour un compte en lecture seule', async () => {
    api.getTasks.mockResolvedValue([
      { id: 21, title: 'Tâche figée', personId: 5, status: 'pending' },
    ]);

    render(
      <MobileTasks
        currentUser={{ id: 1, name: 'Jean', isAdmin: false, permissions: { read_only: true } }}
      />,
    );

    expect(await screen.findByText('Tâche figée')).toBeInTheDocument();
    expect(screen.getByTitle('Compte en lecture seule')).toBeDisabled();
    expect(api.updateTask).not.toHaveBeenCalled();
  });

  it('garde le choix des tâches pour un compte sans fiche personnel', async () => {
    api.getTasks.mockResolvedValue([
      { id: 11, title: 'Tâche du jour', personId: 5, status: 'pending' },
    ]);

    render(<MobileTasks currentUser={{ id: 99, name: 'Sans fiche', isAdmin: false }} />);

    expect(
      await screen.findByText('Aucune fiche personnel liée à votre compte'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toutes les tâches' }));
    expect(await screen.findByText('Tâche du jour')).toBeInTheDocument();
  });
});
