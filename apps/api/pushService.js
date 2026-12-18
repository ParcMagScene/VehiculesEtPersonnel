// ═══════════════════════════════════════════════════════════════
// pushService.js — Notifications Web Push (VAPID + abonnements + envoi)
// ═══════════════════════════════════════════════════════════════
// Les clés VAPID viennent de l'environnement (VAPID_PUBLIC_KEY /
// VAPID_PRIVATE_KEY / VAPID_SUBJECT). Sans elles, une paire est générée
// au premier besoin et enregistrée dans la table config.
// ═══════════════════════════════════════════════════════════════

import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';

import db from './database.js';
import logger from './logger.js';

const CONFIG_PUBLIC_KEY = 'push_vapid_public_key';
const CONFIG_PRIVATE_KEY = 'push_vapid_private_key';
const DEFAULT_SUBJECT = 'mailto:admin@magsav.com';
const PUSH_TTL_SECONDS = 3600;
const EMPTY_RESULT = Object.freeze({ sent: 0, failed: 0, removed: 0 });

let vapidConfigured = false;
let transport = null;

/** Remplace l'envoi réseau web-push (tests uniquement). */
export function setPushTransportForTests(sender) {
  transport = typeof sender === 'function' ? sender : null;
}

function readConfig(key) {
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key);
  return row?.value || null;
}

function writeConfig(key, value) {
  db.prepare(
    `INSERT INTO config (key, value, modified_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, modified_at = CURRENT_TIMESTAMP`,
  ).run(key, value);
}

function getVapidKeys() {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;
  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  let publicKey = readConfig(CONFIG_PUBLIC_KEY);
  let privateKey = readConfig(CONFIG_PRIVATE_KEY);
  if (!publicKey || !privateKey) {
    const generated = generateVAPIDKeys();
    publicKey = generated.publicKey;
    privateKey = generated.privateKey;
    writeConfig(CONFIG_PUBLIC_KEY, publicKey);
    writeConfig(CONFIG_PRIVATE_KEY, privateKey);
    logger.info('🔑 Clés VAPID push générées et enregistrées dans config');
  }
  return { publicKey, privateKey, subject };
}

function configureVapid() {
  if (vapidConfigured) return;
  const { publicKey, privateKey, subject } = getVapidKeys();
  setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
}

export function getVapidPublicKey() {
  return getVapidKeys().publicKey;
}

export function savePushSubscription({ userId, endpoint, p256dh, auth, userAgent = null }) {
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       updated_at = CURRENT_TIMESTAMP`,
  ).run(userId, endpoint, p256dh, auth, userAgent ? String(userAgent).slice(0, 300) : null);
}

export function removePushSubscription({ userId, endpoint }) {
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(
    userId,
    endpoint,
  );
}

function userAllowsPush(rawPreferences) {
  if (!rawPreferences) return true;
  try {
    const prefs = typeof rawPreferences === 'string' ? JSON.parse(rawPreferences) : rawPreferences;
    return prefs?.notificationsEnabled !== false;
  } catch {
    return true;
  }
}

/**
 * Envoie une notification push à tous les abonnements des utilisateurs donnés.
 * Les abonnements expirés (404/410) sont supprimés. Ne jette jamais.
 */
export async function sendPushToUsers(userIds, payload) {
  const ids = [
    ...new Set(
      (Array.isArray(userIds) ? userIds : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  ];
  if (ids.length === 0) return EMPTY_RESULT;

  try {
    const placeholders = ids.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT s.endpoint, s.p256dh, s.auth, u.preferences
         FROM push_subscriptions s
         JOIN users u ON u.id = s.user_id
         WHERE s.user_id IN (${placeholders}) AND COALESCE(u.is_blocked, 0) = 0`,
      )
      .all(...ids)
      .filter((row) => userAllowsPush(row.preferences));
    if (rows.length === 0) return EMPTY_RESULT;

    configureVapid();
    const body = JSON.stringify(payload);
    const options = { TTL: PUSH_TTL_SECONDS, urgency: payload.urgency || 'high' };

    let sent = 0;
    let failed = 0;
    let removed = 0;

    await Promise.all(
      rows.map(async (row) => {
        const subscription = {
          endpoint: row.endpoint,
          keys: { p256dh: row.p256dh, auth: row.auth },
        };
        try {
          if (transport) {
            await transport(subscription, body, options);
          } else {
            await sendNotification(subscription, body, options);
          }
          sent += 1;
        } catch (error) {
          const status = error?.statusCode ?? error?.status;
          if (status === 404 || status === 410) {
            db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(row.endpoint);
            removed += 1;
          } else {
            failed += 1;
            logger.warn(`⚠️ Push échoué (${status || error?.message || 'erreur inconnue'})`);
          }
        }
      }),
    );

    return { sent, failed, removed };
  } catch (error) {
    logger.warn('⚠️ Envoi push impossible:', error?.message);
    return EMPTY_RESULT;
  }
}

export async function notifyBroadcastAlert({ alertId, message, targetAll = false, userIds = [] }) {
  const recipients = targetAll
    ? db
        .prepare('SELECT id FROM users WHERE COALESCE(is_blocked, 0) = 0')
        .all()
        .map((row) => row.id)
    : userIds;
  return sendPushToUsers(recipients, {
    title: 'Alerte eM@g',
    body: String(message || '').slice(0, 240),
    tag: `emag-alert-${alertId || Date.now()}`,
    url: '/#/mobile',
    kind: 'broadcast-alert',
    urgency: 'high',
  });
}

export async function notifyTaskAssigned({ personId, task, actorUserId = null }) {
  if (!personId || !task) return EMPTY_RESULT;
  const person = db.prepare('SELECT user_id FROM persons WHERE id = ?').get(personId);
  const userId = person?.user_id ?? null;
  if (!userId || (actorUserId != null && Number(userId) === Number(actorUserId))) {
    return EMPTY_RESULT;
  }
  const label = [task.title || task.section || 'Tâche', task.date ? `— ${task.date}` : '']
    .filter(Boolean)
    .join(' ')
    .slice(0, 240);
  return sendPushToUsers([userId], {
    title: 'Nouvelle tâche assignée',
    body: label,
    tag: `emag-task-${task.id || Date.now()}`,
    url: '/#/mobile/tasks',
    kind: 'task',
    urgency: 'normal',
  });
}

export async function notifyNewMessage({
  userIds,
  senderName,
  content,
  conversationId,
  messageId,
}) {
  return sendPushToUsers(userIds, {
    title: `Message de ${senderName || 'eM@g'}`,
    body: String(content || 'Nouveau message').slice(0, 180),
    tag: `emag-message-${conversationId || messageId || 'conv'}`,
    url: '/#/mobile/messaging',
    kind: 'message',
    urgency: 'normal',
  });
}
