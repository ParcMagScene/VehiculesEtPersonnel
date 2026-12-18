// ═══════════════════════════════════════════════════════════════
// Module Congés — Soldes, PDF, statistiques, conflits et historique
// Extrait de leaveRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import {
  DAYS_PER_YEAR,
  generateLeaveRequestPdfHtml,
  getOrCreateBalance,
} from './leaveRouteHelpers.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { balanceUpdateSchema } from './schemas/leaves.js';

export function setupLeaveBalanceRoutes(app, authenticateToken, requireAdmin) {
  // ──────────────────────────────────────
  // SOLDES DE CONGÉS (enrichi)
  // ──────────────────────────────────────

  // GET /api/leaves/balances — Soldes de congés avec calcul automatique (admin)
  app.get('/api/leaves/balances', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { personId, year } = req.query;
      const targetYear = year || new Date().getFullYear();

      if (personId) {
        const balance = getOrCreateBalance(personId, targetYear);
        return res.json(balance);
      }

      // Tous les personnels actifs
      const persons = db
        .prepare("SELECT id, first_name, last_name FROM persons WHERE status = 'active'")
        .all();

      // [P1-8] Précharger les soldes (année cible + précédente) en 2 requêtes
      // au lieu de 2-3 queries × N personnes (N+1 fix). On INSERT à la volée
      // les soldes manquants pour préserver la sémantique de getOrCreateBalance.
      const personIds = persons.map((p) => p.id);
      const balancesByPerson = new Map();
      const prevBalancesByPerson = new Map();

      if (personIds.length > 0) {
        const placeholders = personIds.map(() => '?').join(',');
        const targetYearInt = parseInt(targetYear, 10);
        const prevYearInt = targetYearInt - 1;

        const currentRows = db
          .prepare(
            `SELECT * FROM leave_balances WHERE type = 'conge_paye' AND year = ? AND person_id IN (${placeholders})`,
          )
          .all(targetYearInt, ...personIds);
        for (const r of currentRows) balancesByPerson.set(r.person_id, r);

        const prevRows = db
          .prepare(
            `SELECT * FROM leave_balances WHERE type = 'conge_paye' AND year = ? AND person_id IN (${placeholders})`,
          )
          .all(prevYearInt, ...personIds);
        for (const r of prevRows) prevBalancesByPerson.set(r.person_id, r);

        // INSERT en lot pour les personnes sans solde année cible (préserve l'auto-création)
        const insertStmt = db.prepare(
          'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, 0)',
        );
        const selectStmt = db.prepare(
          'SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?',
        );
        const missing = personIds.filter((id) => !balancesByPerson.has(id));
        if (missing.length > 0) {
          const insertMany = db.transaction((ids) => {
            for (const id of ids) {
              insertStmt.run(id, targetYearInt, 'conge_paye', DAYS_PER_YEAR);
              balancesByPerson.set(id, selectStmt.get(id, targetYearInt, 'conge_paye'));
            }
          });
          insertMany(missing);
        }
      }

      const today = new Date();
      const carryOverDeadline = new Date(`${targetYear}-12-31`);
      const carryOverActive = today <= carryOverDeadline;

      const balances = persons.map((p) => {
        const balance = balancesByPerson.get(p.id);
        const prev = prevBalancesByPerson.get(p.id);
        let carryOver = 0;
        if (prev && carryOverActive) {
          const remaining = prev.days_entitled - prev.days_taken;
          if (remaining > 0) carryOver = remaining;
        }
        return {
          ...p,
          balance: {
            ...balance,
            remaining: balance.days_entitled - balance.days_taken,
            carryOver,
            totalAvailable: balance.days_entitled - balance.days_taken + carryOver,
          },
        };
      });

      res.json(balances);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PUT /api/leaves/balances — Mettre à jour le solde (admin)
  app.put(
    '/api/leaves/balances',
    authenticateToken,
    requireAdmin,
    validate(balanceUpdateSchema),
    (req, res) => {
      try {
        const { personId, year, type, daysEntitled } = req.body;

        const leaveType = type || 'conge_paye';
        const entitled = daysEntitled !== undefined ? daysEntitled : DAYS_PER_YEAR;

        const existing = db
          .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
          .get(personId, year, leaveType);

        if (existing) {
          db.prepare('UPDATE leave_balances SET days_entitled = ? WHERE id = ?').run(
            entitled,
            existing.id,
          );
        } else {
          db.prepare(
            'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, 0)',
          ).run(personId, year, leaveType, entitled);
        }

        res.json(getOrCreateBalance(personId, year));
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ──────────────────────────────────────
  // GÉNÉRATION PDF
  // ──────────────────────────────────────

  // GET /api/leaves/:id/pdf — Générer et télécharger le PDF récapitulatif
  app.get('/api/leaves/:id/pdf', authenticateToken, (req, res) => {
    try {
      const request = db
        .prepare(
          `
        SELECT lr.*, p.first_name, p.last_name, p.email as person_email,
               p.type as person_type, p.contract_type,
               u.name as decision_by_name, p.user_id as owner_user_id
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        LEFT JOIN users u ON u.id = lr.decision_by
        WHERE lr.id = ?
      `,
        )
        .get(req.params.id);

      if (!request) return res.status(404).json({ success: false, error: 'Demande non trouvée' });

      // Vérifier propriété : propriétaire ou admin
      const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
      if (currentUser?.is_admin !== 1 && request.owner_user_id !== req.user.id) {
        return res
          .status(403)
          .json({ success: false, error: 'Accès non autorisé à cette demande' });
      }
      delete request.owner_user_id;

      // Générer le HTML du PDF
      const html = generateLeaveRequestPdfHtml(request);

      // Retourner le HTML (le client le convertira en PDF via window.print/jsPDF)
      res.json({
        html,
        request,
        filename: `conge_${request.first_name}_${request.last_name}_${request.start_date}.pdf`,
      });
    } catch (error) {
      logger.error('Erreur PDF:', error);
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ──────────────────────────────────────
  // STATISTIQUES
  // ──────────────────────────────────────

  // GET /api/leaves/stats — Statistiques congés (admin)
  app.get('/api/leaves/stats', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { year } = req.query;
      const targetYear = year || new Date().getFullYear();

      const stats = {
        total: db
          .prepare(
            'SELECT COUNT(*) as count FROM leave_requests WHERE strftime("%Y", start_date) = ?',
          )
          .get(String(targetYear)).count,
        pending: db
          .prepare(
            'SELECT COUNT(*) as count FROM leave_requests WHERE status = "pending" AND strftime("%Y", start_date) = ?',
          )
          .get(String(targetYear)).count,
        accepted: db
          .prepare(
            'SELECT COUNT(*) as count FROM leave_requests WHERE status = "accepted" AND strftime("%Y", start_date) = ?',
          )
          .get(String(targetYear)).count,
        refused: db
          .prepare(
            'SELECT COUNT(*) as count FROM leave_requests WHERE status = "refused" AND strftime("%Y", start_date) = ?',
          )
          .get(String(targetYear)).count,
        modified: db
          .prepare(
            'SELECT COUNT(*) as count FROM leave_requests WHERE status = "modified" AND strftime("%Y", start_date) = ?',
          )
          .get(String(targetYear)).count,
        totalDays: db
          .prepare(
            'SELECT COALESCE(SUM(working_days), 0) as total FROM leave_requests WHERE status IN ("accepted", "modified") AND strftime("%Y", start_date) = ?',
          )
          .get(String(targetYear)).total,
        byType: db
          .prepare(
            `
          SELECT leave_type, COUNT(*) as count, COALESCE(SUM(working_days), 0) as total_days
          FROM leave_requests
          WHERE strftime("%Y", start_date) = ? AND status IN ('accepted', 'modified')
          GROUP BY leave_type
        `,
          )
          .all(String(targetYear)),
        byMonth: db
          .prepare(
            `
          SELECT strftime("%m", start_date) as month, COUNT(*) as count
          FROM leave_requests
          WHERE strftime("%Y", start_date) = ? AND status IN ('accepted', 'modified')
          GROUP BY strftime("%m", start_date)
          ORDER BY month
        `,
          )
          .all(String(targetYear)),
      };

      res.json(stats);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ──────────────────────────────────────
  // CONFLITS & ARBITRAGE
  // ──────────────────────────────────────

  // GET /api/leaves/conflicts — Demandes simultanées (admin)
  app.get('/api/leaves/conflicts', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Trouver les demandes qui se chevauchent et sont pending
      const pending = db
        .prepare(
          `
        SELECT lr.*, p.first_name, p.last_name, p.type as person_type
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        WHERE lr.status = 'pending'
        ORDER BY lr.priority_score DESC, lr.start_date
      `,
        )
        .all();

      // Grouper les conflits
      const conflicts = [];
      for (let i = 0; i < pending.length; i++) {
        for (let j = i + 1; j < pending.length; j++) {
          if (
            pending[i].start_date <= pending[j].end_date &&
            pending[i].end_date >= pending[j].start_date
          ) {
            conflicts.push({
              request1: pending[i],
              request2: pending[j],
              overlapStart:
                pending[i].start_date > pending[j].start_date
                  ? pending[i].start_date
                  : pending[j].start_date,
              overlapEnd:
                pending[i].end_date < pending[j].end_date
                  ? pending[i].end_date
                  : pending[j].end_date,
            });
          }
        }
      }

      res.json(conflicts);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ──────────────────────────────────────
  // HISTORIQUE
  // ──────────────────────────────────────

  // GET /api/leaves/:id/history — Historique d'une demande
  app.get('/api/leaves/:id/history', authenticateToken, (req, res) => {
    try {
      // Vérifier propriété : propriétaire ou admin
      const leaveReq = db
        .prepare(
          'SELECT lr.person_id, p.user_id as owner_user_id FROM leave_requests lr JOIN persons p ON p.id = lr.person_id WHERE lr.id = ?',
        )
        .get(req.params.id);
      if (!leaveReq) return res.status(404).json({ success: false, error: 'Demande non trouvée' });
      const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
      if (currentUser?.is_admin !== 1 && leaveReq.owner_user_id !== req.user.id) {
        return res
          .status(403)
          .json({ success: false, error: 'Accès non autorisé à cette demande' });
      }

      const history = db
        .prepare(
          `
        SELECT lrh.*, u.name as performer_name
        FROM leave_request_history lrh
        LEFT JOIN users u ON u.id = lrh.performed_by
        WHERE lrh.leave_request_id = ?
        ORDER BY lrh.performed_at
      `,
        )
        .all(req.params.id);
      res.json(history);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
