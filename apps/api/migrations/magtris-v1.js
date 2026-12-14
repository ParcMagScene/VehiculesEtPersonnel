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
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_magtris_matches_status ON magtris_matches (status, guest_id)',
    );
  } catch (e) {
    logger.warn('Migration magtris:', e.message);
  }
}
