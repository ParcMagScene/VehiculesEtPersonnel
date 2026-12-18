import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AffaireBlImportsSection from '../components/affaires/AffaireBlImportsSection';

describe('AffaireBlImportsSection', () => {
  it('ne rend rien sans import', () => {
    const { container } = render(<AffaireBlImportsSection />);

    expect(container).toBeEmptyDOMElement();
  });

  it('affiche un import avec son type, ses compteurs et son statut', () => {
    render(
      <AffaireBlImportsSection
        blImports={[
          {
            id: 'bl1',
            filename: 'AF34368.pdf',
            status: 'validated',
            affaireType: 'Vente',
            createdAt: '2026-12-07T06:52:24',
            parsedData: JSON.stringify({
              sections: [{}, {}],
              items: [{}, {}, {}],
            }),
          },
        ]}
      />,
    );

    expect(screen.getByText('BL / BP importés')).toBeInTheDocument();
    expect(screen.getByText('AF34368.pdf')).toBeInTheDocument();
    expect(screen.getByText('BL Vente')).toBeInTheDocument();
    expect(screen.getByText('2 sections')).toBeInTheDocument();
    expect(screen.getByText('3 articles')).toBeInTheDocument();
    expect(screen.getByText('Validé')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /supprimer/i })).toBeNull();
  });

  it('ouvre l import au clic et au clavier, et appelle la suppression sans ouvrir', () => {
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const bl = { id: 'bl1', filename: 'AF34368.pdf', status: 'pending', filePath: 'a.pdf' };
    const { container } = render(
      <AffaireBlImportsSection blImports={[bl]} editable onOpen={onOpen} onDelete={onDelete} />,
    );

    const card = container.querySelector('.bl-import-card');
    expect(card).toHaveAttribute('role', 'button');
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith(bl);

    fireEvent.keyDown(card, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledTimes(2);

    fireEvent.click(container.querySelector('.bl-import-delete-btn'));
    expect(onDelete).toHaveBeenCalledWith(bl);
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(screen.getByText('En attente')).toBeInTheDocument();
  });
});
