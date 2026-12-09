/**
 * Helpers de test pour le composant DateField (components/ui/DateField.jsx).
 *
 * DateField affiche un bouton + un calendrier, et garde un `<input type="date">`
 * invisible pour la validation HTML5. Les tests changent la valeur via ce champ
 * natif, comme le faisaient les anciens `<input type="date">`.
 */

import { fireEvent, screen } from '@testing-library/react';

function nativeInput(label) {
  const field = screen.getByLabelText(label);
  const wrapper = field.closest('.ui-datefield-wrap');
  const input = (wrapper || field.parentElement).querySelector('input[type="date"]');
  if (!input) throw new Error(`Champ date natif introuvable pour « ${String(label)} »`);
  return input;
}

/** Change la date d'un DateField identifié par son label. */
export function changeDateField(label, iso) {
  fireEvent.change(nativeInput(label), { target: { value: iso } });
}

/** Lit la date ISO affichée par un DateField ('' si vide). */
export function dateFieldValue(label) {
  return screen.getByLabelText(label).getAttribute('data-value');
}
