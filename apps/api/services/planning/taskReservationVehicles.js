// Une réservation peut porter plusieurs affaires (`affaires` = tableau JSON).
// La correspondance accepte donc l'ancienne colonne `affaire` et le tableau.
const affaireMatch = (alias) => `(
  UPPER(TRIM(${alias}.affaire)) = UPPER(TRIM(ta.affaire_num))
  OR INSTR(UPPER(COALESCE(${alias}.affaires, '[]')), '"' || UPPER(TRIM(ta.affaire_num)) || '"') > 0
)`;

export const TASK_RESERVATION_DATE_MATCH_SQL = `
  (
    (ta.date >= r2.start_date AND ta.date <= r2.end_date)
    OR (
      COALESCE(TRIM(ta.affaire_num), '') <> ''
      AND ${affaireMatch('r2')}
      AND r2.start_date > ta.date
      AND r2.start_date = (
        SELECT MIN(r3.start_date)
        FROM reservations r3
        WHERE ${affaireMatch('r3')}
          AND r3.start_date > ta.date
      )
      AND NOT EXISTS (
        SELECT 1
        FROM reservations r4
        WHERE ${affaireMatch('r4')}
          AND ta.date >= r4.start_date
          AND ta.date <= r4.end_date
      )
    )
  )
`;
