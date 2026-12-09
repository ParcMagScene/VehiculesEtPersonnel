import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import DateField from './DateField.jsx';

describe('DateField', () => {
  it('affiche la date en clair et la valeur ISO', () => {
    render(<DateField ariaLabel="Date test" value="2026-10-15" onChange={() => {}} />);

    const trigger = screen.getByRole('button', { name: /Date test|Date : / });
    expect(trigger).toHaveTextContent('jeu. 15 oct. 2026');
    expect(trigger).toHaveAttribute('data-value', '2026-10-15');
  });

  it('ouvre le calendrier au clic et renvoie la date choisie', () => {
    const onChange = vi.fn();
    render(<DateField ariaLabel="Date test" value="" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Date test' }));
    const day = screen.getByRole('button', { name: /lundi 7 décembre 2026/i });
    fireEvent.click(day);

    expect(onChange).toHaveBeenCalledWith('2026-12-07');
    expect(screen.queryByLabelText('Choisir une date')).not.toBeInTheDocument();
  });

  it('garde la validation `required` sur le champ natif, hors du focus clavier', () => {
    render(<DateField ariaLabel="Date test" value="" onChange={() => {}} required />);

    const native = document.querySelector('input[type="date"]');
    expect(native).not.toBeNull();
    expect(native.required).toBe(true);
    expect(native.tabIndex).toBe(-1);
    expect(native.getAttribute('aria-hidden')).toBe('true');

    // Un champ requis ne propose pas « Effacer » : la valeur doit rester.
    fireEvent.click(screen.getByRole('button', { name: 'Date test' }));
    expect(screen.queryByRole('button', { name: 'Effacer' })).not.toBeInTheDocument();
  });

  it('propose « Effacer » sur un champ facultatif qui a une valeur', () => {
    const onChange = vi.fn();
    render(<DateField ariaLabel="Date test" value="2026-10-15" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /Date test|Date : / }));
    fireEvent.click(screen.getByRole('button', { name: 'Effacer' }));

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('désactive les jours hors bornes min / max', () => {
    render(
      <DateField
        ariaLabel="Date test"
        value="2026-12-10"
        min="2026-12-05"
        max="2026-12-15"
        onChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Date test|Date : / }));

    expect(screen.getByRole('button', { name: /samedi 5 décembre 2026/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /jeudi 3 décembre 2026/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /jeudi 17 décembre 2026/i })).toBeDisabled();
  });
});
