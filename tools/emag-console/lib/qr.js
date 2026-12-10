/**
 * Matrice QR pour le PDF de la console.
 *
 * La dépendance `qrcode` est déjà installée pour l'application (apps/api) :
 * la console s'en sert uniquement pour obtenir les modules (noir/blanc) et les
 * dessine elle-même dans le PDF, sans image intermédiaire.
 */
import QRCode from 'qrcode'

/** Renvoie { size, data } : data[row * size + col] vaut 1 pour un module noir. */
export function qrMatrix(text, { errorCorrectionLevel = 'M' } = {}) {
  const qr = QRCode.create(String(text || ' '), { errorCorrectionLevel })
  return { size: qr.modules.size, data: qr.modules.data }
}
