# 📒 API Annuaire

> **Version** : 1.0.0  
> **Sources** : `annuaireRoutes.js`, `annuaireClientsRoutes.js`, `annuaireSuppliersRoutes.js`, `annuairePrestatairesRoutes.js`, `annuaireContactsRoutes.js`, `annuaireLookupsRoutes.js`, `annuaireSearchRoutes.js`, `annuaireGlobalSearchRoutes.js`, `annuaireImportRoutes.js`, `annuaireMatchingRoutes.js`, `annuaireHelpers.js`  
> **Dernière MÀJ** : 18 décembre 2026

---

## Organisation des fichiers

Les routes `/api/annuaire/*` sont réparties dans `apps/api/` :

| Fichier | Routes |
|---------|--------|
| `annuaireRoutes.js` | Point d'entrée : ré-exporte tous les sous-modules |
| `annuaireClientsRoutes.js` | `/api/annuaire/clients` (GET/POST/PUT/DELETE) |
| `annuaireSuppliersRoutes.js` | `/api/annuaire/suppliers` (GET/POST/PUT/DELETE) |
| `annuairePrestatairesRoutes.js` | `/api/annuaire/prestataires` (GET/POST/PUT/DELETE) |
| `annuaireContactsRoutes.js` | `/api/annuaire/contacts` (GET/POST/PUT/DELETE) |
| `annuaireLookupsRoutes.js` | `/api/annuaire/ref/all` et CRUD `/api/annuaire/ref/:slug` (tables de référence) |
| `annuaireSearchRoutes.js` | `/api/annuaire/search` (recherche rapide toutes entités) |
| `annuaireGlobalSearchRoutes.js` | `/api/annuaire/global-search` (recherche multi-entités, liens et lieux) |
| `annuaireImportRoutes.js` | Import CSV clients/fournisseurs/contacts et `/api/annuaire/stats` |
| `annuaireMatchingRoutes.js` | `/api/annuaire/matching-*`, `entity-links` et `bulk-link-*` |
| `annuaireHelpers.js` | Helpers partagés : validation SIRET/TVA, normalisation téléphone, recherche paginée |

---

## Clients

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/annuaire/clients` | ✅ | Recherche paginée (nom, code_libre, email, tel, ville, CP, SIRET) |
| GET | `/api/annuaire/clients/:id` | ✅ | Détail client + contacts |
| POST | `/api/annuaire/clients` | ✅ | Crée client (valide SIRET Luhn 14 chiffres, TVA intra FR+11, normalise tel) |
| PUT | `/api/annuaire/clients/:id` | ✅ | MAJ + sync validation |
| DELETE | `/api/annuaire/clients/:id` | ✅🔑 | Empêche si contacts liés |

---

## Fournisseurs (enrichis)

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/annuaire/suppliers` | ✅ | Liste paginée |
| POST | `/api/annuaire/suppliers` | ✅ | Crée avec validation SIRET/TVA |
| PUT | `/api/annuaire/suppliers/:id` | ✅ | MAJ fournisseur |
| DELETE | `/api/annuaire/suppliers/:id` | ✅🔑 | Supprime fournisseur |

---

## Prestataires

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/annuaire/prestataires` | ✅ | Liste prestataires |
| POST | `/api/annuaire/prestataires` | ✅ | Crée prestataire |

---

## Contacts

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/annuaire/contacts` | ✅ | Liste paginée |
| POST | `/api/annuaire/contacts` | ✅ | Crée contact (lie à client/fournisseur/prestataire) |
| PUT | `/api/annuaire/contacts/:id` | ✅ | MAJ contact |
| DELETE | `/api/annuaire/contacts/:id` | ✅ | Supprime contact |

---

## Utilitaires

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/annuaire/lookups` | ✅ | Dropdowns: secteurs activité, structures juridiques, types service |
| GET | `/api/annuaire/search` | ✅ | Recherche FTS globale (toutes entités) |
| POST | `/api/annuaire/import` | ✅🔑 | Import CSV en masse (clients/fournisseurs/contacts) |

---

## Validations métier

- **SIRET** : 14 chiffres, algorithme de Luhn
- **TVA intracommunautaire** : Format FR + 11 chiffres
- **Téléphone** : Normalisation automatique format français
- **Code libre** : UNIQUE par client (identifiant métier)
