// ═══════════════════════════════════════════════════════════════
// affaireTasksQuery.js — Filtre des tâches d'une affaire
// ═══════════════════════════════════════════════════════════════
// Une tâche planifiée porte l'identifiant de l'opération de l'affaire. Sans
// opération choisie dans la fiche, on demande donc toutes les tâches de
// l'affaire. Envoyer `operation_id: 0` ne rendait que celles sans opération,
// et les tâches planifiées restaient invisibles.

/**
 * @param {string} numeroAffaire numéro de l'affaire (ex. AF34289)
 * @param {string|number} operationId opération choisie, ou vide
 * @returns {object} paramètres pour `api.getTasks`
 */
export const affaireTasksQuery = (numeroAffaire, operationId) => {
  const query = { affaire_num: numeroAffaire };
  if (operationId) query.operation_id = operationId;
  return query;
};
