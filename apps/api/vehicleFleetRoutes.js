// ═══════════════════════════════════════════════════════════════
// Module Véhicules — Routes flotte (/api/vehicles).
// Extraites de vehicleRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, invalidateEntity, listCache } from './cache.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { vehicleSchema } from './schemas/vehicles.js';

export function setupVehicleFleetRoutes(app, authenticateToken, requireAdmin) {
  // ============ VÉHICULES ============

  app.get(
    '/api/vehicles',
    authenticateToken,
    cacheMiddleware(listCache, () => 'vehicles', 30_000),
    (req, res) => {
      try {
        const parsePositiveInt = (value, fallback) => {
          const parsed = Number.parseInt(value, 10);
          return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
        };
        const parseNonNegativeInt = (value, fallback) => {
          const parsed = Number.parseInt(value, 10);
          return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
        };

        const pageSize = Math.min(
          parsePositiveInt(req.query.pageSize ?? req.query.limit, 5000),
          5000,
        );
        const page = parsePositiveInt(req.query.page, 1);
        const hasOffset = req.query.offset !== undefined;
        const offset = hasOffset ? parseNonNegativeInt(req.query.offset, 0) : (page - 1) * pageSize;

        const stmt = db.prepare('SELECT * FROM vehicles ORDER BY order_index ASC LIMIT ? OFFSET ?');
        const vehicles = stmt.all(pageSize, offset);

        // Mapper snake_case vers camelCase pour le frontend
        const mappedVehicles = vehicles.map((v) => ({
          id: v.id,
          name: v.name,
          type: v.type,
          category: v.category,
          registration: v.registration,
          brand: v.brand,
          model: v.model,
          year: v.year,
          color: v.color,
          vin: v.vin,
          status: v.status,
          notes: v.notes,
          photo: v.photo,
          lastMaintenanceDate: v.last_maintenance_date,
          lastMaintenanceKm: v.last_maintenance_km,
          mileageHistory: v.mileage_history,
          controlesTechniques: v.controles_techniques,
          kilometrage: v.kilometrage,
          assigned_to: v.assigned_to,
          pupitre: v.pupitre,
          isInsured: v.is_insured,
          insuranceCompany: v.insurance_company,
          insuranceNumber: v.insurance_number,
          insuranceExpiry: v.insurance_expiry,
          isLocation: v.is_location ? true : false,
          dailyRate: v.daily_rate || 0,
          weeklyRate: v.weekly_rate || 0,
          monthlyRate: v.monthly_rate || 0,
          orderIndex: v.order_index || 0,
          latitude: v.latitude,
          longitude: v.longitude,
          locationUpdatedAt: v.location_updated_at,
        }));

        res.json(mappedVehicles);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.post(
    '/api/vehicles',
    authenticateToken,
    requireAdmin,
    validate(vehicleSchema),
    (req, res) => {
      try {
        const vehicle = req.body;
        const stmt = db.prepare(`
      INSERT INTO vehicles (id, name, type, category, registration, brand, model, year, color, vin, status, notes, photo,
        last_maintenance_date, last_maintenance_km, controles_techniques, kilometrage, mileage_history, assigned_to, pupitre,
        is_insured, insurance_company, insurance_number, insurance_expiry,
        is_location, daily_rate, weekly_rate, monthly_rate, order_index,
        latitude, longitude, location_updated_at, created_by, modified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
        stmt.run(
          vehicle.id,
          vehicle.name,
          vehicle.type,
          vehicle.category || null,
          vehicle.registration,
          vehicle.brand || '',
          vehicle.model || '',
          vehicle.year || null,
          vehicle.color || '',
          vehicle.vin || '',
          vehicle.status || 'available',
          vehicle.notes || '',
          vehicle.photo || '',
          vehicle.last_maintenance_date || null,
          vehicle.last_maintenance_km || null,
          vehicle.controles_techniques || null,
          vehicle.kilometrage || null,
          vehicle.mileage_history || null,
          vehicle.assigned_to || null,
          vehicle.pupitre || null,
          vehicle.is_insured ? 1 : 0,
          vehicle.insurance_company || '',
          vehicle.insurance_number || '',
          vehicle.insurance_expiry || null,
          vehicle.is_location ? 1 : 0,
          vehicle.daily_rate || 0,
          vehicle.weekly_rate || 0,
          vehicle.monthly_rate || 0,
          vehicle.order_index || 0,
          vehicle.latitude || null,
          vehicle.longitude || null,
          vehicle.location_updated_at || null,
          req.user.id,
          req.user.id,
        );

        addToHistory('vehicle', vehicle.id, 'created', vehicle, req.user.id, req.user.name);
        invalidateEntity('vehicles');

        const saved = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicle.id);
        res.json(saved);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.put(
    '/api/vehicles/:id',
    authenticateToken,
    requireAdmin,
    validate(vehicleSchema),
    (req, res) => {
      try {
        const vehicle = req.body;

        // Validation kilométrage : doit être >= au kilométrage actuel
        if (vehicle.kilometrage != null) {
          const current = db
            .prepare('SELECT kilometrage FROM vehicles WHERE id = ?')
            .get(req.params.id);
          const currentKm = current?.kilometrage || 0;
          const newKm = parseInt(vehicle.kilometrage) || 0;
          if (newKm > 0 && currentKm > 0 && newKm < currentKm) {
            return res.status(400).json({
              error: `Le kilométrage (${newKm} km) ne peut pas être inférieur au kilométrage actuel (${currentKm} km)`,
            });
          }
        }

        const stmt = db.prepare(`
      UPDATE vehicles SET name = ?, type = ?, category = ?, registration = ?, brand = ?, model = ?, year = ?,
        color = ?, vin = ?, status = ?, notes = ?, photo = ?,
        last_maintenance_date = ?, last_maintenance_km = ?, controles_techniques = ?, kilometrage = ?, mileage_history = ?,
        assigned_to = ?, pupitre = ?,
        is_insured = ?, insurance_company = ?, insurance_number = ?, insurance_expiry = ?,
        is_location = ?, daily_rate = ?, weekly_rate = ?, monthly_rate = ?, order_index = ?,
        latitude = ?, longitude = ?, location_updated_at = ?,
        modified_by = ?, modified_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
        stmt.run(
          vehicle.name,
          vehicle.type,
          vehicle.category || null,
          vehicle.registration,
          vehicle.brand || '',
          vehicle.model || '',
          vehicle.year || null,
          vehicle.color || '',
          vehicle.vin || '',
          vehicle.status || 'available',
          vehicle.notes || '',
          vehicle.photo || '',
          vehicle.last_maintenance_date || null,
          vehicle.last_maintenance_km || null,
          vehicle.controles_techniques || null,
          vehicle.kilometrage || null,
          vehicle.mileage_history || null,
          vehicle.assigned_to || null,
          vehicle.pupitre || null,
          vehicle.is_insured ? 1 : 0,
          vehicle.insurance_company || '',
          vehicle.insurance_number || '',
          vehicle.insurance_expiry || null,
          vehicle.is_location ? 1 : 0,
          vehicle.daily_rate || 0,
          vehicle.weekly_rate || 0,
          vehicle.monthly_rate || 0,
          vehicle.order_index || 0,
          vehicle.latitude || null,
          vehicle.longitude || null,
          vehicle.location_updated_at || null,
          req.user.id,
          req.params.id,
        );

        addToHistory('vehicle', req.params.id, 'updated', vehicle, req.user.id, req.user.name);
        invalidateEntity('vehicles');

        const saved = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(req.params.id);
        res.json(saved);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  app.delete('/api/vehicles/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const result = db.prepare('DELETE FROM vehicles WHERE id = ?').run(req.params.id);
      if (result.changes === 0)
        return res.status(404).json({ success: false, error: 'Véhicule non trouvé' });

      addToHistory('vehicle', req.params.id, 'deleted', null, req.user.id, req.user.name);
      invalidateEntity('vehicles');

      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
