const TIMEOUT_MS = 3_500

export function buildProbes(config) {
  const { lanHost, publicHost, ports } = config
  return [
    { id: 'prod:web', label: 'PROD web (Caddy)', url: `https://${publicHost}/` },
    { id: 'prod:api', label: 'PROD API', url: `https://${publicHost}/api/health` },
    { id: 'dev:web', label: 'DEV front', url: `http://${lanHost}:${ports.devWeb}/` },
    { id: 'dev:api', label: 'DEV API', url: `http://${lanHost}:${ports.devApi}/api/health` },
    { id: 'tv', label: 'DashboardTV', url: `https://${publicHost}/tv-client/index.html` },
  ]
}

async function probe(entry) {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(entry.url, {
      signal: controller.signal,
      redirect: 'manual',
      headers: { 'user-agent': 'emag-console' },
    })
    try {
      await response.body?.cancel()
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
    }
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
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function probeAll(config) {
  return Promise.all(buildProbes(config).map(probe))
}
