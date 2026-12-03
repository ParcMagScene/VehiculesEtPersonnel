export function ensureAffaireOperationsFromBLImports(db, affaireId) {
  const ensureOperations = db.transaction((id) => {
    const affaire = db.prepare('SELECT id, numero_affaire FROM affaires WHERE id = ?').get(id);
    if (!affaire) return null;

    const inserted = db
      .prepare(
        `INSERT INTO affaire_operations (affaire_id, bl_import_id, name)
         SELECT ?,
                b.id,
                CASE
                  WHEN trim(COALESCE(b.filename, '')) <> '' THEN 'Opération'
                  ELSE 'BL ' || b.id
                END
         FROM bl_imports b
         WHERE (b.affaire_ref_id = ? OR b.affaire_id = ?)
           AND NOT EXISTS (
             SELECT 1
             FROM affaire_operations o
             WHERE o.affaire_id = ? AND o.bl_import_id = b.id
           )`,
      )
      .run(affaire.id, affaire.id, affaire.numero_affaire, affaire.id);

    return { createdCount: inserted.changes };
  });

  return ensureOperations.immediate(affaireId);
}
