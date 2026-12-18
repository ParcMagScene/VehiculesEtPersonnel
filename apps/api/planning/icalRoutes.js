// ═══════════════════════════════════════════════════════════════
// Module Planning — Calendriers iCal (CRUD, synchronisation et cache des flux)
// Extrait de planningRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import { cacheMiddleware, icalCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { icalCalendarCreateSchema, icalCalendarUpdateSchema } from '../schemas/planning.js';

// ── iCal : cache du flux brut par calendrier ──
// Le fetch distant (Google/Outlook) coûte à lui seul ~3,4 s. Le texte ICS est
// indépendant de la plage de dates demandée : on le garde 5 min pour que la
// navigation semaine/mois ne repaie pas le réseau à chaque changement de plage.
const ICAL_SOURCE_TTL_MS = 5 * 60_000;
const icalSourceCache = new Map();

async function getIcalSourceText(cal) {
  const cached = icalSourceCache.get(cal.url);
  if (cached?.text && Date.now() - cached.at < ICAL_SOURCE_TTL_MS) return cached.text;
  if (cached?.promise) return cached.promise;

  const promise = (async () => {
    const response = await fetch(cal.url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    icalSourceCache.set(cal.url, { text, at: Date.now() });
    return text;
  })();

  icalSourceCache.set(cal.url, { text: cached?.text, at: cached?.at || 0, promise });
  try {
    return await promise;
  } catch (error) {
    // On conserve l'ancien flux s'il existe (mieux qu'une page vide), sinon on purge.
    if (cached?.text) icalSourceCache.set(cal.url, { text: cached.text, at: cached.at || 0 });
    else icalSourceCache.delete(cal.url);
    throw error;
  }
}

/** Préchauffe le cache des flux iCal (démarrage + toutes les 4 min, en tâche de fond). */
export function warmIcalSources() {
  try {
    const calendars = db.prepare('SELECT * FROM ical_calendars WHERE enabled = 1').all();
    for (const cal of calendars) {
      getIcalSourceText(cal).catch((error) =>
        logger.warn(`iCal préchauffage ${cal.name}:`, error?.message),
      );
    }
  } catch {
    /* DB pas encore prête : le prochain tick réessaiera */
  }
}

export function setupIcalRoutes(app, authenticateToken) {
  // ═══════════════════════════════════════════════════════
  // iCal Calendars — CRUD + synchronisation
  // ═══════════════════════════════════════════════════════

  // GET /api/planning/ical-calendars
  app.get('/api/planning/ical-calendars', authenticateToken, (req, res) => {
    try {
      const rows = db.prepare('SELECT * FROM ical_calendars ORDER BY name ASC').all();
      res.json({ calendars: rows });
    } catch (error) {
      logger.error('GET ical-calendars error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/planning/ical-calendars
  app.post(
    '/api/planning/ical-calendars',
    authenticateToken,
    requireNotReadOnly,
    validate(icalCalendarCreateSchema),
    (req, res) => {
      try {
        const { name, url, color } = req.body;
        const id = crypto.randomUUID().replace(/-/g, '');
        db.prepare('INSERT INTO ical_calendars (id, name, url, color) VALUES (?, ?, ?, ?)').run(
          id,
          name.trim(),
          url.trim(),
          color || '#3b82f6',
        );
        const created = db.prepare('SELECT * FROM ical_calendars WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        logger.error('POST ical-calendars error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/planning/ical-calendars/:id
  app.put(
    '/api/planning/ical-calendars/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(icalCalendarUpdateSchema),
    (req, res) => {
      try {
        const { name, url, color, enabled } = req.body;
        db.prepare(
          'UPDATE ical_calendars SET name = ?, url = ?, color = ?, enabled = ? WHERE id = ?',
        ).run(name, url, color || '#3b82f6', enabled ?? 1, req.params.id);
        const updated = db.prepare('SELECT * FROM ical_calendars WHERE id = ?').get(req.params.id);
        if (!updated)
          return res.status(404).json({ success: false, error: 'Calendrier introuvable' });
        res.json(updated);
      } catch (error) {
        logger.error('PUT ical-calendars error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/planning/ical-calendars/:id
  app.delete(
    '/api/planning/ical-calendars/:id',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const result = db.prepare('DELETE FROM ical_calendars WHERE id = ?').run(req.params.id);
        if (result.changes === 0)
          return res.status(404).json({ success: false, error: 'Introuvable' });
        res.json({ success: true });
      } catch (error) {
        logger.error('DELETE ical-calendars error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/planning/ical-events — récupère les événements iCal dans une plage de dates [PERF] Cache 5min
  app.get(
    '/api/planning/ical-events',
    authenticateToken,
    cacheMiddleware(
      icalCache,
      (req) => `ical-${req.query.dateFrom}-${req.query.dateTo}`,
      5 * 60_000,
    ),
    async (req, res) => {
      try {
        const { dateFrom, dateTo } = req.query;
        if (!dateFrom || !dateTo)
          return res.status(400).json({ success: false, error: 'dateFrom et dateTo requis' });

        const payload = await fetchIcalEventsForRange(dateFrom, dateTo);
        res.json(payload);
      } catch (error) {
        logger.error('GET ical-events error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  /**
   * Construit la réponse iCal pour une plage de dates.
   * [PERF] Calendriers interrogés en parallèle (avant : séquentiel, 3,5 s mesurés en prod).
   */
  async function fetchIcalEventsForRange(dateFrom, dateTo) {
    const calendars = db.prepare('SELECT * FROM ical_calendars WHERE enabled = 1').all();
    const syncErrors = [];

    const results = await Promise.allSettled(
      calendars.map(async (cal) => {
        try {
          const icalData = await getIcalSourceText(cal);
          const events = parseICalData(icalData, dateFrom, dateTo);
          events.forEach((ev) => {
            ev.calendarId = cal.id;
            ev.calendarName = cal.name;
            ev.calendarColor = cal.color;
          });

          // Mettre à jour last_sync + reset erreur
          db.prepare(
            "UPDATE ical_calendars SET last_sync = datetime('now'), last_sync_error = NULL WHERE id = ?",
          ).run(cal.id);
          return events;
        } catch (fetchErr) {
          const msg = `${cal.name}: ${fetchErr.message}`;
          logger.warn(`iCal sync error — ${msg}`);
          syncErrors.push(msg);
          try {
            db.prepare('UPDATE ical_calendars SET last_sync_error = ? WHERE id = ?').run(
              fetchErr.message,
              cal.id,
            );
          } catch {
            /* ignored */
          }
          return [];
        }
      }),
    );

    const allEvents = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    // Trier par date de début
    allEvents.sort((a, b) => (a.start || '').localeCompare(b.start || ''));
    return { events: allEvents, syncErrors: syncErrors.length ? syncErrors : undefined };
  }

  // ── Parser iCal simplifié ──
  function parseICalData(icalData, dateFrom, dateTo) {
    const events = [];
    // Unfold continuation lines (RFC 5545: lines starting with space/tab are continuation of previous line)
    const rawLines = icalData.split(/\r?\n/);
    const lines = [];
    for (const raw of rawLines) {
      if (/^[ \t]/.test(raw) && lines.length > 0) {
        lines[lines.length - 1] += raw.substring(1);
      } else {
        lines.push(raw);
      }
    }
    let currentEvent = null;

    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') {
        currentEvent = {};
      } else if (line === 'END:VEVENT' && currentEvent) {
        // Filtrer par plage de dates
        const evDate = (currentEvent.dtstart || '').slice(0, 10);
        if (evDate >= dateFrom && evDate <= dateTo && currentEvent.summary) {
          events.push({
            id: currentEvent.uid || `ical-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            summary: cleanICalText(currentEvent.summary),
            start: currentEvent.dtstart || '',
            end: currentEvent.dtend || '',
            location: cleanICalText(currentEvent.location || ''),
            description: cleanICalText(currentEvent.description || ''),
          });
        }
        currentEvent = null;
      } else if (currentEvent) {
        const colonIdx = line.indexOf(':');
        if (colonIdx < 0) continue;
        const keyPart = line.substring(0, colonIdx);
        const value = line.substring(colonIdx + 1);
        // Strip parameters (e.g., DTSTART;TZID=Europe/Paris)
        const baseKey = keyPart.split(';')[0].toLowerCase();

        if (baseKey === 'dtstart') {
          currentEvent.dtstart = formatICalDate(value);
        } else if (baseKey === 'dtend') {
          currentEvent.dtend = formatICalDate(value);
        } else if (baseKey === 'summary') {
          currentEvent.summary = value;
        } else if (baseKey === 'location') {
          currentEvent.location = value;
        } else if (baseKey === 'description') {
          currentEvent.description = value;
        } else if (baseKey === 'uid') {
          currentEvent.uid = value;
        }
      }
    }
    return events;
  }

  function formatICalDate(dateStr) {
    // Formats: 20260303T140000Z, 20260303T140000, 20260303
    const clean = dateStr.replace(/[^0-9TZ]/g, '');
    const isUTC = clean.endsWith('Z');
    if (clean.length >= 15) {
      // YYYYMMDDTHHMMSS[Z]
      const y = clean.slice(0, 4),
        m = clean.slice(4, 6),
        d = clean.slice(6, 8);
      const hh = clean.slice(9, 11),
        mm = clean.slice(11, 13),
        ss = clean.slice(13, 15) || '00';
      if (isUTC) {
        // Conserver le Z pour que new Date() interprète correctement en UTC
        // puis convertir en heure locale (Europe/Paris) pour l'affichage
        const utcDate = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
        const localY = utcDate.getFullYear();
        const localM = String(utcDate.getMonth() + 1).padStart(2, '0');
        const localD = String(utcDate.getDate()).padStart(2, '0');
        const localHH = String(utcDate.getHours()).padStart(2, '0');
        const localMM = String(utcDate.getMinutes()).padStart(2, '0');
        return `${localY}-${localM}-${localD}T${localHH}:${localMM}`;
      }
      // Pas de Z → heure locale (TZID=Europe/Paris ou sans timezone)
      return `${y}-${m}-${d}T${hh}:${mm}`;
    }
    if (clean.length >= 8) {
      return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
    }
    return dateStr;
  }

  function cleanICalText(text) {
    if (!text) return '';
    return text
      .replace(/\\n/g, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\')
      .trim();
  }
}
