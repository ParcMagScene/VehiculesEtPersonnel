#!/usr/bin/env node
/**
 * Les pages servies en HTTP doivent rester chargeables : helmet ajoute
 * `upgrade-insecure-requests` par défaut, ce qui forçait styles.css et main.js
 * du client TV en HTTPS sur le port du serveur (ERR_SSL_PROTOCOL_ERROR, page
 * bloquée sur « Chargement… »).
 *
 * Usage : node --test tests/tv-client-csp.test.js
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { helmetConditional } from '../apps/api/config/helmet.js';

// Applique le middleware comme Express, et renvoie l'en-tête CSP produit.
function cspPour(chemin) {
  const headers = {};
  const req = { path: chemin, socket: { localPort: 5174 }, headers: {} };
  const res = {
    setHeader(nom, valeur) {
      headers[nom.toLowerCase()] = valeur;
    },
    getHeader(nom) {
      return headers[nom.toLowerCase()];
    },
    // helmet s'en sert (header x-powered-by)
    removeHeader(nom) {
      delete headers[nom.toLowerCase()];
    },
  };
  helmetConditional(req, res, () => {});
  return headers['content-security-policy'] || '';
}

function verifieSansUpgrade(chemin) {
  const csp = cspPour(chemin);
  assert.ok(csp, `CSP absente pour ${chemin}`);
  assert.equal(
    csp.includes('upgrade-insecure-requests'),
    false,
    `upgrade-insecure-requests dans la CSP de ${chemin} : la page ne se chargera pas en HTTP`,
  );
}

describe('CSP et accès HTTP', () => {
  it('client TV sans upgrade-insecure-requests', () => {
    verifieSansUpgrade('/tv-client/index.html');
  });

  it('application principale sans upgrade-insecure-requests', () => {
    verifieSansUpgrade('/index.html');
  });
});
