// ═══════════════════════════════════════════════════════════════
// apps/api/display/sneakyRoutes.js
// Photo furtive et message furtif du Dashboard TV. Extraits de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { randomBytes } from 'node:crypto';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import fs from 'fs';
import multer from 'multer';

import logger from '../logger.js';
import { validateFileType } from '../middleware/validateFileType.js';
import { sneakyMessageSchema } from '../schemas/display.js';
import { validate } from '../schemas/imports.js';
import {
  DISPLAY_IMAGE_MIMES,
  getActiveSneakyPhotoPaths,
  normalizeSneakyPhotos,
  resolveSafePath,
  writeJsonFile,
} from './shared.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Même dossier public que displayRoutes.js.
const defaultSneakyDir = join(__dirname, '..', '..', '..', 'public', 'display-sneaky');
const MAX_SNEAKY_PHOTOS = 10;

function deleteSneakyFile(sneakyDir, filename) {
  if (!filename) return;
  // [SEC PHASE 1] basename + resolve startsWith pour bloquer toute tentative
  // de suppression hors de sneakyDir même depuis un compte admin compromis.
  const filePath = resolveSafePath(sneakyDir, filename);
  if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

// ── Multer : upload photo furtive ─────────────────────────────
function createSneakyUpload(storageDir) {
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, storageDir),
      filename: (_req, file, cb) => {
        const ext = extname(file.originalname).toLowerCase() || '.jpg';
        // Nom unique : le navigateur et la TV ne servent plus l'ancienne photo en cache.
        cb(null, `sneaky-photo-${Date.now()}-${randomBytes(4).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (file.mimetype.startsWith('image/')) cb(null, true);
      else cb(new Error('Seules les images sont autorisées'));
    },
  });
}

// ── Helper : calcul expiration ────────────────────────────────
function computeExpiration(duration) {
  const now = new Date();
  if (duration === 'endOfDay') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).toISOString();
  }
  if (duration === 'endOfWeek') {
    const dayOfWeek = now.getDay();
    const daysUntilFriday = dayOfWeek <= 5 ? 5 - dayOfWeek : 0;
    const friday = new Date(now);
    friday.setDate(friday.getDate() + daysUntilFriday);
    friday.setHours(23, 59, 59, 0);
    return friday.toISOString();
  }
  const minutes = parseInt(duration, 10) || 60;
  return new Date(now.getTime() + minutes * 60 * 1000).toISOString();
}

export function setupDisplaySneakyRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { logAction, displayDataDir, readJsonFile, sneakyDir = defaultSneakyDir },
) {
  const uploadSneaky = createSneakyUpload(sneakyDir);

  // ─────────────── PHOTO FURTIVE ────────────────────────────────

  // POST /api/display/sneaky-photo — Activer une photo furtive
  app.post(
    '/api/display/sneaky-photo',
    authenticateToken,
    requireAdmin,
    uploadSneaky.single('photo'),
    validateFileType(DISPLAY_IMAGE_MIMES),
    (req, res) => {
      try {
        if (!req.file) return res.status(400).json({ success: false, error: 'Photo requise' });
        const configFile = join(displayDataDir, 'sneaky-photo.json');
        const previous = readJsonFile(configFile, null);
        const previousPhotos = normalizeSneakyPhotos(previous);
        const now = new Date();
        const isActive = !!(
          previous?.active &&
          previous.expiresAt &&
          new Date(previous.expiresAt) > now &&
          previousPhotos.length > 0
        );

        if (isActive && previousPhotos.length >= MAX_SNEAKY_PHOTOS) {
          // Le fichier vient d'être écrit par multer : le retirer du dossier.
          deleteSneakyFile(sneakyDir, req.file.filename);
          return res.status(400).json({ success: false, error: 'Limite de 10 photos atteinte' });
        }

        const newPhoto = {
          filename: req.file.filename,
          path: `/display-sneaky/${req.file.filename}`,
        };
        if (!isActive) {
          // Nouveau flux : on nettoie les fichiers du flux précédent.
          for (const oldPhoto of previousPhotos) {
            deleteSneakyFile(sneakyDir, oldPhoto.filename);
          }
        }

        // Ajout à un flux actif : la durée du premier envoi ne change pas.
        const photos = isActive ? [...previousPhotos, newPhoto] : [newPhoto];
        const first = photos[0];
        const expiresAt = isActive
          ? previous.expiresAt
          : computeExpiration(req.body.duration || '60');
        writeJsonFile(configFile, {
          active: true,
          photos,
          // Compatibilité : anciens clients qui lisent filename/path (première photo).
          filename: first.filename,
          path: first.path,
          expiresAt,
        });
        const photoPaths = photos.map((photo) => photo.path);
        logAction(
          null,
          isActive ? 'sneaky_photo_added' : 'sneaky_photo_activated',
          { photoCount: photos.length, expiresAt },
          req.user.id,
        );
        res.json({
          success: true,
          expiresAt,
          path: first.path,
          photos: photoPaths,
          maxPhotos: MAX_SNEAKY_PHOTOS,
        });
      } catch (error) {
        logger.error('Display sneaky photo upload:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/display/sneaky-photo/status — Statut de la photo furtive
  app.get('/api/display/sneaky-photo/status', (_req, res) => {
    try {
      const config = readJsonFile(join(displayDataDir, 'sneaky-photo.json'), null);
      const photos = getActiveSneakyPhotoPaths(config);
      if (photos.length > 0) {
        res.json({
          active: true,
          expiresAt: config.expiresAt,
          path: photos[0],
          photos,
          maxPhotos: MAX_SNEAKY_PHOTOS,
        });
      } else {
        res.json({ active: false });
      }
    } catch (error) {
      logger.error('Display sneaky photo status:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // DELETE /api/display/sneaky-photo — Désactiver la photo furtive
  app.delete('/api/display/sneaky-photo', authenticateToken, requireAdmin, (_req, res) => {
    try {
      const configFile = join(displayDataDir, 'sneaky-photo.json');
      const config = readJsonFile(configFile, null);
      for (const photo of normalizeSneakyPhotos(config)) {
        deleteSneakyFile(sneakyDir, photo.filename);
      }
      writeJsonFile(configFile, { active: false });
      logAction(null, 'sneaky_photo_disabled', {}, _req.user?.id);
      res.json({ success: true });
    } catch (error) {
      logger.error('Display sneaky photo delete:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ─────────────── MESSAGE FURTIF ───────────────────────────────

  // POST /api/display/sneaky-message — Activer un message furtif
  app.post(
    '/api/display/sneaky-message',
    authenticateToken,
    requireAdmin,
    validate(sneakyMessageSchema),
    (req, res) => {
      try {
        const { message, duration } = req.body;
        const expiresAt = computeExpiration(duration || '60');
        const config = {
          active: true,
          message: message.trim(),
          expiresAt,
          createdAt: new Date().toISOString(),
        };
        writeJsonFile(join(displayDataDir, 'sneaky-message.json'), config);
        logAction(null, 'sneaky_message_activated', { duration, expiresAt }, req.user.id);
        res.json({ success: true, expiresAt });
      } catch (error) {
        logger.error('Display sneaky message create:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/display/sneaky-message/status — Statut du message furtif
  app.get('/api/display/sneaky-message/status', (_req, res) => {
    try {
      const config = readJsonFile(join(displayDataDir, 'sneaky-message.json'), null);
      if (config && config.active && new Date(config.expiresAt) > new Date()) {
        res.json({ active: true, message: config.message, expiresAt: config.expiresAt });
      } else {
        res.json({ active: false });
      }
    } catch (error) {
      logger.error('Display sneaky message status:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // DELETE /api/display/sneaky-message — Désactiver le message furtif
  app.delete('/api/display/sneaky-message', authenticateToken, requireAdmin, (_req, res) => {
    try {
      writeJsonFile(join(displayDataDir, 'sneaky-message.json'), { active: false });
      logAction(null, 'sneaky_message_disabled', {}, _req.user?.id);
      res.json({ success: true });
    } catch (error) {
      logger.error('Display sneaky message delete:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
