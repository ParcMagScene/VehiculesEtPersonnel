// [AUDIT FIX MED-F2] Sanitisation HTML pour les flux d'impression.
// Sanitise via DOMPurify avant injection dans le PrintPreviewModal pour
// prévenir XSS depuis les HTML générés côté API (bulletins, congés, etc.).
import DOMPurify from 'dompurify';

/**
 * Sanitise du HTML brut pour affichage dans une iframe d'aperçu.
 * @param {string} html - Le contenu HTML brut (ex: depuis l'API)
 * @returns {string} HTML sanitisé prêt à être passé à
 *   `usePrintPreview().showHtml(...)`.
 */
export function sanitizePrintHtml(html) {
  if (!html) return '';
  return DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    ADD_TAGS: ['style', 'link', 'meta'],
  });
}
