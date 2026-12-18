// ═══════════════════════════════════════════════════════════════
// Module Personnel — Routes affectations (/api/assignments) et
// planning global (/api/personnel/planning). Extraites de personnelRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, personnelPlanningCache } from './cache.js';
import db, { addToHistory } from './database.js';
import { alertAssignmentCreated } from './emailService.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { periodsOverlap, toPeriod } from './services/conflicts/detector.js';
import { parsePagination, sendPaginated } from './utils/pagination.js';

// ============ ASSIGNMENTS (AFFECTATIONS) ============

export function setupAssignmentsRoutes(app, authenticateToken) {
  // GET /api/assignments — Toutes les affectations (filtre optionnel)
  app.get('/api/assignments', authenticateToken, (req, res) => {
    try {
      const { person_id, mission_id, status } = req.query;
      let sql = `
        SELECT ma.*,
          p.first_name, p.last_name, p.phone, p.type as person_type,
          m.title as mission_title, m.start_date as mission_start_date,
          m.end_date as mission_end_date, m.location_name as mission_location,
          m.status as mission_status, m.position as mission_position
        FROM mission_assignments ma
        JOIN persons p ON p.id = ma.person_id
        JOIN missions m ON m.id = ma.mission_id
      `;
      const params = [];
      const conditions = [];

      if (person_id) {
        conditions.push('ma.person_id = ?');
        params.push(person_id);
      }
      if (mission_id) {
        conditions.push('ma.mission_id = ?');
        params.push(mission_id);
      }
      if (status) {
        conditions.push('ma.status = ?');
        params.push(status);
      }

      if (conditions.length > 0) {
        sql += ' WHERE ' + conditions.join(' AND ');
      }
      sql += ' ORDER BY m.start_date, p.last_name';

      // [S2-2] Pagination retro-compat
      const p = parsePagination(req);
      const assignments = db.prepare(sql).all(...params);
      return sendPaginated(res, assignments, p);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/assignments — Créer une affectation
  app.post('/api/assignments', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const a = req.body;
      if (!a.mission_id || !a.person_id) {
        return res
          .status(400)
          .json({ success: false, error: 'mission_id et person_id sont requis' });
      }

      // Vérifier que la mission existe
      const mission = db.prepare('SELECT * FROM missions WHERE id = ?').get(a.mission_id);
      if (!mission) return res.status(404).json({ success: false, error: 'Mission non trouvée' });

      // Vérifier que la personne existe et est active
      const person = db.prepare('SELECT * FROM persons WHERE id = ?').get(a.person_id);
      if (!person) return res.status(404).json({ success: false, error: 'Personne non trouvée' });
      if (person.status !== 'active') {
        return res.status(400).json({ success: false, error: 'Cette personne est inactive' });
      }

      // Demi-journées : une mission qui finit à 13:00 reste sur le matin.
      const requested = {
        start_date: mission.start_date,
        end_date: mission.end_date,
        start_period: toPeriod(mission.start_time, 'AM', 'start'),
        end_period: toPeriod(mission.end_time, 'PM', 'end'),
      };

      // Conflits avec une autre affectation confirmée sur la même période.
      const conflicts = db
        .prepare(
          `
        SELECT ma.id, m.title, m.start_date, m.end_date, m.start_time, m.end_time
        FROM mission_assignments ma
        JOIN missions m ON m.id = ma.mission_id
        WHERE ma.person_id = ?
          AND ma.status IN ('confirmed', 'option')
          AND m.start_date <= ? AND m.end_date >= ?
      `,
        )
        .all(a.person_id, mission.end_date, mission.start_date)
        .filter((row) =>
          periodsOverlap(
            {
              start_date: row.start_date,
              end_date: row.end_date,
              start_period: toPeriod(row.start_time, 'AM', 'start'),
              end_period: toPeriod(row.end_time, 'PM', 'end'),
            },
            requested,
          ),
        );

      // Indisponibilités : tous les types bloquants, hors demandes refusées.
      const BLOCKING_TYPES = [
        'unavailable',
        'absence',
        'conge_paye',
        'rtt',
        'maladie',
        'sans_solde',
        'formation',
        'workshop',
        'examen',
        'rdv',
        'repos',
      ];
      const typePlaceholders = BLOCKING_TYPES.map(() => '?').join(', ');
      const unavailabilities = db
        .prepare(
          `
        SELECT id, start_date, end_date, start_period, end_period, type, reason
        FROM availabilities
        WHERE person_id = ? AND status IS NOT 'rejected' AND type IN (${typePlaceholders})
          AND start_date <= ? AND end_date >= ?
      `,
        )
        .all(a.person_id, ...BLOCKING_TYPES, mission.end_date, mission.start_date)
        .filter((row) =>
          periodsOverlap(
            {
              start_date: row.start_date,
              end_date: row.end_date,
              start_period: row.start_period || 'AM',
              end_period: row.end_period || 'PM',
            },
            requested,
          ),
        );

      const result = db
        .prepare(
          `
        INSERT INTO mission_assignments (mission_id, person_id, status, position, comment,
          created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          a.mission_id,
          a.person_id,
          a.status || 'proposed',
          a.position || mission.position || null,
          a.comment || null,
          req.user.id,
          req.user.id,
        );

      addToHistory('assignment', result.lastInsertRowid, 'created', a, req.user.id, req.user.name);

      // Alerte email aux admins
      alertAssignmentCreated(
        db,
        {
          personName: `${person.first_name} ${person.last_name}`,
          day: mission.start_date,
          period:
            mission.start_date === mission.end_date
              ? 'Journée'
              : `${mission.start_date} → ${mission.end_date}`,
          affaireName: mission.title || mission.affaire || 'Non spécifiée',
        },
        req.user.name,
      ).catch((err) => logger.warn('Email alerte affectation échoué:', err.message));

      const created = db
        .prepare(
          `
        SELECT ma.*, p.first_name, p.last_name, p.phone, p.type as person_type
        FROM mission_assignments ma
        JOIN persons p ON p.id = ma.person_id
        WHERE ma.id = ?
      `,
        )
        .get(result.lastInsertRowid);

      // Inclure les warnings (conflits / indispos) dans la réponse
      res.json({
        ...created,
        warnings: {
          conflicts: conflicts.length > 0 ? conflicts : null,
          unavailabilities: unavailabilities.length > 0 ? unavailabilities : null,
        },
      });
    } catch (error) {
      if (error.message.includes('UNIQUE constraint')) {
        return res
          .status(409)
          .json({ success: false, error: 'Cette personne est déjà affectée à cette mission' });
      }
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PUT /api/assignments/:id — Modifier une affectation (statut, commentaire)
  app.put('/api/assignments/:id', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const a = req.body;
      const existing = db
        .prepare('SELECT * FROM mission_assignments WHERE id = ?')
        .get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Affectation non trouvée' });

      // Si statut change vers confirmed/refused, enregistrer responded_at
      const respondedAt =
        ['confirmed', 'refused'].includes(a.status) && existing.status !== a.status
          ? new Date().toISOString()
          : existing.responded_at;

      db.prepare(
        `
        UPDATE mission_assignments SET
          person_id = ?, status = ?, position = ?, comment = ?,
          responded_at = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        a.person_id || existing.person_id,
        a.status || existing.status,
        a.position ?? existing.position,
        a.comment ?? existing.comment,
        respondedAt,
        req.user.id,
        req.params.id,
      );

      addToHistory(
        'assignment',
        req.params.id,
        'updated',
        {
          old_status: existing.status,
          new_status: a.status || existing.status,
          ...a,
        },
        req.user.id,
        req.user.name,
      );

      // Si toutes les affectations de la mission sont confirmées, passer la mission en 'staffed'
      if (a.status === 'confirmed') {
        const mission = db.prepare('SELECT * FROM missions WHERE id = ?').get(existing.mission_id);
        if (mission && mission.status === 'open') {
          const pending = db
            .prepare(
              `
            SELECT COUNT(*) as c FROM mission_assignments
            WHERE mission_id = ? AND status NOT IN ('confirmed', 'refused', 'cancelled')
          `,
            )
            .get(existing.mission_id);
          if (pending.c === 0) {
            db.prepare(
              "UPDATE missions SET status = 'staffed', modified_at = CURRENT_TIMESTAMP WHERE id = ?",
            ).run(existing.mission_id);
          }
        }
      }

      const updated = db
        .prepare(
          `
        SELECT ma.*, p.first_name, p.last_name, p.phone, p.type as person_type
        FROM mission_assignments ma
        JOIN persons p ON p.id = ma.person_id
        WHERE ma.id = ?
      `,
        )
        .get(req.params.id);

      res.json(updated);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/assignments/:id — Supprimer une affectation
  app.delete('/api/assignments/:id', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const existing = db
        .prepare('SELECT * FROM mission_assignments WHERE id = ?')
        .get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Affectation non trouvée' });

      db.prepare('DELETE FROM mission_assignments WHERE id = ?').run(req.params.id);
      addToHistory('assignment', req.params.id, 'deleted', null, req.user.id, req.user.name);

      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/personnel/planning — Planning global du personnel (vue calendrier)
  // [S2-3] Cache 30s sur (start_date, end_date, person_id, skill_id) — invalidé par mutations missions/availabilities/assignments
  app.get(
    '/api/personnel/planning',
    authenticateToken,
    cacheMiddleware(personnelPlanningCache, (req) => {
      const q = req.query || {};
      if (!q.start_date || !q.end_date) return null;
      return [q.start_date, q.end_date, q.person_id || '', q.skill_id || ''].join('|');
    }),
    (req, res) => {
      try {
        const { start_date, end_date, person_id, skill_id } = req.query;

        if (!start_date || !end_date) {
          return res
            .status(400)
            .json({ success: false, error: 'start_date et end_date sont requis' });
        }

        // Récupérer les missions + affectations dans la plage
        let missionsSql = `
        SELECT m.*,
          (SELECT GROUP_CONCAT(
            json_object(
              'id', ma.id, 'person_id', ma.person_id,
              'first_name', p.first_name, 'last_name', p.last_name,
              'status', ma.status, 'position', ma.position
            )
          ) FROM mission_assignments ma
          JOIN persons p ON p.id = ma.person_id
          WHERE ma.mission_id = m.id) as assignments_json
        FROM missions m
        WHERE m.start_date <= ? AND m.end_date >= ?
      `;
        const mParams = [end_date, start_date];

        if (person_id) {
          missionsSql += ` AND m.id IN (SELECT mission_id FROM mission_assignments WHERE person_id = ?)`;
          mParams.push(person_id);
        }
        if (skill_id) {
          missionsSql += ` AND (m.required_skills LIKE ? OR m.required_skill_id = ?)`;
          mParams.push(`%${skill_id}%`, skill_id);
        }
        missionsSql += ' ORDER BY m.start_date, m.start_time';

        const missions = db.prepare(missionsSql).all(...mParams);

        // Parser le JSON d'affectations
        const parsedMissions = missions.map((m) => ({
          ...m,
          assignments: m.assignments_json
            ? m.assignments_json
                .split(',{')
                .map((s, i) => {
                  try {
                    return JSON.parse(i > 0 ? '{' + s : s);
                  } catch {
                    return null;
                  }
                })
                .filter(Boolean)
            : [],
        }));
        // Supprimer le champ temporaire
        parsedMissions.forEach((m) => delete m.assignments_json);

        // Récupérer les indisponibilités dans la plage
        let availSql = `
        SELECT a.*, p.first_name, p.last_name
        FROM availabilities a
        JOIN persons p ON p.id = a.person_id
        WHERE a.start_date <= ? AND a.end_date >= ?
      `;
        const aParams = [end_date, start_date];

        if (person_id) {
          availSql += ' AND a.person_id = ?';
          aParams.push(person_id);
        }

        const availabilities = db.prepare(availSql).all(...aParams);

        // Récupérer les tâches assignées dans la plage (task_assignments liées aux affaires ou manuelles)
        const tasksSql = `
          SELECT ta.*, p.first_name, p.last_name, assigned.person_id AS assigned_person_id
          FROM task_assignments ta
          JOIN (
            SELECT id, person_id
            FROM task_assignments
            WHERE person_id IS NOT NULL
            UNION
            SELECT ta_multi.id, pa.person_id
            FROM task_assignments ta_multi
            JOIN planning_assignments pa
              ON pa.entity_type = 'task' AND pa.entity_id = CAST(ta_multi.id AS TEXT)
          ) assigned ON assigned.id = ta.id
          JOIN persons p ON p.id = assigned.person_id
          WHERE ta.date >= ? AND ta.date <= ?
            AND ta.deleted_at IS NULL
            ${person_id ? 'AND assigned.person_id = ?' : ''}
          ORDER BY ta.date, ta.period
        `;
        const tParams = [start_date, end_date];
        if (person_id) tParams.push(person_id);

        const taskAssignments = db.prepare(tasksSql).all(...tParams);

        res.json({
          missions: parsedMissions,
          availabilities,
          taskAssignments,
        });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
