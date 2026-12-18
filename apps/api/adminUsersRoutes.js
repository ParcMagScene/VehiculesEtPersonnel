// ═══════════════════════════════════════════════════════════════
// Module Administration — Gestion des utilisateurs et réinitialisation
// Extrait de adminRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

import { AUDIT_ACTIONS, auditLog } from './auditLog.js';
import db from './database.js';
import { getTransporter as _getTransporter } from './emailService.js';
import logger from './logger.js';
import { validatePassword } from './passwordPolicy.js';
import { checkEmailSchema, setNewPasswordSchema } from './schemas/auth.js';
import { validate } from './schemas/imports.js';

// Map camelCase permission keys → snake_case (legacy compat)
const PERM_KEY_MAP = {
  canManageMaintenance: 'can_manage_vehicle_maintenance',
  canManageVehicleMaintenance: 'can_manage_vehicle_maintenance',
  canManageEquipmentMaintenance: 'can_manage_equipment_maintenance',
  canManageCatalog: 'can_manage_catalog',
  canManageTrucks: 'can_manage_trucks',
  canManageAnnuaire: 'can_manage_annuaire',
  readOnly: 'read_only',
};
function normalizePermissions(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const normalized = PERM_KEY_MAP[k] || k;
    if (v) out[normalized] = true;
  }
  return out;
}

export function setupAdminUsersRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { JWT_SECRET, JWT_EXPIRY_DAYS, COOKIE_NAME, cookieOptions },
) {
  // Récupérer les noms des utilisateurs (tous les utilisateurs authentifiés)
  app.get('/api/users/names', authenticateToken, (req, res) => {
    try {
      const stmt = db.prepare('SELECT id, name, email, avatar FROM users ORDER BY name');
      const users = stmt.all();
      res.json(users);
    } catch (error) {
      logger.error('Erreur récupération noms utilisateurs:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Création directe d'un utilisateur par l'admin
  app.post('/api/users', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const {
        email,
        name,
        password,
        isAdmin = false,
        readOnly = false,
        permissions: rawPermissions,
      } = req.body;
      if (!email || !name || !password) {
        return res.status(400).json({ success: false, error: 'Email, nom et mot de passe requis' });
      }
      const pwError = validatePassword(password);
      if (pwError) return res.status(400).json({ success: false, error: pwError });

      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing)
        return res
          .status(409)
          .json({ success: false, error: 'Un utilisateur avec cet email existe déjà' });

      const passwordHash = await bcrypt.hash(password, 12);
      // Construire les permissions : lecture seule OU permissions granulaires
      let permissions = {};
      if (readOnly) {
        permissions = { read_only: true };
      } else if (rawPermissions && typeof rawPermissions === 'object') {
        // Les clés camelCase du client (`canManageAnnuaire`, …) sont converties
        // en snake_case par normalizePermissions avant la liste blanche.
        const normalized = normalizePermissions(rawPermissions);
        const allowedKeys = [
          'can_manage_vehicle_maintenance',
          'can_manage_equipment_maintenance',
          'can_manage_catalog',
          'can_manage_trucks',
          'can_manage_annuaire',
          'read_only',
        ];
        for (const key of allowedKeys) {
          if (normalized[key]) permissions[key] = true;
        }
      }
      const permissionsJson = JSON.stringify(permissions);

      const result = db
        .prepare(
          'INSERT INTO users (email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?)',
        )
        .run(email, name.trim(), passwordHash, isAdmin ? 1 : 0, permissionsJson);

      // Ajouter aussi dans authorized_emails pour ne pas bloquer une future reconnexion
      const emailExists = db
        .prepare('SELECT id, status FROM authorized_emails WHERE email = ?')
        .get(email);
      if (!emailExists) {
        db.prepare(
          'INSERT INTO authorized_emails (email, status, activated_at) VALUES (?, ?, CURRENT_TIMESTAMP)',
        ).run(email, 'activated');
      } else if (emailExists.status !== 'activated') {
        db.prepare(
          'UPDATE authorized_emails SET status = ?, activated_at = CURRENT_TIMESTAMP WHERE email = ?',
        ).run('activated', email);
      }

      auditLog(AUDIT_ACTIONS.USER_CREATE, req.user?.id, {
        targetUserId: result.lastInsertRowid,
        email,
      });
      res.status(201).json({ success: true, id: result.lastInsertRowid, email, name: name.trim() });
    } catch (error) {
      logger.error('Erreur création utilisateur:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  app.get('/api/users', authenticateToken, requireAdmin, (req, res) => {
    try {
      const stmt = db.prepare(
        'SELECT id, email, name, is_admin, is_blocked, avatar, permissions, created_at FROM users ORDER BY created_at DESC',
      );
      const users = stmt.all();
      res.json(
        users.map((u) => {
          let perms = {};
          try {
            perms = u.permissions ? JSON.parse(u.permissions) : {};
          } catch {
            /* ignored */
          }
          const normalized = normalizePermissions(perms);
          return {
            ...u,
            isAdmin: u.is_admin === 1,
            isBlocked: u.is_blocked === 1,
            permissions: normalized,
          };
        }),
      );
    } catch (error) {
      logger.error('Erreur récupération utilisateurs:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Mettre à jour un utilisateur (admin)
  app.patch('/api/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { isAdmin, newPassword, permissions, isBlocked } = req.body;

      if (isBlocked !== undefined) {
        db.prepare('UPDATE users SET is_blocked = ? WHERE id = ?').run(isBlocked ? 1 : 0, id);
        if (isBlocked) {
          // Invalider toutes les sessions pour déconnecter immédiatement l'utilisateur
          const result = db.prepare('DELETE FROM active_sessions WHERE user_id = ?').run(id);
          auditLog({
            actorId: req.user.id,
            actorEmail: req.user.email,
            action: AUDIT_ACTIONS.USER_BLOCK,
            targetType: 'user',
            targetId: id,
            details: { blocked: true, sessionsInvalidated: result.changes },
            req,
          });
          logger.info(`🚫 Utilisateur ${id} bloqué - ${result.changes} session(s) invalidée(s)`);
        } else {
          auditLog({
            actorId: req.user.id,
            actorEmail: req.user.email,
            action: AUDIT_ACTIONS.USER_BLOCK,
            targetType: 'user',
            targetId: id,
            details: { blocked: false },
            req,
          });
          logger.info(`✅ Utilisateur ${id} débloqué`);
        }
      }

      if (isAdmin !== undefined) {
        const stmt = db.prepare('UPDATE users SET is_admin = ? WHERE id = ?');
        stmt.run(isAdmin ? 1 : 0, id);

        // Invalider toutes les sessions de cet utilisateur pour qu'il se reconnecte avec le nouveau statut
        const deleteSessionsStmt = db.prepare('DELETE FROM active_sessions WHERE user_id = ?');
        const result = deleteSessionsStmt.run(id);
        auditLog({
          actorId: req.user.id,
          actorEmail: req.user.email,
          action: AUDIT_ACTIONS.USER_ADMIN_TOGGLE,
          targetType: 'user',
          targetId: id,
          details: { isAdmin, sessionsInvalidated: result.changes },
          req,
        });
        logger.info(
          `🔄 Statut admin modifié pour user ${id} - ${result.changes} session(s) invalidée(s)`,
        );
      }

      if (permissions !== undefined) {
        const normalized =
          typeof permissions === 'string'
            ? normalizePermissions(JSON.parse(permissions))
            : normalizePermissions(permissions);
        const permStr = JSON.stringify(normalized);
        db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(permStr, id);
        // Invalider les sessions pour forcer un re-login avec les nouvelles permissions
        db.prepare('DELETE FROM active_sessions WHERE user_id = ?').run(id);
        auditLog({
          actorId: req.user.id,
          actorEmail: req.user.email,
          action: AUDIT_ACTIONS.USER_PERMISSIONS_CHANGE,
          targetType: 'user',
          targetId: id,
          details: { permissions: normalized },
          req,
        });
        logger.info(`🔐 Permissions modifiées pour user ${id}`);
      }

      if (newPassword) {
        // [AUDIT FIX HIGH-2] Politique de mot de passe renforcée
        const pwError = validatePassword(newPassword);
        if (pwError) {
          return res.status(400).json({ success: false, error: pwError });
        }
        const passwordHash = await bcrypt.hash(newPassword, 12);
        const stmt = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
        stmt.run(passwordHash, id);

        // Invalider toutes les sessions lors du changement de mot de passe
        const deleteSessionsStmt = db.prepare('DELETE FROM active_sessions WHERE user_id = ?');
        const result = deleteSessionsStmt.run(id);
        auditLog({
          actorId: req.user.id,
          actorEmail: req.user.email,
          action: AUDIT_ACTIONS.USER_PASSWORD_CHANGE,
          targetType: 'user',
          targetId: id,
          details: { sessionsInvalidated: result.changes },
          req,
        });
        logger.info(
          `🔑 Mot de passe modifié pour user ${id} - ${result.changes} session(s) invalidée(s)`,
        );
      }

      res.json({
        success: true,
        message: 'Utilisateur mis à jour. Les sessions actives ont été fermées.',
      });
    } catch (error) {
      logger.error('Erreur mise à jour utilisateur:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Demander une réinitialisation de mot de passe (admin)
  // Marque le compte pour reset ; l'utilisateur choisira son nouveau mot de passe
  // directement lors de sa prochaine connexion (pas d'OTP, pas d'email).
  app.post('/api/users/:id/reset-password', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;

      const user = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(id);
      if (!user) {
        return res.status(404).json({ success: false, error: 'Utilisateur introuvable' });
      }

      db.prepare(
        `UPDATE users
            SET password_reset_required = 1,
                reset_token_hash = NULL,
                reset_token_expires = NULL
          WHERE id = ?`,
      ).run(id);

      db.prepare('DELETE FROM active_sessions WHERE user_id = ?').run(id);

      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: AUDIT_ACTIONS.USER_PASSWORD_RESET,
        targetType: 'user',
        targetId: id,
        details: { email: user.email, mode: 'direct-no-otp' },
        req,
      });
      logger.info(`🔄 Compte ${user.email} marqué pour reset direct (par admin ${req.user.email})`);

      res.json({
        success: true,
        message:
          "Compte marqué pour réinitialisation. L'utilisateur pourra définir son nouveau mot de passe à sa prochaine connexion.",
        email: user.email,
      });
    } catch (error) {
      logger.error('Erreur demande réinitialisation:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Vérifier si un compte nécessite une réinitialisation
  // [SEC FIX] Ne renvoie que le strict nécessaire (pas id/name) pour limiter l'info leak
  app.post('/api/auth/check-reset', validate(checkEmailSchema), async (req, res) => {
    try {
      const { email } = req.body;

      const stmt = db.prepare('SELECT id, password_reset_required FROM users WHERE email = ?');
      const user = stmt.get(email);

      if (!user) {
        // [SEC] Réponse uniforme pour éviter l'énumération d'emails
        return res.json({ resetRequired: false });
      }

      // [SEC] Ne pas exposer user.name (énumération partielle CWE-204)
      res.json({
        resetRequired: user.password_reset_required === 1,
      });
    } catch (error) {
      logger.error('Erreur check reset:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Définir un nouveau mot de passe après réinitialisation
  // [AUDIT FIX CRIT-1] Exige un token OTP valide (envoyé par email) en plus de l'email
  app.post('/api/auth/set-new-password', validate(setNewPasswordSchema), async (req, res) => {
    try {
      const { email, newPassword, resetToken } = req.body;

      // [AUDIT FIX HIGH-2] Politique de mot de passe renforcée
      const pwError = validatePassword(newPassword);
      if (pwError) {
        return res.status(400).json({ success: false, error: pwError });
      }

      const stmt = db.prepare('SELECT * FROM users WHERE email = ?');
      const user = stmt.get(email);

      if (!user) {
        return res.status(404).json({ success: false, error: 'Utilisateur non trouvé' });
      }

      if (user.password_reset_required !== 1) {
        return res
          .status(400)
          .json({ success: false, error: 'Aucune réinitialisation en attente pour ce compte' });
      }

      // [AUDIT FIX CRIT-1] Vérifier le token OTP
      if (!resetToken) {
        return res.status(400).json({ success: false, error: 'Code de vérification requis' });
      }

      const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
      if (!user.reset_token_hash || tokenHash !== user.reset_token_hash) {
        return res.status(400).json({ success: false, error: 'Code de vérification invalide' });
      }

      // Vérifier l'expiration du token
      if (user.reset_token_expires && new Date(user.reset_token_expires) < new Date()) {
        // Nettoyer le token expiré
        db.prepare(
          'UPDATE users SET password_reset_required = 0, reset_token_hash = NULL, reset_token_expires = NULL WHERE id = ?',
        ).run(user.id);
        return res.status(400).json({
          success: false,
          error: 'Code de vérification expiré. Veuillez refaire une demande.',
        });
      }

      // Mettre à jour le mot de passe et retirer le flag + token
      const passwordHash = await bcrypt.hash(newPassword, 12);
      const updateStmt = db.prepare(`
      UPDATE users 
      SET password_hash = ?, password_reset_required = 0, reset_token_hash = NULL, reset_token_expires = NULL
      WHERE id = ?
    `);
      updateStmt.run(passwordHash, user.id);

      // Supprimer toutes les anciennes sessions avant d'en créer une nouvelle
      const deleteOldSessionsStmt = db.prepare('DELETE FROM active_sessions WHERE user_id = ?');
      deleteOldSessionsStmt.run(user.id);

      // [SEC] JWT minimal — permissions résolues côté serveur via DB
      const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: `${JWT_EXPIRY_DAYS}d`,
      });

      // Enregistrer la session
      const sessionHash = crypto.createHash('sha256').update(token).digest('hex').substring(0, 64);
      const expiresAt = new Date(Date.now() + JWT_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const insertSessionStmt = db.prepare(`
      INSERT INTO active_sessions (user_id, token_hash, expires_at)
      VALUES (?, ?, ?)
    `);
      insertSessionStmt.run(user.id, sessionHash, expiresAt);
      auditLog({
        actorId: user.id,
        actorEmail: user.email,
        action: AUDIT_ACTIONS.PASSWORD_RESET_COMPLETE,
        targetType: 'user',
        targetId: user.id,
        req,
      });

      logger.info('✅ Nouveau mot de passe défini');

      // [AUDIT Phase 3] Token envoyé en cookie httpOnly
      res.cookie(COOKIE_NAME, token, cookieOptions);
      res.json({
        success: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.is_admin === 1,
          avatar: user.avatar || null,
        },
        message: 'Mot de passe défini avec succès',
      });
    } catch (error) {
      logger.error('Erreur définition mot de passe:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Supprimer un utilisateur (admin)
  app.delete('/api/users/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { id } = req.params;

      // Empêcher la suppression de son propre compte
      if (parseInt(id) === req.user.id) {
        return res
          .status(400)
          .json({ success: false, error: 'Vous ne pouvez pas supprimer votre propre compte' });
      }

      // Avant de supprimer l'utilisateur, réassigner toutes ses données à l'admin qui fait la suppression
      const userId = parseInt(id);
      const adminId = req.user.id;

      // Réassigner les enregistrements dans toutes les tables qui référencent l'utilisateur
      const reassignQueries = [
        'UPDATE access_requests SET reviewed_by = ? WHERE reviewed_by = ?',
        'UPDATE vehicles SET created_by = ? WHERE created_by = ?',
        'UPDATE vehicles SET modified_by = ? WHERE modified_by = ?',
        'UPDATE reservations SET created_by = ? WHERE created_by = ?',
        'UPDATE reservations SET modified_by = ? WHERE modified_by = ?',
        'UPDATE clients SET created_by = ? WHERE created_by = ?',
        'UPDATE clients SET modified_by = ? WHERE modified_by = ?',
        'UPDATE locations SET created_by = ? WHERE created_by = ?',
        'UPDATE locations SET modified_by = ? WHERE modified_by = ?',
        'UPDATE garages SET created_by = ? WHERE created_by = ?',
        'UPDATE garages SET modified_by = ? WHERE modified_by = ?',
        'UPDATE maintenances SET reported_by = ? WHERE reported_by = ?',
        'UPDATE maintenances SET created_by = ? WHERE created_by = ?',
        'UPDATE maintenances SET modified_by = ? WHERE modified_by = ?',
        'UPDATE modification_history SET user_id = ? WHERE user_id = ?',
        'UPDATE config SET modified_by = ? WHERE modified_by = ?',
        'UPDATE reservation_requests SET requested_by = ? WHERE requested_by = ?',
        'UPDATE reservation_requests SET reviewed_by = ? WHERE reviewed_by = ?',
      ];

      // Exécuter toutes les mises à jour dans une transaction
      const transaction = db.transaction(() => {
        for (const query of reassignQueries) {
          const stmt = db.prepare(query);
          stmt.run(adminId, userId);
        }

        // Supprimer les sessions actives de l'utilisateur
        const deleteSessionsStmt = db.prepare('DELETE FROM active_sessions WHERE user_id = ?');
        deleteSessionsStmt.run(userId);

        // Enfin supprimer l'utilisateur
        const deleteUserStmt = db.prepare('DELETE FROM users WHERE id = ?');
        deleteUserStmt.run(userId);
      });

      transaction();
      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: AUDIT_ACTIONS.USER_DELETE,
        targetType: 'user',
        targetId: id,
        details: { reassignedTo: adminId },
        req,
      });

      res.json({ success: true });
    } catch (error) {
      logger.error('Erreur suppression utilisateur:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
