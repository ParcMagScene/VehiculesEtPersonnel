/**
 * Tests Vitest — TaskFormDialog (T-P0-05b)
 *
 * Vérifie :
 *   - rendu mode create (form vide, bouton "Créer")
 *   - rendu mode edit (form pré-rempli, bouton "Enregistrer")
 *   - validation locale : date requise
 *   - submit envoie un payload propre (trim, coerce)
 *   - affichage d'une erreur backend via `submitError`
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../utils/api', () => ({
  getApiUrl: vi.fn(() => 'http://localhost/api'),
  default: {
    getAffaires: vi
      .fn()
      .mockResolvedValue([{ id: 12, numeroAffaire: 'AF-2026-001', client: 'Client' }]),
    getLocations: vi.fn().mockResolvedValue([]),
    syncAffaireOperationsFromBLs: vi.fn().mockResolvedValue([
      { id: 21, name: 'Feu d’artifice', blFilename: 'BL-feu.pdf' },
      { id: 22, name: 'DJ Set', blFilename: 'BL-dj.pdf' },
    ]),
  },
}));

import TaskFormDialog from '../../components/planning-v2/TaskFormDialog';
import { changeDateField } from '../utils/dateField';

function renderDialog(overrides = {}) {
  const props = {
    open: true,
    mode: 'create',
    initialTask: null,
    onSubmit: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    submitting: false,
    submitError: null,
    ...overrides,
  };
  const utils = render(<TaskFormDialog {...props} />);
  return { ...utils, props };
}

describe('TaskFormDialog', () => {
  it('rendu mode create : titre + bouton Créer', () => {
    renderDialog();
    expect(screen.getByRole('form', { name: /nouvelle tâche/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /créer/i })).toBeInTheDocument();
  });

  it('rendu mode edit : titre + bouton Enregistrer + valeurs pré-remplies', () => {
    renderDialog({
      mode: 'edit',
      initialTask: {
        id: 'abc',
        date: '2026-08-01',
        period: 'PM',
        section: 'chargement',
        title: 'Charger camion',
        notes: 'attention hayon',
        status: 'in_progress',
        person_id: 42,
        affaire_num: 'AF-2026-001',
        visible: 1,
      },
    });
    expect(screen.getByRole('form', { name: /modifier la tâche/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enregistrer/i })).toBeInTheDocument();
    // Un champ pré-rempli est visible
    expect(screen.getByDisplayValue('Charger camion')).toBeInTheDocument();
    expect(screen.getByText('AF-2026-001')).toBeInTheDocument();
  });

  it('validation locale : refuse submit sans date (HTML5 required + fallback)', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();
    await user.click(screen.getByRole('button', { name: /créer/i }));
    // HTML5 `required` empêche onSubmit — le message natif du navigateur
    // gère l'affichage utilisateur ; côté test on vérifie l'absence d'appel.
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('submit envoie un payload propre en mode create', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    // Saisit une date valide (calendrier partagé DateField)
    changeDateField(/^date/i, '2026-08-01');

    // Titre optionnel
    const titleInput = screen.getByLabelText(/^titre/i);
    await user.type(titleInput, '  Ma tâche  ');

    await user.click(screen.getByRole('button', { name: /créer/i }));

    expect(props.onSubmit).toHaveBeenCalledTimes(1);
    const payload = props.onSubmit.mock.calls[0][0];
    expect(payload.date).toBe('2026-08-01');
    expect(payload.title).toBe('Ma tâche');
    expect(payload.section).toBe('manual'); // défaut
    expect(payload.status).toBe('pending'); // défaut
    expect(payload.visible).toBe(1); // checkbox coché par défaut
  });

  it('associe une tâche à l’opération/BL sélectionnée', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    await user.click(screen.getByRole('combobox', { name: /numéro d'affaire/i }));
    await user.click(await screen.findByRole('option', { name: /AF-2026-001/ }));
    await waitFor(() => expect(screen.getByLabelText(/opération/i)).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText(/opération/i), '22');
    changeDateField(/^date/i, '2026-08-01');
    await user.click(screen.getByRole('button', { name: /créer/i }));

    expect(props.onSubmit).toHaveBeenCalledTimes(1);
    expect(props.onSubmit.mock.calls[0][0]).toMatchObject({
      affaire_num: 'AF-2026-001',
      operation_id: 22,
    });
  });

  it('affiche une erreur backend via submitError', () => {
    renderDialog({ submitError: 'section invalide' });
    expect(screen.getByText(/section invalide/i)).toBeInTheDocument();
  });
});
