// ─── Liens d'accès eM@g / MagTools ───
// Source unique pour l'écran Accès Mobile et scripts/generate-access-qr.mjs,
// qui régénère les QR hébergés du mail aux collaborateurs.

export const DEFAULT_PUBLIC_URL = 'https://emag.duckdns.org';
export const MAGTOOLS_URL = 'https://magtools.duckdns.org/';

/** Construit les liens publics d'accès à partir de VITE_PUBLIC_URL. */
export function buildAccessLinks(publicBase = DEFAULT_PUBLIC_URL) {
  const base = String(publicBase || DEFAULT_PUBLIC_URL).replace(/\/+$/, '');
  const mobileUrl = `${base}/#/mobile`;
  return {
    publicBase: base,
    mobileUrl,
    desktopUrl: `${base}/`,
    magtoolsUrl: MAGTOOLS_URL,
    emailLogoUrl: `${base}/Logos/LogoEmagTransp.png`,
    // QR hébergés dans public/Logos, servis sous ${base}/Logos/.
    qr: {
      emag: {
        file: 'qr-emag-mobile.png',
        targetUrl: mobileUrl,
        hostedUrl: `${base}/Logos/qr-emag-mobile.png`,
      },
      magtools: {
        file: 'qr-magtools.png',
        targetUrl: MAGTOOLS_URL,
        hostedUrl: `${base}/Logos/qr-magtools.png`,
      },
    },
  };
}
