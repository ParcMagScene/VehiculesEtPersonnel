// ═══════════════════════════════════════════════════════════════
// Module Planning — Export PDF des tâches (fiche journalière / semaine).
// Extrait de planning/taskRoutes.js.
// ═══════════════════════════════════════════════════════════════

import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

import db from '../database.js';
import logger from '../logger.js';
import {
  buildDailyPdfGroups,
  getPdfWorkflowRank,
  pdfTimeSortKey,
  sortWeeklyAffaireRows,
} from '../services/planning/taskPdfLayout.js';
import { safeContentDispositionName } from '../utils/safeFilename.js';

/**
 * Construit l'URL absolue de la vue mobile "Tâches du jour" pour une date.
 * Le hash router mobile gère la query string : `#/mobile/tasks?date=YYYY-MM-DD`.
 * La vue MobileTasks ne permet que de cocher/décocher le statut (effectué).
 */
function buildTasksDayUrl(date) {
  const root = (process.env.API_BASE_URL || 'http://localhost:4173').replace(/\/+$/, '');
  return `${root}/#/mobile/tasks?date=${encodeURIComponent(date)}`;
}

/**
 * Pré-génère le buffer PNG du QR code pour une date donnée.
 * Retourne null en cas d'échec (le PDF est rendu sans QR).
 */
async function generateTasksDayQrBuffer(date) {
  try {
    return await QRCode.toBuffer(buildTasksDayUrl(date), {
      errorCorrectionLevel: 'M',
      type: 'png',
      margin: 1,
      width: 256,
      color: { dark: '#000000', light: '#ffffff' },
    });
  } catch (e) {
    logger.warn(`[tasks-pdf] QR generation failed: ${e?.message || e}`);
    return null;
  }
}

export function setupTaskPdfRoutes(app, authenticateToken) {
  // ═══════════════════════════════════════════════
  // EXPORT PDF — Fiche journalière complète
  // ═══════════════════════════════════════════════

  const handleExportPdf = async (req, res) => {
    try {
      const { date, dateFrom, dateTo, orientation, taskIds, eventIds } = req.query;
      const startDate = dateFrom || date;
      const endDate = dateTo || date;
      const hasExplicitTaskIds = Array.isArray(req.body?.taskIds);
      const gcalEvents = req.body?.gcalEvents || [];

      const parseCsvIds = (value) =>
        String(value || '')
          .split(',')
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0);
      const parseArrayIds = (value) =>
        Array.isArray(value)
          ? value.filter((n) => {
              // Garder les nombres positifs
              if (typeof n === 'number') {
                return Number.isFinite(n) && n > 0;
              }
              // Garder les strings non-vides (UUIDs, codes, etc.)
              if (typeof n === 'string') {
                return n.trim().length > 0;
              }
              return false;
            })
          : [];

      const selectedTaskIds = parseArrayIds(req.body?.taskIds);
      if (!hasExplicitTaskIds && selectedTaskIds.length === 0) {
        selectedTaskIds.push(...parseCsvIds(taskIds));
      }

      const selectedEventIds = parseArrayIds(req.body?.eventIds);
      if (selectedEventIds.length === 0) selectedEventIds.push(...parseCsvIds(eventIds));

      if (!startDate || !endDate) {
        return res.status(400).json({ success: false, error: 'La date ou la plage est requise' });
      }

      // ── 1) Charger les tâches ──
      let tasks = db
        .prepare(
          `
      SELECT ta.*, 
             dde.affaire_id AS event_affaire_id,
             dde.type AS event_type,
             dde.category AS event_category,
             dde.client AS event_client,
             dde.location AS event_location,
             dde.status AS event_status,
             EXISTS(
               SELECT 1
               FROM task_assignments prev
               WHERE prev.deleted_at IS NOT NULL
                 AND prev.date < ta.date
                 AND COALESCE(prev.section, '') = COALESCE(ta.section, '')
                 AND COALESCE(prev.title, '') = COALESCE(ta.title, '')
                 AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                 AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                 AND (
                   lower(prev.notes) LIKE '%[reportée]%'
                   OR lower(prev.notes) LIKE '%[reportée %'
                   OR lower(prev.notes) LIKE '%[reportee]%'
                   OR lower(prev.notes) LIKE '%[reportee %'
                 )
             ) AS is_rolled,
             (
               SELECT MAX(prev.date)
               FROM task_assignments prev
               WHERE prev.deleted_at IS NOT NULL
                 AND prev.date < ta.date
                 AND COALESCE(prev.section, '') = COALESCE(ta.section, '')
                 AND COALESCE(prev.title, '') = COALESCE(ta.title, '')
                 AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                 AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                 AND (
                   lower(prev.notes) LIKE '%[reportée]%'
                   OR lower(prev.notes) LIKE '%[reportée %'
                   OR lower(prev.notes) LIKE '%[reportee]%'
                   OR lower(prev.notes) LIKE '%[reportee %'
                 )
             ) AS rolled_from_date,
             p.first_name AS person_first_name,
             p.last_name AS person_last_name
      FROM task_assignments ta
      LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
      LEFT JOIN persons p ON ta.person_id = p.id
      WHERE ta.date >= ? AND ta.date <= ? AND ta.deleted_at IS NULL
      ORDER BY ta.section ASC, ta.date ASC, ta.period ASC, ta.time ASC
    `,
        )
        .all(startDate, endDate);

      // Exclure les tâches terminées du PDF (ne pas exclure selon le statut du display event lié)
      tasks = tasks.filter((t) => t.status !== 'done');

      if (hasExplicitTaskIds || selectedTaskIds.length > 0) {
        const idSet = new Set(selectedTaskIds);
        tasks = tasks.filter((t) => idSet.has(t.id));
      }

      // Affaires exclues de l'export PDF (seules les tâches sont pertinentes)
      const affaires = [];

      // ── 3) Charger les événements d'affichage (exclure les terminés) ──
      let displayEvts = [];
      if (selectedEventIds.length > 0) {
        const ids = selectedEventIds.filter((n) => !isNaN(n));
        if (ids.length > 0) {
          const placeholders = ids.map(() => '?').join(',');
          displayEvts = db
            .prepare(`SELECT * FROM dynamic_display_events WHERE id IN (${placeholders})`)
            .all(...ids);
          displayEvts = displayEvts.filter((ev) => ev.status !== 'done');
        }
      }

      // ── Index affaires par numéro (pour enrichir les titres de tâches) ──
      const affaireByNum = new Map();
      affaires.forEach((a) => {
        if (a.numero_affaire) affaireByNum.set(a.numero_affaire.toUpperCase(), a);
      });
      // Inclure les affaires actives sur la période pour enrichir les titres.
      const allDateAffaires = db
        .prepare(
          `
      SELECT * FROM affaires
      WHERE date_debut <= ? AND (date_fin IS NULL OR date_fin = '' OR date_fin >= ?)
    `,
        )
        .all(endDate, startDate);
      allDateAffaires.forEach((a) => {
        if (a.numero_affaire && !affaireByNum.has(a.numero_affaire.toUpperCase())) {
          affaireByNum.set(a.numero_affaire.toUpperCase(), a);
        }
      });

      // ── Charger les multi-affectations (planning_assignments) ──
      const allAssignments = db
        .prepare(
          `
      SELECT pa.entity_type, pa.entity_id, pa.person_id,
             p.first_name, p.last_name
      FROM planning_assignments pa
      LEFT JOIN persons p ON pa.person_id = p.id
    `,
        )
        .all();
      const assignmentsByEntity = new Map();
      allAssignments.forEach((a) => {
        const key = `${a.entity_type}:${a.entity_id}`;
        if (!assignmentsByEntity.has(key)) assignmentsByEntity.set(key, []);
        assignmentsByEntity.get(key).push(a);
      });

      // ── Helper: Nettoyer les caractères non supportés par Helvetica (emojis, symboles) ──
      const stripEmoji = (str) => {
        if (!str) return '';
        return (
          str
            /* eslint-disable no-misleading-character-class */
            .replace(
              /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu,
              '',
            )
            /* eslint-enable no-misleading-character-class */
            .replace(/[\u2700-\u27BF]/g, '')
            .replace(/[\u2190-\u21FF]/g, '->') // flèches
            .replace(/\u2014|\u2013/g, '-') // tirets longs
            .replace(/\u2018|\u2019/g, "'") // apostrophes courbes
            .replace(/\u201C|\u201D/g, '"') // guillemets courbes
            .replace(/\u2026/g, '...') // ellipse
            .replace(/\u00A0/g, ' ') // espace insécable
            .replace(/\s{2,}/g, ' ')
            .trim()
        );
      };

      // ── Sections & couleurs (ordre du workflow) ──
      const SECTIONS = {
        prep_locations: { label: 'Préparations Locations' },
        prep_prestations: { label: 'Préparations Prestations' },
        prep_ventes: { label: 'Préparations Ventes' },
        prep_installations: { label: 'Préparations Installations' },
        prep_tournees: { label: 'Préparations Tournées' },
        chargement: { label: 'Chargement' },
        depart: { label: 'Départ' },
        courses: { label: 'Courses' },
        retrait_client: { label: 'Retrait Client' },
        retour_client: { label: 'Retour Client' },
        installation: { label: 'Installation' },
        montage: { label: 'Montage' },
        demontage: { label: 'Démontage' },
        depot: { label: 'Dépôt' },
        evenements: { label: 'Autres Événements' },
        taches_prioritaires: { label: 'Tâches Prioritaires' },
        taches_secondaires: { label: 'Tâches Secondaires' },
        rdv: { label: 'RDV du jour' },
        manual: { label: 'Autres' },
      };

      // Libellés courts pour les badges de type dans les blocs d'affaire.
      const SECTION_BADGE_LABELS = {
        prep_locations: 'Prép. Locations',
        prep_prestations: 'Prép. Prestations',
        prep_ventes: 'Prép. Ventes',
        prep_installations: 'Prép. Installations',
        prep_tournees: 'Prép. Tournées',
        taches_prioritaires: 'Prioritaire',
        taches_secondaires: 'Secondaire',
        evenements: 'Événement',
        manual: 'Autre',
      };

      // Aliases de section (identiques au frontend)
      const SECTION_ALIASES = {
        enlevement: 'courses',
        retour: 'courses',
        recuperation: 'courses',
        retrait_client: 'courses',
        retour_client: 'courses',
      };
      const normalizeSection = (sec) => SECTION_ALIASES[sec] || sec;

      // Couleurs et labels des types de course
      const COURSE_TYPE_INFO = {
        livraison: { label: 'Livraison', color: '#10b981' },
        enlevement: { label: 'Enlevement', color: '#f59e0b' },
        retour: { label: 'Retour', color: '#8b5cf6' },
        recuperation: { label: 'Recuperation', color: '#ef4444' },
        retrait_client: { label: 'Retrait Client', color: '#f59e0b' },
        retour_client: { label: 'Retour Client', color: '#8b5cf6' },
      };

      const SECTION_COLORS = {
        rdv: [5, 150, 105],
        evenements: [100, 116, 139],
        prep_locations: [245, 158, 11],
        prep_prestations: [59, 130, 246],
        prep_ventes: [16, 185, 129],
        prep_installations: [139, 92, 246],
        prep_tournees: [236, 72, 153],
        chargement: [245, 158, 11],
        depart: [59, 130, 246],
        installation: [16, 185, 129],
        montage: [8, 145, 178],
        demontage: [220, 38, 38],
        depot: [99, 102, 241],
        taches_prioritaires: [239, 68, 68],
        taches_secondaires: [245, 158, 11],
        courses: [139, 92, 246],
        retrait_client: [245, 158, 11],
        retour_client: [139, 92, 246],
        manual: [100, 116, 139],
      };

      const AFFAIRE_TYPE_MAP = {
        Prestation: 'prep_prestations',
        Location: 'prep_locations',
        Vente: 'prep_ventes',
        Installation: 'prep_installations',
        Tournée: 'prep_tournees',
      };

      const EVENT_TYPE_MAP = {
        preparation: 'prep_locations',
        livraison: 'taches_prioritaires',
        enlevement: 'taches_prioritaires',
        depart: 'taches_prioritaires',
        retour: 'taches_secondaires',
        recuperation: 'taches_secondaires',
        montage: 'montage',
        demontage: 'demontage',
      };

      const EVENT_TYPE_LABELS = {
        preparation: 'Préparation',
        enlevement: 'Enlèvement',
        livraison: 'Livraison',
        depart: 'Départ',
        retour: 'Retour',
        recuperation: 'Récupération',
        montage: 'Montage',
        demontage: 'Démontage',
      };

      const drawCheckbox = (x, y, checked = false, size = 10) => {
        doc.save();
        doc.rect(x, y, size, size).strokeColor('#333333').lineWidth(0.8).stroke();
        if (checked) {
          // Coche à l'intérieur
          doc
            .moveTo(x + 2, y + size / 2)
            .lineTo(x + size / 2 - 0.5, y + size - 2.5)
            .lineTo(x + size - 1.5, y + 2)
            .strokeColor('#333333')
            .lineWidth(1.2)
            .stroke();
        }
        doc.restore();
      };

      // ── Sections qui sont "affaire only" (le label est redondant dans le titre des tâches) ──
      const AFFAIRE_ONLY_SECTIONS = new Set([
        'prep_locations',
        'prep_prestations',
        'prep_ventes',
        'prep_installations',
        'chargement',
        'depart',
        'enlevement',
        'retour',
        'recuperation',
        'installation',
        'montage',
        'demontage',
      ]);

      // Nettoyer le titre d'une tâche pour le PDF (supprimer doublons avec section/affaire)
      const cleanTaskTitle = (task, sectionKey) => {
        // Priorité : titre édité par l'utilisateur > titre Google
        let title = stripEmoji(task.title || '-');
        const googleTitle = task.google_event_title || '';
        // Extraire le N° d'affaire depuis le champ OU depuis le titre/google_event_title
        const affNum =
          task.affaire_num ||
          ((task.title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
            .toUpperCase()
            .replace(/\s+/g, '') ||
          ((task.google_event_title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
            .toUpperCase()
            .replace(/\s+/g, '') ||
          '';

        // 1. Retirer le suffixe " - eventSummary" (tâches Google: "Label - Summary")
        if (googleTitle) {
          const dashIdx = title.indexOf(' - ');
          if (dashIdx >= 0) {
            const suffix = title.slice(dashIdx + 3).trim();
            if (suffix.toLowerCase() === stripEmoji(googleTitle).trim().toLowerCase()) {
              title = title.slice(0, dashIdx).trim();
            }
          }
        }
        // 2. Retirer le label de section (redondant avec le bandeau)
        if (AFFAIRE_ONLY_SECTIONS.has(sectionKey)) {
          title = title
            .replace(
              /^(Preparation|Préparation|Chargement|Depart|Départ|Enlevement|Enlèvement|Retrait Client|Retour Client|Retour|Recuperation|Récupération|Installation|Livraison|Montage|Demontage|Démontage|Dépôt|Depot)\s*[—–\-:]?\s*/i,
              '',
            )
            .trim();
          // Si vide, utiliser le google_event_title ou les notes
          if (!title) {
            title = stripEmoji(googleTitle) || task.notes || '-';
          }
        }
        // Aussi retirer le label de section pour les courses (Livraison, Récupération, etc.)
        title = title
          .replace(
            /^(Livraison|R[eé]cup[eé]ration|Enl[eè]vement|Retrait Client|Retour Client|Retour)\s*[—–\-:]?\s*/i,
            '',
          )
          .trim();
        if (!title) {
          title = stripEmoji(googleTitle) || task.notes || '-';
        }
        // 3. Retirer le N° d'affaire du titre (déjà affiché en badge)
        //    Pattern souple : "AF30875", "AF 30875", "af 30 875", etc.
        const stripAfNum = (text) => {
          if (!text || !affNum) return text;
          const digits = affNum.replace(/^AF/i, '');
          const flexDigits = digits.split('').join('\\s*');
          const pattern = new RegExp('\\bAF\\s*' + flexDigits + '\\b', 'gi');
          return text
            .replace(pattern, '')
            .replace(/\s*[—–-]\s*(?=[—–-]|$)/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        };
        title = stripAfNum(title);
        // 4. Enrichir avec client/titre de l'affaire si titre trop générique
        const linkedAffaire = affNum ? affaireByNum.get(affNum.toUpperCase()) : null;
        // 4. Enrichir avec client/titre de l'affaire SEULEMENT si titre vide/générique
        if (!title || /^(Location|Prestation|Vente|Installation|Livraison)\s*$/i.test(title)) {
          if (linkedAffaire) {
            title = stripEmoji(
              stripAfNum(
                linkedAffaire.client ||
                  linkedAffaire.titre ||
                  linkedAffaire.event_name ||
                  title ||
                  '-',
              ),
            );
          }
        }
        // Auto-majuscule
        if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
        return title || '-';
      };

      // ── Regrouper tous les items par section ──
      const grouped = {};
      Object.keys(SECTIONS).forEach((k) => {
        grouped[k] = [];
      });

      // Tasks (normaliser les sections courses)
      tasks.forEach((t) => {
        const sec = normalizeSection(t.section || 'manual');
        if (!grouped[sec]) grouped[sec] = [];
        grouped[sec].push({ type: 'task', data: t });
      });

      // Affaires → dans leur section opérationnelle + dans RDV si titre contient "rdv"
      affaires.forEach((a) => {
        const sec = AFFAIRE_TYPE_MAP[a.type] || 'manual';
        if (!grouped[sec]) grouped[sec] = [];
        grouped[sec].push({ type: 'affaire', data: a });
        // Dupliquer dans RDV si le titre contient "rdv"
        if (a.titre && /rdv/i.test(a.titre)) {
          grouped.rdv.push({ type: 'affaire', data: a });
        }
      });

      // Display events (exclure les terminés, normaliser sections)
      const linkedEventIds = new Set(
        tasks.filter((t) => t.display_event_id).map((t) => t.display_event_id),
      );
      displayEvts
        .filter((ev) => !linkedEventIds.has(ev.id) && ev.status !== 'done')
        .forEach((ev) => {
          let sec = EVENT_TYPE_MAP[ev.type] || 'manual';
          if (ev.type === 'preparation') {
            if (ev.category === 'prestation') sec = 'prep_prestations';
            else if (ev.category === 'vente') sec = 'prep_ventes';
            else if (ev.category === 'installation') sec = 'prep_installations';
            else sec = 'prep_locations';
          }
          sec = normalizeSection(sec);
          if (!grouped[sec]) grouped[sec] = [];
          grouped[sec].push({ type: 'event', data: ev });
        });

      // Google Calendar events
      (gcalEvents || []).forEach((ev) => {
        grouped.rdv.push({ type: 'gcal', data: ev });
      });

      // Dédupliquer : retirer les tâches dont l'affaire est déjà affichée dans la même section
      const extractAFNum = (str) => {
        const m = (str || '').match(/\bAF\s*\d{4,}/i);
        return m ? m[0].toUpperCase().replace(/\s+/g, '') : '';
      };
      Object.keys(grouped).forEach((sec) => {
        const items = grouped[sec];
        const affaireNums = new Set(
          items
            .filter((i) => i.type === 'affaire')
            .map((i) => (i.data.numero_affaire || '').toUpperCase())
            .filter(Boolean),
        );
        if (affaireNums.size === 0) return;
        grouped[sec] = items.filter((i) => {
          if (i.type !== 'task') return true;
          const t = i.data;
          const taskAffNum =
            (t.affaire_num || '').toUpperCase() ||
            extractAFNum(t.title) ||
            extractAFNum(t.google_event_title);
          return !(taskAffNum && affaireNums.has(taskAffNum));
        });
      });

      // ── Ordre des sections, puis celles que SECTIONS ne connaît pas encore ──
      const sectionOrder = [
        ...Object.keys(SECTIONS),
        ...Object.keys(grouped).filter((sec) => !(sec in SECTIONS)),
      ];

      // ── Groupes du PDF journalier : blocs par affaire, sinon par section ──
      const dailyGroups = buildDailyPdfGroups({
        grouped,
        sectionOrder,
        sections: SECTIONS,
        sectionColors: SECTION_COLORS,
      });

      // Compter le total
      let totalItems = 0;
      Object.values(grouped).forEach((arr) => {
        totalItems += arr.length;
      });

      // ── Date en français ──
      const formatDateFr = (dateValue) =>
        new Date(dateValue + 'T00:00:00').toLocaleDateString('fr-FR', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        });
      const dateFrStart = formatDateFr(startDate);
      const dateFrEnd = formatDateFr(endDate);
      const isDateRange = startDate !== endDate;
      const dateFr = isDateRange ? `du ${dateFrStart} au ${dateFrEnd}` : dateFrStart;
      const pageOrientation = orientation === 'landscape' && isDateRange ? 'landscape' : 'portrait';

      // ── Générer le PDF (tout sur 1 page) ──
      // QR code pré-généré (async) avant d'ouvrir le pipe : permet d'embarquer
      // le PNG directement dans le header sans attente côté stream.
      const qrBuffer = await generateTasksDayQrBuffer(startDate);

      const doc = new PDFDocument({
        size: 'A4',
        layout: pageOrientation,
        margins: { top: 25, bottom: 20, left: 25, right: 25 },
        info: {
          Title: `${isDateRange ? 'Fiche de la semaine' : 'Fiche du jour'} - ${dateFr}`,
          Author: 'eM@g',
          Subject: 'Planification journalière',
        },
      });

      const filename = safeContentDispositionName(
        isDateRange ? `fiche-${startDate}-${endDate}.pdf` : `fiche-${startDate}.pdf`,
        'fiche.pdf',
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      doc.pipe(res);

      const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const leftX = doc.page.margins.left;
      const pageH = doc.page.height - doc.page.margins.top - doc.page.margins.bottom;

      if (isDateRange && pageOrientation === 'landscape') {
        const weeklyDates = Array.from({ length: 5 }, (_, index) => {
          const day = new Date(`${startDate}T00:00:00`);
          day.setDate(day.getDate() + index);
          return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        });
        const columns = weeklyDates.map((day) => ({ day, rows: [] }));
        const columnByDate = new Map(columns.map((column) => [column.day, column]));

        sectionOrder.forEach((sectionKey) => {
          const items = grouped[sectionKey] || [];
          items.forEach((item) => {
            const data = item.data;
            const itemDate =
              item.type === 'gcal'
                ? String(data.start || '').slice(0, 10)
                : String(data.date || '').slice(0, 10);
            const column = columnByDate.get(itemDate);
            if (!column) return;

            const isTask = item.type === 'task';
            const title = stripEmoji(
              isTask
                ? cleanTaskTitle(data, sectionKey)
                : item.type === 'gcal'
                  ? data.summary || 'RDV'
                  : data.comment ||
                    EVENT_TYPE_LABELS[data.type] ||
                    SECTIONS[sectionKey]?.label ||
                    'Événement',
            );
            const affaireNumber = isTask
              ? data.affaire_num || data.affaireNum || ''
              : item.type === 'gcal'
                ? data.affaire || ''
                : data.affaire_id || '';
            const linkedAffaire = affaireNumber
              ? affaireByNum.get(String(affaireNumber).toUpperCase())
              : null;
            const clientName = stripEmoji(
              isTask
                ? data.client_name || data.event_client || linkedAffaire?.client || ''
                : item.type === 'gcal'
                  ? data.location || ''
                  : data.client || '',
            );
            const titleLower = title.toLowerCase();
            const visibleClient =
              clientName &&
              !titleLower.includes(clientName.toLowerCase()) &&
              !clientName.toLowerCase().includes(titleLower)
                ? clientName
                : '';
            const time = isTask
              ? data.time || (data.all_day === 1 ? 'Journée' : data.period) || ''
              : item.type === 'gcal'
                ? String(data.start || '').includes('T')
                  ? String(data.start).slice(11, 16)
                  : 'Journée'
                : data.time || data.period || '';
            column.rows.push({
              title: title || '-',
              clientName: visibleClient,
              sectionLabel: SECTIONS[sectionKey]?.label || 'Tâche',
              time,
              isTask,
              done: isTask && data.status === 'done',
              sectionColor: SECTION_COLORS[sectionKey] || [100, 116, 139],
              // Sert au regroupement des taches d'une meme affaire dans le jour.
              affaireNumber: isTask
                ? String(data.affaire_num || data.affaireNum || '')
                    .trim()
                    .toUpperCase()
                : '',
              workflowRank: isTask ? getPdfWorkflowRank(data.section, data.title) : 999,
              sortTime: isTask ? pdfTimeSortKey(data) : String(time || '99:99'),
            });
          });
        });

        // Regrouper les tâches d'une même affaire dans chaque jour : les lignes
        // du bloc se suivent et une accolade les relie a gauche.
        columns.forEach((column) => {
          const countByAffaire = new Map();
          column.rows.forEach((row) => {
            if (!row.affaireNumber) return;
            countByAffaire.set(row.affaireNumber, (countByAffaire.get(row.affaireNumber) || 0) + 1);
          });
          const multi = new Set(
            [...countByAffaire.entries()].filter(([, count]) => count >= 2).map(([num]) => num),
          );
          if (multi.size === 0) return;

          const out = [];
          const done = new Set();
          column.rows.forEach((row) => {
            const num = row.affaireNumber;
            if (!num || !multi.has(num)) {
              out.push(row);
              return;
            }
            if (done.has(num)) return;
            done.add(num);
            const block = sortWeeklyAffaireRows(
              column.rows.filter((it) => it.affaireNumber === num),
            );
            block.forEach((it, index) => {
              out.push({
                ...it,
                groupAffaire: num,
                groupFirst: index === 0,
                groupLast: index === block.length - 1,
              });
            });
          });
          column.rows = out;
        });

        const getRowLayouts = (scale, innerWidth) =>
          columns.map((column) => {
            const rows = column.rows.map((row) => {
              const titleFontSize = 8.5 * scale;
              const metaFontSize = 6.5 * scale;
              const padding = 5 * scale;
              const textWidth = Math.max(10, innerWidth - (row.isTask ? 9 * scale : 0));
              doc.font('Helvetica').fontSize(titleFontSize);
              const titleHeight = Math.max(
                titleFontSize + 1,
                doc.heightOfString(row.title, { width: textWidth, lineGap: 0 }),
              );
              const meta = [row.sectionLabel, row.time].filter(Boolean).join(' · ');
              doc.font('Helvetica-Bold').fontSize(metaFontSize);
              const metaWidth = doc.widthOfString(meta);
              const fittedMetaFontSize =
                metaWidth > textWidth ? (metaFontSize * textWidth) / metaWidth : metaFontSize;
              let clientFontSize = 0;
              if (row.clientName) {
                const baseClientFontSize = 7.25 * scale;
                doc.font('Helvetica-Oblique').fontSize(baseClientFontSize);
                const clientWidth = doc.widthOfString(row.clientName);
                clientFontSize =
                  clientWidth > textWidth
                    ? (baseClientFontSize * textWidth * 0.97) / clientWidth
                    : baseClientFontSize;
              }
              const clientHeight = row.clientName ? clientFontSize + 2 * scale : 0;
              const metaHeight = meta ? fittedMetaFontSize + 3 * scale : 0;
              return {
                ...row,
                meta,
                titleFontSize,
                titleHeight,
                metaFontSize: fittedMetaFontSize,
                metaHeight,
                clientFontSize,
                clientHeight,
                textWidth,
                padding,
                height: padding * 2 + metaHeight + titleHeight + clientHeight + 2 * scale,
              };
            });
            return { ...column, rows, height: rows.reduce((sum, row) => sum + row.height, 0) };
          });

        const titleY = doc.page.margins.top;
        doc
          .font('Helvetica-Bold')
          .fontSize(16)
          .fillColor('#111111')
          .text('Tâches de la semaine', leftX, titleY, { width: pageW, align: 'center' });
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('#555555')
          .text(dateFr, leftX, titleY + 20, { width: pageW, align: 'center' });

        const tableHeaderY = titleY + 39;
        const columnHeaderHeight = 24;
        const bodyTop = tableHeaderY + columnHeaderHeight;
        const bodyBottom = doc.page.height - doc.page.margins.bottom;
        const bodyHeight = bodyBottom - bodyTop;
        const columnWidth = pageW / 5;
        const cellPaddingX = 5;
        const innerWidth = columnWidth - cellPaddingX * 2;
        let scale = 1;
        let rowLayouts = getRowLayouts(scale, innerWidth);
        const tallestColumn = () => Math.max(...rowLayouts.map((column) => column.height), 0);
        for (let attempt = 0; tallestColumn() > bodyHeight && attempt < 8; attempt += 1) {
          scale *= Math.max(0.45, (bodyHeight / tallestColumn()) * 0.96);
          rowLayouts = getRowLayouts(scale, innerWidth);
        }

        rowLayouts.forEach((column, columnIndex) => {
          const x = leftX + columnIndex * columnWidth;
          const dayDate = new Date(`${column.day}T00:00:00`);
          const dayLabel = dayDate.toLocaleDateString('fr-FR', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          });
          doc
            .rect(x, tableHeaderY, columnWidth, columnHeaderHeight)
            .fillAndStroke('#e8edf3', '#aeb8c4');
          doc
            .font('Helvetica-Bold')
            .fontSize(8.5)
            .fillColor('#202833')
            .text(dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1), x + 4, tableHeaderY + 7, {
              width: columnWidth - 8,
              align: 'center',
              lineBreak: false,
            });
          doc
            .rect(x, bodyTop, columnWidth, bodyHeight)
            .strokeColor('#aeb8c4')
            .lineWidth(0.6)
            .stroke();

          if (column.rows.length === 0) {
            doc
              .font('Helvetica-Oblique')
              .fontSize(7)
              .fillColor('#888888')
              .text('Aucune tâche', x + 4, bodyTop + 10, {
                width: columnWidth - 8,
                align: 'center',
                lineBreak: false,
              });
            return;
          }

          let rowY = bodyTop + 2;
          column.rows.forEach((row, rowIndex) => {
            const sectionHex = `#${row.sectionColor
              .map((component) => component.toString(16).padStart(2, '0'))
              .join('')}`;
            const groupIndent = row.groupAffaire ? 4 * scale : 0;
            const contentX = x + cellPaddingX + groupIndent;
            // Accolade : plusieurs taches de la meme affaire ce jour-la.
            if (row.groupAffaire) {
              const barX = x + 1.5;
              const barTop = rowY + (row.groupFirst ? row.height / 2 : 0);
              const barBottom = rowY + (row.groupLast ? row.height / 2 : row.height);
              // Un seul gris : le bloc peut melanger deux sections.
              doc
                .moveTo(barX, barTop)
                .lineTo(barX, barBottom)
                .lineWidth(1)
                .strokeColor('#7c8794')
                .stroke();
              doc.strokeColor('#000000');
            }
            if (rowIndex % 2 === 0) {
              doc
                .rect(x + 1, rowY, columnWidth - 2, row.height)
                .fillColor('#f8f9fa')
                .fill();
            }
            if (row.isTask) {
              drawCheckbox(contentX, rowY + row.padding, row.done, Math.max(5, 6 * scale));
            }
            const textX = row.isTask ? contentX + 9 * scale : contentX;
            let textY = rowY + row.padding;
            doc
              .font('Helvetica-Bold')
              .fontSize(row.metaFontSize)
              .fillColor(sectionHex)
              .text(row.meta, textX, textY, { width: row.textWidth, lineBreak: false });
            textY += row.metaHeight;
            doc
              .font(row.done ? 'Helvetica-Oblique' : 'Helvetica-Bold')
              .fontSize(row.titleFontSize)
              .fillColor(row.done ? '#777777' : '#1f2937')
              .text(row.title, textX, textY, { width: row.textWidth, height: row.titleHeight });
            textY += row.titleHeight;
            if (row.clientName) {
              doc
                .font('Helvetica-Oblique')
                .fontSize(row.clientFontSize)
                .fillColor('#606b78')
                .text(row.clientName, textX, textY, {
                  width: row.textWidth,
                  lineBreak: false,
                });
            }
            rowY += row.height;
          });
        });

        doc.end();
        return;
      }

      // ── Calcul dynamique pour tenir en 1 page ──
      const totalSections = dailyGroups.length;
      const FREE_LINES = Math.max(2, Math.min(5, 6 - Math.floor(totalItems / 12)));
      // HEADER_H inclut titre + date + total + QR code (60x60) + caption + marges.
      const HEADER_H = 78;
      const FOOTER_H = 12;
      const BANNER_H = 15;
      const SECTION_GAP = 2;
      const FREE_LINE_H = 16;
      const sectionOverhead = totalSections * (BANNER_H + SECTION_GAP);
      const notesH = BANNER_H + FREE_LINES * FREE_LINE_H + 6;
      const availableForItems = pageH - HEADER_H - FOOTER_H - sectionOverhead - notesH - 8;
      const rowH = Math.max(
        12,
        Math.min(18, Math.floor(availableForItems / Math.max(totalItems, 1))),
      );
      const fs = rowH <= 12 ? 9 : rowH <= 14 ? 10.5 : 11;
      const fsSmall = fs - 1;
      const cbSize = Math.min(8, rowH - 3);

      // ── Badge helper ──
      const drawBadge = (text, x, y, color = '#f59e0b') => {
        if (!text) return 0;
        doc.save();
        const bfs = Math.max(5, fs - 1);
        doc.font('Helvetica-Bold').fontSize(bfs);
        const tw = doc.widthOfString(text);
        const bw = tw + 6;
        const bh = bfs + 4;
        const by = y + Math.max(0, (rowH - bh) / 2);
        doc.roundedRect(x, by, bw, bh, 2).fillColor(color).fill();
        doc.fillColor('#ffffff').text(text, x + 3, by + 1.5, { width: tw + 2, lineBreak: false });
        doc.restore();
        return bw + 3;
      };

      // Couleur badge selon section
      const getBadgeColor = (sectionKey) => {
        if (sectionKey.includes('location')) return '#d97706';
        if (sectionKey.includes('prestation')) return '#2563eb';
        if (sectionKey.includes('vente')) return '#7c3aed';
        if (sectionKey.includes('installation')) return '#059669';
        if (sectionKey === 'chargement') return '#d97706';
        if (sectionKey === 'depart') return '#2563eb';
        if (sectionKey === 'enlevement' || sectionKey === 'recuperation') return '#059669';
        if (sectionKey === 'retour') return '#7c3aed';
        return '#6b7280';
      };

      // ── EN-TÊTE (compact) ──
      const headerStartY = doc.y;

      // QR code en haut à droite (renvoie vers /#/mobile/tasks?date=...)
      const QR_SIZE = 60;
      const qrX = leftX + pageW - QR_SIZE;
      const qrY = headerStartY;
      if (qrBuffer) {
        try {
          doc.image(qrBuffer, qrX, qrY, { width: QR_SIZE, height: QR_SIZE });
          doc
            .fontSize(5.5)
            .fillColor('#666666')
            .text('Scanner pour cocher', qrX, qrY + QR_SIZE + 1, {
              width: QR_SIZE,
              align: 'center',
              lineBreak: false,
            });
          doc.fillColor('#000000');
        } catch (e) {
          logger.warn(`[tasks-pdf] QR draw failed: ${e?.message || e}`);
        }
      }

      // Réinitialiser le curseur après le QR (doc.image le déplace).
      // Centrer titre/date/éléments dans la zone gauche (hors QR).
      const titleAreaW = pageW - QR_SIZE - 8;
      doc.x = leftX;
      doc.y = headerStartY;
      doc
        .fontSize(16)
        .font('Helvetica-Bold')
        .text(isDateRange ? 'Fiche de la semaine' : 'Fiche du jour', leftX, headerStartY, {
          width: titleAreaW,
          align: 'center',
        });
      doc.moveDown(0.15);
      doc
        .fontSize(10)
        .font('Helvetica')
        .text(dateFr.charAt(0).toUpperCase() + dateFr.slice(1), leftX, doc.y, {
          width: titleAreaW,
          align: 'center',
        });
      doc.moveDown(0.1);
      doc
        .fontSize(7)
        .fillColor('#999999')
        .text(`${totalItems} élément${totalItems > 1 ? 's' : ''}`, leftX, doc.y, {
          width: titleAreaW,
          align: 'center',
        });
      doc.fillColor('#000000');
      // S'assurer que la barre de séparation passe sous le QR code.
      const qrBottom = qrY + QR_SIZE + 8;
      if (doc.y < qrBottom) doc.y = qrBottom;
      doc.moveDown(0.3);
      doc
        .moveTo(leftX, doc.y)
        .lineTo(leftX + pageW, doc.y)
        .strokeColor('#cccccc')
        .lineWidth(0.5)
        .stroke();
      doc.moveDown(0.3);

      // ── GROUPES (affaires puis sections) ──
      dailyGroups.forEach((group) => {
        const key = group.key;
        const info = { label: group.label };
        const items = group.items;
        const isAffaireGroup = group.kind === 'affaire';
        const color = group.color || SECTION_COLORS[key] || [100, 100, 100];
        const hexColor = `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
        const badgeColor = getBadgeColor(key);

        // Bandeau de section (compact)
        const bannerY = doc.y;
        doc.rect(leftX, bannerY, pageW, BANNER_H).fillColor(hexColor).fill();
        doc
          .fontSize(fs + 1)
          .font('Helvetica-Bold')
          .fillColor('#ffffff')
          .text(`${info.label} (${items.length})`, leftX + 6, bannerY + 3, { width: pageW - 12 });
        doc.fillColor('#000000');
        doc.y = bannerY + BANNER_H + 1;

        items.forEach((item, i) => {
          if (item.type === 'task') {
            const t = item.data;
            const taskSection = normalizeSection(t.section || 'manual');
            let titleStr = cleanTaskTitle(t, taskSection);
            // Extraire le N° d'affaire depuis le champ OU depuis le titre/google_event_title
            const affNum =
              t.affaire_num ||
              ((t.title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
                .toUpperCase()
                .replace(/\s+/g, '') ||
              ((t.google_event_title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
                .toUpperCase()
                .replace(/\s+/g, '') ||
              '';
            const linkedAffaire = affNum ? affaireByNum.get(affNum.toUpperCase()) : null;
            const taskBadgeColor = getBadgeColor(taskSection);

            // Extraction du type de course (3 sources: section -> eventType -> regex titre)
            let courseType = null;
            if (taskSection === 'courses') {
              const SECTION_COURSE = {
                enlevement: 'enlevement',
                retour: 'retour',
                recuperation: 'recuperation',
                retrait_client: 'retrait_client',
                retour_client: 'retour_client',
              };
              const EVENT_COURSE = {
                livraison: 'livraison',
                enlevement: 'enlevement',
                retour: 'retour',
                recuperation: 'recuperation',
                retrait_client: 'retrait_client',
                retour_client: 'retour_client',
              };
              if (SECTION_COURSE[t.section]) courseType = SECTION_COURSE[t.section];
              else if (t.event_type && EVENT_COURSE[t.event_type])
                courseType = EVENT_COURSE[t.event_type];
              else {
                const cm = (t.title || '').match(
                  /^[^a-zA-Z]*(Livraison|R[eé]cup[eé]ration|Enl[eè]vement|Retrait Client|Retour Client|Retour)\b/i,
                );
                if (cm) {
                  const raw = cm[1]
                    .toLowerCase()
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '');
                  courseType =
                    {
                      livraison: 'livraison',
                      recuperation: 'recuperation',
                      enlevement: 'enlevement',
                      retour: 'retour',
                      'retrait client': 'retrait_client',
                      'retour client': 'retour_client',
                    }[raw] || null;
                }
              }
              // Retirer le type du titre (redondant avec badge)
              if (courseType) {
                titleStr =
                  titleStr
                    .replace(
                      /^(Livraison|R[eé]cup(?:[eé]ration)?|Enl[eè]v(?:ement)?|Retrait Client|Retour Client|Retour)\s*[—–\-:]?\s*/i,
                      '',
                    )
                    .trim() ||
                  stripEmoji(t.google_event_title) ||
                  t.notes ||
                  '-';
              }
            }

            // Client et lieu
            const displayClient = stripEmoji(
              t.client_name || t.event_client || (linkedAffaire ? linkedAffaire.client : '') || '',
            );
            const displayLocation = stripEmoji(
              t.event_location ||
                (linkedAffaire ? (linkedAffaire.adresse_livraison || '').split('\n')[0] : '') ||
                '',
            );

            // Horaires (ou période AM/PM/Journée si pas d'heure)
            const isAllDay = t.all_day === 1 || t.all_day === true;
            const rawTime = t.time || (isAllDay ? 'Journée' : t.period) || '';
            const timeStr = String(rawTime)
              .split(/\s*(?:>|→|-)\s*/)[0]
              .trim();

            // Multi-affectations ou personne unique
            const multiAssign = assignmentsByEntity.get(`task:${t.id}`) || [];
            const personStr =
              multiAssign.length > 0
                ? multiAssign
                    .map((a) =>
                      `${a.first_name || ''} ${a.last_name ? a.last_name.charAt(0) + '.' : ''}`.trim(),
                    )
                    .join(', ')
                : t.person_first_name || t.person_last_name
                  ? `${t.person_first_name || ''} ${t.person_last_name ? t.person_last_name.charAt(0) + '.' : ''}`.trim()
                  : '';
            const personCount = multiAssign.length || (t.person_first_name ? 1 : 0);
            // Largeur dynamique pour multi-affectations (eviter le clipping).
            const personColW = personCount >= 4 ? 130 : personCount >= 2 ? 100 : personStr ? 70 : 0;
            // "Journée" demande un peu plus de place que "AM"/"PM".
            const timeColW = timeStr ? (isAllDay ? 56 : 42) : 0;

            // Détection doublons client/lieu vs titre (éviter affichage double pour les courses)
            const titleLower = titleStr.toLowerCase();
            const clientLower = displayClient ? displayClient.toLowerCase() : '';
            const locationLower = displayLocation ? displayLocation.toLowerCase() : '';
            const clientAlreadyInTitle =
              displayClient &&
              (titleLower.includes(clientLower) || clientLower.includes(titleLower));
            const locationAlreadyInTitle =
              displayLocation &&
              (titleLower.includes(locationLower) || locationLower.includes(titleLower));
            const showClient = displayClient && !clientAlreadyInTitle;
            const showLocation = !showClient && displayLocation && !locationAlreadyInTitle;

            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Accolade : plusieurs tâches de la même affaire le même jour.
            const groupIndent = item.groupAffaire ? 6 : 0;
            if (item.groupAffaire) {
              const barX = leftX + 1.5;
              // Segments jointifs : l'accolade reste continue sur le bloc.
              const barTop = rowY + (item.groupFirst ? rowH / 2 : 0);
              const barBottom = rowY + (item.groupLast ? rowH / 2 : rowH);
              doc
                .moveTo(barX, barTop)
                .lineTo(barX, barBottom)
                .lineWidth(1.2)
                .strokeColor(taskBadgeColor)
                .stroke();
              doc.strokeColor('#000000');
            }
            // Case à cocher
            const cbX = leftX + 3 + groupIndent;
            const cbY = rowY + Math.max(1, (rowH - cbSize) / 2);
            drawCheckbox(cbX, cbY, t.status === 'done', cbSize);
            // Badge N° affaire (directement après la checkbox)
            let titleX = leftX + cbSize + 8 + groupIndent;
            if (isDateRange) {
              const taskDay = new Date(`${t.date}T00:00:00`)
                .toLocaleDateString('fr-FR', {
                  weekday: 'short',
                  day: '2-digit',
                  month: '2-digit',
                })
                .replace(/\./g, '');
              const dayBadgeW = drawBadge(taskDay, titleX, rowY, '#6b7280');
              titleX += dayBadgeW;
            }
            if (affNum) {
              const badgeW = drawBadge(affNum, titleX, rowY, taskBadgeColor);
              titleX += badgeW;
            }
            if (isAffaireGroup) {
              const typeLabel =
                SECTION_BADGE_LABELS[taskSection] || SECTIONS[taskSection]?.label || taskSection;
              const typeBadgeW = drawBadge(typeLabel, titleX, rowY, taskBadgeColor);
              titleX += typeBadgeW;
            }
            // Badge type de course
            if (courseType && COURSE_TYPE_INFO[courseType]) {
              const ct = COURSE_TYPE_INFO[courseType];
              const badgeW = drawBadge(ct.label, titleX, rowY, ct.color);
              titleX += badgeW;
            }
            const clientBaseFs = fsSmall;
            const clientTextWidth = showClient
              ? doc.widthOfString(displayClient, {
                  font: 'Helvetica-Oblique',
                  fontSize: clientBaseFs,
                })
              : 0;
            const maxClientColW = Math.max(0, leftX + pageW - titleX - timeColW - personColW - 65);
            const clientColW = showClient ? Math.min(clientTextWidth + 8, maxClientColW) : 0;
            const clientFontSize =
              showClient && clientTextWidth + 8 > clientColW
                ? Math.max(5, clientBaseFs * ((clientColW - 8) / Math.max(clientTextWidth, 1)))
                : clientBaseFs;
            // Titre
            const rightInfoW =
              timeColW + (showClient ? clientColW : showLocation ? 55 : 0) + personColW + 8;
            const titleW = leftX + pageW - titleX - rightInfoW;
            if (t.status === 'done') {
              doc.font('Helvetica-Oblique').fontSize(fs).fillColor('#999999');
            } else {
              doc.font('Helvetica').fontSize(fs).fillColor('#111111');
            }
            doc.text(titleStr, titleX, rowY + 2, { width: Math.max(titleW, 40), lineBreak: false });
            if (t.status === 'done') {
              const tw = doc.widthOfString(titleStr, { width: titleW });
              doc
                .moveTo(titleX, rowY + rowH / 2)
                .lineTo(titleX + Math.min(tw, titleW), rowY + rowH / 2)
                .strokeColor('#999999')
                .lineWidth(0.4)
                .stroke();
            }
            // Notes (en italique après le titre) — seulement si différent du titre affiché
            const notesText = String(t.notes || '')
              .replace(/\s*\[report(?:e|ée)(?:\s+depuis\s+\d{4}-\d{2}-\d{2})?\]/gi, '')
              .trim();
            const notesLower = notesText.toLowerCase();
            if (
              notesText &&
              notesLower !== titleLower &&
              !titleLower.includes(notesLower) &&
              !notesLower.includes(titleLower)
            ) {
              const titleUsedW = doc.widthOfString(titleStr);
              const notesX = titleX + Math.min(titleUsedW, titleW) + 4;
              const notesW = leftX + pageW - notesX - rightInfoW;
              if (notesW > 20) {
                doc
                  .font('Helvetica-Oblique')
                  .fontSize(Math.max(5, fs - 1))
                  .fillColor('#777777')
                  .text(notesText, notesX, rowY + 2, { width: notesW, lineBreak: false });
              }
            }
            // Largeur dynamique de la colonne PERSONNES (multi-affectations).
            // Police plus petite quand plusieurs personnes pour eviter le clipping.
            const personFs =
              personCount >= 3
                ? Math.max(5, fsSmall - 1.5)
                : personCount >= 2
                  ? fsSmall - 0.5
                  : fsSmall;

            // Horaires (colonne la plus à droite)
            let rightX = leftX + pageW;
            if (timeStr) {
              rightX -= timeColW;
              doc
                .font('Helvetica-Bold')
                .fontSize(fsSmall)
                .fillColor('#444444')
                .text(timeStr, rightX, rowY + 2, { width: timeColW - 2, lineBreak: false });
            }
            // Personnel juste avant la colonne heure/période
            if (personStr) {
              rightX -= personColW;
              doc
                .font('Helvetica')
                .fontSize(personFs)
                .fillColor('#555555')
                .text(personStr, rightX, rowY + 2, {
                  width: personColW - 2,
                  height: rowH - 2,
                  lineBreak: false,
                  ellipsis: true,
                });
            }
            // Client/Lieu ensuite (plus à gauche)
            if (showClient) {
              rightX -= clientColW;
              doc
                .font('Helvetica-Oblique')
                .fontSize(clientFontSize)
                .fillColor('#888888')
                .text(displayClient, rightX, rowY + 2, {
                  width: clientColW,
                  lineBreak: false,
                });
            } else if (showLocation) {
              rightX -= 55;
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#888888')
                .text(displayLocation.slice(0, 16), rightX, rowY + 2, {
                  width: 53,
                  lineBreak: false,
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          } else if (item.type === 'affaire' || item.type === 'affaire-rdv') {
            const a = item.data;
            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Badge N° affaire
            let contentX = leftX + 4;
            if (a.numero_affaire) {
              const badgeW = drawBadge(a.numero_affaire, contentX, rowY, badgeColor);
              contentX += badgeW;
            }
            // Détail
            const detail = `${a.type || ''} - ${a.client || 'Sans client'}${a.adresse_livraison ? ' - ' + a.adresse_livraison.split('\n')[0].slice(0, 35) : ''}`;
            const affAssign = assignmentsByEntity.get(`affaire:${a.id}`) || [];
            const affPersonStr =
              affAssign.length > 0
                ? affAssign
                    .map((as) =>
                      `${as.first_name || ''} ${as.last_name ? as.last_name.charAt(0) + '.' : ''}`.trim(),
                    )
                    .join(', ')
                : (a.interlocuteur || '').slice(0, 18);
            doc
              .font('Helvetica')
              .fontSize(fs)
              .fillColor('#111111')
              .text(stripEmoji(detail), contentX, rowY + 2, {
                width: leftX + pageW - contentX - 60,
                lineBreak: false,
              });
            if (affPersonStr) {
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#555555')
                .text(affPersonStr, leftX + pageW - 55, rowY + 2, {
                  width: 52,
                  lineBreak: false,
                  align: 'right',
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          } else if (item.type === 'event') {
            const ev = item.data;
            const typeLabel = EVENT_TYPE_LABELS[ev.type] || ev.type || 'Evenement';
            const isRedundant = AFFAIRE_ONLY_SECTIONS.has(key);
            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Badge affaire_id si présent
            let contentX = leftX + 4;
            if (ev.affaire_id) {
              const badgeW = drawBadge(ev.affaire_id, contentX, rowY, badgeColor);
              contentX += badgeW;
            }
            // Label + detail
            let detail;
            if (isRedundant) {
              const parts = [];
              if (ev.client) parts.push(ev.client);
              if (ev.location) parts.push(ev.location.slice(0, 25));
              detail = parts.join(' - ') || '-';
            } else {
              if (!ev.affaire_id) {
                detail = `${typeLabel} - ${ev.client || ''}${ev.location ? ' - ' + ev.location.slice(0, 25) : ''}`;
              } else {
                detail = `${typeLabel}${ev.client ? ' - ' + ev.client : ''}${ev.location ? ' - ' + ev.location.slice(0, 25) : ''}`;
              }
            }
            // Multi-affectations pour événements
            const evAssign = assignmentsByEntity.get(`display_event:${ev.id}`) || [];
            const evPersonStr =
              evAssign.length > 0
                ? evAssign
                    .map((a) =>
                      `${a.first_name || ''} ${a.last_name ? a.last_name.charAt(0) + '.' : ''}`.trim(),
                    )
                    .join(', ')
                : '';
            doc
              .font('Helvetica')
              .fontSize(fs)
              .fillColor('#111111')
              .text(stripEmoji(detail) || '-', contentX, rowY + 2, {
                width: leftX + pageW - contentX - (evPersonStr ? 65 : 10),
                lineBreak: false,
              });
            if (evPersonStr) {
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#555555')
                .text(evPersonStr, leftX + pageW - 60, rowY + 2, {
                  width: 55,
                  lineBreak: false,
                  align: 'right',
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          } else if (item.type === 'gcal') {
            const ev = item.data;
            const time =
              ev.start && ev.start.includes('T')
                ? new Date(ev.start).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';
            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Badge affaire si présent
            let contentX = leftX + 4;
            if (ev.affaire) {
              const badgeW = drawBadge(ev.affaire, contentX, rowY, badgeColor);
              contentX += badgeW;
            }
            const detail = `${stripEmoji(ev.summary) || 'RDV Google'}${ev.location ? ' - ' + ev.location.slice(0, 25) : ''}`;
            doc
              .font('Helvetica')
              .fontSize(fs)
              .fillColor('#111111')
              .text(detail, contentX, rowY + 2, {
                width: leftX + pageW - contentX - 50,
                lineBreak: false,
              });
            if (time) {
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#555555')
                .text(time, leftX + pageW - 40, rowY + 2, {
                  width: 38,
                  lineBreak: false,
                  align: 'right',
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          }
        });

        doc.y += SECTION_GAP;
      });

      // ── SECTION LIBRE : lignes pour notes manuscrites ──
      const freeY = doc.y;
      doc.rect(leftX, freeY, pageW, BANNER_H).fillColor('#6b7280').fill();
      doc
        .fontSize(fs + 1)
        .font('Helvetica-Bold')
        .fillColor('#ffffff')
        .text('Notes / Tâches supplémentaires', leftX + 6, freeY + 3, { width: pageW - 12 });
      doc.fillColor('#000000');
      doc.y = freeY + BANNER_H + 2;

      for (let i = 0; i < FREE_LINES; i++) {
        const ly = doc.y;
        drawCheckbox(leftX + 3, ly + Math.max(1, (FREE_LINE_H - cbSize) / 2), false, cbSize);
        doc
          .moveTo(leftX + cbSize + 8, ly + FREE_LINE_H - 3)
          .lineTo(leftX + pageW, ly + FREE_LINE_H - 3)
          .strokeColor('#cccccc')
          .lineWidth(0.3)
          .dash(3, { space: 2 })
          .stroke();
        doc.undash();
        doc.y = ly + FREE_LINE_H;
      }

      // ── PIED DE PAGE ──
      doc.moveDown(0.4);
      doc
        .moveTo(leftX, doc.y)
        .lineTo(leftX + pageW, doc.y)
        .strokeColor('#cccccc')
        .lineWidth(0.4)
        .stroke();
      doc.moveDown(0.2);
      doc
        .fontSize(6)
        .font('Helvetica')
        .fillColor('#bbbbbb')
        .text(`Généré par eM@g - ${new Date().toLocaleString('fr-FR')}`, { align: 'center' });

      doc.end();
    } catch (error) {
      logger.error('GET /api/planning/tasks/export-pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  };

  // ═══════════════════════════════════════════════

  app.get('/api/planning/tasks/export-pdf', authenticateToken, handleExportPdf);
  app.post('/api/planning/tasks/export-pdf', authenticateToken, handleExportPdf);
}
