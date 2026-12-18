// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel — Listes favoris/surveillance, recherche par UID
// ou référence, photos, zones de dépôt et statistiques de localisation.
// Extraites de equipmentRoutes.js.
// ═══════════════════════════════════════════════════════════════

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'fs';
import multer from 'multer';
import { dirname, extname, join } from 'path';
import { fileURLToPath } from 'url';

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { setCacheControl } from './middleware/cacheControl.js';
import { validateFileTypes } from './middleware/validateFileType.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ═══ LISTES FAVORIS / SURVEILLANCE ═══
export function setupEquipmentListsRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/equipment-lists — Listes de l'utilisateur courant
  app.get('/api/equipment-lists', authenticateToken, (req, res) => {
    try {
      const lists = db
        .prepare(
          `
        SELECT el.*, e.name as equipment_name, e.reference, e.uid, e.serial_number, e.brand, e.status,
               ec.name as category_name, ec.icon as category_icon, ec.color as category_color
        FROM equipment_lists el
        JOIN equipment e ON el.equipment_id = e.id
        LEFT JOIN equipment_categories ec ON e.category_id = ec.id
        WHERE el.user_id = ?
        ORDER BY el.list_type, el.created_at DESC
      `,
        )
        .all(req.user.id);
      res.json(lists);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/equipment-lists — Ajouter à une liste
  app.post('/api/equipment-lists', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const { equipment_id, list_type } = req.body;
      if (!equipment_id || !list_type)
        return res.status(400).json({ success: false, error: 'equipment_id et list_type requis' });
      if (!['favorite', 'watch'].includes(list_type))
        return res
          .status(400)
          .json({ success: false, error: 'list_type doit être favorite ou watch' });

      db.prepare(
        'INSERT OR IGNORE INTO equipment_lists (equipment_id, user_id, list_type) VALUES (?, ?, ?)',
      ).run(equipment_id, req.user.id, list_type);
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/equipment-lists — Retirer d'une liste
  app.delete('/api/equipment-lists', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const { equipment_id, list_type } = req.body;
      if (!equipment_id || !list_type)
        return res.status(400).json({ success: false, error: 'equipment_id et list_type requis' });

      db.prepare(
        'DELETE FROM equipment_lists WHERE equipment_id = ? AND user_id = ? AND list_type = ?',
      ).run(equipment_id, req.user.id, list_type);
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment/by-uid/:uid — Lookup par UID (pour QR codes)
  // Modèle A : 1 ligne equipment = 1 unité physique avec uid+serial uniques.
  app.get('/api/equipment/by-uid/:uid', authenticateToken, (req, res) => {
    try {
      const uid = req.params.uid;
      const eq = db
        .prepare(
          `
        SELECT e.*, ec.name as category_name, ec.icon as category_icon, ec.color as category_color
        FROM equipment e
        LEFT JOIN equipment_categories ec ON e.category_id = ec.id
        WHERE e.uid = ?
      `,
        )
        .get(uid);

      if (!eq) return res.status(404).json({ success: false, error: 'Équipement non trouvé' });

      eq.assignments = db
        .prepare(
          `
        SELECT ea.*, p.first_name, p.last_name
        FROM equipment_assignments ea LEFT JOIN persons p ON ea.assigned_to = p.id
        WHERE ea.equipment_id = ? ORDER BY ea.start_date DESC
      `,
        )
        .all(eq.id);

      eq.savTickets = db
        .prepare(
          `
        SELECT st.*, u.name as reported_by_name, p.first_name as tech_first_name, p.last_name as tech_last_name
        FROM sav_tickets st LEFT JOIN users u ON st.reported_by = u.id LEFT JOIN persons p ON st.assigned_to = p.id
        WHERE st.equipment_id = ? ORDER BY st.created_at DESC
      `,
        )
        .all(eq.id);

      res.json(eq);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment/by-reference/:reference — Liste des unités d'une même référence
  // (pour les QR codes "plaques flight-case" qui pointent sur la référence).
  app.get('/api/equipment/by-reference/:reference', authenticateToken, (req, res) => {
    try {
      const reference = req.params.reference;
      if (!reference) {
        return res.status(400).json({ success: false, error: 'Référence manquante' });
      }
      const list = db
        .prepare(
          `
        SELECT e.id, e.uid, e.name, e.reference, e.serial_number, e.numero_mag,
               e.brand, e.status, e.location, e.location_depot, e.location_zone,
               e.location_code, e.location_floor, e.photo, e.stock_quantity,
               ec.name as category_name, ec.icon as category_icon, ec.color as category_color
        FROM equipment e
        LEFT JOIN equipment_categories ec ON e.category_id = ec.id
        WHERE e.reference = ?
        ORDER BY COALESCE(e.serial_number, ''), COALESCE(e.numero_mag, ''), e.id
      `,
        )
        .all(reference);
      res.json({ reference, count: list.length, items: list });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment-photos — Liste des photos/logos disponibles
  app.get('/api/equipment-photos', authenticateToken, (req, res) => {
    try {
      const photosDir = join(__dirname, '..', '..', 'public', 'Photos', 'Matériel');
      const logosDir = join(__dirname, '..', '..', 'public', 'Logos');

      let photos = [];
      let logos = [];
      const photoVersions = {};

      try {
        photos = readdirSync(photosDir)
          .filter((f) => /\.(jpg|jpeg|png|gif|webp|avif)$/i.test(f))
          .slice(0, 500);
        // Version de chaque photo (mtime) : cle de cache cote front.
        for (const f of photos) {
          try {
            photoVersions[f] = Math.floor(statSync(join(photosDir, f)).mtimeMs);
          } catch (_e) {
            /* fichier illisible : pas de version */
          }
        }
      } catch (_e) {
        /* dossier inexistant */
      }

      try {
        logos = readdirSync(logosDir)
          .filter((f) => /\.(jpg|jpeg|png|gif|webp|avif)$/i.test(f))
          .slice(0, 500);
      } catch (_e) {
        /* dossier inexistant */
      }

      res.json({ photos, logos, photoVersions });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ═══ UPLOAD PHOTO MATÉRIEL ═══
  const photosDir = join(__dirname, '..', '..', 'public', 'Photos', 'Matériel');
  if (!existsSync(photosDir)) mkdirSync(photosDir, { recursive: true });

  const photoStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, photosDir),
    filename: (req, file, cb) => {
      // Utiliser le nom original nettoyé (garder l'extension)
      const ext = extname(file.originalname).toLowerCase();
      const baseName = file.originalname
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_\-().]/g, '_');
      // Éviter les doublons : ajouter un suffixe si le fichier existe déjà
      let finalName = baseName + ext;
      let counter = 1;
      while (existsSync(join(photosDir, finalName))) {
        finalName = `${baseName}_${counter}${ext}`;
        counter++;
      }
      cb(null, finalName);
    },
  });

  const uploadPhoto = multer({
    storage: photoStorage,
    limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
    fileFilter: (req, file, cb) => {
      const allowedMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'];
      if (
        /\.(jpg|jpeg|png|gif|webp|avif)$/i.test(file.originalname) &&
        allowedMimes.includes(file.mimetype)
      ) {
        cb(null, true);
      } else {
        cb(new Error('Format non supporté. Formats acceptés : jpg, png, gif, webp, avif'));
      }
    },
  });

  // POST /api/equipment-photos/upload — Upload une ou plusieurs photos
  app.post(
    '/api/equipment-photos/upload',
    authenticateToken,
    requireNotReadOnly,
    uploadPhoto.array('photos', 20),
    validateFileTypes(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']),
    (req, res) => {
      try {
        if (!req.files || req.files.length === 0) {
          return res.status(400).json({ success: false, error: 'Aucun fichier reçu' });
        }
        const uploaded = req.files.map((f) => f.filename);
        res.json({ success: true, uploaded, count: uploaded.length });
      } catch (error) {
        logger.error('POST /api/equipment-photos/upload error:', error);
        res.status(500).json({ success: false, error: "Erreur lors de l'upload" });
      }
    },
  );

  // DELETE /api/equipment-photos/:filename — Supprimer une photo
  app.delete('/api/equipment-photos/:filename', authenticateToken, requireAdmin, (req, res) => {
    try {
      const filename = decodeURIComponent(req.params.filename);
      // Sécurité : interdire les chemins relatifs
      if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
        return res.status(400).json({ success: false, error: 'Nom de fichier invalide' });
      }
      const filePath = join(photosDir, filename);
      try {
        unlinkSync(filePath);
      } catch (err) {
        if (err.code === 'ENOENT')
          return res.status(404).json({ success: false, error: 'Photo introuvable' });
        throw err;
      }
      // Nettoyer le champ photo en DB si un équipement pointait vers ce fichier
      db.prepare('UPDATE equipment SET photo = NULL WHERE photo LIKE ?').run(`%${filename}%`);
      res.json({ success: true, deleted: filename });
    } catch (error) {
      logger.error('DELETE /api/equipment-photos error:', error);
      res.status(500).json({ success: false, error: 'Erreur lors de la suppression' });
    }
  });

  // PUT /api/equipment-photos/rename — Renommer une photo
  app.put('/api/equipment-photos/rename', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { oldName, newName } = req.body;
      if (!oldName || !newName)
        return res.status(400).json({ success: false, error: 'oldName et newName requis' });
      if (
        oldName.includes('/') ||
        newName.includes('/') ||
        oldName.includes('..') ||
        newName.includes('..')
      ) {
        return res.status(400).json({ success: false, error: 'Nom de fichier invalide' });
      }
      const oldPath = join(photosDir, oldName);
      const newPath = join(photosDir, newName);
      if (!existsSync(oldPath))
        return res.status(404).json({ success: false, error: 'Photo source introuvable' });
      if (existsSync(newPath))
        return res
          .status(409)
          .json({ success: false, error: 'Un fichier avec ce nom existe déjà' });

      renameSync(oldPath, newPath);
      // Mettre à jour le champ photo en DB
      db.prepare('UPDATE equipment SET photo = REPLACE(photo, ?, ?) WHERE photo LIKE ?').run(
        oldName,
        newName,
        `%${oldName}%`,
      );
      res.json({ success: true, oldName, newName });
    } catch (error) {
      logger.error('PUT /api/equipment-photos/rename error:', error);
      res.status(500).json({ success: false, error: 'Erreur lors du renommage' });
    }
  });

  // Résolution du fichier zones — server/data/ (prioritaire), puis racine/data/, puis public/ (initial)
  const resolveZonesPath = (filename) => {
    const dataPath = join(__dirname, 'data', filename);
    if (existsSync(dataPath)) return dataPath;
    const rootDataPath = join(__dirname, '..', '..', 'data', filename);
    if (existsSync(rootDataPath)) return rootDataPath;
    return join(__dirname, '..', '..', 'public', filename);
  };

  // [PERF Sprint 2] Cache des fichiers zones par chemin + mtime.
  // Évite readFileSync + JSON.parse à chaque requête (zones JSON ~10-50 Ko, lus très souvent).
  // Invalidation auto par mtime → le PUT qui réécrit le fichier est détecté sans hook explicite.
  const _zonesCache = new Map(); // path -> { mtimeMs, data }
  const loadZonesCached = (filename) => {
    const fullPath = resolveZonesPath(filename);
    const stat = statSync(fullPath);
    const cached = _zonesCache.get(fullPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.data;
    const data = JSON.parse(readFileSync(fullPath, 'utf-8'));
    _zonesCache.set(fullPath, { mtimeMs: stat.mtimeMs, data });
    return data;
  };

  // ═══ GET /api/equipment-all-depot-zones — Toutes les zones des deux dépôts ═══
  // [PERF Phase 4.P] Cache HTTP 24h (private) — fichiers JSON statiques
  // chargés du disque, modifiés très rarement via PUT admin.
  app.get(
    '/api/equipment-all-depot-zones',
    authenticateToken,
    setCacheControl(86400),
    (req, res) => {
      try {
        const depot1 = loadZonesCached('depot-zones.json');
        const depot2 = loadZonesCached('depot2-zones.json');
        res.json({
          depots: [
            { id: '1', ...depot1 },
            { id: '2', ...depot2 },
          ],
        });
      } catch (error) {
        logger.error('GET /api/equipment-all-depot-zones error:', error);
        res.status(500).json({ success: false, error: 'Erreur chargement zones dépôt' });
      }
    },
  );
  // ═══ GET /api/equipment-depot-zones — Zones de dépôt (depot-zones.json / depot2-zones.json) ═══
  // ?depot=1 (défaut) ou ?depot=2
  // [PERF Phase 4.P] Cache HTTP 24h (private)
  app.get('/api/equipment-depot-zones', authenticateToken, setCacheControl(86400), (req, res) => {
    try {
      const depotId = parseInt(req.query.depot, 10) || 1;
      const filename = depotId === 2 ? 'depot2-zones.json' : 'depot-zones.json';
      const data = loadZonesCached(filename);
      res.json(data);
    } catch (error) {
      logger.error('GET /api/equipment-depot-zones error:', error);
      res.status(500).json({ success: false, error: 'Erreur chargement zones dépôt' });
    }
  });
  // ═══ GET /api/equipment-location-stats — Stats localisation par zone ═══
  // [PERF Phase 4.Q] Cache HTTP 5 min — stats mises a jour lors des changements
  // d'equipement, TTL court suffit pour les vues admin.
  app.get('/api/equipment-location-stats', authenticateToken, setCacheControl(300), (req, res) => {
    try {
      const depot = req.query.depot || null;
      let statsQuery = `
        SELECT location_depot, location_zone, location_floor, COUNT(*) as count
        FROM equipment
        WHERE location_zone IS NOT NULL AND location_zone != ''
      `;
      const params = [];
      if (depot) {
        statsQuery += ' AND location_depot = ?';
        params.push(depot);
      }
      statsQuery +=
        ' GROUP BY location_depot, location_zone, location_floor ORDER BY location_depot, location_zone';
      const stats = db.prepare(statsQuery).all(...params);

      const unlocated = db
        .prepare(
          "SELECT COUNT(*) as count FROM equipment WHERE location_zone IS NULL OR location_zone = ''",
        )
        .get();

      res.json({ stats, unlocated: unlocated.count });
    } catch (error) {
      logger.error('GET /api/equipment-location-stats error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
  // ═══ PUT /api/equipment-depot-zones — Sauvegarder les zones modifiées (admin) ═══
  app.put('/api/equipment-depot-zones', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { depot, zones } = req.body;
      const depotId = parseInt(depot, 10);
      if (![1, 2].includes(depotId)) {
        return res.status(400).json({ success: false, error: 'Dépôt invalide (1 ou 2)' });
      }
      if (!zones || !Array.isArray(zones.zones) || !zones.version) {
        return res.status(400).json({ success: false, error: 'Format de données invalide' });
      }
      const filename = depotId === 2 ? 'depot2-zones.json' : 'depot-zones.json';
      const dataDir = join(__dirname, 'data');
      if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
      const zonesPath = join(dataDir, filename);

      // Backup before overwrite
      const backupPath = zonesPath + '.backup';
      if (existsSync(zonesPath)) {
        writeFileSync(backupPath, readFileSync(zonesPath));
      }

      writeFileSync(zonesPath, JSON.stringify(zones, null, 2), 'utf-8');
      logger.info(
        `Depot ${depotId} zones updated by ${req.user.name} (${zones.zones.length} zones)`,
      );
      res.json({ success: true, zonesCount: zones.zones.length });
    } catch (error) {
      logger.error('PUT /api/equipment-depot-zones error:', error);
      res.status(500).json({ success: false, error: 'Erreur sauvegarde zones' });
    }
  });
}
