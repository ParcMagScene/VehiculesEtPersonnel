# 📙 Documentation API — eM@g

> Référence complète de tous les endpoints REST du backend Express.js.
>
> L'inventaire exact des routes est contrôlé par `npm run audit:routes`.
> Base URL de développement : `http://localhost:3003/api`. En production, utiliser
> l'origine API configurée pour l'environnement déployé.

---

## Authentification

Toutes les routes marquées ✅ requièrent un JWT valide (cookie `auth_token` httpOnly).  
Les routes marquées 🔑 requièrent en plus le rôle `is_admin`.

---

## Modules API

| Module | Fichier source | Documentation |
|--------|---------------|---------------|
| Auth & Accès | `authRoutes.js`, `adminRoutes.js`, `adminAccountRoutes.js`, `adminAccessRoutes.js`, `adminUsersRoutes.js`, `adminSystemRoutes.js` | [auth.md](auth.md) |
| Actions personnelles | `personalActionsRoutes.js` | [personal-actions.md](personal-actions.md) |
| Véhicules & Réservations | `vehicleRoutes.js`, `vehicleFleetRoutes.js`, `reservationRequestRoutes.js`, `vehicleMaintenanceRoutes.js`, `vehicleRentalRoutes.js`, `vehiclePhotoRoutes.js`, `vehicleRouteHelpers.js` | [vehicles.md](vehicles.md) |
| Personnel & Planning | `personnelRoutes.js`, `personnelPersonsRoutes.js`, `personnelSkillsRoutes.js`, `personnelAvailabilitiesRoutes.js`, `personnelMissionsRoutes.js`, `personnelAssignmentsRoutes.js` | [personnel.md](personnel.md) |
| Matériel & SAV | `equipmentRoutes.js`, `equipmentUsageRoutes.js`, `equipmentSerializeRoutes.js`, `equipmentCategoriesRoutes.js`, `equipmentAssignmentsRoutes.js`, `equipmentListsRoutes.js`, `equipmentSavRoutes.js`, `savRoutes.js` | [equipment.md](equipment.md) |
| Affaires | `affairesRoutes.js`, `affaireRouteHelpers.js`, `affaireOperationsRoutes.js`, `affaireLinksRoutes.js`, `affaireWorkflowRoutes.js` | [affaires.md](affaires.md) |
| Commandes & Fournisseurs | `orders/` | [orders.md](orders.md) |
| Stock | `stockRoutes.js`, `stockCategoryRoutes.js`, `stockItemRoutes.js`, `stockMovementRoutes.js`, `stockImportRoutes.js`, `stockStatsRoutes.js` | [stock.md](stock.md) |
| Planning & Tâches | `planning/` | [planning.md](planning.md) |
| Suivi personnel | `suiviRoutes.js`, `suiviRecurringRoutes.js`, `suiviIncidentsRoutes.js`, `suiviSyntheseRoutes.js`, `suiviFicheRoutes.js` | [suivi.md](suivi.md) |
| Messagerie | `messagingRoutes.js` | [messaging.md](messaging.md) |
| Congés | `leaveRoutes.js`, `leaveRouteHelpers.js`, `leaveCatalogRoutes.js`, `leaveRequestRoutes.js`, `leaveWorkflowRoutes.js`, `leaveBalanceRoutes.js` | [leaves.md](leaves.md) |
| Annuaire | `annuaireRoutes.js`, `annuaireClientsRoutes.js`, `annuaireSuppliersRoutes.js`, `annuairePrestatairesRoutes.js`, `annuaireContactsRoutes.js`, `annuaireLookupsRoutes.js`, `annuaireSearchRoutes.js`, `annuaireGlobalSearchRoutes.js`, `annuaireImportRoutes.js`, `annuaireMatchingRoutes.js`, `annuaireHelpers.js` | [annuaire.md](annuaire.md) |
| Vidéo | `videoRoutes.js`, `videoCamerasRoutes.js`, `videoWebrtcRoutes.js`, `videoCaptureRoutes.js`, `videoAdminRoutes.js`, `videoTvRoutes.js`, `videoRouteHelpers.js`, `videoArchiveRoutes.js`, `videoDetectionRoutes.js`, `videoLiveRoutes.js`, `videoPlateRoutes.js`, `videoPresetsRoutes.js` | [video.md](video.md) |
| Affichage TV | `displayRoutes.js`, `display/contentRoutes.js`, `display/configRoutes.js`, `display/sneakyRoutes.js`, `display/tvStateRoutes.js`, `display/tvPublicRoutes.js`, `display/weatherGifsRoutes.js`, `display/legacyTvRoutes.js`, `display/shared.js` | [display.md](display.md) |
| Sonos | `sonosRoutes.js` | [sonos.md](sonos.md) |
| Pièces jointes | `attachmentsRoutes.js` | [attachments.md](attachments.md) |
| Catalogue fournisseurs | `supplierCatalogRoutes.js` | [supplier-catalog.md](supplier-catalog.md) |
| Inventaire | `inventoryRoutes.js`, `inventoryPriceHelpers.js`, `inventoryLocationRoutes.js`, `inventoryPriceRoutes.js`, `inventoryAnomalyRoutes.js`, `inventoryStatsRoutes.js` | [inventory.md](inventory.md) |
| Google OAuth2 | `googleRoutes.js` | [google.md](google.md) |
| 2FA TOTP | `totpRoutes.js` | [totp.md](totp.md) |
| Profil utilisateur | `profileRoutes.js` | [auth.md](auth.md#profil-utilisateur) |

---

## Conventions

- **Format réponse** : JSON `{ data?, error?, message? }`
- **Pagination** : `?page=1&limit=50` ou cursor-based `?cursor=<id>&limit=50`
- **Filtres** : Query params spécifiques par module
- **Erreurs** : HTTP standard (400, 401, 403, 404, 409, 500)
- **Rate limiting** : Auth 5/15min, sensible 10/15min, général 600/min

---

## Middlewares transversaux

| Middleware | Fichier | Rôle |
|-----------|---------|------|
| `authenticateToken` | `middleware/authenticate.js` | JWT + session DB (cache 30s) |
| `requireAdmin` | `middleware/authorize.js` | Vérifie `is_admin` |
| `xssSanitize` | `middleware/sanitize.js` | Nettoyage XSS entrées |
| `rateLimiter` | `config/rateLimiter.js` | Limitation débit |
| `corsMiddleware` | `config/cors.js` | CORS allowlist |
| `helmetMiddleware` | `config/helmet.js` | En-têtes sécurité |
| `verifyTvToken` | `middleware/tvAuth.js` | Auth client TV |
