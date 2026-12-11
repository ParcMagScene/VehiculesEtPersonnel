import {
  AFFAIRE_STATUSES,
  getAvailableTransitions,
  isValidTransition,
  STEP_TEMPLATES,
  validateTransition,
} from './affaireWorkflow.js';
import { cacheMiddleware, invalidateEntity, listCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { affaireSchema, validate, validateParams } from './schemas/imports.js';
import { numericIdSchema } from './schemas/paramsSchema.js';
import { ensureAffaireOperationsFromBLImports } from './services/affaires/operations.js';
import { renameAffaireNumber } from './services/planning/affaireRename.js';
import { syncAffaireTasksAfterUpdate } from './services/planning/affaireTaskSync.js';
import { getBlLocation } from './services/planning/taskLocations.js';

// Mapping affaire.type → section des tâches de préparation associées.
// Quand le type d'une affaire change, les tâches en `prep_*` liées
// (via task_assignments.affaire_num) sont resynchronisées.
const AFFAIRE_TYPE_TO_PREP_SECTION = {
  Prestation: 'prep_prestations',
  Location: 'prep_locations',
  Vente: 'prep_ventes',
  Installation: 'prep_installations',
  Tournée: 'prep_tournees',
};
const PREP_SECTIONS = Object.values(AFFAIRE_TYPE_TO_PREP_SECTION);

function getAffaireOperations(affaireId) {
  return db
    .prepare(
      `SELECT o.*, b.filename AS bl_filename, b.parsed_data AS bl_parsed_data
       FROM affaire_operations o
       LEFT JOIN bl_imports b ON b.id = o.bl_import_id
       WHERE o.affaire_id = ?
       ORDER BY o.id`,
    )
    .all(affaireId)
    .map(({ bl_parsed_data, ...operation }) => ({
      ...operation,
      bl_location: getBlLocation(bl_parsed_data),
    }));
}

/**
 * Resynchronise la `section` des tâches de préparation liées à une affaire
 * quand son `type` change. Ne touche QUE les tâches dont la section est
 * déjà une section de préparation (prep_*) — les autres sections
 * (chargement, courses, montage…) restent inchangées.
 *
 * @param {string} numeroAffaire - Numéro d'affaire (clé de jointure)
 * @param {string} newType - Nouveau type d'affaire
 * @param {number} userId - ID utilisateur pour l'audit (modified_by)
 * @returns {number} Nombre de tâches mises à jour
 */
function syncPrepTasksToAffaireType(numeroAffaire, newType, userId) {
  if (!numeroAffaire || !newType) return 0;
  const newSection = AFFAIRE_TYPE_TO_PREP_SECTION[newType];
  if (!newSection) return 0;
  const placeholders = PREP_SECTIONS.map(() => '?').join(',');
  const result = db
    .prepare(
      `UPDATE task_assignments
          SET section = ?, modified_by = ?, modified_at = datetime('now')
        WHERE affaire_num = ?
          AND section IN (${placeholders})
          AND section != ?
          AND deleted_at IS NULL`,
    )
    .run(newSection, userId, numeroAffaire, ...PREP_SECTIONS, newSection);
  return result.changes;
}

export function setupAffairesRoutes(app, authenticateToken, requireAdmin) {
  // ═══ Garde d'écriture ═══
  // Toutes les écritures du module portent `requireNotReadOnly` après
  // `authenticateToken` : un compte en lecture seule est refusé (403), les
  // autres profils sont inchangés. `DELETE /api/affaires/:id` reste, lui,
  // réservé aux administrateurs.
  //
  // Seule exception : `POST /api/affaires/:id/bp/annotate` n'écrit rien (il
  // agrège BP, réservations, personnel et tâches pour l'écran d'annotation).
  // Le garder ouvert évite de retirer cette consultation aux comptes lecture
  // seule sans rien protéger.

  // GET /api/affaires — Liste des affaires enrichies (DB + auto-détection depuis réservations) [PERF] Cache 30s
  app.get(
    '/api/affaires',
    authenticateToken,
    cacheMiddleware(listCache, () => 'affaires', 30_000),
    (req, res) => {
      try {
        // Pagination cursor-based optionnelle : ?cursor=<id>&limit=<n>
        // Sans paramètres → fallback compact (LIMIT 200) pour éviter un chargement massif
        const limit = req.query.limit ? Math.min(parseInt(req.query.limit, 10) || 200, 500) : 200;
        const cursor = req.query.cursor ? parseInt(req.query.cursor, 10) : null;

        // 1. Affaires explicitement enregistrées en DB
        let dbAffaires;
        const sql = cursor
          ? 'SELECT * FROM affaires WHERE id > ? ORDER BY id ASC LIMIT ?'
          : 'SELECT * FROM affaires ORDER BY date_debut DESC LIMIT ?';
        dbAffaires = cursor ? db.prepare(sql).all(cursor, limit) : db.prepare(sql).all(limit);

        // [PERF Phase 4] Compteurs en batch — 3 requêtes au lieu de 3×N
        const resCounts = {};
        db.prepare(
          `
      SELECT affaire, COUNT(*) as res_count, COUNT(DISTINCT vehicle_id) as veh_count
      FROM reservations WHERE affaire IS NOT NULL AND affaire != ''
      GROUP BY affaire
    `,
        )
          .all()
          .forEach((r) => {
            resCounts[r.affaire] = r;
          });

        const persCounts = {};
        db.prepare(
          `
      SELECT aff, COUNT(DISTINCT person_id) as pers_count FROM (
        SELECT UPPER(m.affaire) as aff, ma.person_id
        FROM missions m JOIN mission_assignments ma ON ma.mission_id = m.id
        WHERE m.affaire IS NOT NULL AND m.affaire != ''
        UNION
        SELECT UPPER(r.affaire) as aff, ma.person_id
        FROM reservations r
        JOIN missions m ON m.reservation_id = r.id
        JOIN mission_assignments ma ON ma.mission_id = m.id
        WHERE r.affaire IS NOT NULL AND r.affaire != ''
      ) GROUP BY aff
    `,
        )
          .all()
          .forEach((r) => {
            persCounts[r.aff] = r.pers_count;
          });

        // Comptage BL/BP importés par affaire
        const blCounts = {};
        db.prepare(
          `
      SELECT affaire_id, COUNT(*) as bl_count
      FROM bl_imports WHERE status != 'rejected'
      GROUP BY affaire_id
    `,
        )
          .all()
          .forEach((r) => {
            blCounts[r.affaire_id] = r.bl_count;
          });

        // Comptage commandes par affaire
        const orderCounts = {};
        db.prepare(
          `
      SELECT affaire_id, COUNT(*) as order_count
      FROM orders WHERE affaire_id IS NOT NULL AND affaire_id != ''
      GROUP BY affaire_id
    `,
        )
          .all()
          .forEach((r) => {
            orderCounts[r.affaire_id] = r.order_count;
          });

        const enriched = dbAffaires.map((a) => {
          const rc = resCounts[a.numero_affaire];
          return {
            id: a.id,
            numeroAffaire: a.numero_affaire,
            nom: a.nom || '',
            type: a.type,
            status: a.status || 'brouillon',
            client: a.client,
            interlocuteur: a.interlocuteur,
            tel: a.tel,
            fax: a.fax,
            dateDebut: a.date_debut,
            dateFin: a.date_fin,
            devis: a.devis,
            adresseLivraison: a.adresse_livraison,
            titre: a.titre,
            description: a.description,
            googleEventId: a.google_event_id,
            eventName: a.event_name,
            reservationCount: rc?.res_count || 0,
            vehicleCount: rc?.veh_count || 0,
            personnelCount: persCounts[a.numero_affaire?.toUpperCase()] || 0,
            blImportCount: blCounts[a.numero_affaire] || 0,
            orderCount: orderCounts[a.numero_affaire] || 0,
            createdBy: a.created_by,
            createdAt: a.created_at,
            modifiedBy: a.modified_by,
            modifiedAt: a.modified_at,
            source: 'db',
          };
        });

        // 2. Affaires auto-détectées depuis les réservations (celles qui n'ont pas d'entrée en DB)
        const knownNums = new Set(dbAffaires.map((a) => a.numero_affaire));
        const reservationAffaires = db
          .prepare(
            `
      SELECT affaire,
             MIN(start_date) as date_debut,
             MAX(end_date) as date_fin,
             GROUP_CONCAT(DISTINCT client_name) as clients,
             GROUP_CONCAT(DISTINCT prestation_name) as prestations,
             GROUP_CONCAT(DISTINCT google_event_id) as google_event_ids,
             COUNT(*) as reservation_count,
             COUNT(DISTINCT vehicle_id) as vehicle_count
      FROM reservations
      WHERE affaire IS NOT NULL AND affaire != ''
      GROUP BY affaire
    `,
          )
          .all();

        for (const ra of reservationAffaires) {
          if (knownNums.has(ra.affaire)) continue;
          const clientList = (ra.clients || '').split(',').filter((c) => c.trim());
          const client = clientList[0] || '';
          const prestationList = (ra.prestations || '').split(',').filter((p) => p.trim());
          const titre = prestationList[0] || '';

          enriched.push({
            id: null,
            numeroAffaire: ra.affaire,
            nom: '',
            type: 'Prestation',
            status: 'brouillon',
            client: client,
            interlocuteur: '',
            tel: '',
            fax: '',
            dateDebut: ra.date_debut,
            dateFin: ra.date_fin,
            devis: '',
            adresseLivraison: '',
            titre: titre,
            description: '',
            googleEventId: (ra.google_event_ids || '').split(',')[0] || '',
            eventName: titre,
            reservationCount: ra.reservation_count,
            vehicleCount: ra.vehicle_count,
            personnelCount: persCounts[ra.affaire?.toUpperCase()] || 0,
            blImportCount: blCounts[ra.affaire] || 0,
            orderCount: orderCounts[ra.affaire] || 0,
            createdBy: null,
            createdAt: null,
            modifiedBy: null,
            modifiedAt: null,
            source: 'auto',
          });
        }

        // Trier par date_debut DESC
        enriched.sort((a, b) => (b.dateDebut || '').localeCompare(a.dateDebut || ''));

        // Répondre avec métadonnées de pagination si cursor-based
        if (limit !== null) {
          const nextCursor =
            dbAffaires.length === limit ? (dbAffaires[dbAffaires.length - 1]?.id ?? null) : null;
          res.json({ data: enriched, nextCursor, total: enriched.length, hasMore: !!nextCursor });
        } else {
          res.json(enriched);
        }
      } catch (error) {
        logger.error('Erreur GET /api/affaires:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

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

  // POST /api/affaires — Créer ou mettre à jour une affaire (upsert par numero_affaire)
  app.post(
    '/api/affaires',
    authenticateToken,
    requireNotReadOnly,
    validate(affaireSchema),
    (req, res) => {
      try {
        const a = req.body;

        // Vérifier si l'affaire existe déjà (et récupérer son type actuel pour
        // détecter un changement et resynchroniser les tâches de préparation)
        const existing = db
          .prepare('SELECT * FROM affaires WHERE numero_affaire = ?')
          .get(a.numero_affaire);

        if (existing) {
          // Mise à jour
          db.prepare(
            `
        UPDATE affaires SET
          nom = ?, type = ?, client = ?, interlocuteur = ?, tel = ?, fax = ?,
          date_debut = ?, date_fin = ?, devis = ?, adresse_livraison = ?,
          titre = ?, description = ?, google_event_id = ?, event_name = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
        WHERE numero_affaire = ?
      `,
          ).run(
            a.nom || '',
            a.type || 'Prestation',
            a.client || '',
            a.interlocuteur || '',
            a.tel || '',
            a.fax || '',
            a.date_debut || '',
            a.date_fin || '',
            a.devis || '',
            a.adresse_livraison || '',
            a.titre || '',
            a.description || '',
            a.google_event_id || '',
            a.event_name || '',
            req.user.id,
            a.numero_affaire,
          );
          const updated = db
            .prepare('SELECT * FROM affaires WHERE numero_affaire = ?')
            .get(a.numero_affaire);
          // Si le type a changé, resynchroniser la section des tâches de préparation
          if (existing.type && updated.type && existing.type !== updated.type) {
            const changed = syncPrepTasksToAffaireType(
              updated.numero_affaire,
              updated.type,
              req.user.id,
            );
            if (changed > 0) {
              logger.info(
                `Affaire ${updated.numero_affaire}: type ${existing.type} -> ${updated.type}, ${changed} tâches de préparation resynchronisées`,
              );
            }
          }
          // Le client et le lieu de l'affaire vivent aussi sur ses tâches :
          // même propagation que dans PUT /api/affaires/:id.
          syncAffaireTasksAfterUpdate(db, {
            before: existing,
            after: updated,
            userId: req.user.id,
          });
          // [FIX prod 2026-07] Invalidation systématique après UPDATE, hors du
          // IF changement de type. Sans cela, une modification (type ou autre)
          // n'était pas reflétée par les GET /api/affaires suivants pendant
          // 30 s (TTL cache), donnant l'impression d'une mise à jour ignorée.
          invalidateEntity('affaires');
          listCache.invalidatePattern(/^planning-affaires/);
          res.json({ ...updated, id: updated.id });
        } else {
          // Création
          const result = db
            .prepare(
              `
        INSERT INTO affaires (numero_affaire, nom, type, client, interlocuteur, tel, fax,
          date_debut, date_fin, devis, adresse_livraison, titre, description,
          google_event_id, event_name, created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
            )
            .run(
              a.numero_affaire,
              a.nom || '',
              a.type || 'Prestation',
              a.client || '',
              a.interlocuteur || '',
              a.tel || '',
              a.fax || '',
              a.date_debut || '',
              a.date_fin || '',
              a.devis || '',
              a.adresse_livraison || '',
              a.titre || '',
              a.description || '',
              a.google_event_id || '',
              a.event_name || '',
              req.user.id,
              req.user.id,
            );
          const created = db
            .prepare('SELECT * FROM affaires WHERE id = ?')
            .get(result.lastInsertRowid);
          invalidateEntity('affaires');
          listCache.invalidatePattern(/^planning-affaires/);
          res.status(201).json(created);
        }
      } catch (error) {
        logger.error('Erreur POST /api/affaires:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/affaires/:id — Mettre à jour une affaire par ID
  app.put(
    '/api/affaires/:id',
    authenticateToken,
    requireNotReadOnly,
    validateParams(numericIdSchema),
    validate(affaireSchema),
    (req, res) => {
      try {
        const { id } = req.params;
        const a = req.body;

        // Lire l'état actuel pour détecter un changement de numéro ou de type.
        const before = db.prepare('SELECT * FROM affaires WHERE id = ?').get(id);

        // Tout se fait en une transaction : l'affaire, ses tâches et les copies
        // du numéro restent cohérentes, ou rien ne change.
        const write = db.transaction(() => {
          db.prepare(
            `
      UPDATE affaires SET
        numero_affaire = ?, nom = ?, type = ?, client = ?, interlocuteur = ?, tel = ?, fax = ?,
        date_debut = ?, date_fin = ?, devis = ?, adresse_livraison = ?,
        titre = ?, description = ?, google_event_id = ?, event_name = ?,
        modified_by = ?, modified_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
          ).run(
            a.numero_affaire || '',
            a.nom || '',
            a.type || 'Prestation',
            a.client || '',
            a.interlocuteur || '',
            a.tel || '',
            a.fax || '',
            a.date_debut || '',
            a.date_fin || '',
            a.devis || '',
            a.adresse_livraison || '',
            a.titre || '',
            a.description || '',
            a.google_event_id || '',
            a.event_name || '',
            req.user.id,
            id,
          );
          const row = db.prepare('SELECT * FROM affaires WHERE id = ?').get(id);
          if (!row) return null;

          // Le client et le lieu de l'affaire vivent aussi sur ses tâches :
          // on propage les changements (préparation, chargement, livraison…).
          syncAffaireTasksAfterUpdate(db, { before, after: row, userId: req.user.id });

          // Si le type a changé, resynchroniser la section des tâches de préparation.
          // On cible l'ancien numéro : le renommage se fait juste après.
          if (before && before.type && row.type && before.type !== row.type) {
            const changed = syncPrepTasksToAffaireType(
              before.numero_affaire,
              row.type,
              req.user.id,
            );
            if (changed > 0) {
              logger.info(
                `Affaire ${row.numero_affaire}: type ${before.type} -> ${row.type}, ${changed} tâches de préparation resynchronisées`,
              );
            }
          }

          // Le numéro est une clé métier recopiée en texte (tâches, réservations,
          // BL, commandes, devis, écrans, incidents) : on le réécrit partout.
          if (
            before &&
            (before.numero_affaire || '').trim().toUpperCase() !==
              (row.numero_affaire || '').trim().toUpperCase()
          ) {
            renameAffaireNumber(db, {
              oldNumber: before.numero_affaire,
              newNumber: row.numero_affaire,
            });
          }

          return row;
        });

        const updated = write();
        if (!updated) return res.status(404).json({ success: false, error: 'Affaire non trouvée' });

        invalidateEntity('affaires');
        listCache.invalidatePattern(/^planning-affaires/);
        res.json(updated);
      } catch (error) {
        // `numero_affaire` est UNIQUE : un doublon est une erreur de saisie.
        if (error?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
          return res.status(409).json({
            success: false,
            error: 'Ce numéro d’affaire est déjà utilisé par une autre affaire',
          });
        }
        logger.error('Erreur PUT /api/affaires:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/affaires/:id
  app.delete(
    '/api/affaires/:id',
    authenticateToken,
    validateParams(numericIdSchema),
    requireAdmin,
    (req, res) => {
      try {
        const { id } = req.params;
        const existing = db.prepare('SELECT id FROM affaires WHERE id = ?').get(id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Affaire non trouvée' });
        db.prepare('DELETE FROM affaires WHERE id = ?').run(id);
        invalidateEntity('affaires');
        listCache.invalidatePattern(/^planning-affaires/);
        res.json({ success: true });
      } catch (error) {
        logger.error('Erreur DELETE /api/affaires:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ═══ Liaisons entre affaires (Tournée ↔ affaires individuelles) ═══

  // GET /api/affaires/:id/links — Récupérer les affaires liées
  app.get('/api/affaires/:id/links', authenticateToken, (req, res) => {
    try {
      const { id } = req.params;
      // Affaires dont cette affaire est le parent
      const children = db
        .prepare(
          `
      SELECT a.*, al.id as link_id, 'child' as link_direction
      FROM affaire_links al
      JOIN affaires a ON a.id = al.child_affaire_id
      WHERE al.parent_affaire_id = ?
      ORDER BY a.date_debut
    `,
        )
        .all(id);
      // Affaires dont cette affaire est un enfant
      const parents = db
        .prepare(
          `
      SELECT a.*, al.id as link_id, 'parent' as link_direction
      FROM affaire_links al
      JOIN affaires a ON a.id = al.parent_affaire_id
      WHERE al.child_affaire_id = ?
      ORDER BY a.date_debut
    `,
        )
        .all(id);
      res.json({ children, parents, total: children.length + parents.length });
    } catch (error) {
      logger.error('Erreur GET /api/affaires/:id/links:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/affaires/:id/links — Lier une affaire à une autre
  app.post('/api/affaires/:id/links', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const parentId = parseInt(req.params.id);
      const { childAffaireId } = req.body;
      if (!childAffaireId)
        return res.status(400).json({ success: false, error: 'childAffaireId requis' });
      if (parentId === childAffaireId)
        return res
          .status(400)
          .json({ success: false, error: 'Impossible de lier une affaire à elle-même' });

      const parent = db
        .prepare('SELECT id, numero_affaire FROM affaires WHERE id = ?')
        .get(parentId);
      const child = db
        .prepare('SELECT id, numero_affaire FROM affaires WHERE id = ?')
        .get(childAffaireId);
      if (!parent)
        return res.status(404).json({ success: false, error: 'Affaire parent non trouvée' });
      if (!child)
        return res.status(404).json({ success: false, error: 'Affaire enfant non trouvée' });

      const existing = db
        .prepare(
          'SELECT id FROM affaire_links WHERE parent_affaire_id = ? AND child_affaire_id = ?',
        )
        .get(parentId, childAffaireId);
      if (existing)
        return res.json({ success: true, message: 'Lien déjà existant', linkId: existing.id });

      const result = db
        .prepare('INSERT INTO affaire_links (parent_affaire_id, child_affaire_id) VALUES (?, ?)')
        .run(parentId, childAffaireId);
      logger.info(`🔗 Affaire ${parent.numero_affaire} liée → ${child.numero_affaire}`);
      res.status(201).json({ success: true, linkId: result.lastInsertRowid });
    } catch (error) {
      logger.error('Erreur POST /api/affaires/:id/links:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/affaires/:id/links/:linkId — Supprimer un lien entre affaires
  app.delete(
    '/api/affaires/:id/links/:linkId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { linkId } = req.params;
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const result = db.prepare('DELETE FROM affaire_links WHERE id = ?').run(linkId);
        if (result.changes === 0)
          return res.status(404).json({ success: false, error: 'Lien d’affaire non trouvé' });
        res.json({ success: true });
      } catch (error) {
        logger.error('Erreur DELETE affaire link:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // POST /api/affaires/sync-google-events — Détection auto : lier/créer affaires depuis événements Google
  app.post(
    '/api/affaires/sync-google-events',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { events } = req.body;
        if (!Array.isArray(events) || events.length === 0) {
          return res.json({ created: 0, linked: 0, results: [] });
        }

        const results = [];
        const affaireRegex = /\baf\s*(\d{3,})\b/i;

        const findAffaire = db.prepare('SELECT * FROM affaires WHERE numero_affaire = ?');
        const findByGoogleEvent = db.prepare('SELECT * FROM affaires WHERE google_event_id = ?');
        const insertAffaire = db.prepare(`
      INSERT INTO affaires (numero_affaire, nom, type, client, titre, description,
        date_debut, date_fin, adresse_livraison, google_event_id, event_name,
        created_by, modified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
        const linkAffaire = db.prepare(`
      UPDATE affaires SET google_event_id = ?, event_name = ?,
        modified_by = ?, modified_at = CURRENT_TIMESTAMP
      WHERE numero_affaire = ? AND (google_event_id IS NULL OR google_event_id = '')
    `);

        let created = 0;
        let linked = 0;

        for (const evt of events) {
          const title = evt.summary || evt.title || '';
          const match = title.match(affaireRegex);
          if (!match) continue;

          const affaireNum = `AF${match[1]}`;
          const googleEventId = evt.id || '';
          if (!googleEventId) continue;

          // Vérifier si cet événement Google est déjà lié à une affaire
          const alreadyLinked = findByGoogleEvent.get(googleEventId);
          if (alreadyLinked) continue; // Déjà traité

          // Extraire les informations de l'événement
          const eventName = title;
          const dateStart = evt.start?.date || (evt.start?.dateTime || '').slice(0, 10) || '';
          const dateEnd = evt.end?.date || (evt.end?.dateTime || '').slice(0, 10) || '';
          const location = evt.location || '';
          const description = evt.description || '';

          // Vérifier si l'affaire existe dans la base
          const existing = findAffaire.get(affaireNum);

          if (existing) {
            // L'affaire existe → la lier à l'événement Google (si pas déjà liée)
            const changes = linkAffaire.run(googleEventId, eventName, req.user.id, affaireNum);
            if (changes.changes > 0) {
              linked++;
              results.push({ affaire: affaireNum, action: 'linked', googleEventId });
              logger.info(`🔗 Affaire ${affaireNum} liée à l'événement Google "${eventName}"`);
            }
          } else {
            // L'affaire n'existe pas → la créer
            // Tenter de détecter le type depuis le titre
            let type = 'Prestation';
            const titleLower = title.toLowerCase();
            if (/tourn[eé]e/i.test(titleLower)) type = 'Tournée';
            else if (titleLower.includes('location') || titleLower.includes('loc '))
              type = 'Location';
            else if (titleLower.includes('vente') || titleLower.includes('achat')) type = 'Vente';
            else if (titleLower.includes('install')) type = 'Installation';

            // Tenter d'extraire le client (texte après le N° d'affaire, avant un séparateur)
            let client = '';
            const afterAffaire = title.slice(match.index + match[0].length).trim();
            const clientMatch = afterAffaire.match(/^[\s\-–—:]+\s*(.+?)(?:\s*[-–—|/]|$)/);
            if (clientMatch) {
              client = clientMatch[1].trim();
            } else if (afterAffaire && afterAffaire.length > 0 && afterAffaire.length < 60) {
              client = afterAffaire.replace(/^[\s\-–—:]+/, '').trim();
            }

            insertAffaire.run(
              affaireNum,
              eventName || client || '',
              type,
              client,
              eventName,
              description,
              dateStart,
              dateEnd,
              location,
              googleEventId,
              eventName,
              req.user.id,
              req.user.id,
            );
            created++;
            results.push({ affaire: affaireNum, action: 'created', googleEventId, client, type });
            logger.info(
              `✨ Affaire ${affaireNum} créée automatiquement depuis l'événement Google "${eventName}"`,
            );
          }
        }

        res.json({ created, linked, results });
      } catch (error) {
        logger.error('Erreur POST /api/affaires/sync-google-events:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ═══ Phase 9 — Workflow affaires : statut, historique, templates, KPIs ═══

  // PATCH /api/affaires/:id/status — Transition de statut (machine à états)
  app.patch('/api/affaires/:id/status', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const { id } = req.params;
      const { status: toStatus, notes, force } = req.body;

      if (!toStatus) {
        return res.status(400).json({ success: false, error: 'Statut cible requis' });
      }

      const validValues = AFFAIRE_STATUSES.map((s) => s.value);
      if (!validValues.includes(toStatus)) {
        return res.status(400).json({ success: false, error: `Statut invalide: ${toStatus}` });
      }

      const affaire = db.prepare('SELECT * FROM affaires WHERE id = ?').get(id);
      if (!affaire) {
        return res.status(404).json({ success: false, error: 'Affaire non trouvée' });
      }

      const fromStatus = affaire.status || 'brouillon';

      // Vérifier la transition
      if (!isValidTransition(fromStatus, toStatus)) {
        return res.status(400).json({
          success: false,
          error: `Transition ${fromStatus} → ${toStatus} non autorisée`,
          allowed: getAvailableTransitions(fromStatus).map((t) => t.value),
        });
      }

      // Validation conditionnelle (sauf si force=true)
      if (!force) {
        const reservationCount =
          db
            .prepare("SELECT COUNT(*) as c FROM reservations WHERE affaire = ? AND affaire != ''")
            .get(affaire.numero_affaire)?.c || 0;

        const totalSteps =
          db
            .prepare(
              'SELECT COUNT(*) as c FROM task_assignments WHERE affaire_num = ? AND deleted_at IS NULL',
            )
            .get(affaire.numero_affaire)?.c || 0;

        const doneSteps =
          db
            .prepare(
              "SELECT COUNT(*) as c FROM task_assignments WHERE affaire_num = ? AND deleted_at IS NULL AND status IN ('done', 'cancelled')",
            )
            .get(affaire.numero_affaire)?.c || 0;

        const context = {
          affaire: { date_debut: affaire.date_debut, date_fin: affaire.date_fin },
          reservationCount,
          stepsComplete: totalSteps > 0 && doneSteps >= totalSteps,
        };

        const validation = validateTransition(toStatus, context);
        if (!validation.valid) {
          return res.status(400).json({
            success: false,
            error: validation.message,
            canForce: true,
          });
        }
      }

      // Appliquer la transition
      db.prepare(
        'UPDATE affaires SET status = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).run(toStatus, req.user.id, id);

      // Logger dans l'historique
      db.prepare(
        'INSERT INTO affaire_status_history (affaire_id, from_status, to_status, changed_by, notes) VALUES (?, ?, ?, ?, ?)',
      ).run(id, fromStatus, toStatus, req.user.id, notes || null);

      // Synchroniser planning_affaire_status (rétro-compatibilité)
      const planningStatusMap = {
        brouillon: 'pending',
        planifiee: 'pending',
        en_cours: 'in_progress',
        terminee: 'done',
        annulee: 'done',
      };
      db.prepare(
        "INSERT INTO planning_affaire_status (numero_affaire, status, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(numero_affaire) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at",
      ).run(affaire.numero_affaire, planningStatusMap[toStatus] || 'pending');

      invalidateEntity('affaires');
      listCache.invalidatePattern(/^planning-affaires/);

      const updated = db.prepare('SELECT * FROM affaires WHERE id = ?').get(id);
      logger.info(
        `📋 Affaire ${affaire.numero_affaire}: ${fromStatus} → ${toStatus} (par user #${req.user.id})`,
      );

      res.json({
        success: true,
        affaire: updated,
        transition: { from: fromStatus, to: toStatus },
      });
    } catch (error) {
      logger.error('Erreur PATCH /api/affaires/:id/status:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/affaires/:id/history — Historique des transitions de statut
  app.get('/api/affaires/:id/history', authenticateToken, (req, res) => {
    try {
      const { id } = req.params;
      const history = db
        .prepare(
          `SELECT ash.*, u.name as changed_by_name
           FROM affaire_status_history ash
           LEFT JOIN users u ON ash.changed_by = u.id
           WHERE ash.affaire_id = ?
           ORDER BY ash.changed_at DESC
           LIMIT 100`,
        )
        .all(id);
      res.json(history);
    } catch (error) {
      logger.error('Erreur GET /api/affaires/:id/history:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/affaires/:id/apply-template — Appliquer template d'étapes selon le type
  app.post(
    '/api/affaires/:id/apply-template',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { id } = req.params;
        const affaire = db.prepare('SELECT * FROM affaires WHERE id = ?').get(id);
        if (!affaire) {
          return res.status(404).json({ success: false, error: 'Affaire non trouvée' });
        }

        const steps = STEP_TEMPLATES[affaire.type];
        if (!steps || steps.length === 0) {
          return res.status(400).json({
            success: false,
            error: `Pas de template pour le type "${affaire.type}"`,
          });
        }

        // Vérifier s'il y a déjà des tâches
        const existingCount =
          db
            .prepare(
              'SELECT COUNT(*) as c FROM task_assignments WHERE affaire_num = ? AND deleted_at IS NULL',
            )
            .get(affaire.numero_affaire)?.c || 0;

        if (existingCount > 0 && !req.body.replace) {
          return res.status(409).json({
            success: false,
            error: `${existingCount} tâche(s) existante(s). Utilisez replace=true pour remplacer.`,
            existingCount,
          });
        }

        if (req.body.replace && existingCount > 0) {
          db.prepare(
            "UPDATE task_assignments SET deleted_at = datetime('now') WHERE affaire_num = ? AND deleted_at IS NULL",
          ).run(affaire.numero_affaire);
        }

        const date = affaire.date_debut || new Date().toISOString().slice(0, 10);
        const insertStmt = db.prepare(
          `INSERT INTO task_assignments (id, date, section, title, affaire_num, source_type, source_id, status, created_by, created_at)
         VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, 'affaire', ?, 'pending', ?, datetime('now'))`,
        );

        const SECTION_MAP = {
          preparation: 'prep_locations',
          chargement: 'chargement',
          depart: 'depart',
          livraison: 'courses',
          enlevement: 'enlevement',
          retour: 'retour',
          recuperation: 'recuperation',
          installation: 'installation',
          montage: 'prep_prestations',
          demontage: 'prep_prestations',
        };
        const LABEL_MAP = {
          preparation: 'Préparation',
          chargement: 'Chargement',
          depart: 'Départ',
          livraison: 'Livraison',
          enlevement: 'Enlèvement',
          retour: 'Retour',
          recuperation: 'Récupération',
          installation: 'Installation',
          montage: 'Montage',
          demontage: 'Démontage',
        };

        const created = [];
        for (const stepKey of steps) {
          const section = SECTION_MAP[stepKey] || 'manual';
          const title = LABEL_MAP[stepKey] || stepKey;
          insertStmt.run(
            date,
            section,
            title,
            affaire.numero_affaire,
            String(affaire.id),
            req.user.id,
          );
          created.push({ step: stepKey, section, title });
        }

        logger.info(
          `📋 Template "${affaire.type}" appliqué à ${affaire.numero_affaire}: ${steps.length} étapes`,
        );
        res.json({ success: true, steps: created, count: created.length });
      } catch (error) {
        logger.error('Erreur POST /api/affaires/:id/apply-template:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // GET /api/affaires/dashboard — KPIs affaires
  app.get(
    '/api/affaires/dashboard',
    authenticateToken,
    cacheMiddleware(listCache, () => 'affaires-dashboard', 60_000),
    (req, res) => {
      try {
        const byStatus = db
          .prepare(
            `SELECT COALESCE(status, 'brouillon') as status, COUNT(*) as count
             FROM affaires GROUP BY COALESCE(status, 'brouillon')`,
          )
          .all();

        const byType = db
          .prepare('SELECT type, COUNT(*) as count FROM affaires GROUP BY type')
          .all();

        const overdue =
          db
            .prepare(
              `SELECT COUNT(*) as count FROM affaires
             WHERE date_fin < date('now') AND date_fin != ''
               AND COALESCE(status, 'brouillon') NOT IN ('terminee', 'annulee')`,
            )
            .get()?.count || 0;

        const upcoming =
          db
            .prepare(
              `SELECT COUNT(*) as count FROM affaires
             WHERE date_debut BETWEEN date('now') AND date('now', '+7 days')
               AND COALESCE(status, 'brouillon') NOT IN ('terminee', 'annulee')`,
            )
            .get()?.count || 0;

        const avgDuration =
          db
            .prepare(
              `SELECT AVG(julianday(date_fin) - julianday(date_debut)) as avg_days
             FROM affaires WHERE status = 'terminee' AND date_debut != '' AND date_fin != ''`,
            )
            .get()?.avg_days || 0;

        const total = db.prepare('SELECT COUNT(*) as count FROM affaires').get()?.count || 0;

        const recentTransitions = db
          .prepare(
            `SELECT ash.*, a.numero_affaire, a.nom, u.name as changed_by_name
             FROM affaire_status_history ash
             JOIN affaires a ON ash.affaire_id = a.id
             LEFT JOIN users u ON ash.changed_by = u.id
             ORDER BY ash.changed_at DESC
             LIMIT 15`,
          )
          .all();

        res.json({
          total,
          byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.count])),
          byType: Object.fromEntries(byType.map((r) => [r.type, r.count])),
          overdue,
          upcoming,
          avgDuration: Math.round(avgDuration * 10) / 10,
          recentTransitions,
        });
      } catch (error) {
        logger.error('Erreur GET /api/affaires/dashboard:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════
  // POST /api/affaires/:id/bp/annotate — Données pour annotation BP
  // Agrège : BP items, réservations, personnel, tâches, notes
  // ═══════════════════════════════════════════════════════════════
  app.post('/api/affaires/:id/bp/annotate', authenticateToken, (req, res) => {
    try {
      const affaireId = req.params.id; // numero_affaire (ex: "AF32361")
      const { blImportId } = req.body;

      // 1. Affaire (+ google_event_id pour lien réservations)
      const affaire = db
        .prepare(
          `
      SELECT numero_affaire, nom, type, client, date_debut, date_fin, adresse_livraison, google_event_id
      FROM affaires WHERE numero_affaire = ?
    `,
        )
        .get(affaireId);
      if (!affaire) return res.status(404).json({ success: false, error: 'Affaire introuvable' });

      // 2. BP Items (groupés par section)
      let bpQuery = `
      SELECT bp.*, ec.name as catalog_name, ec.reference as catalog_reference
      FROM bp_items bp
      LEFT JOIN equipment_catalog ec ON bp.equipment_catalog_id = ec.id
      WHERE bp.bl_import_id IN (
        SELECT id FROM bl_imports WHERE affaire_id = ?
      )
    `;
      const bpParams = [affaireId];
      if (blImportId) {
        bpQuery = `
        SELECT bp.*, ec.name as catalog_name, ec.reference as catalog_reference
        FROM bp_items bp
        LEFT JOIN equipment_catalog ec ON bp.equipment_catalog_id = ec.id
        WHERE bp.bl_import_id = ?
      `;
        bpParams[0] = blImportId;
      }
      const bpItems = db.prepare(bpQuery + ' ORDER BY bp.id').all(...bpParams);

      // 3. Réservations liées (par champ affaire OU par google_event_id)
      const googleEventId = affaire.google_event_id || null;
      const reservations = db
        .prepare(
          `
      SELECT r.id, r.start_date, r.end_date, r.start_period, r.end_period,
             r.client_name, r.location_name, r.driver_name,
             v.name as vehicle_name, v.type as vehicle_type
      FROM reservations r
      LEFT JOIN vehicles v ON r.vehicle_id = v.id
      WHERE r.affaire = ?
         OR (? IS NOT NULL AND (r.google_event_id = ? OR r.linked_event_ids LIKE '%' || ? || '%'))
      ORDER BY r.start_date
    `,
        )
        .all(affaireId, googleEventId, googleEventId, googleEventId);
      logger.info(
        `[BP] Réservations pour ${affaireId}: googleEventId=${googleEventId}, trouvées=${reservations.length}`,
      );

      // Collecter les IDs de réservations liées
      const resaIds = reservations.map((r) => String(r.id));

      // 4. Tâches (task_assignments — le vrai modèle du module planification)
      let tasks = db
        .prepare(
          `
      SELECT ta.id, ta.title, ta.status, ta.date as start_date, ta.period, ta.section, ta.notes,
             p.first_name as person_first_name, p.last_name as person_last_name
      FROM task_assignments ta
      LEFT JOIN persons p ON ta.person_id = p.id
      WHERE ta.affaire_num = ? AND ta.deleted_at IS NULL
      ORDER BY ta.date ASC
    `,
        )
        .all(affaireId);

      // Ajouter les tâches liées via reservation_id
      if (resaIds.length > 0) {
        const placeholders = resaIds.map(() => '?').join(',');
        const tasksByResa = db
          .prepare(
            `
        SELECT ta.id, ta.title, ta.status, ta.date as start_date, ta.period, ta.section, ta.notes,
               p.first_name as person_first_name, p.last_name as person_last_name
        FROM task_assignments ta
        LEFT JOIN persons p ON ta.person_id = p.id
        WHERE ta.reservation_id IN (${placeholders}) AND ta.deleted_at IS NULL
        ORDER BY ta.date ASC
      `,
          )
          .all(...resaIds);
        const existingIds = new Set(tasks.map((t) => t.id));
        tasks = [...tasks, ...tasksByResa.filter((t) => !existingIds.has(t.id))];
      }

      // Ajouter les display events comme tâches (événements planifiés pour cette affaire)
      const displayEvents = db
        .prepare(
          `
      SELECT id, type as title, category, date as start_date, period, comment as notes,
             status, assigned_person_id
      FROM dynamic_display_events
      WHERE affaire_id = ? AND status != 'done'
      ORDER BY date ASC
    `,
        )
        .all(affaireId);
      for (const ev of displayEvents) {
        if (!tasks.some((t) => t.id === ev.id)) {
          const label = `${ev.title}${ev.category ? ' (' + ev.category + ')' : ''}`;
          tasks.push({ ...ev, title: label });
        }
      }

      // 5. Personnel affecté (planning_assignments + personnes des tâches + chauffeurs réservations)
      const personnelDirect = db
        .prepare(
          `
      SELECT p.id, p.last_name, p.first_name, p.type as poste
      FROM planning_assignments pa
      JOIN persons p ON pa.person_id = p.id
      WHERE (pa.entity_type = 'affaire' AND pa.entity_id = ?)
    `,
        )
        .all(affaireId);

      // Personnel des display events (assigned_person_id)
      const eventPersonIds = displayEvents.map((e) => e.assigned_person_id).filter(Boolean);
      let personnelEvents = [];
      if (eventPersonIds.length > 0) {
        const placeholders = eventPersonIds.map(() => '?').join(',');
        personnelEvents = db
          .prepare(
            `
        SELECT DISTINCT p.id, p.last_name, p.first_name, p.type as poste
        FROM persons p WHERE p.id IN (${placeholders})
      `,
          )
          .all(...eventPersonIds);
      }

      // Personnel des task_assignments (person_id)
      const taskPersonIds = tasks.map((t) => t.person_id).filter(Boolean);
      let personnelTasks = [];
      if (taskPersonIds.length > 0) {
        const placeholders = [...new Set(taskPersonIds)].map(() => '?').join(',');
        personnelTasks = db
          .prepare(
            `
        SELECT DISTINCT p.id, p.last_name, p.first_name, p.type as poste
        FROM persons p WHERE p.id IN (${placeholders})
      `,
          )
          .all(...new Set(taskPersonIds));
      }

      // Chauffeurs des réservations (driver_name → chercher dans persons)
      const driverNames = [...new Set(reservations.map((r) => r.driver_name).filter(Boolean))];
      let personnelDrivers = [];
      if (driverNames.length > 0) {
        const placeholders = driverNames.map(() => '?').join(',');
        personnelDrivers = db
          .prepare(
            `
        SELECT DISTINCT p.id, p.last_name, p.first_name, p.type as poste
        FROM persons p
        WHERE (p.first_name || ' ' || p.last_name) IN (${placeholders})
           OR (p.last_name || ' ' || p.first_name) IN (${placeholders})
      `,
          )
          .all(...driverNames, ...driverNames);
      }

      // Dédupliquer par person id
      const seenIds = new Set();
      const personnel = [];
      for (const list of [personnelDirect, personnelEvents, personnelTasks, personnelDrivers]) {
        for (const p of list) {
          if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            personnel.push(p);
          }
        }
      }

      // 6. BL Import metadata
      let blImport = null;
      if (blImportId) {
        blImport = db.prepare('SELECT * FROM bl_imports WHERE id = ?').get(blImportId);
        if (blImport?.parsed_data) {
          try {
            blImport.parsed_data = JSON.parse(blImport.parsed_data);
          } catch {
            /* ignored */
          }
        }
      }

      res.json({
        affaire,
        bpItems,
        reservations,
        personnel,
        tasks,
        blImport,
      });
      logger.info(
        `BP annotate ${affaireId}: ${reservations.length} resa, ${tasks.length} tasks, ${personnel.length} perso, googleEventId=${googleEventId}`,
      );
    } catch (error) {
      logger.error('Erreur POST /api/affaires/:id/bp/annotate:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
} // end setupAffairesRoutes
