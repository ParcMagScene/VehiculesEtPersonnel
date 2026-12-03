import { describe, expect, it } from 'vitest';

import { getDefaultTaskLocation } from './taskLocation';

describe('getDefaultTaskLocation', () => {
  const affair = { adresseLivraison: '  Adresse affaire  ' };
  const operations = [
    { id: 1, blLocation: 'Adresse BL' },
    { id: 2, blLocation: 'Autre BL' },
  ];

  it('préfère le lieu du BL sélectionné à celui de l’affaire', () => {
    expect(getDefaultTaskLocation(affair, operations, '1')).toBe('Adresse BL');
  });

  it('utilise le lieu de l’affaire si le BL sélectionné n’a pas de lieu', () => {
    expect(getDefaultTaskLocation(affair, [{ id: 1, blLocation: '' }], '1')).toBe(
      'Adresse affaire',
    );
  });

  it('utilise le seul lieu distinct des BL si l’affaire n’a pas de lieu', () => {
    expect(
      getDefaultTaskLocation({}, [
        { id: 1, blLocation: 'Adresse partagée' },
        { id: 2, blLocation: ' Adresse partagée ' },
      ]),
    ).toBe('Adresse partagée');
  });

  it('ne choisit pas arbitrairement entre plusieurs lieux de BL', () => {
    expect(getDefaultTaskLocation({}, operations)).toBe('');
  });
});
