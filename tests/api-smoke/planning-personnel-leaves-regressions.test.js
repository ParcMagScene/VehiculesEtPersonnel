import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, it } from 'node:test';
import { existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const databaseFilename = `.test-planning-personnel-${process.pid}.db`;
const databasePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../apps/api',
  databaseFilename,
);
process.env.DB_PATH = databaseFilename;

const [
  { default: db },
  { setupLeaveRoutes },
  { setupAssignmentsRoutes },
  { setupTaskRoutes },
  { createTask, updateTask },
] = await Promise.all([
  import('../../apps/api/database.js'),
  import('../../apps/api/leaveRoutes.js'),
  import('../../apps/api/personnelRoutes.js'),
  import('../../apps/api/planning/taskRoutes.js'),
  import('../../apps/api/services/planning/tasks.js'),
]);

const routes = new Map();
const app = new Proxy(
  {},
  {
    get(_target, method) {
      return (path, ...handlers) => {
        if (typeof path === 'string') routes.set(`${method.toUpperCase()} ${path}`, handlers);
      };
    },
  },
);

let testUserId;
let apprenticeId;
let authenticatedUserId;
const taskId = `multi-assigned-${randomUUID()}`;
const authenticateToken = (req, _res, next) => {
  req.user = { id: authenticatedUserId ?? testUserId, name: 'Test utilisateur' };
  next();
};

setupLeaveRoutes(app, authenticateToken, (_req, _res, next) => next());
setupAssignmentsRoutes(app, authenticateToken);
setupTaskRoutes(app, authenticateToken);

const response = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.payload = payload;
    return this;
  },
  setHeader() {},
});

after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    const path = `${databasePath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

it('auto-valide une demande de congé d’un apprenti et déduit son solde', () => {
  testUserId = db
    .prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
    .run(
      `planning-test-${process.pid}@example.test`,
      'Test utilisateur',
      'not-a-real-password',
    ).lastInsertRowid;
  apprenticeId = db
    .prepare(
      'INSERT INTO persons (first_name, last_name, type, status, user_id) VALUES (?, ?, ?, ?, ?)',
    )
    .run('Apprenti', 'Test', 'apprenti', 'active', testUserId).lastInsertRowid;
  db.prepare(
    'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, ?)',
  ).run(apprenticeId, 2099, 'conge_paye', 20, 1);

  const req = {
    body: {
      personId: apprenticeId,
      leaveType: 'conge_paye',
      startDate: '2099-01-05',
      endDate: '2099-01-06',
    },
  };
  const res = response();
  const handlers = routes.get('POST /api/leaves');
  assert.ok(handlers, 'la route de création des congés doit être enregistrée');
  const run = (index) => {
    const handler = handlers[index];
    if (handler) handler(req, res, () => run(index + 1));
  };
  run(0);

  assert.equal(res.statusCode, 201);
  assert.equal(res.payload.status, 'accepted');
  assert.equal(res.payload.admin_comment, 'Validée automatiquement');
  assert.equal(
    db.prepare('SELECT status FROM availabilities WHERE person_id = ?').get(apprenticeId).status,
    'approved',
  );
  assert.equal(
    db.prepare('SELECT days_taken FROM leave_balances WHERE person_id = ?').get(apprenticeId)
      .days_taken,
    3,
  );
});

it('autorise un salarié à accepter uniquement sa propre demande en attente', () => {
  const pendingRequestId = db
    .prepare(
      `INSERT INTO leave_requests
        (person_id, user_id, leave_type, start_date, end_date, working_days, status)
       VALUES (?, ?, 'conge_paye', '2099-01-12', '2099-01-13', 2, 'pending')`,
    )
    .run(apprenticeId, testUserId).lastInsertRowid;
  db.prepare(
    `INSERT INTO availabilities (person_id, start_date, end_date, type, source, status, created_by)
     VALUES (?, '2099-01-12', '2099-01-13', 'conge_paye', 'leave_request', 'pending', ?)`,
  ).run(apprenticeId, testUserId);

  const handlers = routes.get('PUT /api/leaves/:id/decision');
  assert.ok(handlers, 'la route de décision des congés doit être enregistrée');
  const req = {
    params: { id: String(pendingRequestId) },
    body: { status: 'accepted' },
  };
  const res = response();
  const run = (index) => {
    const handler = handlers[index];
    if (handler) handler(req, res, () => run(index + 1));
  };
  run(0);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, 'accepted');
  assert.equal(res.payload.decision_by, testUserId);
  assert.equal(res.payload.admin_comment, null);
  assert.equal(
    db
      .prepare(
        'SELECT status, approved_by FROM availabilities WHERE person_id = ? AND start_date = ?',
      )
      .get(apprenticeId, '2099-01-12').status,
    'approved',
  );
  assert.equal(
    db
      .prepare('SELECT approved_by FROM availabilities WHERE person_id = ? AND start_date = ?')
      .get(apprenticeId, '2099-01-12').approved_by,
    testUserId,
  );
  assert.equal(
    db
      .prepare('SELECT days_taken FROM leave_balances WHERE person_id = ? AND year = 2099')
      .get(apprenticeId).days_taken,
    5,
  );
  const history = db
    .prepare(
      `SELECT new_value FROM leave_request_history
       WHERE leave_request_id = ? AND action = 'status_changed' ORDER BY id DESC LIMIT 1`,
    )
    .get(pendingRequestId);
  assert.equal(JSON.parse(history.new_value).selfApproval, true);
});

it('empêche un salarié de refuser lui-même sa demande', () => {
  const pendingRequestId = db
    .prepare(
      `INSERT INTO leave_requests
        (person_id, user_id, leave_type, start_date, end_date, working_days, status)
       VALUES (?, ?, 'conge_paye', '2099-02-10', '2099-02-10', 1, 'pending')`,
    )
    .run(apprenticeId, testUserId).lastInsertRowid;
  const handlers = routes.get('PUT /api/leaves/:id/decision');
  const req = {
    params: { id: String(pendingRequestId) },
    body: { status: 'refused', adminComment: 'Motif de test' },
  };
  const res = response();
  const run = (index) => {
    const handler = handlers[index];
    if (handler) handler(req, res, () => run(index + 1));
  };
  run(0);

  assert.equal(res.statusCode, 403);
  assert.equal(
    db.prepare('SELECT status FROM leave_requests WHERE id = ?').get(pendingRequestId).status,
    'pending',
  );
});

it('refuse à un salarié de décider de la demande d’un autre salarié', () => {
  const otherUserId = db
    .prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
    .run(
      `other-${process.pid}@example.test`,
      'Autre utilisateur',
      'not-a-real-password',
    ).lastInsertRowid;
  const otherPersonId = db
    .prepare('INSERT INTO persons (first_name, last_name, user_id) VALUES (?, ?, ?)')
    .run('Autre', 'Salarié', otherUserId).lastInsertRowid;
  const pendingRequestId = db
    .prepare(
      `INSERT INTO leave_requests
        (person_id, user_id, leave_type, start_date, end_date, working_days, status)
       VALUES (?, ?, 'conge_paye', '2099-02-02', '2099-02-02', 1, 'pending')`,
    )
    .run(otherPersonId, otherUserId).lastInsertRowid;

  const handlers = routes.get('PUT /api/leaves/:id/decision');
  const req = {
    params: { id: String(pendingRequestId) },
    body: { status: 'accepted' },
  };
  const res = response();
  const run = (index) => {
    const handler = handlers[index];
    if (handler) handler(req, res, () => run(index + 1));
  };
  run(0);

  assert.equal(res.statusCode, 403);
  assert.equal(
    db.prepare('SELECT status FROM leave_requests WHERE id = ?').get(pendingRequestId).status,
    'pending',
  );
});

it('conserve la validation des demandes par un administrateur', () => {
  const adminUserId = db
    .prepare('INSERT INTO users (email, name, password_hash, is_admin) VALUES (?, ?, ?, 1)')
    .run(`admin-${process.pid}@example.test`, 'Admin test', 'not-a-real-password').lastInsertRowid;
  const pendingRequestId = db
    .prepare(
      `INSERT INTO leave_requests
        (person_id, user_id, leave_type, start_date, end_date, working_days, status)
       VALUES (?, ?, 'conge_paye', '2099-03-02', '2099-03-02', 1, 'pending')`,
    )
    .run(apprenticeId, testUserId).lastInsertRowid;
  authenticatedUserId = adminUserId;
  const handlers = routes.get('PUT /api/leaves/:id/decision');
  const req = {
    params: { id: String(pendingRequestId) },
    body: { status: 'accepted', adminComment: 'Validée par l’administrateur' },
  };
  const res = response();
  const run = (index) => {
    const handler = handlers[index];
    if (handler) handler(req, res, () => run(index + 1));
  };
  run(0);
  authenticatedUserId = undefined;

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, 'accepted');
  assert.equal(res.payload.admin_comment, 'Validée par l’administrateur');
  assert.equal(res.payload.decision_by, adminUserId);
});

it('inclut les tâches multi-assignées au personnel dans son planning', () => {
  db.prepare(
    'INSERT INTO task_assignments (id, person_id, date, title) VALUES (?, NULL, ?, ?)',
  ).run(taskId, '2099-01-05', 'Tâche multi-affectée');
  db.prepare(
    'INSERT INTO planning_assignments (entity_type, entity_id, person_id) VALUES (?, ?, ?)',
  ).run('task', taskId, apprenticeId);

  const handlers = routes.get('GET /api/personnel/planning');
  assert.ok(handlers, 'la route du planning du personnel doit être enregistrée');
  const req = {
    query: {
      start_date: '2099-01-05',
      end_date: '2099-01-05',
      person_id: String(apprenticeId),
    },
  };
  const res = response();
  handlers[0](req, res, () => handlers.at(-1)(req, res));

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.taskAssignments.length, 1);
  assert.equal(res.payload.taskAssignments[0].id, taskId);
  assert.equal(res.payload.taskAssignments[0].assigned_person_id, apprenticeId);
});

it('synchronise une affectation directe de tâche vers les multi-affectations', () => {
  const directTaskId = `direct-assigned-${randomUUID()}`;
  db.prepare('INSERT INTO task_assignments (id, date, section, title) VALUES (?, ?, ?, ?)').run(
    directTaskId,
    '2099-01-05',
    'manual',
    'Tâche affectée depuis le Suivi',
  );

  const handlers = routes.get('PUT /api/planning/tasks/:id');
  assert.ok(handlers, 'la route de mise à jour des tâches doit être enregistrée');
  const req = {
    params: { id: directTaskId },
    body: { person_id: apprenticeId },
  };
  const res = response();
  const run = (index) => {
    const handler = handlers[index];
    if (handler) handler(req, res, () => run(index + 1));
  };
  run(0);

  assert.equal(res.statusCode, 200);
  assert.equal(
    db
      .prepare(
        "SELECT person_id FROM planning_assignments WHERE entity_type = 'task' AND entity_id = ?",
      )
      .get(directTaskId).person_id,
    apprenticeId,
  );
});

it('affiche sur les tâches le véhicule réservé après leur date', () => {
  const vehicleId = randomUUID();
  const reservationId = randomUUID();
  const preparationTaskId = randomUUID();
  const loadingTaskId = randomUUID();

  db.prepare('INSERT INTO vehicles (id, name, registration) VALUES (?, ?, ?)').run(
    vehicleId,
    'Tracteur BM-038-NY',
    'BM-038-NY',
  );
  db.prepare(
    'INSERT INTO reservations (id, vehicle_id, start_date, end_date, affaire) VALUES (?, ?, ?, ?, ?)',
  ).run(reservationId, vehicleId, '2026-12-04', '2026-12-04', 'AF34275');
  const insertTask = db.prepare(
    'INSERT INTO task_assignments (id, date, section, title, affaire_num) VALUES (?, ?, ?, ?, ?)',
  );
  insertTask.run(preparationTaskId, '2026-12-03', 'prep_prestations', 'Préparation', 'AF34275');
  insertTask.run(loadingTaskId, '2026-12-03', 'chargement', 'Chargement', 'AF34275');

  const handlers = routes.get('GET /api/planning/tasks');
  assert.ok(handlers, 'la route des tâches du planning doit être enregistrée');
  const req = { query: { date: '2026-12-03' } };
  const res = response();
  handlers[0](req, res, () => handlers.at(-1)(req, res));

  assert.equal(res.statusCode, 200);
  const taskById = new Map(res.payload.map((task) => [task.id, task]));
  for (const taskId of [preparationTaskId, loadingTaskId]) {
    assert.equal(taskById.get(taskId)?.reservation_vehicle_name, 'Tracteur BM-038-NY');
    assert.equal(taskById.get(taskId)?.reservation_vehicle_reg, 'BM-038-NY');
  }
});

it('synchronise les affectations écrites par le service Planning v2', () => {
  const task = createTask({
    db,
    data: {
      date: '2099-01-05',
      section: 'manual',
      title: 'Tâche créée par le service Planning',
      person_id: apprenticeId,
    },
  });

  assert.equal(
    db
      .prepare(
        "SELECT person_id FROM planning_assignments WHERE entity_type = 'task' AND entity_id = ?",
      )
      .get(task.id).person_id,
    apprenticeId,
  );

  updateTask({ db, id: task.id, data: { person_id: null } });
  assert.equal(
    db
      .prepare("SELECT 1 FROM planning_assignments WHERE entity_type = 'task' AND entity_id = ?")
      .get(task.id),
    undefined,
  );
});
