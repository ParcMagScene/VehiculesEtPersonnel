// Test — la liste montre aussi les tâches qui n'ont pas un titre d'étape,
// et le nom de l'opération quand l'affaire en a plusieurs.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import AffaireTasksList from '../components/affaires/AffaireTasksList';

const TASKS = [
  {
    id: 'a',
    title: '🔧 Préparation',
    date: '2026-12-16',
    time: '14:00',
    end_time: '16:00',
    period: 'PM',
    section: 'prep_prestations',
    status: 'pending',
    person_first_name: 'Jean',
    person_last_name: 'Dupont',
    operation_id: 22,
  },
  {
    id: 'b',
    title: 'Livraison matériel chez le client',
    date: '2026-12-17',
    period: 'AM',
    section: 'manual',
    status: 'in_progress',
    operation_id: 22,
  },
];

const OPERATIONS = [
  { id: 22, name: 'Prestation principale' },
  { id: 28, name: 'Location salle' },
];

describe('liste des tâches de l affaire', () => {
  it('montre une tâche libre avec son titre', () => {
    render(<AffaireTasksList tasks={TASKS} />);

    expect(screen.getByText('Livraison matériel chez le client')).toBeTruthy();
    expect(screen.getByText('🔧 Préparation')).toBeTruthy();
  });

  it('montre la date, l heure, la personne et l état', () => {
    render(<AffaireTasksList tasks={TASKS} />);

    expect(screen.getByText('16/12/2026')).toBeTruthy();
    expect(screen.getByText(/14:00 . 16:00/)).toBeTruthy();
    expect(screen.getByText(/Jean Dupont/)).toBeTruthy();
    expect(screen.getByText(/À faire/)).toBeTruthy();
    expect(screen.getByText(/En cours/)).toBeTruthy();
  });

  it('nomme l opération quand l affaire en a plusieurs', () => {
    const tasks = [
      { id: 'a', title: 'Préparation', date: '2026-12-16', operation_id: 28 },
      { id: 'b', title: 'Livraison matériel', date: '2026-12-17', operation_id: null },
    ];

    render(<AffaireTasksList tasks={tasks} operations={OPERATIONS} />);

    expect(screen.getByText(/Location salle/)).toBeTruthy();
    expect(screen.getByText(/Sans opération/)).toBeTruthy();
  });

  it('cache l opération quand l affaire n en a qu une', () => {
    render(<AffaireTasksList tasks={TASKS} operations={[OPERATIONS[0]]} />);

    expect(screen.queryByText(/Prestation principale/)).toBeNull();
  });

  it('n affiche rien sans tâche', () => {
    const { container } = render(<AffaireTasksList tasks={[]} operations={OPERATIONS} />);

    expect(container.querySelector('.affaire-tasks')).toBeNull();
  });
});
