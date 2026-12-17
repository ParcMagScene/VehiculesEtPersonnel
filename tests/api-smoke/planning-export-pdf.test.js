#!/usr/bin/env node
/**
 * Tests API — export PDF des tâches : regroupement par affaire et ordre du workflow.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';
import { PDFParse } from 'pdf-parse';

import db from '../../apps/api/database.js';
import { setupTaskRoutes } from '../../apps/api/planning/taskRoutes.js';
import {
  buildDailyPdfGroups,
  sortWeeklyAffaireRows,
} from '../../apps/api/services/planning/taskPdfLayout.js';

const DATE = '2099-06-01';
const AFFAIRE = 'AF99001';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { id: 1, isAdmin: true, permissions: {} };
  next();
}

function insertTask(id, { date = DATE, section, title, affaireNum = AFFAIRE, time = '' }) {
  db.prepare(
    `INSERT INTO task_assignments (id, date, section, title, affaire_num, time, status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
  ).run(id, date, section, title, affaireNum, time);
}

before(async () => {
  assert.equal(
    db.prepare('PRAGMA database_list').get()?.file,
    '',
    'Le test doit utiliser une base SQLite en mémoire',
  );
  db.prepare(
    'INSERT INTO affaires (numero_affaire, nom, client, adresse_livraison) VALUES (?, ?, ?, ?)',
  ).run(AFFAIRE, 'Affaire Test', 'Client Test', '1 rue du Test');
  insertTask('pdf-course', { section: 'courses', title: 'Etape livraison test', time: '08:00' });
  insertTask('pdf-chargement', {
    section: 'chargement',
    title: 'Etape chargement test',
    time: '07:00',
  });
  insertTask('pdf-prepa', {
    section: 'prep_prestations',
    title: 'Etape preparation test',
    time: '06:00',
  });
  insertTask('pdf-sans-affaire-course', {
    section: 'courses',
    title: 'Course isolee test',
    affaireNum: null,
    time: '09:00',
  });
  insertTask('pdf-sans-affaire-chargement', {
    section: 'chargement',
    title: 'Chargement isole test',
    affaireNum: null,
    time: '10:00',
  });

  const app = express();
  app.use(express.json());
  setupTaskRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('Export PDF des tâches — regroupement et workflow', () => {
  it('groupe les tâches par affaire et les trie dans l’ordre du workflow', () => {
    const sections = {
      prep_prestations: { label: 'Préparations Prestations' },
      chargement: { label: 'Chargement' },
      courses: { label: 'Courses' },
    };
    const sectionOrder = Object.keys(sections);
    const grouped = {
      prep_prestations: [
        {
          type: 'task',
          data: { id: 'pdf-prepa', section: 'prep_prestations', affaire_num: AFFAIRE },
        },
      ],
      chargement: [
        {
          type: 'task',
          data: { id: 'pdf-chargement', section: 'chargement', affaire_num: AFFAIRE },
        },
        {
          type: 'task',
          data: { id: 'pdf-standalone-chargement', section: 'chargement', affaire_num: null },
        },
      ],
      courses: [
        {
          type: 'task',
          data: { id: 'pdf-course', section: 'courses', affaire_num: AFFAIRE },
        },
        {
          type: 'task',
          data: { id: 'pdf-standalone-course', section: 'courses', affaire_num: null },
        },
      ],
    };

    const groups = buildDailyPdfGroups({ grouped, sectionOrder, sections, sectionColors: {} });

    assert.equal(groups[0].kind, 'affaire');
    assert.equal(groups[0].label, `Affaire ${AFFAIRE}`);
    assert.deepEqual(
      groups[0].items.map((item) => item.data.id),
      ['pdf-prepa', 'pdf-chargement', 'pdf-course'],
    );

    assert.deepEqual(
      groups.filter((group) => group.kind === 'section').map((group) => group.key),
      ['chargement', 'courses'],
    );
    assert.deepEqual(
      groups
        .filter((group) => group.kind === 'section')
        .flatMap((group) => group.items.map((item) => item.data.id)),
      ['pdf-standalone-chargement', 'pdf-standalone-course'],
    );
  });

  it('trie les lignes d’un bloc d’affaire hebdomadaire dans l’ordre du workflow', () => {
    const sorted = sortWeeklyAffaireRows([
      { id: 'course', workflowRank: 20, sortTime: '08:00' },
      { id: 'prepa', workflowRank: 10, sortTime: '09:00' },
      { id: 'chargement', workflowRank: 10, sortTime: '07:00' },
    ]);
    assert.deepEqual(
      sorted.map((row) => row.id),
      ['chargement', 'prepa', 'course'],
    );
  });

  it('produit un PDF avec un bloc Affaire et les tâches dans l’ordre du workflow', async () => {
    const res = await fetch(`${baseUrl}/api/planning/tasks/export-pdf?date=${DATE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskIds: [
          'pdf-course',
          'pdf-chargement',
          'pdf-prepa',
          'pdf-sans-affaire-course',
          'pdf-sans-affaire-chargement',
        ],
        eventIds: [],
        gcalEvents: [],
        affaireIds: [],
      }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/pdf/);

    const buffer = Buffer.from(await res.arrayBuffer());
    const parser = new PDFParse({ data: buffer });
    const parsed = await parser.getText();
    await parser.destroy();
    const text = parsed.text;

    assert.match(text, new RegExp(`Affaire ${AFFAIRE} \\(3\\)`));

    const indexPreparation = text.indexOf('Etape preparation test');
    const indexChargement = text.indexOf('Etape chargement test');
    const indexLivraison = text.indexOf('Etape livraison test');
    assert.ok(indexPreparation >= 0, 'titre préparation absent du PDF');
    assert.ok(indexChargement >= 0, 'titre chargement absent du PDF');
    assert.ok(indexLivraison >= 0, 'titre livraison absent du PDF');
    assert.ok(indexPreparation < indexChargement, 'la préparation doit précéder le chargement');
    assert.ok(indexChargement < indexLivraison, 'le chargement doit précéder la course');

    assert.match(text, /Chargement \(1\)/);
    assert.match(text, /Courses \(1\)/);
    assert.ok(
      text.indexOf('Chargement (1)') < text.indexOf('Courses (1)'),
      'la section Chargement doit précéder la section Courses',
    );
  });
});
