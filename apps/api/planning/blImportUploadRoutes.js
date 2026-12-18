// ═══════════════════════════════════════════════════════════════
// Module Planning — Upload d'un BL/BP
// Extrait de planning/blImportRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';
import fs from 'fs';

import { invalidateEntity, listCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { uploadBL } from '../middleware/upload.js';
import {
  copyBLToAttachments,
  enrichItemsFournisseur,
  extractAFFromFilename,
} from './blImportHelpers.js';

export function setupBLImportUploadRoutes(app, authenticateToken) {
  // ─── POST /api/planning/bl-imports ───
  // Multipart : fichier BL + champs parsed_data, affaire_id, etc.
  // Auto-crée l'affaire si elle n'existe pas, ou lie au BL si elle existe
  app.post(
    '/api/planning/bl-imports',
    authenticateToken,
    requireNotReadOnly,
    uploadBL.single('file'),
    (req, res) => {
      try {
        const { affaire_id, affaire_type, raw_text, parsed_data, status } = req.body;
        const file = req.file;

        if (!file && !raw_text) {
          return res
            .status(400)
            .json({ success: false, error: 'Un fichier ou du texte extrait est requis' });
        }

        // [AUDIT FIX I3] Valider parsed_data si présent
        if (parsed_data) {
          try {
            const test = typeof parsed_data === 'string' ? JSON.parse(parsed_data) : parsed_data;
            if (test && typeof test !== 'object') {
              return res
                .status(400)
                .json({ success: false, error: 'parsed_data doit être un objet JSON' });
            }
          } catch {
            return res
              .status(400)
              .json({ success: false, error: "parsed_data n'est pas du JSON valide" });
          }
        }

        const id = crypto.randomUUID().replace(/-/g, '');

        // Extraire les métadonnées enrichies du parsed_data
        let pd = null;
        let affaireTypeResolved = affaire_type || null;
        let docType = null,
          confidenceScore = null,
          sectionsData = null,
          fieldConfidence = null;
        if (parsed_data) {
          try {
            pd = typeof parsed_data === 'string' ? JSON.parse(parsed_data) : parsed_data;
            if (!affaireTypeResolved) affaireTypeResolved = pd.type || null;
            docType = pd.docType || null;
            // Fallback type depuis docType si non résolu
            if (!affaireTypeResolved && docType === 'bl_vente') affaireTypeResolved = 'Vente';
            if (!affaireTypeResolved && docType === 'bon_preparation')
              affaireTypeResolved = 'Prestation';
            confidenceScore = pd.confidence || null;
            sectionsData =
              pd.sections && pd.sections.length > 0 ? JSON.stringify(pd.sections) : null;
            fieldConfidence = pd._fieldConfidence ? JSON.stringify(pd._fieldConfidence) : null;
            // Enrichir les fournisseurs depuis les descriptions
            if (pd.items) enrichItemsFournisseur(pd.items);
          } catch (_) {
            /* ignore parse errors */
          }
        }
        // Fallback : utiliser pd.numero si affaire_id non fourni
        let linkedAffaireId = affaire_id || pd?.numero || null;
        // Filet de secours : extraire AFxxxxx du nom de fichier d'origine
        if (!linkedAffaireId && file?.originalname) {
          linkedAffaireId = extractAFFromFilename(file.originalname);
          if (linkedAffaireId) {
            logger.warn(
              `[bl-import] N° affaire "${linkedAffaireId}" récupéré du filename (parser PDF échec) : ${file.originalname}`,
            );
          }
        }
        // Refus d'insertion si aucun n° d'affaire identifié (évite les orphelins silencieux)
        if (!linkedAffaireId) {
          if (file?.path) {
            try {
              fs.unlinkSync(file.path);
            } catch (_) {
              /* ignore */
            }
          }
          return res.status(422).json({
            success: false,
            error:
              "Impossible d'identifier le n° d'affaire (ni dans le PDF, ni dans le nom de fichier). Renommez le fichier avec le pattern \"...AF12345...\" ou saisissez l'affaire manuellement.",
            filename: file?.originalname || null,
          });
        }
        let affaireCreated = false;
        let finalId,
          updated = false,
          bpItemsCount = 0;

        // [PHASE 4] Transaction atomique : affaire + bl_import + bp_items
        const atomicImport = db.transaction(() => {
          if (linkedAffaireId) {
            const existingAffaire = db
              .prepare('SELECT id, numero_affaire FROM affaires WHERE numero_affaire = ?')
              .get(linkedAffaireId);
            if (!existingAffaire) {
              // Créer l'affaire automatiquement à partir des données parsées
              try {
                const today = new Date().toISOString().slice(0, 10);

                // Extraire date_debut et date_fin depuis les sections si disponibles
                let dateDebut = pd?.date || pd?.dateLivraison || pd?.dateDebut || null;
                let dateFin = pd?.dateFin || null;
                if (pd?.sections && Array.isArray(pd.sections) && pd.sections.length > 0) {
                  for (const sec of pd.sections) {
                    const dmDebut = sec.dateDebut?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
                    if (dmDebut) {
                      const iso = `${dmDebut[3]}-${dmDebut[2]}-${dmDebut[1]}`;
                      if (!dateDebut || iso < dateDebut) dateDebut = iso;
                    }
                    const dmFin = sec.dateFin?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
                    if (dmFin) {
                      const iso = `${dmFin[3]}-${dmFin[2]}-${dmFin[1]}`;
                      if (!dateFin || iso > dateFin) dateFin = iso;
                    }
                  }
                }

                db.prepare(
                  `
            INSERT INTO affaires (numero_affaire, type, client, interlocuteur, tel, fax,
              date_debut, date_fin, devis, adresse_livraison, titre, description,
              created_by, modified_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
                ).run(
                  linkedAffaireId,
                  affaireTypeResolved || 'Prestation',
                  pd?.client || '',
                  pd?.interlocuteur || '',
                  pd?.tel || '',
                  pd?.fax || '',
                  dateDebut || today,
                  dateFin || '',
                  pd?.devis || '',
                  pd?.adresse || '',
                  pd?.nomAffaire || pd?.objet || '',
                  `Créée automatiquement depuis l'import BL ${file ? file.originalname : 'text-import'}`,
                  req.user.id,
                  req.user.id,
                );
                affaireCreated = true;
                // Invalider les caches pour que GET /api/affaires et planning-affaires retournent la nouvelle affaire
                invalidateEntity('affaires');
                listCache.invalidatePattern(/^planning-affaires/);
              } catch (affaireErr) {
                // Si erreur UNIQUE constraint (race condition), l'affaire a été créée entre-temps → OK
                if (!affaireErr.message?.includes('UNIQUE')) {
                  logger.error('Erreur création auto affaire:', affaireErr.message);
                }
              }
            } else if (affaireTypeResolved) {
              // L'affaire existe deja : appliquer le type choisi dans la modale BL
              // pour eviter de conserver un ancien type (ex: Prestation) par erreur.
              db.prepare(
                `UPDATE affaires
               SET type = ?, modified_by = ?, modified_at = CURRENT_TIMESTAMP
               WHERE numero_affaire = ?`,
              ).run(affaireTypeResolved, req.user.id, linkedAffaireId);
              invalidateEntity('affaires');
              listCache.invalidatePattern(/^planning-affaires/);
            }
          }

          // ── Dédoublonnage : si un import avec le même filename + affaire existe déjà, on le met à jour ──
          const existingFilename = file ? file.originalname : 'text-import';
          const existingImport = linkedAffaireId
            ? db
                .prepare('SELECT id FROM bl_imports WHERE affaire_id = ? AND filename = ?')
                .get(linkedAffaireId, existingFilename)
            : null;

          if (existingImport) {
            // ── UPDATE : mettre à jour l'import existant ──
            finalId = existingImport.id;
            updated = true;

            db.prepare(
              `
        UPDATE bl_imports SET
          file_path = ?, mime_type = ?, raw_text = ?, parsed_data = ?,
          status = ?, affaire_type = ?, doc_type = ?, confidence_score = ?,
          sections_data = ?, field_confidence = ?, created_by = ?, created_at = datetime('now')
        WHERE id = ?
      `,
            ).run(
              file ? file.filename : null,
              file ? file.mimetype : 'text/plain',
              raw_text || null,
              pd ? JSON.stringify(pd) : null,
              status || 'validated',
              affaireTypeResolved,
              docType,
              confidenceScore,
              sectionsData,
              fieldConfidence,
              req.user.id,
              finalId,
            );

            // Supprimer les anciens bp_items pour cet import
            db.prepare('DELETE FROM bp_items WHERE bl_import_id = ?').run(finalId);
          } else {
            // ── INSERT : nouvel import ──
            finalId = id;

            const stmt = db.prepare(`
        INSERT INTO bl_imports (id, affaire_id, filename, file_path, mime_type, raw_text, parsed_data, status, affaire_type, doc_type, confidence_score, sections_data, field_confidence, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `);

            stmt.run(
              finalId,
              linkedAffaireId,
              existingFilename,
              file ? file.filename : null,
              file ? file.mimetype : 'text/plain',
              raw_text || null,
              pd ? JSON.stringify(pd) : null,
              status || 'validated',
              affaireTypeResolved,
              docType,
              confidenceScore,
              sectionsData,
              fieldConfidence,
              req.user.id,
            );
          }

          // ═══ Auto-persist BP items with equipment matching ═══
          if (pd && Array.isArray(pd.items) && pd.items.length > 0) {
            try {
              const insertItem = db.prepare(`
          INSERT INTO bp_items (bl_import_id, equipment_id, reference, description, section, quantity, poids, volume, match_status, match_confidence, item_type)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
              // Matching contre la table equipment (matériel réel)
              const findExact = db.prepare('SELECT id FROM equipment WHERE reference = ? LIMIT 1');
              const findNorm = db.prepare(
                "SELECT id FROM equipment WHERE REPLACE(REPLACE(reference, '-', ''), ' ', '') = REPLACE(REPLACE(?, '-', ''), ' ', '') LIMIT 1",
              );
              // Matching partiel : ref BP contenue dans les refs equipment (ex: "DXR12" → "DXR12-")
              const findPartial = db.prepare(
                "SELECT id FROM equipment WHERE reference LIKE ? || '%' LIMIT 1",
              );

              const insertMany = db.transaction((items) => {
                for (const item of items) {
                  const ref = (item.reference || item.code || '').trim();
                  let equipmentId = null;
                  let matchStatus = 'unmatched';
                  let matchConf = 0;

                  if (ref) {
                    // 1. Exact match
                    const exact = findExact.get(ref);
                    if (exact) {
                      equipmentId = exact.id;
                      matchStatus = 'matched';
                      matchConf = 1.0;
                    } else {
                      // 2. Normalized (sans tirets/espaces)
                      const norm = findNorm.get(ref);
                      if (norm) {
                        equipmentId = norm.id;
                        matchStatus = 'matched';
                        matchConf = 0.8;
                      } else {
                        // 3. Partial prefix match (ex: "DXR12" → "DXR12-")
                        const partial = findPartial.get(ref);
                        if (partial) {
                          equipmentId = partial.id;
                          matchStatus = 'matched';
                          matchConf = 0.7;
                        } else if (ref.includes(' ')) {
                          // 4. Ref multi-mots : essayer chaque segment (ex: "YAMAHA QL5" → "QL5")
                          const parts = ref.split(/\s+/).filter((p) => p.length > 2);
                          for (const part of parts) {
                            const seg =
                              findExact.get(part) || findNorm.get(part) || findPartial.get(part);
                            if (seg) {
                              equipmentId = seg.id;
                              matchStatus = 'matched';
                              matchConf = 0.6;
                              break;
                            }
                          }
                        }
                      }
                    }
                  }

                  // Déterminer le type : 'article' si section VENTE/VTE, sinon 'materiel'
                  const sectionUpper = (item.section || '').toUpperCase();
                  const itemType =
                    sectionUpper === 'VENTE' || sectionUpper === 'VTE' ? 'article' : 'materiel';

                  insertItem.run(
                    finalId,
                    equipmentId,
                    ref || null,
                    item.description || null,
                    item.section || null,
                    item.quantity || 1,
                    item.poids || null,
                    item.volume || null,
                    matchStatus,
                    matchConf,
                    itemType,
                  );
                }
              });

              insertMany(pd.items);
              bpItemsCount = pd.items.length;
            } catch (bpErr) {
              logger.error('Erreur insertion bp_items:', bpErr.message);
            }
          }
        }); // fin atomicImport
        atomicImport();

        // Copier le PDF en pièce jointe de l'affaire (opération fichier, hors transaction)
        if (file && linkedAffaireId) copyBLToAttachments(file, linkedAffaireId);

        const created = db.prepare('SELECT * FROM bl_imports WHERE id = ?').get(finalId);
        res.status(updated ? 200 : 201).json({
          ...created,
          affaire_created: affaireCreated,
          bp_items_count: bpItemsCount,
          updated,
        });
      } catch (error) {
        logger.error('POST /api/planning/bl-imports error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
