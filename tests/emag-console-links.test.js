/**
 * Tests des adresses de service de la console eM@g.
 *
 * Couvre : adresse calculée par défaut, remplacement par une adresse saisie
 * (liens + sondes), refus des valeurs non http(s) et remise à zéro.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLinks,
  defaultConfig,
  normalizeConfig,
  sanitizeConfigInput,
} from '../tools/emag-console/lib/config.js';
import { buildProbes } from '../tools/emag-console/lib/probes.js';

const base = defaultConfig();
const configWith = (serviceUrls = {}) =>
  normalizeConfig({
    ...base,
    publicHost: 'exemple.test',
    lanHost: 'mini.local',
    serviceUrls,
  });
const linksById = (config) => Object.fromEntries(buildLinks(config).map((link) => [link.id, link]));
const probesById = (config) =>
  Object.fromEntries(buildProbes(config).map((probe) => [probe.id, probe]));

test('adresses calculées quand aucun champ n’est rempli', () => {
  const links = linksById(configWith());
  assert.equal(links.prod.url, 'https://exemple.test/');
  assert.equal(links['prod-health'].url, 'https://exemple.test/api/health');
  assert.equal(links.dev.url, `http://mini.local:${base.ports.devWeb}/`);
  assert.equal(links.tv.url, 'https://exemple.test/tv-client/index.html');
  assert.ok(!links.prod.hint.includes('personnalisée'));
});

test('une adresse saisie remplace l’adresse calculée, liens et sondes', () => {
  const config = configWith({
    prod: 'https://emag.example.org',
    prodApi: 'https://emag.example.org/api/health',
    devApi: 'http://10.0.0.5:3999/api/health',
  });
  const links = linksById(config);
  assert.equal(links.prod.url, 'https://emag.example.org');
  assert.equal(links['prod-health'].url, 'https://emag.example.org/api/health');
  assert.match(links.prod.hint, /adresse personnalisée/);

  const probes = probesById(config);
  assert.equal(probes['prod:web'].url, 'https://emag.example.org');
  assert.equal(probes['prod:api'].url, 'https://emag.example.org/api/health');
  assert.equal(probes['dev:api'].url, 'http://10.0.0.5:3999/api/health');
  // Les services non saisis gardent l'adresse calculée.
  assert.equal(probes['dev:web'].url, `http://mini.local:${base.ports.devWeb}/`);
});

test('valeurs non http(s) ou illisibles : ignorées', () => {
  const config = configWith({
    prod: 'javascript:alert(1)',
    dev: 'pas une url',
    tv: 'ftp://exemple.test/',
  });
  assert.equal(config.serviceUrls.prod, '');
  assert.equal(config.serviceUrls.dev, '');
  assert.equal(config.serviceUrls.tv, '');
  assert.equal(linksById(config).prod.url, 'https://exemple.test/');
});

test('changer l’hôte SSH met à jour les adresses calculées, sans écrire', () => {
  const current = configWith();
  const preview = sanitizeConfigInput(
    {
      config: {
        serverUser: 'reunion',
        serverHost: 'nouveau-mac.local',
        lanHost: 'nouveau-mac.local',
      },
    },
    current,
  );
  const links = linksById(preview);
  assert.equal(links.dev.url, `http://nouveau-mac.local:${base.ports.devWeb}/`);
  assert.equal(links.ssh.url, 'ssh reunion@nouveau-mac.local');
  assert.equal(
    probesById(preview)['dev:api'].url,
    `http://nouveau-mac.local:${base.ports.devApi}/api/health`,
  );
  // Aperçu seulement : la configuration courante ne change pas.
  assert.equal(linksById(current).dev.url, `http://mini.local:${base.ports.devWeb}/`);
});

test('le formulaire peut vider une adresse, et les clés inconnues sont ignorées', () => {
  const current = configWith({
    prod: 'https://emag.example.org',
    prodApi: 'https://emag.example.org/api/health',
  });
  const saved = sanitizeConfigInput(
    { config: { serviceUrls: { prod: '', inconnu: 'https://x.test/' } } },
    current,
  );
  assert.equal(saved.serviceUrls.prod, '');
  assert.equal(saved.serviceUrls.prodApi, 'https://emag.example.org/api/health');
  assert.equal(saved.serviceUrls.inconnu, undefined);
  assert.equal(linksById(saved).prod.url, 'https://exemple.test/');
});
