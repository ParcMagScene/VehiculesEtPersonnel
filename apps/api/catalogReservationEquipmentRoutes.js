// ═══════════════════════════════════════════════════════════════
// Module Catalogue — Équipements de réservation
// Extrait de catalogRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { reservationEquipmentSchema } from './schemas/catalog.js';
import { validate } from './schemas/imports.js';

const generateId = () => crypto.randomUUID();

export function setupReservationEquipmentRoutes(app, authenticateToken) {
  // GET /api/reservations/:id/equipment — Liste équipements assignés
  app.get('/api/reservations/:id/equipment', authenticateToken, (req, res) => {
    try {
      const items = db
        .prepare(
          `
        SELECT etv.*, 
          ec.name as equipment_name, ec.reference, ec.family, ec.dimensions as equipment_dimensions, ec.weight,
          fc.name as flightcase_name, fc.dimensions as flightcase_dimensions
        FROM equipment_to_vehicle etv
        LEFT JOIN equipment_catalog ec ON etv.equipment_id = ec.id
        LEFT JOIN flightcases fc ON etv.flightcase_id = fc.id
        WHERE etv.reservation_id = ?
        ORDER BY ec.family, ec.name
      `,
        )
        .all(req.params.id);

      // Calculer totaux
      let totalWeight = 0;
      let totalVolume = 0;
      for (const item of items) {
        if (item.weight) totalWeight += item.weight * item.quantity;
        if (item.equipment_dimensions) {
          try {
            const dims = JSON.parse(item.equipment_dimensions);
            if (dims.w && dims.h && dims.d) {
              totalVolume += (dims.w * dims.h * dims.d * item.quantity) / 1000000; // cm³ → m³
            }
          } catch (_e) {
            /* ignore parse errors */
          }
        }
      }

      res.json({
        items,
        summary: {
          count: items.length,
          totalQuantity: items.reduce((sum, i) => sum + i.quantity, 0),
          totalWeight: Math.round(totalWeight * 100) / 100,
          totalVolume: Math.round(totalVolume * 1000) / 1000,
        },
      });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/reservations/:id/equipment — Assigner équipement
  app.post(
    '/api/reservations/:id/equipment',
    authenticateToken,
    requireNotReadOnly,
    validate(reservationEquipmentSchema),
    (req, res) => {
      try {
        const { equipment_id, quantity, flightcase_id, metadata } = req.body;

        // Vérifier que la réservation existe
        const reservation = db
          .prepare('SELECT id FROM reservations WHERE id = ?')
          .get(req.params.id);
        if (!reservation)
          return res.status(404).json({ success: false, error: 'Réservation non trouvée' });

        // Vérifier que l'équipement catalogue existe
        const equipment = db
          .prepare('SELECT * FROM equipment_catalog WHERE id = ?')
          .get(equipment_id);
        if (!equipment)
          return res.status(404).json({ success: false, error: 'Équipement catalogue non trouvé' });

        // Auto-suggest flight-case si non spécifié
        const effectiveFlightcaseId = flightcase_id || equipment.default_flightcase_id || null;

        const id = generateId();

        db.prepare(
          `
        INSERT INTO equipment_to_vehicle (id, reservation_id, equipment_id, quantity, flightcase_id, metadata)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
        ).run(
          id,
          req.params.id,
          equipment_id,
          quantity || 1,
          effectiveFlightcaseId,
          metadata ? JSON.stringify(metadata) : null,
        );

        addToHistory(
          'reservation_equipment',
          id,
          'assign',
          {
            reservation_id: req.params.id,
            equipment_name: equipment.name,
            quantity: quantity || 1,
          },
          req.user?.id,
          req.user?.name,
        );

        // Retourner l'item complet avec les joins
        const created = db
          .prepare(
            `
        SELECT etv.*, 
          ec.name as equipment_name, ec.reference, ec.family, ec.dimensions as equipment_dimensions, ec.weight,
          fc.name as flightcase_name, fc.dimensions as flightcase_dimensions
        FROM equipment_to_vehicle etv
        LEFT JOIN equipment_catalog ec ON etv.equipment_id = ec.id
        LEFT JOIN flightcases fc ON etv.flightcase_id = fc.id
        WHERE etv.id = ?
      `,
          )
          .get(id);

        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/reservations/:reservationId/equipment/:equipmentLinkId — Retirer équipement
  app.delete(
    '/api/reservations/:reservationId/equipment/:linkId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const existing = db
          .prepare('SELECT * FROM equipment_to_vehicle WHERE id = ? AND reservation_id = ?')
          .get(req.params.linkId, req.params.reservationId);

        if (!existing)
          return res
            .status(404)
            .json({ success: false, error: 'Lien équipement-réservation non trouvé' });

        db.prepare('DELETE FROM equipment_to_vehicle WHERE id = ?').run(req.params.linkId);

        addToHistory(
          'reservation_equipment',
          req.params.linkId,
          'remove',
          {
            reservation_id: req.params.reservationId,
            equipment_id: existing.equipment_id,
          },
          req.user?.id,
          req.user?.name,
        );

        res.json({ success: true, message: 'Équipement retiré de la réservation' });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // GET /api/reservations/:id/chargement-export — Export JSON pour Chargement 3D
  app.get('/api/reservations/:id/chargement-export', authenticateToken, (req, res) => {
    try {
      const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(req.params.id);
      if (!reservation)
        return res.status(404).json({ success: false, error: 'Réservation non trouvée' });

      // Charger le véhicule et trouver un modèle de camion associé
      const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(reservation.vehicle_id);

      // Charger les équipements assignés
      const equipments = db
        .prepare(
          `
        SELECT etv.*, 
          ec.name, ec.reference, ec.dimensions as equipment_dimensions, ec.weight,
          ec.location_zone, ec.location_code, ec.location_floor,
          fc.name as flightcase_name, fc.dimensions as flightcase_dimensions, fc.internal_code as flightcase_code
        FROM equipment_to_vehicle etv
        LEFT JOIN equipment_catalog ec ON etv.equipment_id = ec.id
        LEFT JOIN flightcases fc ON etv.flightcase_id = fc.id
        WHERE etv.reservation_id = ?
      `,
        )
        .all(req.params.id);

      // Trouver un modèle de camion par défaut basé sur le véhicule
      let truckModel = null;
      if (vehicle) {
        // Essayer de matcher par type / nom
        truckModel = db
          .prepare('SELECT * FROM truck_models WHERE name LIKE ? OR internal_code LIKE ? LIMIT 1')
          .get(`%${vehicle.name}%`, `%${vehicle.registration}%`);
      }

      // Format d'export pour Chargement 3D
      const exportData = {
        version: '1.0',
        source: 'emag',
        reservation_id: req.params.id,
        reservation: {
          id: reservation.id,
          start_date: reservation.start_date,
          end_date: reservation.end_date,
          client: reservation.client_name || '',
          description: reservation.description || '',
        },
        vehicle: vehicle
          ? {
              id: vehicle.id,
              name: vehicle.name,
              registration: vehicle.registration,
              type: vehicle.type,
            }
          : null,
        truck_model: truckModel,
        items: equipments.map((eq) => ({
          id: eq.equipment_id,
          name: eq.name,
          reference: eq.reference,
          quantity: eq.quantity,
          dimensions: eq.equipment_dimensions ? JSON.parse(eq.equipment_dimensions) : null,
          weight: eq.weight,
          location: eq.location_zone
            ? {
                zone: eq.location_zone,
                code: eq.location_code,
                floor: eq.location_floor,
              }
            : null,
          flightcase: eq.flightcase_id
            ? {
                id: eq.flightcase_id,
                name: eq.flightcase_name,
                code: eq.flightcase_code,
                dimensions: eq.flightcase_dimensions ? JSON.parse(eq.flightcase_dimensions) : null,
              }
            : null,
        })),
        generated_at: new Date().toISOString(),
      };

      res.json(exportData);
    } catch (error) {
      logger.error('GET /api/reservations/:id/chargement-export error:', error);
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
