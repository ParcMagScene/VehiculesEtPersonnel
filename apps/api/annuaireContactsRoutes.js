// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Routes contacts (GET/POST/PUT/DELETE
// /api/annuaire/contacts). Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireAnnuaireWrite } from './middleware/authorize.js';
import { contactSchema, validate, validateParams } from './schemas/imports.js';
import { numericIdSchema } from './schemas/paramsSchema.js';

function syncPrimaryContactEntityLinks(
  contactId,
  { client_id, supplier_id, prestataire_id },
  userId,
) {
  const rows = [
    ['client', client_id || null],
    ['supplier', supplier_id || null],
    ['prestataire', prestataire_id || null],
  ];

  for (const [entityType, entityId] of rows) {
    // Remplacer le lien "primaire" de ce type par la valeur courante (sans toucher les liens auto).
    db.prepare(
      `DELETE FROM annuaire_contact_entity_links
       WHERE contact_id = ? AND entity_type = ? AND source IN ('legacy_column', 'manual_primary')`,
    ).run(contactId, entityType);

    if (!entityId) continue;
    db.prepare(
      `INSERT OR IGNORE INTO annuaire_contact_entity_links
       (contact_id, entity_type, entity_id, confidence, source, created_by, modified_by)
       VALUES (?, ?, ?, 1.0, 'manual_primary', ?, ?)`,
    ).run(contactId, entityType, entityId, userId || null, userId || null);
  }
}

// ═══════════════════════════════════════════════════════════════
// CONTACTS
// ═══════════════════════════════════════════════════════════════
export function setupAnnuaireContactsRoutes(app, authenticateToken, requireAdmin) {
  app.get('/api/annuaire/contacts', authenticateToken, (req, res) => {
    try {
      const { search, client_id, supplier_id, prestataire_id, page = 1, limit = 50 } = req.query;
      const conditions = [];
      const params = [];

      if (search) {
        conditions.push(
          '(c.last_name LIKE ? OR c.first_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.job_title LIKE ?)',
        );
        for (let i = 0; i < 5; i++) params.push(`%${search}%`);
      }
      if (client_id) {
        conditions.push('c.client_id = ?');
        params.push(client_id);
      }
      if (supplier_id) {
        conditions.push('c.supplier_id = ?');
        params.push(supplier_id);
      }
      if (prestataire_id) {
        conditions.push('c.prestataire_id = ?');
        params.push(prestataire_id);
      }

      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      const offset = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);

      const countRow = db
        .prepare(`SELECT COUNT(*) as total FROM annuaire_contacts c${where}`)
        .get(...params);
      const rows = db
        .prepare(
          `
        SELECT c.*,
          COALESCE(cl.name, '') as client_name,
          COALESCE(s.name, '') as supplier_name,
          COALESCE(p.name, '') as prestataire_name
        FROM annuaire_contacts c
        LEFT JOIN clients cl ON c.client_id = cl.id
        LEFT JOIN suppliers s ON c.supplier_id = s.id
        LEFT JOIN prestataires p ON c.prestataire_id = p.id
        ${where}
        ORDER BY c.last_name ASC, c.first_name ASC
        LIMIT ? OFFSET ?
      `,
        )
        .all(...params, parseInt(limit), offset);

      res.json({
        data: rows,
        total: countRow.total,
        page: Math.floor(offset / parseInt(limit)) + 1,
        limit: parseInt(limit),
      });
    } catch (error) {
      logger.error('Annuaire contacts GET:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.post(
    '/api/annuaire/contacts',
    authenticateToken,
    requireAnnuaireWrite,
    validate(contactSchema),
    (req, res) => {
      try {
        const {
          client_id,
          supplier_id,
          prestataire_id,
          first_name,
          last_name,
          job_title,
          category,
          email,
          phone,
          phone2,
          is_primary,
          notes,
        } = req.body;
        if (!last_name) return res.status(400).json({ success: false, error: 'Le nom est requis' });

        const result = db
          .prepare(
            `
        INSERT INTO annuaire_contacts (client_id, supplier_id, prestataire_id, first_name, last_name,
          job_title, category, email, phone, phone2, is_primary, notes, is_active, created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `,
          )
          .run(
            client_id || null,
            supplier_id || null,
            prestataire_id || null,
            first_name || null,
            last_name,
            job_title || null,
            category || null,
            email || null,
            phone || null,
            phone2 || null,
            is_primary ? 1 : 0,
            notes || null,
            req.user.id,
            req.user.id,
          );

        const created = db
          .prepare('SELECT * FROM annuaire_contacts WHERE id = ?')
          .get(result.lastInsertRowid);

        syncPrimaryContactEntityLinks(
          result.lastInsertRowid,
          {
            client_id: client_id || null,
            supplier_id: supplier_id || null,
            prestataire_id: prestataire_id || null,
          },
          req.user.id,
        );

        res.status(201).json(created);
      } catch (error) {
        logger.error('Annuaire contact create:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  app.put('/api/annuaire/contacts/:id', authenticateToken, requireAnnuaireWrite, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const existing = db
        .prepare('SELECT id FROM annuaire_contacts WHERE id = ?')
        .get(req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Contact non trouvé' });

      const {
        client_id,
        supplier_id,
        prestataire_id,
        first_name,
        last_name,
        job_title,
        category,
        email,
        phone,
        phone2,
        is_primary,
        notes,
        is_active,
      } = req.body;

      db.prepare(
        `
        UPDATE annuaire_contacts SET client_id = ?, supplier_id = ?, prestataire_id = ?,
          first_name = ?, last_name = ?, job_title = ?, category = ?,
          email = ?, phone = ?, phone2 = ?, is_primary = ?, notes = ?, is_active = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        client_id || null,
        supplier_id || null,
        prestataire_id || null,
        first_name || null,
        last_name,
        job_title || null,
        category || null,
        email || null,
        phone || null,
        phone2 || null,
        is_primary ? 1 : 0,
        notes || null,
        is_active !== undefined ? is_active : 1,
        req.user.id,
        req.params.id,
      );

      syncPrimaryContactEntityLinks(
        Number(req.params.id),
        {
          client_id: client_id || null,
          supplier_id: supplier_id || null,
          prestataire_id: prestataire_id || null,
        },
        req.user.id,
      );

      const updated = db.prepare('SELECT * FROM annuaire_contacts WHERE id = ?').get(req.params.id);
      res.json(updated);
    } catch (error) {
      logger.error('Annuaire contact update:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.delete(
    '/api/annuaire/contacts/:id',
    authenticateToken,
    requireAdmin,
    validateParams(numericIdSchema),
    (req, res) => {
      try {
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const result = db.prepare('DELETE FROM annuaire_contacts WHERE id = ?').run(req.params.id);
        if (result.changes === 0)
          return res.status(404).json({ success: false, error: 'Contact non trouvé' });
        res.json({ success: true });
      } catch (error) {
        logger.error('Annuaire contact delete:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );
}
