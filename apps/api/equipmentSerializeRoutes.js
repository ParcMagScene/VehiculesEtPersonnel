// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel — Sérialisation d'un équipement (attribution d'UID ou scission)
// ═══════════════════════════════════════════════════════════════

import { equipmentListCache, invalidateOnSuccess } from './cache.js';
import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { getNextUid } from './services/uidCounter.js';

export function setupEquipmentSerializeRoutes(app, authenticateToken, requireAdmin) {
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
