# 🔧 API Matériel & SAV

> **Version** : 1.0.0  
> **Sources** : `equipmentRoutes.js`, `equipmentUsageRoutes.js`, `equipmentSerializeRoutes.js`, `equipmentCategoriesRoutes.js`, `equipmentAssignmentsRoutes.js`, `equipmentListsRoutes.js`, `equipmentSavRoutes.js`  
> **Dernière MÀJ** : 18 décembre 2026

---

## Organisation des fichiers

| Fichier | Routes |
|---------|--------|
| `equipmentRoutes.js` | CRUD équipements (liste, détail, création, mise à jour, photo, suppression) |
| `equipmentUsageRoutes.js` | `POST /api/equipment/report`, `GET/POST /api/equipment/:id/usage-time` |
| `equipmentSerializeRoutes.js` | `POST /api/equipment/:id/serialize` (attribution d'UID ou scission) |
| `equipmentCategoriesRoutes.js` | `/api/equipment-categories` |
| `equipmentAssignmentsRoutes.js` | `/api/equipment-assignments` |
| `equipmentListsRoutes.js` | Listes favoris/surveillance, photos et zones de dépôt |
| `equipmentSavRoutes.js` | Tickets SAV |

---

## Catégories matériel

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/equipment-categories` | ✅ | Catégories hiérarchiques (famille→sous-famille→catégorie) |
| GET | `/api/equipment-categories/tree` | ✅ | Arbre complet avec parent_id |
| POST | `/api/equipment-categories` | ✅🔑 | Crée catégorie |
| PUT | `/api/equipment-categories/:id` | ✅🔑 | MAJ catégorie |
| DELETE | `/api/equipment-categories/:id` | ✅🔑 | Supprime (empêche si matériel rattaché) |

---

## Matériel

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/equipment` | ✅ | Filtres: status, category_id, search, zone, depot + assignations actives |
| GET | `/api/equipment/:id` | ✅ | Détail + historique assignations + tickets SAV |
| POST | `/api/equipment` | ✅🔑 | Crée matériel (auto-génère référence) |
| PUT | `/api/equipment/:id` | ✅🔑 | MAJ métadonnées |
| DELETE | `/api/equipment/:id` | ✅🔑 | Supprime (vérifie assignations actives) |

---

## Assignations matériel

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/equipment-assignments` | ✅ | Liste assignations (personne→matériel) |
| POST | `/api/equipment-assignments` | ✅ | Assigne matériel (empêche double assignation — Phase 3) |
| PUT | `/api/equipment-assignments/:id` | ✅ | MAJ dates assignation |
| DELETE | `/api/equipment-assignments/:id` | ✅ | Termine assignation |

---

## Tickets SAV

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/sav-tickets` | ✅ | Liste tickets (open, in_progress, closed) |
| POST | `/api/sav-tickets` | ✅ | Crée ticket SAV (alerte email) |
| PUT | `/api/sav-tickets/:id` | ✅ | MAJ statut (machine d'état validée — Phase 3) |
| DELETE | `/api/sav-tickets/:id` | ✅🔑 | Admin supprime |

---

## Listes matériel

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/equipment-lists` | ✅ | Listes nommées (ex: "Tournée Tech") |
| POST | `/api/equipment-lists` | ✅🔑 | Crée liste |
| PUT | `/api/equipment-lists/:id` | ✅🔑 | MAJ contenu liste |
| DELETE | `/api/equipment-lists/:id` | ✅🔑 | Supprime liste |

---

## Machine d'état SAV

```
open → in_progress → waiting_parts → in_progress → closed
  ↘                                                   ↗
    → ───────────── closed ──────────────────────────
```

Transitions validées côté serveur (Phase 3 — MED-W1).
