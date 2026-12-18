// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Routes clients (GET/POST/PUT/DELETE
// /api/annuaire/clients). Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { buildSearchQuery, sanitizeEntityBody } from './annuaireHelpers.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireAnnuaireWrite } from './middleware/authorize.js';
import { clientSchema, validate, validateParams } from './schemas/imports.js';
import { numericIdSchema } from './schemas/paramsSchema.js';

// ═══════════════════════════════════════════════════════════════
// CLIENTS (enrichi)
// ═══════════════════════════════════════════════════════════════
export function setupAnnuaireClientsRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/annuaire/clients — Liste paginée avec recherche
  app.get('/api/annuaire/clients', authenticateToken, (req, res) => {
    try {
      const searchFields = ['name', 'code_libre', 'email', 'phone', 'city', 'postal_code', 'siret'];
      const { where, params, sortCol, sortOrder, limit, offset } = buildSearchQuery(
        'clients',
        searchFields,
        req,
      );

      const countRow = db.prepare(`SELECT COUNT(*) as total FROM clients${where}`).get(...params);
      const rows = db
        .prepare(
          `SELECT c.*, 
          (SELECT COUNT(*) FROM annuaire_contacts WHERE client_id = c.id) as contact_count
         FROM clients c${where} ORDER BY ${sortCol} ${sortOrder} LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset);

      res.json({ data: rows, total: countRow.total, page: Math.floor(offset / limit) + 1, limit });
    } catch (error) {
      logger.error('Annuaire clients GET:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/annuaire/clients/:id — Détail
  app.get('/api/annuaire/clients/:id', authenticateToken, (req, res) => {
    try {
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.id);
      if (!client) return res.status(404).json({ success: false, error: 'Client non trouvé' });
      client.contacts = db
        .prepare(
          'SELECT * FROM annuaire_contacts WHERE client_id = ? ORDER BY is_primary DESC, last_name ASC',
        )
        .all(req.params.id);
      res.json(client);
    } catch (error) {
      logger.error('Annuaire client detail:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/annuaire/clients — Créer
  app.post(
    '/api/annuaire/clients',
    authenticateToken,
    requireAnnuaireWrite,
    validate(clientSchema),
    (req, res) => {
      try {
        const {
          name,
          code_libre,
          email,
          address,
          postal_code,
          city,
          country,
          type,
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
        INSERT INTO clients (name, code_libre, email, phone, phone2, address, postal_code, city, country,
          type, legal_structure, siret, tva_intra, website, activity_sector, service_types, notes, 
          location_id, is_active, created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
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
            type || 'client',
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
          'client',
          result.lastInsertRowid,
          'created',
          req.body,
          req.user.id,
          req.user.name,
        );
        const created = db
          .prepare('SELECT * FROM clients WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json(created);
      } catch (error) {
        if (error.message?.includes('UNIQUE constraint failed: clients.code_libre')) {
          return res.status(409).json({ success: false, error: 'Ce code libre existe déjà' });
        }
        logger.error('Annuaire client create:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/annuaire/clients/:id — Modifier
  app.put(
    '/api/annuaire/clients/:id',
    authenticateToken,
    requireAnnuaireWrite,
    validateParams(numericIdSchema),
    validate(clientSchema),
    (req, res) => {
      try {
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const existing = db.prepare('SELECT id FROM clients WHERE id = ?').get(req.params.id);
        if (!existing) return res.status(404).json({ success: false, error: 'Client non trouvé' });

        const {
          name,
          code_libre,
          email,
          address,
          postal_code,
          city,
          country,
          type,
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
        UPDATE clients SET name = ?, code_libre = ?, email = ?, phone = ?, phone2 = ?,
          address = ?, postal_code = ?, city = ?, country = ?,
          type = ?, legal_structure = ?, siret = ?, tva_intra = ?, website = ?,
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
          type || 'client',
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

        addToHistory('client', req.params.id, 'updated', req.body, req.user.id, req.user.name);
        const updated = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.id);
        res.json(updated);
      } catch (error) {
        if (error.message?.includes('UNIQUE constraint failed: clients.code_libre')) {
          return res.status(409).json({ success: false, error: 'Ce code libre existe déjà' });
        }
        logger.error('Annuaire client update:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/annuaire/clients/:id
  app.delete(
    '/api/annuaire/clients/:id',
    authenticateToken,
    requireAdmin,
    validateParams(numericIdSchema),
    (req, res) => {
      try {
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const existing = db.prepare('SELECT id FROM clients WHERE id = ?').get(req.params.id);
        if (!existing) return res.status(404).json({ success: false, error: 'Client non trouvé' });

        // Check for linked contacts
        const contactCount = db
          .prepare('SELECT COUNT(*) as c FROM annuaire_contacts WHERE client_id = ?')
          .get(req.params.id);
        if (contactCount.c > 0) {
          // Soft delete
          db.prepare(
            'UPDATE clients SET is_active = 0, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
          ).run(req.user.id, req.params.id);
        } else {
          db.prepare('DELETE FROM clients WHERE id = ?').run(req.params.id);
        }
        addToHistory('client', req.params.id, 'deleted', null, req.user.id, req.user.name);
        res.json({ success: true });
      } catch (error) {
        logger.error('Annuaire client delete:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );
}
