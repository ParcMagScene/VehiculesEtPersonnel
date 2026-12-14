# 📹 Module Vidéo — spécification implémentée

> **Version** : 2.0.0
> **Statut** : ✅ Implémenté (WebRTC/WHEP + MediaMTX)
> **Dernière MÀJ** : 8 décembre 2026
> **Code** : `apps/api/videoRoutes.js`, `apps/api/videoProxyService.js`,
> `apps/web/src/components/video/`

---

## 1. Objectif

Fournir une surveillance multi-caméras dans eM@g sans exposer les caméras ni
MediaMTX au navigateur :

- lecture temps réel RTSP → WebRTC via MediaMTX ;
- grilles 1 / 4 / 9 / 16 caméras, plein écran et presets 2–8 caméras ;
- snapshots, PTZ, relecture NVR Dahua ;
- client TV passif authentifié par jeton d’écran ;
- journalisation des accès et rate limiting.

---

## 2. Architecture

```text
Navigateur
  └─ POST /api/video/cameras/:id/whep  (offre SDP, JWT)
       └─ backend eM@g
            ├─ vérifie la caméra, déchiffre le mot de passe
            ├─ construit l’URL RTSP
            ├─ enregistre/met à jour le path <prefix>cam-<id> dans MediaMTX
            └─ POST MediaMTX /<prefix>cam-<id>/whep
                 └─ MediaMTX tire le flux RTSP de la caméra/NVR
                      └─ réponse SDP → navigateur (WebRTC)
```

MediaMTX est un processus local (`mediamtx`, port API `9997`, WHEP `8889`,
RTSP `8554`). Les paths sont créés dynamiquement par le backend ; ils ne sont
pas maintenus à la main dans `mediamtx.yml`.

Le préfixe `<prefix>` vient de `VIDEO_STREAM_PREFIX` (`dev` en DEV, `prod` en
PROD). DEV et PROD partagent un seul MediaMTX : le préfixe empêche qu’un
nettoyage lancé depuis DEV supprime les paths de PROD. Vide, le préfixe
conserve les anciens noms `cam-<id>` et `playback-<id>`.

---

## 3. Modèle de données

Table `cameras` (migration `apps/api/migrations/video-v1.js`) :

- identité : `name`, `brand`, `model`, `ip`, `channel`, `location`, `zone` ;
- flux : `rtsp_url`, `rtsp_port`, `http_port`, `stream_profile`, `snapshot_path` ;
- authentification : `username`, `password_encrypted` (AES-256-GCM) ;
- état : `enabled`, `ptz_supported`, `status`, `last_seen`, `sort_order` ;
- replay : canal Dahua déduit de `rtsp_url` (`channel=N`) ;
- surveillance : `record_enabled`, `person_detect_enabled`,
  `plate_detect_enabled`, `alert_notify_enabled` (migration
  `apps/api/migrations/video-surveillance-v1.js`, défaut 1).

Tables associées : `video_sessions`, `video_access_logs`, `camera_presets`
(2 à 8 caméras, colonne `size`).

---

## 4. Flux principaux

### Direct

1. Le front ouvre une `RTCPeerConnection` et crée une offre SDP.
2. `POST /api/video/cameras/:id/whep` vérifie la caméra et son état.
3. Une sonde TCP courte distingue « caméra injoignable » d’un proxy arrêté.
4. Le backend publie le path `<prefix>cam-<id>` dans MediaMTX avec `sourceOnDemand`.
5. MediaMTX renvoie la réponse WHEP ; le front l’applique à la connexion.
6. Si la caméra ne répond pas, l’API renvoie `502` avec le code
   `SOURCE_UNREACHABLE`. Le lecteur affiche alors « Caméra injoignable,
   enregistreur hors ligne », et une vignette dont l’image échoue affiche
   aussi ce mot. Le code technique reste visible sous la phrase.

### Relecture NVR

1. `GET /api/video/cameras/:id/recordings?date=…` cherche les segments.
2. `POST /api/video/cameras/:id/playback` publie un path `<prefix>playback-<id>` avec
   l’URL RTSP de replay Dahua.
3. Le backend négocie WHEP, avec un retry unique si le NVR est lent.

### Presets

Les presets partagés et personnels sont lus via `/api/video/presets`. Une
mosaïque peut avoir une taille de 2 à 8, indépendante du nombre de caméras
affectées, mais jamais inférieure à ce nombre.

---

## 5. Sécurité

- Aucun accès direct caméra depuis le navigateur.
- Mots de passe RTSP chiffrés AES-256-GCM (`VIDEO_CIPHER_KEY`).
- `rtsp_url` et `password_encrypted` ne sont jamais renvoyés au client ; les
  réponses exposent seulement `username`, `has_password` et
  `has_custom_rtsp_url`.
- Masquage des credentials dans les logs (`rtsp://***@…`).
- Sonde anti-SSRF `isBlockedIP()` (loopback, link-local, ULA).
- Rate limit flux : 120 requêtes/min/utilisateur.
- Routes de mutation des presets interdites aux comptes lecture seule.
- Client TV : jeton dédié, aucune session utilisateur.

Détails et checklist : [VIDEO_HARDENING.md](../02-Securite/VIDEO_HARDENING.md).

---

## 6. Configuration

| Élément | DEV | Production |
|---------|-----|------------|
| Front | `npm run dev` — Vite 5174 | preview PM2 4273 |
| API | `npm run dev:backend` — 3003 | PM2 3002 / 3443 |
| Base | `apps/api/vehicules-dev.db` | `apps/api/vehicules.db` |
| MediaMTX | `mediamtx mediamtx.yml` | processus PM2 `mediamtx` |

Variables : `MEDIAMTX_API_URL`, `MEDIAMTX_WEBRTC_URL`, `VIDEO_CIPHER_KEY`,
`VIDEO_WHEP_TIMEOUT_MS`, `VIDEO_RTSP_PROBE_TIMEOUT_MS`.

### Mot de passe d’une caméra

Le mot de passe se renseigne dans la fiche de configuration de la caméra
(**Paramètres → Gestion → Caméras vidéo → Configurer → Mot de passe RTSP**).
Il est chiffré en base et n’est jamais renvoyé par l’API. Laisser le champ vide
conserve le secret existant ; saisir une valeur le définit ou le remplace.
Une URL personnalisée déjà enregistrée est conservée tant que le champ URL
reste vide, même si elle n’est pas affichée pour protéger ses identifiants.

---

## 7. Réglages de surveillance par caméra

Écran : **Paramètres → Gestion → Surveillance vidéo**
(`apps/web/src/components/video/SurveillanceSettings.jsx`).

Quatre interrupteurs par caméra, appliqués sans redémarrage :

| Interrupteur | Colonne `cameras` | Effet quand il est coupé |
|--------------|-------------------|--------------------------|
| Enregistrement | `record_enabled` | L'archive MediaMTX de la caméra ne tourne plus ; le chemin reste en lecture seule |
| Personnes | `person_detect_enabled` | Plus de détection de personnes, donc plus d'événement |
| Plaques | `plate_detect_enabled` | Plus de lecture de plaques, ni sur l'image d'un événement de personne, ni sur l'image prise toutes les 15 s |
| Notifications | `alert_notify_enabled` | Les lectures restent rangées, aucune alerte n'est créée |

Défaut : les quatre à 1. Les colonnes viennent de
`apps/api/migrations/video-surveillance-v1.js`. Les helpers
`surveillanceFlags`, `cameraAnalysable`, `cameraRecords`, `cameraNotifies`,
`cameraReadsPlates` et `cameraDetectsPersons` sont dans
`apps/api/videoSurveillance.js` ; ils portent les garde-fous de l'archive, de
l'analyse et des alertes. C'est `eventPlatesEnabled` (dans
`apps/api/videoLiveWatcher.js`) qui bloque la lecture des plaques d'un
événement quand « Plaques » est coupé. Une colonne absente vaut 1 : une caméra
créée avant ces réglages reste surveillée. Un réglage vide (`''`) vaut 0 : il
coupe la surveillance de ce champ.

Routes (admin, écriture refusée en lecture seule) :

- `GET /api/video/surveillance` : les caméras avec leurs quatre drapeaux,
  l'état de la surveillance (`watcher.enabled`, `watcher.limit`) et le bloc
  `alerts` : `plateRetentionDays`, `nextPurgeAt`, `unknownRules`
  (`maxPerHour`, `cooldownMinutes`), `watchWindows`, `unknownWindows`.
  `nextPurgeAt` alimente la date de prochaine purge affichée par l'écran.
- `PUT /api/video/cameras/:id/surveillance` : corps avec tout ou partie des
  quatre drapeaux, réponse `{ success, camera }`. Un réglage
  d'enregistrement met l'archive à jour. Un changement de « Personnes » ou de
  « Plaques » arrête puis relance la boucle de la caméra : la boucle lit ses
  interrupteurs au démarrage, donc une boucle laissée en place garderait les
  anciens. Une caméra réactivée rentre de nouveau dans la liste surveillée.
  Aucun redémarrage du serveur n'est nécessaire.
  Une ancienne boucle peut s’arrêter après sa remplaçante : son nettoyage ne
  la retire du registre que si le registre la contient encore
  (`releaseController` dans `apps/api/videoLiveWatcher.js`), sinon deux
  boucles tourneraient pour la même caméra.
- `PUT /api/video/cameras/:id` : écrit aussi les quatre drapeaux. La même
  relance de boucle s'applique quand le corps en contient un.

Le second bloc de l'écran règle la conservation des plaques (jours), le
plafond horaire et le délai anti-doublon des plaques inconnues. Une purge
demande une confirmation : la route répond 409 avec le décompte, puis
`{ days, confirm: true }` la lance.

Cas particulier : personnes coupées et plaques actives, l'image est prise
toutes les 15 s au lieu d'être déclenchée par une personne.

---

## 8. Diagnostic d’un flux indisponible

1. Vérifier le processus et les ports :
   `lsof -nP -iTCP:9997 -iTCP:8889 -iTCP:8554 -sTCP:LISTEN`.
2. Vérifier l’API MediaMTX : `curl http://127.0.0.1:9997/v3/paths/list`.
3. Vérifier la route réseau vers la caméra : `nc -vz <ip> 554`.
4. Si le NVR répond `401` : le mot de passe RTSP est faux ou le compte est
   temporairement verrouillé. Ne pas boucler les tentatives (risque de
   prolonger le verrouillage). Mettre à jour le mot de passe dans la fiche
   caméra ; le backend le réinjecte dans une URL personnalisée.
5. Si MediaMTX renvoie `400` : lire le corps de la réponse WHEP et les logs du
   proxy ; un `401` source y apparaît souvent comme `400` côté WHEP.
6. Si `SOURCE_TIMEOUT` : la source est joignable mais n’ouvre pas le flux dans
   le délai ; vérifier le profil (main/sub), le canal et la charge du NVR.

Un test `POST /api/video/cameras/:id/test` utilise le snapshot HTTP : il peut
échouer même si le RTSP fonctionne, et inversement. Toujours croiser avec la
sonde TCP et WHEP.

Le plan et la liste des caméras écrivent l’état en toutes lettres. Une caméra
en `offline` (sonde RTSP en échec) ou en `error` (test en échec) affiche
« Caméra injoignable » à côté de sa pastille et, sur le plan, sous son nom.
Une caméra joignable affiche « En ligne ».

---

## 9. Tests

```bash
NODE_ENV=test node --test --test-force-exit \
  tests/api-smoke/video-proxy-service.test.js \
  tests/api-smoke/video-camera-config.test.js
npm run test --workspace=apps/web -- src/components/video
```

Les tests couvrent notamment la validation SSRF, le chiffrement AES-GCM, le
masquage des URI, la réinjection du mot de passe dans une URL personnalisée et
la conservation du secret/l’URL quand le formulaire envoie des champs vides.

---

## 10. Limites connues

- Le NVR peut verrouiller un compte après plusieurs échecs RTSP ; les boucles
  de reconnexion doivent rester bornées.
- La liste des caméras ne renvoie pas `rtsp_url` (credentials), seulement
  `has_custom_rtsp_url` ; l’identifiant `username` est renvoyé aux admins pour
  ne pas réinitialiser un compte NVR (`888888`) par erreur. Une URL
  personnalisée n’est donc pas préremplie dans le formulaire d’édition ; la
  rotation de mot de passe passe par le champ dédié.
- Le snapshot et le PTZ dépendent des API HTTP propriétaires (Dahua,
  Hikvision, ONVIF) et peuvent différer selon le firmware.
- MediaMTX doit être correctement isolé réseau avant toute exposition WAN.
