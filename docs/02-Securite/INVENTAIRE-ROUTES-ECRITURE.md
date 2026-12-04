# Inventaire des routes d’écriture encore ouvertes à tout compte authentifié

> Relevé statique du 2026-12-04 sur `apps/api` :
> routes `POST`/`PUT`/`PATCH`/`DELETE` dont la chaîne de middlewares ne contient ni
> `requireAdmin`, ni `requireNotReadOnly`, ni `requireAnnuaireWrite`, ni une permission de
> module, ni un jeton TV. Un compte non administrateur, même en lecture seule pour les
> modules déjà gardés, peut donc appeler ces routes.

## Synthèse

| Niveau de garde | Routes |
|---|---|
| Admin (`requireAdmin`) | 148 |
| Annuaire (`requireAnnuaireWrite`) | 8 |
| Permission de module (catalogue, SAV, maintenance) | 12 |
| Jeton TV | 6 |
| Planning (`requireNotReadOnly`) | 40 |
| Affaires (`requireNotReadOnly`) | 11 |
| Suivi (`requireNotReadOnly`) | 8 |
| Personnel (`requireNotReadOnly`) | 15 |
| Inventaire (`requireNotReadOnly`) | 11 |
| Réservations (`requireNotReadOnly`) | 3 |
| Messagerie (`requireNotReadOnly`) | 6 |
| Display (`requireNotReadOnly`) | 6 |
| Vidéo (`requireNotReadOnly`) | 3 |
| Matériel (`requireNotReadOnly`) | 10 |
| Véhicules (`requireNotReadOnly`) | 2 |
| Commandes (`requireNotReadOnly`) | 13 |
| v2 (hors calculs) (`requireNotReadOnly`) | 12 |
| Détails de trajet (`requireNotReadOnly`) | 5 |
| Contrôles (`requireNotReadOnly`) | 3 |
| Garages (`requireNotReadOnly`) | 2 |
| E-shop (`requireNotReadOnly`) | 5 |
| Pièces jointes (`requireNotReadOnly`) | 3 |
| Lieux (`requireNotReadOnly`) | 2 |
| Actions personnelles (contrôle en ligne) | 1 |
| **Authentification seule (tout compte connecté)** | **42** |
| Aucune authentification | 9 |

Total des écritures analysées : **396**, dont **386 réellement servies** (10 routes de
`catalogRoutes.js` sont définies mais jamais montées). Le premier relevé en comptait 382 ;
s'y ajoutent les écritures oubliées puis gardées : 3 planning, 2 `affaires`, 1 `suivi`,
2 congés, 1 `inventory`, 1 `equipment-assignments`, 1 `material-requests`, 1 `trip-details`, 1 `labels` et 1 `locations`.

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
| `suivi` | 3 (exports PDF + personal-auth) |
| `display` | 4 (heartbeat, sonos déprécié, 2 écritures écran TV) |
| `messaging` | 1 (marquage lu) |
| `auth` | 6 |
| `google` | 6 |
| `equipment` | 1 (rapport, lecture) |
| `task-alerts` | 1 (acquittement TV ou utilisateur) |
| `supplier-articles` | 1 (analyse sans import) |
| `video` | 3 (flux whep/close, relecture) |
| `leaves` | 1 (calcul) |
| `users` | 4 |
| `clients` | 3 |
| `completion-alerts` | 2 |
| `brands` | 1 (resolve, lecture) |
| `labels` | 4 (générations) |
| `prints` | 1 |
| `v2/conflicts` | 1 |
| `v2/leaves` | 1 (calcul) |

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

### `suivi` (3)

Le module a été gardé : `requireNotReadOnly` est posé sur ses 8 routes d'écriture
(récurrences, fiches quotidiennes, entrées, reports, tickets d'incidents), couvertes par
`tests/api-smoke/suivi-write-guard.test.js`. Les contrôles de propriété par personne
(`canManagePerson`) restent inchangés pour les autres profils.

Restent sans garde, volontairement :

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/suivi/batch/pdf` | `apps/api/suiviRoutes.js` |
| POST | `/api/suivi/batch/print` | `apps/api/suiviRoutes.js` |
| POST | `/api/suivi/personal-auth` | `apps/api/authRoutes.js` |

`batch/pdf` et `batch/print` sont des exports PDF de fiches (aucune écriture en base),
comme `export-pdf` côté planning et `bp/annotate` côté affaires. `personal-auth` est un
échange de PIN pour ouvrir une fiche de suivi : ce n'est pas une écriture métier, et le
fermer empêcherait un compte lecture seule de s'authentifier sur sa propre fiche.

Routes gardées :

| Méthode | Route |
|---|---|
| POST | `/api/suivi/recurring/:personnelId` |
| PUT | `/api/suivi/recurring/:id` |
| DELETE | `/api/suivi/recurring/:id` |
| PATCH | `/api/suivi/tache/:tacheId` |
| POST | `/api/suivi/incidents/tickets` |
| DELETE | `/api/suivi/incidents/tickets/:ticketId` |
| POST | `/api/suivi/entries/:entryId/postpone` |
| POST | `/api/suivi/:personnelId/:date` |

Le premier relevé comptait 9 écritures `suivi` dans `suiviRoutes.js` ; une manquait et est
désormais recensée et gardée : `POST /api/suivi/:personnelId/:date`. `PUT
/api/suivi/:ficheId/validate` reste réservé aux administrateurs (`requireAdmin`).

### `inventory` (0)

Le module a été gardé : `requireNotReadOnly` est posé sur ses 11 routes d'écriture,
couvertes par `tests/api-smoke/inventory-write-guard.test.js`.

| Méthode | Route |
|---|---|
| POST | `/api/inventory/locations` |
| PUT | `/api/inventory/locations/:id` |
| DELETE | `/api/inventory/locations/:id` |
| POST | `/api/inventory/prices` |
| POST | `/api/inventory/price-engine/batch` |
| POST | `/api/inventory/price-engine/fusion` |
| PUT | `/api/inventory/anomalies/:id` |
| POST | `/api/inventory/anomalies/detect` |
| POST | `/api/inventory/count` |
| POST | `/api/inventory/stats/refresh` |
| POST | `/api/inventory/abc-classify` |

Le premier relevé comptait 10 écritures inventaire ; une manquait et est désormais
recensée et gardée : `POST /api/inventory/price-engine/fusion`.

### `display` (2)

`requireNotReadOnly` est posé sur les médias (`POST`, `DELETE`), les messages (`POST`,
`PUT`, `DELETE`) et l'alarme de test (`POST /api/display/tv/test-alarm`), couverts par
`tests/api-smoke/messaging-display-video-write-guard.test.js`. Écrans, playlists,
templates et configuration restaient déjà réservés aux administrateurs.

Restent sans garde `requireNotReadOnly` :

| Méthode | Route | Pourquoi |
|---|---|---|
| PATCH | `/api/display/screens/:id/heartbeat` | Télémétrie (`last_seen` / statut) : la bloquer ferait passer les écrans pilotés par un compte lecture seule hors ligne. |
| POST | `/api/display/sonos-config` | Route dépréciée : répond `410 DEPRECATED_ENDPOINT` sans rien écrire. |

`POST /api/display/alerts/ack/:taskId` est gardée par `tvTokenOrUser` (jeton TV valide ou
JWT) : elle compte désormais dans la ligne « Jeton TV » de la synthèse.

### `messaging` (1)

`requireNotReadOnly` est posé sur les 6 écritures (conversation, message texte, message
fichier, participants, édition et suppression de message), couvertes par
`tests/api-smoke/messaging-display-video-write-guard.test.js`.

Reste ouverte : `POST /api/messaging/conversations/:id/read`, qui ne fait que mettre à jour
`last_read_at` pour l'utilisateur courant — c'est la contrepartie en lecture de la
messagerie, pas une écriture métier.

### `supplier-articles` (0)

Ces 7 écritures sont déjà gardées par la permission de module `requireCatalogAccess`
(admin ou `can_manage_catalog`), injectée en `requireWriteAccess` à
`setupSupplierCatalogRoutes` dans `apps/api/server.js`. Le premier relevé ne reconnaissait
pas ce nom de middleware et les comptait à tort comme ouvertes.

### `auth` (6)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/auth/2fa/verify` | `apps/api/totpRoutes.js` |
| POST | `/api/auth/change-password` | `apps/api/adminRoutes.js` |
| POST | `/api/auth/login` | `apps/api/authRoutes.js` |
| POST | `/api/auth/logout` | `apps/api/authRoutes.js` |
| DELETE | `/api/auth/me/pin` | `apps/api/authRoutes.js` |
| POST | `/api/auth/refresh` | `apps/api/authRoutes.js` |

Ces six routes ne touchent que la session ou les identifiants du compte connecté :
connexion, déconnexion, rafraîchissement de jeton, changement de son propre mot de passe,
retrait de son PIN, vérification 2FA. Les fermer empêcherait un compte en lecture seule de se
connecter ou de changer son mot de passe sans rien protéger côté données métier. Décision
documentée dans `setupAuthRoutes`.

### `google` (6)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/google/calendars` | `apps/api/googleRoutes.js` |
| DELETE | `/api/google/disconnect` | `apps/api/googleRoutes.js` |
| POST | `/api/google/events` | `apps/api/googleRoutes.js` |
| DELETE | `/api/google/events/:eventId` | `apps/api/googleRoutes.js` |
| PATCH | `/api/google/events/:eventId` | `apps/api/googleRoutes.js` |
| POST | `/api/google/sync/pull-reservations` | `apps/api/googleRoutes.js` |

Ces six routes ne font plus rien : le flux OAuth utilisateur a été remplacé par le Service
Account et elles répondent toutes 410 Gone (`oauthRemovedResponse`). Elles restent donc
sans `requireNotReadOnly` : aucune écriture n'est possible, et un compte lecture seule reçoit
le même 410 que les autres.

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

### `equipment` (1)

`requireNotReadOnly` est posé sur `POST /api/equipment`, `PUT /api/equipment/:id`,
`PATCH /api/equipment/:id/photo` et `POST /api/equipment/:id/usage-time`, ainsi que sur
les assignations, listes, demande de ticket SAV et photos d'équipement (voir ci-dessous).
Catégories, suppression/sérialisation d'équipement, suppression/renommage de photos et
zones de dépôt restent `requireAdmin` ; les tickets SAV restent derrière
`requireEquipmentMaintenanceAccess`. Le tout est couvert par
`tests/api-smoke/equipment-vehicles-write-guard.test.js`.

Reste ouverte, volontairement :

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/equipment/report` | `apps/api/equipmentRoutes.js` |

`report` renvoie les détails groupés des équipements sélectionnés : lecture seule, aucune
écriture, comme `export-pdf` et `bp/annotate`.

### `orders`, `quotes`, `suppliers`, `material-requests` (0)

`requireNotReadOnly` est posé sur les 13 écritures du domaine commandes : commandes
(`POST`, `PUT`, `add-items`, `prepare-from-affaire`, `generate-from-bl`), devis (`POST`,
`PUT`, `convert`), fournisseurs (`POST`, `PUT`) et demandes de matériel (`POST`, `PUT`,
`DELETE`). Couvertes par `tests/api-smoke/orders-write-guard.test.js`. Les suppressions
(commande, devis, fournisseur), le détachement et la validation d'une demande de matériel
restent réservés aux administrateurs.

Le premier relevé ne recensait que la création et la suppression d'une demande de matériel ;
`PUT /api/material-requests/:id` manquait et est désormais gardée.

### `video` (2)

Les presets de caméras (`POST`, `PUT`, `DELETE`) portent `requireNotReadOnly`, couverts par
`tests/api-smoke/messaging-display-video-write-guard.test.js`. Caméras CRUD, PTZ et tests
restaient déjà réservés aux administrateurs.

Restent ouvertes les deux routes du cycle de vie d'un flux :
`POST /api/video/cameras/:id/whep` (ouvre une session de visionnage, rate limit par
utilisateur) et `POST /api/video/sessions/:token/close` (la referme). C'est du visionnage en
lecture : les fermer empêcherait un compte lecture seule de voir les caméras.

### `catalog`, `flightcases`, `trucks` (0 — jamais montées)

Ces 10 écritures sont déclarées dans `apps/api/catalogRoutes.js` mais leurs fonctions de
montage (`setupCatalogRoutes`, `setupFlightcasesRoutes`, `setupTruckModelsRoutes`) ne sont
appelées nulle part : les routes ne sont pas servies, aucun client de `apps/web` ne les
appelle. Elles ne sont donc ni exposées ni à garder aujourd'hui ; si elles sont montées un
jour, passer `requireNotReadOnly` (ou `requireCatalogAccess`) en `requireWriteAccess`, comme
les routes `catalog`/`flightcases`/`trucks` l'attendent déjà.

Total des écritures analysées : **391**, dont ces 10 non montées → **381 réellement
servies**.

### `trip-details` (0)

Les cinq écritures (`POST`, `PUT`, `DELETE /:id`, `POST /link`, `POST /unlink`) portent
`requireNotReadOnly`, couverts par `tests/api-smoke/config-controls-write-guard.test.js`.

Le premier relevé ne recensait que le lien (`unlink`) et manquait `POST /api/trip-details/link` :
la route est bien gardée.

### `leaves` (1)

Le sous-module congés a été gardé : `requireNotReadOnly` est posé sur ses 5 routes
d'écriture (demande, décision, signature, annulation, justification), couvertes par
`tests/api-smoke/personnel-write-guard.test.js`. Reste ouverte, volontairement :

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/leaves/calculate` | `apps/api/leaveRoutes.js` |

`calculate` est un calcul de période (aucune écriture en base), comme
`/api/v2/leaves/calculate`. Les jours fériés et les soldes restent réservés aux
administrateurs (`requireAdmin`).

Le premier relevé comptait 4 écritures congés ; deux manquaient et sont désormais
recensées et gardées : `PUT /api/leaves/:id/decision` et `PUT /api/leaves/:id/cancel`.

### `users` (4)

| Méthode | Route | Source |
|---|---|---|
| PATCH | `/api/users/me` | `apps/api/profileRoutes.js` |
| DELETE | `/api/users/me/avatar` | `apps/api/profileRoutes.js` |
| POST | `/api/users/me/avatar` | `apps/api/profileRoutes.js` |
| PUT | `/api/users/me/preferences` | `apps/api/profileRoutes.js` |

Écritures libre-service : elles ne touchent que la fiche du compte connecté (nom, avatar,
préférences d'affichage). Un compte en lecture seule doit pouvoir les régler ; aucun effet
métier, aucun accès aux autres comptes. Les écritures sur un autre utilisateur
(`/api/users/:id/*`) restent `requireAdmin`. Décision documentée dans `setupProfileRoutes`.

### `reservations` (0)

Le module a été gardé : `requireNotReadOnly` est posé sur ses 3 routes d'écriture
(affectation d'équipement, retrait d'équipement, changement de statut), couvertes par
`tests/api-smoke/reservations-write-guard.test.js`. Pour le PATCH de statut, la garde
d'`apps/api/vehicleRoutes.js` réutilise le middleware injecté par `server.js`.

### `clients` (3)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/clients` | `apps/api/clientsRoutes.js` |
| DELETE | `/api/clients/:id` | `apps/api/clientsRoutes.js` |
| PUT | `/api/clients/:id` | `apps/api/clientsRoutes.js` |

Les écritures clients ont été déplacées vers l'annuaire : ces trois routes répondent 410 Gone
(`gone('/api/annuaire/clients')`) sans toucher la base. Elles restent ouvertes à
l'authentification seule, aucune écriture n'étant possible.

### `controls` (0)

`POST /api/controls`, `PUT /api/controls/:id` et `POST /api/controls/perform/:id` portent
`requireNotReadOnly`, couverts par `tests/api-smoke/config-controls-write-guard.test.js`. Le
référentiel de types, la suppression d'un contrôle et `recompute` restent `requireAdmin`.

### `external-products`, `external-product-suppliers` (0)

`requireNotReadOnly` est posé sur `POST`/`PUT /api/external-products` et sur
`POST`/`PUT`/`DELETE /api/external-product-suppliers` ; la suppression d'un produit reste
`requireAdmin`, couverts par `tests/api-smoke/garages-eshop-attachments-write-guard.test.js`.

Reste ouverte, volontairement :

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/external-products/quote-pdf` | `apps/api/eshopRoutes.js` |

`quote-pdf` produit un devis PDF à partir du corps de la requête, sans écrire en base.

### `labels` (4)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/labels/generate` | `apps/api/labelsRoutes.js` |
| POST | `/api/labels/generate-one` | `apps/api/labelsRoutes.js` |
| POST | `/api/labels/lightburn/one` | `apps/api/labelsRoutes.js` |
| POST | `/api/labels/lightburn/plate` | `apps/api/labelsRoutes.js` |

Ces quatre générations restent ouvertes, volontairement : elles lisent l'équipement et
produisent un PDF ou un SVG, sans aucun INSERT/UPDATE/DELETE dans `labelsRoutes.js`. Seule
`PUT /api/labels/serial/:id` (réédition d'un numéro de série) écrit, et elle est
`requireAdmin`. Le premier relevé omettait `POST /api/labels/generate`.


### `availabilities`, `assignments`, `persons`, `missions` (0)

Les 10 écritures de ces sous-modules sont gardées par `requireNotReadOnly`
(`apps/api/personnelRoutes.js`) et couvertes par
`tests/api-smoke/personnel-write-guard.test.js` : disponibilités (création, mise à
jour, suppression), missions (création, mise à jour), affectations (création, mise à
jour, suppression) et personnes (création, mise à jour). Les suppressions de
personnes/missions, l'import CSV, la suppression en lot, les compétences et les postes
restent réservés aux administrateurs ; l'approbation et le refus d'une disponibilité
aussi.

### `v2/*` — matériel, SAV, commandes, devis, affaires (0)

Les 12 écritures v2 restantes portent `requireNotReadOnly`, en plus de leur feature
flag `FEATURE_V2_*` :

| Domaine | Routes gardées |
|---|---|
| `v2/equipment` | `POST /:id/assignments`, `PATCH /:id/location`, `POST /:id/regenerate-uid` |
| `v2/sav` | `POST /tickets/:id/parts`, `PATCH /parts/:id/status`, `POST /tickets/:id/transition` |
| `v2/orders` | `POST /:id/transition`, `POST /:id/receptions` |
| `v2/quotes` | `POST /:id/transition`, `POST /:id/convert-to-order` |
| `v2/equipment-assignments` | `POST /:aid/release` |
| `v2/affaires` | `PATCH /:numero_affaire` |

Couvertes par `tests/api-smoke/v2-write-guard.test.js`. En production, ces namespaces
répondent déjà 404 `FEATURE_DISABLED` (flags off) : la garde s'applique dès leur
activation, sans surprise.


### `reservation-requests` (0)

`POST /api/reservation-requests` porte `requireNotReadOnly`. L'approbation et le refus
(`PUT /:id/approve`, `PUT /:id/reject`) vérifient `is_admin` en ligne dans le handler : ils
sont comptés dans la ligne « Admin » de la synthèse (le premier relevé ne lisait que la
chaîne de middlewares).

### `equipment-lists` (0)

`POST` et `DELETE /api/equipment-lists` (favoris / liste de veille) portent
`requireNotReadOnly`, couverts par `tests/api-smoke/equipment-vehicles-write-guard.test.js`.

### `garages` (0)

`POST /api/garages` et `PUT /api/garages/:id` portent `requireNotReadOnly` (suppression
`requireAdmin`), couverts par `tests/api-smoke/garages-eshop-attachments-write-guard.test.js`.


### `completion-alerts` (2)

Ces deux marquages de lecture restent ouverts, volontairement : ils ne modifient que l'état
`is_read` des alertes du compte courant (`WHERE recipient_id = req.user.id`), comme le
marquage lu des conversations. Les fermer retirerait la possibilité de faire disparaître ses
propres notifications à un compte lecture seule, sans rien protéger.



### `brands` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/brands/resolve` | `apps/api/supplierCatalogRoutes.js` |

`resolve` ne fait que normaliser un libellé de marque (`normalizeBrand`) : aucune écriture.
`POST /api/brands/:id/aliases`, lui, passe déjà par `requireWriteAccess` (permission
catalogue) et compte dans la ligne « Permission de module » de la synthèse.


### `vehicle-photos` (0)

`POST /api/vehicle-photos/upload` porte `requireNotReadOnly`. La suppression
(`DELETE /api/vehicle-photos/:filename`) vérifie `is_admin` en ligne dans le handler : elle
compte dans la ligne « Admin » de la synthèse.

### `create-folder`, `upload-bl`, `upload-attachment` (0)

Les trois écritures de `attachmentsRoutes.js` (création de dossier, upload de BL, upload de
pièce jointe) portent `requireNotReadOnly` : elles écrivent sur le disque.

### `equipment-assignments`, `sav-tickets`, `equipment-photos` (0)

`POST /api/equipment-assignments`, `PUT /api/equipment-assignments/:id/return`,
`POST /api/sav-tickets/request` et `POST /api/equipment-photos/upload` portent
`requireNotReadOnly`, couverts par `tests/api-smoke/equipment-vehicles-write-guard.test.js`.

Le premier relevé ne recensait que le retour d'assignation ; `POST
/api/equipment-assignments` (création d'une assignation) manquait et est désormais gardée.

### `locations` (0)

`POST /api/locations` et `PUT /api/locations/:id` portent `requireNotReadOnly`, couverts
par `tests/api-smoke/locations-profile-prints.test.js`. La mise à jour manquait au premier
relevé : elle a été trouvée par le contrôle systématique décrit ci-dessous.

### `personal-actions` (0)

`POST /api/personal-actions/perform` refuse déjà les comptes en lecture seule, mais le
contrôle est **en ligne** dans le handler : il intervient après l'authentification
personnelle (PIN ou mot de passe de la personne) et porte sur le compte *personnel* lié, pas
sur le compte de session. Il répond 403 « Compte en lecture seule — action impossible » et
journalise la tentative avec `error_code: 'READ_ONLY'`. `requireNotReadOnly` ne conviendrait
pas ici : la route reste accessible au compte Equipe, qui n'est pas lecture seule.

### `prints` (1)

`POST /api/prints` reste ouverte, volontairement : elle n'ajoute qu'une ligne d'audit
« document imprimé ». La fermer rendrait les impressions des comptes en lecture seule
invisibles dans le journal, alors qu'ils peuvent légitimement générer des PDF (exports et
étiquettes laissés ouverts). La consultation (`GET /api/prints`) reste `requireAdmin`.

### `catalog-imports` (0)

`DELETE /api/catalog-imports/:id` est déjà gardée par `requireCatalogAccess` (permission de
module `can_manage_catalog`), comme les écritures `supplier-articles`.

### `v2/conflicts` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/conflicts/check` | `apps/api/v2/conflictsRoutes.js:84` |

Malgré le verbe POST, cette route ne fait que calculer les conflits d'une personne sur une
période : lecture seule, laissée ouverte comme `POST /api/equipment/report`.

### `v2/leaves` (1)

| Méthode | Route | Source |
|---|---|---|
| POST | `/api/v2/leaves/calculate` | `apps/api/v2/leavesRoutes.js:91` |

Calcul de période en lecture seule, laissé ouvert comme son équivalent v1 (voir la
section `leaves`).

### `maintenances` (0)

`POST` et `PUT /api/maintenances` vérifient la permission maintenance
(`can_manage_vehicle_maintenance` ou l'ancienne `can_manage_maintenance`) en ligne via
`hasMaintenanceFullAccess`, et le `DELETE` passe par `requireMaintenanceAccess` : ces trois
écritures comptent dans la ligne « Permission de module » de la synthèse.

### Écritures pilotées par un écran, un flux ou un calcul (contrôle systématique)

Un relevé automatique de toutes les routes d'écriture (`app.post|put|patch|delete` dont la
chaîne de middlewares ne contient aucune garde) a été passé sur `apps/api`, `apps/api/v2` et
`apps/api/orders`. Il a confirmé les exceptions déjà documentées et mis au jour trois cas
supplémentaires, laissés ouverts volontairement :

| Route | Pourquoi elle reste ouverte |
|---|---|
| `POST /api/display/tv/complete-event`, `POST /api/display/tv/uncomplete-event` | Appelées par un écran authentifié par jeton TV (`verifyTvToken` + `tvWriteLimiter`) : aucun compte utilisateur auquel appliquer `read_only`. Elles n'écrivent qu'une ligne dans `display_completed_events`. |
| `POST /api/display/alerts/ack/:taskId` | Accepte un jeton TV *ou* un JWT et n'écrit qu'un acquittement personnel (`task_alert_acks`), comme le marquage lu d'une conversation. |
| `POST /api/video/cameras/:id/playback`, `POST /api/video/tv/cameras/:id/whep` | Ouvrent un flux WHEP (aucune donnée métier), la variante TV s'authentifiant par jeton d'écran. |
| `POST /api/supplier-articles/analyze` | Calcule des métriques sur les articles transmis, sans `db.prepare`. |

Le relevé signale aussi `POST /api/catalog/equipment/match-references`, qui appartient à
`catalogRoutes.js` : routes **jamais montées** (code mort, voir la note de synthèse).

## Ordre de traitement suggéré

1. **Planning** (40) et **Affaires** (11) : **fait** — `requireNotReadOnly` posé sur les
   écritures de ces modules, planning v1 (34) + v2 (6) et affaires (11), couvertes par
   `tests/api-smoke/planning-write-guard.test.js`,
   `tests/api-smoke/v2/planning-write-guard.test.js` et
   `tests/api-smoke/affaires-write-guard.test.js` ; `export-pdf` et `bp/annotate` restent
   ouverts (lecture).
2. **Suivi** (8) et **Personnel** (15) : **fait** — récurrences, fiches, reports et
   tickets d'incidents, puis congés, personnes, missions, disponibilités et affectations
   gardés par `requireNotReadOnly`, couverts par
   `tests/api-smoke/suivi-write-guard.test.js` et
   `tests/api-smoke/personnel-write-guard.test.js` ; exports PDF, `personal-auth` et les
   deux routes de calcul de congés restent ouverts.
3. **Inventaire** (11) et **Catalogue** (3) : **fait** — inventaire gardé par
   `requireNotReadOnly` (`tests/api-smoke/inventory-write-guard.test.js`) ; côté
   catalogue, les écritures `supplier-articles`/`catalog-imports` étaient déjà gardées par
   `can_manage_catalog`, `catalog`/`flightcases`/`trucks` ne sont pas montées, et les 3
   écritures de réservation sont désormais gardées
   (`tests/api-smoke/reservations-write-guard.test.js`).
4. **Messagerie / Vidéo / Display** (15) : **fait** — messages et médias, alarme de test et
   presets caméras gardés par `requireNotReadOnly`, couverts par
   `tests/api-smoke/messaging-display-video-write-guard.test.js` ; marquage lu, heartbeat,
   `sonos-config` déprécié et cycle de vie des flux restent ouverts.
5. **Matériel / Véhicules** (12) : **fait** — équipement, assignations, listes, demande SAV,
   photos d'équipement et de véhicule, demandes de réservation gardés par
   `requireNotReadOnly`, couverts par
   `tests/api-smoke/equipment-vehicles-write-guard.test.js` ; `POST /api/equipment/report`
   reste ouvert (lecture).
6. **Commandes** (13) : **fait** — commandes, devis, fournisseurs et demandes de matériel
   gardés par `requireNotReadOnly`, couverts par
   `tests/api-smoke/orders-write-guard.test.js`.
7. **v2 restant** (12) : **fait** — matériel, SAV, commandes, devis et affaires v2 gardés par
   `requireNotReadOnly`, couverts par `tests/api-smoke/v2-write-guard.test.js` ;
   `v2/conflicts/check` et `v2/leaves/calculate` restent ouverts (calculs).
8. **Détails de trajet & contrôles** (8) : **fait** — `trip-details` et écritures de
   contrôles gardées par `requireNotReadOnly`, couvertes par
   `tests/api-smoke/config-controls-write-guard.test.js`.
9. **Garages, e-shop, pièces jointes** (10) : **fait** — gardées par `requireNotReadOnly`,
   couvertes par `tests/api-smoke/garages-eshop-attachments-write-guard.test.js`.
10. **Lieux et écritures libre-service** : **fait** — `POST /api/locations` gardée, couverte
    par `tests/api-smoke/locations-profile-prints.test.js` ; profil (`/api/users/me*`),
    journal d'impression et routes d'authentification documentés comme volontairement
    ouverts ; `personal-actions` protégée par un contrôle en ligne.
11. **Reste** (~42) : appliquer `requireNotReadOnly` au fil de l’eau, module par module
   (`google`, `trip-details`, profil utilisateur, `clients`, `controls`, `external-products`,
   `labels`, `garages`, `auth`, etc.).

La garde générique recommandée est `requireNotReadOnly` (comptes lecture seule refusés,
aucun changement pour les autres) ; les permissions de module (`can_manage_*`) restent
pour les modules dont l’écriture doit être explicitement déléguée.
