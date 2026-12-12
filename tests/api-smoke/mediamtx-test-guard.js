/**
 * Garde des tests : ne jamais joindre le vrai proxy MediaMTX.
 *
 * À importer en premier dans un test qui charge les modules de l'API par
 * `import` statique (les modules lisent l'URL du proxy au chargement). Le
 * fichier pose des URLs de test, ou refuse une URL du vrai proxy.
 *
 * Pourquoi : un test qui oublie `MEDIAMTX_API_URL` pilotait le proxy de
 * production. La purge des chemins orphelins a supprimé `prod-cam-1-sub`,
 * `prod-cam-10-sub` et `prod-cam-11-sub`.
 */

const REAL_PROXY = /^https?:\/\/(127\.0\.0\.1|localhost):(9996|9997)(\/|$)/;
const URLS = ['MEDIAMTX_API_URL', 'MEDIAMTX_WEBRTC_URL', 'MEDIAMTX_PLAYBACK_URL'];

for (const key of URLS) {
  if (!process.env[key]) {
    // Port 1 : fermé, donc aucun échange réseau possible.
    process.env[key] = 'http://127.0.0.1:1';
    continue;
  }
  if (REAL_PROXY.test(process.env[key])) {
    throw new Error(`Test: ${key} pointe sur le vrai proxy MediaMTX (${process.env[key]})`);
  }
}
