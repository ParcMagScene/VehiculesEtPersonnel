#!/usr/bin/env node
/**
 * Tests smoke — GET /api/annuaire/global-search.
 *
 * Vérifie :
 * - la recherche insensible aux accents (saisie et colonnes normalisées) ;
 * - l'échappement des jokers LIKE (`%`, `_`) ;
 * - la déduplication des liens parent / contact_link ;
 * - le sens des liens (`from` = source, `to` = cible) ;
 * - les bornes (requête trop courte, limite).
 */

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import express from 'express';

import {
  escapeLikePattern,
  normalizeSearchText,
  setupAnnuaireGlobalSearchRoutes,
} from '../../apps/api/annuaireGlobalSearchRoutes.js';
import db from '../../apps/api/database.js';

function fakeAuth(req, _res, next) {
  req.user = { id: 1, name: 'test', isAdmin: true };
  next();
}

async function search(query, { limit } = {}) {
  const app = express();
  setupAnnuaireGlobalSearchRoutes(app, fakeAuth);
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const params = new URLSearchParams({ q: query });
    if (limit !== undefined) params.set('limit', String(limit));
    const res = await fetch(`http://127.0.0.1:${port}/api/annuaire/global-search?${params}`);
    return { status: res.status, body: await res.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const items = (body, type) => body.groups.find((group) => group.type === type)?.items ?? [];

const ids = {};

before(() => {
  ids.location = Number(
    db
      .prepare('INSERT INTO locations (name, address, type) VALUES (?, ?, ?)')
      .run('Halle Électrique', '12 rue des Écoles', 'Salle de spectacle').lastInsertRowid,
  );
  ids.client = Number(
    db
      .prepare('INSERT INTO clients (name, code_libre, city, address, type) VALUES (?, ?, ?, ?, ?)')
      .run('Dupont Électricité', 'CLI-ELEC', 'Saint-Étienne', '1 rue des Écoles', 'client')
      .lastInsertRowid,
  );
  db.prepare('UPDATE clients SET location_id = ? WHERE id = ?').run(ids.location, ids.client);
  ids.supplier = Number(
    db
      .prepare('INSERT INTO suppliers (name, address) VALUES (?, ?)')
      .run('Fournitures Élec', '3 rue Voltaire').lastInsertRowid,
  );
  ids.contact = Number(
    db
      .prepare(
        'INSERT INTO annuaire_contacts (client_id, first_name, last_name, job_title) VALUES (?, ?, ?, ?)',
      )
      .run(ids.client, 'Amélie', 'Dupont', 'Responsable Électricité').lastInsertRowid,
  );
  // Doublon volontaire : le client parent est aussi enregistré comme lien explicite.
  db.prepare(
    "INSERT INTO annuaire_contact_entity_links (contact_id, entity_type, entity_id) VALUES (?, 'client', ?)",
  ).run(ids.contact, ids.client);
  // Lien entre deux entités (client ↔ fournisseur).
  db.prepare(
    "INSERT INTO annuaire_entity_links (entity_a_type, entity_a_id, entity_b_type, entity_b_id) VALUES ('client', ?, 'supplier', ?)",
  ).run(ids.client, ids.supplier);
});

describe('global-search — accents', () => {
  it('trouve les libellés accentués depuis une saisie sans accent', async () => {
    const { status, body } = await search('electricite');

    assert.equal(status, 200);
    assert.ok(items(body, 'client').some((item) => item.name === 'Dupont Électricité'));
    assert.ok(items(body, 'contact').some((item) => item.job_title === 'Responsable Électricité'));
  });

  it('trouve un lieu accentué depuis une saisie sans accent', async () => {
    const { body } = await search('electrique');

    assert.ok(items(body, 'location').some((item) => item.name === 'Halle Électrique'));
  });

  it('accepte une saisie accentuée en majuscules', async () => {
    const { body } = await search('ÉLECTRIQUE');

    assert.ok(items(body, 'location').some((item) => item.name === 'Halle Électrique'));
  });

  it('normalise aussi les accents des colonnes secondaires (ville)', async () => {
    const { body } = await search('saint-etienne');

    assert.ok(items(body, 'client').some((item) => item.id === ids.client));
  });
});

describe('global-search — jokers LIKE', () => {
  it('traite % comme un caractère littéral', async () => {
    const { body } = await search('%e%');

    assert.equal(body.total, 0);
    assert.deepEqual(body.links, []);
  });

  it('traite _ comme un caractère littéral', async () => {
    const { body } = await search('el_tricite');

    assert.equal(body.total, 0);
  });

  it('échappe les jokers dans le motif SQL', () => {
    assert.equal(escapeLikePattern('100%_officiel'), '100\\%\\_officiel');
    assert.equal(escapeLikePattern('a\\b'), 'a\\\\b');
    assert.equal(normalizeSearchText('Électricité Générale'), 'electricite generale');
  });
});

describe('global-search — liens', () => {
  it('ne renvoie qu’un seul lien entre un contact et son client parent', async () => {
    const { body } = await search('dupont');

    assert.ok(items(body, 'contact').some((item) => item.id === ids.contact));
    assert.ok(items(body, 'client').some((item) => item.id === ids.client));

    const pairs = body.links.filter(
      (link) =>
        [link.from, link.to].some((end) => end.type === 'contact' && end.id === ids.contact) &&
        [link.from, link.to].some((end) => end.type === 'client' && end.id === ids.client),
    );
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].relation, 'parent');
    assert.ok(!body.links.some((link) => link.relation === 'contact_link'));
  });

  it('conserve le sens des liens (source → cible)', async () => {
    const { body } = await search('electri');

    const parentLink = body.links.find((link) => link.relation === 'parent');
    assert.ok(parentLink, 'lien parent attendu');
    assert.deepEqual(
      { type: parentLink.from.type, id: parentLink.from.id },
      { type: 'contact', id: ids.contact },
    );
    assert.deepEqual(
      { type: parentLink.to.type, id: parentLink.to.id },
      { type: 'client', id: ids.client },
    );

    const locationLink = body.links.find(
      (link) => link.relation === 'location' && link.from.id === ids.client,
    );
    assert.ok(locationLink, 'lien lieu attendu');
    assert.equal(locationLink.from.type, 'client');
    assert.equal(locationLink.to.type, 'location');
    assert.equal(locationLink.to.id, ids.location);
  });

  it('expose les entités liées entre elles', async () => {
    const { body } = await search('elec');

    assert.ok(
      body.links.some(
        (link) =>
          link.relation === 'entity_link' &&
          [link.from.id, link.to.id].includes(ids.client) &&
          [link.from.id, link.to.id].includes(ids.supplier),
      ),
    );
  });
});

describe('global-search — bornes', () => {
  it('renvoie une réponse vide sous deux caractères', async () => {
    const { body } = await search('e');

    assert.equal(body.total, 0);
    assert.deepEqual(body.groups, []);
  });

  it('borne le nombre de résultats par groupe et signale la troncature', async () => {
    const { body } = await search('elec', { limit: 1 });

    for (const group of body.groups) assert.ok(group.items.length <= 1);
    assert.equal(body.truncated, true);
  });
});
