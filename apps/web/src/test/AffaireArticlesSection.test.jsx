import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import AffaireArticlesSection from '../components/affaires/AffaireArticlesSection';

describe('AffaireArticlesSection', () => {
  it("affiche l'état vide", () => {
    const { container } = render(<AffaireArticlesSection />);

    expect(screen.getByText('Articles')).toBeInTheDocument();
    expect(
      screen.getByText('Aucun article — importez un BL pour alimenter cette liste'),
    ).toBeInTheDocument();
    expect(container.querySelector('section')).toHaveClass('is-empty');
  });

  it('affiche les articles, surligne VTE et LOC et résume les fournisseurs', () => {
    const { container } = render(
      <AffaireArticlesSection
        articles={[
          { code: 'VTE', description: 'Enceinte', quantity: 2, fournisseur: 'Bose' },
          { code: 'LOC', description: 'Pied', quantity: 1, fournisseur: 'Bose' },
          { code: 'DIV', description: 'Câble', quantity: 3, fournisseur: 'Shure' },
        ]}
      />,
    );

    expect(container.querySelector('section')).not.toHaveClass('is-empty');
    expect(screen.getByText('Enceinte')).toBeInTheDocument();
    expect(screen.getByText('Câble')).toBeInTheDocument();
    expect(screen.getByText('Shure')).toBeInTheDocument();

    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveClass('article-row', 'highlight');
    expect(rows[1]).toHaveClass('article-row', 'highlight');
    expect(rows[2]).toHaveClass('article-row');
    expect(rows[2]).not.toHaveClass('highlight');

    expect(screen.getByText('3 articles')).toBeInTheDocument();
    expect(screen.getByText('2 fournisseurs : Bose, Shure')).toBeInTheDocument();
  });

  it('affiche un article unique avec les valeurs de repli', () => {
    const { container } = render(
      <AffaireArticlesSection
        articles={[{ code: '', description: '', quantity: 0, fournisseur: null }]}
      />,
    );

    expect(screen.getByText('1 article')).toBeInTheDocument();
    expect(container.querySelector('.articles-fournisseurs')).toBeNull();
    const row = container.querySelector('tbody tr');
    expect(row).toHaveTextContent('—');
    expect(row).toHaveTextContent('0');
  });
});
