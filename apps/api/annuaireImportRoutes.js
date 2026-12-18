// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Import CSV (clients, fournisseurs, contacts)
// et statistiques globales (GET /api/annuaire/stats).
// Extrait de annuaireRoutes.js.
// ═══════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { normalizePhone } from './annuaireHelpers.js';
import db from './database.js';
import logger from './logger.js';
import { contactsImportSchema, validate } from './schemas/imports.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ═══════════════════════════════════════════════════════════════
// IMPORT CSV
// ═══════════════════════════════════════════════════════════════
export function setupAnnuaireImportRoutes(app, authenticateToken, requireAdmin) {
  // POST /api/annuaire/import/clients-csv — Import Clients Locmat
  app.post('/api/annuaire/import/clients-csv', authenticateToken, requireAdmin, (req, res) => {
    try {
      const csvPath = path.join(__dirname, '..', '..', 'public', 'imports', 'Clients Locmat.csv');
      if (!fs.existsSync(csvPath))
        return res.status(404).json({ success: false, error: 'Fichier CSV introuvable' });

      const raw = fs.readFileSync(csvPath, 'utf-8');
      const lines = raw.split(/\r?\n/).filter((l) => l.trim());
      // Skip line 0 (title "liste Clients Mag") and line 1 (header)
      const dataLines = lines.slice(2);

      let imported = 0,
        skipped = 0,
        errors = 0;
      const insertOrUpdate = db.prepare(`
        INSERT INTO clients (code_libre, name, postal_code, city, phone, notes, is_active, type)
        VALUES (?, ?, ?, ?, ?, ?, 1, 'client')
        ON CONFLICT(code_libre) DO UPDATE SET
          name = excluded.name,
          postal_code = excluded.postal_code,
          city = excluded.city,
          phone = COALESCE(excluded.phone, clients.phone),
          notes = COALESCE(excluded.notes, clients.notes)
      `);

      const importTransaction = db.transaction(() => {
        for (const line of dataLines) {
          try {
            const parts = line.split(';').map((p) => p.trim());
            const [codeFree, name, cp, ville, tel, commentaire] = parts;
            if (!codeFree || !name) {
              skipped++;
              continue;
            }

            // Normaliser téléphone
            let phone = (tel || '').replace(/[^0-9+]/g, '');
            if (phone.length === 9 && !phone.startsWith('0')) phone = '0' + phone;
            if (phone.length < 9) phone = null;

            insertOrUpdate.run(
              codeFree,
              name,
              cp || null,
              ville || null,
              phone,
              commentaire || null,
            );
            imported++;
          } catch (_e) {
            errors++;
          }
        }
      });

      importTransaction();
      logger.info(
        `Import clients CSV: ${imported} importés, ${skipped} ignorés, ${errors} erreurs`,
      );
      res.json({ success: true, imported, skipped, errors, total: dataLines.length });
    } catch (error) {
      logger.error('Import clients CSV:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/annuaire/import/suppliers-csv — Import Fournisseurs Locmat (format cassé)
  app.post('/api/annuaire/import/suppliers-csv', authenticateToken, requireAdmin, (req, res) => {
    try {
      const csvPath = path.join(
        __dirname,
        '..',
        '..',
        'public',
        'imports',
        'Fournisseurs Locmat.csv',
      );
      if (!fs.existsSync(csvPath))
        return res.status(404).json({ success: false, error: 'Fichier CSV introuvable' });

      const raw = fs.readFileSync(csvPath, 'utf-8');
      const lines = raw
        .replace(/\r/g, '')
        .split('\n')
        .filter((l) => l.trim());
      // Skip header line
      const dataLines = lines.slice(1);

      let imported = 0,
        skipped = 0,
        errors = 0;

      const insertOrUpdate = db.prepare(`
        INSERT INTO suppliers (code_libre, name, postal_code, city, phone, is_active, type)
        VALUES (?, ?, ?, ?, ?, 1, 'fournisseur')
        ON CONFLICT(code_libre) DO UPDATE SET
          name = excluded.name,
          postal_code = COALESCE(excluded.postal_code, suppliers.postal_code),
          city = COALESCE(excluded.city, suppliers.city),
          phone = COALESCE(excluded.phone, suppliers.phone)
      `);

      const importTransaction = db.transaction(() => {
        for (const line of dataLines) {
          try {
            // Remove quotes and split
            const parts = line.split(';').map((p) => p.replace(/^"|"$/g, '').trim());
            const code = parts[0];
            if (!code) {
              skipped++;
              continue;
            }

            // Get non-empty values after code
            const values = parts.slice(1).filter((v) => v !== '');
            if (values.length === 0) {
              skipped++;
              continue;
            }

            // Intelligent parsing: find postal code (5 digits), phone (10 digits or 2-digit groups)
            let name = '';
            let postalCode = null;
            let city = '';
            let phone = null;

            let phase = 'name'; // name -> postal -> city -> phone

            for (let i = 0; i < values.length; i++) {
              const val = values[i];

              if (phase === 'name') {
                // Check if this is a 5-digit postal code
                if (/^\d{5}$/.test(val)) {
                  postalCode = val;
                  phase = 'city';
                  continue;
                }
                // Check if this looks like the start of a phone (10 digits)
                if (/^0\d{9}$/.test(val)) {
                  phone = val;
                  phase = 'done';
                  continue;
                }
                // Check if this is a 2-digit number that could be phone start
                if (
                  /^0[1-9]$/.test(val) &&
                  i + 3 < values.length &&
                  values.slice(i, i + 5).every((v) => /^\d{2}$/.test(v))
                ) {
                  phone = values.slice(i, i + 5).join('');
                  phase = 'done';
                  break;
                }
                // Otherwise it's part of the name
                name += (name ? ' ' : '') + val;
              } else if (phase === 'city') {
                // Check for 10-digit phone
                if (/^0\d{9}$/.test(val)) {
                  phone = val;
                  phase = 'done';
                  continue;
                }
                // Check for 2-digit phone start
                if (/^0[1-9]$/.test(val)) {
                  // Collect consecutive 2-digit numbers
                  const phoneDigits = [];
                  let j = i;
                  while (j < values.length && /^\d{2,3}$/.test(values[j])) {
                    phoneDigits.push(values[j]);
                    j++;
                  }
                  const candidate = phoneDigits.join('');
                  if (candidate.length >= 10 && candidate.startsWith('0')) {
                    phone = candidate.substring(0, 10);
                    phase = 'done';
                    break;
                  }
                }
                // Otherwise it's part of city
                city += (city ? ' ' : '') + val.replace(/-/g, '-');
              }
            }

            if (!name) {
              skipped++;
              continue;
            }

            // Normalize phone
            if (phone) {
              phone = phone.replace(/[^0-9]/g, '');
              if (phone.length === 9 && !phone.startsWith('0')) phone = '0' + phone;
              if (phone.length !== 10) phone = null;
            }

            insertOrUpdate.run(code, name, postalCode, city || null, phone);
            imported++;
          } catch (_e) {
            errors++;
          }
        }
      });

      importTransaction();
      logger.info(
        `Import fournisseurs CSV: ${imported} importés, ${skipped} ignorés, ${errors} erreurs`,
      );
      res.json({ success: true, imported, skipped, errors, total: dataLines.length });
    } catch (error) {
      logger.error('Import fournisseurs CSV:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ─── POST /api/annuaire/import/contacts-csv — Import contacts depuis données CSV uploadées ───
  // [AUDIT FIX I2] Validation Zod mandatory
  app.post(
    '/api/annuaire/import/contacts-csv',
    authenticateToken,
    requireAdmin,
    validate(contactsImportSchema),
    (req, res) => {
      try {
        const { data, mode = 'import' } = req.body;

        /**
         * Parse un nom "NOM Prénom" en { lastName, firstName }.
         * Gère : "DUPONT Jean-Marie", "Aline", "YES HIGH TECH Sylvie", "wagogne sarah"
         */
        function parseName(raw) {
          if (!raw) return { lastName: '', firstName: '' };
          const trimmed = raw.trim();
          if (!trimmed) return { lastName: '', firstName: '' };

          const parts = trimmed.split(/\s+/);
          if (parts.length === 1) {
            // Nom seul → on le met en last_name
            return { lastName: parts[0].toUpperCase(), firstName: '' };
          }

          // Détecter la frontière : les mots tout en majuscules sont le nom de famille
          let lastNameParts = [];
          let firstNameParts = [];
          let foundFirstName = false;

          for (const part of parts) {
            if (!foundFirstName && part === part.toUpperCase() && /[A-ZÀ-Ü]/.test(part)) {
              // Mot en majuscules → nom de famille
              lastNameParts.push(part);
            } else {
              foundFirstName = true;
              firstNameParts.push(part);
            }
          }

          // Si tout est en majuscules ou tout en minuscules, fallback : dernier mot = prénom
          if (firstNameParts.length === 0 && lastNameParts.length > 1) {
            const last = lastNameParts.pop();
            firstNameParts = [last.charAt(0).toUpperCase() + last.slice(1).toLowerCase()];
          }
          // Si aucun mot n'est en majuscules (tout en minuscules), fallback : premier mot = nom, reste = prénom
          if (lastNameParts.length === 0 && firstNameParts.length > 1) {
            lastNameParts = [firstNameParts.shift().toUpperCase()];
          }

          return {
            lastName: lastNameParts.join(' ') || trimmed.toUpperCase(),
            firstName: firstNameParts.join(' '),
          };
        }

        /** Parse une ligne CSV en objet contact */
        function parseContactRow(row) {
          const codeFree = (row.codeFree || row.code_libre || '').trim();
          const { lastName, firstName } = parseName(row.name || row.nom_prenom || '');
          let phone = normalizePhone(row.phone || row.telephone || '');
          let mobile = normalizePhone(row.mobile || row.portable || '');
          const email = (row.email || '').trim().toLowerCase() || null;

          // Téléphones trop courts → null
          if (phone && phone.replace(/[^0-9]/g, '').length < 9) phone = null;
          if (mobile && mobile.replace(/[^0-9]/g, '').length < 9) mobile = null;

          return { codeFree, lastName, firstName, phone, mobile, email };
        }

        // Mode preview : renvoyer un aperçu des 30 premières lignes parsées
        if (mode === 'preview') {
          const preview = data.slice(0, 30).map((row) => {
            const p = parseContactRow(row);
            return {
              code_libre: p.codeFree,
              last_name: p.lastName,
              first_name: p.firstName,
              phone: p.phone,
              phone2: p.mobile,
              email: p.email,
            };
          });
          return res.json({ preview, totalRows: data.length });
        }

        // Mode import
        let imported = 0,
          updated = 0,
          skipped = 0,
          errors = 0;

        // Vérifier si la colonne code_libre existe
        const hasCL = db
          .pragma('table_info(annuaire_contacts)')
          .some((c) => c.name === 'code_libre');

        const insertStmt = hasCL
          ? db.prepare(`
            INSERT INTO annuaire_contacts (code_libre, first_name, last_name, phone, phone2, email, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, datetime('now'))
            ON CONFLICT(code_libre) DO UPDATE SET
              first_name = COALESCE(NULLIF(excluded.first_name, ''), annuaire_contacts.first_name),
              last_name = excluded.last_name,
              phone = COALESCE(excluded.phone, annuaire_contacts.phone),
              phone2 = COALESCE(excluded.phone2, annuaire_contacts.phone2),
              email = COALESCE(excluded.email, annuaire_contacts.email),
              modified_at = datetime('now')
          `)
          : db.prepare(`
            INSERT INTO annuaire_contacts (first_name, last_name, phone, phone2, email, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
          `);

        // Essayer de rattacher les contacts C-xxx à un client existant
        const findClient = db.prepare('SELECT id FROM clients WHERE code_libre = ? LIMIT 1');
        const findExisting = db.prepare(
          'SELECT id FROM annuaire_contacts WHERE code_libre = ? LIMIT 1',
        );

        const importTransaction = db.transaction(() => {
          for (const row of data) {
            try {
              const p = parseContactRow(row);
              if (!p.lastName && !p.firstName) {
                skipped++;
                continue;
              }
              if (!p.lastName) {
                p.lastName = p.firstName;
                p.firstName = '';
              }

              // Optionnel : rattacher à un client si le code commence par C
              let clientId = null;
              if (p.codeFree && p.codeFree.startsWith('C')) {
                const client = findClient.get(p.codeFree);
                if (client) clientId = client.id;
              }

              if (hasCL && p.codeFree) {
                // Vérifier AVANT l'upsert si le contact existe déjà
                const alreadyExists = !!findExisting.get(p.codeFree);
                const info = insertStmt.run(
                  p.codeFree,
                  p.firstName || null,
                  p.lastName,
                  p.phone || null,
                  p.mobile || null,
                  p.email || null,
                );
                if (info.changes > 0) {
                  if (alreadyExists) {
                    updated++;
                  } else {
                    imported++;
                  }
                  // Rattacher au client si trouvé
                  if (clientId) {
                    db.prepare(
                      'UPDATE annuaire_contacts SET client_id = ? WHERE code_libre = ?',
                    ).run(clientId, p.codeFree);
                  }
                }
              } else {
                insertStmt.run(
                  p.firstName || null,
                  p.lastName,
                  p.phone || null,
                  p.mobile || null,
                  p.email || null,
                );
                imported++;
              }
            } catch (_e) {
              errors++;
            }
          }
        });

        importTransaction();
        logger.info(
          `Import contacts CSV: ${imported} créés, ${updated} mis à jour, ${skipped} ignorés, ${errors} erreurs`,
        );
        res.json({ success: true, imported, updated, skipped, errors, total: data.length });
      } catch (error) {
        logger.error('Import contacts CSV:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // GET /api/annuaire/stats — Statistiques globales
  app.get('/api/annuaire/stats', authenticateToken, (req, res) => {
    try {
      const stats = {
        clients: db
          .prepare(
            'SELECT COUNT(*) as total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active FROM clients',
          )
          .get(),
        suppliers: db
          .prepare(
            'SELECT COUNT(*) as total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active FROM suppliers',
          )
          .get(),
        prestataires: db
          .prepare(
            'SELECT COUNT(*) as total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active FROM prestataires',
          )
          .get(),
        contacts: db.prepare('SELECT COUNT(*) as total FROM annuaire_contacts').get(),
        locations: db.prepare('SELECT COUNT(*) as total FROM locations').get(),
      };
      res.json(stats);
    } catch (error) {
      logger.error('Annuaire stats:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
