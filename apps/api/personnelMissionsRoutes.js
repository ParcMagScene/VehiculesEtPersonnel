// ═══════════════════════════════════════════════════════════════
// Module Personnel — Routes missions (/api/missions).
// Extraites de personnelRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { invalidateOnSuccess, personnelPlanningCache } from './cache.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { parsePagination, sendPaginated } from './utils/pagination.js';

// ============ MISSIONS ============

export function setupMissionsRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/missions — Toutes les missions (filtre optionnel par plage de dates/statut)
  app.get('/api/missions', authenticateToken, (req, res) => {
    try {
      const { start_date, end_date, status, reservation_id } = req.query;
      let sql = 'SELECT * FROM missions';
      const params = [];
      const conditions = [];

      if (start_date && end_date) {
        conditions.push('start_date <= ? AND end_date >= ?');
        params.push(end_date, start_date);
      }
      if (status) {
        conditions.push('status = ?');
        params.push(status);
      }
      if (reservation_id) {
        conditions.push('reservation_id = ?');
        params.push(reservation_id);
      }

      if (conditions.length > 0) {
        sql += ' WHERE ' + conditions.join(' AND ');
      }
      sql += ' ORDER BY start_date, start_time';

      const missions = db.prepare(sql).all(...params);

      if (missions.length === 0) return res.json([]);

      // Charger toutes les affectations + compétences en batch (évite N+1)
      const missionIds = missions.map((m) => m.id);
      const placeholders = missionIds.map(() => '?').join(',');

      const allAssignments = db
        .prepare(
          `
        SELECT ma.*, p.first_name, p.last_name, p.phone, p.email, p.photo,
               p.type as person_type, p.contract_type, p.default_positions, p.status as person_status
        FROM mission_assignments ma
        JOIN persons p ON p.id = ma.person_id
        WHERE ma.mission_id IN (${placeholders})
      `,
        )
        .all(...missionIds);

      // Collecter les person_ids uniques pour charger les compétences en une requête
      const personIds = [...new Set(allAssignments.map((a) => a.person_id))];
      const skillsByPerson = {};
      if (personIds.length > 0) {
        const pPlaceholders = personIds.map(() => '?').join(',');
        const allSkills = db
          .prepare(
            `
          SELECT ps.person_id, s.name FROM person_skills ps
          JOIN skills s ON s.id = ps.skill_id
          WHERE ps.person_id IN (${pPlaceholders})
          ORDER BY s.name
        `,
          )
          .all(...personIds);
        for (const sk of allSkills) {
          if (!skillsByPerson[sk.person_id]) skillsByPerson[sk.person_id] = [];
          skillsByPerson[sk.person_id].push(sk.name);
        }
      }

      // Grouper par mission
      const assignmentsByMission = {};
      for (const a of allAssignments) {
        if (!assignmentsByMission[a.mission_id]) assignmentsByMission[a.mission_id] = [];
        assignmentsByMission[a.mission_id].push({
          ...a,
          skills: skillsByPerson[a.person_id] || [],
        });
      }

      const enriched = missions.map((m) => ({
        ...m,
        assignments: assignmentsByMission[m.id] || [],
      }));

      // [S2-2] Pagination retro-compat (slice apres enrichissement, donc total = enriched.length)
      const p = parsePagination(req);
      return sendPaginated(res, enriched, p);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/missions/:id — Détail d'une mission
  app.get('/api/missions/:id', authenticateToken, (req, res) => {
    try {
      const mission = db.prepare('SELECT * FROM missions WHERE id = ?').get(req.params.id);
      if (!mission) return res.status(404).json({ success: false, error: 'Mission non trouvée' });

      mission.assignments = db
        .prepare(
          `
        SELECT ma.*, p.first_name, p.last_name, p.phone, p.type as person_type
        FROM mission_assignments ma
        JOIN persons p ON p.id = ma.person_id
        WHERE ma.mission_id = ?
      `,
        )
        .all(mission.id);

      // Personnes disponibles pour cette mission (pas déjà affectées, actives, pas en indisponibilité)
      mission.available_persons = db
        .prepare(
          `
        SELECT p.*, 
          (SELECT COUNT(*) FROM mission_assignments ma2
           JOIN missions m2 ON m2.id = ma2.mission_id
           WHERE ma2.person_id = p.id
             AND ma2.status IN ('proposed', 'option', 'confirmed')
             AND m2.start_date <= ? AND m2.end_date >= ?
          ) as conflict_count
        FROM persons p
        WHERE p.status = 'active'
          AND p.id NOT IN (SELECT person_id FROM mission_assignments WHERE mission_id = ?)
        ORDER BY p.last_name, p.first_name
      `,
        )
        .all(mission.end_date, mission.start_date, mission.id);

      res.json(mission);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/missions — Créer une mission
  app.post(
    '/api/missions',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const m = req.body;
        if (!m.title || !m.start_date || !m.end_date) {
          return res
            .status(400)
            .json({ success: false, error: 'title, start_date et end_date sont requis' });
        }

        // Vérifier la réservation liée si fournie
        if (m.reservation_id) {
          const reservation = db
            .prepare('SELECT id FROM reservations WHERE id = ?')
            .get(m.reservation_id);
          if (!reservation)
            return res.status(400).json({ success: false, error: 'Réservation non trouvée' });
        }

        const result = db
          .prepare(
            `
        INSERT INTO missions (title, reservation_id, affaire, client_name, location_name,
          start_date, end_date, start_time, end_time, position,
          required_skills, vehicle_id, status, notes, day_states,
          created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            m.title,
            m.reservation_id || null,
            m.affaire || null,
            m.client_name || null,
            m.location_name || null,
            m.start_date,
            m.end_date,
            m.start_time || null,
            m.end_time || null,
            m.position || null,
            m.required_skills || m.required_skill_id || null,
            m.vehicle_id || null,
            m.status || 'draft',
            m.notes || null,
            m.day_states || null,
            req.user.id,
            req.user.id,
          );

        addToHistory('mission', result.lastInsertRowid, 'created', m, req.user.id, req.user.name);

        const created = db
          .prepare('SELECT * FROM missions WHERE id = ?')
          .get(result.lastInsertRowid);
        created.assignments = [];
        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/missions/:id — Modifier une mission
  app.put(
    '/api/missions/:id',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const m = req.body;
        const existing = db.prepare('SELECT * FROM missions WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Mission non trouvée' });

        db.prepare(
          `
        UPDATE missions SET
          title = ?, reservation_id = ?, affaire = ?, client_name = ?, location_name = ?,
          start_date = ?, end_date = ?, start_time = ?, end_time = ?,
          position = ?, required_skills = ?, vehicle_id = ?,
          status = ?, notes = ?, day_states = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
        ).run(
          m.title || existing.title,
          m.reservation_id !== undefined ? m.reservation_id : existing.reservation_id,
          m.affaire !== undefined ? m.affaire : existing.affaire,
          m.client_name ?? existing.client_name,
          m.location_name ?? existing.location_name,
          m.start_date || existing.start_date,
          m.end_date || existing.end_date,
          m.start_time ?? existing.start_time,
          m.end_time ?? existing.end_time,
          m.position ?? existing.position,
          m.required_skills !== undefined
            ? m.required_skills
            : m.required_skill_id !== undefined
              ? m.required_skill_id
              : existing.required_skills,
          m.vehicle_id !== undefined ? m.vehicle_id : existing.vehicle_id,
          m.status || existing.status,
          m.notes ?? existing.notes,
          m.day_states !== undefined ? m.day_states : existing.day_states,
          req.user.id,
          req.params.id,
        );

        addToHistory('mission', req.params.id, 'updated', m, req.user.id, req.user.name);

        const updated = db.prepare('SELECT * FROM missions WHERE id = ?').get(req.params.id);
        updated.assignments = db
          .prepare(
            `
        SELECT ma.*, p.first_name, p.last_name
        FROM mission_assignments ma
        JOIN persons p ON p.id = ma.person_id
        WHERE ma.mission_id = ?
      `,
          )
          .all(updated.id);

        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/missions/:id — Supprimer une mission (admin)
  app.delete(
    '/api/missions/:id',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const existing = db.prepare('SELECT * FROM missions WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Mission non trouvée' });

        db.prepare('DELETE FROM missions WHERE id = ?').run(req.params.id);
        addToHistory('mission', req.params.id, 'deleted', null, req.user.id, req.user.name);

        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
