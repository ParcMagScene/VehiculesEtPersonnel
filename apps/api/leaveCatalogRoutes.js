// ═══════════════════════════════════════════════════════════════
// Module Congés — Types, jours fériés et calcul de période
// Extrait de leaveRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import {
  calcWorkingDays,
  checkDeadline,
  checkMainLeaveRule,
  EXCEPTIONAL_LEAVE_DURATIONS,
  getReferencePeriod,
  isInClosurePeriod,
  LEAVE_TYPES,
} from './leaveRouteHelpers.js';
import logger from './logger.js';
import { setCacheControl } from './middleware/cacheControl.js';
import { validate } from './schemas/imports.js';
import { calculateSchema, holidaySchema } from './schemas/leaves.js';

export function setupLeaveCatalogRoutes(app, authenticateToken, requireAdmin) {
  // ──────────────────────────────────────
  // CONSTANTES ET TYPES DE CONGÉS
  // ──────────────────────────────────────

  // GET /api/leaves/types — Liste des types de congés
  // [PERF Phase 4.P] Cache HTTP 24h — constantes en mémoire, jamais mutées.
  app.get('/api/leaves/types', authenticateToken, setCacheControl(86400), (req, res) => {
    res.json({
      leaveTypes: LEAVE_TYPES,
      exceptionalTypes: EXCEPTIONAL_LEAVE_DURATIONS,
    });
  });

  // GET /api/leaves/holidays — Jours fériés
  // [PERF Phase 4.P] Cache HTTP 1h — mutable via routes admin mais très rare.
  app.get('/api/leaves/holidays', authenticateToken, setCacheControl(3600), (req, res) => {
    try {
      const { year } = req.query;
      let holidays;
      if (year) {
        holidays = db
          .prepare('SELECT * FROM public_holidays WHERE year = ? ORDER BY date')
          .all(year);
      } else {
        holidays = db.prepare('SELECT * FROM public_holidays ORDER BY date').all();
      }
      res.json(holidays);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/leaves/holidays — Ajouter un jour férié (admin)
  app.post(
    '/api/leaves/holidays',
    authenticateToken,
    requireAdmin,
    validate(holidaySchema),
    (req, res) => {
      try {
        const { date, name } = req.body;
        const year = new Date(date).getFullYear();
        db.prepare(
          'INSERT OR IGNORE INTO public_holidays (date, name, year, is_custom) VALUES (?, ?, ?, 1)',
        ).run(date, name, year);
        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/leaves/holidays/:id — Supprimer un jour férié custom (admin)
  app.delete('/api/leaves/holidays/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const result = db
        .prepare('DELETE FROM public_holidays WHERE id = ? AND is_custom = 1')
        .run(req.params.id);
      if (result.changes === 0)
        return res
          .status(404)
          .json({ success: false, error: 'Jour férié personnalisé non trouvé' });
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ──────────────────────────────────────
  // CALCULS
  // ──────────────────────────────────────

  // POST /api/leaves/calculate — Calcul de jours ouvrables pour une période
  app.post('/api/leaves/calculate', authenticateToken, validate(calculateSchema), (req, res) => {
    try {
      const { startDate, endDate, startPeriod, endPeriod, leaveType, exceptionalType } = req.body;

      // Pour les congés exceptionnels, utiliser la durée légale
      if (
        leaveType === 'exceptionnel' &&
        exceptionalType &&
        EXCEPTIONAL_LEAVE_DURATIONS[exceptionalType]
      ) {
        const exceptInfo = EXCEPTIONAL_LEAVE_DURATIONS[exceptionalType];
        return res.json({
          workingDays: exceptInfo.days,
          isExceptional: true,
          fixedDuration: true,
          label: exceptInfo.label,
          requiresJustification: exceptInfo.requiresJustification,
        });
      }

      const workingDays = calcWorkingDays(
        startDate,
        endDate,
        startPeriod || 'AM',
        endPeriod || 'PM',
      );

      // Récupérer les jours fériés dans la période
      const start = new Date(startDate);
      const end = new Date(endDate);
      const holidaysInPeriod = [];
      for (let y = start.getFullYear(); y <= end.getFullYear(); y++) {
        const rows = db
          .prepare(
            'SELECT date, name FROM public_holidays WHERE year = ? AND date >= ? AND date <= ?',
          )
          .all(y, startDate, endDate);
        holidaysInPeriod.push(...rows);
      }

      // Vérifications légales
      const warnings = [];

      // Vérifier la date limite de pose
      const deadlineCheck = checkDeadline(new Date().toISOString().split('T')[0], startDate);
      if (!deadlineCheck.valid) warnings.push(deadlineCheck.message);

      // Vérifier la période de fermeture
      const d = new Date(startDate);
      while (d <= end) {
        if (isInClosurePeriod(d)) {
          warnings.push(
            'Cette période chevauche la fermeture annuelle (24/12 → 01/01). Les congés y sont imposés.',
          );
          break;
        }
        d.setDate(d.getDate() + 1);
      }

      // Règle des 12 jours consécutifs
      const mainLeaveCheck = checkMainLeaveRule(startDate, endDate, workingDays);
      if (mainLeaveCheck.message) warnings.push(mainLeaveCheck.message);

      res.json({
        workingDays,
        holidaysInPeriod,
        warnings,
        referencePeriod: getReferencePeriod(startDate),
      });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
