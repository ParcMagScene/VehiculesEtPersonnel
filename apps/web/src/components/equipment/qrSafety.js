/**
 * qrSafety — vérifications sur l'URL que les QR codes vont encoder.
 *
 * Contexte : un QR gravé au laser sur Raven XIP est PERMANENT et coûte cher.
 * Une URL locale (localhost, 192.168.x.x, .local) reste imprimable, mais le QR
 * ne sera lisible que depuis ce réseau : c'est un avertissement, pas un
 * blocage. Seule une URL absente ou invalide empêche la génération.
 *
 * Ce module fournit une analyse partagée par les composants de génération.
 * `severity` vaut 'ok' (publique en HTTPS), 'warning' (locale ou non HTTPS)
 * ou 'blocked' (rien à encoder). `safe` reste vrai pour 'ok' et 'warning'.
 */

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^192\.168\./,
  /^10\./,
  /^172\.(1[6-9]|2[0-9]|3[01])\./,
  /^169\.254\./, // link-local
  /\.local$/i, // mDNS
  /\.lan$/i,
  /\.mag$/i, // domaines AdGuard internes (sav.mag, dashboard.mag…)
];

/**
 * Analyse une URL de base destinée à être encodée dans des QR.
 * @param {string} baseUrl ex: 'https://sav.exemple.fr'
 * @returns {{ severity: 'ok'|'warning'|'blocked', safe: boolean, reason: string|null, hostname: string, protocol: string }}
 */
export function analyzeQrBaseUrl(baseUrl) {
  if (!baseUrl || typeof baseUrl !== 'string') {
    return { severity: 'blocked', safe: false, reason: 'URL absente', hostname: '', protocol: '' };
  }
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return { severity: 'blocked', safe: false, reason: 'URL invalide', hostname: '', protocol: '' };
  }

  const hostname = parsed.hostname;
  const protocol = parsed.protocol;

  if (PRIVATE_HOST_PATTERNS.some((rx) => rx.test(hostname))) {
    return {
      severity: 'warning',
      safe: true,
      reason: `L'URL pointe vers un hôte local ou privé (${hostname}). Les QR ne seront lisibles que depuis ce réseau.`,
      hostname,
      protocol,
    };
  }

  if (protocol !== 'https:') {
    return {
      severity: 'warning',
      safe: true,
      reason: `L'URL utilise ${protocol} au lieu de HTTPS. Certains téléphones refuseront l'accès.`,
      hostname,
      protocol,
    };
  }

  return { severity: 'ok', safe: true, reason: null, hostname, protocol };
}

/**
 * Classe CSS du bandeau selon la sévérité.
 * @param {'ok'|'warning'|'blocked'} severity
 */
export function qrSafetyClass(severity) {
  if (severity === 'ok') return 'ok';
  if (severity === 'warning') return 'warning';
  return 'danger';
}
