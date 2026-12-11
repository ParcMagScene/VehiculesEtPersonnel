// Génère des vignettes WebP à la volée pour /public/Photos/.
// Cache disque dans /public/Photos/.thumbs/{size}/<path>.webp (idempotent).
// Endpoint public (les photos sources le sont déjà via Caddy/static).
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

import logger from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PHOTOS_ROOT = path.resolve(__dirname, '..', '..', 'public', 'Photos');
const THUMBS_ROOT = path.join(PHOTOS_ROOT, '.thumbs');

// Liste blanche : évite la création d'un nombre arbitraire de variantes.
// 60 à 240 = vignettes carrées (listes) ; 720 = grande variante du panneau
// détail, qui conserve le cadrage d'origine (fit inside, pas de recadrage).
const ALLOWED_SIZES = new Set([60, 80, 120, 160, 240, 720]);
const LARGE_SIZE_FROM = 480;

// In-flight dedup : plusieurs requêtes simultanées sur la même vignette
// partagent la même génération.
const inFlight = new Map();

async function ensureThumb(srcPath, thumbFile, size) {
  if (inFlight.has(thumbFile)) return inFlight.get(thumbFile);
  const p = (async () => {
    await fs.promises.mkdir(path.dirname(thumbFile), { recursive: true });
    const isLarge = size >= LARGE_SIZE_FROM;
    await sharp(srcPath)
      .rotate() // auto-orient depuis EXIF
      .resize(size, size, isLarge ? { fit: 'inside', withoutEnlargement: true } : { fit: 'cover' })
      .webp({ quality: isLarge ? 82 : 75 })
      .toFile(thumbFile);
  })();
  inFlight.set(thumbFile, p);
  try {
    await p;
  } finally {
    inFlight.delete(thumbFile);
  }
}

export function setupPhotoThumbRoutes(app) {
  app.get('/api/photos/thumb', async (req, res) => {
    try {
      const size = Number(req.query.size) || 80;
      if (!ALLOWED_SIZES.has(size)) {
        return res.status(400).json({ error: 'size invalide (60/80/120/160/240/720)' });
      }
      // Cle de version optionnelle (mtime de la source, fournie par le front).
      const rawVersion = typeof req.query.v === 'string' ? req.query.v : '';
      const version = /^[A-Za-z0-9._-]{1,64}$/.test(rawVersion) ? rawVersion : '';
      const relPath = String(req.query.p || '');
      if (!relPath || relPath.includes('\0') || relPath.includes('..')) {
        return res.status(400).json({ error: 'chemin invalide' });
      }
      if (path.isAbsolute(relPath)) {
        return res.status(400).json({ error: 'chemin invalide' });
      }
      const srcPath = path.resolve(PHOTOS_ROOT, relPath);
      // Garde anti path-traversal : srcPath doit rester sous PHOTOS_ROOT.
      if (!srcPath.startsWith(PHOTOS_ROOT + path.sep)) {
        return res.status(400).json({ error: 'chemin hors racine' });
      }
      // Ne pas servir de vignettes pour les fichiers cachés / .thumbs.
      if (srcPath.includes(`${path.sep}.thumbs${path.sep}`)) {
        return res.status(400).json({ error: 'chemin invalide' });
      }
      if (!fs.existsSync(srcPath)) {
        return res.status(404).json({ error: 'photo introuvable' });
      }

      // La cle de version entre dans le nom de la vignette : une photo
      // remplacee donne une nouvelle URL et une vignette neuve.
      const suffix = version
        ? `.${createHash('sha1').update(version).digest('hex').slice(0, 10)}`
        : '';
      const thumbFile = path.join(THUMBS_ROOT, String(size), relPath + suffix + '.webp');

      // Avec une cle, l'URL ne change pas quand le fichier change : cache long.
      // Sans cle, on garde 30 jours (comportement precedent).
      res.set(
        'Cache-Control',
        version ? 'public, max-age=31536000, immutable' : 'public, max-age=2592000, immutable',
      );
      res.set('Content-Type', 'image/webp');

      let stale = !fs.existsSync(thumbFile);
      if (!stale) {
        try {
          stale = fs.statSync(srcPath).mtimeMs > fs.statSync(thumbFile).mtimeMs;
        } catch (_e) {
          stale = true;
        }
      }
      if (stale) {
        await ensureThumb(srcPath, thumbFile, size);
      }
      return res.sendFile(thumbFile);
    } catch (err) {
      logger.error('photo thumb error:', err?.message || err);
      return res.status(500).json({ error: 'erreur génération vignette' });
    }
  });
}

export default setupPhotoThumbRoutes;
