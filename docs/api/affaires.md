# 📁 API Affaires

> **Version** : 1.0.0  
> **Sources** : `affairesRoutes.js` (montage, liste et CRUD), `affaireRouteHelpers.js`, `affaireOperationsRoutes.js`, `affaireLinksRoutes.js`, `affaireWorkflowRoutes.js`  
> **Dernière MÀJ** : 9 décembre 2026

---

## Organisation des fichiers

| Fichier | Routes |
|---------|--------|
| `affairesRoutes.js` | Liste et CRUD des affaires |
| `affaireRouteHelpers.js` | Helpers partagés (opérations, section préparation) |
| `affaireOperationsRoutes.js` | Opérations, compteurs personnel/tâches, détail mobile |
| `affaireLinksRoutes.js` | Liaisons entre affaires, synchro Google Events |
| `affaireWorkflowRoutes.js` | Statut, historique, template, dashboard, annotation BP |

---

## Endpoints

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/affaires` | ✅ | Liste affaires (cache 30s) + enrichissement automatique depuis réservations + counts batch (réservations, véhicules, personnel, BL, commandes) |
| GET | `/api/affaires/:id` | ✅ | Détail affaire + counts enrichis + BL/commandes liés |
| POST | `/api/affaires` | ✅🔑 | Crée affaire (link Google Calendar si fourni) |
| PUT | `/api/affaires/:id` | ✅🔑 | MAJ affaire (dates, client, contact). Propager le client et le lieu aux tâches, suivre un changement de numéro (voir plus bas). 409 si le numéro existe déjà |
| DELETE | `/api/affaires/:id` | ✅🔑 | Soft delete (marque inactive) |
| GET | `/api/affaires/personnel-counts` | ✅ | Comptage personnel assigné par affaire (toutes affaires) |

---

## Enrichissement automatique

Le GET liste détecte automatiquement les affaires depuis les réservations qui ont un numéro d'affaire, même si aucune entrée n'existe dans la table `affaires`. Cela permet un enrichissement progressif.

---

## Renumérotation d'une affaire

Le numéro d'affaire (`AF12345`) est recopié en texte dans beaucoup de tables.
Quand le `PUT /api/affaires/:id` change `numero_affaire`, toutes ces copies
sont réécrites dans la même transaction que la mise à jour de l'affaire :

| Table | Colonne |
|-------|---------|
| `task_assignments` | `affaire_num` |
| `bl_imports` | `affaire_id` |
| `dynamic_display_events` | `affaire_id` |
| `orders` | `affaire_id` |
| `order_items` | `source_affaire_id` |
| `quotes` | `affaire_id` |
| `equipment_assignments` | `affaire_id` |
| `material_requests` | `affaire_id` |
| `missions`, `trip_pauses`, `reservations` | `affaire` |
| `reservations` | `affaires` (tableau JSON) |
| `tracking_incident_tickets` | `affaire_num`, `affaire_name` |
| `planning_affaire_status`, `planning_hidden_affaires` | `numero_affaire` (clé primaire) |

Les clés numériques (`affaire_ref_id`, `affaire_id` entier, `affaire_links`,
`affaire_operations`, `affaire_history`) pointent sur `affaires.id` : elles ne
bougent pas. La comparaison ignore casse et espaces. Si le nouveau numéro
existe déjà, l'API répond `409` et rien n'est modifié.

Implémentation : `apps/api/services/planning/affaireRename.js`.

---

## Tables associées

| Table | Rôle |
|-------|------|
| `affaires` | Données affaires |
| `affaire_links` | Liens inter-affaires |
| `reservations` | Réservations liées (via `affaire` field) |
| `bl_imports` | Bons de livraison importés |
| `orders` | Commandes liées |
| `task_assignments` | Tâches de l'affaire (`affaire_num`) |
| `planning_affaire_status`, `planning_hidden_affaires` | Statut et visibilité dans le planning |
| `dynamic_display_events`, `quotes`, `missions`, `material_requests` | Autres copies du numéro |
