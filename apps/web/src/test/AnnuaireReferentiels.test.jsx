import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ReferentielsView } from '../components/annuaire/AnnuaireReferentiels';

const baseProps = {
  refTab: 'legal-structures',
  setRefTab: vi.fn(),
  refData: [],
  onAdd: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
};

describe('ReferentielsView', () => {
  it('affiche le bouton Ajouter à un administrateur', () => {
    render(<ReferentielsView {...baseProps} currentUser={{ isAdmin: true }} />);

    expect(screen.getByRole('button', { name: /ajouter/i })).toBeInTheDocument();
  });

  it('masque les actions à un utilisateur standard', () => {
    render(<ReferentielsView {...baseProps} currentUser={{ isAdmin: false }} />);

    expect(screen.queryByRole('button', { name: /ajouter/i })).not.toBeInTheDocument();
    expect(screen.getByText('Aucune donnée')).toBeInTheDocument();
  });
});
