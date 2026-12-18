// ═══════════════════════════════════════════════════════════════
// Module Affaires — Liaisons entre affaires et synchro Google
// Extrait de affairesRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';

export function setupAffaireLinksRoutes(app, authenticateToken) {
  // ═══ Liaisons entre affaires (Tournée ↔ affaires individuelles) ═══

  // GET /api/affaires/:id/links — Récupérer les affaires liées
  app.get('/api/affaires/:id/links', authenticateToken, (req, res) => {
    try {
      const { id } = req.params;
      // Affaires dont cette affaire est le parent
      const children = db
        .prepare(
          `
      SELECT a.*, al.id as link_id, 'child' as link_direction
      FROM affaire_links al
      JOIN affaires a ON a.id = al.child_affaire_id
      WHERE al.parent_affaire_id = ?
      ORDER BY a.date_debut
    `,
        )
        .all(id);
      // Affaires dont cette affaire est un enfant
      const parents = db
        .prepare(
          `
      SELECT a.*, al.id as link_id, 'parent' as link_direction
      FROM affaire_links al
      JOIN affaires a ON a.id = al.parent_affaire_id
      WHERE al.child_affaire_id = ?
      ORDER BY a.date_debut
    `,
        )
        .all(id);
      res.json({ children, parents, total: children.length + parents.length });
    } catch (error) {
      logger.error('Erreur GET /api/affaires/:id/links:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/affaires/:id/links — Lier une affaire à une autre
  app.post('/api/affaires/:id/links', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const parentId = parseInt(req.params.id);
      const { childAffaireId } = req.body;
      if (!childAffaireId)
        return res.status(400).json({ success: false, error: 'childAffaireId requis' });
      if (parentId === childAffaireId)
        return res
          .status(400)
          .json({ success: false, error: 'Impossible de lier une affaire à elle-même' });

      const parent = db
        .prepare('SELECT id, numero_affaire FROM affaires WHERE id = ?')
        .get(parentId);
      const child = db
        .prepare('SELECT id, numero_affaire FROM affaires WHERE id = ?')
        .get(childAffaireId);
      if (!parent)
        return res.status(404).json({ success: false, error: 'Affaire parent non trouvée' });
      if (!child)
        return res.status(404).json({ success: false, error: 'Affaire enfant non trouvée' });

      const existing = db
        .prepare(
          'SELECT id FROM affaire_links WHERE parent_affaire_id = ? AND child_affaire_id = ?',
        )
        .get(parentId, childAffaireId);
      if (existing)
        return res.json({ success: true, message: 'Lien déjà existant', linkId: existing.id });

      const result = db
        .prepare('INSERT INTO affaire_links (parent_affaire_id, child_affaire_id) VALUES (?, ?)')
        .run(parentId, childAffaireId);
      logger.info(`🔗 Affaire ${parent.numero_affaire} liée → ${child.numero_affaire}`);
      res.status(201).json({ success: true, linkId: result.lastInsertRowid });
    } catch (error) {
      logger.error('Erreur POST /api/affaires/:id/links:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/affaires/:id/links/:linkId — Supprimer un lien entre affaires
  app.delete(
    '/api/affaires/:id/links/:linkId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { linkId } = req.params;
        // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
        const result = db.prepare('DELETE FROM affaire_links WHERE id = ?').run(linkId);
        if (result.changes === 0)
          return res.status(404).json({ success: false, error: 'Lien d’affaire non trouvé' });
        res.json({ success: true });
      } catch (error) {
        logger.error('Erreur DELETE affaire link:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // POST /api/affaires/sync-google-events — Détection auto : lier/créer affaires depuis événements Google
  app.post(
    '/api/affaires/sync-google-events',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const { events } = req.body;
        if (!Array.isArray(events) || events.length === 0) {
          return res.json({ created: 0, linked: 0, results: [] });
        }

        const results = [];
        const affaireRegex = /\baf\s*(\d{3,})\b/i;

        const findAffaire = db.prepare('SELECT * FROM affaires WHERE numero_affaire = ?');
        const findByGoogleEvent = db.prepare('SELECT * FROM affaires WHERE google_event_id = ?');
        const insertAffaire = db.prepare(`
      INSERT INTO affaires (numero_affaire, nom, type, client, titre, description,
        date_debut, date_fin, adresse_livraison, google_event_id, event_name,
        created_by, modified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
        const linkAffaire = db.prepare(`
      UPDATE affaires SET google_event_id = ?, event_name = ?,
        modified_by = ?, modified_at = CURRENT_TIMESTAMP
      WHERE numero_affaire = ? AND (google_event_id IS NULL OR google_event_id = '')
    `);

        let created = 0;
        let linked = 0;

        for (const evt of events) {
          const title = evt.summary || evt.title || '';
          const match = title.match(affaireRegex);
          if (!match) continue;

          const affaireNum = `AF${match[1]}`;
          const googleEventId = evt.id || '';
          if (!googleEventId) continue;

          // Vérifier si cet événement Google est déjà lié à une affaire
          const alreadyLinked = findByGoogleEvent.get(googleEventId);
          if (alreadyLinked) continue; // Déjà traité

          // Extraire les informations de l'événement
          const eventName = title;
          const dateStart = evt.start?.date || (evt.start?.dateTime || '').slice(0, 10) || '';
          const dateEnd = evt.end?.date || (evt.end?.dateTime || '').slice(0, 10) || '';
          const location = evt.location || '';
          const description = evt.description || '';

          // Vérifier si l'affaire existe dans la base
          const existing = findAffaire.get(affaireNum);

          if (existing) {
            // L'affaire existe → la lier à l'événement Google (si pas déjà liée)
            const changes = linkAffaire.run(googleEventId, eventName, req.user.id, affaireNum);
            if (changes.changes > 0) {
              linked++;
              results.push({ affaire: affaireNum, action: 'linked', googleEventId });
              logger.info(`🔗 Affaire ${affaireNum} liée à l'événement Google "${eventName}"`);
            }
          } else {
            // L'affaire n'existe pas → la créer
            // Tenter de détecter le type depuis le titre
            let type = 'Prestation';
            const titleLower = title.toLowerCase();
            if (/tourn[eé]e/i.test(titleLower)) type = 'Tournée';
            else if (titleLower.includes('location') || titleLower.includes('loc '))
              type = 'Location';
            else if (titleLower.includes('vente') || titleLower.includes('achat')) type = 'Vente';
            else if (titleLower.includes('install')) type = 'Installation';

            // Tenter d'extraire le client (texte après le N° d'affaire, avant un séparateur)
            let client = '';
            const afterAffaire = title.slice(match.index + match[0].length).trim();
            const clientMatch = afterAffaire.match(/^[\s\-–—:]+\s*(.+?)(?:\s*[-–—|/]|$)/);
            if (clientMatch) {
              client = clientMatch[1].trim();
            } else if (afterAffaire && afterAffaire.length > 0 && afterAffaire.length < 60) {
              client = afterAffaire.replace(/^[\s\-–—:]+/, '').trim();
            }

            insertAffaire.run(
              affaireNum,
              eventName || client || '',
              type,
              client,
              eventName,
              description,
              dateStart,
              dateEnd,
              location,
              googleEventId,
              eventName,
              req.user.id,
              req.user.id,
            );
            created++;
            results.push({ affaire: affaireNum, action: 'created', googleEventId, client, type });
            logger.info(
              `✨ Affaire ${affaireNum} créée automatiquement depuis l'événement Google "${eventName}"`,
            );
          }
        }

        res.json({ created, linked, results });
      } catch (error) {
        logger.error('Erreur POST /api/affaires/sync-google-events:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
