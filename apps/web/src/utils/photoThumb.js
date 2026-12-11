/**
 * URL de vignette WebP pour une photo servie depuis `/Photos/`.
 * L'endpoint backend `/api/photos/thumb` génère la vignette à la volée
 * (cache disque idempotent dans `public/Photos/.thumbs/{size}/`).
 * Sizes autorisées côté API : 60, 80, 120, 160, 240 (carrées, recadrées)
 * et 720 (grande variante, cadrage conservé, sans recadrage).
 * Retourne l'URL d'origine si elle ne pointe pas vers /Photos/.
 */

// Version de chaque photo de /Photos/Matériel/ (mtime, fournie par l'API).
// Elle entre dans l'URL : le navigateur garde l'image longtemps, et une
// photo remplacée change d'URL donc se recharge.
let photoVersions = {};

export const setPhotoVersions = (versions) => {
  photoVersions = versions && typeof versions === 'object' ? versions : {};
};

const versionOf = (rel) => {
  if (!rel.startsWith('Matériel/')) return null;
  const name = rel.slice('Matériel/'.length);
  const v = photoVersions[name];
  return v ? String(v) : null;
};

export const toThumbUrl = (src, size = 80) => {
  if (!src || typeof src !== 'string') return src;
  if (!src.startsWith('/Photos/')) return src;
  const rel = src.slice('/Photos/'.length);
  const v = versionOf(rel);
  // Même base que la page : '/api…' à la racine, '/dev/api…' sous /dev/.
  const version = v ? `&v=${encodeURIComponent(v)}` : '';
  return `${import.meta.env.BASE_URL}api/photos/thumb?p=${encodeURIComponent(rel)}&size=${size}${version}`;
};

/**
 * URL directe d'une photo (fichier statique), avec la même clé de version.
 * Sert aux rares cas qui n'utilisent pas la vignette (impression de fiche).
 */
export const toPhotoUrl = (src) => {
  if (!src || typeof src !== 'string') return src;
  if (!src.startsWith('/Photos/')) return src;
  const v = versionOf(src.slice('/Photos/'.length));
  return v ? `${src}?v=${encodeURIComponent(v)}` : src;
};
