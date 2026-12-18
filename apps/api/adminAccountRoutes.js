// ═══════════════════════════════════════════════════════════════
// Module Administration — Compte admin, sauvegarde et mot de passe
// Extrait de adminRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import bcrypt from 'bcrypt';

import { AUDIT_ACTIONS, auditLog } from './auditLog.js';
import db from './database.js';
import logger from './logger.js';
import { validatePassword } from './passwordPolicy.js';
import { changePasswordSchema } from './schemas/auth.js';
import { validate } from './schemas/imports.js';

export function setupAdminAccountRoutes(app, authenticateToken, requireAdmin) {
  // Réinitialiser le mot de passe d'un utilisateur
  app.post('/api/admin/reset-password', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { userId, newPassword } = req.body;
      // [AUDIT FIX HIGH-2] Politique de mot de passe renforcée
      const pwError = validatePassword(newPassword);
      if (pwError) {
        return res.status(400).json({ success: false, error: pwError });
      }
      const passwordHash = await bcrypt.hash(newPassword, 12);
      const stmt = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
      stmt.run(passwordHash, userId);
      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: AUDIT_ACTIONS.USER_PASSWORD_RESET,
        targetType: 'user',
        targetId: userId,
        req,
      });
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Sauvegarde complète de la base, en lecture seule.
  // `db.backup()` utilise l'API SQLite « online backup » : elle lit la base
  // (journal WAL compris) sans y écrire. Le fichier temporaire est supprimé
  // dès que l'envoi est terminé.
  app.get('/api/admin/database-backup', authenticateToken, requireAdmin, async (req, res) => {
    const stamp = new Date().toISOString().replace(/:/g, '-').slice(0, 19);
    const filename = `emag-sauvegarde-${stamp}.db`;
    let dir = null;
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emag-backup-'));
      const file = path.join(dir, filename);
      await db.backup(file);
      const { size } = fs.statSync(file);
      res.setHeader('Content-Type', 'application/vnd.sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(size));
      res.setHeader('Cache-Control', 'no-store');
      const cleanup = () => fs.rm(dir, { recursive: true, force: true }, () => {});
      const stream = fs.createReadStream(file);
      stream.on('error', (error) => {
        logger.error('GET /api/admin/database-backup (envoi) :', error.message);
        cleanup();
        res.destroy();
      });
      res.on('close', cleanup);
      stream.pipe(res);
    } catch (error) {
      if (dir) fs.rm(dir, { recursive: true, force: true }, () => {});
      logger.error('GET /api/admin/database-backup :', error.message);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Sauvegarde de la base impossible' });
      }
    }
  });

  // Changer son propre mot de passe
  // Écriture libre-service sur ses propres identifiants : pas de
  // `requireNotReadOnly`, un compte en lecture seule doit pouvoir changer son mot
  // de passe (voir le commentaire de `setupAuthRoutes`).
  app.post(
    '/api/auth/change-password',
    authenticateToken,
    validate(changePasswordSchema),
    async (req, res) => {
      try {
        const { currentPassword, newPassword } = req.body;

        const stmt = db.prepare('SELECT * FROM users WHERE id = ?');
        const user = stmt.get(req.user.id);

        if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
          // 400 (et pas 401) : erreur métier de validation, pas de problème de session.
          // Un 401 déclencherait un reload de page côté client (handler global d'auth).
          return res.status(400).json({ success: false, error: 'Mot de passe actuel incorrect' });
        }

        // [AUDIT FIX HIGH-2] Politique de mot de passe renforcée
        const pwError = validatePassword(newPassword);
        if (pwError) {
          return res.status(400).json({ success: false, error: pwError });
        }
        const passwordHash = await bcrypt.hash(newPassword, 12);
        const updateStmt = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
        updateStmt.run(passwordHash, req.user.id);
        auditLog({
          actorId: req.user.id,
          actorEmail: req.user.email,
          action: AUDIT_ACTIONS.PASSWORD_CHANGE,
          targetType: 'user',
          targetId: req.user.id,
          req,
        });

        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ============ DEMANDES D'ACCÈS ============
}
