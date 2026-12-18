// ═══════════════════════════════════════════════════════════════
// Module Administration — Configuration email, cache et performances
// Extrait de adminRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { AUDIT_ACTIONS, auditLog } from './auditLog.js';
import { ALL_CACHES, getAllCacheStats } from './cache.js';
import db from './database.js';
import { getTransporter as _getTransporter, initEmailTransporter } from './emailService.js';
import logger from './logger.js';
import {
  getSlowRequests,
  getSlowRequestsAggregated,
  getSlowRequestStats,
} from './middleware/httpLogger.js';
import {
  getSlowSqlAggregated,
  getSlowSqlEntries,
  getSqlSlowLogStats,
} from './middleware/sqlSlowLog.js';
import { decryptPassword, encryptPassword } from './videoProxyService.js';

export function setupAdminSystemRoutes(app, authenticateToken, requireAdmin) {
  // ═══ CONFIGURATION EMAIL ═══

  // GET /api/email-config — Récupérer la config email (admin uniquement, masque le mot de passe)
  app.get('/api/email-config', authenticateToken, requireAdmin, (req, res) => {
    try {
      const config = db.prepare('SELECT * FROM email_config WHERE id = 1').get();
      if (config) {
        // Masquer le mot de passe SMTP
        config.smtp_pass = config.smtp_pass ? '••••••••' : '';
      }
      res.json(config || {});
    } catch (error) {
      logger.error('Erreur lecture config email:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/email-config — Mettre à jour la config email (admin uniquement)
  app.put('/api/email-config', authenticateToken, requireAdmin, (req, res) => {
    try {
      const {
        enabled,
        smtp_host,
        smtp_port,
        smtp_secure,
        smtp_user,
        smtp_pass,
        from_name,
        alert_access_request,
        alert_reservation,
        alert_assignment,
        alert_overdue,
        alert_leave,
        alert_sav,
        alert_maintenance,
      } = req.body;

      // Si le mot de passe est masqué, ne pas le mettre à jour
      const currentConfig = db.prepare('SELECT smtp_pass FROM email_config WHERE id = 1').get();
      const rawPass = smtp_pass && smtp_pass !== '••••••••' ? smtp_pass : null;
      // Si nouveau mot de passe fourni, le chiffrer ; sinon garder l'existant (déjà chiffré)
      const finalPass = rawPass ? encryptPassword(rawPass) : currentConfig?.smtp_pass || '';

      db.prepare(
        `
      UPDATE email_config SET
        enabled = ?, smtp_host = ?, smtp_port = ?, smtp_secure = ?,
        smtp_user = ?, smtp_pass = ?, from_name = ?,
        alert_access_request = ?, alert_reservation = ?, alert_assignment = ?, alert_overdue = ?,
        alert_leave = ?, alert_sav = ?, alert_maintenance = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `,
      ).run(
        enabled ? 1 : 0,
        smtp_host || '',
        smtp_port || 587,
        smtp_secure ? 1 : 0,
        smtp_user || '',
        finalPass,
        from_name || 'eM@g',
        alert_access_request !== false ? 1 : 0,
        alert_reservation !== false ? 1 : 0,
        alert_assignment !== false ? 1 : 0,
        alert_overdue !== false ? 1 : 0,
        alert_leave !== false ? 1 : 0,
        alert_sav !== false ? 1 : 0,
        alert_maintenance !== false ? 1 : 0,
      );

      // Réinitialiser le transporteur avec la nouvelle config
      initEmailTransporter(db);
      auditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: AUDIT_ACTIONS.EMAIL_CONFIG_CHANGE,
        targetType: 'config',
        targetId: 'email',
        details: { smtp_host, smtp_port, smtp_user, enabled },
        req,
      });

      res.json({ success: true, message: 'Configuration email mise à jour' });
    } catch (error) {
      logger.error('Erreur mise à jour config email:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/email-config/test — Envoyer un email de test
  app.post('/api/email-config/test', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const config = db.prepare('SELECT * FROM email_config WHERE id = 1').get();
      if (!config || !config.smtp_host || !config.smtp_user) {
        return res.status(400).json({ success: false, error: 'Configuration SMTP incomplète' });
      }

      const nodemailer = (await import('nodemailer')).default;
      const testTransporter = nodemailer.createTransport({
        host: config.smtp_host,
        port: config.smtp_port || 587,
        secure: config.smtp_secure === 1,
        auth: {
          user: config.smtp_user,
          pass: (() => {
            const decrypted = decryptPassword(config.smtp_pass);
            if (!decrypted) throw new Error('SMTP password decryption failed');
            return decrypted;
          })(),
        },
      });

      await testTransporter.sendMail({
        from: `"${config.from_name || 'eM@g'}" <${config.smtp_user}>`,
        to: req.user.email,
        subject: '[eM@g] Email de test',
        html: '<div style="font-family:Arial;padding:20px;"><h2>✅ Configuration email fonctionnelle !</h2><p>Cet email confirme que la configuration SMTP est correcte.</p></div>',
      });

      res.json({ success: true, message: `Email de test envoyé à ${req.user.email}` });
    } catch (error) {
      logger.error('Erreur test email:', error);
      // Mapper les erreurs SMTP courantes (Gmail) en messages explicites + correctif
      // cf https://support.google.com/mail/answer/7126229
      const raw = (error?.response || error?.message || '').toString();
      const code = error?.responseCode || null;
      let mapped = null;
      if (/535[\s-]?5\.7\.8/.test(raw) || code === 535) {
        mapped = {
          code: '535 5.7.8',
          message: "Authentification refusee : mot de passe d'application Gmail invalide.",
          fix: "Generez un mot de passe d'application sur https://myaccount.google.com/apppasswords (la 2FA doit etre active) puis collez-le dans le champ 'Mot de passe'.",
        };
      } else if (/534[\s-]?5\.7\.14/.test(raw) || code === 534) {
        mapped = {
          code: '534 5.7.14',
          message: 'Connexion bloquee par Google pour raison de securite.',
          fix: "Activez la validation en 2 etapes puis utilisez un mot de passe d'application. Verifiez aussi https://accounts.google.com/DisplayUnlockCaptcha",
        };
      } else if (/550[\s-]?5\.1\.0/.test(raw) || code === 550) {
        mapped = {
          code: '550 5.1.0',
          message: 'Adresse expediteur non autorisee.',
          fix: "Le champ 'Utilisateur SMTP' doit correspondre exactement au compte Gmail (ou a un alias 'Send mail as' valide dans Gmail).",
        };
      } else if (/5\.7\.0/.test(raw)) {
        mapped = {
          code: '5.7.0',
          message: 'Authentification obligatoire.',
          fix: "Renseignez l'utilisateur SMTP (adresse Gmail complete) et le mot de passe d'application.",
        };
      } else if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND/.test(raw)) {
        mapped = {
          code: error.code,
          message: 'Impossible de joindre le serveur SMTP.',
          fix: 'Verifiez host=smtp.gmail.com, port=465, SSL active, et la connectivite reseau sortante.',
        };
      }
      res.status(500).json({
        success: false,
        error: mapped?.message || 'Erreur lors du test SMTP',
        code: mapped?.code || null,
        fix: mapped?.fix || null,
        raw: raw.slice(0, 500),
      });
    }
  });

  // ─── Cache monitoring endpoint (admin only) ───
  app.get('/api/cache/stats', authenticateToken, requireAdmin, (req, res) => {
    res.json(getAllCacheStats());
  });
  app.post('/api/cache/clear', authenticateToken, requireAdmin, (req, res) => {
    const { name } = req.body || {};
    if (name) {
      const stats = getAllCacheStats();
      const target = stats.find((s) => s.name === name);
      if (!target)
        return res.status(404).json({ success: false, error: `Cache '${name}' non trouvé` });
      // Clear by name
      const cache = ALL_CACHES.find((c) => c.name === name);
      if (cache) cache.clear();
    } else {
      ALL_CACHES.forEach((c) => c.clear());
    }
    auditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: AUDIT_ACTIONS.CACHE_CLEAR,
      targetType: 'cache',
      targetId: name || 'all',
      req,
    });
    res.json({ success: true, message: name ? `Cache '${name}' vidé` : 'Tous les caches vidés' });
  });

  // ─── Slow request log endpoints (admin only) ───
  // Ring buffer in-memory : utile pour identifier les hot paths sans
  // ouvrir les logs serveur. Vidé au restart.
  app.get('/api/_perf/slow-requests', authenticateToken, requireAdmin, (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const minDuration = Math.max(0, Number(req.query.minDuration) || 0);
    res.json({
      stats: getSlowRequestStats(),
      items: getSlowRequests({ limit, minDuration }),
    });
  });
  app.get('/api/_perf/slow-requests/aggregated', authenticateToken, requireAdmin, (req, res) => {
    res.json({
      stats: getSlowRequestStats(),
      routes: getSlowRequestsAggregated(),
    });
  });

  // ─── Slow SQL log endpoints (admin only) ───
  // [PERF Phase 4.N] Instrumentation au niveau db.prepare() — voir middleware/sqlSlowLog.js.
  app.get('/api/_perf/slow-sql', authenticateToken, requireAdmin, (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const minDuration = Math.max(0, Number(req.query.minDuration) || 0);
    res.json({
      stats: getSqlSlowLogStats(),
      items: getSlowSqlEntries({ limit, minDuration }),
    });
  });
  app.get('/api/_perf/slow-sql/aggregated', authenticateToken, requireAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const sortBy = String(req.query.sortBy || 'totalMs');
    res.json({
      stats: getSqlSlowLogStats(),
      queries: getSlowSqlAggregated({ limit, sortBy }),
    });
  });
}
