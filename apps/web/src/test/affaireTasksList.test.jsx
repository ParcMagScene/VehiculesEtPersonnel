// Test — la liste montre aussi les tâches qui n'ont pas un titre d'étape.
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
  },
  {
    id: 'b',
    title: 'Livraison matériel chez le client',
    date: '2026-12-17',
    period: 'AM',
    section: 'manual',
    status: 'in_progress',
  },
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

  it('n affiche rien sans tâche', () => {
    const { container } = render(<AffaireTasksList tasks={[]} />);

    expect(container.querySelector('.affaire-tasks')).toBeNull();
  });
});
