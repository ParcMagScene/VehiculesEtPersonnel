// ═══════════════════════════════════════════════════════════════
// apps/api/display/sneakyRoutes.js
// Photo furtive et message furtif du Dashboard TV. Extraits de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import fs from 'fs';
import multer from 'multer';

import logger from '../logger.js';
import { validateFileType } from '../middleware/validateFileType.js';
import { sneakyMessageSchema } from '../schemas/display.js';
import { validate } from '../schemas/imports.js';

// MIME acceptés par l'upload de la photo furtive.
const DISPLAY_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

const __dirname = dirname(fileURLToPath(import.meta.url));
// Même dossier public que displayRoutes.js.
const sneakyDir = join(__dirname, '..', '..', '..', 'public', 'display-sneaky');

// ── Multer : upload photo furtive ─────────────────────────────
const sneakyStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, sneakyDir),
  filename: (_req, file, cb) => {
    const ext = extname(file.originalname).toLowerCase();
    cb(null, `sneaky-photo${ext}`);
  },
});
const uploadSneaky = multer({
  storage: sneakyStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Seules les images sont autorisées'));
  },
});

function writeJsonFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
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
  { logAction, displayDataDir, readJsonFile },
) {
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
        const duration = req.body.duration || '60';
        const expiresAt = computeExpiration(duration);
        const config = {
          active: true,
          filename: req.file.filename,
          path: `/display-sneaky/${req.file.filename}`,
          expiresAt,
          uploadedAt: new Date().toISOString(),
        };
        writeJsonFile(join(displayDataDir, 'sneaky-photo.json'), config);
        logAction(null, 'sneaky_photo_activated', { duration, expiresAt }, req.user.id);
        res.json({ success: true, expiresAt });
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
      if (config && config.active && new Date(config.expiresAt) > new Date()) {
        res.json({ active: true, expiresAt: config.expiresAt, path: config.path });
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
      if (config && config.filename) {
        // [SEC PHASE 1] basename + resolve startsWith pour bloquer toute tentative
        // de suppression hors de sneakyDir même depuis un compte admin compromis.
        const safeName = basename(String(config.filename));
        if (safeName && safeName !== '.' && safeName !== '..') {
          const filePath = resolve(sneakyDir, safeName);
          const baseResolved = resolve(sneakyDir);
          if (
            (filePath === baseResolved || filePath.startsWith(baseResolved + sep)) &&
            fs.existsSync(filePath)
          ) {
            fs.unlinkSync(filePath);
          }
        }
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
