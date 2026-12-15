import logger from '../logger.js';

// Tables des messages d'alerte diffusés aux utilisateurs (desktop admin).
export function runBroadcastAlertsMigration(db) {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS broadcast_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message TEXT NOT NULL,
        duration_minutes INTEGER NOT NULL,
        target_all INTEGER NOT NULL DEFAULT 0,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        cancelled_at TEXT
      );
      CREATE TABLE IF NOT EXISTS broadcast_alert_recipients (
        alert_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        PRIMARY KEY (alert_id, user_id),
        FOREIGN KEY (alert_id) REFERENCES broadcast_alerts(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_broadcast_alerts_expires ON broadcast_alerts(expires_at);
      CREATE INDEX IF NOT EXISTS idx_broadcast_alert_recipients_user ON broadcast_alert_recipients(user_id);
    `);
    logger.info('✅ Migration: tables broadcast_alerts prêtes');
  } catch (error) {
    logger.warn('⚠️ Migration broadcast alerts:', error.message);
  }
}
