const TIMEOUT_MS = 3_500;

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

async function probe(entry) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(entry.url, {
      signal: controller.signal,
      redirect: 'manual',
      headers: { 'user-agent': 'emag-console' },
    });
    try {
      await response.body?.cancel();
    } catch {
      /* corps déjà consommé/absent */
    }
    return {
      id: entry.id,
      label: entry.label,
      url: entry.url,
      ok: response.status < 400,
      status: response.status,
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      id: entry.id,
      label: entry.label,
      url: entry.url,
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error:
        error?.name === 'AbortError'
          ? 'timeout'
          : error?.cause?.code || error?.code || error?.message || 'erreur réseau',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeAll(config) {
  return Promise.all(buildProbes(config).map(probe));
}
