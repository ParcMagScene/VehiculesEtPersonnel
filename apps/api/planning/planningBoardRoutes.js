// ═══════════════════════════════════════════════════════════════
// Module Planning — Tableau de bord planning (stats, affaires, statuts, visibilité)
// Extrait de planningRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, listCache, statsCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { assignPersonSchema } from '../schemas/planning.js';

export function setupPlanningBoardRoutes(app, authenticateToken) {
  // ═══════════════════════════════════════════════
  // STATS — Résumé pour le tableau de bord
  // ═══════════════════════════════════════════════

  // ─── GET /api/planning/stats ─── [PERF] Cache 20s
  app.get(
    '/api/planning/stats',
    authenticateToken,
    cacheMiddleware(statsCache, () => 'comm-stats', 20_000),
    (req, res) => {
      try {
        const today = new Date().toISOString().slice(0, 10);

        const displayEventsToday = db
          .prepare('SELECT COUNT(*) as count FROM dynamic_display_events WHERE date = ?')
          .get(today);

        const displayEventsTotal = db
          .prepare('SELECT COUNT(*) as count FROM dynamic_display_events')
          .get();

        const tasksToday = db
          .prepare(
            'SELECT COUNT(*) as count FROM task_assignments WHERE date = ? AND deleted_at IS NULL',
          )
          .get(today);

        const tasksPending = db
          .prepare(
            "SELECT COUNT(*) as count FROM task_assignments WHERE status = 'pending' AND deleted_at IS NULL",
          )
          .get();

        const blImportsTotal = db.prepare('SELECT COUNT(*) as count FROM bl_imports').get();

        const displayByType = db
          .prepare(
            `
        SELECT type, COUNT(*) as count 
        FROM dynamic_display_events 
        WHERE date >= ? 
        GROUP BY type 
        ORDER BY count DESC
      `,
          )
          .all(today);

        res.json({
          displayEventsToday: displayEventsToday.count,
          displayEventsTotal: displayEventsTotal.count,
          tasksToday: tasksToday.count,
          tasksPending: tasksPending.count,
          blImportsTotal: blImportsTotal.count,
          displayByType,
        });
      } catch (error) {
        logger.error('GET /api/planning/stats error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // AFFAIRES POUR PLANNING — Filtrage par date
  // ═══════════════════════════════════════════════

  // ─── GET /api/planning/planning-affaires ─── [PERF] Cache 15s par clé date
  // Retourne les affaires actives pour une date ou plage de dates
  // Inclut les affaires dont des display_events/tâches/BL existent à la date demandée
  // Les affaires masquées (planning_hidden_affaires) sont incluses avec hidden=true
  // pour permettre la résolution nom/client dans les display events
  app.get(
    '/api/planning/planning-affaires',
    authenticateToken,
    cacheMiddleware(
      listCache,
      (req) =>
        `planning-affaires-${req.query.date || ''}-${req.query.dateFrom || ''}-${req.query.dateTo || ''}`,
      15_000,
    ),
    (req, res) => {
      try {
        const { date, dateFrom, dateTo } = req.query;

        let query, params;

        if (date) {
          // Affaires dont la période couvre cette date OU qui ont des événements/tâches/BL à cette date
          query = `
          SELECT DISTINCT a.*, 
            (SELECT COUNT(*) FROM bl_imports WHERE affaire_id = a.numero_affaire) as bl_count,
            (SELECT COUNT(*) FROM dynamic_display_events WHERE affaire_id = a.numero_affaire) as events_count,
            (SELECT COUNT(*) FROM task_assignments WHERE affaire_num = a.numero_affaire AND deleted_at IS NULL) as task_count
          FROM affaires a
          WHERE (
            (a.date_debut <= ? AND (a.date_fin IS NULL OR a.date_fin = '' OR a.date_fin >= ?))
            OR EXISTS (SELECT 1 FROM dynamic_display_events WHERE affaire_id = a.numero_affaire AND date = ?)
            OR EXISTS (SELECT 1 FROM task_assignments WHERE affaire_num = a.numero_affaire AND date = ? AND deleted_at IS NULL)
          )
          AND (
            EXISTS (SELECT 1 FROM bl_imports WHERE affaire_id = a.numero_affaire)
            OR EXISTS (SELECT 1 FROM dynamic_display_events WHERE affaire_id = a.numero_affaire)
            OR EXISTS (SELECT 1 FROM task_assignments WHERE affaire_num = a.numero_affaire AND deleted_at IS NULL)
          )
          ORDER BY a.type, a.date_debut
        `;
          params = [date, date, date, date];
        } else if (dateFrom && dateTo) {
          // Affaires dont la période chevauche la plage OU qui ont des événements/tâches dans la plage
          query = `
          SELECT DISTINCT a.*, 
            (SELECT COUNT(*) FROM bl_imports WHERE affaire_id = a.numero_affaire) as bl_count,
            (SELECT COUNT(*) FROM dynamic_display_events WHERE affaire_id = a.numero_affaire) as events_count,
            (SELECT COUNT(*) FROM task_assignments WHERE affaire_num = a.numero_affaire AND deleted_at IS NULL) as task_count
          FROM affaires a
          WHERE (
            (a.date_debut <= ? AND (a.date_fin IS NULL OR a.date_fin = '' OR a.date_fin >= ?))
            OR EXISTS (SELECT 1 FROM dynamic_display_events WHERE affaire_id = a.numero_affaire AND date >= ? AND date <= ?)
            OR EXISTS (SELECT 1 FROM task_assignments WHERE affaire_num = a.numero_affaire AND date >= ? AND date <= ? AND deleted_at IS NULL)
          )
          AND (
            EXISTS (SELECT 1 FROM bl_imports WHERE affaire_id = a.numero_affaire)
            OR EXISTS (SELECT 1 FROM dynamic_display_events WHERE affaire_id = a.numero_affaire)
            OR EXISTS (SELECT 1 FROM task_assignments WHERE affaire_num = a.numero_affaire AND deleted_at IS NULL)
          )
          ORDER BY a.type, a.date_debut
        `;
          params = [dateTo, dateFrom, dateFrom, dateTo, dateFrom, dateTo];
        } else {
          // Sans filtre de date : toutes les affaires actives (non archivées) avec activité
          const today = new Date().toISOString().slice(0, 10);
          query = `
          SELECT a.*, 
            (SELECT COUNT(*) FROM bl_imports WHERE affaire_id = a.numero_affaire) as bl_count,
            (SELECT COUNT(*) FROM dynamic_display_events WHERE affaire_id = a.numero_affaire) as events_count,
            (SELECT COUNT(*) FROM task_assignments WHERE affaire_num = a.numero_affaire AND deleted_at IS NULL) as task_count
          FROM affaires a
          WHERE (a.date_fin IS NULL OR a.date_fin = '' OR a.date_fin >= ?)
            AND (
              EXISTS (SELECT 1 FROM bl_imports WHERE affaire_id = a.numero_affaire)
              OR EXISTS (SELECT 1 FROM dynamic_display_events WHERE affaire_id = a.numero_affaire)
              OR EXISTS (SELECT 1 FROM task_assignments WHERE affaire_num = a.numero_affaire AND deleted_at IS NULL)
            )
          ORDER BY a.type, a.date_debut
        `;
          params = [today];
        }

        const affaires = db.prepare(query).all(...params);

        // Marquer les affaires masquées de la planification (au lieu de les exclure)
        // Elles restent disponibles pour la résolution nom/client dans les display events
        const hiddenSet = new Set(
          db
            .prepare('SELECT numero_affaire FROM planning_hidden_affaires')
            .all()
            .map((r) => r.numero_affaire),
        );
        // Récupérer les statuts de traitement des affaires
        const statusMap = new Map(
          db
            .prepare('SELECT numero_affaire, status FROM planning_affaire_status')
            .all()
            .map((r) => [r.numero_affaire, r.status]),
        );
        const result = affaires.map((a) => ({
          ...a,
          planning_hidden: hiddenSet.has(a.numero_affaire) ? 1 : 0,
          planning_status: statusMap.get(a.numero_affaire) || 'pending',
        }));

        res.json(result);
      } catch (error) {
        logger.error('GET /api/planning/planning-affaires error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PATCH /api/planning/planning-affaires/:num/cycle-status ───
  // Basculer le statut de traitement d'une affaire (pending → in_progress → done → pending)
  app.patch(
    '/api/planning/planning-affaires/:num/cycle-status',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const num = req.params.num;
        const existing = db
          .prepare('SELECT status FROM planning_affaire_status WHERE numero_affaire = ?')
          .get(num);
        const currentStatus = existing?.status || 'pending';
        const nextStatus = { pending: 'in_progress', in_progress: 'done', done: 'pending' };
        const newStatus = nextStatus[currentStatus] || 'pending';
        db.prepare(
          `INSERT INTO planning_affaire_status (numero_affaire, status, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(numero_affaire) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
        ).run(num, newStatus);
        res.json({ numero_affaire: num, status: newStatus });
      } catch (error) {
        logger.error('PATCH /api/planning/planning-affaires/:num/cycle-status error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PATCH /api/planning/planning-events/:type/:id/cycle-status ───
  // Basculer le statut d'un événement planning (google_event, ical_event, rdv)
  app.patch(
    '/api/planning/planning-events/:type/:id/cycle-status',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { type, id } = req.params;
        const validTypes = ['google_event', 'ical_event', 'rdv'];
        if (!validTypes.includes(type))
          return res.status(400).json({ success: false, error: 'Type invalide' });
        const existing = db
          .prepare('SELECT status FROM planning_event_status WHERE event_type = ? AND event_id = ?')
          .get(type, id);
        const currentStatus = existing?.status || 'pending';
        const nextStatus = { pending: 'in_progress', in_progress: 'done', done: 'pending' };
        const newStatus = nextStatus[currentStatus] || 'pending';
        db.prepare(
          `INSERT INTO planning_event_status (event_type, event_id, status, updated_at) VALUES (?, ?, ?, datetime('now'))
        ON CONFLICT(event_type, event_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
        ).run(type, id, newStatus);
        res.json({ event_type: type, event_id: id, status: newStatus });
      } catch (error) {
        logger.error('PATCH /api/planning/planning-events/:type/:id/cycle-status error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── GET /api/planning/planning-event-statuses ───
  // Récupérer tous les statuts d'événements planning
  app.get('/api/planning/planning-event-statuses', authenticateToken, (req, res) => {
    try {
      const rows = db
        .prepare('SELECT event_type, event_id, status FROM planning_event_status WHERE status != ?')
        .all('pending');
      res.json(rows);
    } catch (error) {
      logger.error('GET /api/planning/planning-event-statuses error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── POST /api/planning/planning-hidden-affaires/:id ───
  // Masquer une affaire de la planification
  app.post(
    '/api/planning/planning-hidden-affaires/:id',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { id } = req.params;
        db.prepare(
          'INSERT OR IGNORE INTO planning_hidden_affaires (numero_affaire) VALUES (?)',
        ).run(id);
        res.json({ success: true, hidden: id });
      } catch (error) {
        logger.error('POST /api/planning/planning-hidden-affaires error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── DELETE /api/planning/planning-hidden-affaires/:id ───
  // Réafficher une affaire dans la planification
  app.delete(
    '/api/planning/planning-hidden-affaires/:id',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { id } = req.params;
        db.prepare('DELETE FROM planning_hidden_affaires WHERE numero_affaire = ?').run(id);
        res.json({ success: true, unhidden: id });
      } catch (error) {
        logger.error('DELETE /api/planning/planning-hidden-affaires error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PATCH /api/planning/tasks/:id/toggle-visible ───
  // Basculer la visibilité d'une tâche (affichage écran dynamique)
  app.patch(
    '/api/planning/tasks/:id/toggle-visible',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const task = db
          .prepare('SELECT * FROM task_assignments WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (!task) return res.status(404).json({ success: false, error: 'Tâche non trouvée' });

        const newVisible = task.visible === 0 ? 1 : 0;
        db.prepare(
          "UPDATE task_assignments SET visible = ?, modified_by = ?, modified_at = datetime('now') WHERE id = ?",
        ).run(newVisible, req.user.id, req.params.id);

        const updated = db
          .prepare(
            `
        SELECT ta.*, p.first_name AS person_first_name, p.last_name AS person_last_name
        FROM task_assignments ta
        LEFT JOIN persons p ON ta.person_id = p.id
        WHERE ta.id = ?
      `,
          )
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error('PATCH /api/planning/tasks/:id/toggle-visible error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PATCH /api/planning/display-events/:id/toggle-visible ───
  // Basculer la visibilité d'un événement d'affichage
  app.patch(
    '/api/planning/display-events/:id/toggle-visible',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const event = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        if (!event) return res.status(404).json({ success: false, error: 'Événement non trouvé' });

        const newVisible = event.visible === 0 ? 1 : 0;
        db.prepare(
          "UPDATE dynamic_display_events SET visible = ?, modified_by = ?, modified_at = datetime('now') WHERE id = ?",
        ).run(newVisible, req.user.id, req.params.id);

        const updated = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error('PATCH /api/planning/display-events/:id/toggle-visible error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PATCH /api/planning/display-events/:id/cycle-status ───
  // Basculer le statut d'un événement d'affichage (pending → in_progress → done → pending)
  app.patch(
    '/api/planning/display-events/:id/cycle-status',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const event = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        if (!event) return res.status(404).json({ success: false, error: 'Événement non trouvé' });

        const nextStatus = { pending: 'in_progress', in_progress: 'done', done: 'pending' };
        const newStatus = nextStatus[event.status] || 'pending';
        db.prepare(
          "UPDATE dynamic_display_events SET status = ?, modified_by = ?, modified_at = datetime('now') WHERE id = ?",
        ).run(newStatus, req.user.id, req.params.id);

        const updated = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error('PATCH /api/planning/display-events/:id/cycle-status error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PUT /api/planning/display-events/:id/assign ───
  // Affecter un personnel à un événement d'affichage
  app.put(
    '/api/planning/display-events/:id/assign',
    authenticateToken,
    requireNotReadOnly,
    validate(assignPersonSchema),
    (req, res) => {
      try {
        const { person_id } = req.body;
        const event = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        if (!event) return res.status(404).json({ success: false, error: 'Événement non trouvé' });

        db.prepare('UPDATE dynamic_display_events SET assigned_person_id = ? WHERE id = ?').run(
          person_id || null,
          req.params.id,
        );

        const updated = db
          .prepare(
            `
        SELECT de.*, p.first_name as assigned_person_first_name, p.last_name as assigned_person_last_name
        FROM dynamic_display_events de
        LEFT JOIN persons p ON p.id = de.assigned_person_id
        WHERE de.id = ?
      `,
          )
          .get(req.params.id);

        res.json(updated);
      } catch (error) {
        logger.error('PUT /api/planning/display-events/:id/assign error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
