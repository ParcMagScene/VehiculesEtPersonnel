import { TASK_RESERVATION_DATE_MATCH_SQL } from '../planning/taskReservationVehicles.js';

export function getTaskReservationVehicles(db, date) {
  const rows = db
    .prepare(
      `SELECT ta.id AS task_id, v.id AS vehicle_id, v.name, v.registration
       FROM task_assignments ta
       JOIN reservations r2
         ON ${TASK_RESERVATION_DATE_MATCH_SQL}
         AND (
           r2.id = ta.reservation_id
           OR (
             ta.affaire_num != ''
             AND UPPER(TRIM(r2.affaire)) = UPPER(TRIM(ta.affaire_num))
           )
         )
       JOIN vehicles v ON v.id = r2.vehicle_id
       WHERE ta.date = ?
         AND ta.visible = 1
         AND ta.status != 'cancelled'
         AND ta.deleted_at IS NULL
       GROUP BY ta.id, v.id
       ORDER BY ta.id, v.name, v.registration`,
    )
    .all(date);
  const vehiclesByTask = new Map();
  for (const row of rows) {
    const taskId = String(row.task_id);
    if (!vehiclesByTask.has(taskId)) vehiclesByTask.set(taskId, []);
    vehiclesByTask.get(taskId).push({
      name: row.name || '',
      registration: row.registration || '',
    });
  }
  return vehiclesByTask;
}
