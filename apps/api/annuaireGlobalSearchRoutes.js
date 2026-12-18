// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Recherche globale (GET /api/annuaire/global-search)
// et helpers de normalisation/échappement associés.
// Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';

// ═══════════════════════════════════════════════════════════════
// RECHERCHE GLOBALE (tous les onglets sauf Référentiels)
// ═══════════════════════════════════════════════════════════════

/**
 * GET /api/annuaire/global-search?q=...&limit=20
 *
 * Cherche dans clients, fournisseurs, prestataires, contacts et lieux, puis
 * renvoie les liens entre les résultats trouvés : parent d'un contact, entité
 * liée (annuaire_entity_links), contact rattaché (annuaire_contact_entity_links)
 * et lieu d'une entité (clients/suppliers/prestataires.location_id).
 */

/** Minuscules + suppression des accents : « Saint-Étienne » → « saint-etienne ». */
export function normalizeSearchText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Échappe les jokers LIKE (`%`, `_`) et l'anti-slash d'échappement. */
export function escapeLikePattern(value) {
  return String(value ?? '').replace(/[\\%_]/g, (char) => `\\${char}`);
}

let searchNormalizerReady = false;

/**
 * Enregistre `emag_normalize()` sur la connexion SQLite (idempotent).
 * Permet de comparer les colonnes sans accents, SQLite n'ayant pas d'extension
 * `unaccent`. Retourne false si la fonction n'a pas pu être enregistrée.
 */
function ensureSearchNormalizer() {
  if (searchNormalizerReady) return true;
  try {
    db.function('emag_normalize', { deterministic: true }, (value) => normalizeSearchText(value));
    searchNormalizerReady = true;
  } catch (error) {
    logger.warn('Annuaire global-search: normalisation SQL indisponible', error);
  }
  return searchNormalizerReady;
}

export function setupAnnuaireGlobalSearchRoutes(app, authenticateToken) {
  app.get('/api/annuaire/global-search', authenticateToken, (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const rawLimit = Number.parseInt(req.query.limit, 10);
      const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? rawLimit : 20, 1), 50);

      const empty = {
        query: q,
        total: 0,
        groups: [],
        links: [],
        truncated: false,
      };
      if (q.length < 2) return res.json(empty);

      // Recherche insensible aux accents et aux jokers : la saisie et les
      // colonnes sont normalisées (emag_normalize) et `%`/`_` sont échappés.
      const normalizedQuery = normalizeSearchText(q);
      const likeValue = `%${escapeLikePattern(normalizedQuery)}%`;
      const useNormalizer = ensureSearchNormalizer();
      const column = (expression) => (useNormalizer ? `emag_normalize(${expression})` : expression);
      // LIKE ... ESCAPE '\' — le motif contient donc des jokers littéraux.
      const matches = (expression) => `${column(expression)} LIKE ? ESCAPE '\\'`;
      const like = [likeValue, likeValue, likeValue, likeValue, likeValue, likeValue];

      const entitySelect = `id, name, code_libre, email, phone, city, address, type AS category, location_id`;

      const clients = db
        .prepare(
          `SELECT ${entitySelect}, 'client' AS entity_type FROM clients
           WHERE ${matches('name')} OR ${matches('code_libre')} OR ${matches('email')}
              OR ${matches('phone')} OR ${matches('city')} OR ${matches('address')}
           ORDER BY name COLLATE NOCASE LIMIT ?`,
        )
        .all(...like, limit);

      const suppliers = db
        .prepare(
          `SELECT ${entitySelect}, 'supplier' AS entity_type FROM suppliers
           WHERE ${matches('name')} OR ${matches('code_libre')} OR ${matches('email')}
              OR ${matches('phone')} OR ${matches('city')} OR ${matches('address')}
           ORDER BY name COLLATE NOCASE LIMIT ?`,
        )
        .all(...like, limit);

      // `prestataires` n'a pas de colonne `type` : catégorie laissée vide.
      const prestataireSelect = `id, name, code_libre, email, phone, city, address, NULL AS category, location_id`;

      const prestataires = db
        .prepare(
          `SELECT ${prestataireSelect}, 'prestataire' AS entity_type FROM prestataires
           WHERE ${matches('name')} OR ${matches('code_libre')} OR ${matches('email')}
              OR ${matches('phone')} OR ${matches('city')} OR ${matches('address')}
           ORDER BY name COLLATE NOCASE LIMIT ?`,
        )
        .all(...like, limit);

      const contacts = db
        .prepare(
          `SELECT c.id, c.first_name, c.last_name, c.email, c.phone, c.job_title, c.code_libre,
                  c.client_id, c.supplier_id, c.prestataire_id,
                  TRIM(COALESCE(c.first_name, '') || ' ' || COALESCE(c.last_name, '')) AS name,
                  COALESCE(cl.name, s.name, p.name, '') AS parent_name,
                  CASE WHEN c.client_id IS NOT NULL THEN 'client'
                       WHEN c.supplier_id IS NOT NULL THEN 'supplier'
                       WHEN c.prestataire_id IS NOT NULL THEN 'prestataire'
                       ELSE NULL END AS parent_type,
                  COALESCE(c.client_id, c.supplier_id, c.prestataire_id) AS parent_id,
                  'contact' AS entity_type
           FROM annuaire_contacts c
           LEFT JOIN clients cl ON c.client_id = cl.id
           LEFT JOIN suppliers s ON c.supplier_id = s.id
           LEFT JOIN prestataires p ON c.prestataire_id = p.id
           WHERE ${matches('c.first_name')} OR ${matches('c.last_name')}
              OR ${matches('c.email')} OR ${matches('c.phone')}
              OR ${matches('c.job_title')} OR ${matches('c.code_libre')}
           ORDER BY c.last_name COLLATE NOCASE, c.first_name COLLATE NOCASE
           LIMIT ?`,
        )
        .all(...like, limit);

      const locations = db
        .prepare(
          `SELECT id, name, address, type, 'location' AS entity_type FROM locations
           WHERE ${matches('name')} OR ${matches('address')} OR ${matches('type')}
           ORDER BY name COLLATE NOCASE LIMIT ?`,
        )
        .all(likeValue, likeValue, likeValue, limit);

      // ─── Liens entre les résultats trouvés ───
      const byType = {
        client: clients,
        supplier: suppliers,
        prestataire: prestataires,
        contact: contacts,
        location: locations,
      };
      const names = new Map();
      const has = (type, id) => names.has(`${type}:${id}`);
      for (const [type, items] of Object.entries(byType)) {
        for (const item of items) names.set(`${type}:${item.id}`, item.name || `#${item.id}`);
      }

      const links = [];
      const seenPairs = new Set();
      /** Clé de paire non ordonnée : une seule relation entre deux résultats. */
      const pairKey = (aType, aId, bType, bId) => {
        const a = `${aType}:${aId}`;
        const b = `${bType}:${bId}`;
        return a < b ? `${a}|${b}` : `${b}|${a}`;
      };
      // `from` est la source du lien (le contact pour `parent`, l'entité pour
      // `location`) et `to` sa cible : le client en déduit des libellés
      // directionnels. La déduplication se fait sur la paire, quelle que soit
      // la relation, pour ne pas afficher deux fois le même rattachement.
      const addLink = (fromType, fromId, toType, toId, relation) => {
        if (!fromId || !toId || !has(fromType, fromId) || !has(toType, toId)) return;
        if (fromType === toType && Number(fromId) === Number(toId)) return;
        const key = pairKey(fromType, fromId, toType, toId);
        if (seenPairs.has(key)) return;
        seenPairs.add(key);
        links.push({
          from: {
            type: fromType,
            id: fromId,
            name: names.get(`${fromType}:${fromId}`),
          },
          to: { type: toType, id: toId, name: names.get(`${toType}:${toId}`) },
          relation,
        });
      };

      // Entité → lieu
      for (const type of ['client', 'supplier', 'prestataire']) {
        for (const item of byType[type]) {
          if (item.location_id) addLink(type, item.id, 'location', item.location_id, 'location');
        }
      }

      // Contact → entité parente
      for (const contact of contacts) {
        if (contact.parent_type && contact.parent_id) {
          addLink('contact', contact.id, contact.parent_type, contact.parent_id, 'parent');
        }
      }

      // Contacts rattachés (liens explicites)
      const contactIds = contacts.map((c) => c.id);
      if (contactIds.length > 0) {
        const placeholders = contactIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT contact_id, entity_type, entity_id FROM annuaire_contact_entity_links
             WHERE contact_id IN (${placeholders})`,
          )
          .all(...contactIds);
        for (const row of rows) {
          addLink('contact', row.contact_id, row.entity_type, row.entity_id, 'contact_link');
        }
      }

      // Entités liées entre elles (client ↔ fournisseur, etc.)
      const entityIds = [
        ...clients.map((x) => x.id),
        ...suppliers.map((x) => x.id),
        ...prestataires.map((x) => x.id),
      ];
      if (entityIds.length > 0) {
        const placeholders = entityIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT entity_a_type, entity_a_id, entity_b_type, entity_b_id, relation_type
             FROM annuaire_entity_links
             WHERE entity_a_id IN (${placeholders}) OR entity_b_id IN (${placeholders})`,
          )
          .all(...entityIds, ...entityIds);
        for (const row of rows) {
          addLink(
            row.entity_a_type,
            row.entity_a_id,
            row.entity_b_type,
            row.entity_b_id,
            'entity_link',
          );
        }
      }

      const groups = [
        { type: 'client', label: 'Clients', items: clients },
        { type: 'supplier', label: 'Fournisseurs', items: suppliers },
        { type: 'prestataire', label: 'Prestataires', items: prestataires },
        { type: 'contact', label: 'Contacts', items: contacts },
        { type: 'location', label: 'Lieux', items: locations },
      ];

      const total = groups.reduce((sum, group) => sum + group.items.length, 0);

      res.json({
        query: q,
        total,
        groups,
        links,
        truncated: groups.some((group) => group.items.length >= limit),
      });
    } catch (error) {
      logger.error('Annuaire global-search:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
