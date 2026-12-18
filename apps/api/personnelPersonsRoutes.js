// ═══════════════════════════════════════════════════════════════
// Module Personnel — Routes personnes (CRUD /api/persons, import CSV
// et suppression en masse). Extraites de personnelRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { personSchema } from './schemas/crud.js';
import { personnelImportSchema, validate } from './schemas/imports.js';
import { numericIdSchema } from './schemas/paramsSchema.js';

// Champs « annuaire » sensibles : visibles/modifiables par les admins uniquement.
// Pour les non-admins : retirés des réponses GET et ignorés à l'écriture.
const SENSITIVE_PERSON_FIELDS = ['social_security_number', 'iban', 'hr_notes'];

const stripSensitive = (person) => {
  if (!person) return person;
  const out = { ...person };
  for (const f of SENSITIVE_PERSON_FIELDS) delete out[f];
  return out;
};

const isAdminUser = (user) => user?.role === 'admin';

// ═══ Garde d'écriture ═══
// Toutes les écritures de ce module (personnes, disponibilités, missions,
// affectations) portent `requireNotReadOnly` après `authenticateToken` : un
// compte en lecture seule est refusé (403), les autres profils sont inchangés.
// Les suppressions de personnes/missions restent réservées aux administrateurs
// (`requireAdmin`), comme les compétences et les postes.
export function setupPersonsRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/persons — Liste tout le personnel (avec compétences)
  app.get('/api/persons', authenticateToken, (req, res) => {
    try {
      const parsePositiveInt = (value, fallback) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
      };
      const parseNonNegativeInt = (value, fallback) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
      };

      const pageSize = Math.min(
        parsePositiveInt(req.query.pageSize ?? req.query.limit, 5000),
        5000,
      );
      const page = parsePositiveInt(req.query.page, 1);
      const hasOffset = req.query.offset !== undefined;
      const offset = hasOffset ? parseNonNegativeInt(req.query.offset, 0) : (page - 1) * pageSize;

      const persons = db
        .prepare('SELECT * FROM persons ORDER BY last_name, first_name LIMIT ? OFFSET ?')
        .all(pageSize, offset);

      // Charger toutes les compétences en une seule requête (évite N+1)
      const allSkills = db
        .prepare(
          `
        SELECT ps.person_id, ps.skill_id, ps.level, s.name, s.category
        FROM person_skills ps
        JOIN skills s ON s.id = ps.skill_id
      `,
        )
        .all();

      const skillsByPerson = {};
      for (const sk of allSkills) {
        if (!skillsByPerson[sk.person_id]) skillsByPerson[sk.person_id] = [];
        skillsByPerson[sk.person_id].push({
          skill_id: sk.skill_id,
          level: sk.level,
          name: sk.name,
          category: sk.category,
        });
      }

      const admin = isAdminUser(req.user);
      const enriched = persons.map((p) => {
        const base = admin ? p : stripSensitive(p);
        return { ...base, skills: skillsByPerson[p.id] || [] };
      });

      res.json(enriched);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/persons/:id — Détail d'une personne (compétences + dispos + affectations)
  app.get('/api/persons/:id', authenticateToken, (req, res) => {
    try {
      const person = db.prepare('SELECT * FROM persons WHERE id = ?').get(req.params.id);
      if (!person) return res.status(404).json({ success: false, error: 'Personne non trouvée' });

      person.skills = db
        .prepare(
          `
        SELECT ps.skill_id, ps.level, s.name, s.category
        FROM person_skills ps
        JOIN skills s ON s.id = ps.skill_id
        WHERE ps.person_id = ?
      `,
        )
        .all(person.id);

      person.availabilities = db
        .prepare('SELECT * FROM availabilities WHERE person_id = ? ORDER BY start_date')
        .all(person.id);

      person.assignments = db
        .prepare(
          `
        SELECT ma.*, m.title as mission_title, m.start_date as mission_start_date,
               m.end_date as mission_end_date, m.location_name as mission_location,
               m.status as mission_status
        FROM mission_assignments ma
        JOIN missions m ON m.id = ma.mission_id
        WHERE ma.person_id = ?
        ORDER BY m.start_date
      `,
        )
        .all(person.id);

      res.json(isAdminUser(req.user) ? person : stripSensitive(person));
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/persons — Créer une personne
  app.post(
    '/api/persons',
    authenticateToken,
    requireNotReadOnly,
    validate(personSchema),
    (req, res) => {
      try {
        const p = req.body;
        if (!p.first_name || !p.last_name) {
          return res
            .status(400)
            .json({ success: false, error: 'first_name et last_name sont requis' });
        }

        const admin = isAdminUser(req.user);
        const stmt = db.prepare(`
        INSERT INTO persons (first_name, last_name, email, phone, type, status,
          user_id, driver_id, license_types, certifications, contract_type, default_positions, notes, photo,
          address, postal_code, city, country,
          phone_personal, personal_email, birth_date,
          emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
          linkedin_url,
          social_security_number, iban, hr_notes,
          created_by, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

        const result = stmt.run(
          p.first_name,
          p.last_name,
          p.email || null,
          p.phone || null,
          p.type || 'permanent',
          p.status || 'active',
          p.user_id || null,
          p.driver_id || null,
          JSON.stringify(p.license_types || []),
          JSON.stringify(p.certifications || []),
          p.contract_type || null,
          p.default_positions || '[]',
          p.notes || null,
          p.photo || null,
          p.address || null,
          p.postal_code || null,
          p.city || null,
          p.country || null,
          p.phone_personal || null,
          p.personal_email || null,
          p.birth_date || null,
          p.emergency_contact_name || null,
          p.emergency_contact_phone || null,
          p.emergency_contact_relation || null,
          p.linkedin_url || null,
          admin ? p.social_security_number || null : null,
          admin ? p.iban || null : null,
          admin ? p.hr_notes || null : null,
          req.user.id,
          req.user.id,
        );

        // Ajouter les compétences si fournies
        if (p.skills && p.skills.length > 0) {
          const skillStmt = db.prepare(
            'INSERT OR IGNORE INTO person_skills (person_id, skill_id, level) VALUES (?, ?, ?)',
          );
          for (const skill of p.skills) {
            skillStmt.run(
              result.lastInsertRowid,
              skill.skill_id || skill.id,
              skill.level || 'intermédiaire',
            );
          }
        }

        addToHistory('person', result.lastInsertRowid, 'created', p, req.user.id, req.user.name);

        // Renvoyer l'objet complet
        let created = db.prepare('SELECT * FROM persons WHERE id = ?').get(result.lastInsertRowid);
        if (!admin) created = stripSensitive(created);
        created.skills = db
          .prepare(
            `
        SELECT ps.skill_id, ps.level, s.name, s.category
        FROM person_skills ps JOIN skills s ON s.id = ps.skill_id
        WHERE ps.person_id = ?
      `,
          )
          .all(created.id);

        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/persons/:id — Modifier une personne
  app.put(
    '/api/persons/:id',
    authenticateToken,
    requireNotReadOnly,
    validate({ params: numericIdSchema, body: personSchema }),
    (req, res) => {
      try {
        const p = req.body;
        const existing = db.prepare('SELECT * FROM persons WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Personne non trouvée' });

        const admin = isAdminUser(req.user);
        const stmt = db.prepare(`
        UPDATE persons SET
          first_name = ?, last_name = ?, email = ?, phone = ?,
          type = ?, status = ?, user_id = ?, driver_id = ?,
          license_types = ?, certifications = ?, contract_type = ?,
          default_positions = ?,
          notes = ?, photo = ?,
          show_in_planning = ?,
          address = ?, postal_code = ?, city = ?, country = ?,
          phone_personal = ?, personal_email = ?, birth_date = ?,
          emergency_contact_name = ?, emergency_contact_phone = ?, emergency_contact_relation = ?,
          linkedin_url = ?,
          social_security_number = ?, iban = ?, hr_notes = ?,
          modified_by = ?, modified_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);

        stmt.run(
          p.first_name || existing.first_name,
          p.last_name || existing.last_name,
          p.email ?? existing.email,
          p.phone ?? existing.phone,
          p.type || existing.type,
          p.status || existing.status,
          p.user_id ?? existing.user_id,
          p.driver_id ?? existing.driver_id,
          p.license_types ? JSON.stringify(p.license_types) : existing.license_types,
          p.certifications ? JSON.stringify(p.certifications) : existing.certifications,
          p.contract_type ?? existing.contract_type,
          p.default_positions !== undefined
            ? p.default_positions
            : existing.default_positions || '[]',
          p.notes ?? existing.notes,
          p.photo ?? existing.photo,
          p.show_in_planning !== undefined
            ? p.show_in_planning
              ? 1
              : 0
            : (existing.show_in_planning ?? 1),
          p.address ?? existing.address,
          p.postal_code ?? existing.postal_code,
          p.city ?? existing.city,
          p.country ?? existing.country,
          p.phone_personal ?? existing.phone_personal,
          p.personal_email ?? existing.personal_email,
          p.birth_date ?? existing.birth_date,
          p.emergency_contact_name ?? existing.emergency_contact_name,
          p.emergency_contact_phone ?? existing.emergency_contact_phone,
          p.emergency_contact_relation ?? existing.emergency_contact_relation,
          p.linkedin_url ?? existing.linkedin_url,
          admin
            ? (p.social_security_number ?? existing.social_security_number)
            : existing.social_security_number,
          admin ? (p.iban ?? existing.iban) : existing.iban,
          admin ? (p.hr_notes ?? existing.hr_notes) : existing.hr_notes,
          req.user.id,
          req.params.id,
        );

        // Mettre à jour les compétences si fournies
        if (p.skills !== undefined) {
          db.prepare('DELETE FROM person_skills WHERE person_id = ?').run(req.params.id);
          if (p.skills && p.skills.length > 0) {
            const skillStmt = db.prepare(
              'INSERT OR IGNORE INTO person_skills (person_id, skill_id, level) VALUES (?, ?, ?)',
            );
            for (const skill of p.skills) {
              skillStmt.run(
                req.params.id,
                skill.skill_id || skill.id,
                skill.level || 'intermédiaire',
              );
            }
          }
        }

        addToHistory('person', req.params.id, 'updated', p, req.user.id, req.user.name);

        // Renvoyer l'objet complet
        let updated = db.prepare('SELECT * FROM persons WHERE id = ?').get(req.params.id);
        if (!admin) updated = stripSensitive(updated);
        updated.skills = db
          .prepare(
            `
        SELECT ps.skill_id, ps.level, s.name, s.category
        FROM person_skills ps JOIN skills s ON s.id = ps.skill_id
        WHERE ps.person_id = ?
      `,
          )
          .all(updated.id);

        res.json(updated);
      } catch (error) {
        logger.error('PUT /api/persons/:id error:', error.message, error.code);
        const msg = error.message || 'Erreur serveur interne';
        res.status(500).json({ success: false, error: msg, code: error.code });
      }
    },
  );

  // DELETE /api/persons/:id — Supprimer une personne (admin)
  app.delete(
    '/api/persons/:id',
    authenticateToken,
    requireAdmin,
    validate({ params: numericIdSchema }),
    (req, res) => {
      try {
        const existing = db.prepare('SELECT * FROM persons WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Personne non trouvée' });

        db.prepare('DELETE FROM persons WHERE id = ?').run(req.params.id);
        addToHistory('person', req.params.id, 'deleted', null, req.user.id, req.user.name);

        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // POST /api/persons/import-csv — Import CSV Personnel avec détection des collisions
  app.post(
    '/api/persons/import-csv',
    authenticateToken,
    requireAdmin,
    validate(personnelImportSchema),
    (req, res) => {
      try {
        const { data, mode } = req.body;
        // data = tableau d'objets [{code_libre, nom, prenom, cp, ville, portable, type_csv}, ...]
        // mode = 'preview' | 'import'

        if (!data || !Array.isArray(data) || data.length === 0) {
          return res.status(400).json({ success: false, error: 'Données CSV vides' });
        }

        // Mapping des types CSV vers le modèle interne
        const TYPE_MAP = {
          salarié: { type: 'salarié', contract_type: null },
          salarie: { type: 'salarié', contract_type: null },
          intermittent: { type: 'contractuel', contract_type: 'intermittent' },
          'auto-entrepreneur': { type: 'contractuel', contract_type: 'auto-entrepreneur' },
          autoentrepreneur: { type: 'contractuel', contract_type: 'auto-entrepreneur' },
          permanent: { type: 'permanent', contract_type: null },
          stagiaire: { type: 'stagiaire', contract_type: null },
          contractuel: { type: 'contractuel', contract_type: null },
        };

        // Récupérer les personnes existantes pour détection de collisions
        const existingPersons = db.prepare('SELECT * FROM persons').all();

        // Créer des index de recherche
        const byCodeLibre = {};
        const byName = {};
        for (const p of existingPersons) {
          if (p.code_libre) byCodeLibre[p.code_libre.toUpperCase()] = p;
          const nameKey = `${(p.last_name || '').trim().toUpperCase()}||${(p.first_name || '').trim().toUpperCase()}`;
          if (!byName[nameKey]) byName[nameKey] = [];
          byName[nameKey].push(p);
        }

        // Analyser chaque ligne
        const analysis = [];
        const typeStats = {};
        let toCreate = 0,
          toUpdate = 0,
          conflicts = 0,
          skipped = 0;

        for (let i = 0; i < data.length; i++) {
          const row = data[i];
          const codeLibre = (row.code_libre || '').trim();
          const nom = (row.nom || '').trim();
          const prenom = (row.prenom || '').trim();
          const cp = (row.cp || '').trim();
          const ville = (row.ville || '').trim();
          const portable = (row.portable || '').trim();
          const typeCsv = (row.type_csv || '').trim().toLowerCase();

          if (!nom && !prenom) {
            skipped++;
            continue;
          }

          // Stats par type
          const typeLabel = (row.type_csv || '').trim();
          typeStats[typeLabel] = (typeStats[typeLabel] || 0) + 1;

          // Recherche de collision
          let collision = null;
          let collisionType = null;

          // 1. Par code_libre exact
          if (codeLibre && byCodeLibre[codeLibre.toUpperCase()]) {
            collision = byCodeLibre[codeLibre.toUpperCase()];
            collisionType = 'code_libre';
          }

          // 2. Par nom+prénom exact
          if (!collision) {
            const nameKey = `${nom.toUpperCase()}||${prenom.toUpperCase()}`;
            const matches = byName[nameKey];
            if (matches && matches.length > 0) {
              collision = matches[0];
              collisionType = 'nom_prenom';
            }
          }

          const mapped = TYPE_MAP[typeCsv] || { type: 'permanent', contract_type: null };

          const entry = {
            index: i,
            code_libre: codeLibre,
            nom,
            prenom,
            cp,
            ville,
            portable,
            type_csv: typeLabel,
            mapped_type: mapped.type,
            mapped_contract_type: mapped.contract_type,
            collision: collision
              ? {
                  id: collision.id,
                  first_name: collision.first_name,
                  last_name: collision.last_name,
                  phone: collision.phone,
                  type: collision.type,
                  code_libre: collision.code_libre,
                  collisionType,
                }
              : null,
            action: collision ? 'update' : 'create',
          };

          if (collision) {
            toUpdate++;
            if (
              collisionType === 'nom_prenom' &&
              codeLibre &&
              collision.code_libre &&
              collision.code_libre.toUpperCase() !== codeLibre.toUpperCase()
            ) {
              conflicts++;
              entry.action = 'conflict';
            }
          } else {
            toCreate++;
          }

          analysis.push(entry);
        }

        if (mode === 'preview') {
          return res.json({
            totalRows: data.length,
            toCreate,
            toUpdate,
            conflicts,
            skipped,
            typeStats,
            analysis,
            existingCount: existingPersons.length,
          });
        }

        // Mode import réel
        const insertStmt = db.prepare(`
        INSERT INTO persons (first_name, last_name, phone, type, status, contract_type, code_libre, postal_code, city, created_by, modified_by)
        VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
      `);

        const updateStmt = db.prepare(`
        UPDATE persons SET
          phone = COALESCE(?, phone),
          type = ?,
          contract_type = ?,
          code_libre = COALESCE(?, code_libre),
          postal_code = COALESCE(?, postal_code),
          city = COALESCE(?, city),
          modified_by = ?,
          modified_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);

        let created = 0,
          updated = 0,
          importSkipped = 0;

        const importAll = db.transaction(() => {
          for (const entry of analysis) {
            if (entry.action === 'conflict') {
              importSkipped++;
              continue;
            }

            const mapped = TYPE_MAP[(entry.type_csv || '').toLowerCase()] || {
              type: 'permanent',
              contract_type: null,
            };

            if (entry.action === 'create') {
              insertStmt.run(
                entry.prenom,
                entry.nom,
                entry.portable || null,
                mapped.type,
                mapped.contract_type || null,
                entry.code_libre || null,
                entry.cp || null,
                entry.ville || null,
                req.user.id,
                req.user.id,
              );
              created++;
            } else if (entry.action === 'update') {
              updateStmt.run(
                entry.portable || null,
                mapped.type,
                mapped.contract_type || null,
                entry.code_libre || null,
                entry.cp || null,
                entry.ville || null,
                req.user.id,
                entry.collision.id,
              );
              updated++;
            }
          }
        });

        importAll();

        addToHistory(
          'person',
          'bulk',
          'import_csv',
          { created, updated, skipped: importSkipped, total: data.length },
          req.user.id,
          req.user.name,
        );

        res.json({ created, updated, skipped: importSkipped });
      } catch (error) {
        logger.error('Erreur import CSV personnel:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/persons/bulk-delete — Suppression en masse (admin)
  app.post('/api/persons/bulk-delete', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { ids } = req.body;
      if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, error: "Liste d'ids requise" });
      }

      const deleteStmt = db.prepare('DELETE FROM persons WHERE id = ?');
      const deleteAll = db.transaction(() => {
        let deleted = 0;
        for (const id of ids) {
          const result = deleteStmt.run(id);
          if (result.changes > 0) deleted++;
        }
        return deleted;
      });

      const deleted = deleteAll();
      addToHistory('person', 'bulk', 'bulk_delete', { deleted, ids }, req.user.id, req.user.name);

      res.json({ success: true, deleted });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
