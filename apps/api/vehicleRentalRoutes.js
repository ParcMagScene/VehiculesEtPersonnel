// ═══════════════════════════════════════════════════════════════
// Module Véhicules — Historique, calcul de prix et reporting location
// Extrait de vehicleRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db, { getHistory } from './database.js';
import logger from './logger.js';
import { calculateRentalPrice } from './vehicleRouteHelpers.js';

export function setupVehicleRentalRoutes(app, authenticateToken, requireAdmin) {
  // ============ HISTORIQUE ============

  app.get('/api/history/:entityType/:entityId', authenticateToken, (req, res) => {
    try {
      const history = getHistory(req.params.entityType, req.params.entityId);
      res.json(history);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ============ LOCATION — CALCUL PRIX PREVIEW ============

  app.get('/api/rental/calculate-price', authenticateToken, (req, res) => {
    try {
      const { vehicleId, startDate, startPeriod, endDate, endPeriod } = req.query;
      if (!vehicleId || !startDate || !endDate) {
        return res.status(400).json({ error: 'vehicleId, startDate et endDate requis' });
      }
      const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
      if (!vehicle) {
        return res.status(404).json({ error: 'Véhicule introuvable' });
      }
      const price = calculateRentalPrice(
        vehicle,
        startDate,
        startPeriod || 'AM',
        endDate,
        endPeriod || 'PM',
      );
      // Calculer le nombre de jours pour l'affichage
      const start = new Date(startDate);
      const end = new Date(endDate);
      let days = Math.round((end - start) / 86400000);
      if (days === 0) {
        days = (startPeriod || 'AM') === 'AM' && (endPeriod || 'PM') === 'PM' ? 1 : 0.5;
      } else {
        const sf = (startPeriod || 'AM') === 'AM' ? 1 : 0.5;
        const ef = (endPeriod || 'PM') === 'PM' ? 1 : 0.5;
        days = days - 1 + sf + ef;
      }
      res.json({
        price,
        days,
        dailyRate: vehicle.daily_rate || 0,
        weeklyRate: vehicle.weekly_rate || 0,
        monthlyRate: vehicle.monthly_rate || 0,
        isLocation: !!vehicle.is_location,
      });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ============ LOCATION — REPORTING ============

  app.get('/api/rental/reporting', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { startDate, endDate } = req.query;

      // Véhicules de location
      const locationVehicles = db
        .prepare(
          'SELECT id, name, type, registration, daily_rate, weekly_rate, monthly_rate FROM vehicles WHERE is_location = 1',
        )
        .all();

      // Filtrer les réservations par période si spécifiée
      let dateFilter = '';
      const params = [];
      if (startDate && endDate) {
        dateFilter = 'AND r.start_date <= ? AND r.end_date >= ?';
        params.push(endDate, startDate);
      }

      // Revenus par véhicule
      const revenueByVehicle = db
        .prepare(
          `
          SELECT v.id, v.name, v.type, v.registration,
                 COUNT(r.id) as reservation_count,
                 COALESCE(SUM(r.rental_price), 0) as total_revenue,
                 MIN(r.start_date) as first_reservation,
                 MAX(r.end_date) as last_reservation
          FROM vehicles v
          LEFT JOIN reservations r ON r.vehicle_id = v.id ${dateFilter}
          WHERE v.is_location = 1
          GROUP BY v.id
          ORDER BY total_revenue DESC
        `,
        )
        .all(...params);

      // Résumé global
      const totals = db
        .prepare(
          `
          SELECT COUNT(r.id) as total_reservations,
                 COALESCE(SUM(r.rental_price), 0) as total_revenue,
                 COUNT(DISTINCT r.vehicle_id) as active_vehicles,
                 COUNT(DISTINCT r.client_name) as unique_clients
          FROM reservations r
          JOIN vehicles v ON r.vehicle_id = v.id
          WHERE v.is_location = 1 ${dateFilter}
        `,
        )
        .get(...params);

      // Top clients
      const topClients = db
        .prepare(
          `
          SELECT r.client_name, COUNT(r.id) as reservation_count,
                 COALESCE(SUM(r.rental_price), 0) as total_spent
          FROM reservations r
          JOIN vehicles v ON r.vehicle_id = v.id
          WHERE v.is_location = 1 AND r.client_name != '' ${dateFilter}
          GROUP BY r.client_name
          ORDER BY total_spent DESC
          LIMIT 10
        `,
        )
        .all(...params);

      // Taux d'occupation (jours réservés vs jours de la période)
      let occupancyData = [];
      if (startDate && endDate) {
        const periodDays = Math.max(
          1,
          Math.round((new Date(endDate) - new Date(startDate)) / 86400000),
        );
        occupancyData = locationVehicles.map((v) => {
          const reservedDays = db
            .prepare(
              `
              SELECT COALESCE(SUM(
                CAST(julianday(MIN(end_date, ?)) - julianday(MAX(start_date, ?)) AS INTEGER) + 1
              ), 0) as days
              FROM reservations
              WHERE vehicle_id = ? AND start_date <= ? AND end_date >= ?
            `,
            )
            .get(endDate, startDate, v.id, endDate, startDate);
          return {
            vehicleId: v.id,
            vehicleName: v.name,
            reservedDays: Math.max(0, reservedDays.days),
            periodDays,
            occupancyRate: Math.round((Math.max(0, reservedDays.days) / periodDays) * 100),
          };
        });
      }

      res.json({
        vehicles: locationVehicles.map((v) => ({
          id: v.id,
          name: v.name,
          type: v.type,
          registration: v.registration,
          dailyRate: v.daily_rate || 0,
          weeklyRate: v.weekly_rate || 0,
          monthlyRate: v.monthly_rate || 0,
        })),
        revenueByVehicle: revenueByVehicle.map((r) => ({
          id: r.id,
          name: r.name,
          type: r.type,
          registration: r.registration,
          reservationCount: r.reservation_count,
          totalRevenue: r.total_revenue,
          firstReservation: r.first_reservation,
          lastReservation: r.last_reservation,
        })),
        totals: {
          totalReservations: totals.total_reservations,
          totalRevenue: totals.total_revenue,
          activeVehicles: totals.active_vehicles,
          uniqueClients: totals.unique_clients,
          vehicleCount: locationVehicles.length,
        },
        topClients: topClients.map((c) => ({
          clientName: c.client_name,
          reservationCount: c.reservation_count,
          totalSpent: c.total_spent,
        })),
        occupancy: occupancyData,
      });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
