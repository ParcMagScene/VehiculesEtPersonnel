// ═══════════════════════════════════════════════════════════════
// Module Véhicules — Réservations + montage des sous-modules.
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, invalidateEntity, listCache } from './cache.js';
import { reservationsDao } from './dao/reservations.dao.js';
import db, { addToHistory } from './database.js';
import { alertReservationCreated } from './emailService.js';
import logger from './logger.js';
import { setupReservationRequestRoutes } from './reservationRequestRoutes.js';
import { validate } from './schemas/imports.js';
import { reservationSchema } from './schemas/vehicles.js';
import { setupVehicleFleetRoutes } from './vehicleFleetRoutes.js';
import { setupVehicleMaintenanceRoutes } from './vehicleMaintenanceRoutes.js';
import { setupVehiclePhotoRoutes } from './vehiclePhotoRoutes.js';
import { setupVehicleRentalRoutes } from './vehicleRentalRoutes.js';
import { calculateRentalPrice } from './vehicleRouteHelpers.js';

// Helper : parser les liens Google Drive (rétrocompatible ancien format string simple)
function parseDriveLinks(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
    return [{ url: value, label: '' }];
  } catch {
    return value.trim() ? [{ url: value.trim(), label: '' }] : [];
  }
}

// Plusieurs affaires peuvent être livrées par une même réservation. `affaire`
// reste la première pour la rétrocompatibilité.
function serializeAffaires(payload) {
  const liste =
    Array.isArray(payload.affaires) && payload.affaires.length > 0
      ? payload.affaires
      : payload.affaire
        ? [payload.affaire]
        : [];
  return JSON.stringify(liste);
}

function parseAffaires(raw, fallback) {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (parsed.length > 0) return parsed.filter(Boolean);
        return fallback ? [fallback] : [];
      }
    } catch {
      // Ancien format : texte brut.
    }
  }
  return fallback ? [fallback] : [];
}

function operationMatchesAffaire(operationId, affaireNum) {
  if (operationId == null || operationId === '') return true;
  return Boolean(
    db
      .prepare(
        `SELECT o.id FROM affaire_operations o
         JOIN affaires a ON a.id = o.affaire_id
         WHERE o.id = ? AND a.numero_affaire = ?`,
      )
      .get(operationId, affaireNum),
  );
}

export function setupVehicleRoutes(
  app,
  authenticateToken,
  requireAdmin,
  requireMaintenanceAccess,
  requireNotReadOnly = requireAdmin,
) {
  // ============ VÉHICULES ============
  setupVehicleFleetRoutes(app, authenticateToken, requireAdmin);

  // ============ RÉSERVATIONS ============

  app.get(
    '/api/reservations',
    authenticateToken,
    cacheMiddleware(listCache, () => 'reservations', 30_000),
    (req, res) => {
      try {
        // Phase 1 — DAO : remplace la requête SQL inline + mapping manuel
        res.json(reservationsDao.listMapped());
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.post(
    '/api/reservations',
    authenticateToken,
    requireAdmin,
    validate(reservationSchema),
    async (req, res) => {
      try {
        const reservation = req.body;
        const operationId = reservation.operation_id ? Number(reservation.operation_id) : null;
        if (operationId != null && !operationMatchesAffaire(operationId, reservation.affaire)) {
          return res
            .status(400)
            .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
        }

        // Générer un ID côté serveur si non fourni ou invalide
        if (!reservation.id || reservation.id === 'null' || reservation.id === null) {
          reservation.id = `${Date.now()}.${Math.random()}`;
          logger.info('⚠️ ID manquant, génération côté serveur:', reservation.id);
        }

        // Calcul automatique du prix de location si véhicule de location
        const vehicleForPrice = db
          .prepare('SELECT * FROM vehicles WHERE id = ?')
          .get(reservation.vehicle_id);
        const rentalPrice = calculateRentalPrice(
          vehicleForPrice,
          reservation.start_date,
          reservation.start_period || 'AM',
          reservation.end_date,
          reservation.end_period || 'PM',
        );

        const stmt = db.prepare(`
      INSERT INTO reservations (id, vehicle_id, start_date, start_period, end_date, end_period, 
                               client_name, driver_name, location_name, prestation_name, 
                               notes, google_event_id, google_drive_link, affaire, affaires, is_tournee, linked_event_ids,
                               rental_price, created_by, modified_by, operation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

        stmt.run(
          reservation.id,
          reservation.vehicle_id,
          reservation.start_date,
          reservation.start_period || 'AM',
          reservation.end_date,
          reservation.end_period || 'PM',
          reservation.client_name || '',
          reservation.driver_name || '',
          reservation.location_name || '',
          reservation.prestation_name || '',
          reservation.notes || '',
          reservation.google_event_id || '',
          reservation.google_drive_link || '',
          reservation.affaire || '',
          serializeAffaires(reservation),
          reservation.is_tournee ? 1 : 0,
          reservation.linked_event_ids ? JSON.stringify(reservation.linked_event_ids) : null,
          rentalPrice,
          req.user.id,
          req.user.id,
          operationId,
        );

        addToHistory(
          'reservation',
          reservation.id,
          'created',
          reservation,
          req.user.id,
          req.user.name,
        );

        // Récupérer la réservation complète avec les infos du véhicule
        const createdReservation = db
          .prepare(
            `
      SELECT r.*, v.name as vehicle_name, v.type as vehicle_type, v.registration as immatriculation
      FROM reservations r
      JOIN vehicles v ON r.vehicle_id = v.id
      WHERE r.id = ?
    `,
          )
          .get(reservation.id);

        if (!createdReservation) {
          return res.status(500).json({
            success: false,
            error: 'Erreur lors de la récupération de la réservation créée',
          });
        }

        // Mapper au format attendu par le frontend
        const mappedReservation = {
          id: createdReservation.id,
          vehicleId: createdReservation.vehicle_id,
          vehicleName: createdReservation.vehicle_name,
          vehicleType: createdReservation.vehicle_type,
          immatriculation: createdReservation.immatriculation,
          startDate: createdReservation.start_date,
          startPeriod: createdReservation.start_period,
          endDate: createdReservation.end_date,
          endPeriod: createdReservation.end_period,
          // Rétrocompatibilité
          date: createdReservation.start_date,
          period: createdReservation.start_period,
          clientName: createdReservation.client_name,
          driverName: createdReservation.driver_name,
          locationName: createdReservation.location_name,
          prestationName: createdReservation.prestation_name,
          notes: createdReservation.notes,
          googleEventId: createdReservation.google_event_id,
          affaire: createdReservation.affaire,
          affaires: parseAffaires(createdReservation.affaires, createdReservation.affaire),
          operationId: createdReservation.operation_id,
          isTournee: Boolean(createdReservation.is_tournee),
          linkedEventIds: createdReservation.linked_event_ids
            ? JSON.parse(createdReservation.linked_event_ids)
            : [],
          googleDriveLink: createdReservation.google_drive_link || '',
          rentalPrice,
          isRental: !!(vehicleForPrice && vehicleForPrice.is_location),
        };

        // [SA migration] Sync bidirectionnel OAuth supprimé — Google Calendar géré via Service Account (googleRoutes.js)

        // Alerte email aux admins
        alertReservationCreated(db, mappedReservation, req.user.name).catch((err) =>
          logger.warn('Email alerte réservation échoué:', err.message),
        );

        invalidateEntity('reservations');
        invalidateEntity('affaires');
        res.json(mappedReservation);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.put(
    '/api/reservations/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(reservationSchema),
    async (req, res) => {
      try {
        const reservation = req.body;
        const existingAffaireOperation = db
          .prepare('SELECT affaire, operation_id FROM reservations WHERE id = ?')
          .get(req.params.id);
        if (!existingAffaireOperation) {
          return res.status(404).json({ success: false, error: 'Réservation introuvable' });
        }
        const requestedOperationId =
          reservation.operation_id !== undefined
            ? reservation.operation_id
            : existingAffaireOperation.operation_id;
        const operationId = requestedOperationId ? Number(requestedOperationId) : null;
        const affaireNum = reservation.affaire ?? existingAffaireOperation.affaire;
        if (operationId != null && !operationMatchesAffaire(operationId, affaireNum)) {
          return res
            .status(400)
            .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
        }

        // Préserver les liens Google Drive existants (gérés uniquement via PATCH depuis EventDetailsModal)
        const existing = db
          .prepare('SELECT google_drive_link FROM reservations WHERE id = ?')
          .get(req.params.id);
        const existingDriveLink = existing ? existing.google_drive_link : '';

        // Recalculer le prix de location
        const vehicleId = reservation.vehicleId || reservation.vehicle_id;
        const vehicleForPrice = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
        const rentalPrice = calculateRentalPrice(
          vehicleForPrice,
          reservation.date || reservation.start_date,
          reservation.period || reservation.start_period || 'AM',
          reservation.endDate || reservation.end_date,
          reservation.endPeriod || reservation.end_period || 'PM',
        );

        const stmt = db.prepare(`
      UPDATE reservations 
      SET vehicle_id = ?, start_date = ?, start_period = ?, end_date = ?, end_period = ?,
          client_name = ?, driver_name = ?, location_name = ?, prestation_name = ?,
          notes = ?, google_event_id = ?, google_drive_link = ?, affaire = ?, affaires = ?,
          is_tournee = ?, linked_event_ids = ?,
          rental_price = ?, operation_id = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);

        stmt.run(
          vehicleId,
          reservation.date || reservation.start_date,
          reservation.period || reservation.start_period || 'AM',
          reservation.endDate || reservation.end_date,
          reservation.endPeriod || reservation.end_period || 'PM',
          reservation.clientName || reservation.client_name || '',
          reservation.driverName || reservation.driver_name || '',
          reservation.locationName || reservation.location_name || '',
          reservation.prestationName || reservation.prestation_name || '',
          reservation.notes || '',
          reservation.googleEventId || reservation.google_event_id || '',
          existingDriveLink || '',
          reservation.affaire || '',
          serializeAffaires(reservation),
          reservation.isTournee || reservation.is_tournee ? 1 : 0,
          reservation.linkedEventIds || reservation.linked_event_ids
            ? JSON.stringify(reservation.linkedEventIds || reservation.linked_event_ids)
            : null,
          rentalPrice,
          operationId,
          req.user.id,
          req.params.id,
        );

        addToHistory(
          'reservation',
          req.params.id,
          'updated',
          reservation,
          req.user.id,
          req.user.name,
        );

        // Sync eM@g -> Google (best effort). N'empêche pas la mise à jour locale.
        try {
          const _updatedReservation = db
            .prepare(
              `
        SELECT r.*, v.name AS vehicle_name
        FROM reservations r
        LEFT JOIN vehicles v ON v.id = r.vehicle_id
        WHERE r.id = ?
      `,
            )
            .get(req.params.id);

          // [SA migration] Sync bidirectionnel OAuth supprimé — Google Calendar géré via Service Account (googleRoutes.js)
        } catch (syncErr) {
          logger.warn('Sync Google réservation (update) ignorée:', syncErr.message);
        }

        invalidateEntity('reservations');
        invalidateEntity('affaires');

        const saved = db.prepare('SELECT * FROM reservations WHERE id = ?').get(req.params.id);
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // Mise à jour partielle d'une réservation (liens Google Drive)
  app.patch('/api/reservations/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { google_drive_links, google_drive_link, google_event_id } = req.body;

      // Cas 1 : association/desassociation a un evenement Google
      if (google_event_id !== undefined) {
        const value = google_event_id ? String(google_event_id) : '';
        const existing = db
          .prepare('SELECT linked_event_ids FROM reservations WHERE id = ?')
          .get(req.params.id);
        if (!existing) {
          return res.status(404).json({ success: false, error: 'Réservation introuvable' });
        }
        let linkedIds = [];
        try {
          linkedIds = existing.linked_event_ids ? JSON.parse(existing.linked_event_ids) : [];
          if (!Array.isArray(linkedIds)) linkedIds = [];
        } catch {
          linkedIds = [];
        }
        if (value) {
          if (!linkedIds.includes(value)) linkedIds.push(value);
        } else {
          // Désassociation : on vide aussi linked_event_ids (cas réservation simple)
          linkedIds = [];
        }
        const linkedJson = linkedIds.length > 0 ? JSON.stringify(linkedIds) : null;
        const stmt = db.prepare(`
          UPDATE reservations
          SET google_event_id = ?, linked_event_ids = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `);
        stmt.run(value, linkedJson, req.user.id, req.params.id);
        addToHistory(
          'reservation',
          req.params.id,
          'updated',
          { google_event_id: value || null, linked_event_ids: linkedIds },
          req.user.id,
          req.user.name,
        );
        invalidateEntity('reservations');
        return res.json({ success: true, googleEventId: value, linkedEventIds: linkedIds });
      }

      // Cas 2 : liens Google Drive (existant)
      let linksToStore;
      if (google_drive_links !== undefined) {
        // Nouveau format : tableau de {url, label}
        if (!Array.isArray(google_drive_links)) {
          return res
            .status(400)
            .json({ success: false, error: 'google_drive_links doit être un tableau' });
        }
        linksToStore = JSON.stringify(google_drive_links);
      } else if (google_drive_link !== undefined) {
        // Ancien format rétrocompatible : string simple
        linksToStore = google_drive_link || '';
      } else {
        return res.status(400).json({
          success: false,
          error: 'Champ manquant (google_drive_links, google_drive_link ou google_event_id)',
        });
      }

      const stmt = db.prepare(`
      UPDATE reservations SET google_drive_link = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?
    `);
      stmt.run(linksToStore, req.user.id, req.params.id);
      addToHistory(
        'reservation',
        req.params.id,
        'updated',
        { google_drive_links: google_drive_links || google_drive_link },
        req.user.id,
        req.user.name,
      );

      const updatedLinks = parseDriveLinks(linksToStore);
      res.json({ success: true, googleDriveLinks: updatedLinks, googleDriveLink: linksToStore });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PATCH /api/reservations/:id/status — marque active/cancelled (soft-cancel).
  app.patch('/api/reservations/:id/status', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const { status } = req.body || {};
      if (!['active', 'cancelled'].includes(status)) {
        return res.status(400).json({ success: false, error: 'Statut invalide' });
      }
      const existing = db.prepare('SELECT id FROM reservations WHERE id = ?').get(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Réservation introuvable' });
      }
      db.prepare(
        'UPDATE reservations SET status = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).run(status, req.user.id, req.params.id);
      addToHistory(
        'reservation',
        req.params.id,
        status === 'cancelled' ? 'cancelled' : 'reactivated',
        { status },
        req.user.id,
        req.user.name,
      );
      invalidateEntity('reservations');
      res.json({ success: true, id: req.params.id, status });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  app.delete('/api/reservations/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const existing = db
        .prepare('SELECT google_event_id FROM reservations WHERE id = ?')
        .get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Réservation non trouvée' });

      const stmt = db.prepare('DELETE FROM reservations WHERE id = ?');
      stmt.run(req.params.id);

      addToHistory('reservation', req.params.id, 'deleted', null, req.user.id, req.user.name);

      // [SA migration] Sync bidirectionnel OAuth supprimé — Google Calendar géré via Service Account (googleRoutes.js)

      invalidateEntity('reservations');
      invalidateEntity('affaires');

      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
  // ============ SOUS-MODULES EXTRAITS ============
  setupReservationRequestRoutes(app, authenticateToken, requireNotReadOnly);
  setupVehicleMaintenanceRoutes(
    app,
    authenticateToken,
    requireNotReadOnly,
    requireMaintenanceAccess,
  );
  setupVehicleRentalRoutes(app, authenticateToken, requireAdmin);
  setupVehiclePhotoRoutes(app, authenticateToken, requireNotReadOnly);
}
