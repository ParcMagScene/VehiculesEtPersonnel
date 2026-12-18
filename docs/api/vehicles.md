# 🚗 API Véhicules & Réservations

> **Version** : 1.0.0  
> **Sources** : `vehicleRoutes.js`, `vehicleFleetRoutes.js`, `reservationRequestRoutes.js`, `vehicleMaintenanceRoutes.js`, `vehicleRentalRoutes.js`, `vehiclePhotoRoutes.js`, `vehicleRouteHelpers.js`  
> **Dernière MÀJ** : 18 décembre 2026

## Organisation des fichiers

Les routes `/api/vehicles*` sont réparties dans `apps/api/` :

| Fichier | Routes |
|---------|--------|
| `vehicleRoutes.js` | Montage + réservations |
| `vehicleFleetRoutes.js` | `/api/vehicles` (CRUD flotte) |
| `reservationRequestRoutes.js` | `/api/reservation-requests` (liste, création, approbation, refus) |
| `vehicleMaintenanceRoutes.js` | `/api/maintenances` (CRUD maintenances) |
| `vehicleRentalRoutes.js` | Historique, calcul de prix et reporting location |
| `vehiclePhotoRoutes.js` | `/api/vehicle-photos` (galerie, upload, suppression) |
| `vehicleRouteHelpers.js` | Helpers : calcul de prix location, droits maintenance |

---

## Véhicules

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/vehicles` | ✅ | Liste véhicules (cache 30s) + historique maintenance |
| GET | `/api/vehicles/:id` | ✅ | Détail véhicule + assignations liées |
| POST | `/api/vehicles` | ✅🔑 | Crée véhicule (auto-génère métriques trajet) |
| PUT | `/api/vehicles/:id` | ✅🔑 | MAJ véhicule (mapping camelCase→snake_case) |
| DELETE | `/api/vehicles/:id` | ✅🔑 | Supprime véhicule (cascade réservations) |

---

## Réservations

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/reservations` | ✅ | Liste réservations (cache 30s, LEFT JOIN vehicles) |
| POST | `/api/reservations` | ✅🔑 | Crée réservation (détection conflits chevauchement) |
| PUT | `/api/reservations/:id` | ✅🔑 | MAJ réservation + trip_details liés |
| DELETE | `/api/reservations/:id` | ✅🔑 | Supprime (cascade trip_details + trip_pauses) |

---

## Règles métier

- **Détection conflits** : Vérification chevauchement temporel avant approbation (Phase 2 sécurité)
- **Cache** : 30s sur GET listes, invalidé automatiquement sur mutation
- **Cascade** : Suppression véhicule → suppression réservations associées
- **trip_details** : Données trajet liées automatiquement à la réservation

---

## Tables associées

| Table | Rôle |
|-------|------|
| `vehicles` | Parc véhicules |
| `reservations` | Réservations véhicules |
| `trip_details` | Détails trajets |
| `trip_pauses` | Pauses trajets |
| `maintenances` | Historique maintenance |
