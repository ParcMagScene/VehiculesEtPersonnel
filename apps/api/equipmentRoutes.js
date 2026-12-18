// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel + SAV — Routeur principal : équipements.
// Catégories, assignations, listes et SAV sont ré-exportés depuis
// leurs sous-modules.
// ═══════════════════════════════════════════════════════════════

import { normalizeBrand } from './brandHelpers.js';
import { cacheMiddleware, equipmentListCache, invalidateOnSuccess } from './cache.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { equipmentSchema } from './schemas/crud.js';
import { validate } from './schemas/imports.js';
import { getNextUid } from './services/uidCounter.js';

// ============ ÉQUIPEMENTS ============

export function setupEquipmentRoutes(app, authenticateToken, requireAdmin) {
  // ═══ Garde d'écriture ═══
  // Les écritures du parc (équipement, temps d'utilisation, assignations,
  // demandes SAV, listes et photos) portent `requireNotReadOnly` : un compte en
  // lecture seule est refusé (403). Catégories, suppression/sérialisation
  // d'équipement, photos (suppression/renommage) et zones de dépôt restent
  // réservées aux administrateurs ; les tickets SAV restent derrière
  // `requireEquipmentMaintenanceAccess`.
  //
  // Reste ouverte, volontairement : `POST /api/equipment/report`, qui renvoie
  // les détails groupés de la sélection (lecture seule, aucune écriture).

  // POST /api/equipment/report — détails groupés des équipements sélectionnés
  app.post('/api/equipment/report', authenticateToken, (req, res) => {
    try {
      const ids = req.body?.equipment_ids;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        ids.length > 5000 ||
        ids.some((id) => !Number.isInteger(Number(id)) || Number(id) <= 0)
      ) {
        return res.status(400).json({
          success: false,
          error: 'La sélection doit contenir entre 1 et 5000 identifiants valides',
        });
      }

      const uniqueIds = [...new Set(ids.map(Number))];
      const equipment = [];
      const usageHistory = [];
      const interventions = [];
      const chunkSize = 500;
      for (let index = 0; index < uniqueIds.length; index += chunkSize) {
        const chunk = uniqueIds.slice(index, index + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        equipment.push(
          ...db
            .prepare(
              `SELECT id, name, reference, brand, uid, serial_number, numero_mag, stock_quantity
               FROM equipment WHERE id IN (${placeholders})`,
            )
            .all(...chunk),
        );
        usageHistory.push(
          ...db
            .prepare(
              `SELECT equipment_id, usage_date, hours
               FROM equipment_usage_history
               WHERE equipment_id IN (${placeholders})
               ORDER BY usage_date DESC, id DESC`,
            )
            .all(...chunk),
        );
        interventions.push(
          ...db
            .prepare(
              `SELECT equipment_id, title, status, type, created_at, resolved_at, resolution
               FROM sav_tickets
               WHERE equipment_id IN (${placeholders})
               ORDER BY created_at DESC, id DESC`,
            )
            .all(...chunk),
        );
      }

      const usageByEquipment = new Map();
      for (const record of usageHistory) {
        const records = usageByEquipment.get(record.equipment_id) || [];
        records.push(record);
        usageByEquipment.set(record.equipment_id, records);
      }
      const interventionsByEquipment = new Map();
      for (const intervention of interventions) {
        const records = interventionsByEquipment.get(intervention.equipment_id) || [];
        records.push(intervention);
        interventionsByEquipment.set(intervention.equipment_id, records);
      }

      res.json({
        success: true,
        data: equipment.map((item) => ({
          ...item,
          usage_history: usageByEquipment.get(item.id) || [],
          interventions: interventionsByEquipment.get(item.id) || [],
        })),
      });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment/:id/usage-time — historique des relevés horaires
  app.get('/api/equipment/:id/usage-time', authenticateToken, (req, res) => {
    try {
      const equipment = db
        .prepare('SELECT id, is_serialized, serial_number FROM equipment WHERE id = ?')
        .get(req.params.id);
      if (!equipment)
        return res.status(404).json({ success: false, error: 'Équipement non trouvé' });
      if (!equipment.is_serialized && !equipment.serial_number?.trim())
        return res.status(400).json({
          success: false,
          error: "Le temps d'utilisation est réservé aux équipements sérialisés",
        });

      const records = db
        .prepare(
          `SELECT h.id, h.usage_date, h.hours, h.created_at, u.name AS recorded_by_name
           FROM equipment_usage_history h
           LEFT JOIN users u ON u.id = h.recorded_by
           WHERE h.equipment_id = ?
           ORDER BY h.usage_date DESC, h.id DESC`,
        )
        .all(req.params.id);
      res.json({ success: true, data: records });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/equipment/:id/usage-time — enregistrer un relevé manuel
  app.post('/api/equipment/:id/usage-time', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const equipment = db
        .prepare('SELECT id, is_serialized, serial_number FROM equipment WHERE id = ?')
        .get(req.params.id);
      if (!equipment)
        return res.status(404).json({ success: false, error: 'Équipement non trouvé' });
      if (!equipment.is_serialized && !equipment.serial_number?.trim())
        return res.status(400).json({
          success: false,
          error: "Le temps d'utilisation est réservé aux équipements sérialisés",
        });

      const { usage_date, hours } = req.body || {};
      const dateParts =
        typeof usage_date === 'string' && usage_date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const parsedDate = dateParts ? new Date(`${usage_date}T00:00:00Z`) : null;
      const validDate =
        dateParts &&
        Number.isFinite(parsedDate.getTime()) &&
        parsedDate.toISOString().slice(0, 10) === usage_date;
      if (!validDate)
        return res.status(400).json({ success: false, error: 'Date de relevé invalide' });
      if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0)
        return res.status(400).json({
          success: false,
          error: 'Le temps d’utilisation doit être un nombre positif ou nul',
        });

      const result = db
        .prepare(
          `INSERT INTO equipment_usage_history (equipment_id, usage_date, hours, recorded_by)
           VALUES (?, ?, ?, ?)`,
        )
        .run(equipment.id, usage_date, hours, req.user.id);
      const record = db
        .prepare(
          `SELECT h.id, h.usage_date, h.hours, h.created_at, u.name AS recorded_by_name
           FROM equipment_usage_history h
           LEFT JOIN users u ON u.id = h.recorded_by
           WHERE h.id = ?`,
        )
        .get(result.lastInsertRowid);
      res.status(201).json({ success: true, data: record });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment
  // [S2-3] Cache 60s — clé = query string ; invalidé sur mutations equipment/assignments
  app.get(
    '/api/equipment',
    authenticateToken,
    cacheMiddleware(equipmentListCache, (req) => {
      const q = req.query || {};
      // clé déterministe sur les filtres connus (pas req.url — ordre des params instable)
      return [
        q.status || '',
        q.category_id || '',
        q.search || '',
        q.location_zone || '',
        q.location_depot || '',
        q.limit || '',
        q.offset || '',
        q.page || '',
        q.pageSize || '',
      ].join('|');
    }),
    (req, res) => {
      try {
        const { status, category_id, search, location_zone, location_depot, limit } = req.query;
        let sql = `
        SELECT e.*, ec.name as category_name, ec.icon as category_icon, ec.color as category_color,
               u.name as created_by_name,
               b.name as brand_canonical, b.slug as brand_slug
        FROM equipment e
        LEFT JOIN equipment_categories ec ON e.category_id = ec.id
        LEFT JOIN users u ON e.created_by = u.id
        LEFT JOIN brands b ON e.brand_id = b.id
        WHERE 1=1
      `;
        const params = [];

        if (status) {
          sql += ' AND e.status = ?';
          params.push(status);
        }
        if (category_id) {
          sql += ' AND e.category_id = ?';
          params.push(category_id);
        }
        if (location_zone) {
          sql += ' AND e.location_zone = ?';
          params.push(location_zone);
        }
        if (location_depot) {
          sql += ' AND e.location_depot = ?';
          params.push(location_depot);
        }
        if (search) {
          sql +=
            ' AND (e.name LIKE ? OR e.reference LIKE ? OR e.serial_number LIKE ? OR e.location LIKE ? OR e.location_zone LIKE ? OR e.numero_mag LIKE ?)';
          const like = `%${search}%`;
          params.push(like, like, like, like, like, like);
        }

        sql += ' ORDER BY e.name';

        const hasPagination =
          req.query.limit !== undefined ||
          req.query.offset !== undefined ||
          req.query.page !== undefined ||
          req.query.pageSize !== undefined;

        if (hasPagination) {
          const parsePositiveInt = (value, fallback) => {
            const parsed = Number.parseInt(value, 10);
            return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
          };
          const parseNonNegativeInt = (value, fallback) => {
            const parsed = Number.parseInt(value, 10);
            return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
          };

          const pageSize = Math.min(parsePositiveInt(req.query.pageSize ?? limit, 200), 5000);
          const page = parsePositiveInt(req.query.page, 1);
          const hasOffset = req.query.offset !== undefined;
          const offset = hasOffset
            ? parseNonNegativeInt(req.query.offset, 0)
            : (page - 1) * pageSize;

          sql += ' LIMIT ? OFFSET ?';
          params.push(pageSize, offset);
        }

        const equipment = db.prepare(sql).all(...params);

        // Enrichir avec le dernier assignment actif — requête unique au lieu de N+1.
        // [PERF] Scopé aux IDs effectivement renvoyés (au lieu de charger tous les
        // assignments actifs de la base) — bénéfique surtout en mode paginé.
        let activeAssignments = [];
        if (equipment.length > 0) {
          const ids = equipment.map((e) => e.id);
          const placeholders = ids.map(() => '?').join(',');
          activeAssignments = db
            .prepare(
              `
        SELECT ea.*, p.first_name, p.last_name
        FROM equipment_assignments ea
        LEFT JOIN persons p ON ea.assigned_to = p.id
        WHERE ea.status = 'active' AND ea.equipment_id IN (${placeholders})
        ORDER BY ea.start_date DESC
      `,
            )
            .all(...ids);
        }

        const assignMap = {};
        for (const a of activeAssignments) {
          if (!assignMap[a.equipment_id]) assignMap[a.equipment_id] = a;
        }

        for (const eq of equipment) {
          eq.currentAssignment = assignMap[eq.id] || null;
        }

        res.json(equipment);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // GET /api/equipment/:id
  app.get('/api/equipment/:id', authenticateToken, (req, res) => {
    try {
      const eq = db
        .prepare(
          `
        SELECT e.*, ec.name as category_name, ec.icon as category_icon, ec.color as category_color,
               b.name as brand_canonical, b.slug as brand_slug
        FROM equipment e
        LEFT JOIN equipment_categories ec ON e.category_id = ec.id
        LEFT JOIN brands b ON e.brand_id = b.id
        WHERE e.id = ?
      `,
        )
        .get(req.params.id);

      if (!eq) return res.status(404).json({ success: false, error: 'Équipement non trouvé' });

      // Historique des assignments
      eq.assignments = db
        .prepare(
          `
        SELECT ea.*, p.first_name, p.last_name, u.name as assigned_by_name
        FROM equipment_assignments ea
        LEFT JOIN persons p ON ea.assigned_to = p.id
        LEFT JOIN users u ON ea.assigned_by = u.id
        WHERE ea.equipment_id = ?
        ORDER BY ea.start_date DESC
      `,
        )
        .all(req.params.id);

      // Tickets SAV
      eq.savTickets = db
        .prepare(
          `
        SELECT st.*, u.name as reported_by_name, p.first_name as tech_first_name, p.last_name as tech_last_name
        FROM sav_tickets st
        LEFT JOIN users u ON st.reported_by = u.id
        LEFT JOIN persons p ON st.assigned_to = p.id
        WHERE st.equipment_id = ?
        ORDER BY st.created_at DESC
      `,
        )
        .all(req.params.id);

      res.json(eq);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/equipment
  app.post(
    '/api/equipment',
    authenticateToken,
    requireNotReadOnly,
    validate(equipmentSchema),
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const {
          name,
          reference,
          serial_number,
          category_id,
          status,
          location,
          location_depot,
          location_zone,
          location_code,
          location_floor,
          purchase_date,
          purchase_price,
          warranty_end,
          notes,
          photo,
          brand,
          stock_quantity,
          numero_mag,
        } = req.body;
        if (!name) return res.status(400).json({ success: false, error: 'Nom requis' });

        // Normaliser la marque → brand_id
        const resolved = normalizeBrand(brand);

        const result = db
          .prepare(
            `
        INSERT INTO equipment (name, reference, serial_number, category_id, status, location, location_depot, location_zone, location_code, location_floor, purchase_date, purchase_price, warranty_end, notes, photo, brand, brand_id, stock_quantity, numero_mag, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            name,
            reference,
            serial_number,
            category_id,
            status || 'available',
            location,
            location_depot || null,
            location_zone || null,
            location_code || null,
            location_floor || null,
            purchase_date,
            purchase_price,
            warranty_end,
            notes,
            photo,
            resolved.brand,
            resolved.brand_id,
            stock_quantity || 1,
            numero_mag || null,
            req.user.id,
          );

        // Générer l'UID unique (ou synchroniser avec le serial si c'est un EMAG)
        const emagMatch = serial_number && serial_number.match(/EMAG-\d{5}/i);
        const uid = emagMatch ? emagMatch[0].toUpperCase() : getNextUid(db);
        db.prepare('UPDATE equipment SET uid = ? WHERE id = ?').run(uid, result.lastInsertRowid);

        addToHistory(
          'equipment',
          result.lastInsertRowid,
          'create',
          { name, reference, serial_number },
          req.user.id,
          req.user.name,
        );

        const created = db
          .prepare('SELECT * FROM equipment WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/equipment/:id
  app.put(
    '/api/equipment/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(equipmentSchema),
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const {
          name,
          reference,
          serial_number,
          category_id,
          status,
          location,
          location_depot,
          location_zone,
          location_code,
          location_floor,
          purchase_date,
          purchase_price,
          warranty_end,
          notes,
          photo,
          brand,
          stock_quantity,
          numero_mag,
        } = req.body;

        // Normaliser la marque → brand_id
        const resolved = normalizeBrand(brand);

        db.prepare(
          `
        UPDATE equipment SET name = ?, reference = ?, serial_number = ?, category_id = ?, status = ?, location = ?, location_depot = ?, location_zone = ?, location_code = ?, location_floor = ?, purchase_date = ?, purchase_price = ?, warranty_end = ?, notes = ?, photo = ?, brand = ?, brand_id = ?, stock_quantity = ?, numero_mag = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
        ).run(
          name,
          reference,
          serial_number,
          category_id,
          status,
          location,
          location_depot || null,
          location_zone || null,
          location_code || null,
          location_floor || null,
          purchase_date,
          purchase_price,
          warranty_end,
          notes,
          photo,
          resolved.brand,
          resolved.brand_id,
          stock_quantity,
          numero_mag || null,
          req.params.id,
        );

        // Si le serial contient un UID EMAG, synchroniser le champ uid
        if (serial_number) {
          const emagMatch = serial_number.match(/EMAG-\d{5}/i);
          if (emagMatch) {
            db.prepare('UPDATE equipment SET uid = ? WHERE id = ?').run(
              emagMatch[0].toUpperCase(),
              req.params.id,
            );
          }
        }
        // S'assurer que le uid n'est jamais vide
        const currentEquip = db
          .prepare('SELECT uid FROM equipment WHERE id = ?')
          .get(req.params.id);
        if (!currentEquip?.uid) {
          const autoUid = getNextUid(db);
          db.prepare('UPDATE equipment SET uid = ? WHERE id = ?').run(autoUid, req.params.id);
        }

        // Propager la photo aux équipements ayant la même référence
        if (photo !== undefined && reference) {
          db.prepare(
            'UPDATE equipment SET photo = ?, updated_at = CURRENT_TIMESTAMP WHERE reference = ? AND id != ?',
          ).run(photo, reference, req.params.id);
        }

        // Propager la marque aux équipements ayant la même référence
        if (resolved.brand && reference) {
          db.prepare(
            'UPDATE equipment SET brand = ?, brand_id = ?, updated_at = CURRENT_TIMESTAMP WHERE reference = ? AND id != ?',
          ).run(resolved.brand, resolved.brand_id ?? null, reference, req.params.id);
        }

        addToHistory('equipment', req.params.id, 'update', req.body, req.user.id, req.user.name);

        const saved = db.prepare('SELECT * FROM equipment WHERE id = ?').get(req.params.id);
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PATCH /api/equipment/:id/photo — Mettre à jour uniquement la photo
  app.patch(
    '/api/equipment/:id/photo',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const { photo } = req.body;
        const eq = db
          .prepare('SELECT id, reference FROM equipment WHERE id = ?')
          .get(req.params.id);
        if (!eq) return res.status(404).json({ success: false, error: 'Équipement introuvable' });

        db.prepare(
          'UPDATE equipment SET photo = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(photo || null, req.params.id);

        // Propager aux équipements de même référence
        if (photo && eq.reference) {
          db.prepare(
            'UPDATE equipment SET photo = ?, updated_at = CURRENT_TIMESTAMP WHERE reference = ? AND id != ?',
          ).run(photo, eq.reference, req.params.id);
        }

        addToHistory('equipment', req.params.id, 'update', { photo }, req.user.id, req.user.name);
        const saved = db.prepare('SELECT * FROM equipment WHERE id = ?').get(req.params.id);
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/equipment/:id (admin)
  app.delete(
    '/api/equipment/:id',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        // Supprimer les assignments et tickets associés
        db.prepare('DELETE FROM equipment_assignments WHERE equipment_id = ?').run(req.params.id);
        db.prepare('DELETE FROM sav_tickets WHERE equipment_id = ?').run(req.params.id);
        db.prepare('DELETE FROM equipment WHERE id = ?').run(req.params.id);

        addToHistory('equipment', req.params.id, 'delete', {}, req.user.id, req.user.name);

        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ═══ POST /api/equipment/:id/serialize — Sérialisation : attribuer UID (qty=1) ou scinder qty > 1 en entités individuelles UID ═══
  app.post(
    '/api/equipment/:id/serialize',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const original = db.prepare('SELECT * FROM equipment WHERE id = ?').get(req.params.id);
        if (!original)
          return res.status(404).json({ success: false, error: 'Équipement introuvable' });

        const qty = original.stock_quantity || 1;

        if (original.uid && qty <= 1)
          return res.status(400).json({
            success: false,
            error: 'Cet équipement possède déjà un UID et sa quantité est de 1',
          });

        // Cas qty = 1 : attribution simple d'un UID sans duplication
        if (qty <= 1) {
          const uid = getNextUid(db);
          db.prepare(
            'UPDATE equipment SET uid = ?, stock_quantity = 1, is_serialized = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          ).run(uid, original.id);

          const updated = db
            .prepare(
              `
          SELECT e.*, ec.name as category_name, ec.icon as category_icon, ec.color as category_color
          FROM equipment e
          LEFT JOIN equipment_categories ec ON e.category_id = ec.id
          WHERE e.id = ?
        `,
            )
            .get(original.id);

          addToHistory(
            'equipment',
            original.id,
            'serialize',
            {
              originalName: original.name,
              originalQty: 1,
              createdItems: [uid],
            },
            req.user.id,
            req.user.name,
          );

          return res.json({
            success: true,
            message: `${original.name} sérialisé — UID ${uid}`,
            created: [{ id: original.id, uid, name: original.name }],
            items: [updated],
            deletedId: null,
          });
        }

        // Cas qty > 1 : scinder en N entités individuelles
        // Si la ligne porte déjà un numéro de série, le client DOIT fournir N numéros
        // de série distincts (un par exemplaire) afin d'éviter la création de doublons
        // synthétiques type "<SN>-001" qui ne correspondent à aucun matériel réel.
        const rawSerials = Array.isArray(req.body?.serials) ? req.body.serials : null;
        const providedSerials = rawSerials
          ? rawSerials.map((s) => (s == null ? '' : String(s).trim())).filter((s) => s.length > 0)
          : null;

        if (original.serial_number) {
          if (
            !providedSerials ||
            providedSerials.length !== qty ||
            new Set(providedSerials).size !== qty
          ) {
            return res.status(400).json({
              success: false,
              error: `Cette ligne a déjà un numéro de série (${original.serial_number}). Le split en ${qty} exemplaires exige ${qty} numéros de série distincts et non vides (champ "serials").`,
            });
          }
        } else if (providedSerials) {
          // Pas de SN sur la ligne d'origine mais le client en fournit : valider quand même
          if (providedSerials.length !== qty || new Set(providedSerials).size !== qty) {
            return res.status(400).json({
              success: false,
              error: `Le tableau "serials" doit contenir ${qty} numéros de série distincts et non vides.`,
            });
          }
        }

        // Vérifier qu'aucun SN fourni n'entre en collision avec un équipement existant
        // (autre que la ligne d'origine, qui sera supprimée).
        if (providedSerials && providedSerials.length > 0) {
          const placeholders = providedSerials.map(() => '?').join(',');
          const collisions = db
            .prepare(
              `SELECT id, serial_number FROM equipment
             WHERE serial_number IN (${placeholders}) AND id != ?`,
            )
            .all(...providedSerials, original.id);
          if (collisions.length > 0) {
            return res.status(409).json({
              success: false,
              error: `Numéro(s) de série déjà utilisé(s) en base : ${collisions.map((c) => c.serial_number).join(', ')}`,
            });
          }
        }

        const insertStmt = db.prepare(`
        INSERT INTO equipment (name, reference, serial_number, category_id, brand, status, location, purchase_date, purchase_price, warranty_end, notes, photo, stock_quantity, is_serialized, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
      `);
        const updateUidStmt = db.prepare('UPDATE equipment SET uid = ? WHERE id = ?');

        const created = [];

        const run = db.transaction(() => {
          for (let i = 1; i <= qty; i++) {
            const name = original.name;
            const serial = providedSerials ? providedSerials[i - 1] : null;

            const result = insertStmt.run(
              name,
              original.reference,
              serial,
              original.category_id,
              original.brand,
              original.status || 'available',
              original.location,
              original.purchase_date,
              original.purchase_price ? (original.purchase_price / qty).toFixed(2) : null,
              original.warranty_end,
              original.notes,
              original.photo,
              req.user.id,
            );

            const newId = result.lastInsertRowid;
            const uid = getNextUid(db);
            updateUidStmt.run(uid, newId);

            created.push({ id: newId, uid, name });
          }

          // Réassigner les tickets SAV au premier exemplaire créé, puis supprimer l'original
          const firstNewId = created[0]?.id;
          if (firstNewId) {
            db.prepare('UPDATE sav_tickets SET equipment_id = ? WHERE equipment_id = ?').run(
              firstNewId,
              original.id,
            );
          }
          db.prepare('DELETE FROM equipment_assignments WHERE equipment_id = ?').run(original.id);
          db.prepare('DELETE FROM equipment WHERE id = ?').run(original.id);
        });

        run();

        // Récupérer les items complets pour le frontend
        const createdIds = created.map((c) => c.id);
        const fullItems = db
          .prepare(
            `SELECT e.*, ec.name as category_name, ec.icon as category_icon, ec.color as category_color
         FROM equipment e
         LEFT JOIN equipment_categories ec ON e.category_id = ec.id
         WHERE e.id IN (${createdIds.map(() => '?').join(',')})`,
          )
          .all(...createdIds);

        addToHistory(
          'equipment',
          original.id,
          'serialize',
          {
            originalName: original.name,
            originalQty: qty,
            createdItems: created.map((c) => c.uid),
          },
          req.user.id,
          req.user.name,
        );

        res.json({
          success: true,
          message: `${original.name} sérialisé en ${qty} entités individuelles`,
          created,
          items: fullItems,
          deletedId: original.id,
        });
      } catch (error) {
        logger.error('Erreur sérialisation:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur lors de la sérialisation' });
      }
    },
  );
}

// ═══ CATÉGORIES → voir equipmentCategoriesRoutes.js ═══

export { setupEquipmentCategoriesRoutes } from './equipmentCategoriesRoutes.js';

// ═══ ASSIGNATIONS → voir equipmentAssignmentsRoutes.js ═══

export { setupEquipmentAssignmentsRoutes } from './equipmentAssignmentsRoutes.js';

// ═══ TICKETS SAV → voir equipmentSavRoutes.js ═══

export { setupSavTicketsRoutes } from './equipmentSavRoutes.js';

// ═══ LISTES FAVORIS / SURVEILLANCE → voir equipmentListsRoutes.js ═══

export { setupEquipmentListsRoutes } from './equipmentListsRoutes.js';
