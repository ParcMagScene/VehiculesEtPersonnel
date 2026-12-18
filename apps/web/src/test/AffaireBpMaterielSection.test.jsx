import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import AffaireBpMaterielSection from '../components/affaires/AffaireBpMaterielSection';

describe('AffaireBpMaterielSection', () => {
  it('ne rend rien sans matériel', () => {
    const { container } = render(<AffaireBpMaterielSection />);

    expect(container).toBeEmptyDOMElement();
  });

  it('regroupe le matériel par section et affiche les non liés', () => {
    const { container } = render(
      <AffaireBpMaterielSection
        items={[
          { id: 1, section: 'LUMIERE', reference: 'ESPRITE', description: 'Lyre', quantity: 2 },
          { id: 2, section: 'SON', reference: 'SUNSTRIP', description: 'Rampe', quantity: 4 },
        ]}
      />,
    );

    expect(screen.getByText('Matériel BP')).toBeInTheDocument();
    expect(screen.getByText('0/2 liés au matériel')).toBeInTheDocument();
    expect(screen.getByText('LUMIERE')).toBeInTheDocument();
    expect(screen.getByText('SON')).toBeInTheDocument();
    expect(screen.getAllByText('Non lié')).toHaveLength(2);
    expect(screen.getByText('2 matériels')).toBeInTheDocument();
    expect(screen.getByText('0 lié')).toBeInTheDocument();
    expect(container.querySelectorAll('.bp-section-group')).toHaveLength(2);
  });

  it('affiche les matériels liés et fusionne les lignes identiques', () => {
    const { container } = render(
      <AffaireBpMaterielSection
        items={[
          {
            id: 1,
            section: 'LUMIERE',
            reference: 'ESPRITE',
            description: 'Lyre',
            quantity: 3,
            matchStatus: 'matched',
            catalogReference: 'CAT-1',
            catalogName: 'Lyre cataloguée',
          },
          {
            id: 2,
            section: 'LUMIERE',
            reference: 'ESPRITE',
            description: 'Lyre',
            quantity: 2,
            matchStatus: 'manual',
          },
          {
            id: 3,
            section: 'LUMIERE',
            reference: 'SUNSTRIP',
            description: 'Rampe',
            quantity: 1,
            matchStatus: 'unmatched',
          },
        ]}
      />,
    );

    expect(screen.getByText('2/3 liés au matériel')).toBeInTheDocument();
    expect(screen.getByText('CAT-1')).toBeInTheDocument();
    expect(screen.getByText('×2')).toBeInTheDocument();
    expect(screen.getByText('Non lié')).toBeInTheDocument();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(screen.getByText('3 matériels')).toBeInTheDocument();
    expect(screen.getByText('2 liés')).toBeInTheDocument();
  });
});
