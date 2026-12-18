// ═══════════════════════════════════════════════════════════════
// Module Suivi du personnel — Synthèses et exports PDF
// Extrait de suiviRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import logger from './logger.js';
import { syntheseYearSchema } from './schemas/suivi.js';
import {
  buildSynthese,
  computeIncidentSynthese,
  enrichSheetWithDayContext,
  getMonthDates,
  getSheetWithEntries,
  getWeekBounds,
  getWeekDates,
  getYearDates,
} from './suiviRoutes/_helpers.js';
import {
  generateBatchPdf,
  generateBatchPrintPdf,
  generateSynthesePdf,
} from './suiviRoutes/_pdf.js';

export function setupSuiviSyntheseRoutes(app, authenticateToken) {
  // ─── GET /api/suivi/incidents/synthese/semaine/:week ─── Synthèse incidents hebdomadaire
  app.get('/api/suivi/incidents/synthese/semaine/:week', authenticateToken, (req, res) => {
    try {
      const weekKey = String(req.params.week || '').trim();
      if (!/^\d{4}-W\d{2}$/.test(weekKey)) {
        return res
          .status(400)
          .json({ success: false, error: 'Format semaine invalide (YYYY-Wnn)' });
      }
      const bounds = getWeekBounds(weekKey);
      const synthese = computeIncidentSynthese(bounds.start, bounds.end);
      res.json({ ...synthese, period_key: weekKey, mode: 'semaine' });
    } catch (error) {
      logger.error('GET /api/suivi/incidents/synthese/semaine/:week error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/incidents/synthese/mois/:month ─── Synthèse incidents mensuelle
  app.get('/api/suivi/incidents/synthese/mois/:month', authenticateToken, (req, res) => {
    try {
      const month = String(req.params.month || '').trim();
      if (!/^\d{4}-\d{2}$/.test(month)) {
        return res.status(400).json({ success: false, error: 'Format mois invalide (YYYY-MM)' });
      }
      const dates = getMonthDates(month);
      const synthese = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      res.json({ ...synthese, period_key: month, mode: 'mois' });
    } catch (error) {
      logger.error('GET /api/suivi/incidents/synthese/mois/:month error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/incidents/synthese/annee/:year ─── Synthèse incidents annuelle
  app.get('/api/suivi/incidents/synthese/annee/:year', authenticateToken, (req, res) => {
    try {
      const year = String(req.params.year || '').trim();
      const parsed = syntheseYearSchema.safeParse({ year });
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: 'Format année invalide (YYYY)' });
      }
      const start = `${year}-01-01`;
      const end = `${year}-12-31`;
      const synthese = computeIncidentSynthese(start, end);
      res.json({ ...synthese, period_key: year, mode: 'annee' });
    } catch (error) {
      logger.error('GET /api/suivi/incidents/synthese/annee/:year error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/synthese/jour/:date ─── Synthèse journalière
  app.get('/api/suivi/synthese/jour/:date', authenticateToken, (req, res) => {
    try {
      const { date } = req.params;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ success: false, error: 'Format date invalide' });
      }
      const synthese = buildSynthese([date]);
      synthese.incidents = computeIncidentSynthese(date, date);
      res.json(synthese);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/jour/:date error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/synthese/semaine/:week ─── Synthèse hebdomadaire
  app.get('/api/suivi/synthese/semaine/:week', authenticateToken, (req, res) => {
    try {
      const { week } = req.params;
      if (!/^\d{4}-W\d{2}$/.test(week)) {
        return res
          .status(400)
          .json({ success: false, error: 'Format semaine invalide (YYYY-Wnn)' });
      }
      const dates = getWeekDates(week);
      const synthese = buildSynthese(dates);
      synthese.incidents = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      res.json(synthese);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/semaine/:week error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/synthese/mois/:month ─── Synthèse mensuelle
  app.get('/api/suivi/synthese/mois/:month', authenticateToken, (req, res) => {
    try {
      const { month } = req.params;
      if (!/^\d{4}-\d{2}$/.test(month)) {
        return res.status(400).json({ success: false, error: 'Format mois invalide (YYYY-MM)' });
      }
      const dates = getMonthDates(month);
      const synthese = buildSynthese(dates);
      synthese.incidents = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      res.json(synthese);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/mois/:month error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/synthese/annee/:year ─── Synthèse annuelle
  app.get('/api/suivi/synthese/annee/:year', authenticateToken, (req, res) => {
    try {
      const year = String(req.params.year || '').trim();
      const parsed = syntheseYearSchema.safeParse({ year });
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: 'Format année invalide (YYYY)' });
      }
      const dates = getYearDates(year);
      const synthese = buildSynthese(dates);
      synthese.incidents = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      res.json(synthese);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/annee/:year error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/synthese/jour/:date/pdf ─── PDF synthèse journalière
  app.get('/api/suivi/synthese/jour/:date/pdf', authenticateToken, (req, res) => {
    try {
      const { date } = req.params;
      const synthese = buildSynthese([date]);
      synthese.incidents = computeIncidentSynthese(date, date);
      generateSynthesePdf(synthese, `jour-${date}`, res);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/jour/:date/pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  });

  // ─── GET /api/suivi/synthese/semaine/:week/pdf ─── PDF synthèse hebdomadaire
  app.get('/api/suivi/synthese/semaine/:week/pdf', authenticateToken, (req, res) => {
    try {
      const { week } = req.params;
      const dates = getWeekDates(week);
      const synthese = buildSynthese(dates);
      synthese.incidents = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      generateSynthesePdf(synthese, `semaine-${week}`, res);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/semaine/:week/pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  });

  // ─── GET /api/suivi/synthese/mois/:month/pdf ─── PDF synthèse mensuelle
  app.get('/api/suivi/synthese/mois/:month/pdf', authenticateToken, (req, res) => {
    try {
      const { month } = req.params;
      const dates = getMonthDates(month);
      const synthese = buildSynthese(dates);
      synthese.incidents = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      generateSynthesePdf(synthese, `mois-${month}`, res);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/mois/:month/pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  });

  // ─── GET /api/suivi/synthese/annee/:year/pdf ─── PDF synthèse annuelle
  app.get('/api/suivi/synthese/annee/:year/pdf', authenticateToken, (req, res) => {
    try {
      const year = String(req.params.year || '').trim();
      const parsed = syntheseYearSchema.safeParse({ year });
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: 'Format année invalide (YYYY)' });
      }
      const dates = getYearDates(year);
      const synthese = buildSynthese(dates);
      synthese.incidents = computeIncidentSynthese(dates[0], dates[dates.length - 1]);
      generateSynthesePdf(synthese, `annee-${year}`, res);
    } catch (error) {
      logger.error('GET /api/suivi/synthese/annee/:year/pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  });

  // ─── POST /api/suivi/batch/pdf ─── Export PDF multi-fiches (normal, sans recto-verso)
  app.post('/api/suivi/batch/pdf', authenticateToken, async (req, res) => {
    try {
      const { sheetIds } = req.body;
      if (!Array.isArray(sheetIds) || sheetIds.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: 'sheetIds requis (tableau non vide)' });
      }
      if (sheetIds.length > 50) {
        return res.status(400).json({ success: false, error: 'Maximum 50 fiches à la fois' });
      }
      const sheets = [];
      for (const id of sheetIds) {
        const full = getSheetWithEntries(id);
        if (full) sheets.push(enrichSheetWithDayContext(full));
      }
      if (sheets.length === 0) {
        return res.status(404).json({ success: false, error: 'Aucune fiche trouvée' });
      }
      await generateBatchPdf(sheets, res);
    } catch (error) {
      logger.error('POST /api/suivi/batch/pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF batch' });
      }
    }
  });

  // ─── POST /api/suivi/batch/print ─── PDF impression recto-verso (Matin/Après-midi + filigrane)
  app.post('/api/suivi/batch/print', authenticateToken, async (req, res) => {
    try {
      const { sheetIds } = req.body;
      if (!Array.isArray(sheetIds) || sheetIds.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: 'sheetIds requis (tableau non vide)' });
      }
      if (sheetIds.length > 50) {
        return res.status(400).json({ success: false, error: 'Maximum 50 fiches à la fois' });
      }
      const sheets = [];
      for (const id of sheetIds) {
        const full = getSheetWithEntries(id);
        if (full) sheets.push(enrichSheetWithDayContext(full));
      }
      if (sheets.length === 0) {
        return res.status(404).json({ success: false, error: 'Aucune fiche trouvée' });
      }
      await generateBatchPrintPdf(sheets, res);
    } catch (error) {
      logger.error('POST /api/suivi/batch/print error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF impression' });
      }
    }
  });
}
