/**
 * Routes du journal des impressions.
 *
 * POST /api/prints — enregistre une impression (tout utilisateur authentifié).
 * GET  /api/prints — consulte les dernières impressions (admin).
 */
import logger from './logger.js';
import {
  ensurePrintJournalTable,
  listPrintEvents,
  recordPrintEvent,
} from './services/printJournal.js';

export function setupPrintJournalRoutes(app, authenticateToken, requireAdmin) {
  // ═══ Journal d'audit (sans `requireNotReadOnly`) ═══
  // `POST /api/prints` ne fait qu'ajouter une ligne d'audit « document imprimé ».
  // Le fermer rendrait les impressions des comptes en lecture seule invisibles
  // dans le journal, alors qu'ils peuvent légitimement générer des PDF (routes
  // d'export et d'étiquettes laissées ouvertes). La consultation reste
  // `requireAdmin`.
  ensurePrintJournalTable();

  app.post('/api/prints', authenticateToken, (req, res) => {
    const { documentType, title, filename, reference } = req.body || {};

    if (!documentType || typeof documentType !== 'string') {
      return res.status(400).json({ error: 'documentType requis' });
    }

    try {
      const event = recordPrintEvent({
        userId: req.user?.id ?? null,
        userName: req.user?.username || req.user?.name || req.user?.email || null,
        documentType,
        documentTitle: title,
        filename,
        reference,
      });
      return res.status(201).json(event);
    } catch (error) {
      logger.warn(`[prints] enregistrement impossible : ${error.message}`);
      // Une impression ne doit jamais échouer parce que le journal est indisponible.
      return res.status(202).json({ recorded: false });
    }
  });

  app.get('/api/prints', authenticateToken, requireAdmin, (req, res) => {
    res.json(listPrintEvents({ limit: req.query.limit }));
  });
}
