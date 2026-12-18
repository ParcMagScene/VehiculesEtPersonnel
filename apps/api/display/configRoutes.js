// ═══════════════════════════════════════════════════════════════
// apps/api/display/configRoutes.js
// Configuration TV du Dashboard : apparence, messages d'accueil, règles de
// couleurs et d'icônes, GIFs de lieux et logo. Extraites de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import fs from 'fs';
import multer from 'multer';

import db from '../database.js';
import logger from '../logger.js';
import { validateFileType } from '../middleware/validateFileType.js';
import {
  appearanceSchema,
  colorRulesSchema,
  locationIconRulesSchema,
  sidebarConfigSchema,
  welcomeMessagesSchema,
} from '../schemas/display.js';
import { validate } from '../schemas/imports.js';

// ──── Constantes de créneaux horaires (en minutes depuis minuit) ────
const TIME_SLOTS = {
  MATIN_END: 570, // 9h30  → fin créneau "matin"
  MATINEE_END: 720, // 12h00 → fin créneau "matinée"
  MIDI_END: 780, // 13h00 → fin créneau "midi"
  APRES_MIDI_END: 1080, // 18h00 → fin créneau "après-midi"
};

const __dirname = dirname(fileURLToPath(import.meta.url));
// Mêmes dossiers publics que displayRoutes.js.
const publicDir = join(__dirname, '..', '..', '..', 'public');
const gifsDir = join(publicDir, 'display-gifs');
const logoDir = join(publicDir, 'display-logo');

// MIME acceptés par les uploads d'icônes de lieux (GIF) et d'images (logo).
const DISPLAY_GIF_MIMES = ['image/gif', 'image/png'];
const DISPLAY_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

// ── Multer : upload GIF icônes ────────────────────────────────
const gifStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, gifsDir),
  // [AUDIT FIX I6] Sanitiser le nom de fichier — empêche path traversal
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
    cb(null, safe);
  },
});
const uploadGif = multer({
  storage: gifStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/gif', 'image/png'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Seuls les fichiers GIF et PNG sont autorisés'));
  },
});

// ── Multer : upload logo ──────────────────────────────────────
const logoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, logoDir),
  filename: (_req, file, cb) => {
    const ext = extname(file.originalname).toLowerCase();
    cb(null, `logo${ext}`);
  },
});
const uploadLogo = multer({
  storage: logoStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Seules les images sont autorisées'));
  },
});

export function setupDisplayConfigRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { logAction, displayDataDir, readJsonFile },
) {
  // ─────────────────── APPARENCE (config) ───────────────────────

  // GET /api/display/appearance — Lire la config d'apparence
  app.get('/api/display/appearance', authenticateToken, (_req, res) => {
    try {
      const rows = db.prepare('SELECT key, value FROM display_config').all();
      const config = {};
      rows.forEach((r) => {
        try {
          config[r.key] = JSON.parse(r.value);
        } catch {
          config[r.key] = r.value;
        }
      });
      // Valeurs par défaut
      res.json({
        primaryColor: config.primaryColor || '#00e1ff',
        secondaryColor: config.secondaryColor || '#000000',
        eventBgColor: config.eventBgColor || '#000000',
        eventTextColor: config.eventTextColor || '#ffffff',
        fontFamily: config.fontFamily || 'Arial, sans-serif',
        showWeather: config.showWeather ?? false,
        autoScroll: config.autoScroll ?? true,
        weatherApiKey: config.weatherApiKey || '',
        weatherCity: config.weatherCity || 'Saint-Denis,RE,FR',
      });
    } catch (error) {
      logger.error('Display appearance get:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/appearance — Enregistrer la config
  app.post(
    '/api/display/appearance',
    authenticateToken,
    requireAdmin,
    validate(appearanceSchema),
    (req, res) => {
      try {
        const upsert = db.prepare(`
        INSERT INTO display_config (key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);
        const allowed = [
          'primaryColor',
          'secondaryColor',
          'eventBgColor',
          'eventTextColor',
          'fontFamily',
          'showWeather',
          'autoScroll',
          'weatherApiKey',
          'weatherCity',
        ];
        const t = db.transaction(() => {
          for (const key of allowed) {
            if (req.body[key] !== undefined) {
              upsert.run(key, JSON.stringify(req.body[key]));
            }
          }
        });
        t();
        logAction(null, 'appearance_updated', req.body, req.user.id);
        res.json({ success: true });
      } catch (error) {
        logger.error('Display appearance save:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ────────────────── MESSAGES D'ACCUEIL ────────────────────────

  // GET /api/display/welcome-messages — Tous les messages par jour/créneau
  app.get('/api/display/welcome-messages', authenticateToken, (_req, res) => {
    try {
      const rows = db.prepare('SELECT day, slot, message FROM display_welcome_messages').all();
      const messages = {};
      rows.forEach((r) => {
        if (!messages[r.day]) messages[r.day] = {};
        messages[r.day][r.slot] = r.message;
      });
      res.json({ welcomeMessages: messages });
    } catch (error) {
      logger.error('Display welcome messages get:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/welcome-messages — Enregistrer tous les messages
  app.post(
    '/api/display/welcome-messages',
    authenticateToken,
    requireAdmin,
    validate(welcomeMessagesSchema),
    (req, res) => {
      try {
        const { welcomeMessages } = req.body;

        const upsert = db.prepare(`
        INSERT INTO display_welcome_messages (day, slot, message) VALUES (?, ?, ?)
        ON CONFLICT(day, slot) DO UPDATE SET message = excluded.message
      `);
        const t = db.transaction(() => {
          for (const [day, slots] of Object.entries(welcomeMessages)) {
            for (const [slot, message] of Object.entries(slots)) {
              upsert.run(day, slot, message || '');
            }
          }
        });
        t();
        logAction(null, 'welcome_messages_updated', {}, req.user.id);
        res.json({ success: true });
      } catch (error) {
        logger.error('Display welcome messages save:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/display/welcome-message — Message dynamique actuel (pour l'écran TV)
  app.get('/api/display/welcome-message', authenticateToken, (_req, res) => {
    try {
      // Vérifier d'abord le message furtif
      const sneakyFile = join(displayDataDir, 'sneaky-message.json');
      const sneaky = readJsonFile(sneakyFile, null);
      if (sneaky && sneaky.active && new Date(sneaky.expiresAt) > new Date()) {
        return res.json({ message: sneaky.message, isSneaky: true });
      }

      // Message par jour/créneau
      const now = new Date();
      const joursFR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
      const day = joursFR[now.getDay()];
      const hour = now.getHours();
      const minutes = now.getMinutes();
      const timeMinutes = hour * 60 + minutes;

      let slot;
      if (timeMinutes < TIME_SLOTS.MATIN_END)
        slot = 'matin'; // avant 9h30
      else if (timeMinutes < TIME_SLOTS.MATINEE_END)
        slot = 'matinee'; // 9h30 - 12h
      else if (timeMinutes < TIME_SLOTS.MIDI_END)
        slot = 'midi'; // 12h - 13h
      else if (timeMinutes < TIME_SLOTS.APRES_MIDI_END)
        slot = 'apres_midi'; // 13h - 18h
      else slot = 'soir'; // après 18h

      const row = db
        .prepare('SELECT message FROM display_welcome_messages WHERE day = ? AND slot = ?')
        .get(day, slot);
      res.json({ message: row?.message || '', isSneaky: false });
    } catch (error) {
      logger.error('Display welcome message:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ────────────────── RÈGLES DE COULEURS ────────────────────────

  // GET /api/display/sidebar-config — Config du sidebar tâches (sections visibles)
  app.get('/api/display/sidebar-config', authenticateToken, (_req, res) => {
    try {
      const row = db
        .prepare("SELECT value FROM display_config WHERE key = 'sidebarSections'")
        .get();
      const sections = row ? JSON.parse(row.value) : null; // null = toutes visibles
      res.json({ sections });
    } catch (error) {
      logger.error('Display sidebar-config get:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/sidebar-config — Sauvegarder les sections visibles
  app.post(
    '/api/display/sidebar-config',
    authenticateToken,
    requireAdmin,
    validate(sidebarConfigSchema),
    (req, res) => {
      try {
        const { sections } = req.body; // string[] | null
        const upsert = db.prepare(`
        INSERT INTO display_config (key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);
        upsert.run('sidebarSections', JSON.stringify(sections));
        logAction(null, 'sidebar_config_updated', { sections }, req.user?.id);
        res.json({ success: true });
      } catch (error) {
        logger.error('Display sidebar-config save:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/display/color-rules
  app.get('/api/display/color-rules', authenticateToken, (_req, res) => {
    try {
      const rules = db.prepare('SELECT * FROM display_color_rules ORDER BY sort_order, id').all();
      res.json({ rules });
    } catch (error) {
      logger.error('Display color rules get:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/color-rules — Remplacer toutes les règles
  app.post(
    '/api/display/color-rules',
    authenticateToken,
    requireAdmin,
    validate(colorRulesSchema),
    (req, res) => {
      try {
        const { rules } = req.body;

        const t = db.transaction(() => {
          db.prepare('DELETE FROM display_color_rules').run();
          const insert = db.prepare(
            'INSERT INTO display_color_rules (keyword, color, description, sort_order) VALUES (?, ?, ?, ?)',
          );
          rules.forEach((r, i) => {
            if (r.keyword) insert.run(r.keyword, r.color || '#00e1ff', r.description || '', i);
          });
        });
        t();
        logAction(null, 'color_rules_updated', { count: rules.length }, req.user.id);
        res.json({ success: true });
      } catch (error) {
        logger.error('Display color rules save:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ─────────────── ICÔNES DE LIEUX (GIF) ───────────────────────

  // GET /api/display/location-gifs — Liste des GIFs disponibles
  app.get('/api/display/location-gifs', authenticateToken, (_req, res) => {
    try {
      const files = fs.readdirSync(gifsDir).filter((f) => /\.(gif|png)$/i.test(f));
      res.json({ gifs: files });
    } catch (error) {
      logger.error('Display gifs list:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/location-gifs — Upload d'un GIF
  app.post(
    '/api/display/location-gifs',
    authenticateToken,
    requireAdmin,
    uploadGif.single('gif'),
    validateFileType(DISPLAY_GIF_MIMES),
    (req, res) => {
      try {
        if (!req.file) return res.status(400).json({ success: false, error: 'Fichier requis' });
        logAction(null, 'gif_uploaded', { filename: req.file.filename }, req.user.id);
        res.json({ success: true, filename: req.file.filename });
      } catch (error) {
        logger.error('Display gif upload:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/display/location-gifs/:filename — Supprimer un GIF
  // [AUDIT FIX CRIT-2 + B3] Protection path traversal renforcée (path.resolve)
  app.delete(
    '/api/display/location-gifs/:filename',
    authenticateToken,
    requireAdmin,
    (req, res) => {
      try {
        const sanitized = basename(req.params.filename);
        const normalizedBase = resolve(gifsDir);
        const filePath = resolve(gifsDir, sanitized);
        if (!filePath.startsWith(normalizedBase + '/') && filePath !== normalizedBase)
          return res.status(403).json({ success: false, error: 'Accès interdit' });
        if (!fs.existsSync(filePath))
          return res.status(404).json({ success: false, error: 'Fichier introuvable' });
        fs.unlinkSync(filePath);
        logAction(null, 'gif_deleted', { filename: req.params.filename }, req.user.id);
        res.json({ success: true });
      } catch (error) {
        logger.error('Display gif delete:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/display/location-icon-rules — Règles d'association lieu → icône
  app.get('/api/display/location-icon-rules', authenticateToken, (_req, res) => {
    try {
      const rules = db
        .prepare('SELECT * FROM display_location_icon_rules ORDER BY sort_order, id')
        .all();
      res.json({ rules });
    } catch (error) {
      logger.error('Display location icon rules get:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/location-icon-rules — Remplacer toutes les règles
  app.post(
    '/api/display/location-icon-rules',
    authenticateToken,
    requireAdmin,
    validate(locationIconRulesSchema),
    (req, res) => {
      try {
        const { rules } = req.body;

        const t = db.transaction(() => {
          db.prepare('DELETE FROM display_location_icon_rules').run();
          const insert = db.prepare(
            'INSERT INTO display_location_icon_rules (keyword, gif_filename, sort_order) VALUES (?, ?, ?)',
          );
          rules.forEach((r, i) => {
            if (r.keyword && r.gifFilename) insert.run(r.keyword, r.gifFilename, i);
          });
        });
        t();
        logAction(null, 'location_icon_rules_updated', { count: rules.length }, req.user.id);
        res.json({ success: true });
      } catch (error) {
        logger.error('Display location icon rules save:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ──────────────────── LOGO ────────────────────────────────────

  // POST /api/display/logo — Upload du logo
  app.post(
    '/api/display/logo',
    authenticateToken,
    requireAdmin,
    uploadLogo.single('logo'),
    validateFileType(DISPLAY_IMAGE_MIMES),
    (req, res) => {
      try {
        if (!req.file) return res.status(400).json({ success: false, error: 'Fichier requis' });
        // Stocker le chemin dans la config
        const upsert = db.prepare(`
        INSERT INTO display_config (key, value, updated_at) VALUES ('logoPath', ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);
        upsert.run(JSON.stringify(`/display-logo/${req.file.filename}`));
        logAction(null, 'logo_uploaded', { filename: req.file.filename }, req.user.id);
        res.json({ success: true, path: `/display-logo/${req.file.filename}` });
      } catch (error) {
        logger.error('Display logo upload:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/display/logo — Récupérer le chemin du logo
  app.get('/api/display/logo', authenticateToken, (_req, res) => {
    try {
      const row = db.prepare("SELECT value FROM display_config WHERE key = 'logoPath'").get();
      if (row) {
        res.json({ path: JSON.parse(row.value) });
      } else {
        // Chercher un fichier logo existant
        const files = fs.readdirSync(logoDir).filter((f) => /\.(png|jpg|jpeg|svg|webp)$/i.test(f));
        if (files.length > 0) {
          res.json({ path: `/display-logo/${files[0]}` });
        } else {
          res.json({ path: null });
        }
      }
    } catch (error) {
      logger.error('Display logo get:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
