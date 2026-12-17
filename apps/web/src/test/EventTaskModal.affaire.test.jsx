import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import EventTaskModal from '../components/planning/EventTaskModal';
import { PlanningTaskRow } from '../components/planning/PlanningTaskRow';
import api from '../utils/api';

vi.mock('../utils/api', () => ({
  default: {
    getAffaires: vi.fn(),
    getLocations: vi.fn(),
    createTasksBatch: vi.fn(),
    createDisplayEventsBatch: vi.fn(),
    deleteTasksBySource: vi.fn(),
    syncAffaireOperationsFromBLs: vi.fn(),
  },
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}));

const AFFAIRE = {
  id: 849,
  numeroAffaire: 'AF33864',
  nom: 'Le Kft',
  client: 'Le Kft',
  type: 'Location',
};

// Événement fabriqué par le bouton « Tâches » d'un groupe d'affaire.
const AFFAIRE_EVENT = {
  id: 'affaire-849',
  summary: 'Location AF33864 — Le Kft',
  start: { date: '2026-12-11' },
  _affaire: '849',
  clientName: 'Le Kft',
};

const GOOGLE_EVENT = {
  id: 'evt-google-1',
  summary: 'Location AF33864 — Le Kft',
  start: { date: '2026-12-11' },
};

const renderModal = (event) =>
  render(
    <EventTaskModal
      event={event}
      existingTasks={[]}
      affaireTasks={[]}
      onClose={vi.fn()}
      onSave={vi.fn()}
    />,
  );

// Le modal est monté dans un portail : on cherche les étapes dans le document.
const findStep = (label) =>
  [...document.querySelectorAll('.etm-step')].find((el) => el.textContent.includes(label));

// Active une étape (sans événement d'affichage) puis lance la création.
const saveOneStep = async (label) => {
  await waitFor(() => expect(api.syncAffaireOperationsFromBLs).toHaveBeenCalled());
  fireEvent.click(findStep(label).querySelector('.etm-step-header'));
  fireEvent.click(screen.getByRole('button', { name: /Créer 1 tâche/ }));
  await waitFor(() => expect(api.createTasksBatch).toHaveBeenCalledTimes(1));
  return api.createTasksBatch.mock.calls[0][0];
};

describe('EventTaskModal — tâche créée depuis un groupe d’affaire', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAffaires.mockResolvedValue([AFFAIRE]);
    api.createTasksBatch.mockResolvedValue([]);
    api.createDisplayEventsBatch.mockResolvedValue([]);
    api.deleteTasksBySource.mockResolvedValue(undefined);
    api.syncAffaireOperationsFromBLs.mockResolvedValue([{ id: 7, name: 'Opération 1' }]);
  });

  it('crée la tâche en source affaire, sans type dans le titre', async () => {
    renderModal(AFFAIRE_EVENT);
    const tasks = await saveOneStep('Prioritaire');

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      source_type: 'affaire',
      source_id: 'affaire-849',
      affaire_num: 'AF33864',
      google_event_title: 'Le Kft',
      section: 'taches_prioritaires',
      operation_id: 7,
    });
    // Le titre reste l'étape seule : ni « Location », ni le nom de l'affaire.
    expect(tasks[0].title).toBe('🔴 Prioritaire');
    expect(tasks[0].title).not.toMatch(/Location|Le Kft/i);
  });

  it('garde la source Google et le titre d’événement pour un vrai événement', async () => {
    renderModal(GOOGLE_EVENT);
    const tasks = await saveOneStep('Prioritaire');

    expect(tasks[0]).toMatchObject({
      source_type: 'google_event',
      source_id: 'evt-google-1',
    });
    expect(tasks[0].title).toBe('🔴 Prioritaire — Location — Le Kft');
    expect(tasks[0].google_event_title).toBe('Location — Le Kft');
  });

  it('affiche la tâche créée sans badge Google', async () => {
    renderModal(AFFAIRE_EVENT);
    const [created] = await saveOneStep('Prioritaire');

    const { container } = render(
      <PlanningTaskRow
        task={{ ...created, id: 'new-task', date: '2026-12-11', status: 'pending', visible: 1 }}
        affaireByNum={new Map()}
        onCycleStatus={vi.fn()}
        onEdit={vi.fn()}
        onOpenTrip={vi.fn()}
        renderMultiAssign={() => null}
      />,
    );

    expect(container.querySelector('.google-mini-badge')).toBeNull();
    expect(container.querySelector('.task-nom-title')?.textContent).not.toMatch(/Location/i);
  });
});
