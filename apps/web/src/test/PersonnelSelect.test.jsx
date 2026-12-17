import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import PersonnelSelect from '../components/ui/PersonnelSelect';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const persons = [
  { id: 1, firstName: 'Alice', lastName: 'Martin', type: 'permanent' },
  { id: 2, firstName: 'Bob', lastName: 'Durand', type: 'interim' },
];

describe('PersonnelSelect', () => {
  it('affiche le placeholder et ouvre la liste au clic', async () => {
    const user = userEvent.setup();
    const { container } = render(<PersonnelSelect persons={persons} onChange={() => {}} />);

    expect(screen.getByText('Sélectionner un personnel…')).toBeInTheDocument();
    await user.click(container.querySelector('.personnel-select__control'));

    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('sélectionne un personnel au clic', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<PersonnelSelect persons={persons} onChange={onChange} />);

    await user.click(container.querySelector('.personnel-select__control'));
    await user.click(screen.getByRole('option', { name: /Alice Martin/ }));

    expect(onChange).toHaveBeenCalledWith('1', expect.objectContaining({ id: 1 }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('reste ouvert dans le portail et ferme au clic extérieur', async () => {
    const user = userEvent.setup();
    const { container } = render(<PersonnelSelect persons={persons} onChange={() => {}} />);

    await user.click(container.querySelector('.personnel-select__control'));
    await user.click(screen.getByRole('searchbox'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.click(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('ouvre au clavier et sélectionne avec Entrée', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<PersonnelSelect persons={persons} onChange={onChange} />);
    const control = container.querySelector('.personnel-select__control');
    control.focus();

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('2', expect.objectContaining({ id: 2 }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('ferme la liste avec Échap', async () => {
    const user = userEvent.setup();
    const { container } = render(<PersonnelSelect persons={persons} onChange={() => {}} />);

    await user.click(container.querySelector('.personnel-select__control'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('empêche l ouverture quand disabled', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PersonnelSelect persons={persons} disabled onChange={() => {}} />,
    );

    await user.click(container.querySelector('.personnel-select__control'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
