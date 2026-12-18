// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel — Routes tickets SAV (liste, demande, création,
// mise à jour, suppression, liaison, rapports et PDF).
// Extraites de equipmentRoutes.js.
// ═══════════════════════════════════════════════════════════════

import PDFDocument from 'pdfkit';

import { equipmentListCache, invalidateOnSuccess } from './cache.js';
import db, { addToHistory } from './database.js';
import { alertSavTicketCreated } from './emailService.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { parsePagination, sendPaginated } from './utils/pagination.js';
import { safeContentDispositionName } from './utils/safeFilename.js';

// ============ TICKETS SAV ============

export function setupSavTicketsRoutes(
  app,
  authenticateToken,
  requireAdmin,
  requireEquipmentMaintenanceAccess,
) {
  // GET /api/sav-tickets
  app.get('/api/sav-tickets', authenticateToken, requireEquipmentMaintenanceAccess, (req, res) => {
    try {
      const { equipment_id, status, priority } = req.query;
      let sql = `
        SELECT st.*, e.name as equipment_name, e.reference as equipment_reference,
               e.uid as equipment_uid, e.serial_number as equipment_serial_number,
               ec.icon as category_icon, ec.color as category_color,
               u.name as reported_by_name,
               p.first_name as tech_first_name, p.last_name as tech_last_name
        FROM sav_tickets st
        LEFT JOIN equipment e ON st.equipment_id = e.id
        LEFT JOIN equipment_categories ec ON e.category_id = ec.id
        LEFT JOIN users u ON st.reported_by = u.id
        LEFT JOIN persons p ON st.assigned_to = p.id
        WHERE 1=1
      `;
      const params = [];
      if (equipment_id) {
        sql += ' AND st.equipment_id = ?';
        params.push(equipment_id);
      }
      if (status) {
        sql += ' AND st.status = ?';
        params.push(status);
      }
      if (priority) {
        sql += ' AND st.priority = ?';
        params.push(priority);
      }
      sql += ' ORDER BY st.created_at DESC';

      // [S2-2] Pagination retro-compat
      const p = parsePagination(req);
      return sendPaginated(res, db.prepare(sql).all(...params), p);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/sav-tickets/stats
  app.get(
    '/api/sav-tickets/stats',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    (req, res) => {
      try {
        const stats = {
          open: db.prepare("SELECT COUNT(*) as c FROM sav_tickets WHERE status = 'open'").get().c,
          in_progress: db
            .prepare("SELECT COUNT(*) as c FROM sav_tickets WHERE status = 'in_progress'")
            .get().c,
          waiting_parts: db
            .prepare("SELECT COUNT(*) as c FROM sav_tickets WHERE status = 'waiting_parts'")
            .get().c,
          resolved: db
            .prepare("SELECT COUNT(*) as c FROM sav_tickets WHERE status = 'resolved'")
            .get().c,
          closed: db.prepare("SELECT COUNT(*) as c FROM sav_tickets WHERE status = 'closed'").get()
            .c,
          total_cost: db
            .prepare(
              'SELECT COALESCE(SUM(cost), 0) as total FROM sav_tickets WHERE cost IS NOT NULL',
            )
            .get().total,
        };
        res.json(stats);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // GET /api/sav-tickets/report — Rapport maintenance matériel (journalier/hebdo/mensuel)
  // Query params: start (YYYY-MM-DD), end (YYYY-MM-DD), type ('entries'|'exits'|'all')
  app.get(
    '/api/sav-tickets/report',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    (req, res) => {
      try {
        const { start, end, type } = req.query;
        if (!start || !end)
          return res.status(400).json({ success: false, error: 'Paramètres start et end requis' });

        let sql = `
        SELECT st.id, st.title, st.description, st.cost, st.status, st.type as ticket_type,
               st.created_at, st.resolved_at, st.updated_at,
               e.name as equipment_name, e.reference as equipment_reference,
               e.uid as equipment_uid, e.serial_number as equipment_serial_number,
               u.name as reported_by_name
        FROM sav_tickets st
        LEFT JOIN equipment e ON st.equipment_id = e.id
        LEFT JOIN users u ON st.reported_by = u.id
        WHERE 1=1
      `;
        const params = [];

        if (type === 'entries') {
          sql += ' AND DATE(st.created_at) >= ? AND DATE(st.created_at) <= ?';
          params.push(start, end);
        } else if (type === 'exits') {
          sql +=
            ' AND st.resolved_at IS NOT NULL AND DATE(st.resolved_at) >= ? AND DATE(st.resolved_at) <= ?';
          params.push(start, end);
        } else {
          // 'all' : entrées OU sorties dans la période
          sql +=
            ' AND (DATE(st.created_at) BETWEEN ? AND ? OR (st.resolved_at IS NOT NULL AND DATE(st.resolved_at) BETWEEN ? AND ?))';
          params.push(start, end, start, end);
        }
        sql += ' ORDER BY st.created_at DESC';

        const rows = db.prepare(sql).all(...params);
        res.json(rows);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // Helper : recalcule le statut d'un équipement en fonction de ses tickets SAV et assignments
  const refreshEquipmentStatus = (equipmentId) => {
    if (!equipmentId) return;
    const activeTickets = db
      .prepare(
        "SELECT COUNT(*) as c FROM sav_tickets WHERE equipment_id = ? AND status IN ('open', 'in_progress', 'waiting_parts')",
      )
      .get(equipmentId);
    if (activeTickets.c > 0) {
      db.prepare(
        "UPDATE equipment SET status = 'maintenance', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(equipmentId);
    } else {
      const hasAssignment = db
        .prepare(
          "SELECT COUNT(*) as c FROM equipment_assignments WHERE equipment_id = ? AND status = 'active'",
        )
        .get(equipmentId);
      const newStatus = hasAssignment.c > 0 ? 'in_use' : 'available';
      db.prepare(
        'UPDATE equipment SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).run(newStatus, equipmentId);
    }
  };

  // POST /api/sav-tickets/request — Demande SAV (tous utilisateurs authentifiés)
  app.post('/api/sav-tickets/request', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const { equipment_id, title, description, type, priority } = req.body;
      const equipmentId = Number.parseInt(equipment_id, 10);
      if (!Number.isInteger(equipmentId) || equipmentId <= 0 || !title)
        return res.status(400).json({ success: false, error: 'Équipement et titre requis' });

      const equipmentExists = db.prepare('SELECT id FROM equipment WHERE id = ?').get(equipmentId);
      if (!equipmentExists) {
        return res.status(400).json({ success: false, error: 'Équipement introuvable' });
      }

      const result = db
        .prepare(
          `
        INSERT INTO sav_tickets (equipment_id, reported_by, assigned_to, type, priority, status, title, description)
        VALUES (?, ?, NULL, ?, ?, 'open', ?, ?)
      `,
        )
        .run(equipmentId, req.user.id, type || 'panne', priority || 'medium', title, description);

      // Alerte email aux admins
      try {
        alertSavTicketCreated(
          db,
          { equipment_id: equipmentId, title, type, priority, description },
          req.user.name,
        );
      } catch (emailErr) {
        logger.warn('Alerte email SAV:', emailErr.message);
      }

      res.status(201).json({ id: result.lastInsertRowid });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/sav-tickets
  app.post('/api/sav-tickets', authenticateToken, requireEquipmentMaintenanceAccess, (req, res) => {
    try {
      const { equipment_id, assigned_to, type, priority, title, description } = req.body;
      const equipmentId = Number.parseInt(equipment_id, 10);
      if (!Number.isInteger(equipmentId) || equipmentId <= 0 || !title)
        return res.status(400).json({ success: false, error: 'Équipement et titre requis' });

      const equipmentExists = db.prepare('SELECT id FROM equipment WHERE id = ?').get(equipmentId);
      if (!equipmentExists) {
        return res.status(400).json({ success: false, error: 'Équipement introuvable' });
      }

      let assignedTo = null;
      if (assigned_to !== null && assigned_to !== undefined && assigned_to !== '') {
        const parsedAssigned = Number.parseInt(assigned_to, 10);
        if (!Number.isInteger(parsedAssigned) || parsedAssigned <= 0) {
          return res.status(400).json({ success: false, error: 'Technicien assigné invalide' });
        }
        const personExists = db.prepare('SELECT id FROM persons WHERE id = ?').get(parsedAssigned);
        if (!personExists) {
          return res.status(400).json({ success: false, error: 'Technicien assigné introuvable' });
        }
        assignedTo = parsedAssigned;
      }

      const result = db
        .prepare(
          `
        INSERT INTO sav_tickets (equipment_id, reported_by, assigned_to, type, priority, status, title, description)
        VALUES (?, ?, ?, ?, ?, 'open', ?, ?)
      `,
        )
        .run(
          equipmentId,
          req.user.id,
          assignedTo,
          type || 'panne',
          priority || 'medium',
          title,
          description,
        );

      // Mettre l'équipement en maintenance
      refreshEquipmentStatus(equipmentId);

      // Alerte email aux admins
      try {
        alertSavTicketCreated(
          db,
          { equipment_id: equipmentId, title, type, priority, description },
          req.user.name,
        );
      } catch (emailErr) {
        logger.warn('Alerte email SAV:', emailErr.message);
      }

      res.status(201).json({ id: result.lastInsertRowid });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PUT /api/sav-tickets/:id
  // [AUDIT FIX MED-W1] Transitions d'état SAV autorisées
  const VALID_SAV_TRANSITIONS = {
    open: ['in_progress', 'waiting_parts', 'closed'],
    in_progress: ['waiting_parts', 'resolved', 'closed'],
    waiting_parts: ['in_progress', 'resolved', 'closed'],
    resolved: ['closed', 'open'], // réouverture possible
    closed: ['open'], // réouverture uniquement
  };

  app.put(
    '/api/sav-tickets/:id',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    (req, res) => {
      try {
        const { assigned_to, type, priority, status, title, description, resolution, cost } =
          req.body;

        const oldTicket = db.prepare('SELECT * FROM sav_tickets WHERE id = ?').get(req.params.id);
        if (!oldTicket) return res.status(404).json({ success: false, error: 'Ticket non trouvé' });

        // [AUDIT FIX MED-W1] Valider la transition d'état
        if (status && status !== oldTicket.status) {
          const allowed = VALID_SAV_TRANSITIONS[oldTicket.status];
          if (!allowed || !allowed.includes(status)) {
            return res.status(400).json({
              error: `Transition de statut invalide : ${oldTicket.status} → ${status}`,
              allowed: allowed || [],
            });
          }
        }

        const resolvedAt =
          (status === 'resolved' || status === 'closed') &&
          oldTicket.status !== 'resolved' &&
          oldTicket.status !== 'closed'
            ? new Date().toISOString()
            : oldTicket.resolved_at;

        db.prepare(
          `
        UPDATE sav_tickets SET assigned_to = ?, type = ?, priority = ?, status = ?, title = ?, description = ?, resolution = ?, cost = ?, resolved_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
        ).run(
          assigned_to,
          type,
          priority,
          status,
          title,
          description,
          resolution,
          cost,
          resolvedAt,
          req.params.id,
        );

        // Recalculer le statut de l'équipement (maintenance ↔ available/in_use)
        refreshEquipmentStatus(oldTicket.equipment_id);

        const saved = db.prepare('SELECT * FROM sav_tickets WHERE id = ?').get(req.params.id);
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/sav-tickets/duplicates — Supprimer les doublons existants (garder le plus ancien)
  // NOTE: route spécifique AVANT la route paramétrique /:id
  app.delete(
    '/api/sav-tickets/duplicates',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        // Doublons = même title (N° intervention + nom article)
        const dupes = db
          .prepare(
            `
        SELECT id FROM sav_tickets WHERE id NOT IN (
          SELECT MIN(id) FROM sav_tickets GROUP BY LOWER(TRIM(title))
        )
      `,
          )
          .all();
        if (dupes.length === 0) {
          return res.json({ removed: 0, message: 'Aucun doublon trouvé' });
        }
        const ids = dupes.map((d) => d.id);
        const placeholders = ids.map(() => '?').join(',');
        db.prepare(`DELETE FROM sav_tickets WHERE id IN (${placeholders})`).run(...ids);
        addToHistory(
          'sav_tickets',
          null,
          'remove_duplicates',
          { removed: ids.length },
          req.user.id,
          req.user.name,
        );
        res.json({ removed: ids.length, message: `${ids.length} doublon(s) supprimé(s)` });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/sav-tickets/:id
  app.delete(
    '/api/sav-tickets/:id',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const ticket = db
          .prepare('SELECT equipment_id FROM sav_tickets WHERE id = ?')
          .get(req.params.id);
        db.prepare('DELETE FROM sav_tickets WHERE id = ?').run(req.params.id);
        // Recalculer le statut de l'équipement après suppression
        if (ticket) refreshEquipmentStatus(ticket.equipment_id);
        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // GET /api/sav-tickets/unlinked — Tickets SAV importés non liés à un équipement
  app.get(
    '/api/sav-tickets/unlinked',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    (req, res) => {
      try {
        const tickets = db
          .prepare(
            `
        SELECT id, title, description, status, cost, import_code, import_serial, import_name, created_at, resolved_at
        FROM sav_tickets WHERE equipment_id IS NULL
        ORDER BY created_at DESC
      `,
          )
          .all();
        res.json(tickets);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/sav-tickets/:id/link — Lier manuellement un ticket à un équipement
  app.put(
    '/api/sav-tickets/:id/link',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const { equipment_id } = req.body;
        if (!equipment_id)
          return res.status(400).json({ success: false, error: 'equipment_id requis' });

        const ticket = db.prepare('SELECT * FROM sav_tickets WHERE id = ?').get(req.params.id);
        if (!ticket) return res.status(404).json({ success: false, error: 'Ticket non trouvé' });

        db.prepare(
          'UPDATE sav_tickets SET equipment_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(equipment_id, req.params.id);
        const saved = db.prepare('SELECT * FROM sav_tickets WHERE id = ?').get(req.params.id);
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ── Helper PDF : dessiner un tableau SAV sur un document PDFKit ──
  const drawSavPdfTable = (doc, rows, title, subtitle) => {
    const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    // En-tête
    doc.fontSize(16).font('Helvetica-Bold').text(title, { align: 'center' });
    doc.moveDown(0.2);
    if (subtitle) {
      doc.fontSize(10).font('Helvetica').fillColor('#666666').text(subtitle, { align: 'center' });
      doc.fillColor('#000000');
    }
    doc.moveDown(0.2);
    const now = new Date();
    doc
      .fontSize(7)
      .fillColor('#999999')
      .text(
        `Généré le ${now.toLocaleDateString('fr-FR')} à ${now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} — ${rows.length} élément${rows.length > 1 ? 's' : ''}`,
        { align: 'center' },
      );
    doc.fillColor('#000000');
    doc.moveDown(0.5);

    if (rows.length === 0) {
      doc.fontSize(11).font('Helvetica').text('Aucune intervention trouvée.', { align: 'center' });
      return;
    }

    // Colonnes
    const cols = [
      { label: 'Référence', width: 60, key: 'equipment_reference' },
      { label: 'Matériel', width: 90, key: 'equipment_name' },
      { label: 'UID', width: 45, key: 'equipment_uid' },
      { label: 'N° Série', width: 55, key: 'equipment_serial_number' },
      { label: 'Intervention', width: 120, key: 'title' },
      { label: 'Statut', width: 50, key: 'status' },
      { label: 'Entrée', width: 55, key: 'created_at' },
      { label: 'Sortie', width: 55, key: 'resolved_at' },
      { label: 'Coût', width: 45, key: 'cost' },
    ];
    const totalColW = cols.reduce((s, c) => s + c.width, 0);
    const scale = pageW / totalColW;
    cols.forEach((c) => {
      c.width = Math.floor(c.width * scale);
    });

    const STATUS_LABELS = {
      open: 'Ouvert',
      in_progress: 'En cours',
      waiting_parts: 'Att. pièces',
      resolved: 'Résolu',
      closed: 'Fermé',
    };
    const fmtDate = (d) => {
      if (!d) return '—';
      try {
        return new Date(d).toLocaleDateString('fr-FR');
      } catch {
        return '—';
      }
    };
    const fmtCost = (c) => {
      if (c == null) return '—';
      return parseFloat(c).toFixed(2) + ' €';
    };

    const fs = 7;
    const rowH = 14;
    const headerH = 16;

    // Header
    let x = leftX;
    const headerY = doc.y;
    doc.rect(leftX, headerY, pageW, headerH).fillColor('#374151').fill();
    doc.font('Helvetica-Bold').fontSize(fs).fillColor('#ffffff');
    cols.forEach((col) => {
      doc.text(col.label, x + 2, headerY + 4, { width: col.width - 4, lineBreak: false });
      x += col.width;
    });
    doc.fillColor('#000000');
    doc.y = headerY + headerH;

    // Rows
    let totalCost = 0;
    rows.forEach((row, i) => {
      if (doc.y + rowH > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage();
      }
      const rowY = doc.y;
      if (i % 2 === 0) {
        doc.rect(leftX, rowY, pageW, rowH).fillColor('#f9fafb').fill();
      }
      doc.font('Helvetica').fontSize(fs).fillColor('#333333');
      x = leftX;
      cols.forEach((col) => {
        let val;
        if (col.key === 'cost') {
          val = fmtCost(row.cost);
          if (row.cost) totalCost += parseFloat(row.cost);
        } else if (col.key === 'created_at') val = fmtDate(row.created_at);
        else if (col.key === 'resolved_at') val = fmtDate(row.resolved_at);
        else if (col.key === 'status') val = STATUS_LABELS[row.status] || row.status || '—';
        else if (col.key === 'title')
          val = (row.title || '') + (row.description ? ` — ${row.description}` : '');
        else val = row[col.key] || '—';
        doc.text(String(val).substring(0, 40), x + 2, rowY + 3, {
          width: col.width - 4,
          lineBreak: false,
        });
        x += col.width;
      });
      doc.y = rowY + rowH;
    });

    // Footer
    doc.moveDown(0.3);
    doc
      .moveTo(leftX, doc.y)
      .lineTo(leftX + pageW, doc.y)
      .strokeColor('#333333')
      .lineWidth(1)
      .stroke();
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text(`Total : ${rows.length} intervention${rows.length > 1 ? 's' : ''}`, leftX, doc.y);
    doc.text(
      `Coût total : ${fmtCost(totalCost)}`,
      leftX + pageW / 2,
      doc.y - doc.currentLineHeight(),
      { width: pageW / 2, align: 'right' },
    );
  };

  // GET /api/sav-tickets/report/pdf — Rapport maintenance en PDF (par période)
  app.get(
    '/api/sav-tickets/report/pdf',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    (req, res) => {
      try {
        const { start, end, type } = req.query;
        if (!start || !end)
          return res.status(400).json({ success: false, error: 'Paramètres start et end requis' });

        let sql = `
        SELECT st.id, st.title, st.description, st.cost, st.status, st.type as ticket_type,
               st.created_at, st.resolved_at,
               e.name as equipment_name, e.reference as equipment_reference,
               e.uid as equipment_uid, e.serial_number as equipment_serial_number,
               u.name as reported_by_name
        FROM sav_tickets st
        LEFT JOIN equipment e ON st.equipment_id = e.id
        LEFT JOIN users u ON st.reported_by = u.id
        WHERE 1=1
      `;
        const params = [];
        if (type === 'entries') {
          sql += ' AND DATE(st.created_at) >= ? AND DATE(st.created_at) <= ?';
          params.push(start, end);
        } else if (type === 'exits') {
          sql +=
            ' AND st.resolved_at IS NOT NULL AND DATE(st.resolved_at) >= ? AND DATE(st.resolved_at) <= ?';
          params.push(start, end);
        } else {
          sql +=
            ' AND (DATE(st.created_at) BETWEEN ? AND ? OR (st.resolved_at IS NOT NULL AND DATE(st.resolved_at) BETWEEN ? AND ?))';
          params.push(start, end, start, end);
        }
        sql += ' ORDER BY st.created_at DESC';
        const rows = db.prepare(sql).all(...params);

        const TYPE_LABELS = { entries: 'Entrées', exits: 'Sorties', all: 'Entrées & Sorties' };
        const subtitle = `Du ${start} au ${end} — ${TYPE_LABELS[type] || 'Tous'}`;

        const doc = new PDFDocument({
          size: 'A4',
          layout: 'landscape',
          margins: { top: 25, bottom: 20, left: 20, right: 20 },
          info: { Title: `Rapport Maintenance - ${start} au ${end}`, Author: 'eM@g' },
        });
        const filename = safeContentDispositionName(
          `rapport-maintenance-${start}-${end}.pdf`,
          'rapport-maintenance.pdf',
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        doc.pipe(res);
        drawSavPdfTable(doc, rows, 'Rapport Maintenance Matériel', subtitle);
        doc.end();
      } catch (error) {
        logger.error('GET /api/sav-tickets/report/pdf error:', error);
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    },
  );

  // GET /api/sav-tickets/active/pdf — PDF de tout le matériel en SAV (tickets actifs)
  app.get(
    '/api/sav-tickets/active/pdf',
    authenticateToken,
    requireEquipmentMaintenanceAccess,
    (req, res) => {
      try {
        const rows = db
          .prepare(
            `
        SELECT st.id, st.title, st.description, st.cost, st.status, st.type as ticket_type,
               st.created_at, st.resolved_at,
               e.name as equipment_name, e.reference as equipment_reference,
               e.uid as equipment_uid, e.serial_number as equipment_serial_number,
               u.name as reported_by_name
        FROM sav_tickets st
        LEFT JOIN equipment e ON st.equipment_id = e.id
        LEFT JOIN users u ON st.reported_by = u.id
        WHERE st.status IN ('open', 'in_progress', 'waiting_parts')
        ORDER BY st.created_at DESC
      `,
          )
          .all();

        const doc = new PDFDocument({
          size: 'A4',
          layout: 'landscape',
          margins: { top: 25, bottom: 20, left: 20, right: 20 },
          info: { Title: 'Matériel en SAV / Maintenance', Author: 'eM@g' },
        });
        const today = new Date().toISOString().slice(0, 10);
        const filename = `materiel-en-sav-${today}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        doc.pipe(res);
        drawSavPdfTable(
          doc,
          rows,
          'Matériel en SAV / Maintenance',
          'Tickets actifs (ouverts, en cours, en attente de pièces)',
        );
        doc.end();
      } catch (error) {
        logger.error('GET /api/sav-tickets/active/pdf error:', error);
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    },
  );
}
