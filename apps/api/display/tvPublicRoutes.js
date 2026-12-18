// ═══════════════════════════════════════════════════════════════
// apps/api/display/tvPublicRoutes.js
// Endpoints publics du client TV standalone : état public, alarme de test,
// événements terminés. Extraits de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { join } from 'node:path';

import fs from 'fs';

import db from '../database.js';
import logger from '../logger.js';
import { eventIdSchema } from '../schemas/display.js';
import { validate } from '../schemas/imports.js';
import { getTaskReservationVehicles } from '../services/display/taskVehicles.js';
import { getTaskLocation } from '../services/planning/taskLocations.js';
import { TASK_RESERVATION_DATE_MATCH_SQL } from '../services/planning/taskReservationVehicles.js';
import { getSonosNowPlaying } from '../sonosRoutes.js';
import { computeActiveAlerts } from '../taskAlertRoutes.js';

/**
 * @param {import('express').Application} app
 * @param {{
 *   authenticateToken: import('express').RequestHandler,
 *   requireNotReadOnly: import('express').RequestHandler,
 *   optionalTvToken: import('express').RequestHandler,
 *   verifyTvToken: import('express').RequestHandler,
 *   tvWriteLimiter: import('express').RequestHandler,
 *   cleanTvTitle: (task: object) => string,
 *   displayDataDir: string,
 *   logoDir: string,
 * }} deps
 */
export function setupDisplayTvPublicRoutes(app, deps) {
  const {
    authenticateToken,
    requireNotReadOnly,
    optionalTvToken,
    verifyTvToken,
    tvWriteLimiter,
    cleanTvTitle,
    displayDataDir,
    logoDir,
  } = deps;

  // Flag en mémoire pour déclencher l'alarme sonore à distance depuis l'admin
  let alarmTestTimestamp = 0;

  // ═══════════════════════════════════════════════════════════════
  // ENDPOINTS PUBLICS — Client TV standalone (ex calendar-dashboard)
  // Accessible sans authentification pour les écrans TV
  // ═══════════════════════════════════════════════════════════════

  // GET /api/display/tv-public-state — État complet pour l'écran TV (authentifié par token TV)
  // [PERF Sprint 2] Cache-Control: no-cache → le navigateur revalide systématiquement
  // mais peut servir le body en cache si l'ETag correspond (Express envoie 304 sans body
  // si req.fresh, économisant CPU sérialisation + bande passante quand l'état n'a pas bougé).
  // Cache court de l'état TV : le kiosque interroge cette route en boucle et
  // l'appel Sonos provoque des pics au-delà d'une seconde. 3 s suffisent pour
  // absorber ces pics sans retarder l'affichage.
  const TV_STATE_TTL_MS = 3000;
  let tvStateCache = { at: 0, body: null };

  app.get('/api/display/tv-public-state', optionalTvToken, async (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    // Réponse récente : on la renvoie telle quelle.
    if (tvStateCache.body && Date.now() - tvStateCache.at < TV_STATE_TTL_MS) {
      return res.json(tvStateCache.body);
    }
    try {
      // Config apparence
      const configRows = db.prepare('SELECT key, value FROM display_config').all();
      const config = {};
      configRows.forEach((r) => {
        try {
          config[r.key] = JSON.parse(r.value);
        } catch {
          config[r.key] = r.value;
        }
      });

      // Message d'accueil courant
      const now = new Date();
      const joursFR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
      const day = joursFR[now.getDay()];
      const hh = now.getHours();
      const mm = now.getMinutes();
      let slot = 'soir';
      if (hh >= 6 && (hh < 9 || (hh === 9 && mm < 30))) slot = 'matin';
      else if ((hh === 9 && mm >= 30) || (hh >= 10 && hh < 12)) slot = 'matinee';
      else if (hh >= 12 && hh < 13) slot = 'midi';
      else if (hh >= 13 && hh < 18) slot = 'apres_midi';

      // Sneaky message prioritaire
      let welcomeMessage = 'Bienvenue !';
      const sneakyMsgPath = join(displayDataDir, 'sneaky-message.json');
      if (fs.existsSync(sneakyMsgPath)) {
        try {
          const sneaky = JSON.parse(fs.readFileSync(sneakyMsgPath, 'utf8'));
          if (sneaky.active && sneaky.expiresAt && new Date(sneaky.expiresAt) > now) {
            welcomeMessage = sneaky.message;
          } else {
            const row = db
              .prepare('SELECT message FROM display_welcome_messages WHERE day = ? AND slot = ?')
              .get(day, slot);
            if (row?.message) welcomeMessage = row.message;
          }
        } catch {
          const row = db
            .prepare('SELECT message FROM display_welcome_messages WHERE day = ? AND slot = ?')
            .get(day, slot);
          if (row?.message) welcomeMessage = row.message;
        }
      } else {
        const row = db
          .prepare('SELECT message FROM display_welcome_messages WHERE day = ? AND slot = ?')
          .get(day, slot);
        if (row?.message) welcomeMessage = row.message;
      }

      // Règles couleurs + icônes
      const colorRules = db
        .prepare('SELECT keyword, color, description FROM display_color_rules ORDER BY sort_order')
        .all();
      const iconRules = db
        .prepare(
          'SELECT keyword, gif_filename FROM display_location_icon_rules ORDER BY sort_order',
        )
        .all();

      // Logo
      let logoUrl = null;
      if (config.logoPath) {
        logoUrl = config.logoPath;
      } else {
        const files = fs
          .readdirSync(logoDir)
          .filter((f) => /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(f));
        if (files.length > 0) logoUrl = `/display-logo/${files[0]}`;
      }

      // Sneaky photo
      let sneakyPhoto = { active: false };
      const photoPath = join(displayDataDir, 'sneaky-photo.json');
      if (fs.existsSync(photoPath)) {
        try {
          const sp = JSON.parse(fs.readFileSync(photoPath, 'utf8'));
          if (sp.active && sp.expiresAt && new Date(sp.expiresAt) > now) {
            sneakyPhoto = { active: true, path: sp.path };
          }
        } catch {
          /* ignore */
        }
      }

      // ── Tâches du jour visibles (planification → écran TV) ──
      const todayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

      const dayTasks = db
        .prepare(
          `SELECT ta.id, ta.title, ta.time, ta.end_time, ta.section, ta.period,
                ta.notes, ta.status, ta.source_type, ta.source_id, ta.google_event_title, ta.affaire_num,
                ta.operation_id,
                ta.location_address AS task_location,
                (SELECT GROUP_CONCAT(DISTINCT TRIM(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')))
                 FROM persons p
                 WHERE p.id = ta.person_id
                    OR p.id IN (
                      SELECT pa.person_id FROM planning_assignments pa
                      WHERE pa.entity_type = 'task' AND pa.entity_id = CAST(ta.id AS TEXT)
                    )
                ) AS assigned_personnel,
                dde.client AS event_client, dde.location AS event_location,
                dde.type AS event_type, dde.category AS event_category,
                COALESCE(
                  v.name,
                  (
                    SELECT GROUP_CONCAT(DISTINCT v2.name)
                    FROM reservations r2
                    LEFT JOIN vehicles v2 ON r2.vehicle_id = v2.id
                    WHERE (
                        (
                          ta.affaire_num != ''
                          AND UPPER(r2.affaire) = UPPER(ta.affaire_num)
                        )
                        OR (
                          (r2.affaire IS NULL OR TRIM(r2.affaire) = '')
                          AND r2.client_name IS NOT NULL
                          AND (
                            (
                              COALESCE(TRIM(aff.client), '') != ''
                              AND (
                                INSTR(LOWER(r2.client_name), LOWER(TRIM(aff.client))) > 0
                                OR INSTR(LOWER(TRIM(aff.client)), LOWER(r2.client_name)) > 0
                              )
                            )
                            OR (
                              COALESCE(TRIM(aff.nom), '') != ''
                              AND (
                                INSTR(LOWER(r2.client_name), LOWER(TRIM(aff.nom))) > 0
                                OR INSTR(LOWER(TRIM(aff.nom)), LOWER(r2.client_name)) > 0
                              )
                            )
                            OR (
                              COALESCE(TRIM(aff.titre), '') != ''
                              AND (
                                INSTR(LOWER(r2.client_name), LOWER(TRIM(aff.titre))) > 0
                                OR INSTR(LOWER(TRIM(aff.titre)), LOWER(r2.client_name)) > 0
                              )
                            )
                          )
                        )
                      )
                      AND ${TASK_RESERVATION_DATE_MATCH_SQL}
                  )
                ) AS reservation_vehicle_name,
                COALESCE(
                  v.registration,
                  (
                    SELECT GROUP_CONCAT(DISTINCT v2.registration)
                    FROM reservations r2
                    LEFT JOIN vehicles v2 ON r2.vehicle_id = v2.id
                    WHERE (
                        (
                          ta.affaire_num != ''
                          AND UPPER(r2.affaire) = UPPER(ta.affaire_num)
                        )
                        OR (
                          (r2.affaire IS NULL OR TRIM(r2.affaire) = '')
                          AND r2.client_name IS NOT NULL
                          AND (
                            (
                              COALESCE(TRIM(aff.client), '') != ''
                              AND (
                                INSTR(LOWER(r2.client_name), LOWER(TRIM(aff.client))) > 0
                                OR INSTR(LOWER(TRIM(aff.client)), LOWER(r2.client_name)) > 0
                              )
                            )
                            OR (
                              COALESCE(TRIM(aff.nom), '') != ''
                              AND (
                                INSTR(LOWER(r2.client_name), LOWER(TRIM(aff.nom))) > 0
                                OR INSTR(LOWER(TRIM(aff.nom)), LOWER(r2.client_name)) > 0
                              )
                            )
                            OR (
                              COALESCE(TRIM(aff.titre), '') != ''
                              AND (
                                INSTR(LOWER(r2.client_name), LOWER(TRIM(aff.titre))) > 0
                                OR INSTR(LOWER(TRIM(aff.titre)), LOWER(r2.client_name)) > 0
                              )
                            )
                          )
                        )
                      )
                      AND ${TASK_RESERVATION_DATE_MATCH_SQL}
                  )
                ) AS reservation_vehicle_reg,
                aff.type AS affaire_type,
                COALESCE(NULLIF(aff.nom, ''), '') AS affaire_nom,
                COALESCE(NULLIF(aff.titre, ''), '') AS affaire_titre,
                COALESCE(NULLIF(aff.client, ''), '') AS affaire_client
         FROM task_assignments ta
         LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
            LEFT JOIN reservations r ON ta.reservation_id = r.id
            LEFT JOIN vehicles v ON r.vehicle_id = v.id
         LEFT JOIN affaires aff ON ta.affaire_num != '' AND ta.affaire_num = aff.numero_affaire
         WHERE ta.date = ? AND ta.visible = 1
           AND ta.status != 'cancelled'
           AND ta.deleted_at IS NULL
         ORDER BY ta.time ASC, ta.created_at ASC`,
        )
        .all(todayISO);

      const SECTION_LABELS = {
        rdv: 'RDV',
        evenements: 'Événement',
        taches_prioritaires: 'Prioritaire',
        courses: 'Courses',
        prep_locations: 'Prépa Location',
        prep_prestations: 'Prépa Prestation',
        prep_ventes: 'Prépa Vente',
        prep_installations: 'Prépa Installation',
        prep_tournees: 'Prépa Tournée',
        chargement: 'Chargement',
        depart: 'Départ',
        enlevement: 'Enlèvement',
        retour: 'Retour',
        recuperation: 'Récupération',
        retrait_client: 'Retrait Client',
        retour_client: 'Retour Client',
        installation: 'Installation',
        taches_secondaires: 'Secondaire',
        manual: 'Divers',
      };

      const reservationVehiclesByTask = getTaskReservationVehicles(db, todayISO);
      const events = dayTasks.map((t) => ({
        id: String(t.id),
        time: t.time ? t.time.substring(0, 5) : '',
        period: t.period || '',
        title: cleanTvTitle(t),
        section: t.section || 'manual',
        sectionLabel: SECTION_LABELS[t.section] || t.section || 'Divers',
        status: t.status || 'pending',
        location:
          getTaskLocation({
            db,
            task: {
              affaire_num: t.affaire_num,
              operation_id: t.operation_id,
              location_address: t.task_location,
              event_location: t.event_location,
            },
          }) ||
          t.event_location ||
          '',
        assigned_personnel: t.assigned_personnel || '',
        client: t.event_client || '',
        reservation_vehicles: reservationVehiclesByTask.get(String(t.id)) || [],
        reservation_vehicle_name: t.reservation_vehicle_name || '',
        reservation_vehicle_reg: t.reservation_vehicle_reg || '',
        notes: t.notes || '',
        affaire_num: t.affaire_num || '',
        affaire_type: t.affaire_type || '',
        description:
          [t.affaire_num ? `Affaire ${t.affaire_num}` : '', t.notes || '']
            .filter(Boolean)
            .join(' — ') || '',
        is_recurrent: t.source_type === 'recurring' ? 1 : 0,
        source_type: t.source_type || null,
        source_id: t.source_id || null,
      }));

      // Meme tri que /api/display/appearance : type (section) puis chronologie.
      const SECTION_ORDER_2 = Object.keys(SECTION_LABELS);
      const sectionRank2 = (s) => {
        const i = SECTION_ORDER_2.indexOf(s);
        return i === -1 ? SECTION_ORDER_2.length : i;
      };
      events.sort((a, b) => {
        const rA = sectionRank2(a.section);
        const rB = sectionRank2(b.section);
        if (rA !== rB) return rA - rB;
        if (!a.time && !b.time) return 0;
        if (!a.time) return 1;
        if (!b.time) return -1;
        return a.time.localeCompare(b.time);
      });

      // Événements terminés du jour
      const completedRows = db
        .prepare('SELECT event_id FROM display_completed_events WHERE event_date = ?')
        .all(todayISO);
      const completedEvents = completedRows.map((r) => r.event_id);

      // Sonos
      let sonos = { playing: false };
      try {
        sonos = await getSonosNowPlaying();
      } catch (e) {
        logger.error('Sonos in tv-public-state:', e.message);
      }

      // Alertes actives sur les taches (par section, cf. taskAlertRoutes)
      let activeAlerts = [];
      try {
        activeAlerts = computeActiveAlerts(db, todayISO, events);
      } catch (e) {
        logger.error('activeAlerts in tv-public-state:', e.message);
      }

      const payload = {
        config: {
          primaryColor: config.primaryColor || '#00e1ff',
          secondaryColor: config.secondaryColor || '#000000',
          eventBgColor: config.eventBgColor || '#000000',
          eventTextColor: config.eventTextColor || '#ffffff',
          fontFamily: config.fontFamily || 'Arial, sans-serif',
          showWeather: config.showWeather ?? false,
          autoScroll: config.autoScroll ?? true,
        },
        welcomeMessage,
        colorRules,
        iconRules,
        logoUrl,
        sneakyPhoto,
        events,
        completedEvents,
        sonos,
        activeAlerts,
        alarmTest: alarmTestTimestamp,
      };
      tvStateCache = { at: Date.now(), body: payload };
      res.json(payload);
    } catch (error) {
      logger.error('Display tv-public-state:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/display/tv/test-alarm — Déclencher l'alarme sonore sur l'écran TV distant
  app.post('/api/display/tv/test-alarm', authenticateToken, requireNotReadOnly, (_req, res) => {
    alarmTestTimestamp = Date.now();
    // Ne pas laisser le cache court retarder l'alarme de test.
    tvStateCache = { at: 0, body: null };
    logger.info("🔔 Alarme test déclenchée depuis l'admin");
    res.json({ success: true, timestamp: alarmTestTimestamp });
  });

  // ── Completed events toggle (public pour écran TV) ──

  // GET /api/display/tv/completed-events — Liste des tâches terminées du jour
  app.get('/api/display/tv/completed-events', optionalTvToken, (_req, res) => {
    try {
      const today = new Date();
      const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const rows = db
        .prepare('SELECT event_id FROM display_completed_events WHERE event_date = ?')
        .all(dateStr);
      res.json({ completed: rows.map((r) => r.event_id) });
    } catch (error) {
      logger.error('Display completed-events:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ── Écritures pilotées par un écran TV (sans `requireNotReadOnly`) ──
  // `complete-event` et `uncomplete-event` insèrent/suppriment une ligne dans
  // `display_completed_events`, mais leur appelant est un écran, authentifié par
  // `verifyTvToken` : il n'y a pas de compte utilisateur auquel appliquer la
  // permission `read_only`. Les deux routes restent donc protégées par le jeton TV
  // et par `tvWriteLimiter` (débit limité), pas par un rôle.

  // POST /api/display/tv/complete-event — Marquer une tâche comme terminée
  app.post(
    '/api/display/tv/complete-event',
    verifyTvToken,
    tvWriteLimiter,
    validate(eventIdSchema),
    (req, res) => {
      try {
        const { eventId } = req.body;
        const today = new Date();
        const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        db.prepare(
          'INSERT OR IGNORE INTO display_completed_events (event_id, event_date) VALUES (?, ?)',
        ).run(String(eventId), dateStr);
        res.json({ success: true, eventId });
      } catch (error) {
        logger.error('Display complete-event:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/display/tv/uncomplete-event — Démarquer une tâche
  app.post(
    '/api/display/tv/uncomplete-event',
    verifyTvToken,
    tvWriteLimiter,
    validate(eventIdSchema),
    (req, res) => {
      try {
        const { eventId } = req.body;
        const today = new Date();
        const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        db.prepare(
          'DELETE FROM display_completed_events WHERE event_id = ? AND event_date = ?',
        ).run(String(eventId), dateStr);
        res.json({ success: true, eventId });
      } catch (error) {
        logger.error('Display uncomplete-event:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );
}
