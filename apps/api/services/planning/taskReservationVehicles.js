export const TASK_RESERVATION_DATE_MATCH_SQL = `
  (
    (ta.date >= r2.start_date AND ta.date <= r2.end_date)
    OR (
      COALESCE(TRIM(ta.affaire_num), '') <> ''
      AND UPPER(TRIM(r2.affaire)) = UPPER(TRIM(ta.affaire_num))
      AND r2.start_date > ta.date
      AND r2.start_date = (
        SELECT MIN(r3.start_date)
        FROM reservations r3
        WHERE UPPER(TRIM(r3.affaire)) = UPPER(TRIM(ta.affaire_num))
          AND r3.start_date > ta.date
      )
      AND NOT EXISTS (
        SELECT 1
        FROM reservations r4
        WHERE UPPER(TRIM(r4.affaire)) = UPPER(TRIM(ta.affaire_num))
          AND ta.date >= r4.start_date
          AND ta.date <= r4.end_date
      )
    )
  )
`;
