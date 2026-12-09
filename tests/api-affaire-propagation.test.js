#!/usr/bin/env node
/**
 * Tests d'intégration API — propagation du lieu et du client d'une affaire
 *
 * Couvre :
 *   1. changer le lieu ou le client d'une affaire met à jour ses tâches ;
 *   2. changer le lieu d'une tâche met à jour les autres tâches de la même affaire.
 *
 * Pré-requis : le serveur de dev doit tourner sur localhost:3003, avec des
 * identifiants administrateur (la suppression de l'affaire de test les exige).
 *
 * Usage :
 *   TEST_EMAIL=admin@example.com TEST_PASSWORD=xxx \
 *     node --test tests/api-affaire-propagation.test.js
 *
 * Sans identifiants, la suite est ignorée (comme tests/api-integration.test.js).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const API = process.env.API_URL || 'http://localhost:3003/api';
const TEST_EMAIL = process.env.TEST_EMAIL;
const TEST_PASSWORD = process.env.TEST_PASSWORD;

async function api(method, path, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data, ok: res.ok, headers: res.headers };
}

/**
 * Le login renvoie le JWT dans un cookie httpOnly `auth_token` (pas dans le
 * corps). On le relit et on l'utilise en `Authorization: Bearer`, ce qui évite
 * aussi le contrôle CSRF réservé aux requêtes à cookie.
 */
function tokenFromSetCookie(headers) {
  const cookies =
    typeof headers?.getSetCookie === 'function' ? headers.getSetCookie() : [headers?.get('set-cookie')];
  // Le nom dépend de COOKIE_NAME : `auth_token` en prod, `auth_token_dev` en dev.
  for (const cookie of cookies || []) {
    const match = /(?:^|,\s*)auth_token[^=]*=([^;]+)/.exec(cookie || '');
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

/** Les listes de tâches sont renvoyées en tableau ou sous `tasks` / `data`. */
function toList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.tasks)) return payload.tasks;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

const STAMP = Date.now().toString(36).toUpperCase();
const AFFAIRE_NUM = `AFTEST${STAMP}`;
const TODAY = new Date().toISOString().slice(0, 10);
const TITLES = {
  prep: `ZZ PROPAG PREPA ${STAMP}`,
  livr: `ZZ PROPAG LIVR ${STAMP}`,
};

describe(
  'Propagation lieu / client — affaire et tâches',
  { skip: !TEST_EMAIL || !TEST_PASSWORD },
  () => {
    let token;
    let affaire;
    const taskIds = [];

    async function readTasks() {
      const { status, data } = await api('GET', `/planning/tasks?date=${TODAY}`, { token });
      assert.equal(status, 200, 'GET /planning/tasks doit répondre 200');
      return toList(data).filter((task) => task.title === TITLES.prep || task.title === TITLES.livr);
    }

    async function createTask(title, section) {
      const { status, data } = await api('POST', '/planning/tasks', {
        token,
        body: {
          title,
          date: TODAY,
          period: 'AM',
          section,
          affaire_num: AFFAIRE_NUM,
        },
      });
      assert.equal(status, 201, `Création de la tâche « ${title} » : ${JSON.stringify(data)}`);
      assert.ok(data?.id, 'La tâche créée doit avoir un id');
      taskIds.push(data.id);
      return data;
    }

    before(async () => {
      const login = await api('POST', '/auth/login', {
        body: { email: TEST_EMAIL, password: TEST_PASSWORD },
      });
      assert.equal(login.status, 200, `Login échoué : ${JSON.stringify(login.data)}`);
      token = tokenFromSetCookie(login.headers) || login.data?.token;
      assert.ok(token, 'Token manquant (cookie auth_token et corps de réponse vides)');

      const created = await api('POST', '/affaires', {
        token,
        body: {
          numero_affaire: AFFAIRE_NUM,
          nom: `Affaire test propagation ${STAMP}`,
          type: 'Location',
          client: 'Client initial',
          interlocuteur: '',
          tel: '',
          fax: '',
          date_debut: TODAY,
          date_fin: TODAY,
          devis: '',
          adresse_livraison: '',
          titre: `Affaire test propagation ${STAMP}`,
          description: 'Créée par tests/api-affaire-propagation.test.js',
          google_event_id: '',
          event_name: '',
        },
      });
      assert.equal(created.status, 201, `Création affaire : ${JSON.stringify(created.data)}`);
      affaire = created.data;

      await createTask(TITLES.prep, 'prep_locations');
      await createTask(TITLES.livr, 'courses');

      const tasks = await readTasks();
      assert.equal(tasks.length, 2, 'Deux tâches de test doivent exister');
    });

    after(async () => {
      for (const id of taskIds) {
        await api('DELETE', `/planning/tasks/${id}`, { token });
      }
      if (affaire?.id) {
        await api('DELETE', `/affaires/${affaire.id}`, { token });
      }
    });

    it('changer le lieu et le client de l’affaire met à jour toutes ses tâches', async () => {
      const newLocation = `12 rue de la Propagation ${STAMP}, 42600 Montbrison`;
      const newClient = `Client propagé ${STAMP}`;

      // PUT /affaires écrase l'affaire entière : on repart de l'objet créé.
      const { numero_affaire: _num, ...rest } = affaire;
      const updated = await api('PUT', `/affaires/${affaire.id}`, {
        token,
        body: {
          ...rest,
          numero_affaire: AFFAIRE_NUM,
          client: newClient,
          adresse_livraison: newLocation,
        },
      });
      assert.equal(updated.status, 200, `Mise à jour affaire : ${JSON.stringify(updated.data)}`);

      const tasks = await readTasks();
      assert.equal(tasks.length, 2);
      for (const task of tasks) {
        assert.equal(
          task.location_address,
          newLocation,
          `Le lieu de l'affaire doit être copié sur la tâche « ${task.title} »`,
        );
        assert.equal(
          task.client_name,
          newClient,
          `Le client de l'affaire doit être copié sur la tâche « ${task.title} »`,
        );
      }
    });

    it('vider le lieu de l’affaire efface le lieu de ses tâches', async () => {
      const cleared = await api('PUT', `/affaires/${affaire.id}`, {
        token,
        body: { ...affaire, numero_affaire: AFFAIRE_NUM, adresse_livraison: '' },
      });
      assert.equal(cleared.status, 200, `Vidage du lieu : ${JSON.stringify(cleared.data)}`);

      const tasks = await readTasks();
      assert.equal(tasks.length, 2);
      for (const task of tasks) {
        assert.ok(
          !task.location_address,
          `Le lieu de la tâche « ${task.title} » doit être effacé (reçu : ${task.location_address})`,
        );
      }
    });

    it('changer le lieu d’une tâche met à jour les autres tâches de la même affaire', async () => {
      const taskLocation = `3 avenue du Partage ${STAMP}, 42100 Saint-Etienne`;

      const before = await readTasks();
      assert.equal(before.length, 2);
      const edited = before.find((task) => task.title === TITLES.prep);
      const sibling = before.find((task) => task.title === TITLES.livr);
      assert.ok(edited && sibling, 'Les deux tâches de test doivent être présentes');

      const put = await api('PUT', `/planning/tasks/${edited.id}`, {
        token,
        body: { location_address: taskLocation },
      });
      assert.equal(put.status, 200, `Mise à jour tâche : ${JSON.stringify(put.data)}`);

      const after = await readTasks();
      const editedAfter = after.find((task) => task.title === TITLES.prep);
      const siblingAfter = after.find((task) => task.title === TITLES.livr);

      assert.equal(editedAfter.location_address, taskLocation, 'La tâche modifiée garde le nouveau lieu');
      assert.equal(
        siblingAfter.location_address,
        taskLocation,
        'La tâche sœur de la même affaire doit recevoir le nouveau lieu',
      );
    });
  },
);
