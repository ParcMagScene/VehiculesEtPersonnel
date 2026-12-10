import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const TIMEOUT_MS = 3_500;

/**
 * Autorité racine de Caddy. Les adresses PROD sont en HTTPS signé par
 * l'autorité locale : Node ne lit pas le trousseau macOS, donc sans ce fichier
 * chaque sonde HTTPS échoue en `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` et la
 * console affiche la PROD en panne alors qu'elle répond.
 */
function caBundle(config) {
  const file = config.caCertPath || path.join(os.homedir(), '.emag-console', 'caddy-root.crt');
  try {
    return [fs.readFileSync(file)];
  } catch {
    return undefined;
  }
}

/**
 * Sondes de l'onglet « Services ». Une adresse saisie dans
 * « Configuration → Adresses des services » remplace l'adresse calculée,
 * pour que l'état affiché corresponde aux adresses réellement utilisées.
 */
export function buildProbes(config) {
  const { lanHost, publicHost, ports, serviceUrls = {} } = config;
  const url = (key, fallback) => serviceUrls[key] || fallback;
  return [
    { id: 'prod:web', label: 'PROD web (Caddy)', url: url('prod', `https://${publicHost}/`) },
    { id: 'prod:api', label: 'PROD API', url: url('prodApi', `https://${publicHost}/api/health`) },
    { id: 'dev:web', label: 'DEV front', url: url('dev', `http://${lanHost}:${ports.devWeb}/`) },
    {
      id: 'dev:api',
      label: 'DEV API',
      url: url('devApi', `http://${lanHost}:${ports.devApi}/api/health`),
    },
    {
      id: 'tv',
      label: 'DashboardTV',
      url: url('tv', `https://${publicHost}/tv-client/index.html`),
    },
  ];
}

function probe(entry, ca) {
  return new Promise((resolve) => {
    const started = Date.now();
    let url;
    try {
      url = new URL(entry.url);
    } catch {
      resolve({
        id: entry.id,
        label: entry.label,
        url: entry.url,
        ok: false,
        status: 0,
        ms: 0,
        error: 'adresse invalide',
      });
      return;
    }
    const lib = url.protocol === 'https:' ? https : http;
    let done = false;
    const finish = (payload) => {
      if (done) return;
      done = true;
      resolve({
        id: entry.id,
        label: entry.label,
        url: entry.url,
        ms: Date.now() - started,
        ...payload,
      });
    };

    const request = lib.request(
      url,
      {
        method: 'GET',
        ca: url.protocol === 'https:' ? ca : undefined,
        headers: { 'user-agent': 'emag-console' },
        timeout: TIMEOUT_MS,
      },
      (response) => {
        response.resume();
        finish({ ok: response.statusCode < 400, status: response.statusCode });
      },
    );
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', (error) => {
      finish({
        ok: false,
        status: 0,
        error:
          error?.message === 'timeout'
            ? 'timeout'
            : error?.code || error?.message || 'erreur réseau',
      });
    });
    request.end();
  });
}

export async function probeAll(config) {
  const ca = caBundle(config);
  return Promise.all(buildProbes(config).map((entry) => probe(entry, ca)));
}
