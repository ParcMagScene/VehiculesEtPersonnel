// ═══════════════════════════════════════════════════════════════
// migrations/video-v1.js — Module Surveillance Vidéo
// Tables: cameras, video_access_logs, video_sessions
// ═══════════════════════════════════════════════════════════════

import logger from '../logger.js';
import { detectionBox, detectionTime, segmentName } from '../videoDetections.js';

export function runVideoMigrations(db) {
  // ─── 0. Position des caméras sur le plan du dépôt ───
  // `plan_x` et `plan_y` sont en coordonnées du plan (viewBox du JSON des
  // zones) ; `plan_angle` est l'orientation en degrés, 0 = vers le haut.
  ensureCameraPlanColumns(db);

  // ─── 1. Table cameras ───
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS cameras (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      brand TEXT DEFAULT 'generic',
      model TEXT,
      ip TEXT NOT NULL,
      rtsp_url TEXT,
      rtsp_port INTEGER DEFAULT 554,
      http_port INTEGER DEFAULT 80,
      username TEXT,
      password_encrypted TEXT,
      ptz_supported BOOLEAN DEFAULT 0,
      location TEXT,
      affaire_id INTEGER,
      zone TEXT,
      enabled BOOLEAN DEFAULT 1,
      stream_profile TEXT DEFAULT 'main',
      snapshot_path TEXT,
      last_seen DATETIME,
      status TEXT DEFAULT 'offline' CHECK(status IN ('online','offline','error')),
      sort_order INTEGER DEFAULT 0,
      notes TEXT,
      created_at DATETIME DEFAULT (datetime('now')),
      updated_at DATETIME DEFAULT (datetime('now'))
    )`);
    logger.info('  ✅ Migration video: table cameras OK');
  } catch (e) {
    if (!e.message.includes('already exists')) logger.warn('Migration cameras:', e.message);
  }

  // ─── 2. Table video_access_logs ───
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_access_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      user_name TEXT,
      camera_id INTEGER NOT NULL,
      camera_name TEXT,
      action TEXT NOT NULL CHECK(action IN ('view','snapshot','ptz','start_stream','stop_stream','recordings_search','playback')),
      ip_address TEXT,
      details TEXT,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
    )`);
    logger.info('  ✅ Migration video: table video_access_logs OK');
  } catch (e) {
    if (!e.message.includes('already exists'))
      logger.warn('Migration video_access_logs:', e.message);
  }

  // ─── 3. Table video_sessions (sessions WebRTC actives) ───
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      session_token TEXT UNIQUE NOT NULL,
      peer_id TEXT,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','active','closed','error')),
      started_at DATETIME DEFAULT (datetime('now')),
      ended_at DATETIME,
      FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
    )`);
    logger.info('  ✅ Migration video: table video_sessions OK');
  } catch (e) {
    if (!e.message.includes('already exists')) logger.warn('Migration video_sessions:', e.message);
  }

  // ─── 4. Index de performance ───
  try {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_cameras_enabled ON cameras(enabled)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_cameras_affaire ON cameras(affaire_id)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_video_logs_camera ON video_access_logs(camera_id)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_video_logs_user ON video_access_logs(user_id)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_video_sessions_token ON video_sessions(session_token)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_video_sessions_status ON video_sessions(status)`);
    logger.info('  ✅ Migration video: index OK');
  } catch (e) {
    logger.warn('Migration video index:', e.message);
  }

  // ─── 5. Colonne channel (multi-channel par caméra) ───
  try {
    db.exec(`ALTER TABLE cameras ADD COLUMN channel INTEGER DEFAULT 1`);
    logger.info('  ✅ Migration video: colonne channel ajoutée');
  } catch (e) {
    if (!e.message.includes('duplicate column')) {
      /* déjà présente, OK */
    }
  }

  // ─── 5bis. [T-P0-17] Enrichissement `video_access_logs` : ajout des
  //     colonnes user_agent, request_id, resource_uri (URI RTSP masquée),
  //     response_status. Idempotent via pragma table_info.
  //     Voir docs/02-Securite/VIDEO_HARDENING.md §5.
  try {
    const cols = db.pragma('table_info(video_access_logs)');
    const names = cols.map((c) => c.name);
    if (!names.includes('user_agent')) {
      db.exec(`ALTER TABLE video_access_logs ADD COLUMN user_agent TEXT`);
      logger.info('  ✅ video_access_logs.user_agent ajoutée');
    }
    if (!names.includes('request_id')) {
      db.exec(`ALTER TABLE video_access_logs ADD COLUMN request_id TEXT`);
      logger.info('  ✅ video_access_logs.request_id ajoutée');
    }
    if (!names.includes('resource_uri')) {
      db.exec(`ALTER TABLE video_access_logs ADD COLUMN resource_uri TEXT`);
      logger.info('  ✅ video_access_logs.resource_uri ajoutée');
    }
    if (!names.includes('response_status')) {
      db.exec(`ALTER TABLE video_access_logs ADD COLUMN response_status INTEGER`);
      logger.info('  ✅ video_access_logs.response_status ajoutée');
    }
  } catch (e) {
    logger.warn('Migration video_access_logs (T-P0-17):', e.message);
  }

  // ─── 5ter. Journal d'audit : actions `recordings_search` et `playback`.
  //     La contrainte CHECK d'origine refusait ces deux actions : les recherches
  //     et les relectures n'étaient donc pas journalisées. SQLite ne sait pas
  //     modifier une contrainte : on reconstruit la table, puis on recopie les
  //     lignes. Idempotent : la reconstruction n'a lieu qu'une fois.
  try {
    const schema = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'video_access_logs'")
      .get();
    const sql = schema?.sql || '';
    if (sql && !sql.includes("'playback'")) {
      db.exec('BEGIN');
      db.exec(`CREATE TABLE video_access_logs_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        user_name TEXT,
        camera_id INTEGER NOT NULL,
        camera_name TEXT,
        action TEXT NOT NULL CHECK(action IN ('view','snapshot','ptz','start_stream','stop_stream','recordings_search','playback')),
        ip_address TEXT,
        details TEXT,
        created_at DATETIME DEFAULT (datetime('now')),
        user_agent TEXT,
        request_id TEXT,
        resource_uri TEXT,
        response_status INTEGER,
        FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
      )`);
      db.exec(`INSERT INTO video_access_logs_new
        (id, user_id, user_name, camera_id, camera_name, action, ip_address, details,
         created_at, user_agent, request_id, resource_uri, response_status)
        SELECT id, user_id, user_name, camera_id, camera_name, action, ip_address, details,
         created_at, user_agent, request_id, resource_uri, response_status
        FROM video_access_logs`);
      db.exec('DROP TABLE video_access_logs');
      db.exec('ALTER TABLE video_access_logs_new RENAME TO video_access_logs');
      db.exec('CREATE INDEX IF NOT EXISTS idx_video_logs_camera ON video_access_logs(camera_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_video_logs_user ON video_access_logs(user_id)');
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_video_logs_created_at ON video_access_logs(created_at)',
      );
      db.exec('COMMIT');
      logger.info('  ✅ video_access_logs : actions recordings_search et playback autorisées');
    }
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* pas de transaction ouverte */
    }
    logger.warn('Migration video_access_logs (actions):', e.message);
  }

  // ─── 5quater. Détections locales (IA) sur les enregistrements ───
  //     Une ligne par personne suivie : instant, boîte, score et vignette.
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_detections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT 'person',
      track_id INTEGER,
      detected_at TEXT NOT NULL,
      segment_start TEXT,
      score REAL NOT NULL,
      bbox TEXT NOT NULL,
      thumbnail TEXT,
      created_at DATETIME DEFAULT (datetime('now'))
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_video_detections_camera ON video_detections(camera_id, detected_at)',
    );
    logger.info('  ✅ Migration video: table video_detections OK');
  } catch (e) {
    logger.warn('Migration video_detections:', e.message);
  }

  // ─── 5quater-bis. Fichier et décalage de départ d'une détection ───
  //     Clé stable d'une ré-analyse : le format d'heure envoyé par le client
  //     n'entre pas dans la comparaison.
  try {
    const cols = db.pragma('table_info(video_detections)');
    for (const [name, type] of [
      ['segment_file', 'TEXT'],
      ['segment_sec', 'REAL'],
    ]) {
      if (!cols.some((c) => c.name === name)) {
        db.exec(`ALTER TABLE video_detections ADD COLUMN ${name} ${type}`);
        logger.info(`  ✅ Migration video: colonne video_detections.${name} ajoutée`);
      }
    }
  } catch (e) {
    logger.warn('Migration video_detections.segment_file:', e.message);
  }

  // ─── 5quater-ter. Clé naturelle d'une détection ───
  //     Une détection = une personne, à un instant, dans un fichier. Les
  //     lignes antérieures sont normalisées (nom seul, seconde ronde, boîte
  //     arrondie), puis un index unique refuse un doublon.
  try {
    const rows = db
      .prepare('SELECT id, detected_at, segment_file, bbox FROM video_detections')
      .all();
    const update = db.prepare(
      `UPDATE video_detections SET detected_at = ?, segment_file = ?, bbox = ? WHERE id = ?`,
    );
    let fixed = 0;
    for (const row of rows) {
      const detectedAt = detectionTime(row.detected_at);
      const segmentFile = segmentName(row.segment_file);
      const box = detectionBox(row.bbox);
      if (detectedAt !== row.detected_at || segmentFile !== row.segment_file || box !== row.bbox) {
        update.run(detectedAt, segmentFile, box, row.id);
        fixed += 1;
      }
    }
    db.exec(`DELETE FROM video_detections
      WHERE segment_file IS NOT NULL AND id NOT IN (
        SELECT MIN(id) FROM video_detections
        WHERE segment_file IS NOT NULL
        GROUP BY camera_id, segment_file, detected_at, bbox)`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_video_detections_naturel
      ON video_detections(camera_id, segment_file, detected_at, bbox)`);
    if (fixed) logger.info(`  ✅ Migration video: ${fixed} detection(s) normalisee(s)`);
    logger.info('  ✅ Migration video: cle naturelle des detections OK');
  } catch (e) {
    logger.warn('Migration video cle naturelle:', e.message);
  }

  // ─── 5quater-quater. Zones de détection d'une caméra ───
  //     Coordonnées en 0..1 sur le carré 640 du modèle : la boîte d'une
  //     détection est dans cet espace, la comparaison est directe.
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL,
      name TEXT,
      x REAL NOT NULL,
      y REAL NOT NULL,
      w REAL NOT NULL,
      h REAL NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT (datetime('now'))
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_video_zones_camera ON video_zones(camera_id)');
    logger.info('  ✅ Migration video: table video_zones OK');
  } catch (e) {
    logger.warn('Migration video_zones:', e.message);
  }

  // ─── 5quinquies. Tâches d'analyse (IA) ───
  //     L'état vit en base : un redémarrage ne perd pas la tâche.
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_ai_jobs (
      id TEXT PRIMARY KEY,
      camera_id INTEGER NOT NULL,
      start TEXT NOT NULL,
      duration INTEGER NOT NULL,
      start_sec REAL NOT NULL,
      file_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'en_cours',
      frames INTEGER NOT NULL DEFAULT 0,
      persons INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_video_ai_jobs_status ON video_ai_jobs(status, started_at)',
    );
    logger.info('  ✅ Migration video: table video_ai_jobs OK');
  } catch (e) {
    logger.warn('Migration video_ai_jobs:', e.message);
  }

  // ─── 6. Table camera_presets (vues multi-caméras) ───
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS camera_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      camera_ids TEXT NOT NULL DEFAULT '[]',
      size INTEGER NOT NULL DEFAULT 4,
      user_id INTEGER,
      is_shared BOOLEAN DEFAULT 1,
      created_at DATETIME DEFAULT (datetime('now')),
      updated_at DATETIME DEFAULT (datetime('now'))
    )`);
    logger.info('  ✅ Migration video: table camera_presets OK');
  } catch (e) {
    if (!e.message.includes('already exists')) logger.warn('Migration camera_presets:', e.message);
  }

  // ─── 6bis. Taille du preset (2 à 8 caméras) ───
  // Ajout idempotent pour les bases existantes, puis alignement de la taille
  // sur le nombre de caméras déjà enregistrées (borné à 2..8).
  try {
    const cols = db.pragma('table_info(camera_presets)');
    let sizeAdded = false;
    if (!cols.some((c) => c.name === 'size')) {
      db.exec('ALTER TABLE camera_presets ADD COLUMN size INTEGER NOT NULL DEFAULT 4');
      sizeAdded = true;
      logger.info('  ✅ Migration video: colonne camera_presets.size ajoutée');
    }
    // Ne backfiller qu'une seule fois : une taille choisie par l'utilisateur
    // (ex. 8 emplacements pour 2 caméras) doit survivre aux redémarrages.
    if (sizeAdded) {
      const rows = db.prepare('SELECT id, camera_ids FROM camera_presets').all();
      const update = db.prepare('UPDATE camera_presets SET size = ? WHERE id = ?');
      for (const row of rows) {
        let count = 0;
        try {
          const ids = JSON.parse(row.camera_ids || '[]');
          count = Array.isArray(ids) ? ids.length : 0;
        } catch {
          count = 0;
        }
        const size = Math.max(2, Math.min(8, count || 4));
        update.run(size, row.id);
      }
    }
  } catch (e) {
    logger.warn('Migration camera_presets.size:', e.message);
  }

  // ─── 7. Nettoyage sessions expirées (> 24h) ───
  try {
    db.exec(
      `DELETE FROM video_sessions WHERE status != 'active' AND started_at < datetime('now', '-1 day')`,
    );
  } catch (_) {
    /* ignore */
  }

  // ─── 8. Table des événements du direct ───
  // Le veilleur IA peut ne pas démarrer (VIDEO_AI_LIVE désactivé).
  // La route GET /api/video/live-events a besoin de la table dans tous les cas.
  ensureLiveEventsTable(db);
}

/** Ajouter une colonne seulement si elle manque (migration idempotente). */
function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (columns.some((c) => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

export function ensureCameraPlanColumns(db) {
  try {
    const added = [
      ensureColumn(db, 'cameras', 'plan_floor', "TEXT DEFAULT 'RDC'"),
      ensureColumn(db, 'cameras', 'plan_x', 'REAL'),
      ensureColumn(db, 'cameras', 'plan_y', 'REAL'),
      ensureColumn(db, 'cameras', 'plan_angle', 'INTEGER DEFAULT 0'),
    ].filter(Boolean).length;
    if (added > 0) logger.info(`  ✅ Migration video: ${added} colonne(s) de plan ajoutée(s)`);
  } catch (e) {
    logger.warn('Migration video plan:', e.message);
  }
}

/**
 * Événements du direct : une ligne par personne détectée sur le flux
 * principal, avec l'image fixe et le court extrait 1080p.
 */
/** Table du réglage IA vidéo : quelles caméras le direct surveille. */
export function ensureLiveSettingsTable(db) {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_ai_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      live_cameras TEXT,
      plate_alert_windows TEXT,
      plate_unknown_windows TEXT,
      plate_unknown_max_per_hour INTEGER,
      plate_unknown_cooldown_minutes INTEGER,
      plate_retention_days INTEGER,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    // Base déjà créée : la colonne des plages d'alerte est ajoutée à part.
    const columns = db
      .prepare('PRAGMA table_info(video_ai_settings)')
      .all()
      .map((column) => column.name);
    if (!columns.includes('plate_alert_windows')) {
      db.exec('ALTER TABLE video_ai_settings ADD COLUMN plate_alert_windows TEXT');
    }
    // Même chose pour les plages des plaques inconnues.
    if (!columns.includes('plate_unknown_windows')) {
      db.exec('ALTER TABLE video_ai_settings ADD COLUMN plate_unknown_windows TEXT');
    }
    // Réglages des alertes de plaques inconnues : plafond et délai.
    if (!columns.includes('plate_unknown_max_per_hour')) {
      db.exec('ALTER TABLE video_ai_settings ADD COLUMN plate_unknown_max_per_hour INTEGER');
    }
    if (!columns.includes('plate_unknown_cooldown_minutes')) {
      db.exec('ALTER TABLE video_ai_settings ADD COLUMN plate_unknown_cooldown_minutes INTEGER');
    }
    // Délai de conservation des lectures et alertes de plaques.
    if (!columns.includes('plate_retention_days')) {
      db.exec('ALTER TABLE video_ai_settings ADD COLUMN plate_retention_days INTEGER');
    }
  } catch (e) {
    logger.warn('Migration video reglage IA:', e.message);
  }
}

export function ensureLiveEventsTable(db) {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_live_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL,
      detected_at TEXT NOT NULL,
      score REAL,
      bbox TEXT,
      still TEXT,
      clip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_video_live_events_time ON video_live_events (detected_at)',
    );
  } catch (e) {
    logger.warn('Migration video evenements direct:', e.message);
  }
}

export function ensurePlatesTable(db) {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS video_plates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL,
      plate TEXT NOT NULL,
      score REAL,
      image TEXT,
      vehicle_id INTEGER,
      detected_at TEXT NOT NULL,
      seen_at TEXT,
      hits INTEGER DEFAULT 1,
      source TEXT DEFAULT 'live',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_video_plates_time ON video_plates (detected_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_video_plates_plate ON video_plates (plate)');
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_video_plates_camera ON video_plates (camera_id, detected_at)',
    );
  } catch (e) {
    logger.warn('Migration video plaques:', e.message);
  }
}
