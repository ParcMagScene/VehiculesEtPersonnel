import logger from '../../logger.js';

/**
 * Copie le client et le lieu d'une affaire sur ses tâches.
 *
 * Les tâches gardent leur propre `client_name` et `location_address`. Quand
 * l'affaire change, on les met à jour pour que préparation, chargement et
 * livraison restent cohérents.
 *
 * - Un champ à `undefined` n'est pas touché : on ne propage que ce qui change.
 * - Un lieu vide efface celui des tâches (pas d'ancienne adresse conservée).
 * - Les coordonnées sont remplacées avec le lieu : elles ne valent que pour
 *   l'adresse qui les a produites.
 *
 * Retourne le nombre de tâches modifiées par champ.
 */
export function syncAffaireTasks(
  db,
  { affaireNum, userId = null, client, location, locationLat = null, locationLng = null } = {},
) {
  const number = (affaireNum || '').trim();
  const counts = { client: 0, location: 0 };
  if (!db || !number) return counts;

  if (client !== undefined) {
    counts.client = db
      .prepare(
        `UPDATE task_assignments
         SET client_name = ?, modified_by = ?, modified_at = datetime('now')
         WHERE affaire_num = ? AND deleted_at IS NULL`,
      )
      .run(client || null, userId, number).changes;
  }

  if (location !== undefined) {
    const address = (location || '').trim();
    counts.location = db
      .prepare(
        `UPDATE task_assignments
         SET location_address = ?, location_lat = ?, location_lng = ?,
             modified_by = ?, modified_at = datetime('now')
         WHERE affaire_num = ? AND deleted_at IS NULL`,
      )
      .run(
        address || null,
        address ? locationLat : null,
        address ? locationLng : null,
        userId,
        number,
      ).changes;
  }

  return counts;
}

/**
 * Compare l'affaire avant/après enregistrement et ne propage que ce qui a
 * changé. Utilisé par POST /api/affaires (upsert) et PUT /api/affaires/:id.
 */
export function syncAffaireTasksAfterUpdate(db, { before, after, userId = null } = {}) {
  if (!before || !after) return { client: 0, location: 0 };

  const clientChanged = (before.client || '') !== (after.client || '');
  const oldLocation = (before.adresse_livraison || '').trim();
  const newLocation = (after.adresse_livraison || '').trim();
  if (!clientChanged && newLocation === oldLocation) return { client: 0, location: 0 };

  // Les tâches restent indexées sur l'ancien numéro si le numéro change
  // (même convention que la resynchronisation de type).
  let counts;
  try {
    counts = syncAffaireTasks(db, {
      affaireNum: before.numero_affaire || after.numero_affaire,
      userId,
      client: clientChanged ? after.client : undefined,
      location: newLocation !== oldLocation ? newLocation : undefined,
    });
  } catch (error) {
    // L'affaire est déjà enregistrée : une copie manquée ne doit pas faire
    // échouer sa mise à jour. On trace l'erreur pour la corriger.
    logger.error(`Propagation affaire ${before.numero_affaire} → tâches : ${error.message}`);
    return { client: 0, location: 0 };
  }

  if (counts.location) {
    logger.info(`Affaire ${before.numero_affaire}: lieu propagé à ${counts.location} tâche(s)`);
  }

  return counts;
}
