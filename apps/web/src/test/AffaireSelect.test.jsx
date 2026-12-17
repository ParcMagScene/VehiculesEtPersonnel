import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import AffaireSelect from '../components/ui/AffaireSelect';

vi.mock('../components/AffaireBadge', () => ({
  default: ({ numero }) => <span>{numero}</span>,
}));

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const affaires = [
  { id: 1, numeroAffaire: 'A-1', titre: 'Chantier Alpha', client: 'Client A', type: 'Location' },
  { id: 2, numeroAffaire: 'A-2', titre: 'Chantier Bravo', client: 'Client B', type: 'Vente' },
];

describe('AffaireSelect', () => {
  it('affiche le placeholder et ouvre la liste au clic', async () => {
    const user = userEvent.setup();
    const { container } = render(<AffaireSelect affaires={affaires} onChange={() => {}} />);

    expect(screen.getByText('Sélectionner une affaire…')).toBeInTheDocument();
    await user.click(container.querySelector('.affaire-select__control'));

    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('ferme la liste au clic extérieur', async () => {
    const user = userEvent.setup();
    const { container } = render(<AffaireSelect affaires={affaires} onChange={() => {}} />);

    await user.click(container.querySelector('.affaire-select__control'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.click(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('ouvre au clavier et sélectionne avec Entrée', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<AffaireSelect affaires={affaires} onChange={onChange} />);
    const control = container.querySelector('.affaire-select__control');
    control.focus();

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('A-2', expect.objectContaining({ id: 2 }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('ferme la liste avec Échap', async () => {
    const user = userEvent.setup();
    const { container } = render(<AffaireSelect affaires={affaires} onChange={() => {}} />);

    await user.click(container.querySelector('.affaire-select__control'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('sélectionne plusieurs affaires sans fermer la liste', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <AffaireSelect affaires={affaires} multiple value={[]} onChange={onChange} />,
    );

    await user.click(container.querySelector('.affaire-select__control'));
    await user.click(screen.getByRole('option', { name: /Chantier Alpha/ }));

    expect(onChange).toHaveBeenCalledWith(['A-1'], [expect.objectContaining({ id: 1 })]);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('sélectionne un nom libre', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <AffaireSelect affaires={affaires} allowFreeText onChange={onChange} />,
    );

    await user.click(container.querySelector('.affaire-select__control'));
    await user.type(screen.getByRole('searchbox'), 'Libre');
    await user.click(screen.getByRole('option', { name: /Utiliser « Libre » comme nom libre/ }));

    expect(onChange).toHaveBeenCalledWith(
      '',
      expect.objectContaining({ titre: 'Libre', source: 'free' }),
    );
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('empêche l ouverture quand disabled', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AffaireSelect affaires={affaires} disabled onChange={() => {}} />,
    );

    await user.click(container.querySelector('.affaire-select__control'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
