# Plan de corrections — système Vidéo

> **Version** : 1.1.0 — 11 décembre 2026
> **Source** : audit du système Vidéo (lecture de code, base PROD, état des services)
> **Statut** : lots 0, 1 et 1b faits le 11 décembre 2026 ; lots 2 à 6 à faire
> **Référence** : `docs/02-Securite/VIDEO_HARDENING.md`

---

## 1. Règles du chantier

- Chaque lot se fait d'abord en DEV (`:3003`, `:5174`, `/dev/`). PROD seulement sur demande.
- Un lot = un commit, message en français, scope `video`.
- Aucun lot ne touche `apps/web/src/components/planning/TaskPlanningPanel.css`.
- Aucune élévation de droits. Pour un réglage système, passer par `request_elevation`.
- `mediamtx.yml` est hors dépôt (`.gitignore:77`) et **généré** au démarrage depuis `mediamtx.yml.tpl`. Ne pas l'éditer à la main : modifier le modèle, puis `pm2 restart mediamtx`.
- Contrôle avant chaque commit : `npm run lint` puis `npm test`.

## 2. Les lots

### Lot 0 — Préparation (0,5 j)

1. Copier `mediamtx.yml` en `mediamtx.yml.bak-<date>` dans `/tmp`.
2. Relever l'état de départ : `lsof -nP -iTCP -sTCP:LISTEN | grep mediamtx`,
   `sqlite3 -readonly apps/api/vehicules.db "select status,count(*) from video_sessions group by status"`.
3. `can_manage_video` est retirée de la liste blanche des permissions : le module est
   réservé aux administrateurs, dans l'interface comme dans l'API.
4. Écrire le lot 0 dans le ticket, avec l'état de départ.

### Lot 1 — Fermer les accès (critique, 0,5 j)

| Action | Fichier |
|---|---|
| API MediaMTX sur loopback + authentification interne | `mediamtx.yml` |
| RTSP sur loopback | `mediamtx.yml` |
| WHEP `:8889` limité au LAN, jamais au WAN | `mediamtx.yml` + pare-feu |
| Aligner le canevas versionné | `mediamtx.yml.example` |

Vérifications :

- `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:9997/v3/config/paths/list` → 401 sans identifiant.
- `lsof` → plus de `*:9997` ni `*:8554`.
- Une caméra s'affiche en DEV. Le média WebRTC utilise le port UDP 8189 : le garder ouvert pour le LAN, sinon plus d'image.

Risque : fermer UDP 8189 coupe toute la vidéo. Retour arrière : restaurer le `.bak` et `pm2 restart mediamtx`.

**État au 11 décembre 2026 : fait.** L'API et le RTSP sont sur loopback, l'authentification est active, et MediaMTX n'écoute plus que sur l'adresse du réseau local. Détail dans le lot 1b ci-dessous.

#### Lot 1b — Authentification et démarrage automatique (fait, 1 j)

| Élément | État réel |
|---|---|
| API MediaMTX | `127.0.0.1:9997`, `authMethod: internal`, compte `emag-backend` (`api`, `read`) |
| RTSP | `127.0.0.1:8554` |
| WHEP et média | adresse IPv4 du réseau local, `8889` TCP et `8189` UDP |
| Appels du backend | en-tête Basic sur tous les appels à MediaMTX (`videoProxyService.js`) |
| Fermeture de session WHEP | URL absolue ; avant, l'URL relative échouait et la session restait ouverte |
| Configuration | `mediamtx.yml.tpl` + `scripts/render-mediamtx-config.mjs` → `mediamtx.yml` |
| Adresse locale | `apps/api/lanIp.js` (interface de la route par défaut, `/sbin/route`) ; surcharge `EMAG_LAN_IP` |
| Lanceur pm2 | `scripts/start-mediamtx.sh` ; `node` en chemin absolu, surcharge `MEDIAMTX_NODE` |
| Identifiants | `MEDIAMTX_USER` et `MEDIAMTX_PASSWORD` dans `.env` et `.env.development` |
| Contrôles faits | 401 sans identifiant, 200 avec, WHEP 200, 27 tests vidéo, démarrage avec `PATH=/usr/bin:/bin` |

Reste à faire pour ce lot : les règles `pf` (droits administrateur), et l'adresse en dur de `API_BASE_URL` et `ALLOWED_ORIGINS` dans `apps/api/.env`.

### Lot 2 — Droits cohérents (0,5 j)

1. `can_manage_video` est retirée de la liste blanche : aucune route ne l'utilisait et aucun écran ne l'affichait.
2. Toutes les routes utilisateur de `apps/api/videoRoutes.js` portent `requireAdmin` : écritures, WHEP, fermeture de session, snapshot, proxy-status, enregistrements et presets.
3. `verifyTvToken` reste seul sur les routes TV : un écran n'a pas de compte utilisateur.
4. Test : `tests/api-smoke/video-access-guard.test.js` monte les vraies routes avec le vrai `requireAdmin` et vérifie le 403 pour un compte non administrateur.

Vérification : `npm test --workspace=apps/web` et la suite `tests/api-smoke/`.

### Lot 3 — Clé et séparation DEV/PROD (0,5 j)

1. `VIDEO_CIPHER_KEY` ajoutée dans `apps/api/.env` (PROD), même valeur que DEV tant qu'aucun mot de passe n'est stocké. **Fait.**
2. Repli `.env.development` retiré : `videoProxyService.js` ne lit plus que `.env`. **Fait.**
3. Backend PROD lancé avec `NODE_ENV=production`. **Fait le 11/12/2026.**
   Effets mesurés avant la bascule :
   - `JWT_SECRET` : contrôle fatal au démarrage. Le secret PROD fait 96 caractères,
     il passe.
   - `VIDEO_CIPHER_KEY` : contrôle fatal déjà en place, la clé est présente.
   - Cookie du reset de mot de passe (`adminRoutes.js`) : prend le drapeau
     `Secure`. Le cookie de connexion (`authRoutes.js`) ne dépend pas de
     `NODE_ENV`, il suit `COOKIE_SECURE`.
   - Session inactive : rien ne change, `SESSION_IDLE_TIMEOUT_HOURS=24` est
     dans `.env` et le délai s'applique sans `NODE_ENV`.
   - `/api/health` affiche l'environnement ; Sentry passe en `production`
     (sans effet, `SENTRY_DSN` absent).
   - CORS, limites de débit, logs et choix du fichier `.env` : déjà en valeurs
     PROD, donc inchangés.
   Application : `NODE_ENV=production pm2 restart vehicules-backend --update-env`.
   Durabilité, deux sources :
   - `NODE_ENV=production` dans `apps/api/.env` (hors dépôt) : le backend le lit
     au démarrage, même si pm2 recrée le processus sans variable.
   - `pm2 save` : le dump (`~/.pm2/dump.pm2`) porte `NODE_ENV`, et le lanceur
     launchd `com.emag.pm2.plist` exécute `pm2 resurrect` au démarrage.
   Vérifié par `pm2 stop` puis `pm2 start` sans `--update-env` : `NODE_ENV`
   reste `production`, santé à 200, journal en `mode: production`.
   Contrôles après bascule : `/api/health` à 200, journal de démarrage en
   `mode: production` sans erreur fatale, et ouvertures de flux réelles en PROD
   (`start_stream` 200, paths `prod-cam-*` avec lecteurs).
   Non testé : connexion et reset de mot de passe, faute d'identifiant PROD.
   Retour arrière : `pm2 delete vehicules-backend:env.NODE_ENV` puis
   `pm2 restart vehicules-backend --update-env`.
4. Noms de flux préfixés : `VIDEO_STREAM_PREFIX` (`dev` / `prod`), via `streamNameFor` et `parseStreamName` dans `videoProxyService.js`. Tous les appels passent par ces deux fonctions. **Fait.**
5. Purger une fois les anciens paths `cam-*` / `playback-*` sans préfixe. **Fait** (nettoyage manuel après redémarrage).

Vérification : une caméra du DEV ne coupe plus une caméra PROD. Les deux écrans fonctionnent en même temps.

### Lot 4 — Nettoyage et supervision (1 j)

1. Fermer les sessions inactives depuis plus de 24 h. Au démarrage, puis toutes les 30 min. Même forme que `apps/api/server.js:694`.
2. Purger `video_access_logs` au-delà de 90 jours, une fois par jour. Ajouter un index sur `created_at`.
3. Contrôle MediaMTX en fin de déploiement : `scripts/safe-deploy.sh` interroge `127.0.0.1:9997/v3/config/paths/list` avec le compte du backend, et prévient si le proxy est arrêté ou refuse l'identifiant. **Fait.**
4. Signal de boucle de reconnexion : `trackStreamStart` compte les ouvertures du même flux par utilisateur et par minute, et écrit un avertissement au-delà de 8. **Fait.**

Vérification : les 135 sessions actives tombent à un nombre réel. Le journal cesse de grossir sans limite.

### Lot 5 — Fiabilité de l'écran (2 j)

1. Négociation WHEP unique : `apps/web/src/hooks/useWhepSession.js`, utilisé par `useWebRTCStream.js` (direct) et `PlaybackPanel.jsx` (relecture). Une seule négociation à la fois ; `RTCPeerConnection` et la session serveur sont fermés au stop, en cas d'erreur et au démontage. **Fait.**
2. Relecture : ajouter `controls`, la pause et la barre de temps. **Fait.** `PlaybackPanel.jsx` a un bouton Arrêter, un bouton pause/reprise, une barre de position dans le segment (`input[type=range]`, libellé, `aria-valuetext`) et le temps « position / durée du segment ». Sur un flux non déplaçable, le curseur reste informatif.
3. État proxy rafraîchi : `apps/web/src/hooks/useProxyStatus.js` relit `proxy-status` au montage, toutes les 30 s, et `CameraPlayerWebRTC` prévient le parent (`onStreamError`) pour recharger après une erreur de flux. Les demandes rapprochées sont regroupées (fenêtre de 300 ms, une requête à la fois) : une grille de 16 caméras en erreur ne déclenche qu'un appel, au lieu de 16. **Fait.**
4. « Tester » une caméra avec les valeurs du formulaire : `cameraTestSchema` côté API, `POST /api/video/cameras/:id/test` accepte les surcharges et n'écrit pas le statut dans ce cas, `CameraSettingsModal` envoie le formulaire. **Fait.**
5. PTZ : arrêt garanti. **Fait.** `stop` part sur `keyup`, sur `blur` de la fenêtre et sur `visibilitychange` (onglet caché), côté clavier (`VideoPanel.jsx`) et côté boutons (`CameraPTZControls.jsx` : `pointercancel`, `pointerup`, perte de capture, perte de focus). L'arrêt de sécurité de `usePTZ` reste à 5 s.
6. Son : bouton muet / actif au lieu de `muted` en dur.
7. Mémoire : `URL.revokeObjectURL` après chaque miniature, et versionner l'URL des vignettes. **Fait.** Les vignettes de preset passent par `api.getSnapshotUrl` (URL directe, sans URL objet) avec `?v=<dernière image>` ; les URL objet des captures (`getSnapshot`) sont libérées après 60 s, le temps que l'onglet charge l'image.
8. Presets : état `saving`, écran de chargement, garde sur `cameraIds`. **Fait.** `PresetPanel.jsx` désactive le bouton pendant la sauvegarde (« Sauvegarde… ») et bloque un double envoi, affiche « Chargement des presets… » avant la première réponse, et lit `cameraIds` avec `Array.isArray` (liste vide sinon).
9. Accessibilité : `aria-label` sur les boutons icônes, timeline utilisable au clavier. **Fait.** Libellés sur les boutons de `CameraPlayerWebRTC` (enregistrements, capture, reconnexion, plein écran, réessayer), de pagination et de rotation de `VideoPanel`, et de `PresetPanel`. Les segments de la timeline sont `role="button"`, `tabIndex=0`, lisible au clavier (Entrée ou Espace), avec un libellé « Lire le segment de HH:MM à HH:MM ».
10. Tests : ajouter des tests sur la négociation WHEP et sur `PresetPanel`.

> **Constat annexe (11/12/2026)** : `validate()` (`apps/api/schemas/imports.js`)
> ne reconnaissait pas les schémas zod au runtime. Il testait `_type`, une
> propriété de typage absente depuis zod 4 : le corps passait donc sans
> validation sur toutes les routes qui appellent `validate(xSchema)`.
> **Corrigé** : un schéma zod est maintenant reconnu à sa méthode `safeParse`.
> Vérifié par les tests de `tests/schemas.test.js` et par des appels réels sur
> DEV (corps invalide → 400 avec le détail du champ). Suite complète : 993/993.
> Le test `personnel-write-guard` envoyait un corps vide à
> `/api/leaves/calculate` : il envoie désormais des dates valides.
> Neuf routes validaient `req.body` avec `numericIdSchema` alors qu'elles
> visaient `req.params.id` : elles passent à `validateParams` (`:id` invalide
> → 400 « Paramètres invalides », `:id` absent → 404).

Vérification : à l'écran en DEV, sur une vraie caméra. Deux onglets ouverts puis fermés ne laissent aucune session `active` en base.

### Lot 6 — Documentation et garde-fous (0,5 j)

1. Mettre `docs/02-Securite/VIDEO_HARDENING.md` à l'état réel après les lots 1 à 3.
2. Ajouter `mediamtx.yml` à `scripts/backup-databases.sh` (copie de configuration, pas de secret en clair).
3. Écrire un `docs/04-Operations/RUNBOOK-VIDEO.md` : redémarrer MediaMTX, lire `/api/video/proxy-status`, vérifier une caméra.
4. Interdire la publication RTSP venue du LAN : le documenter et le tester.

## 3. Ordre et dépendances

| Ordre | Lot | Durée | Dépend de |
|---|---|---|---|
| 1 | 0 — Préparation | 0,5 j | — |
| 2 | 1 — Accès réseau | 0,5 j | 0 |
| 3 | 3 — Clé et séparation | 0,5 j | 1 |
| 4 | 2 — Droits | 0,5 j | 1 |
| 5 | 4 — Nettoyage et supervision | 1 j | 3 |
| 6 | 5 — Fiabilité écran | 2 j | 2 |
| 7 | 6 — Documentation | 0,5 j | 1 à 5 |

Total : environ 5,5 jours. Les lots 1 à 3 sont à faire avant toute ouverture du proxy hors du LAN.

État : lots 0, 1 et 1b faits le 11 décembre 2026. Lots 2 à 6 à faire.

## 4. Risques

| Risque | Effet | Parade |
|---|---|---|
| UDP 8189 fermé | Aucune image | Tester une caméra après chaque changement de pare-feu |
| Authentification MediaMTX mal réglée | Flux refusés (401) | Tester l'API avant de redémarrer le backend |
| Préfixe de flux | Écran TV et presets cassés | Poser le préfixe en DEV d'abord, puis PROD au redémarrage |
| Purge des sessions | Client en cours déconnecté | Ne fermer que les sessions sans activité depuis 24 h |
| `NODE_ENV=production` | Autres garde-fous activés d'un coup | Redémarrer en DEV, lire les logs, puis PROD |

## 5. Hors périmètre

- Support multi-marques de la relecture NVR (aujourd'hui Dahua seulement).
- Serveur TURN pour un accès vidéo hors du LAN.
- Refonte graphique du module.
- Nouvelles fonctions (détection, alarmes, export).

## 6. Points non vérifiés par l'audit

- Accès réel depuis le WAN ou le réseau invité.
- Lecture vidéo à l'écran : non observée.
- Comportement de `pm2 resurrect` après redémarrage de la machine.
