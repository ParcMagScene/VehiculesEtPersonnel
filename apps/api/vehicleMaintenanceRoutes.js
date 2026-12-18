// ═══════════════════════════════════════════════════════════════
// Module Véhicules — Maintenances
// Extrait de vehicleRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, invalidateEntity, listCache } from './cache.js';
import db, { addToHistory } from './database.js';
import { alertMaintenanceCreated } from './emailService.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { maintenanceSchema } from './schemas/vehicles.js';
import { hasMaintenanceFullAccess } from './vehicleRouteHelpers.js';

export function setupVehicleMaintenanceRoutes(
  app,
  authenticateToken,
  requireNotReadOnly,
  requireMaintenanceAccess,
) {
  // ============ MAINTENANCES ============

  app.get(
    '/api/maintenances',
    authenticateToken,
    cacheMiddleware(listCache, () => 'maintenances', 30_000),
    (req, res) => {
      try {
        const stmt = db.prepare(`
      SELECT m.*, u.name as creator_name 
      FROM maintenances m 
      LEFT JOIN users u ON m.created_by = u.id
    `);
        const maintenances = stmt.all();

        // Mapper snake_case vers camelCase pour compatibilité frontend
        const mappedMaintenances = maintenances.map((m) => ({
          id: m.id,
          vehicleId: m.vehicle_id,
          vehicleName: m.vehicle_name,
          type: m.type,
          status: m.status,
          date: m.date,
          startDate: m.date,
          endDate: m.end_date,
          startDatePeriod: m.start_date_period || 'AM',
          endDatePeriod: m.end_date_period || 'PM',
          description: m.description,
          garageId: m.garage_id,
          cost: m.cost,
          mileage: m.mileage,
          notes: m.notes,
          isImmobilized: m.is_immobilized,
          isQuickReport: m.is_quick_report,
          technicalControlType: m.technical_control_type,
          createdBy: m.created_by,
          creatorName: m.creator_name || 'Inconnu',
          modifiedBy: m.modified_by,
          createdAt: m.created_at,
          modifiedAt: m.modified_at,
        }));

        res.json(mappedMaintenances);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.post(
    '/api/maintenances',
    authenticateToken,
    requireNotReadOnly,
    validate(maintenanceSchema),
    (req, res) => {
      try {
        const maintenance = req.body;

        // Certains clients (mobile) n'envoient pas d'id : en générer un pour
        // éviter une ligne avec id NULL (impossible à modifier/supprimer).
        if (maintenance.id === undefined || maintenance.id === null || maintenance.id === '') {
          maintenance.id = Date.now();
        }

        // Vérifier permissions (admin, can_manage_vehicle_maintenance ou legacy can_manage_maintenance)
        const canFullAccess = hasMaintenanceFullAccess(req.user.id, req.user.isAdmin);

        // Les utilisateurs sans permission ne peuvent créer que des signalements
        if (!canFullAccess && maintenance.status !== 'reported') {
          return res.status(403).json({
            error: 'Accès refusé',
            message:
              'Vous ne pouvez que signaler des pannes. Pour programmer une intervention, contactez un administrateur.',
          });
        }

        const stmt = db.prepare(`
      INSERT INTO maintenances (id, vehicle_id, vehicle_name, type, status, date, end_date, 
                               start_date_period, end_date_period,
                               description, garage_id, cost, mileage, notes, is_immobilized, 
                               is_quick_report, technical_control_type, created_by, modified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

        // Résoudre les champs date (supporte camelCase ET snake_case depuis toSnakeCase)
        const resolvedDate =
          maintenance.start_date || maintenance.startDate || maintenance.date || null;
        const resolvedEndDate = maintenance.end_date || maintenance.endDate || resolvedDate;

        const createMaintenance = db.transaction(() => {
          stmt.run(
            maintenance.id,
            maintenance.vehicle_id,
            maintenance.vehicle_name || '',
            maintenance.type || 'other',
            maintenance.status || 'pending',
            resolvedDate,
            resolvedEndDate,
            maintenance.start_date_period || 'AM',
            maintenance.end_date_period || 'PM',
            maintenance.description || '',
            maintenance.garage_id || null,
            maintenance.cost || null,
            maintenance.mileage || null,
            maintenance.notes || '',
            maintenance.is_immobilized ? 1 : 0,
            maintenance.is_quick_report ? 1 : 0,
            maintenance.technical_control_type || null,
            req.user.id,
            req.user.id,
          );

          addToHistory(
            'maintenance',
            maintenance.id,
            'created',
            maintenance,
            req.user.id,
            req.user.name,
          );

          const veh = db
            .prepare('SELECT kilometrage, name FROM vehicles WHERE id = ?')
            .get(maintenance.vehicle_id);

          // Si un kilométrage est renseigné, mettre à jour le véhicule et ajouter un relevé dans l'historique
          if (maintenance.mileage && parseInt(maintenance.mileage, 10) > 0) {
            const vehicleId = maintenance.vehicle_id;
            const newKm = parseInt(maintenance.mileage, 10);
            const oldKm = veh ? veh.kilometrage || 0 : 0;

            if (newKm !== oldKm) {
              db.prepare(
                'UPDATE vehicles SET kilometrage = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
              ).run(newKm, req.user.id, vehicleId);

              addToHistory(
                'vehicle',
                vehicleId,
                'mileage_update',
                JSON.stringify({
                  description: 'Relevé kilométrique (maintenance)',
                  oldKilometrage: oldKm,
                  newKilometrage: newKm,
                  maintenanceId: maintenance.id,
                  vehicleName: veh?.name || '',
                  date: new Date().toISOString(),
                }),
                req.user.id,
                req.user.name,
              );
            }
          }

          return veh?.name || 'Véhicule inconnu';
        });

        const vehicleName = createMaintenance();

        // Alerte email maintenance / contrôle technique (best-effort hors transaction)
        try {
          alertMaintenanceCreated(db, maintenance, vehicleName, req.user.name);
        } catch (emailErr) {
          logger.warn('Alerte email maintenance:', emailErr.message);
        }

        invalidateEntity('maintenances');
        res.status(201).json({ success: true, id: maintenance.id });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.put(
    '/api/maintenances/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(maintenanceSchema),
    (req, res) => {
      try {
        const maintenance = req.body;

        // Vérifier permissions (can_manage_vehicle_maintenance ou legacy can_manage_maintenance)
        const canFullAccess = hasMaintenanceFullAccess(req.user.id, req.user.isAdmin);

        // Utilisateurs avec permission maintenance = accès complet, sinon restrictions
        if (!canFullAccess) {
          const existing = db
            .prepare('SELECT created_by, status FROM maintenances WHERE id = ?')
            .get(req.params.id);

          if (!existing) {
            return res.status(404).json({ success: false, error: 'Maintenance introuvable' });
          }

          // Les non-autorisés peuvent uniquement modifier leurs propres signalements
          if (existing.created_by !== req.user.id) {
            return res.status(403).json({
              error: 'Accès refusé',
              message: 'Vous ne pouvez modifier que vos propres signalements.',
            });
          }

          // Autoriser uniquement la clôture de son propre signalement pour les non-autorisés.
          const wantsStatusChange = maintenance.status !== existing.status;
          const isOwnClosureAllowed =
            maintenance.status === 'completed' &&
            (existing.status === 'reported' || existing.status === 'pending');

          if (wantsStatusChange && !isOwnClosureAllowed) {
            return res.status(403).json({
              error: 'Accès refusé',
              message:
                'Seuls les administrateurs peuvent changer le statut, sauf clôture de votre propre signalement.',
            });
          }
        }

        const stmt = db.prepare(`
      UPDATE maintenances 
      SET vehicle_id = ?, type = ?, status = ?, date = ?, end_date = ?, 
          start_date_period = ?, end_date_period = ?,
          description = ?, garage_id = ?, cost = ?, mileage = ?, notes = ?, is_immobilized = ?,
          is_quick_report = ?, technical_control_type = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);

        // Résoudre les champs date (supporte camelCase ET snake_case depuis toSnakeCase)
        const resolvedDate =
          maintenance.startDate || maintenance.start_date || maintenance.date || null;
        const resolvedEndDate = maintenance.endDate || maintenance.end_date || resolvedDate;

        const updateMaintenance = db.transaction(() => {
          stmt.run(
            maintenance.vehicleId || maintenance.vehicle_id,
            maintenance.type,
            maintenance.status,
            resolvedDate,
            resolvedEndDate,
            maintenance.startDatePeriod || maintenance.start_date_period || 'AM',
            maintenance.endDatePeriod || maintenance.end_date_period || 'PM',
            maintenance.description,
            maintenance.garageId || maintenance.garage_id || null,
            maintenance.cost || null,
            maintenance.mileage || null,
            maintenance.notes || null,
            maintenance.isImmobilized || maintenance.is_immobilized ? 1 : 0,
            maintenance.isQuickReport || maintenance.is_quick_report ? 1 : 0,
            maintenance.technicalControlType || maintenance.technical_control_type || null,
            req.user.id,
            req.params.id,
          );

          // Si l'intervention est de type technical_inspection et passe à "completed",
          // mettre à jour la deadline du contrôle technique correspondant
          if (
            maintenance.type === 'technical_inspection' &&
            maintenance.status === 'completed' &&
            (maintenance.technicalControlType || maintenance.technical_control_type)
          ) {
            const vehicleId = maintenance.vehicleId || maintenance.vehicle_id;
            const controlType =
              maintenance.technicalControlType || maintenance.technical_control_type;
            const completionDate =
              maintenance.endDate ||
              maintenance.end_date ||
              maintenance.startDate ||
              maintenance.date;

            // Récupérer le véhicule pour mettre à jour ses contrôles techniques
            const vehicle = db
              .prepare('SELECT controles_techniques FROM vehicles WHERE id = ?')
              .get(vehicleId);

            if (vehicle) {
              let controles = [];
              try {
                controles = vehicle.controles_techniques
                  ? JSON.parse(vehicle.controles_techniques)
                  : [];
              } catch (e) {
                logger.error('Erreur parsing controles_techniques:', e);
              }

              // Trouver le contrôle correspondant
              const controleIndex = controles.findIndex((c) => c.type === controlType);

              if (controleIndex >= 0) {
                // Calculer la nouvelle deadline selon le type de contrôle
                const periodicDelays = {
                  VL: 24, // 24 mois
                  PL: 12, // 12 mois
                  SEMI: 12, // 12 mois
                  SCENE: 12, // 12 mois
                  POLLUTION: 12, // 12 mois
                  HAYON: 6, // 6 mois
                  TACHYGRAPHE: 24, // 24 mois
                  LIMITEUR: 12, // 12 mois
                };

                const delayMonths = periodicDelays[controlType] || 12;
                const date = new Date(completionDate);
                date.setMonth(date.getMonth() + delayMonths);
                const newDeadline = date.toISOString().split('T')[0];

                // Mettre à jour le contrôle
                controles[controleIndex] = {
                  ...controles[controleIndex],
                  date: completionDate,
                  deadline: newDeadline,
                };

                // Sauvegarder les contrôles mis à jour
                const updateStmt = db.prepare(
                  'UPDATE vehicles SET controles_techniques = ? WHERE id = ?',
                );
                updateStmt.run(JSON.stringify(controles), vehicleId);

                logger.info(
                  `✅ Deadline CT ${controlType} mise à jour pour véhicule ${vehicleId}: ${newDeadline}`,
                );
              }
            }
          }

          addToHistory(
            'maintenance',
            req.params.id,
            'updated',
            maintenance,
            req.user.id,
            req.user.name,
          );

          // Si un kilométrage est renseigné, mettre à jour le véhicule et ajouter un relevé dans l'historique
          if (maintenance.mileage && parseInt(maintenance.mileage, 10) > 0) {
            const vehicleId = maintenance.vehicleId || maintenance.vehicle_id;
            const newKm = parseInt(maintenance.mileage, 10);
            const oldVehicle = db
              .prepare('SELECT kilometrage, name FROM vehicles WHERE id = ?')
              .get(vehicleId);
            const oldKm = oldVehicle ? oldVehicle.kilometrage || 0 : 0;

            if (newKm !== oldKm) {
              db.prepare(
                'UPDATE vehicles SET kilometrage = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP WHERE id = ?',
              ).run(newKm, req.user.id, vehicleId);

              addToHistory(
                'vehicle',
                vehicleId,
                'mileage_update',
                JSON.stringify({
                  description: 'Relevé kilométrique (maintenance)',
                  oldKilometrage: oldKm,
                  newKilometrage: newKm,
                  maintenanceId: req.params.id,
                  vehicleName: oldVehicle?.name || '',
                  date: new Date().toISOString(),
                }),
                req.user.id,
                req.user.name,
              );
            }
          }

          return db.prepare('SELECT * FROM maintenances WHERE id = ?').get(req.params.id);
        });

        const saved = updateMaintenance();

        invalidateEntity('maintenances');
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.delete('/api/maintenances/:id', authenticateToken, requireMaintenanceAccess, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const result = db.prepare('DELETE FROM maintenances WHERE id = ?').run(req.params.id);
      if (result.changes === 0)
        return res.status(404).json({ success: false, error: 'Maintenance non trouvée' });

      addToHistory('maintenance', req.params.id, 'deleted', null, req.user.id, req.user.name);
      invalidateEntity('maintenances');

      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
