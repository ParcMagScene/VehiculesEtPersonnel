import { describe, expect, it } from 'vitest';

import {
  buildSearchView,
  itemDetails,
  itemTitle,
  RELATION_LABELS,
  resultKey,
} from '../components/annuaire/globalSearchResults';

const payload = {
  query: 'acme',
  total: 3,
  truncated: false,
  groups: [
    // Ordre volontairement mélangé : la vue doit trier par type.
    {
      type: 'location',
      label: 'Lieux',
      items: [{ id: 9, entity_type: 'location', name: 'Halle', address: '1 rue', type: 'Salle' }],
    },
    {
      type: 'contact',
      label: 'Contacts',
      items: [
        {
          id: 1,
          entity_type: 'contact',
          first_name: 'Ada',
          last_name: 'Lovelace',
          job_title: 'CTO',
          email: 'ada@acme.fr',
          parent_name: 'ACME',
        },
      ],
    },
    {
      type: 'client',
      label: 'Clients',
      items: [{ id: 5, entity_type: 'client', name: 'ACME', city: 'Lyon', location_id: 9 }],
    },
    { type: 'supplier', label: 'Fournisseurs', items: [] },
  ],
  links: [
    {
      from: { type: 'contact', id: 1, name: 'Ada Lovelace' },
      to: { type: 'client', id: 5, name: 'ACME' },
      relation: 'parent',
    },
    {
      from: { type: 'client', id: 5, name: 'ACME' },
      to: { type: 'location', id: 9, name: 'Halle' },
      relation: 'location',
    },
  ],
};

describe('buildSearchView', () => {
  it('trie les groupes par type et ignore les groupes vides', () => {
    const view = buildSearchView(payload);

    expect(view.groups.map((group) => group.type)).toEqual(['client', 'contact', 'location']);
    expect(view.groups[0].label).toBe('Clients');
    expect(view.total).toBe(3);
    expect(view.truncated).toBe(false);
  });

  it('expose les liens dans les deux sens avec le bon libellé', () => {
    const view = buildSearchView(payload);

    const clientLinks = view.linksByKey.get(resultKey('client', 5));
    const locationLinks = view.linksByKey.get(resultKey('location', 9));

    expect(clientLinks).toEqual(
      expect.arrayContaining([
        { key: 'contact:1', name: 'Ada Lovelace', relation: RELATION_LABELS.parent.to },
        { key: 'location:9', name: 'Halle', relation: RELATION_LABELS.location.from },
      ]),
    );
    // Le lien est symétrique : le lieu sait qu'il est relié au client.
    expect(locationLinks).toEqual(
      expect.arrayContaining([
        { key: 'client:5', name: 'ACME', relation: RELATION_LABELS.location.to },
      ]),
    );
  });

  it('adapte le libellé au sens du lien de chaque côté', () => {
    const view = buildSearchView(payload);

    const onContact = view.linksByKey.get(resultKey('contact', 1))[0];
    const onClient = view.linksByKey.get(resultKey('client', 5));
    const onLocation = view.linksByKey.get(resultKey('location', 9))[0];

    // Le contact est « rattaché à » son client, le client voit « son contact ».
    expect(onContact.relation).toBe('rattaché à');
    expect(onClient.find((link) => link.key === 'contact:1').relation).toBe('contact');
    // Le client est « situé à » son lieu, le lieu « accueille » le client.
    expect(onClient.find((link) => link.key === 'location:9').relation).toBe('situé à');
    expect(onLocation.relation).toBe('accueille');
  });

  it('normalise titres, ancres et lignes de contexte', () => {
    const view = buildSearchView(payload);
    const contact = view.groups.find((group) => group.type === 'contact').items[0];

    expect(contact.title).toBe('Ada Lovelace');
    expect(contact.anchorId).toBe('annuaire-gs-contact-1');
    expect(contact.details).toContain('Chez ACME');
    expect(contact.details).not.toContain(undefined);
  });

  it('gère un chargement vide sans lever d’erreur', () => {
    const view = buildSearchView({ groups: [], links: [] });

    expect(view.groups).toEqual([]);
    expect(view.total).toBe(0);
    expect(view.linksByKey.size).toBe(0);
  });
});

describe('globalSearchResults — helpers', () => {
  it('compose le titre et les détails pour chaque type', () => {
    expect(itemTitle({ entity_type: 'contact', first_name: '', last_name: '' })).toBe(
      'Contact sans nom',
    );
    expect(itemTitle({ entity_type: 'client', name: 'ACME' })).toBe('ACME');
    expect(itemDetails({ entity_type: 'client', code_libre: 'C1', city: 'Lyon' })).toEqual([
      'C1',
      'Lyon',
    ]);
    expect(itemDetails({ entity_type: 'location', address: '1 rue' })).toEqual(['1 rue']);
  });
});
