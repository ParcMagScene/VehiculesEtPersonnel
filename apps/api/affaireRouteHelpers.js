// ═══════════════════════════════════════════════════════════════
// Module Affaires — Helpers partagés
// Extrait de affairesRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import { getBlLocation } from './services/planning/taskLocations.js';

// Mapping affaire.type → section des tâches de préparation associées.
// Quand le type d'une affaire change, les tâches en `prep_*` liées
// (via task_assignments.affaire_num) sont resynchronisées.
export const AFFAIRE_TYPE_TO_PREP_SECTION = {
  Prestation: 'prep_prestations',
  Location: 'prep_locations',
  Vente: 'prep_ventes',
  Installation: 'prep_installations',
  Tournée: 'prep_tournees',
};
export const PREP_SECTIONS = Object.values(AFFAIRE_TYPE_TO_PREP_SECTION);

export function getAffaireOperations(affaireId) {
  return db
    .prepare(
      `SELECT o.*, b.filename AS bl_filename, b.parsed_data AS bl_parsed_data
       FROM affaire_operations o
       LEFT JOIN bl_imports b ON b.id = o.bl_import_id
       WHERE o.affaire_id = ?
       ORDER BY o.id`,
    )
    .all(affaireId)
    .map(({ bl_parsed_data, ...operation }) => ({
      ...operation,
      bl_location: getBlLocation(bl_parsed_data),
    }));
}

/**
 * Resynchronise la `section` des tâches de préparation liées à une affaire
 * quand son `type` change. Ne touche QUE les tâches dont la section est
 * déjà une section de préparation (prep_*) — les autres sections
 * (chargement, courses, montage…) restent inchangées.
 *
 * @param {string} numeroAffaire - Numéro d'affaire (clé de jointure)
 * @param {string} newType - Nouveau type d'affaire
 * @param {number} userId - ID utilisateur pour l'audit (modified_by)
 * @returns {number} Nombre de tâches mises à jour
 */
export function syncPrepTasksToAffaireType(numeroAffaire, newType, userId) {
  if (!numeroAffaire || !newType) return 0;
  const newSection = AFFAIRE_TYPE_TO_PREP_SECTION[newType];
  if (!newSection) return 0;
  const placeholders = PREP_SECTIONS.map(() => '?').join(',');
  const result = db
    .prepare(
      `UPDATE task_assignments
          SET section = ?, modified_by = ?, modified_at = datetime('now')
        WHERE affaire_num = ?
          AND section IN (${placeholders})
          AND section != ?
          AND deleted_at IS NULL`,
    )
    .run(newSection, userId, numeroAffaire, ...PREP_SECTIONS, newSection);
  return result.changes;
}
