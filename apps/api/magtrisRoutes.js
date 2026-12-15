// ════════════════════════════════════��══════════════════════════════
// magtrisRoutes.js — Jeu Magtris : scores et duels
// ═══════════════════════════════════════════════════════════════════
// Lecture seule des scores + écriture d'une partie terminée.
// Duel : l'hôte invite un utilisateur, l'invité accepte, chaque joueur
// envoie sa progression ; le premier qui remplit son véhicule gagne.

import { computeSoloProgress, unlockFromCompleted } from '../../shared/magtrisProgress.js';
import db from './database.js';
import logger from './logger.js';

/** Véhicules jouables. Doit rester aligné avec apps/web/src/utils/magtris.js. */
export const MAGTRIS_LEVELS = [
  { id: 'vl', label: 'VL', target: 6 },
  { id: 'vl17', label: 'VL 17 m³', target: 8 },
  { id: 'vl20', label: 'VL 20 m³', target: 10 },
  { id: 'porteur', label: 'Porteur 19T', target: 12 },
  { id: 'semi', label: 'Semi-remorque', target: 14 },
];

const LEVEL_MAP = new Map(MAGTRIS_LEVELS.map((level) => [level.id, level]));

const levelOf = (id) => LEVEL_MAP.get(String(id || '')) || null;

/** Une invitation non acceptée expire au bout de 5 minutes. */
export const INVITE_TTL_MS = 5 * 60 * 1000;
const INVITE_TTL_MINUTES = INVITE_TTL_MS / 60000;

/** Date SQLite (« 2026-12-14 08:00:00 », UTC) → millisecondes. */
const sqliteToMs = (value) => {
  const ms = Date.parse(String(value || '').replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? ms : Date.now();
};

const toInt = (value, max) => {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(number, max);
};

const userName = (userId) => {
  const user = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(userId);
  if (!user) return `Utilisateur ${userId}`;
  return user.name || user.email || `Utilisateur ${userId}`;
};

/**
 * Progression d'un joueur : véhicules terminés et meilleurs scores.
 * Seul le mode solo compte : un score de duel ne débloque aucun véhicule.
 */
function playerState(userId) {
  // Tous les modes sont lus ; le module partagé ne garde que le solo.
  const rows = db
    .prepare(
      `SELECT level, mode, MAX(score) AS score, MAX(rows_loaded) AS rowsLoaded, MAX(completed) AS completed
       FROM magtris_scores WHERE user_id = ? GROUP BY level, mode`,
    )
    .all(userId);

  const { best, completedIds } = computeSoloProgress(rows);
  const unlocked = unlockFromCompleted(
    completedIds,
    MAGTRIS_LEVELS.map((level) => level.id),
  );

  return { best, completedIds, unlocked };
}

function matchView(match) {
  if (!match) return null;
  const level = levelOf(match.level);
  return {
    id: match.id,
    level: match.level,
    levelLabel: level ? level.label : match.level,
    target: level ? level.target : 0,
    status: match.status,
    hostId: match.host_id,
    guestId: match.guest_id,
    hostName: userName(match.host_id),
    guestName: match.guest_id ? userName(match.guest_id) : null,
    hostRows: match.host_rows,
    guestRows: match.guest_rows,
    winnerId: match.winner_id,
    updatedAt: match.updated_at,
    // Une invitation non acceptée expire : l'UI affiche le temps restant.
    expiresAt:
      match.status === 'pending'
        ? new Date(sqliteToMs(match.created_at) + INVITE_TTL_MS).toISOString()
        : null,
  };
}

/** Passe en « expired » les invitations non acceptées depuis trop longtemps. */
function expireOldInvites() {
  const info = db
    .prepare(
      `UPDATE magtris_matches SET status = 'expired', updated_at = CURRENT_TIMESTAMP
       WHERE status = 'pending' AND created_at <= datetime('now', ?)`,
    )
    .run(`-${INVITE_TTL_MINUTES} minutes`);
  if (info.changes > 0) logger.info(`🎮 Magtris : ${info.changes} invitation(s) expirée(s)`);
}

/** Reglages par defaut du jeu. */
const DEFAULT_SETTINGS = {
  phrases: [
    'Allez ! Hop !',
    'On se magne !',
    "Si ça va vite, c'est pas grave !",
    "J'ai faim…",
    "C'est pour aujourd'hui ou pour Noël ?",
    "C'est comme ça que je bossais la dernière fois qu'on m'a viré…",
    'Dépêchez-vous bande de feignasses !',
  ],
  replies: ['Ta gueule !', "Ouais c'est ça, ouais…", 'Oh, ça va !'],
  options: { gravityMs: 750, extraSeconds: 0, publicAccess: false },
};

/** Lit les reglages ; les valeurs manquantes prennent celles par defaut. */
function readSettings() {
  let stored = {};
  try {
    const row = db.prepare('SELECT settings FROM magtris_settings WHERE id = 1').get();
    if (row && row.settings) stored = JSON.parse(row.settings);
  } catch {
    stored = {};
  }
  const phrases =
    Array.isArray(stored.phrases) && stored.phrases.length
      ? stored.phrases.filter((value) => typeof value === 'string' && value.trim())
      : DEFAULT_SETTINGS.phrases;
  const storedReplies =
    Array.isArray(stored.replies) && stored.replies.length
      ? stored.replies.filter((value) => typeof value === 'string' && value.trim())
      : DEFAULT_SETTINGS.replies;
  const replies = storedReplies.length ? storedReplies : DEFAULT_SETTINGS.replies;
  const options = { ...DEFAULT_SETTINGS.options, ...(stored.options || {}) };
  return { phrases, replies, options };
}

/** Enregistre les reglages (une seule ligne). */
function writeSettings(settings) {
  db.prepare(
    `INSERT INTO magtris_settings (id, settings, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET settings = excluded.settings, updated_at = CURRENT_TIMESTAMP`,
  ).run(JSON.stringify(settings));
}

/** Vrai si l'utilisateur connecte est administrateur. */
function isAdminUser(req) {
  if (req.user?.isAdmin) return true;
  const row = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user?.id);
  return Boolean(row && row.is_admin);
}

/**
 * Le jeu est reserve aux administrateurs par defaut. Les parametres
 * peuvent l'ouvrir a tous les utilisateurs (options.publicAccess).
 */
function requireGameAccess(req, res, next) {
  if (isAdminUser(req)) return next();
  if (readSettings().options.publicAccess) return next();
  return res.status(403).json({ error: 'Jeu reserve aux administrateurs' });
}

export function setupMagtrisRoutes(app, authenticateToken, requireAdmin) {
  // ─── Reglages du jeu : phrases du conducteur et options ───
  app.get('/api/magtris/settings', authenticateToken, (req, res) => {
    res.json({ settings: readSettings() });
  });

  app.put('/api/magtris/settings', authenticateToken, requireAdmin, (req, res) => {
    const current = readSettings();
    const body = req.body || {};

    let phrases = current.phrases;
    if (Array.isArray(body.phrases)) {
      phrases = body.phrases
        .map((value) => String(value || '').trim())
        .filter((value) => value.length > 0 && value.length <= 160)
        .slice(0, 30);
      if (phrases.length === 0) phrases = DEFAULT_SETTINGS.phrases;
    }

    let replies = current.replies;
    if (Array.isArray(body.replies)) {
      replies = body.replies
        .map((value) => String(value || '').trim())
        .filter((value) => value.length > 0 && value.length <= 160)
        .slice(0, 30);
      if (replies.length === 0) replies = DEFAULT_SETTINGS.replies;
    }

    const options = { ...current.options };
    if (body.options && typeof body.options === 'object') {
      const gravity = Number.parseInt(body.options.gravityMs, 10);
      if (Number.isFinite(gravity)) options.gravityMs = Math.min(2000, Math.max(300, gravity));
      const extra = Number.parseInt(body.options.extraSeconds, 10);
      if (Number.isFinite(extra)) options.extraSeconds = Math.min(180, Math.max(-60, extra));
      if (typeof body.options.publicAccess === 'boolean') {
        options.publicAccess = body.options.publicAccess;
      }
    }

    const settings = { phrases, replies, options };
    writeSettings(settings);
    res.json({ settings });
  });
  // ─── Remise à zéro des scores et classements (administrateurs) ───
  app.post('/api/magtris/reset', authenticateToken, requireAdmin, (req, res) => {
    const info = db.prepare('DELETE FROM magtris_scores').run();
    logger.info(
      `🎮 Magtris : remise à zéro des scores par ${req.user?.id} (${info.changes} supprimé(s))`,
    );
    res.json({ ok: true, deleted: info.changes });
  });

  // ─── État du joueur : scores, véhicules terminés, déblocage ───
  app.get('/api/magtris/state', authenticateToken, requireGameAccess, (req, res) => {
    const state = playerState(req.user.id);
    const recent = db
      .prepare(
        'SELECT level, score, rows_loaded AS rowsLoaded, completed, mode, created_at AS createdAt FROM magtris_scores WHERE user_id = ? ORDER BY id DESC LIMIT 10',
      )
      .all(req.user.id);

    res.json({
      levels: MAGTRIS_LEVELS,
      best: state.best,
      completedIds: state.completedIds,
      unlocked: state.unlocked,
      recent: recent.map((row) => ({ ...row, completed: Boolean(row.completed) })),
    });
  });

  // ─── Fin de partie : enregistrement automatique ───
  app.post('/api/magtris/scores', authenticateToken, requireGameAccess, (req, res) => {
    const level = levelOf(req.body?.level);
    if (!level) return res.status(400).json({ error: 'Véhicule inconnu' });

    const score = toInt(req.body?.score, 999999);
    const rowsLoaded = toInt(req.body?.rowsLoaded, level.target);
    const completed = Boolean(req.body?.completed) && rowsLoaded >= level.target;
    const mode = req.body?.mode === 'battle' ? 'battle' : 'solo';
    const durationMs = toInt(req.body?.durationMs, 24 * 3600 * 1000);

    db.prepare(
      'INSERT INTO magtris_scores (user_id, level, score, rows_loaded, completed, mode, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(req.user.id, level.id, score, rowsLoaded, completed ? 1 : 0, mode, durationMs);

    const state = playerState(req.user.id);
    res.json({
      saved: true,
      best: state.best[level.id] || null,
      unlocked: state.unlocked,
      completedIds: state.completedIds,
    });
  });

  // ─── Meilleurs scores, par mode (solo par défaut) ───
  app.get('/api/magtris/leaderboard', authenticateToken, requireGameAccess, (req, res) => {
    // Un classement de duels ne se mélange pas aux scores solo.
    const mode = req.query.mode === 'battle' ? 'battle' : 'solo';
    const leaderboard = {};
    MAGTRIS_LEVELS.forEach((level) => {
      leaderboard[level.id] = db
        .prepare(
          `SELECT s.score, s.rows_loaded AS rowsLoaded, s.created_at AS createdAt,
                  s.user_id AS userId, COALESCE(NULLIF(u.name, ''), u.email, 'Utilisateur') AS name
           FROM magtris_scores s LEFT JOIN users u ON u.id = s.user_id
           WHERE s.level = ? AND s.mode = ? ORDER BY s.score DESC, s.id ASC LIMIT 5`,
        )
        .all(level.id, mode);
    });
    res.json({ levels: MAGTRIS_LEVELS, mode, leaderboard });
  });

  // ─── Joueurs qu'on peut inviter ───
  app.get('/api/magtris/players', authenticateToken, requireGameAccess, (req, res) => {
    const players = db
      .prepare(
        `SELECT id, COALESCE(NULLIF(name, ''), email) AS name FROM users
         WHERE id != ? AND COALESCE(is_blocked, 0) = 0 ORDER BY name COLLATE NOCASE`,
      )
      .all(req.user.id);
    res.json({ players });
  });

  // ─── Invitations reçues : badge et notification ───
  app.get('/api/magtris/inbox', authenticateToken, requireGameAccess, (req, res) => {
    expireOldInvites();
    const rows = db
      .prepare(
        `SELECT * FROM magtris_matches
         WHERE status = 'pending' AND guest_id = ?
         ORDER BY id DESC LIMIT 10`,
      )
      .all(req.user.id);
    const started = db
      .prepare(
        `SELECT * FROM magtris_matches
         WHERE status = 'playing' AND host_id = ? AND updated_at >= datetime('now', '-10 minutes')
         ORDER BY id DESC LIMIT 5`,
      )
      .all(req.user.id);
    res.json({
      count: rows.length,
      invites: rows.map(matchView),
      started: started.map(matchView),
    });
  });

  // ─── Créer un duel ───
  app.post('/api/magtris/matches', authenticateToken, requireGameAccess, (req, res) => {
    expireOldInvites();
    const level = levelOf(req.body?.level);
    const opponentId = Number.parseInt(req.body?.opponentId, 10);
    if (!level) return res.status(400).json({ error: 'Véhicule inconnu' });
    if (!Number.isInteger(opponentId) || opponentId === req.user.id) {
      return res.status(400).json({ error: 'Adversaire invalide' });
    }
    const opponent = db.prepare('SELECT id FROM users WHERE id = ?').get(opponentId);
    if (!opponent) return res.status(404).json({ error: 'Adversaire introuvable' });

    const running = db
      .prepare(
        `SELECT id FROM magtris_matches
         WHERE status IN ('pending', 'playing') AND (host_id IN (?, ?) OR guest_id IN (?, ?))`,
      )
      .get(req.user.id, opponentId, req.user.id, opponentId);
    if (running) return res.status(409).json({ error: 'Un duel est déjà en cours' });

    const info = db
      .prepare(
        "INSERT INTO magtris_matches (level, host_id, guest_id, status) VALUES (?, ?, ?, 'pending')",
      )
      .run(level.id, req.user.id, opponentId);

    logger.info(`🎮 Magtris : duel ${info.lastInsertRowid} (${level.id}) créé par ${req.user.id}`);
    res.status(201).json({
      match: matchView(
        db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(info.lastInsertRowid),
      ),
    });
  });

  // ─── Duels en attente ou en cours pour moi ───
  app.get('/api/magtris/matches', authenticateToken, requireGameAccess, (req, res) => {
    expireOldInvites();
    const rows = db
      .prepare(
        `SELECT * FROM magtris_matches
         WHERE status IN ('pending', 'playing') AND (host_id = ? OR guest_id = ?)
         ORDER BY id DESC LIMIT 10`,
      )
      .all(req.user.id, req.user.id);
    res.json({ matches: rows.map(matchView) });
  });

  // ─── Accepter l'invitation ───
  app.post('/api/magtris/matches/:id/accept', authenticateToken, requireGameAccess, (req, res) => {
    expireOldInvites();
    const match = db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Duel introuvable' });
    if (match.status === 'expired') return res.status(409).json({ error: 'Invitation expirée' });
    if (match.status !== 'pending') return res.status(409).json({ error: 'Duel déjà lancé' });

    const isGuest = match.guest_id === req.user.id;
    const isHost = match.host_id === req.user.id;
    if (!isGuest && !isHost) return res.status(403).json({ error: 'Duel réservé aux joueurs' });

    db.prepare(
      "UPDATE magtris_matches SET status = 'playing', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(match.id);
    res.json({
      match: matchView(db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(match.id)),
    });
  });

  // ─── Progression : lignes chargées ───
  app.post(
    '/api/magtris/matches/:id/progress',
    authenticateToken,
    requireGameAccess,
    (req, res) => {
      const match = db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(req.params.id);
      if (!match) return res.status(404).json({ error: 'Duel introuvable' });
      if (match.status !== 'playing') return res.status(409).json({ error: 'Duel non lancé' });

      const isHost = match.host_id === req.user.id;
      const isGuest = match.guest_id === req.user.id;
      if (!isHost && !isGuest) return res.status(403).json({ error: 'Duel réservé aux joueurs' });

      const level = levelOf(match.level);
      const rows = toInt(req.body?.rowsLoaded, level ? level.target : 0);
      const done = Boolean(level) && rows >= level.target;

      if (isHost) {
        db.prepare(
          'UPDATE magtris_matches SET host_rows = MAX(host_rows, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(rows, match.id);
      } else {
        db.prepare(
          'UPDATE magtris_matches SET guest_rows = MAX(guest_rows, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(rows, match.id);
      }

      if (done) {
        db.prepare(
          "UPDATE magtris_matches SET status = 'finished', winner_id = ? WHERE id = ?",
        ).run(req.user.id, match.id);
        logger.info(`🏁 Magtris : duel ${match.id} gagné par ${req.user.id}`);
      }

      res.json({
        match: matchView(db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(match.id)),
      });
    },
  );

  // ─── Historique des duels terminés ───
  app.get('/api/magtris/matches/history', authenticateToken, requireGameAccess, (req, res) => {
    const rows = db
      .prepare(
        `SELECT * FROM magtris_matches
         WHERE status = 'finished' AND (host_id = ? OR guest_id = ?)
         ORDER BY updated_at DESC, id DESC LIMIT 20`,
      )
      .all(req.user.id, req.user.id);

    res.json({
      matches: rows.map((match) => {
        const isHost = match.host_id === req.user.id;
        const opponentId = isHost ? match.guest_id : match.host_id;
        const level = levelOf(match.level);
        return {
          id: match.id,
          level: match.level,
          levelLabel: level ? level.label : match.level,
          target: level ? level.target : 0,
          opponentId,
          opponentName: opponentId ? userName(opponentId) : 'Adversaire',
          winnerId: match.winner_id,
          won: match.winner_id === req.user.id,
          myRows: isHost ? match.host_rows : match.guest_rows,
          theirRows: isHost ? match.guest_rows : match.host_rows,
          playedAt: match.updated_at || match.created_at,
        };
      }),
    });
  });

  // ─── État d'un duel (sondage) ───
  app.get('/api/magtris/matches/:id', authenticateToken, requireGameAccess, (req, res) => {
    const match = db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Duel introuvable' });
    if (match.host_id !== req.user.id && match.guest_id !== req.user.id) {
      return res.status(403).json({ error: 'Duel réservé aux joueurs' });
    }
    res.json({ match: matchView(match) });
  });

  // ─── Annuler ou abandonner ───
  app.post('/api/magtris/matches/:id/cancel', authenticateToken, requireGameAccess, (req, res) => {
    const match = db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Duel introuvable' });
    if (match.host_id !== req.user.id && match.guest_id !== req.user.id) {
      return res.status(403).json({ error: 'Duel réservé aux joueurs' });
    }
    if (match.status === 'finished') return res.json({ match: matchView(match) });

    // Un abandon pendant un duel donne la victoire à l'autre joueur.
    const winnerId =
      match.status === 'playing'
        ? match.host_id === req.user.id
          ? match.guest_id
          : match.host_id
        : null;

    db.prepare(
      "UPDATE magtris_matches SET status = 'finished', winner_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(winnerId, match.id);
    res.json({
      match: matchView(db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(match.id)),
    });
  });
}
