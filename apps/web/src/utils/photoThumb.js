/**
 * URL de vignette WebP pour une photo servie depuis `/Photos/`.
 * L'endpoint backend `/api/photos/thumb` génère la vignette à la volée
 * (cache disque idempotent dans `public/Photos/.thumbs/{size}/`).
 * Sizes autorisées côté API : 60, 80, 120, 160, 240 (carrées, recadrées)
 * et 720 (grande variante, cadrage conservé, sans recadrage).
 * Retourne l'URL d'origine si elle ne pointe pas vers /Photos/.
 */
export const toThumbUrl = (src, size = 80) => {
  if (!src || typeof src !== 'string') return src;
  if (!src.startsWith('/Photos/')) return src;
  const rel = src.slice('/Photos/'.length);
  // Même base que la page : '/api…' à la racine, '/dev/api…' sous /dev/.
  return `${import.meta.env.BASE_URL}api/photos/thumb?p=${encodeURIComponent(rel)}&size=${size}`;
};
