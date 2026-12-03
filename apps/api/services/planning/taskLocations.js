import logger from '../../logger.js';

function normalizeLocation(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function getBlLocation(parsedData) {
  if (!parsedData) return '';

  let data = parsedData;
  if (typeof parsedData === 'string') {
    try {
      data = JSON.parse(parsedData);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      logger.warn(`Impossible de lire le lieu du BL (parsed_data invalide): ${error.message}`);
      return '';
    }
  }

  return normalizeLocation(data?.adresse);
}

export function resolveDefaultTaskLocation({ db, affaireNum, operationId = null } = {}) {
  const number = normalizeLocation(affaireNum);
  if (!db || !number) return '';

  const affaire = db
    .prepare('SELECT id, adresse_livraison FROM affaires WHERE numero_affaire = ?')
    .get(number);
  if (!affaire) return '';

  if (operationId !== null && operationId !== undefined && operationId !== '') {
    const operation = db
      .prepare(
        `SELECT bl.parsed_data
         FROM affaire_operations operation
         LEFT JOIN bl_imports bl ON bl.id = operation.bl_import_id
         WHERE operation.id = ? AND operation.affaire_id = ?`,
      )
      .get(operationId, affaire.id);
    return getBlLocation(operation?.parsed_data) || normalizeLocation(affaire.adresse_livraison);
  }

  const affaireLocation = normalizeLocation(affaire.adresse_livraison);
  if (affaireLocation) return affaireLocation;

  const locations = db
    .prepare(
      `SELECT bl.parsed_data
       FROM affaire_operations operation
       JOIN bl_imports bl ON bl.id = operation.bl_import_id
       WHERE operation.affaire_id = ?`,
    )
    .all(affaire.id)
    .map((row) => getBlLocation(row.parsed_data))
    .filter(Boolean);
  const distinctLocations = [...new Set(locations)];

  return distinctLocations.length === 1 ? distinctLocations[0] : '';
}

export function getTaskLocation({ db, task } = {}) {
  const taskLocation = normalizeLocation(task?.location_address);
  if (taskLocation) return taskLocation;

  const eventLocation = normalizeLocation(task?.event_location);
  if (eventLocation) return eventLocation;

  return resolveDefaultTaskLocation({
    db,
    affaireNum: task?.affaire_num,
    operationId: task?.operation_id,
  });
}
