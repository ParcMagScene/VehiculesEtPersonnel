# Inventaire des routes d’écriture encore ouvertes à tout compte authentifié

> Relevé statique du 2026-12-04 sur `apps/api` :
> routes `POST`/`PUT`/`PATCH`/`DELETE` dont la chaîne de middlewares ne contient ni
> `requireAdmin`, ni `requireNotReadOnly`, ni `requireAnnuaireWrite`, ni une permission de
> module, ni un jeton TV. Un compte non administrateur, même en lecture seule pour les
> modules déjà gardés, peut donc appeler ces routes.

## Synthèse

| Niveau de garde | Routes |
|---|---|
| Admin (`requireAdmin`) | 145 |
| Annuaire (`requireAnnuaireWrite`) | 8 |
| Permission de module (catalogue, SAV, maintenance) | 2 |
| Jeton TV | 5 |
| Planning (`requireNotReadOnly`) | 40 |
| Affaires (`requireNotReadOnly`) | 11 |
| **Authentification seule (tout compte connecté)** | **167** |
| Aucune authentification | 9 |

Total des écritures analysées : **387** (382 au premier relevé, plus les 3 écritures
planning et les 2 écritures `affaires` oubliées puis gardées).

Les 9 écritures sans authentification sont volontaires : `POST /api/access-requests`
(formulaire public de demande d’accès), les routes `auth` de connexion / mot de passe
(`register`, `login-pin`, `forgot-password`, `check-reset`, `set-new-password`) et
`POST /api/security/csp-report` (collecte de rapports CSP). `register` et
`set-new-password` méritent une revue dédiée (création de compte et réinitialisation
sans authentification préalable).

## Répartition par module

| Module | Routes ouvertes |
|---|---|
| `planning` | 1 (export PDF, lecture) |
| `affaires` | 1 (annotation BP, lecture) |
| `suivi` | 10 |
| `inventory` | 10 |
| `display` | 9 |
| `messaging` | 7 |
| `supplier-articles` | 7 |
| `auth` | 6 |
| `google` | 6 |
| `equipment` | 5 |
| `orders` | 5 |
| `video` | 5 |
| `catalog` | 4 |
| `trip-details` | 4 |
| `leaves` | 4 |
| `users` | 4 |
| `flightcases` | 3 |
| `trucks` | 3 |
| `reservations` | 3 |
| `clients` | 3 |
| `controls` | 3 |
| `external-products` | 3 |
| `external-product-suppliers` | 3 |
| `labels` | 3 |
| `quotes` | 3 |
| `availabilities` | 3 |
| `assignments` | 3 |
| `v2/equipment` | 3 |
| `v2/sav` | 3 |
| `reservation-requests` | 3 |
| `equipment-lists` | 2 |
| `garages` | 2 |
| `material-requests` | 2 |
| `completion-alerts` | 2 |
| `suppliers` | 2 |
| `persons` | 2 |
| `missions` | 2 |
| `brands` | 2 |
| `v2/orders` | 2 |
| `v2/quotes` | 2 |
| `vehicle-photos` | 2 |
| `create-folder` | 1 |
| `upload-bl` | 1 |
| `upload-attachment` | 1 |
| `equipment-assignments` | 1 |
| `sav-tickets` | 1 |
| `equipment-photos` | 1 |
| `locations` | 1 |
| `personal-actions` | 1 |
| `prints` | 1 |
| `catalog-imports` | 1 |
| `v2/affaires` | 1 |
| `v2/conflicts` | 1 |
| `v2/equipment-assignments` | 1 |
| `v2/leaves` | 1 |
| `maintenances` | 1 |

## Détail

### `planning` (1)

Le module a été gardé : `requireNotReadOnly` est posé sur ses 34 routes d'écriture
(tâches, événements d'affichage, tâches récurrentes, affectations, calendriers iCal,
imports BL/BP), couvertes par `tests/api-smoke/planning-write-guard.test.js`.
Seule la route suivante reste sans garde, volontairement :

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/planning/tasks/export-pdf` | `apps/api/planning/taskRoutes.js:1592` |

`export-pdf` est un export en lecture (le même handler est aussi exposé en GET) : la
restreindre retirerait l'export PDF aux comptes lecture seule sans rien protéger.

Le premier relevé comptait 32 écritures planning ; trois manquaient et sont désormais
recensées et gardées : `DELETE /api/planning/bl-imports/:id`,
`POST /api/planning/bl-imports/batch` et `POST /api/planning/tasks/:id/merge`.

### `affaires` (1)

Le module a été gardé : `requireNotReadOnly` est posé sur ses 11 routes d'écriture
(affaires, opérations, liaisons entre affaires, transitions de statut, templates d'étapes,
synchro Google), couvertes par `tests/api-smoke/affaires-write-guard.test.js`. Seule la
route suivante reste sans garde, volontairement :

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/affaires/:id/bp/annotate` | `apps/api/affairesRoutes.js` |

`bp/annotate` n'écrit rien : c'est un agrégat en lecture (BP, réservations, personnel,
tâches) pour l'écran d'annotation, comme `export-pdf` côté planning. Le restreindre
retirerait cette consultation aux comptes lecture seule sans rien protéger.

Routes gardées :

| Méthode | Route |
|---|---|
| POST | `/api/affaires` |
| PUT | `/api/affaires/:id` |
| PATCH | `/api/affaires/:id/status` |
| POST | `/api/affaires/:id/apply-template` |
| POST | `/api/affaires/:id/operations` |
| PUT | `/api/affaires/:id/operations/:operationId` |
| DELETE | `/api/affaires/:id/operations/:operationId` |
| POST | `/api/affaires/:id/operations/from-bls` |
| POST | `/api/affaires/:id/links` |
| DELETE | `/api/affaires/:id/links/:linkId` |
| POST | `/api/affaires/sync-google-events` |

`DELETE /api/affaires/:id` reste réservé aux administrateurs (`requireAdmin`).

Le premier relevé comptait 10 écritures `affaires` ; deux manquaient et sont désormais
recensées et gardées : `PATCH /api/affaires/:id/status` et
`POST /api/affaires/:id/apply-template`.

### `suivi` (10)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/suivi/batch/pdf` | `apps/api/suiviRoutes.js:1016` |
| POST | `/api/suivi/batch/print` | `apps/api/suiviRoutes.js:1045` |
| POST | `/api/suivi/entries/:entryId/postpone` | `apps/api/suiviRoutes.js:1077` |
| POST | `/api/suivi/incidents/tickets` | `apps/api/suiviRoutes.js:515` |
| DELETE | `/api/suivi/incidents/tickets/:ticketId` | `apps/api/suiviRoutes.js:809` |
| POST | `/api/suivi/personal-auth` | `apps/api/authRoutes.js:821` |
| DELETE | `/api/suivi/recurring/:id` | `apps/api/suiviRoutes.js:330` |
| PUT | `/api/suivi/recurring/:id` | `apps/api/suiviRoutes.js:272` |
| POST | `/api/suivi/recurring/:personnelId` | `apps/api/suiviRoutes.js:210` |
| PATCH | `/api/suivi/tache/:tacheId` | `apps/api/suiviRoutes.js:358` |

### `inventory` (10)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/inventory/abc-classify` | `apps/api/inventoryRoutes.js:918` |
| PUT | `/api/inventory/anomalies/:id` | `apps/api/inventoryRoutes.js:529` |
| POST | `/api/inventory/anomalies/detect` | `apps/api/inventoryRoutes.js:555` |
| POST | `/api/inventory/count` | `apps/api/inventoryRoutes.js:655` |
| POST | `/api/inventory/locations` | `apps/api/inventoryRoutes.js:166` |
| DELETE | `/api/inventory/locations/:id` | `apps/api/inventoryRoutes.js:272` |
| PUT | `/api/inventory/locations/:id` | `apps/api/inventoryRoutes.js:216` |
| POST | `/api/inventory/price-engine/batch` | `apps/api/inventoryRoutes.js:403` |
| POST | `/api/inventory/prices` | `apps/api/inventoryRoutes.js:317` |
| POST | `/api/inventory/stats/refresh` | `apps/api/inventoryRoutes.js:904` |

### `display` (9)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/display/alerts/ack/:taskId` | `apps/api/taskAlertRoutes.js:424` |
| POST | `/api/display/media` | `apps/api/displayRoutes.js:687` |
| DELETE | `/api/display/media/:id` | `apps/api/displayRoutes.js:743` |
| POST | `/api/display/messages` | `apps/api/displayRoutes.js:795` |
| DELETE | `/api/display/messages/:id` | `apps/api/displayRoutes.js:883` |
| PUT | `/api/display/messages/:id` | `apps/api/displayRoutes.js:830` |
| PATCH | `/api/display/screens/:id/heartbeat` | `apps/api/displayRoutes.js:390` |
| POST | `/api/display/sonos-config` | `apps/api/sonosRoutes.js:1534` |
| POST | `/api/display/tv/test-alarm` | `apps/api/displayRoutes.js:2351` |

### `messaging` (7)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/messaging/conversations` | `apps/api/messagingRoutes.js:303` |
| POST | `/api/messaging/conversations/:id/messages` | `apps/api/messagingRoutes.js:440` |
| POST | `/api/messaging/conversations/:id/messages/file` | `apps/api/messagingRoutes.js:524` |
| POST | `/api/messaging/conversations/:id/participants` | `apps/api/messagingRoutes.js:696` |
| POST | `/api/messaging/conversations/:id/read` | `apps/api/messagingRoutes.js:682` |
| DELETE | `/api/messaging/messages/:id` | `apps/api/messagingRoutes.js:823` |
| PUT | `/api/messaging/messages/:id` | `apps/api/messagingRoutes.js:785` |

### `supplier-articles` (7)

| Méthode | Route | Source |
|---|---|---|
| DELETE | `/api/supplier-articles` | `apps/api/supplierCatalogRoutes.js:590` |
| DELETE | `/api/supplier-articles/:id` | `apps/api/supplierCatalogRoutes.js:619` |
| POST | `/api/supplier-articles/apply-unified-family` | `apps/api/supplierCatalogRoutes.js:968` |
| POST | `/api/supplier-articles/import` | `apps/api/supplierCatalogRoutes.js:439` |
| POST | `/api/supplier-articles/link-brand-ids` | `apps/api/supplierCatalogRoutes.js:950` |
| POST | `/api/supplier-articles/refresh-brands` | `apps/api/supplierCatalogRoutes.js:192` |
| POST | `/api/supplier-articles/taxonomy/apply` | `apps/api/supplierCatalogRoutes.js:815` |

### `auth` (6)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/auth/2fa/verify` | `apps/api/totpRoutes.js:233` |
| POST | `/api/auth/change-password` | `apps/api/adminRoutes.js:79` |
| POST | `/api/auth/login` | `apps/api/authRoutes.js:290` |
| POST | `/api/auth/logout` | `apps/api/authRoutes.js:519` |
| DELETE | `/api/auth/me/pin` | `apps/api/authRoutes.js:795` |
| POST | `/api/auth/refresh` | `apps/api/authRoutes.js:574` |

### `google` (6)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/google/calendars` | `apps/api/googleRoutes.js:177` |
| DELETE | `/api/google/disconnect` | `apps/api/googleRoutes.js:175` |
| POST | `/api/google/events` | `apps/api/googleRoutes.js:178` |
| DELETE | `/api/google/events/:eventId` | `apps/api/googleRoutes.js:182` |
| PATCH | `/api/google/events/:eventId` | `apps/api/googleRoutes.js:179` |
| POST | `/api/google/sync/pull-reservations` | `apps/api/googleRoutes.js:185` |

### `v2/planning` (0)

Même traitement que la v1 : les 6 écritures du namespace sont gardées par
`requireNotReadOnly` (`apps/api/v2/planningRoutes.js`) et couvertes par
`tests/api-smoke/v2/planning-write-guard.test.js`. Les lectures (tâches, événements,
affaires planning) restent ouvertes à tout compte authentifié.

| Méthode | Route | Garde |
|---|---|---|
| POST | `/api/v2/planning/tasks` | `requireNotReadOnly` |
| PUT | `/api/v2/planning/tasks/:id` | `requireNotReadOnly` |
| DELETE | `/api/v2/planning/tasks/:id` | `requireNotReadOnly` |
| POST | `/api/v2/planning/tasks/batch` | `requireNotReadOnly` |
| POST | `/api/v2/planning/tasks/clear-completed` | `requireNotReadOnly` |
| POST | `/api/v2/planning/tasks/rollover` | `requireNotReadOnly` |

### `equipment` (5)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/equipment` | `apps/api/equipmentRoutes.js:529` |
| PUT | `/api/equipment/:id` | `apps/api/equipmentRoutes.js:617` |
| PATCH | `/api/equipment/:id/photo` | `apps/api/equipmentRoutes.js:721` |
| POST | `/api/equipment/:id/usage-time` | `apps/api/equipmentRoutes.js:299` |
| POST | `/api/equipment/report` | `apps/api/equipmentRoutes.js:188` |

### `orders` (5)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/orders` | `apps/api/orders/ordersCoreRoutes.js:178` |
| PUT | `/api/orders/:id` | `apps/api/orders/ordersCoreRoutes.js:305` |
| POST | `/api/orders/:id/add-items` | `apps/api/orders/quotesRoutes.js:686` |
| POST | `/api/orders/generate-from-bl` | `apps/api/orders/quotesRoutes.js:561` |
| POST | `/api/orders/prepare-from-affaire` | `apps/api/orders/quotesRoutes.js:423` |

### `video` (5)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/video/cameras/:id/whep` | `apps/api/videoRoutes.js:377` |
| POST | `/api/video/presets` | `apps/api/videoRoutes.js:890` |
| DELETE | `/api/video/presets/:id` | `apps/api/videoRoutes.js:951` |
| PUT | `/api/video/presets/:id` | `apps/api/videoRoutes.js:917` |
| POST | `/api/video/sessions/:token/close` | `apps/api/videoRoutes.js:436` |

### `catalog` (4)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/catalog/equipment` | `apps/api/catalogRoutes.js:267` |
| DELETE | `/api/catalog/equipment/:id` | `apps/api/catalogRoutes.js:421` |
| PUT | `/api/catalog/equipment/:id` | `apps/api/catalogRoutes.js:340` |
| POST | `/api/catalog/equipment/match-references` | `apps/api/catalogRoutes.js:138` |

### `trip-details` (4)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/trip-details` | `apps/api/configRoutes.js:135` |
| DELETE | `/api/trip-details/:id` | `apps/api/configRoutes.js:302` |
| PUT | `/api/trip-details/:id` | `apps/api/configRoutes.js:230` |
| POST | `/api/trip-details/unlink` | `apps/api/configRoutes.js:409` |

### `leaves` (4)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/leaves` | `apps/api/leaveRoutes.js:410` |
| POST | `/api/leaves/:id/justification` | `apps/api/leaveRoutes.js:1163` |
| PUT | `/api/leaves/:id/sign` | `apps/api/leaveRoutes.js:1016` |
| POST | `/api/leaves/calculate` | `apps/api/leaveRoutes.js:330` |

### `users` (4)

| Méthode | Route | Source |
|---|---|---|
| PATCH | `/api/users/me` | `apps/api/profileRoutes.js:44` |
| DELETE | `/api/users/me/avatar` | `apps/api/profileRoutes.js:101` |
| POST | `/api/users/me/avatar` | `apps/api/profileRoutes.js:69` |
| PUT | `/api/users/me/preferences` | `apps/api/profileRoutes.js:131` |

### `flightcases` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/flightcases` | `apps/api/catalogRoutes.js:500` |
| DELETE | `/api/flightcases/:id` | `apps/api/catalogRoutes.js:594` |
| PUT | `/api/flightcases/:id` | `apps/api/catalogRoutes.js:549` |

### `trucks` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/trucks/models` | `apps/api/catalogRoutes.js:677` |
| DELETE | `/api/trucks/models/:id` | `apps/api/catalogRoutes.js:769` |
| PUT | `/api/trucks/models/:id` | `apps/api/catalogRoutes.js:718` |

### `reservations` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/reservations/:id/equipment` | `apps/api/catalogRoutes.js:847` |
| PATCH | `/api/reservations/:id/status` | `apps/api/vehicleRoutes.js:724` |
| DELETE | `/api/reservations/:reservationId/equipment/:linkId` | `apps/api/catalogRoutes.js:925` |

### `clients` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/clients` | `apps/api/clientsRoutes.js:52` |
| DELETE | `/api/clients/:id` | `apps/api/clientsRoutes.js:54` |
| PUT | `/api/clients/:id` | `apps/api/clientsRoutes.js:53` |

### `controls` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/controls` | `apps/api/controlesPeriodiquesRoutes.js:164` |
| PUT | `/api/controls/:id` | `apps/api/controlesPeriodiquesRoutes.js:203` |
| POST | `/api/controls/perform/:id` | `apps/api/controlesPeriodiquesRoutes.js:257` |

### `external-products` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/external-products` | `apps/api/eshopRoutes.js:167` |
| PUT | `/api/external-products/:id` | `apps/api/eshopRoutes.js:199` |
| POST | `/api/external-products/quote-pdf` | `apps/api/eshopRoutes.js:448` |

### `external-product-suppliers` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/external-product-suppliers` | `apps/api/eshopRoutes.js:258` |
| DELETE | `/api/external-product-suppliers/:id` | `apps/api/eshopRoutes.js:375` |
| PUT | `/api/external-product-suppliers/:id` | `apps/api/eshopRoutes.js:314` |

### `labels` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/labels/generate-one` | `apps/api/labelsRoutes.js:229` |
| POST | `/api/labels/lightburn/one` | `apps/api/labelsRoutes.js:326` |
| POST | `/api/labels/lightburn/plate` | `apps/api/labelsRoutes.js:256` |

### `quotes` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/quotes` | `apps/api/orders/quotesRoutes.js:84` |
| PUT | `/api/quotes/:id` | `apps/api/orders/quotesRoutes.js:182` |
| POST | `/api/quotes/:id/convert` | `apps/api/orders/quotesRoutes.js:296` |

### `availabilities` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/availabilities` | `apps/api/personnelRoutes.js:839` |
| DELETE | `/api/availabilities/:id` | `apps/api/personnelRoutes.js:1101` |
| PUT | `/api/availabilities/:id` | `apps/api/personnelRoutes.js:935` |

### `assignments` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/assignments` | `apps/api/personnelRoutes.js:1470` |
| DELETE | `/api/assignments/:id` | `apps/api/personnelRoutes.js:1667` |
| PUT | `/api/assignments/:id` | `apps/api/personnelRoutes.js:1582` |

### `v2/equipment` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/equipment/:id/assignments` | `apps/api/v2/equipmentAssignmentsRoutes.js:97` |
| PATCH | `/api/v2/equipment/:id/location` | `apps/api/v2/locationsRoutes.js:148` |
| POST | `/api/v2/equipment/:id/regenerate-uid` | `apps/api/v2/equipmentUidRoutes.js:113` |

### `v2/sav` (3)

| Méthode | Route | Source |
|---|---|---|
| PATCH | `/api/v2/sav/parts/:id/status` | `apps/api/v2/savRoutes.js:131` |
| POST | `/api/v2/sav/tickets/:id/parts` | `apps/api/v2/savRoutes.js:116` |
| POST | `/api/v2/sav/tickets/:id/transition` | `apps/api/v2/savRoutes.js:151` |

### `reservation-requests` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/reservation-requests` | `apps/api/vehicleRoutes.js:817` |
| PUT | `/api/reservation-requests/:id/approve` | `apps/api/vehicleRoutes.js:853` |
| PUT | `/api/reservation-requests/:id/reject` | `apps/api/vehicleRoutes.js:943` |

### `equipment-lists` (2)

| Méthode | Route | Source |
|---|---|---|
| DELETE | `/api/equipment-lists` | `apps/api/equipmentRoutes.js:1847` |
| POST | `/api/equipment-lists` | `apps/api/equipmentRoutes.js:1826` |

### `garages` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/garages` | `apps/api/garagesRoutes.js:25` |
| PUT | `/api/garages/:id` | `apps/api/garagesRoutes.js:51` |

### `material-requests` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/material-requests` | `apps/api/orders/materialRequestsRoutes.js:92` |
| DELETE | `/api/material-requests/:id` | `apps/api/orders/materialRequestsRoutes.js:443` |

### `completion-alerts` (2)

| Méthode | Route | Source |
|---|---|---|
| PUT | `/api/completion-alerts/:id/read` | `apps/api/orders/supplierDocumentsRoutes.js:441` |
| PUT | `/api/completion-alerts/mark-all-read` | `apps/api/orders/supplierDocumentsRoutes.js:454` |

### `suppliers` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/suppliers` | `apps/api/orders/suppliersRoutes.js:27` |
| PUT | `/api/suppliers/:id` | `apps/api/orders/suppliersRoutes.js:72` |

### `persons` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/persons` | `apps/api/personnelRoutes.js:133` |
| PUT | `/api/persons/:id` | `apps/api/personnelRoutes.js:225` |

### `missions` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/missions` | `apps/api/personnelRoutes.js:1263` |
| PUT | `/api/missions/:id` | `apps/api/personnelRoutes.js:1330` |

### `brands` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/brands/:id/aliases` | `apps/api/supplierCatalogRoutes.js:916` |
| POST | `/api/brands/resolve` | `apps/api/supplierCatalogRoutes.js:877` |

### `v2/orders` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/orders/:id/receptions` | `apps/api/v2/ordersRoutes.js:130` |
| POST | `/api/v2/orders/:id/transition` | `apps/api/v2/ordersRoutes.js:99` |

### `v2/quotes` (2)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/quotes/:id/convert-to-order` | `apps/api/v2/ordersRoutes.js:158` |
| POST | `/api/v2/quotes/:id/transition` | `apps/api/v2/ordersRoutes.js:114` |

### `vehicle-photos` (2)

| Méthode | Route | Source |
|---|---|---|
| DELETE | `/api/vehicle-photos/:filename` | `apps/api/vehicleRoutes.js:1641` |
| POST | `/api/vehicle-photos/upload` | `apps/api/vehicleRoutes.js:1622` |

### `create-folder` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/create-folder` | `apps/api/attachmentsRoutes.js:132` |

### `upload-bl` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/upload-bl` | `apps/api/attachmentsRoutes.js:149` |

### `upload-attachment` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/upload-attachment` | `apps/api/attachmentsRoutes.js:189` |

### `equipment-assignments` (1)

| Méthode | Route | Source |
|---|---|---|
| PUT | `/api/equipment-assignments/:id/return` | `apps/api/equipmentRoutes.js:1067` |

### `sav-tickets` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/sav-tickets/request` | `apps/api/equipmentRoutes.js:1266` |

### `equipment-photos` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/equipment-photos/upload` | `apps/api/equipmentRoutes.js:2009` |

### `locations` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/locations` | `apps/api/locationsRoutes.js:78` |

### `personal-actions` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/personal-actions/perform` | `apps/api/personalActionsRoutes.js:104` |

### `prints` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/prints` | `apps/api/printJournalRoutes.js:17` |

### `catalog-imports` (1)

| Méthode | Route | Source |
|---|---|---|
| DELETE | `/api/catalog-imports/:id` | `apps/api/supplierCatalogRoutes.js:632` |

### `v2/affaires` (1)

| Méthode | Route | Source |
|---|---|---|
| PATCH | `/api/v2/affaires/:numero_affaire` | `apps/api/v2/affairesRoutes.js:180` |

### `v2/conflicts` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/conflicts/check` | `apps/api/v2/conflictsRoutes.js:84` |

### `v2/equipment-assignments` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/equipment-assignments/:aid/release` | `apps/api/v2/equipmentAssignmentsRoutes.js:117` |

### `v2/leaves` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/leaves/calculate` | `apps/api/v2/leavesRoutes.js:91` |

### `maintenances` (1)

| Méthode | Route | Source |
|---|---|---|
| PUT | `/api/maintenances/:id` | `apps/api/vehicleRoutes.js:1152` |

## Ordre de traitement suggéré

1. **Planning** (40) et **Affaires** (11) : **fait** — `requireNotReadOnly` posé sur les
   écritures de ces modules, planning v1 (34) + v2 (6) et affaires (11), couvertes par
   `tests/api-smoke/planning-write-guard.test.js`,
   `tests/api-smoke/v2/planning-write-guard.test.js` et
   `tests/api-smoke/affaires-write-guard.test.js` ; `export-pdf` et `bp/annotate` restent
   ouverts (lecture).
2. **Personnel / Suivi** (19) : congés, fiches quotidiennes, synthèses ; écritures RH à
   réserver aux comptes non lecture seule.
3. **Catalogue / Inventaire** (22) : stocks et prix ; `can_manage_catalog` existe déjà pour
   le catalogue fournisseur, à étendre aux prix et emplacements.
4. **Messagerie / Vidéo / Display** (19) : écritures de configuration et de médias.
5. **Reste** (~120) : appliquer `requireNotReadOnly` au fil de l’eau, module par module.

La garde générique recommandée est `requireNotReadOnly` (comptes lecture seule refusés,
aucun changement pour les autres) ; les permissions de module (`can_manage_*`) restent
pour les modules dont l’écriture doit être explicitement déléguée.
