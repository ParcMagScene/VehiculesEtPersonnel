// ═══════════════════════════════════════════════════════════════
// Module Véhicules — Demandes de réservation
// Extrait de vehicleRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { reservationRequestSchema } from './schemas/vehicles.js';

export function setupReservationRequestRoutes(app, authenticateToken, requireNotReadOnly) {
  // ============ DEMANDES DE RÉSERVATION ============

  app.get('/api/reservation-requests', authenticateToken, (req, res) => {
    try {
      // Admins see all requests, regular users see only their own
      const isAdmin = req.user && req.user.isAdmin;
      let requests;
      if (isAdmin) {
        requests = db
          .prepare(
            `
        SELECT rr.*, u.name as requester_name, u.email as requester_email
        FROM reservation_requests rr
        LEFT JOIN users u ON rr.requested_by = u.id
        ORDER BY rr.requested_at DESC
      `,
          )
          .all();
      } else {
        requests = db
          .prepare(
            `
        SELECT rr.*, u.name as requester_name, u.email as requester_email
        FROM reservation_requests rr
        LEFT JOIN users u ON rr.requested_by = u.id
        WHERE rr.requested_by = ?
        ORDER BY rr.requested_at DESC
      `,
          )
          .all(req.user.id);
      }
      res.json(requests);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  app.post(
    '/api/reservation-requests',
    authenticateToken,
    requireNotReadOnly,
    validate(reservationRequestSchema),
    (req, res) => {
      try {
        const request = req.body;
        const stmt = db.prepare(`
      INSERT INTO reservation_requests (id, vehicle_id, start_date, start_period, end_date, end_period,
                                       client_name, driver_name, location_name, prestation_name, notes, requested_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

        stmt.run(
          request.id,
          request.vehicle_id,
          request.start_date,
          request.start_period || 'AM',
          request.end_date,
          request.end_period || 'PM',
          request.client_name || '',
          request.driver_name || '',
          request.location_name || '',
          request.prestation_name || '',
          request.notes || '',
          req.user.id,
        );

        res.status(201).json({ success: true, id: request.id });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.put('/api/reservation-requests/:id/approve', authenticateToken, (req, res) => {
    try {
      // Vérifier que l'utilisateur est admin
      const userStmt = db.prepare('SELECT is_admin FROM users WHERE id = ?');
      const user = userStmt.get(req.user.id);

      if (!user || !user.is_admin) {
        return res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs' });
      }

      // Récupérer la demande
      const requestStmt = db.prepare('SELECT * FROM reservation_requests WHERE id = ?');
      const request = requestStmt.get(req.params.id);

      if (!request) {
        return res.status(404).json({ success: false, error: 'Demande introuvable' });
      }

      // [AUDIT FIX HIGH-3] Vérifier les chevauchements avec les réservations existantes
      const overlapStmt = db.prepare(`
      SELECT id, start_date, end_date, client_name 
      FROM reservations 
      WHERE vehicle_id = ? 
        AND start_date <= ? AND end_date >= ?
    `);
      const conflicts = overlapStmt.all(request.vehicle_id, request.end_date, request.start_date);

      if (conflicts.length > 0) {
        return res.status(409).json({
          error: 'Ce véhicule est déjà réservé sur cette période',
          conflicts: conflicts.map((c) => ({
            id: c.id,
            start_date: c.start_date,
            end_date: c.end_date,
            client_name: c.client_name,
          })),
        });
      }

      // Créer la réservation
      const insertStmt = db.prepare(`
      INSERT INTO reservations (id, vehicle_id, start_date, start_period, end_date, end_period,
                               client_name, driver_name, location_name, prestation_name, notes,
                               created_by, modified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

      insertStmt.run(
        request.id,
        request.vehicle_id,
        request.start_date,
        request.start_period,
        request.end_date,
        request.end_period,
        request.client_name,
        request.driver_name,
        request.location_name,
        request.prestation_name,
        request.notes,
        req.user.id,
        req.user.id,
      );

      // Mettre à jour le statut de la demande
      const updateStmt = db.prepare(`
      UPDATE reservation_requests 
      SET status = 'approved', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
      updateStmt.run(req.user.id, req.params.id);

      addToHistory(
        'reservation_request',
        req.params.id,
        'approved',
        request,
        req.user.id,
        req.user.name,
      );

      const saved = db
        .prepare('SELECT * FROM reservation_requests WHERE id = ?')
        .get(req.params.id);
      res.json({ success: true, ...(saved || {}) });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  app.put('/api/reservation-requests/:id/reject', authenticateToken, (req, res) => {
    try {
      // Vérifier que l'utilisateur est admin
      const userStmt = db.prepare('SELECT is_admin FROM users WHERE id = ?');
      const user = userStmt.get(req.user.id);

      if (!user || !user.is_admin) {
        return res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs' });
      }

      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const existing = db
        .prepare('SELECT id FROM reservation_requests WHERE id = ?')
        .get(req.params.id);
      if (!existing)
        return res
          .status(404)
          .json({ success: false, error: 'Demande de réservation non trouvée' });

      const updateStmt = db.prepare(`
      UPDATE reservation_requests 
      SET status = 'rejected', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, rejection_reason = ?
      WHERE id = ?
    `);
      updateStmt.run(req.user.id, req.body.reason || '', req.params.id);

      addToHistory(
        'reservation_request',
        req.params.id,
        'rejected',
        { reason: req.body.reason },
        req.user.id,
        req.user.name,
      );

      const saved = db
        .prepare('SELECT * FROM reservation_requests WHERE id = ?')
        .get(req.params.id);
      res.json({ success: true, ...(saved || {}) });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
