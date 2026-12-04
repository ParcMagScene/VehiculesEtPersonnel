/**
 * Journal des impressions — traçabilité « qui a imprimé quoi, quand ».
 *
 * Table créée de façon idempotente au démarrage des routes (le schéma du
 * projet n'est pas appliqué automatiquement depuis migrations/versioned).
 */
import db from '../database.js';
import logger from '../logger.js';

let ensured = false;

export function ensurePrintJournalTable() {
  if (ensured) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS print_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT,
      document_type TEXT NOT NULL,
      document_title TEXT,
      filename TEXT,
      reference TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_print_events_created ON print_events(created_at DESC);
  `);
  ensured = true;
}

const trimTo = (value, max) => {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
};

export function recordPrintEvent({
  userId = null,
  userName = null,
  documentType,
  documentTitle = null,
  filename = null,
  reference = null,
}) {
  ensurePrintJournalTable();
  const info = db
    .prepare(
      `INSERT INTO print_events (user_id, user_name, document_type, document_title, filename, reference)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      trimTo(userName, 120),
      trimTo(documentType, 64) || 'document',
      trimTo(documentTitle, 200),
      trimTo(filename, 200),
      trimTo(reference, 120),
    );

  return db.prepare('SELECT * FROM print_events WHERE id = ?').get(info.lastInsertRowid);
}

export function listPrintEvents({ limit = 100 } = {}) {
  ensurePrintJournalTable();
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  try {
    return db.prepare('SELECT * FROM print_events ORDER BY id DESC LIMIT ?').all(safeLimit);
  } catch (error) {
    logger.warn(`[prints] lecture du journal impossible : ${error.message}`);
    return [];
  }
}
