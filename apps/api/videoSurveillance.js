// ═══════════════════════════════════════════════════════════════
// videoSurveillance.js — Réglages de surveillance, par caméra
// ═══════════════════════════════════════════════════════════════
// Quatre interrupteurs par caméra : enregistrement, détection de personnes,
// détection de plaques, notifications. Les colonnes vivent dans `cameras` et
// valent 1 par défaut : une caméra sans réglage reste surveillée comme avant.
// Ces fonctions sont pures : elles ne lisent ni la base ni le réseau.

/** Nom côté client (camelCase) → nom de colonne SQL. */
export const SURVEILLANCE_FIELDS = [
  ['recordEnabled', 'record_enabled'],
  ['personDetectEnabled', 'person_detect_enabled'],
  ['plateDetectEnabled', 'plate_detect_enabled'],
  ['alertNotifyEnabled', 'alert_notify_enabled'],
];

/**
 * Vrai sauf valeur explicitement fausse. Une colonne absente vaut « activé » :
 * les caméras créées avant ces réglages gardent leur surveillance. Un réglage
 * vide ne dit rien d'utile : il coupe la surveillance.
 */
function flagOn(value) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = String(value).trim().toLowerCase();
  if (text === '') return false;
  if (['0', 'false', 'non', 'no', 'off'].includes(text)) return false;
  return true;
}

/** Les quatre réglages d'une ligne `cameras`, en booléens. */
export function surveillanceFlags(row = {}) {
  const flags = {};
  for (const [key, column] of SURVEILLANCE_FIELDS) {
    flags[key] = flagOn(row[column] ?? row[key]);
  }
  return flags;
}

/** Une caméra est analysée dès qu'une des deux détections est active. */
export function cameraAnalysable(row) {
  const flags = surveillanceFlags(row);
  return flags.personDetectEnabled || flags.plateDetectEnabled;
}

/** Cette caméra lit-elle les plaques (interrupteur « Plaques ») ? */
export function cameraReadsPlates(row) {
  return surveillanceFlags(row).plateDetectEnabled;
}

/** Cette caméra cherche-t-elle les personnes (interrupteur « Personnes ») ? */
export function cameraDetectsPersons(row) {
  return surveillanceFlags(row).personDetectEnabled;
}

/** Cette caméra enregistre-t-elle son flux ? L'arrêt global reste prioritaire. */
export function cameraRecords(row) {
  return surveillanceFlags(row).recordEnabled;
}

/** Cette caméra émet-elle des alertes et des notifications ? */
export function cameraNotifies(row) {
  return surveillanceFlags(row).alertNotifyEnabled;
}

/**
 * Corps HTTP → colonnes 0/1. Accepte camelCase et snake_case.
 * Les clés inconnues sont ignorées, jamais recopiées en SQL.
 */
export function surveillancePatch(body = {}) {
  const patch = {};
  if (!body || typeof body !== 'object') return patch;
  for (const [key, column] of SURVEILLANCE_FIELDS) {
    const value = body[key] ?? body[column];
    if (value === undefined || value === null) continue;
    patch[column] = flagOn(value) ? 1 : 0;
  }
  return patch;
}
