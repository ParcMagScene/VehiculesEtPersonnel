import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, toastMock } = vi.hoisted(() => ({
  apiMock: {
    getAffaires: vi.fn(),
    getLocations: vi.fn(),
    getAssociationDuplicates: vi.fn(),
    associateTasksAffaire: vi.fn(),
  },
  toastMock: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/design-system', () => ({
  Button: ({ children, ...props }) => <button {...props}>{children}</button>,
  FormField: ({ label, children }) => (
    <div>
      <label>{label}</label>
      {children}
    </div>
  ),
  Input: (props) => <input {...props} />,
  Modal: ({ open, children }) => (open ? <div role="dialog">{children}</div> : null),
  ModalBody: ({ children }) => <div>{children}</div>,
  ModalFooter: ({ children }) => <div>{children}</div>,
  ModalHeader: ({ children }) => <div>{children}</div>,
  Select: ({ children, ...props }) => <select {...props}>{children}</select>,
}));

vi.mock('lucide-react', () => ({
  Briefcase: () => <span />,
  Check: () => <span />,
  ChevronDown: () => <span />,
  MapPin: () => <span />,
  Plus: () => <span />,
  Search: () => <span />,
  X: () => <span />,
}));

vi.mock('../hooks/useAffaireOperations', () => ({
  default: () => ({ operations: [], loading: false, error: '' }),
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => toastMock,
}));

vi.mock('../utils/api', () => ({ default: apiMock }));

vi.mock('../components/AffaireBadge', () => ({
  default: ({ numero }) => <span>{numero}</span>,
}));

import AssociateAffaireModal from '../components/planning/AssociateAffaireModal';

describe('AssociateAffaireModal — tâches ignorées', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getAffaires.mockResolvedValue([
      {
        id: 1,
        numeroAffaire: 'AF90001',
        client: 'Client Alpha',
        nom: 'Affaire Alpha',
        adresseLivraison: '12 rue du Test, 75000 Paris',
      },
    ]);
    apiMock.getAssociationDuplicates.mockResolvedValue({ success: true, duplicates: [] });
    apiMock.associateTasksAffaire.mockResolvedValue({
      success: true,
      updated: 1,
      affaire_num: 'AF90001',
      skipped: [
        { id: 'task-linked', reason: 'already_linked', affaire_num: 'AF90002' },
        { id: 'task-deleted', reason: 'not_found' },
      ],
    });
  });

  it('affiche les tâches ignorées avec leur raison et garde la fenêtre ouverte', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDone = vi.fn();

    render(
      <AssociateAffaireModal
        tasks={[
          { id: 'task-ok', title: 'Tâche libre' },
          { id: 'task-linked', title: 'Tâche déjà liée' },
          { id: 'task-deleted', title: 'Tâche supprimée' },
        ]}
        onClose={onClose}
        onDone={onDone}
      />,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: /AF90001/ }));
    await waitFor(() => expect(apiMock.getAssociationDuplicates).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Associer (3)' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Associer (3)' }));

    await waitFor(() =>
      expect(apiMock.associateTasksAffaire).toHaveBeenCalledWith({
        taskIds: ['task-ok', 'task-linked', 'task-deleted'],
        affaire_num: 'AF90001',
        operation_id: null,
      }),
    );

    expect(await screen.findByText('Tâches ignorées (2)')).toBeInTheDocument();
    expect(screen.getByText('1 tâche(s) associée(s) à AF90001.')).toBeInTheDocument();
    expect(screen.getByText('Tâche déjà liée')).toBeInTheDocument();
    expect(screen.getByText('Déjà liée à une affaire')).toBeInTheDocument();
    expect(screen.getByText('Affaire actuelle : AF90002')).toBeInTheDocument();
    expect(screen.getByText('Tâche supprimée')).toBeInTheDocument();
    expect(screen.getByText('Introuvable ou supprimée')).toBeInTheDocument();
    expect(toastMock.warning).toHaveBeenCalledWith('2 tâche(s) ignorée(s).');
    expect(onClose).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('affiche le lieu et le client appliqués et permet de choisir un autre lieu', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDone = vi.fn();
    apiMock.associateTasksAffaire.mockResolvedValue({
      success: true,
      updated: 2,
      skipped: [],
      affaire_num: 'AF90001',
    });

    render(
      <AssociateAffaireModal
        tasks={[
          {
            id: 'task-1',
            title: 'Tâche avec lieu',
            locationAddress: 'Ancien lieu',
            clientName: 'Client Existant',
          },
          { id: 'task-2', title: 'Tâche sans lieu' },
        ]}
        onClose={onClose}
        onDone={onDone}
      />,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: /AF90001/ }));

    expect(screen.getByText('Aperçu avant validation')).toBeInTheDocument();
    expect(screen.getByText('12 rue du Test, 75000 Paris')).toBeInTheDocument();
    expect(screen.getByText(/Client : Client Existant \(existant conservé\)/)).toBeInTheDocument();
    expect(screen.getByText(/Lieu : Ancien lieu \(existant conservé\)/)).toBeInTheDocument();
    expect(screen.getByText(/Client : Client Alpha/)).toBeInTheDocument();
    expect(screen.getByText(/Lieu : 12 rue du Test, 75000 Paris/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Garder les lieux existants' })).toBeChecked();
    await waitFor(() => expect(apiMock.getAssociationDuplicates).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Associer (2)' })).toBeEnabled());

    await user.click(screen.getByRole('radio', { name: 'Choisir un autre lieu' }));
    const locationSelect = screen.getByRole('combobox', { name: 'Autre lieu' });
    expect(locationSelect).toHaveTextContent('12 rue du Test, 75000 Paris');
    await user.click(locationSelect);
    const locationSearch = await screen.findByRole('searchbox', {
      name: /Rechercher un lieu/i,
    });
    await user.type(locationSearch, 'Nouveau lieu');
    await user.click(
      await screen.findByRole('option', {
        name: /Utiliser « Nouveau lieu » comme adresse libre/,
      }),
    );
    expect(screen.getAllByText(/Lieu : Nouveau lieu/)).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Associer (2)' }));
    await waitFor(() =>
      expect(apiMock.associateTasksAffaire).toHaveBeenCalledWith({
        taskIds: ['task-1', 'task-2'],
        affaire_num: 'AF90001',
        operation_id: null,
        location_address: 'Nouveau lieu',
      }),
    );
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('détecte les doublons avant l’association et permet de les ignorer', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDone = vi.fn();
    apiMock.getAssociationDuplicates.mockResolvedValue({
      success: true,
      duplicates: [
        {
          task_id: 'task-dup',
          task_title: 'Tâche en double',
          date: '2099-04-15',
          section: 'manual',
          existing_task: {
            id: 'task-existing',
            title: 'Tâche existante',
            date: '2099-04-15',
            section: 'manual',
            affaire_num: 'AF90001',
            operation_id: null,
          },
        },
      ],
    });
    apiMock.associateTasksAffaire.mockResolvedValue({
      success: true,
      updated: 1,
      skipped: [
        {
          id: 'task-dup',
          reason: 'duplicate_ignored',
          duplicate_of: 'task-existing',
          duplicate_title: 'Tâche existante',
        },
      ],
      merged: [],
      affaire_num: 'AF90001',
    });

    render(
      <AssociateAffaireModal
        tasks={[
          { id: 'task-ok', title: 'Tâche libre' },
          { id: 'task-dup', title: 'Tâche en double' },
        ]}
        onClose={onClose}
        onDone={onDone}
      />,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: /AF90001/ }));

    expect(await screen.findByText('Doublons détectés (1)')).toBeInTheDocument();
    expect(screen.getByText(/Existe déjà : Tâche existante/)).toBeInTheDocument();
    const submitButton = screen.getByRole('button', { name: 'Associer (2)' });
    expect(submitButton).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: 'Ignorer les doublons' }));
    expect(submitButton).toBeEnabled();
    await user.click(submitButton);

    await waitFor(() =>
      expect(apiMock.associateTasksAffaire).toHaveBeenCalledWith({
        taskIds: ['task-ok', 'task-dup'],
        affaire_num: 'AF90001',
        operation_id: null,
        duplicate_action: 'ignore',
      }),
    );
    expect(await screen.findByText('Tâches ignorées (1)')).toBeInTheDocument();
    expect(screen.getByText('Doublon ignoré')).toBeInTheDocument();
    expect(screen.getByText('Doublon de : Tâche existante')).toBeInTheDocument();
    expect(toastMock.warning).toHaveBeenCalledWith('1 tâche(s) ignorée(s).');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('propose de fusionner les doublons avec la tâche existante', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDone = vi.fn();
    apiMock.getAssociationDuplicates.mockResolvedValue({
      success: true,
      duplicates: [
        {
          task_id: 'task-dup',
          task_title: 'Tâche en double',
          date: '2099-04-15',
          section: 'manual',
          existing_task: {
            id: 'task-existing',
            title: 'Tâche existante',
            date: '2099-04-15',
            section: 'manual',
            affaire_num: 'AF90001',
            operation_id: null,
          },
        },
      ],
    });
    apiMock.associateTasksAffaire.mockResolvedValue({
      success: true,
      updated: 1,
      skipped: [],
      merged: [
        {
          id: 'task-dup',
          title: 'Tâche en double',
          target_id: 'task-existing',
          target_title: 'Tâche existante',
        },
      ],
      affaire_num: 'AF90001',
    });

    render(
      <AssociateAffaireModal
        tasks={[
          { id: 'task-ok', title: 'Tâche libre' },
          { id: 'task-dup', title: 'Tâche en double' },
        ]}
        onClose={onClose}
        onDone={onDone}
      />,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: /AF90001/ }));

    expect(await screen.findByText('Doublons détectés (1)')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Fusionner les doublons' }));
    await user.click(screen.getByRole('button', { name: 'Associer (2)' }));

    await waitFor(() =>
      expect(apiMock.associateTasksAffaire).toHaveBeenCalledWith({
        taskIds: ['task-ok', 'task-dup'],
        affaire_num: 'AF90001',
        operation_id: null,
        duplicate_action: 'merge',
      }),
    );
    expect(await screen.findByText('Doublons fusionnés (1)')).toBeInTheDocument();
    expect(screen.getByText('Fusionnée avec : Tâche existante')).toBeInTheDocument();
    expect(
      screen.getByText('1 doublon(s) fusionné(s) avec une tâche existante.'),
    ).toBeInTheDocument();
    expect(toastMock.success).toHaveBeenCalledWith(
      '1 doublon(s) fusionné(s) avec une tâche existante.',
    );
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
