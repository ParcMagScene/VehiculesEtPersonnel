// ═══════════════════════════════════════════════════════════════════
// magtris-v1.js — Tables du jeu Magtris (scores et duels)
// ═══════════════════════════════════════════════════════════════════
// Idempotent : CREATE TABLE IF NOT EXISTS. Aucune donnée existante
// n'est touchée.

import logger from '../logger.js';

export function runMagtrisMigrations(db) {
  try {
    // Une ligne par partie terminée. `completed` = véhicule rempli.
    db.exec(`CREATE TABLE IF NOT EXISTS magtris_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      level TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      rows_loaded INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'solo',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_magtris_scores_user ON magtris_scores (user_id, level)',
    );
    db.exec('CREATE INDEX IF NOT EXISTS idx_magtris_scores_level ON magtris_scores (level, score)');

    // Un duel : l'hôte invite, l'invité accepte, le premier qui remplit gagne.
    db.exec(`CREATE TABLE IF NOT EXISTS magtris_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL,
      host_id INTEGER NOT NULL,
      guest_id INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      host_rows INTEGER NOT NULL DEFAULT 0,
      guest_rows INTEGER NOT NULL DEFAULT 0,
      winner_id INTEGER,
      started_at DATETIME,
      deadline_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_magtris_matches_status ON magtris_matches (status, guest_id)',
    );
    const matchColumns = db.pragma('table_info(magtris_matches)').map((column) => column.name);
    if (!matchColumns.includes('started_at')) {
      db.exec('ALTER TABLE magtris_matches ADD COLUMN started_at DATETIME');
    }
    if (!matchColumns.includes('deadline_at')) {
      db.exec('ALTER TABLE magtris_matches ADD COLUMN deadline_at DATETIME');
    }
    // Reglages du jeu : une seule ligne, stockee en JSON.
    db.exec(`CREATE TABLE IF NOT EXISTS magtris_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      settings TEXT NOT NULL DEFAULT '{}',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.prepare('INSERT OR IGNORE INTO magtris_settings (id, settings) VALUES (1, ?)').run('{}');
  } catch (e) {
    logger.warn('Migration magtris:', e.message);
  }
}
