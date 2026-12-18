// ═══════════════════════════════════════════════════════════════
// apps/api/display/tvStateRoutes.js
// État complet pour l'aperçu TV dans l'admin (GET /api/display/tv-state).
// Extrait de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { join } from 'node:path';

import fs from 'fs';

import db from '../database.js';
import logger from '../logger.js';
import { getTaskReservationVehicles } from '../services/display/taskVehicles.js';
import { getTaskLocation } from '../services/planning/taskLocations.js';
import { TASK_RESERVATION_DATE_MATCH_SQL } from '../services/planning/taskReservationVehicles.js';
import { getSonosNowPlaying } from '../sonosRoutes.js';

export function setupDisplayTvStateRoutes(
  app,
  authenticateToken,
  { cleanTvTitle, displayDataDir, logoDir },
) {
  // GET /api/display/tv-state — État complet pour l'aperçu TV dans l'admin
  app.get('/api/display/tv-state', authenticateToken, async (req, res) => {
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
      const sneakyPath = join(displayDataDir, 'sneaky-message.json');
      if (fs.existsSync(sneakyPath)) {
        try {
          const sneaky = JSON.parse(fs.readFileSync(sneakyPath, 'utf8'));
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

      // Règles couleurs
      const colorRules = db
        .prepare('SELECT keyword, color, description FROM display_color_rules ORDER BY sort_order')
        .all();

      // Règles icônes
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

      // Messages actifs du display (comme événements pour l'aperçu)
      const displayMessages = db
        .prepare(
          "SELECT title, body, priority FROM display_messages WHERE is_active = 1 AND (date_end IS NULL OR date_end >= date('now')) ORDER BY priority DESC LIMIT 8",
        )
        .all();

      // ── Tâches du jour visibles (planification → écran TV) ──
      // Par défaut seules les tâches opérationnelles sont affichées.
      // Les RDV/événements ne s'affichent que si l'utilisateur les active (visible=1 via eye toggle).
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

      // Transformer en format compatible TVScreenMini
      // Format enrichi : { time, period, title, section, sectionLabel, status, description, is_recurrent }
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

      // Ordre metier des sections : suit le flux logistique d'une journee
      // (RDV -> preparation -> chargement -> depart -> retour -> divers).
      const SECTION_ORDER = Object.keys(SECTION_LABELS);
      const sectionRank = (s) => {
        const i = SECTION_ORDER.indexOf(s);
        return i === -1 ? SECTION_ORDER.length : i;
      };

      // Tri par type (section) puis chronologie (heure). Evenements sans
      // heure a la fin de leur groupe de section.
      events.sort((a, b) => {
        const rA = sectionRank(a.section);
        const rB = sectionRank(b.section);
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

      // ── Sonos now-playing (réutilise le helper avec gestion de groupe) ──
      let sonos = { playing: false };
      try {
        sonos = await getSonosNowPlaying();
      } catch (e) {
        logger.error('Sonos in tv-state:', e.message);
      }

      res.json({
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
        displayMessages,
        events,
        completedEvents: completedRows.map((r) => r.event_id),
        sonos,
      });
    } catch (error) {
      logger.error('Display tv-state:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
