// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel — Rapport groupé et temps d'utilisation (extrait de equipmentRoutes.js)
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';

export function setupEquipmentUsageRoutes(app, authenticateToken) {
  // POST /api/equipment/report — détails groupés des équipements sélectionnés
  app.post('/api/equipment/report', authenticateToken, (req, res) => {
    try {
      const ids = req.body?.equipment_ids;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        ids.length > 5000 ||
        ids.some((id) => !Number.isInteger(Number(id)) || Number(id) <= 0)
      ) {
        return res.status(400).json({
          success: false,
          error: 'La sélection doit contenir entre 1 et 5000 identifiants valides',
        });
      }

      const uniqueIds = [...new Set(ids.map(Number))];
      const equipment = [];
      const usageHistory = [];
      const interventions = [];
      const chunkSize = 500;
      for (let index = 0; index < uniqueIds.length; index += chunkSize) {
        const chunk = uniqueIds.slice(index, index + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        equipment.push(
          ...db
            .prepare(
              `SELECT id, name, reference, brand, uid, serial_number, numero_mag, stock_quantity
               FROM equipment WHERE id IN (${placeholders})`,
            )
            .all(...chunk),
        );
        usageHistory.push(
          ...db
            .prepare(
              `SELECT equipment_id, usage_date, hours
               FROM equipment_usage_history
               WHERE equipment_id IN (${placeholders})
               ORDER BY usage_date DESC, id DESC`,
            )
            .all(...chunk),
        );
        interventions.push(
          ...db
            .prepare(
              `SELECT equipment_id, title, status, type, created_at, resolved_at, resolution
               FROM sav_tickets
               WHERE equipment_id IN (${placeholders})
               ORDER BY created_at DESC, id DESC`,
            )
            .all(...chunk),
        );
      }

      const usageByEquipment = new Map();
      for (const record of usageHistory) {
        const records = usageByEquipment.get(record.equipment_id) || [];
        records.push(record);
        usageByEquipment.set(record.equipment_id, records);
      }
      const interventionsByEquipment = new Map();
      for (const intervention of interventions) {
        const records = interventionsByEquipment.get(intervention.equipment_id) || [];
        records.push(intervention);
        interventionsByEquipment.set(intervention.equipment_id, records);
      }

      res.json({
        success: true,
        data: equipment.map((item) => ({
          ...item,
          usage_history: usageByEquipment.get(item.id) || [],
          interventions: interventionsByEquipment.get(item.id) || [],
        })),
      });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment/:id/usage-time — historique des relevés horaires
  app.get('/api/equipment/:id/usage-time', authenticateToken, (req, res) => {
    try {
      const equipment = db
        .prepare('SELECT id, is_serialized, serial_number FROM equipment WHERE id = ?')
        .get(req.params.id);
      if (!equipment)
        return res.status(404).json({ success: false, error: 'Équipement non trouvé' });
      if (!equipment.is_serialized && !equipment.serial_number?.trim())
        return res.status(400).json({
          success: false,
          error: "Le temps d'utilisation est réservé aux équipements sérialisés",
        });

      const records = db
        .prepare(
          `SELECT h.id, h.usage_date, h.hours, h.created_at, u.name AS recorded_by_name
           FROM equipment_usage_history h
           LEFT JOIN users u ON u.id = h.recorded_by
           WHERE h.equipment_id = ?
           ORDER BY h.usage_date DESC, h.id DESC`,
        )
        .all(req.params.id);
      res.json({ success: true, data: records });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/equipment/:id/usage-time — enregistrer un relevé manuel
  app.post('/api/equipment/:id/usage-time', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const equipment = db
        .prepare('SELECT id, is_serialized, serial_number FROM equipment WHERE id = ?')
        .get(req.params.id);
      if (!equipment)
        return res.status(404).json({ success: false, error: 'Équipement non trouvé' });
      if (!equipment.is_serialized && !equipment.serial_number?.trim())
        return res.status(400).json({
          success: false,
          error: "Le temps d'utilisation est réservé aux équipements sérialisés",
        });

      const { usage_date, hours } = req.body || {};
      const dateParts =
        typeof usage_date === 'string' && usage_date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const parsedDate = dateParts ? new Date(`${usage_date}T00:00:00Z`) : null;
      const validDate =
        dateParts &&
        Number.isFinite(parsedDate.getTime()) &&
        parsedDate.toISOString().slice(0, 10) === usage_date;
      if (!validDate)
        return res.status(400).json({ success: false, error: 'Date de relevé invalide' });
      if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0)
        return res.status(400).json({
          success: false,
          error: 'Le temps d’utilisation doit être un nombre positif ou nul',
        });

      const result = db
        .prepare(
          `INSERT INTO equipment_usage_history (equipment_id, usage_date, hours, recorded_by)
           VALUES (?, ?, ?, ?)`,
        )
        .run(equipment.id, usage_date, hours, req.user.id);
      const record = db
        .prepare(
          `SELECT h.id, h.usage_date, h.hours, h.created_at, u.name AS recorded_by_name
           FROM equipment_usage_history h
           LEFT JOIN users u ON u.id = h.recorded_by
           WHERE h.id = ?`,
        )
        .get(result.lastInsertRowid);
      res.status(201).json({ success: true, data: record });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
