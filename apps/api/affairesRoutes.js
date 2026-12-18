// ═══════════════════════════════════════════════════════════════
// Module Affaires — Routeur principal : liste et CRUD
// Extrait de affairesRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { setupAffaireLinksRoutes } from './affaireLinksRoutes.js';
import { setupAffaireOperationsRoutes } from './affaireOperationsRoutes.js';
import { syncPrepTasksToAffaireType } from './affaireRouteHelpers.js';
import { setupAffaireWorkflowRoutes } from './affaireWorkflowRoutes.js';
import { cacheMiddleware, invalidateEntity, listCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { affaireSchema, validate, validateParams } from './schemas/imports.js';
import { numericIdSchema } from './schemas/paramsSchema.js';
import { renameAffaireNumber } from './services/planning/affaireRename.js';
import { syncAffaireTasksAfterUpdate } from './services/planning/affaireTaskSync.js';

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

  // ─── Opérations, compteurs et détail mobile ───
  setupAffaireOperationsRoutes(app, authenticateToken);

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

  // ─── Liaisons entre affaires et synchro Google ───
  setupAffaireLinksRoutes(app, authenticateToken);

  // ─── Workflow, historique, templates, KPIs et annotation BP ───
  setupAffaireWorkflowRoutes(app, authenticateToken);
}
