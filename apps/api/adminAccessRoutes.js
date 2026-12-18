// ═══════════════════════════════════════════════════════════════
// Module Administration — Demandes d'accès, invitations et emails autorisés
// Extrait de adminRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { AUDIT_ACTIONS, auditLog } from './auditLog.js';
import db from './database.js';
import { alertAccessRequest } from './emailService.js';
import logger from './logger.js';
import { accessRequestSchema, checkEmailSchema } from './schemas/auth.js';
import { validate } from './schemas/imports.js';

export function setupAdminAccessRoutes(app, authenticateToken, requireAdmin) {
  // Créer une demande d'accès (ou auto-approuver si email déjà autorisé)
  app.post('/api/access-requests', validate(accessRequestSchema), async (req, res) => {
    try {
      const { email, name } = req.body;

      if (!email || !name) {
        return res.status(400).json({ success: false, error: 'Email et nom requis' });
      }

      // Vérifier si l'email existe déjà en tant qu'utilisateur
      const existingUser = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (existingUser) {
        return res.status(400).json({
          success: false,
          error: 'Cet email est déjà enregistré. Connectez-vous directement.',
        });
      }

      // Vérifier si l'email est déjà autorisé par un admin
      const authorizedEmail = db
        .prepare('SELECT * FROM authorized_emails WHERE email = ? AND status = ?')
        .get(email, 'pending');

      if (authorizedEmail) {
        // Email déjà autorisé → l'utilisateur peut créer son mot de passe directement
        return res.json({
          success: true,
          autoApproved: true,
          message: 'Votre email est déjà autorisé ! Vous pouvez créer votre mot de passe.',
        });
      }

      // Vérifier si une demande est déjà en cours
      const existingRequest = db
        .prepare('SELECT * FROM access_requests WHERE email = ? AND status = ?')
        .get(email, 'pending');

      if (existingRequest) {
        return res
          .status(400)
          .json({ success: false, error: 'Une demande est déjà en cours pour cet email' });
      }

      // Créer la demande (email non autorisé → besoin approbation admin)
      const stmt = db.prepare(`
      INSERT INTO access_requests (email, name, status)
      VALUES (?, ?, 'pending')
    `);

      const result = stmt.run(email, name);

      // Alerte email aux admins
      alertAccessRequest(db, { name, email }).catch(() => {});

      res.json({
        success: true,
        autoApproved: false,
        message: "Un email d'activation vous sera envoyé après validation par un administrateur.",
        id: result.lastInsertRowid,
      });
    } catch (error) {
      logger.error("Erreur création demande d'accès:", error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Vérifier si un email est autorisé (pour le lien direct de création de compte)
  app.post('/api/access-requests/check-email', validate(checkEmailSchema), async (req, res) => {
    try {
      const { email } = req.body;
      if (!email) {
        return res.status(400).json({ success: false, error: 'Email requis' });
      }

      // Vérifier si déjà utilisateur
      const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existingUser) {
        return res.json({ authorized: false, reason: 'already_registered' });
      }

      // Vérifier si autorisé
      const authorized = db
        .prepare('SELECT * FROM authorized_emails WHERE email = ? AND status = ?')
        .get(email, 'pending');

      // Récupérer le nom depuis la demande d'accès si elle existe
      let name = null;
      if (authorized) {
        const request = db
          .prepare(
            'SELECT name FROM access_requests WHERE email = ? ORDER BY created_at DESC LIMIT 1',
          )
          .get(email);
        name = request?.name || null;
      }

      res.json({ authorized: !!authorized, name });
    } catch (_error) {
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Lister les demandes d'accès (admin seulement)
  app.get('/api/access-requests', authenticateToken, requireAdmin, (req, res) => {
    try {
      const stmt = db.prepare(`
      SELECT ar.*, u.name as reviewed_by_name
      FROM access_requests ar
      LEFT JOIN users u ON ar.reviewed_by = u.id
      ORDER BY 
        CASE ar.status 
          WHEN 'pending' THEN 1 
          WHEN 'approved' THEN 2 
          WHEN 'rejected' THEN 3 
        END,
        ar.created_at DESC
    `);

      const requests = stmt.all();
      res.json(requests);
    } catch (error) {
      logger.error('Erreur récupération demandes:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Approuver/rejeter une demande (admin seulement)
  app.patch('/api/access-requests/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { status, is_admin } = req.body;

      if (!['approved', 'rejected'].includes(status)) {
        return res.status(400).json({ success: false, error: 'Status invalide' });
      }

      // Récupérer la demande
      const request = db.prepare('SELECT * FROM access_requests WHERE id = ?').get(id);
      if (!request) {
        return res.status(404).json({ success: false, error: 'Demande non trouvée' });
      }

      if (request.status !== 'pending') {
        return res.status(400).json({ success: false, error: 'Cette demande a déjà été traitée' });
      }

      // Mettre à jour le statut
      const updateStmt = db.prepare(`
      UPDATE access_requests 
      SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);

      updateStmt.run(status, req.user.id, id);

      // Si approuvée, créer l'email autorisé
      if (status === 'approved') {
        const authStmt = db.prepare(`
        INSERT INTO authorized_emails (email, status, is_admin)
        VALUES (?, 'pending', ?)
        ON CONFLICT(email) DO UPDATE SET is_admin = excluded.is_admin
      `);

        try {
          authStmt.run(request.email, is_admin ? 1 : 0);
          logger.info('✅ Email autorisé');
        } catch (error) {
          logger.error('Erreur ajout email autorisé:', error);
        }
      }

      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action:
          status === 'approved'
            ? AUDIT_ACTIONS.ACCESS_REQUEST_APPROVE
            : AUDIT_ACTIONS.ACCESS_REQUEST_REJECT,
        targetType: 'access_request',
        targetId: id,
        details: { email: request.email, name: request.name },
        req,
      });
      res.json({
        success: true,
        message: `Demande ${status === 'approved' ? 'approuvée' : 'rejetée'}`,
        request: {
          email: request.email,
          name: request.name,
        },
      });
    } catch (error) {
      logger.error('Erreur traitement demande:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Compter les demandes en attente (admin)
  app.get('/api/access-requests/count/pending', authenticateToken, requireAdmin, (req, res) => {
    try {
      const stmt = db.prepare('SELECT COUNT(*) as count FROM access_requests WHERE status = ?');
      const result = stmt.get('pending');
      res.json({ count: result.count });
    } catch (error) {
      logger.error('Erreur comptage demandes:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Compter les demandes en attente (interventions + réservations) pour badge admin
  app.get('/api/pending-requests-count', authenticateToken, requireAdmin, (req, res) => {
    try {
      const interventionStmt = db.prepare(
        "SELECT COUNT(*) as count FROM maintenances WHERE status IN ('pending', 'reported')",
      );
      const interventionResult = interventionStmt.get();

      const reservationStmt = db.prepare(
        "SELECT COUNT(*) as count FROM reservation_requests WHERE status = 'pending'",
      );
      const reservationResult = reservationStmt.get();

      res.json({
        interventionRequests: interventionResult.count,
        reservationRequests: reservationResult.count,
        total: interventionResult.count + reservationResult.count,
      });
    } catch (error) {
      logger.error('Erreur comptage demandes:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Récupérer les demandes de réservation en attente (pour le popup)
  app.get('/api/reservation-requests/pending', authenticateToken, requireAdmin, (req, res) => {
    try {
      const stmt = db.prepare(`
      SELECT rr.*, u.name as requester_name, v.name as vehicle_name, v.registration
      FROM reservation_requests rr
      LEFT JOIN users u ON rr.requested_by = u.id
      LEFT JOIN vehicles v ON rr.vehicle_id = v.id
      WHERE rr.status = 'pending'
      ORDER BY rr.requested_at DESC
    `);
      const requests = stmt.all();
      res.json(requests);
    } catch (error) {
      logger.error('Erreur récupération demandes:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ============ GESTION DES EMAILS AUTORISÉS (ADMIN) ============

  // Récupérer tous les emails autorisés
  app.get('/api/authorized-emails', authenticateToken, requireAdmin, (req, res) => {
    try {
      const stmt = db.prepare('SELECT * FROM authorized_emails ORDER BY created_at DESC');
      const emails = stmt.all();
      res.json(emails);
    } catch (error) {
      logger.error('Erreur récupération emails:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Ajouter un email autorisé (admin)
  app.post('/api/authorized-emails', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({ success: false, error: 'Email requis' });
      }

      // Vérifier si l'email existe déjà
      const checkStmt = db.prepare('SELECT * FROM authorized_emails WHERE email = ?');
      const existing = checkStmt.get(email);

      if (existing) {
        return res.status(400).json({ success: false, error: 'Cet email est déjà autorisé' });
      }

      const stmt = db.prepare('INSERT INTO authorized_emails (email, status) VALUES (?, ?)');
      const result = stmt.run(email, 'pending');
      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: AUDIT_ACTIONS.AUTHORIZED_EMAIL_ADD,
        targetType: 'email',
        targetId: result.lastInsertRowid,
        details: { email },
        req,
      });

      res.status(201).json({ id: result.lastInsertRowid, email, status: 'pending' });
    } catch (error) {
      logger.error('Erreur ajout email:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Supprimer un email autorisé (admin)
  app.delete('/api/authorized-emails/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { id } = req.params;
      const stmt = db.prepare('DELETE FROM authorized_emails WHERE id = ?');
      stmt.run(id);
      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: AUDIT_ACTIONS.AUTHORIZED_EMAIL_DELETE,
        targetType: 'email',
        targetId: id,
        req,
      });
      res.json({ success: true });
    } catch (error) {
      logger.error('Erreur suppression email:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ============ GESTION DES UTILISATEURS (ADMIN) ============
}
