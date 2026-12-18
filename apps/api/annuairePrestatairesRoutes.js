// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Routes prestataires (GET/POST/PUT/DELETE
// /api/annuaire/prestataires). Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { buildSearchQuery, sanitizeEntityBody } from './annuaireHelpers.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireAnnuaireWrite } from './middleware/authorize.js';

// ═══════════════════════════════════════════════════════════════
// PRESTATAIRES
// ═══════════════════════════════════════════════════════════════
export function setupAnnuairePrestatairesRoutes(app, authenticateToken, requireAdmin) {
  app.get('/api/annuaire/prestataires', authenticateToken, (req, res) => {
    try {
      const searchFields = [
        'name',
        'code_libre',
        'email',
        'phone',
        'city',
        'postal_code',
        'activity_sector',
      ];
      const { where, params, sortCol, sortOrder, limit, offset } = buildSearchQuery(
        'prestataires',
        searchFields,
        req,
      );

      const countRow = db
        .prepare(`SELECT COUNT(*) as total FROM prestataires${where}`)
        .get(...params);
      const rows = db
        .prepare(
          `SELECT p.*,
          (SELECT COUNT(*) FROM annuaire_contacts WHERE prestataire_id = p.id) as contact_count
         FROM prestataires p${where} ORDER BY ${sortCol} ${sortOrder} LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset);

      res.json({ data: rows, total: countRow.total, page: Math.floor(offset / limit) + 1, limit });
    } catch (error) {
      logger.error('Annuaire prestataires GET:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.get('/api/annuaire/prestataires/:id', authenticateToken, (req, res) => {
    try {
      const p = db.prepare('SELECT * FROM prestataires WHERE id = ?').get(req.params.id);
      if (!p) return res.status(404).json({ success: false, error: 'Prestataire non trouvé' });
      p.contacts = db
        .prepare(
          'SELECT * FROM annuaire_contacts WHERE prestataire_id = ? ORDER BY is_primary DESC, last_name ASC',
        )
        .all(req.params.id);
      res.json(p);
    } catch (error) {
      logger.error('Annuaire prestataire detail:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.post('/api/annuaire/prestataires', authenticateToken, requireAnnuaireWrite, (req, res) => {
    try {
      const {
        name,
        code_libre,
        email,
        address,
        postal_code,
        city,
        country,
        legal_structure,
        website,
        activity_sector,
        service_types,
        notes,
      } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'Le nom est requis' });

      // Validation et normalisation
      const validationErrors = sanitizeEntityBody(req.body);
      if (validationErrors.length > 0)
        return res.status(400).json({ success: false, error: validationErrors.join('. ') });

      const result = db
        .prepare(
          `
        INSERT INTO prestataires (name, code_libre, email, phone, phone2, address, postal_code, city, country,
          legal_structure, siret, tva_intra, website, activity_sector, service_types, notes,
          location_id, is_active, created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `,
        )
        .run(
          name,
          code_libre || null,
          email || null,
          req.body.phone || null,
          req.body.phone2 || null,
          address || null,
          postal_code || null,
          city || null,
          country || 'France',
          legal_structure || null,
          req.body.siret || null,
          req.body.tva_intra || null,
          website || null,
          activity_sector || null,
          service_types ? JSON.stringify(service_types) : null,
          notes || null,
          req.body.location_id || null,
          req.user.id,
          req.user.id,
        );

      addToHistory(
        'prestataire',
        result.lastInsertRowid,
        'created',
        req.body,
        req.user.id,
        req.user.name,
      );
      const created = db
        .prepare('SELECT * FROM prestataires WHERE id = ?')
        .get(result.lastInsertRowid);
      res.status(201).json(created);
    } catch (error) {
      if (error.message?.includes('UNIQUE constraint failed: prestataires.code_libre')) {
        return res.status(409).json({ success: false, error: 'Ce code libre existe déjà' });
      }
      logger.error('Annuaire prestataire create:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.put('/api/annuaire/prestataires/:id', authenticateToken, requireAnnuaireWrite, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const existing = db.prepare('SELECT id FROM prestataires WHERE id = ?').get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Prestataire non trouvé' });

      const {
        name,
        code_libre,
        email,
        address,
        postal_code,
        city,
        country,
        legal_structure,
        website,
        activity_sector,
        service_types,
        notes,
        is_active,
      } = req.body;

      // Validation et normalisation
      const validationErrors = sanitizeEntityBody(req.body);
      if (validationErrors.length > 0)
        return res.status(400).json({ success: false, error: validationErrors.join('. ') });

      db.prepare(
        `
        UPDATE prestataires SET name = ?, code_libre = ?, email = ?, phone = ?, phone2 = ?,
          address = ?, postal_code = ?, city = ?, country = ?,
          legal_structure = ?, siret = ?, tva_intra = ?, website = ?,
          activity_sector = ?, service_types = ?, notes = ?, location_id = ?, is_active = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        name,
        code_libre || null,
        email || null,
        req.body.phone || null,
        req.body.phone2 || null,
        address || null,
        postal_code || null,
        city || null,
        country || 'France',
        legal_structure || null,
        req.body.siret || null,
        req.body.tva_intra || null,
        website || null,
        activity_sector || null,
        service_types ? JSON.stringify(service_types) : null,
        notes || null,
        req.body.location_id || null,
        is_active !== undefined ? is_active : 1,
        req.user.id,
        req.params.id,
      );

      addToHistory('prestataire', req.params.id, 'updated', req.body, req.user.id, req.user.name);
      const updated = db.prepare('SELECT * FROM prestataires WHERE id = ?').get(req.params.id);
      res.json(updated);
    } catch (error) {
      if (error.message?.includes('UNIQUE constraint failed: prestataires.code_libre')) {
        return res.status(409).json({ success: false, error: 'Ce code libre existe déjà' });
      }
      logger.error('Annuaire prestataire update:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.delete('/api/annuaire/prestataires/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const existing = db.prepare('SELECT id FROM prestataires WHERE id = ?').get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Prestataire non trouvé' });

      const contactCount = db
        .prepare('SELECT COUNT(*) as c FROM annuaire_contacts WHERE prestataire_id = ?')
        .get(req.params.id);
      if (contactCount.c > 0) {
        db.prepare(
          'UPDATE prestataires SET is_active = 0, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(req.user.id, req.params.id);
      } else {
        db.prepare('DELETE FROM prestataires WHERE id = ?').run(req.params.id);
      }
      addToHistory('prestataire', req.params.id, 'deleted', null, req.user.id, req.user.name);
      res.json({ success: true });
    } catch (error) {
      logger.error('Annuaire prestataire delete:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
