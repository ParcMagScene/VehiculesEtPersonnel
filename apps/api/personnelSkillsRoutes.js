// ═══════════════════════════════════════════════════════════════
// Module Personnel — Routes compétences (/api/skills) et postes
// (/api/positions). Extraites de personnelRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';

// ============ SKILLS (COMPÉTENCES) ============

export function setupSkillsRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/skills — Liste toutes les compétences
  app.get('/api/skills', authenticateToken, (req, res) => {
    try {
      const skills = db.prepare('SELECT * FROM skills ORDER BY category, name').all();
      res.json(skills);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/skills — Créer une compétence (admin)
  app.post('/api/skills', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, category, description } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'name est requis' });

      const result = db
        .prepare('INSERT INTO skills (name, category, description) VALUES (?, ?, ?)')
        .run(name, category || 'autre', description || null);

      const created = db.prepare('SELECT * FROM skills WHERE id = ?').get(result.lastInsertRowid);
      res.status(201).json(created);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint')) {
        return res.status(409).json({ success: false, error: 'Cette compétence existe déjà' });
      }
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PUT /api/skills/:id — Modifier une compétence (admin)
  app.put('/api/skills/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, category, description } = req.body;

      db.prepare(
        `
        UPDATE skills SET name = ?, category = ?, description = ? WHERE id = ?
      `,
      ).run(name, category, description || null, req.params.id);

      const updated = db.prepare('SELECT * FROM skills WHERE id = ?').get(req.params.id);
      if (!updated)
        return res.status(404).json({ success: false, error: 'Compétence non trouvée' });

      res.json(updated);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint')) {
        return res.status(409).json({ success: false, error: 'Ce nom de compétence existe déjà' });
      }
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/skills/:id — Supprimer une compétence (admin)
  app.delete('/api/skills/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM skills WHERE id = ?').get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Compétence non trouvée' });

      db.prepare('DELETE FROM skills WHERE id = ?').run(req.params.id);
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ============ POSITIONS (POSTES) ============

  // GET /api/positions — Liste des postes
  app.get('/api/positions', authenticateToken, (req, res) => {
    try {
      const positions = db.prepare('SELECT * FROM positions ORDER BY category, name').all();
      res.json(positions);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/positions — Créer un poste (admin)
  app.post('/api/positions', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, category, is_common } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'name est requis' });

      const result = db
        .prepare('INSERT INTO positions (name, category, is_common) VALUES (?, ?, ?)')
        .run(name, category || 'autre', is_common ? 1 : 0);

      const created = db
        .prepare('SELECT * FROM positions WHERE id = ?')
        .get(result.lastInsertRowid);
      res.status(201).json(created);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint')) {
        return res.status(409).json({ success: false, error: 'Ce poste existe déjà' });
      }
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PUT /api/positions/:id — Modifier un poste (admin)
  app.put('/api/positions/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, category, is_common } = req.body;

      db.prepare(
        `
        UPDATE positions SET name = ?, category = ?, is_common = ? WHERE id = ?
      `,
      ).run(name, category, is_common ? 1 : 0, req.params.id);

      const updated = db.prepare('SELECT * FROM positions WHERE id = ?').get(req.params.id);
      if (!updated) return res.status(404).json({ success: false, error: 'Poste non trouvé' });

      res.json(updated);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint')) {
        return res.status(409).json({ success: false, error: 'Ce nom de poste existe déjà' });
      }
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/positions/:id — Supprimer un poste (admin)
  app.delete('/api/positions/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM positions WHERE id = ?').get(req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Poste non trouvé' });

      db.prepare('DELETE FROM positions WHERE id = ?').run(req.params.id);
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
