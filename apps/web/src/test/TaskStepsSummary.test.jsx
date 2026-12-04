import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import TaskStepsSummary from '../components/affaires/TaskStepsSummary';

const statusMap = {
  pending: { label: 'À faire', bg: '#fff', color: '#111' },
};

describe('TaskStepsSummary', () => {
  it('affiche uniquement les étapes activées', () => {
    render(
      <TaskStepsSummary
        visibleSteps={[
          { key: 'preparation', label: 'Préparation', emoji: '🧰', color: '#123456' },
          { key: 'chargement', label: 'Chargement', emoji: '📦', color: '#654321' },
        ]}
        taskSteps={{
          preparation: {
            enabled: true,
            date: '2026-12-04',
            period: 'AM',
            status: 'pending',
            notes: 'Prévoir les outils',
          },
          chargement: { enabled: false },
        }}
        statusMap={statusMap}
        onOpen={vi.fn()}
      />,
    );

    expect(screen.getByText('Préparation')).toBeInTheDocument();
    expect(screen.queryByText('Chargement')).not.toBeInTheDocument();
    expect(screen.getByText('À faire')).toBeInTheDocument();
  });

  it('ouvre la planification au clic et au clavier', () => {
    const onOpen = vi.fn();
    render(
      <TaskStepsSummary
        visibleSteps={[{ key: 'preparation', label: 'Préparation', emoji: '🧰', color: '#123456' }]}
        taskSteps={{
          preparation: { enabled: true, date: '', period: '', status: 'pending' },
        }}
        statusMap={statusMap}
        onOpen={onOpen}
      />,
    );

    const summary = screen.getByRole('button');
    fireEvent.click(summary);
    fireEvent.keyDown(summary, { key: 'Enter' });
    fireEvent.keyDown(summary, { key: ' ' });

    expect(onOpen).toHaveBeenCalledTimes(3);
  });
});
