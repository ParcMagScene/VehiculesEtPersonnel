// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Routes fournisseurs (GET/POST/PUT/DELETE
// /api/annuaire/suppliers). Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { buildSearchQuery, sanitizeEntityBody } from './annuaireHelpers.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireAnnuaireWrite } from './middleware/authorize.js';
import { supplierSchema, validate, validateParams } from './schemas/imports.js';
import { numericIdSchema } from './schemas/paramsSchema.js';

// ═══════════════════════════════════════════════════════════════
// FOURNISSEURS (enrichi)
// ═══════════════════════════════════════════════════════════════
export function setupAnnuaireSuppliersRoutes(app, authenticateToken, requireAdmin) {
  app.get('/api/annuaire/suppliers', authenticateToken, (req, res) => {
    try {
      const searchFields = [
        'name',
        'code_libre',
        'contact_name',
        'email',
        'phone',
        'city',
        'postal_code',
      ];
      const { where, params, sortCol, sortOrder, limit, offset } = buildSearchQuery(
        'suppliers',
        searchFields,
        req,
      );

      const countRow = db.prepare(`SELECT COUNT(*) as total FROM suppliers${where}`).get(...params);
      const rows = db
        .prepare(
          `SELECT s.*,
          (SELECT COUNT(*) FROM orders WHERE supplier_id = s.id) as order_count,
          (SELECT COUNT(*) FROM annuaire_contacts WHERE supplier_id = s.id) as contact_count
         FROM suppliers s${where} ORDER BY ${sortCol} ${sortOrder} LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset);

      res.json({ data: rows, total: countRow.total, page: Math.floor(offset / limit) + 1, limit });
    } catch (error) {
      logger.error('Annuaire suppliers GET:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.get('/api/annuaire/suppliers/:id', authenticateToken, (req, res) => {
    try {
      const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
      if (!supplier)
        return res.status(404).json({ success: false, error: 'Fournisseur non trouvé' });
      supplier.contacts = db
        .prepare(
          'SELECT * FROM annuaire_contacts WHERE supplier_id = ? ORDER BY is_primary DESC, last_name ASC',
        )
        .all(req.params.id);
      supplier.orders = db
        .prepare(
          'SELECT id, reference, status, order_date, total_ttc FROM orders WHERE supplier_id = ? ORDER BY order_date DESC LIMIT 10',
        )
        .all(req.params.id);
      res.json(supplier);
    } catch (error) {
      logger.error('Annuaire supplier detail:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.post(
    '/api/annuaire/suppliers',
    authenticateToken,
    requireAnnuaireWrite,
    validate(supplierSchema),
    (req, res) => {
      try {
        const {
          name,
          code_libre,
          contact_name,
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
        INSERT INTO suppliers (name, code_libre, contact_name, email, phone, phone2, address, postal_code, city, country,
          type, legal_structure, siret, tva_intra, website, activity_sector, service_types, notes,
          location_id, is_active, created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `,
          )
          .run(
            name,
            code_libre || null,
            contact_name || null,
            email || null,
            req.body.phone || null,
            req.body.phone2 || null,
            address || null,
            postal_code || null,
            city || null,
            country || 'France',
            type || 'fournisseur',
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
          'supplier',
          result.lastInsertRowid,
          'created',
          req.body,
          req.user.id,
          req.user.name,
        );
        const created = db
          .prepare('SELECT * FROM suppliers WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json(created);
      } catch (error) {
        if (error.message?.includes('UNIQUE constraint failed: suppliers.code_libre')) {
          return res.status(409).json({ success: false, error: 'Ce code libre existe déjà' });
        }
        logger.error('Annuaire supplier create:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  app.put(
    '/api/annuaire/suppliers/:id',
    authenticateToken,
    requireAnnuaireWrite,
    validateParams(numericIdSchema),
    validate(supplierSchema),
    (req, res) => {
      try {
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const existing = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Fournisseur non trouvé' });

        const {
          name,
          code_libre,
          contact_name,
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
        UPDATE suppliers SET name = ?, code_libre = ?, contact_name = ?, email = ?, phone = ?, phone2 = ?,
          address = ?, postal_code = ?, city = ?, country = ?,
          type = ?, legal_structure = ?, siret = ?, tva_intra = ?, website = ?,
          activity_sector = ?, service_types = ?, notes = ?, location_id = ?, is_active = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
        ).run(
          name,
          code_libre || null,
          contact_name || null,
          email || null,
          req.body.phone || null,
          req.body.phone2 || null,
          address || null,
          postal_code || null,
          city || null,
          country || 'France',
          type || 'fournisseur',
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

        addToHistory('supplier', req.params.id, 'updated', req.body, req.user.id, req.user.name);
        const updated = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
        res.json(updated);
      } catch (error) {
        if (error.message?.includes('UNIQUE constraint failed: suppliers.code_libre')) {
          return res.status(409).json({ success: false, error: 'Ce code libre existe déjà' });
        }
        logger.error('Annuaire supplier update:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  app.delete(
    '/api/annuaire/suppliers/:id',
    authenticateToken,
    requireAdmin,
    validateParams(numericIdSchema),
    (req, res) => {
      try {
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const existing = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Fournisseur non trouvé' });

        const orderCount = db
          .prepare('SELECT COUNT(*) as c FROM orders WHERE supplier_id = ?')
          .get(req.params.id);
        const contactCount = db
          .prepare('SELECT COUNT(*) as c FROM annuaire_contacts WHERE supplier_id = ?')
          .get(req.params.id);
        if (orderCount.c > 0 || contactCount.c > 0) {
          db.prepare(
            'UPDATE suppliers SET is_active = 0, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
          ).run(req.user.id, req.params.id);
        } else {
          db.prepare('DELETE FROM suppliers WHERE id = ?').run(req.params.id);
        }
        addToHistory('supplier', req.params.id, 'deleted', null, req.user.id, req.user.name);
        res.json({ success: true });
      } catch (error) {
        logger.error('Annuaire supplier delete:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );
}
