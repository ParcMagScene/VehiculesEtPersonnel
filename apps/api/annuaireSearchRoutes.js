// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Recherche rapide (GET /api/annuaire/search).
// Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';

// ═══════════════════════════════════════════════════════════════
// RECHERCHE GLOBALE ANNUAIRE
// ═══════════════════════════════════════════════════════════════
export function setupAnnuaireSearchRoutes(app, authenticateToken) {
  app.get('/api/annuaire/search', authenticateToken, (req, res) => {
    try {
      const { q, limit = 20 } = req.query;
      if (!q || q.length < 2)
        return res.json({ clients: [], suppliers: [], prestataires: [], contacts: [] });

      const pattern = `%${q}%`;
      const lim = Math.min(parseInt(limit), 50);

      const clients = db
        .prepare(
          `SELECT id, name, code_libre, phone, email, city, 'client' as entity_type FROM clients
         WHERE name LIKE ? OR code_libre LIKE ? OR phone LIKE ? OR email LIKE ? OR city LIKE ?
         ORDER BY name LIMIT ?`,
        )
        .all(pattern, pattern, pattern, pattern, pattern, lim);

      const suppliers = db
        .prepare(
          `SELECT id, name, code_libre, phone, email, city, 'supplier' as entity_type FROM suppliers
         WHERE name LIKE ? OR code_libre LIKE ? OR phone LIKE ? OR email LIKE ? OR city LIKE ?
         ORDER BY name LIMIT ?`,
        )
        .all(pattern, pattern, pattern, pattern, pattern, lim);

      const prestataires = db
        .prepare(
          `SELECT id, name, code_libre, phone, email, city, 'prestataire' as entity_type FROM prestataires
         WHERE name LIKE ? OR code_libre LIKE ? OR phone LIKE ? OR email LIKE ? OR city LIKE ?
         ORDER BY name LIMIT ?`,
        )
        .all(pattern, pattern, pattern, pattern, pattern, lim);

      const contacts = db
        .prepare(
          `SELECT c.id, c.first_name, c.last_name, c.phone, c.email, c.job_title,
           COALESCE(cl.name, s.name, p.name, '') as entity_name,
           CASE WHEN c.client_id IS NOT NULL THEN 'client'
                WHEN c.supplier_id IS NOT NULL THEN 'supplier'
                ELSE 'prestataire' END as parent_type,
           'contact' as entity_type
         FROM annuaire_contacts c
         LEFT JOIN clients cl ON c.client_id = cl.id
         LEFT JOIN suppliers s ON c.supplier_id = s.id
         LEFT JOIN prestataires p ON c.prestataire_id = p.id
         WHERE c.last_name LIKE ? OR c.first_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?
         ORDER BY c.last_name LIMIT ?`,
        )
        .all(pattern, pattern, pattern, pattern, lim);

      res.json({ clients, suppliers, prestataires, contacts });
    } catch (error) {
      logger.error('Annuaire search:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
