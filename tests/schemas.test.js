#!/usr/bin/env node
/**
 * Tests des schémas Zod — validation imports eM@g
 *
 * Usage : node --test tests/schemas.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { personnelImportSchema, affaireSchema, validate } from '../apps/api/schemas/imports.js';

// Note : equipmentImportSchema retiré avec la suppression de la route
// /api/equipment/import-csv (remplacée par l'import Locmat dual CSV).

// ══════════════════════════════════════════
// personnelImportSchema
// ══════════════════════════════════════════
describe('personnelImportSchema', () => {
  it('accepte un import minimal', () => {
    const result = personnelImportSchema.safeParse({
      data: [{ nom: 'Dupont', prenom: 'Jean' }],
      mode: 'preview',
    });
    assert.ok(result.success);
  });

  it('rejette si data vide', () => {
    const result = personnelImportSchema.safeParse({ data: [], mode: 'import' });
    assert.ok(!result.success);
  });

  it('rejette sans mode', () => {
    const result = personnelImportSchema.safeParse({ data: [{ nom: 'X' }] });
    assert.ok(!result.success);
  });
});

// ══════════════════════════════════════════
// savImportSchema — supprimé : voir tests/sav-comparator.test.js
// pour la nouvelle pipeline d'import LocMat.
// ══════════════════════════════════════════

// ══════════════════════════════════════════
// affaireSchema
// ══════════════════════════════════════════
describe('affaireSchema', () => {
  it('accepte une affaire minimale', () => {
    const result = affaireSchema.safeParse({ numero_affaire: 'AF12345' });
    assert.ok(result.success);
  });

  it('accepte une affaire complète', () => {
    const result = affaireSchema.safeParse({
      numero_affaire: 'AF99999',
      type: 'Prestation',
      client: 'Client SA',
      client_id: 1,
      date_debut: '2026-04-01',
      date_fin: '2026-04-05',
      notes: 'Notes de test',
    });
    assert.ok(result.success);
  });

  it('rejette sans numero_affaire', () => {
    const result = affaireSchema.safeParse({ type: 'Vente' });
    assert.ok(!result.success);
  });

  it('rejette si numero_affaire trop long', () => {
    const result = affaireSchema.safeParse({ numero_affaire: 'A'.repeat(51) });
    assert.ok(!result.success);
  });

  it('accepte client_id null', () => {
    const result = affaireSchema.safeParse({ numero_affaire: 'AF001', client_id: null });
    assert.ok(result.success);
  });
});

// ══════════════════════════════════════════
// validate() — middleware de validation
// ══════════════════════════════════════════
function runValidate(middleware, req) {
  let status = null;
  let payload = null;
  let nextCalled = false;
  const res = {
    status(code) {
      status = code;
      return {
        json(body) {
          payload = body;
          return this;
        },
      };
    },
  };
  middleware(req, res, () => {
    nextCalled = true;
  });
  return { status, payload, nextCalled };
}

describe('validate()', () => {
  const bodySchema = z.object({ name: z.string().min(1) });

  it('reconnaît un schéma zod passé seul et refuse un corps invalide', () => {
    const out = runValidate(validate(bodySchema), { body: {} });
    assert.equal(out.status, 400);
    assert.equal(out.payload.success, false);
    assert.equal(out.payload.error, 'Données invalides');
    assert.equal(out.nextCalled, false);
  });

  it('laisse passer un corps valide et remplace req.body par la valeur analysée', () => {
    const req = { body: { name: '  ok  ' } };
    const out = runValidate(validate(z.object({ name: z.string().trim() })), req);
    assert.equal(out.nextCalled, true);
    assert.equal(req.body.name, 'ok');
  });

  it('gère la forme { body }', () => {
    const out = runValidate(validate({ body: bodySchema }), { body: { name: '' } });
    assert.equal(out.status, 400);
    assert.equal(out.nextCalled, false);
  });

  it('gère la forme { params }', () => {
    const out = runValidate(validate({ params: z.object({ id: z.coerce.number().int().positive() }) }), {
      params: { id: 'abc' },
      body: { name: 'ok' },
    });
    assert.equal(out.status, 400);
    assert.equal(out.payload.error, 'Paramètres invalides');
  });
});
