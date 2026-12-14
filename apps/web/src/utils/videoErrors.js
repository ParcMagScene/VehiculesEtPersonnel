// ═══════════════════════════════════════════════════════════════
// videoErrors.js — Cause d'une panne vidéo, en français
// ═══════════════════════════════════════════════════════════════
// L'API renvoie un code stable (`SOURCE_UNREACHABLE`, `PROXY_UNAVAILABLE`,
// `STREAM_LOST`). L'écran montre une phrase simple, puis garde le code pour
// la personne qui cherche la panne. Le texte brut de l'API reste en dernier
// recours : il vaut mieux un message technique que pas de message.

const CAUSES = {
  SOURCE_UNREACHABLE: {
    titre: 'Caméra injoignable, enregistreur hors ligne',
    aide: "Vérifiez l'alimentation et le réseau de l'enregistreur, puis réessayez.",
  },
  SOURCE_UNAUTHORIZED: {
    titre: 'Caméra injoignable, mot de passe refusé',
    aide: 'Le mot de passe de la caméra est faux. Corrigez-le dans les réglages.',
  },
  PROXY_UNAVAILABLE: {
    titre: 'Service vidéo arrêté',
    aide: "Le serveur vidéo ne répond pas. Prévenez l'administrateur.",
  },
  STREAM_LOST: {
    titre: 'Flux interrompu',
    aide: 'La connexion au flux a été perdue. Cliquez sur Réessayer.',
  },
};

/**
 * Phrase lisible pour une panne vidéo.
 * @param {string|null} code code renvoyé par l'API
 * @param {string|null} message texte brut de l'API
 * @returns {{titre: string, aide: string|null}}
 */
export function describeStreamError(code, message) {
  if (code && CAUSES[code]) return CAUSES[code];
  return { titre: message || 'Flux indisponible', aide: null };
}

export default describeStreamError;
