// ═══════════════════════════════════════════════════════════════
// Module Affaires — Opérations, compteurs et détail mobile
// Extrait de affairesRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { getAffaireOperations } from './affaireRouteHelpers.js';
import { invalidateEntity, listCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { ensureAffaireOperationsFromBLImports } from './services/affaires/operations.js';
import { getBlLocation } from './services/planning/taskLocations.js';

export function setupAffaireOperationsRoutes(app, authenticateToken) {
  // ─── Opérations de planification rattachées à une affaire ───
  app.get('/api/affaires/:id/operations', authenticateToken, (req, res) => {
    try {
      const affaireId = Number(req.params.id);
      if (!Number.isSafeInteger(affaireId) || affaireId <= 0) {
        return res.status(400).json({ success: false, error: "Identifiant d'affaire invalide" });
      }
      res.json(getAffaireOperations(affaireId));
    } catch (error) {
      logger.error('GET /api/affaires/:id/operations error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  app.post(
    '/api/affaires/:id/operations/from-bls',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const affaireId = Number(req.params.id);
        if (!Number.isSafeInteger(affaireId) || affaireId <= 0) {
          return res.status(400).json({ success: false, error: "Identifiant d'affaire invalide" });
        }

        const result = ensureAffaireOperationsFromBLImports(db, affaireId);
        if (!result) return res.status(404).json({ success: false, error: 'Affaire introuvable' });
        if (result.createdCount > 0) {
          invalidateEntity('affaires');
          listCache.invalidatePattern(/^planning-affaires/);
        }
        res.json(getAffaireOperations(affaireId));
      } catch (error) {
        logger.error('POST /api/affaires/:id/operations/from-bls error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.post('/api/affaires/:id/operations', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const affaireId = Number(req.params.id);
      const affaire = Number.isSafeInteger(affaireId)
        ? db.prepare('SELECT id, numero_affaire FROM affaires WHERE id = ?').get(affaireId)
        : null;
      if (!affaire) return res.status(404).json({ success: false, error: 'Affaire introuvable' });

      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      if (!name || name.length > 160) {
        return res
          .status(400)
          .json({ success: false, error: "Le nom de l'opération est requis (160 caractères max)" });
      }
      const blImportId = req.body?.blImportId || req.body?.bl_import_id || null;
      if (blImportId) {
        const linkedBl = db
          .prepare(
            `SELECT id FROM bl_imports
             WHERE id = ? AND (affaire_id = ? OR affaire_ref_id = ?)`,
          )
          .get(String(blImportId), affaire.numero_affaire, affaire.id);
        if (!linkedBl) {
          return res
            .status(400)
            .json({ success: false, error: "Le BL n'appartient pas à cette affaire" });
        }
      }
      const result = db
        .prepare('INSERT INTO affaire_operations (affaire_id, bl_import_id, name) VALUES (?, ?, ?)')
        .run(affaire.id, blImportId ? String(blImportId) : null, name);
      invalidateEntity('affaires');
      listCache.invalidatePattern(/^planning-affaires/);
      const operation = db
        .prepare(
          `SELECT o.*, b.filename AS bl_filename, b.parsed_data AS bl_parsed_data
           FROM affaire_operations o LEFT JOIN bl_imports b ON b.id = o.bl_import_id
           WHERE o.id = ?`,
        )
        .get(result.lastInsertRowid);
      const { bl_parsed_data, ...operationData } = operation;
      res.status(201).json({
        ...operationData,
        bl_location: getBlLocation(bl_parsed_data),
      });
    } catch (error) {
      logger.error('POST /api/affaires/:id/operations error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  app.put(
    '/api/affaires/:id/operations/:operationId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const affaireId = Number(req.params.id);
        const operationId = Number(req.params.operationId);
        const affaire = Number.isSafeInteger(affaireId)
          ? db.prepare('SELECT numero_affaire FROM affaires WHERE id = ?').get(affaireId)
          : null;
        if (!affaire) return res.status(404).json({ success: false, error: 'Affaire introuvable' });
        const operation = db
          .prepare('SELECT id FROM affaire_operations WHERE id = ? AND affaire_id = ?')
          .get(operationId, affaireId);
        if (!operation)
          return res.status(404).json({ success: false, error: 'Opération introuvable' });
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name || name.length > 160) {
          return res.status(400).json({
            success: false,
            error: "Le nom de l'opération est requis (160 caractères max)",
          });
        }
        const blImportId = req.body?.blImportId || req.body?.bl_import_id || null;
        if (blImportId) {
          const linkedBl = db
            .prepare(
              `SELECT id FROM bl_imports
             WHERE id = ? AND (affaire_id = ? OR affaire_ref_id = ?)`,
            )
            .get(String(blImportId), affaire.numero_affaire, affaireId);
          if (!linkedBl) {
            return res
              .status(400)
              .json({ success: false, error: "Le BL n'appartient pas à cette affaire" });
          }
        }
        db.prepare(
          `UPDATE affaire_operations
         SET name = ?, bl_import_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND affaire_id = ?`,
        ).run(name, blImportId ? String(blImportId) : null, operationId, affaireId);
        const updated = db
          .prepare(
            `SELECT o.*, b.filename AS bl_filename, b.parsed_data AS bl_parsed_data
           FROM affaire_operations o LEFT JOIN bl_imports b ON b.id = o.bl_import_id
           WHERE o.id = ?`,
          )
          .get(operationId);
        invalidateEntity('affaires');
        listCache.invalidatePattern(/^planning-affaires/);
        const { bl_parsed_data, ...operationData } = updated;
        res.json({
          ...operationData,
          bl_location: getBlLocation(bl_parsed_data),
        });
      } catch (error) {
        logger.error('PUT /api/affaires/:id/operations/:operationId error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.delete(
    '/api/affaires/:id/operations/:operationId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const result = db
          .prepare('DELETE FROM affaire_operations WHERE id = ? AND affaire_id = ?')
          .run(Number(req.params.operationId), Number(req.params.id));
        if (!result.changes)
          return res.status(404).json({ success: false, error: 'Opération introuvable' });
        invalidateEntity('affaires');
        invalidateEntity('reservations');
        listCache.invalidatePattern(/^planning-affaires/);
        res.json({ success: true });
      } catch (error) {
        logger.error('DELETE /api/affaires/:id/operations/:operationId error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // GET /api/affaires/personnel-counts — Compter le personnel affecté par affaire (toutes les affaires)
  app.get('/api/affaires/personnel-counts', authenticateToken, (req, res) => {
    try {
      const rows = db
        .prepare(
          `
      SELECT UPPER(m.affaire) as affaire, COUNT(DISTINCT ma.person_id) as count
      FROM missions m
      JOIN mission_assignments ma ON ma.mission_id = m.id
      WHERE m.affaire IS NOT NULL AND m.affaire != ''
      GROUP BY UPPER(m.affaire)
    `,
        )
        .all();
      const counts = {};
      for (const r of rows) {
        counts[r.affaire] = r.count;
      }
      res.json(counts);
    } catch (error) {
      logger.error('Erreur GET /api/affaires/personnel-counts:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/affaires/task-counts — Tâches groupées par affaire
  // [PERF] Remplace api.getTasks() sans filtre côté front (~907 Ko) par un payload
  // réduit aux 4 champs utiles à la colonne « Tâches » du panneau Affaires.
  app.get('/api/affaires/task-counts', authenticateToken, (req, res) => {
    try {
      const rows = db
        .prepare(
          `
      SELECT UPPER(TRIM(affaire_num)) AS affaire, section, title, status
      FROM task_assignments
      WHERE deleted_at IS NULL
        AND affaire_num IS NOT NULL
        AND TRIM(affaire_num) <> ''
      ORDER BY affaire_num, date, time
    `,
        )
        .all();

      const tasksByAffaire = {};
      for (const row of rows) {
        if (!tasksByAffaire[row.affaire]) tasksByAffaire[row.affaire] = [];
        tasksByAffaire[row.affaire].push({
          section: row.section,
          title: row.title || '',
          status: row.status,
        });
      }
      res.json(tasksByAffaire);
    } catch (error) {
      logger.error('Erreur GET /api/affaires/task-counts:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/affaires/mobile/:numero/detail — Détail agrégé pour mobile (réduit le fan-out)
  app.get('/api/affaires/mobile/:numero/detail', authenticateToken, (req, res) => {
    try {
      const numeroAffaire = String(req.params.numero || '')
        .trim()
        .toUpperCase();

      if (!numeroAffaire) {
        return res.status(400).json({ success: false, error: "Numéro d'affaire requis" });
      }

      const affaire = db
        .prepare(
          `
      SELECT id, numero_affaire, nom, type, client, interlocuteur, tel, fax,
             date_debut, date_fin, devis, adresse_livraison, titre, description,
             google_event_id, event_name, status
      FROM affaires
      WHERE UPPER(numero_affaire) = ?
      LIMIT 1
    `,
        )
        .get(numeroAffaire);

      if (!affaire) {
        return res.status(404).json({ success: false, error: 'Affaire non trouvée' });
      }

      const mapAffaire = (row) => ({
        id: row.id,
        numeroAffaire: row.numero_affaire,
        nom: row.nom || '',
        type: row.type,
        status: row.status || 'brouillon',
        client: row.client || '',
        interlocuteur: row.interlocuteur || '',
        tel: row.tel || '',
        fax: row.fax || '',
        dateDebut: row.date_debut,
        dateFin: row.date_fin,
        devis: row.devis || '',
        adresseLivraison: row.adresse_livraison || '',
        titre: row.titre || '',
        description: row.description || '',
        googleEventId: row.google_event_id || '',
        eventName: row.event_name || '',
      });

      const children = db
        .prepare(
          `
      SELECT a.*
      FROM affaire_links al
      JOIN affaires a ON a.id = al.child_affaire_id
      WHERE al.parent_affaire_id = ?
      ORDER BY a.date_debut
    `,
        )
        .all(affaire.id)
        .map(mapAffaire);

      const parents = db
        .prepare(
          `
      SELECT a.*
      FROM affaire_links al
      JOIN affaires a ON a.id = al.parent_affaire_id
      WHERE al.child_affaire_id = ?
      ORDER BY a.date_debut
    `,
        )
        .all(affaire.id)
        .map(mapAffaire);

      const reservations = db
        .prepare(
          `
      SELECT r.id,
             r.vehicle_id as vehicleId,
             r.start_date as startDate,
             r.end_date as endDate,
             r.status,
             v.name as vehicleName
      FROM reservations r
      LEFT JOIN vehicles v ON r.vehicle_id = v.id
      WHERE r.affaire = ?
      ORDER BY r.start_date ASC
      LIMIT 300
    `,
        )
        .all(numeroAffaire);

      const tasks = db
        .prepare(
          `
      SELECT ta.id, ta.title, ta.status, ta.section, ta.notes,
             ta.date as date,
             TRIM(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')) as assignee
      FROM task_assignments ta
      LEFT JOIN persons p ON ta.person_id = p.id
      WHERE ta.affaire_num = ? AND ta.deleted_at IS NULL
      ORDER BY ta.date ASC
      LIMIT 400
    `,
        )
        .all(numeroAffaire);

      const personnel = db
        .prepare(
          `
      SELECT DISTINCT p.id,
             TRIM(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')) as name,
             COALESCE(ma.position, p.type, '') as role
      FROM missions m
      JOIN mission_assignments ma ON ma.mission_id = m.id
      JOIN persons p ON p.id = ma.person_id
      WHERE UPPER(m.affaire) = ?
      ORDER BY p.last_name, p.first_name
    `,
        )
        .all(numeroAffaire);

      const personnelCount =
        db
          .prepare(
            `
      SELECT COUNT(DISTINCT person_id) as c FROM (
        SELECT ma.person_id
        FROM missions m
        JOIN mission_assignments ma ON ma.mission_id = m.id
        WHERE UPPER(m.affaire) = ?
        UNION
        SELECT ma.person_id
        FROM reservations r
        JOIN missions m ON m.reservation_id = r.id
        JOIN mission_assignments ma ON ma.mission_id = m.id
        WHERE UPPER(r.affaire) = ?
      )
    `,
          )
          .get(numeroAffaire, numeroAffaire)?.c || personnel.length;

      res.json({
        affaire: mapAffaire(affaire),
        links: {
          children,
          parents,
          total: children.length + parents.length,
        },
        reservations,
        tasks,
        personnel,
        personnelCount,
      });
    } catch (error) {
      logger.error('Erreur GET /api/affaires/mobile/:numero/detail:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
