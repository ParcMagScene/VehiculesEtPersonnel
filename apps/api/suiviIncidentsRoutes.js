// ═══════════════════════════════════════════════════════════════
// Module Suivi du personnel — Tickets et synthèses d'incidents
// Extrait de suiviRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { incidentTicketUpsertSchema } from './schemas/suivi.js';
import {
  getAffaireIncidentBase,
  getWeekBounds,
  safeJsonParseArray,
} from './suiviRoutes/_helpers.js';

export function setupSuiviIncidentRoutes(app, authenticateToken) {
  const trackingIncidentColumns = db
    .prepare('PRAGMA table_info(tracking_incident_entries)')
    .all()
    .map((c) => c.name);
  const hasTrackingIncidentVehicleIdText = trackingIncidentColumns.includes('vehicle_id_text');

  const normalizeIncidentVehicleInput = (item) => {
    const directTextId = String(item?.vehicle_id_text || '').trim();
    if (directTextId) return directTextId;

    const legacyId = item?.vehicle_id;
    if (legacyId === null || legacyId === undefined || legacyId === '') return null;
    return String(legacyId).trim();
  };

  const resolveVehicleIdText = (item) => {
    const candidate = normalizeIncidentVehicleInput(item);
    if (!candidate) return null;

    const numericCandidate = Number(candidate);
    const resolved = db
      .prepare(
        `SELECT id
       FROM vehicles
       WHERE id = ?
          OR (? IS NOT NULL AND CAST(id AS INTEGER) = ?)
       ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END
       LIMIT 1`,
      )
      .get(
        candidate,
        Number.isFinite(numericCandidate) ? numericCandidate : null,
        Number.isFinite(numericCandidate) ? numericCandidate : null,
        candidate,
      );

    return resolved?.id || null;
  };

  // ─── GET /api/suivi/incidents/affaire/:affaireNum/base ─── Préremplissage ticket incident
  app.get('/api/suivi/incidents/affaire/:affaireNum/base', authenticateToken, (req, res) => {
    try {
      const affaireNum = String(req.params.affaireNum || '').trim();
      if (!affaireNum) {
        return res.status(400).json({ success: false, error: 'Numéro affaire requis' });
      }
      const base = getAffaireIncidentBase(affaireNum);
      res.json(base);
    } catch (error) {
      logger.error('GET /api/suivi/incidents/affaire/:affaireNum/base error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/incidents/tickets/:week ─── Tickets incidents d'une semaine
  app.get('/api/suivi/incidents/tickets/:week', authenticateToken, (req, res) => {
    try {
      const weekKey = String(req.params.week || '').trim();
      if (!/^\d{4}-W\d{2}$/.test(weekKey)) {
        return res
          .status(400)
          .json({ success: false, error: 'Format semaine invalide (YYYY-Wnn)' });
      }

      const tickets = db
        .prepare(
          `SELECT *
           FROM tracking_incident_tickets
           WHERE week_key = ?
           ORDER BY COALESCE(incident_date, period_start_date) DESC,
                    created_at DESC,
                    affaire_num ASC`,
        )
        .all(weekKey)
        .map((t) => ({
          ...t,
          is_tournee: Boolean(t.is_tournee),
          linked_reservations: safeJsonParseArray(t.linked_reservations_json),
          linked_personnel: safeJsonParseArray(t.linked_personnel_json),
        }));

      const ticketIds = tickets.map((t) => t.id);
      let entries = [];
      if (ticketIds.length > 0) {
        const placeholders = ticketIds.map(() => '?').join(',');
        entries = db
          .prepare(
            hasTrackingIncidentVehicleIdText
              ? `SELECT ie.*, p.first_name, p.last_name,
                        COALESCE(NULLIF(TRIM(ie.vehicle_id_text), ''), CAST(ie.vehicle_id AS TEXT)) AS resolved_vehicle_id_text,
                        v.name AS resolved_vehicle_name
                 FROM tracking_incident_entries ie
                 LEFT JOIN persons p ON p.id = ie.reporter_person_id
                 LEFT JOIN vehicles v ON v.id = COALESCE(NULLIF(TRIM(ie.vehicle_id_text), ''), CAST(ie.vehicle_id AS TEXT))
                 WHERE ie.ticket_id IN (${placeholders})
                 ORDER BY ie.created_at ASC`
              : `SELECT ie.*, p.first_name, p.last_name,
                        CASE WHEN ie.vehicle_id IS NULL THEN NULL ELSE CAST(ie.vehicle_id AS TEXT) END AS resolved_vehicle_id_text,
                        v.name AS resolved_vehicle_name
                 FROM tracking_incident_entries ie
                 LEFT JOIN persons p ON p.id = ie.reporter_person_id
                 LEFT JOIN vehicles v ON v.id = CAST(ie.vehicle_id AS TEXT)
                 WHERE ie.ticket_id IN (${placeholders})
                 ORDER BY ie.created_at ASC`,
          )
          .all(...ticketIds)
          .map((e) => ({
            ...e,
            vehicle_id_text: String(e.resolved_vehicle_id_text || '').trim() || null,
            vehicle_name_snapshot:
              String(e.vehicle_name_snapshot || '').trim() ||
              String(e.resolved_vehicle_name || '').trim(),
            reporter_name:
              [e.first_name, e.last_name].filter(Boolean).join(' ').trim() ||
              e.reporter_name_snapshot ||
              '',
          }));
      }

      const entriesByTicket = new Map();
      for (const e of entries) {
        if (!entriesByTicket.has(e.ticket_id)) entriesByTicket.set(e.ticket_id, []);
        entriesByTicket.get(e.ticket_id).push(e);
      }

      const payload = tickets.map((t) => ({
        ...t,
        incidents: entriesByTicket.get(t.id) || [],
      }));
      res.json({ week_key: weekKey, tickets: payload });
    } catch (error) {
      logger.error('GET /api/suivi/incidents/tickets/:week error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── POST /api/suivi/incidents/tickets ─── Création/MàJ d'un ticket hebdomadaire
  app.post(
    '/api/suivi/incidents/tickets',
    authenticateToken,
    requireNotReadOnly,
    validate(incidentTicketUpsertSchema),
    (req, res) => {
      try {
        const data = req.body;
        const weekKey = String(data.week_key || '').trim();
        const affaireNum = String(data.affaire_num || '').trim();
        if (!weekKey || !affaireNum) {
          return res.status(400).json({ success: false, error: 'week_key et affaire_num requis' });
        }

        const bounds = getWeekBounds(weekKey);

        // Mode édition explicite : id fourni ⇒ on met à jour CE ticket précis.
        // Sinon : on crée toujours un nouveau ticket (plusieurs tickets autorisés
        // pour une même semaine + affaire, chacun étant daté).
        const requestedId = String(data.id || '').trim();
        const existing = requestedId
          ? db
              .prepare(
                `SELECT *
                 FROM tracking_incident_tickets
                 WHERE id = ?`,
              )
              .get(requestedId)
          : null;

        const base = getAffaireIncidentBase(affaireNum);
        const linkedReservations = Array.isArray(data.linked_reservations)
          ? data.linked_reservations
          : base.linked_reservations;
        const linkedPersonnel = Array.isArray(data.linked_personnel)
          ? data.linked_personnel
          : base.linked_personnel;

        const ticketId = existing?.id || crypto.randomUUID().replace(/-/g, '');

        // incident_date : valeur fournie OU date du jour par défaut
        const incidentDate =
          data.incident_date && /^\d{4}-\d{2}-\d{2}$/.test(data.incident_date)
            ? data.incident_date
            : new Date().toISOString().slice(0, 10);

        if (existing) {
          db.prepare(
            `UPDATE tracking_incident_tickets
             SET period_start_date = ?,
                 period_end_date = ?,
                 affaire_name = ?,
                 incident_date = ?,
                 affaire_start_date = ?,
                 affaire_end_date = ?,
                 is_tournee = ?,
                 linked_reservations_json = ?,
                 linked_personnel_json = ?,
                 notes = ?,
                 modified_by = ?,
                 modified_at = datetime('now')
             WHERE id = ?`,
          ).run(
            bounds.start,
            bounds.end,
            data.affaire_name || base.affaire_name || affaireNum,
            incidentDate,
            data.affaire_start_date ?? base.affaire_start_date,
            data.affaire_end_date ?? base.affaire_end_date,
            data.is_tournee === undefined ? (base.is_tournee ? 1 : 0) : data.is_tournee ? 1 : 0,
            JSON.stringify(linkedReservations),
            JSON.stringify(linkedPersonnel),
            data.notes || '',
            req.user.id,
            ticketId,
          );
        } else {
          db.prepare(
            `INSERT INTO tracking_incident_tickets (
               id, week_key, period_start_date, period_end_date,
               affaire_num, affaire_name, incident_date,
               affaire_start_date, affaire_end_date,
               is_tournee, linked_reservations_json, linked_personnel_json, notes,
               created_by, modified_by
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            ticketId,
            weekKey,
            bounds.start,
            bounds.end,
            affaireNum,
            data.affaire_name || base.affaire_name || affaireNum,
            incidentDate,
            data.affaire_start_date ?? base.affaire_start_date,
            data.affaire_end_date ?? base.affaire_end_date,
            data.is_tournee === undefined ? (base.is_tournee ? 1 : 0) : data.is_tournee ? 1 : 0,
            JSON.stringify(linkedReservations),
            JSON.stringify(linkedPersonnel),
            data.notes || '',
            req.user.id,
            req.user.id,
          );
        }

        db.prepare('DELETE FROM tracking_incident_entries WHERE ticket_id = ?').run(ticketId);

        const createVehicleBreakdownReportIfNeeded = (item) => {
          if (item.incident_type !== 'vehicle_problem') return item.linked_maintenance_id || null;

          const vehicleIdText = resolveVehicleIdText(item);
          if (!vehicleIdText) return item.linked_maintenance_id || null;

          const existingMaintenanceId = String(item.linked_maintenance_id || '').trim();
          if (existingMaintenanceId) {
            const existing = db
              .prepare('SELECT id FROM maintenances WHERE id = ?')
              .get(existingMaintenanceId);
            if (existing?.id) return existing.id;
          }

          const vehicle = db
            .prepare('SELECT id, name FROM vehicles WHERE id = ?')
            .get(vehicleIdText);
          if (!vehicle?.id) return null;

          const maintenanceId = crypto.randomUUID().replace(/-/g, '');
          const reportDate = bounds.end;
          const vehicleName =
            String(item.vehicle_name_snapshot || '').trim() || String(vehicle.name || '').trim();
          const reportDescription = String(item.description || '').trim();

          db.prepare(
            `INSERT INTO maintenances (id, vehicle_id, vehicle_name, type, status, date, end_date,
                                       start_date_period, end_date_period,
                                       description, garage_id, cost, mileage, notes, is_immobilized,
                                       is_quick_report, technical_control_type, created_by, modified_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            maintenanceId,
            vehicle.id,
            vehicleName,
            'other',
            'reported',
            reportDate,
            reportDate,
            'AM',
            'PM',
            reportDescription,
            null,
            null,
            null,
            `Signalement créé automatiquement depuis incident suivi (${weekKey} / ${affaireNum})`,
            0,
            1,
            null,
            req.user.id,
            req.user.id,
          );

          return maintenanceId;
        };

        const insertIncident = db.prepare(
          hasTrackingIncidentVehicleIdText
            ? `INSERT INTO tracking_incident_entries (
                 id, ticket_id, incident_type, description,
                 reporter_person_id, reporter_name_snapshot,
                 vehicle_id, vehicle_id_text, vehicle_name_snapshot, linked_maintenance_id,
                 created_by, modified_by
               )
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            : `INSERT INTO tracking_incident_entries (
                 id, ticket_id, incident_type, description,
                 reporter_person_id, reporter_name_snapshot,
                 vehicle_id, vehicle_name_snapshot, linked_maintenance_id,
                 created_by, modified_by
               )
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );

        const addAll = db.transaction((items) => {
          for (const item of items) {
            const reporterId =
              item.reporter_person_id === null || item.reporter_person_id === undefined
                ? null
                : Number(item.reporter_person_id);
            let reporterSnapshot = '';
            if (reporterId) {
              const p = db
                .prepare('SELECT first_name, last_name FROM persons WHERE id = ?')
                .get(reporterId);
              reporterSnapshot = [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim();
            }

            const requestedVehicleInput = normalizeIncidentVehicleInput(item);
            const vehicleIdText = resolveVehicleIdText(item);
            if (requestedVehicleInput && !vehicleIdText) {
              const err = new Error(`Véhicule introuvable: ${requestedVehicleInput}`);
              err.statusCode = 400;
              throw err;
            }
            const vehicleSnapshot = String(item.vehicle_name_snapshot || '').trim();
            const linkedMaintenanceId = createVehicleBreakdownReportIfNeeded(item);

            if (hasTrackingIncidentVehicleIdText) {
              insertIncident.run(
                crypto.randomUUID().replace(/-/g, ''),
                ticketId,
                item.incident_type,
                item.description || '',
                reporterId,
                reporterSnapshot,
                null,
                vehicleIdText,
                vehicleSnapshot,
                linkedMaintenanceId,
                req.user.id,
                req.user.id,
              );
            } else {
              const legacyVehicleId = Number(item.vehicle_id);
              insertIncident.run(
                crypto.randomUUID().replace(/-/g, ''),
                ticketId,
                item.incident_type,
                item.description || '',
                reporterId,
                reporterSnapshot,
                Number.isFinite(legacyVehicleId) ? legacyVehicleId : null,
                vehicleSnapshot,
                linkedMaintenanceId,
                req.user.id,
                req.user.id,
              );
            }
          }
        });

        addAll(Array.isArray(data.incidents) ? data.incidents : []);

        const saved = db
          .prepare('SELECT * FROM tracking_incident_tickets WHERE id = ?')
          .get(ticketId);
        const savedEntries = db
          .prepare(
            hasTrackingIncidentVehicleIdText
              ? `SELECT ie.*, p.first_name, p.last_name,
                        COALESCE(NULLIF(TRIM(ie.vehicle_id_text), ''), CAST(ie.vehicle_id AS TEXT)) AS resolved_vehicle_id_text,
                        v.name AS resolved_vehicle_name
                 FROM tracking_incident_entries ie
                 LEFT JOIN persons p ON p.id = ie.reporter_person_id
                 LEFT JOIN vehicles v ON v.id = COALESCE(NULLIF(TRIM(ie.vehicle_id_text), ''), CAST(ie.vehicle_id AS TEXT))
                 WHERE ie.ticket_id = ?
                 ORDER BY ie.created_at ASC`
              : `SELECT ie.*, p.first_name, p.last_name,
                        CASE WHEN ie.vehicle_id IS NULL THEN NULL ELSE CAST(ie.vehicle_id AS TEXT) END AS resolved_vehicle_id_text,
                        v.name AS resolved_vehicle_name
                 FROM tracking_incident_entries ie
                 LEFT JOIN persons p ON p.id = ie.reporter_person_id
                 LEFT JOIN vehicles v ON v.id = CAST(ie.vehicle_id AS TEXT)
                 WHERE ie.ticket_id = ?
                 ORDER BY ie.created_at ASC`,
          )
          .all(ticketId)
          .map((e) => ({
            ...e,
            vehicle_id_text: String(e.resolved_vehicle_id_text || '').trim() || null,
            vehicle_name_snapshot:
              String(e.vehicle_name_snapshot || '').trim() ||
              String(e.resolved_vehicle_name || '').trim(),
            reporter_name:
              [e.first_name, e.last_name].filter(Boolean).join(' ').trim() ||
              e.reporter_name_snapshot ||
              '',
          }));

        res.json({
          ...saved,
          is_tournee: Boolean(saved.is_tournee),
          linked_reservations: safeJsonParseArray(saved.linked_reservations_json),
          linked_personnel: safeJsonParseArray(saved.linked_personnel_json),
          incidents: savedEntries,
        });
      } catch (error) {
        logger.error('POST /api/suivi/incidents/tickets error:', error);
        if (error?.statusCode === 400) {
          return res.status(400).json({ success: false, error: error.message });
        }
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── DELETE /api/suivi/incidents/tickets/:ticketId ─── Supprimer un ticket incident
  app.delete(
    '/api/suivi/incidents/tickets/:ticketId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const ticketId = String(req.params.ticketId || '').trim();
        const existing = db
          .prepare('SELECT id FROM tracking_incident_tickets WHERE id = ?')
          .get(ticketId);
        if (!existing) {
          return res.status(404).json({ success: false, error: 'Ticket introuvable' });
        }
        db.prepare('DELETE FROM tracking_incident_tickets WHERE id = ?').run(ticketId);
        res.json({ success: true });
      } catch (error) {
        logger.error('DELETE /api/suivi/incidents/tickets/:ticketId error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
