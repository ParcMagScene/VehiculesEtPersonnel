// ═══════════════════════════════════════════════════════════════
// Module Planning — Routeur principal BL/BP
// Extrait de planning/blImportRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { setupBLImportBatchRoutes } from './blImportBatchRoutes.js';
import { setupBLImportBpRoutes } from './blImportBpRoutes.js';
import { setupBLImportUploadRoutes } from './blImportUploadRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function setupBLImportRoutes(app, authenticateToken) {
  // ─── GET /api/planning/bl-imports ───
  app.get('/api/planning/bl-imports', authenticateToken, (req, res) => {
    try {
      let query = `SELECT id, affaire_id, filename, file_path, mime_type, parsed_data, status,
      affaire_type, doc_type, confidence_score, sections_data, field_confidence,
      created_by, created_at FROM bl_imports WHERE 1=1`;
      const params = [];

      if (req.query.affaire_id) {
        query += ' AND affaire_id = ?';
        params.push(req.query.affaire_id);
      }
      if (req.query.status) {
        query += ' AND status = ?';
        params.push(req.query.status);
      }

      query += ' ORDER BY created_at DESC';

      const imports = db.prepare(query).all(...params);
      res.json(imports);
    } catch (error) {
      logger.error('GET /api/planning/bl-imports error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/planning/bl-imports/:id ───
  app.get('/api/planning/bl-imports/:id', authenticateToken, (req, res) => {
    try {
      const blImport = db.prepare('SELECT * FROM bl_imports WHERE id = ?').get(req.params.id);
      if (!blImport) return res.status(404).json({ success: false, error: 'Import BL non trouvé' });
      res.json(blImport);
    } catch (error) {
      logger.error('GET /api/planning/bl-imports/:id error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  setupBLImportUploadRoutes(app, authenticateToken);

  // ─── DELETE /api/planning/bl-imports/:id ───
  app.delete('/api/planning/bl-imports/:id', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM bl_imports WHERE id = ?').get(req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Import BL non trouvé' });

      // Supprimer le fichier physique s'il existe
      if (existing.file_path) {
        const filePath = path.join(
          __dirname,
          '..',
          '..',
          'public',
          'bl-imports',
          existing.file_path,
        );
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }

      db.prepare('DELETE FROM bl_imports WHERE id = ?').run(req.params.id);
      res.json({ success: true, message: 'Import BL supprimé' });
    } catch (error) {
      logger.error('DELETE /api/planning/bl-imports/:id error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  setupBLImportBatchRoutes(app, authenticateToken);
  setupBLImportBpRoutes(app, authenticateToken);
}
