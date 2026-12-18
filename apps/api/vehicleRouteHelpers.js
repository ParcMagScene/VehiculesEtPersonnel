// ═══════════════════════════════════════════════════════════════
// Module Véhicules — Helpers partagés (calcul de prix location, droits maintenance)
// Extrait de vehicleRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';

// Helper : calculer le prix de location d'une réservation
// Logique : on calcule le nombre de demi-journées, puis on optimise mois > semaines > jours
function calculateRentalPrice(vehicle, startDate, startPeriod, endDate, endPeriod) {
  if (!vehicle || !vehicle.is_location) return null;
  const dailyRate = vehicle.daily_rate || 0;
  const weeklyRate = vehicle.weekly_rate || 0;
  const monthlyRate = vehicle.monthly_rate || 0;
  if (dailyRate === 0 && weeklyRate === 0 && monthlyRate === 0) return null;

  // Calculer le nombre de jours (une demi-journée = 0.5)
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;

  let days = Math.round((end - start) / 86400000);

  // Ajuster pour les demi-journées AM/PM
  // Même jour : AM-AM=0.5, AM-PM=1, PM-PM=0.5
  // Multi-jours : les bornes comptent en demi-journée
  if (days === 0) {
    days = startPeriod === 'AM' && endPeriod === 'PM' ? 1 : 0.5;
  } else {
    // Jour de début : AM = journée complète, PM = demi-journée
    const startFraction = startPeriod === 'AM' ? 1 : 0.5;
    // Jour de fin : AM = demi-journée, PM = journée complète
    const endFraction = endPeriod === 'PM' ? 1 : 0.5;
    // Jours intermédiaires = jours - 1
    days = days - 1 + startFraction + endFraction;
  }

  // Optimiser : mois (30j) > semaines (7j) > jours
  let total = 0;
  let remaining = days;

  if (monthlyRate > 0 && remaining >= 30) {
    const months = Math.floor(remaining / 30);
    total += months * monthlyRate;
    remaining -= months * 30;
  }
  if (weeklyRate > 0 && remaining >= 7) {
    const weeks = Math.floor(remaining / 7);
    total += weeks * weeklyRate;
    remaining -= weeks * 7;
  }
  if (dailyRate > 0 && remaining > 0) {
    total += remaining * dailyRate;
  }

  return Math.round(total * 100) / 100; // Arrondi 2 décimales
}

// Résoudre les droits maintenance côté DB (source de vérité), avec compat legacy camelCase.
function hasMaintenanceFullAccess(userId, tokenIsAdmin = false) {
  if (tokenIsAdmin) return true;

  const userDb = db.prepare('SELECT is_admin, permissions FROM users WHERE id = ?').get(userId);
  if (!userDb) return false;
  if (userDb.is_admin) return true;

  try {
    const perms = userDb.permissions ? JSON.parse(userDb.permissions) : {};
    return (
      !!perms.can_manage_vehicle_maintenance ||
      !!perms.can_manage_maintenance ||
      !!perms.canManageVehicleMaintenance ||
      !!perms.canManageMaintenance
    );
  } catch {
    return false;
  }
}

export { calculateRentalPrice, hasMaintenanceFullAccess };
