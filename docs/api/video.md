# 📹 API Vidéo Surveillance

> **Version** : 2.0.0
> **Sources** : `apps/api/videoRoutes.js`, `apps/api/videoWebrtcRoutes.js`, `apps/api/videoCamerasRoutes.js`, `apps/api/videoCaptureRoutes.js`, `apps/api/videoAdminRoutes.js`, `apps/api/videoTvRoutes.js`, `apps/api/videoRouteHelpers.js`, `apps/api/videoProxyService.js`
> **Dernière MÀJ** : 18 décembre 2026

Authentification : cookie JWT `auth_token` (✅). Les routes 🔑 exigent en plus le rôle admin.
Les routes 📺 utilisent le jeton du client TV (`verifyTvToken`).

## Organisation des fichiers

Les routes `/api/video/*` sont réparties dans `apps/api/` :

| Fichier | Routes |
|---------|--------|
| `videoRoutes.js` | Montage des sous-modules + état réel des caméras et tâches planifiées |
| `videoCaptureRoutes.js` | PTZ, snapshots et image 1080p du flux principal |
| `videoAdminRoutes.js` | Logs d'accès, statut proxy, purge des paths orphelins, tests caméras et enregistrements NVR |
| `videoTvRoutes.js` | Routes TV : liste des caméras et WHEP par jeton TV |
| `videoRouteHelpers.js` | Helpers partagés (projection caméra, journal d'accès, limitation de débit) |
| `videoCamerasRoutes.js` | `/api/video/cameras` (CRUD, mot de passe commun), `/api/video/surveillance` |
| `videoWebrtcRoutes.js` | Sessions WebRTC (WHEP) : flux direct, relecture, fermeture et sessions actives |
| `videoArchiveRoutes.js` | Archive des segments sur le serveur |
| `videoDetectionRoutes.js` | Détections IA, zones, analyse |
| `videoLiveRoutes.js` | Événements du direct et `live-watch` |
| `videoPlateRoutes.js` | Plaques lues, alertes et réglages plaques |
| `videoPresetsRoutes.js` | Presets multi-caméras |

---

## Caméras

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/video/cameras` | ✅🔑 | Liste les caméras. Renvoie `username`, `has_password` et `has_custom_rtsp_url`, jamais l’URL complète ni le mot de passe. |
| GET | `/api/video/cameras/:id` | ✅🔑 | Fiche de configuration d’une caméra (admin), avec les mêmes drapeaux que la liste. |
| POST | `/api/video/cameras` | ✅🔑 | Crée une caméra. Le mot de passe RTSP est chiffré en AES-256-GCM. |
| PUT | `/api/video/cameras/:id` | ✅🔑 | Met à jour une caméra. Un mot de passe fourni remplace aussi celui d’une URL RTSP personnalisée. |
| DELETE | `/api/video/cameras/:id` | ✅🔑 | Supprime la caméra et retire ses paths `<prefix>cam-<id>` / `<prefix>playback-<id>` de MediaMTX (`<prefix>` = `VIDEO_STREAM_PREFIX`). |

Champs utiles : `name`, `ip`, `brand`, `model`, `rtsp_port`, `http_port`, `channel`,
`username`, `password`, `rtsp_url`, `stream_profile` (`main`/`sub`), `enabled`,
`ptz_supported`, `snapshot_path`, `location`, `zone`.

`rtsp_url` est une URL personnalisée optionnelle. Si un mot de passe est fourni,
le backend réinjecte `username` + mot de passe dans cette URL avant de la publier
dans MediaMTX. Sans mot de passe fourni, l’URL existante est conservée.

### Configurer le mot de passe RTSP

La fiche **Paramètres → Gestion → Caméras vidéo → Configurer** contient le champ
**Mot de passe RTSP** :

1. saisir le mot de passe actuel de la caméra ou du NVR ;
2. enregistrer : le backend le chiffre en AES-256-GCM et reconstruit l’URL RTSP
   (ou met à jour les identifiants de l’URL personnalisée) ;
3. le champ redevient vide et le libellé indique **« défini »** ;
4. utiliser **Tester** pour vérifier la connexion sans relancer de boucle.

Règles de mise à jour :

- `password` vide ou absent → le secret existant est conservé ;
- `password` non vide → il remplace le secret précédent ;
- `rtsp_url` vide ou absent → l’URL personnalisée existante est conservée
  (le formulaire ne l’affiche pas, car elle peut contenir des identifiants) ;
- `username` vide → l’identifiant existant est conservé.

La réponse ne contient jamais `password_encrypted` ni `rtsp_url` ; elle expose
seulement `has_password` et `has_custom_rtsp_url`.
---

## Streaming WebRTC (WHEP)

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| POST | `/api/video/cameras/:id/whep` | ✅ | Négociation WHEP complète. Corps : `{ "sdp": "<offre SDP>" }`. |
| POST | `/api/video/sessions/:token/close` | ✅ | Ferme la session WHEP et libère la ressource MediaMTX. |
| GET | `/api/video/sessions` | ✅🔑 | Sessions WHEP actives. |
| GET | `/api/video/cameras/:id/snapshot` | ✅ | Snapshot HTTP de la caméra (`image/jpeg` ou type renvoyé par la caméra). |

Réponse WHEP :

```json
{
  "answerSdp": "v=0\r\n...",
  "sessionToken": "…"
}
```

Erreurs typées utiles :

| Code | HTTP | Signification |
|------|:----:|---------------|
| `SOURCE_UNREACHABLE` | 502 | La source RTSP ne répond pas, ou MediaMTX renvoie une erreur de source. |
| `SOURCE_TIMEOUT` | 504 | Source muette : aucun flux ouvert dans le délai WHEP. |
| `SOURCE_UNAUTHORIZED` | 502 | Identifiants RTSP refusés (401). Vérifier le compte et le mot de passe de la caméra. |
| `PROXY_UNAVAILABLE` | 503 | MediaMTX arrêté ou API/WHEP injoignable. |

Limite : 120 requêtes de flux par minute et par utilisateur (`429` au-delà).

---

## PTZ

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| POST | `/api/video/cameras/:id/ptz` | ✅🔑 | Envoie une commande PTZ. |

```json
{ "command": "left|right|up|down|zoomin|zoomout|stop", "speed": 1 }
```

La caméra doit avoir `ptz_supported = 1` et être activée.

---

## Relecture NVR (Dahua)

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/video/cameras/:id/recordings?date=YYYY-MM-DD` | ✅ | Recherche les enregistrements du canal Dahua. |
| POST | `/api/video/cameras/:id/playback` | ✅ | Ouvre un flux de relecture WHEP. Corps : `sdp`, `startTime`, `endTime` (`YYYY-MM-DD HH:MM:SS`). |

La relecture nécessite un canal Dahua détecté dans l’URL RTSP
(`channel=N`). Les dates sont validées côté serveur.

---

## Supervision et maintenance

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/video/proxy-status` | ✅ | État de MediaMTX et paths connus. |
| GET | `/api/video/logs?limit=&offset=&camera_id=` | ✅🔑 | Journal d’accès vidéo (max. 500 lignes). |
| POST | `/api/video/cameras/:id/test` | ✅🔑 | Teste la caméra via son snapshot HTTP et met à jour son statut. |
| POST | `/api/video/cameras/test-all` | ✅🔑 | Teste toutes les caméras activées, séquentiellement. |
| POST | `/api/video/maintenance/purge-orphan-paths` | ✅🔑 | Retire de MediaMTX les paths dont la caméra n’existe plus. |

Le backend purge aussi les paths orphelins une fois par processus au premier
chargement du module Vidéo.

---

## Presets multi-caméras

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/video/presets` | ✅ | Presets partagés + presets personnels de l’utilisateur. |
| POST | `/api/video/presets` | ✅ | Crée un preset (2 à 8 caméras). |
| PUT | `/api/video/presets/:id` | ✅ | Modifie un preset (propriétaire ou admin). |
| DELETE | `/api/video/presets/:id` | ✅ | Supprime un preset (propriétaire ou admin). |

Corps de création :

```json
{
  "name": "Entrée + quai",
  "camera_ids": [1, 4, 5, 6],
  "size": 4
}
```

`size` est la taille de la mosaïque (2 à 8). `camera_ids.length` ne peut pas
dépasser `size`. Les mutations sont refusées aux comptes en lecture seule.

---

## Client TV

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/video/tv/cameras` | 📺 | Caméras activées, sans credentials. |
| POST | `/api/video/tv/cameras/:id/whep` | 📺 | Négociation WHEP pour l’écran TV. |

---

## Variables et dépendances

| Variable | Défaut | Rôle |
|----------|--------|------|
| `MEDIAMTX_API_URL` | `http://127.0.0.1:9997` | API de configuration des paths. |
| `MEDIAMTX_WEBRTC_URL` | `http://127.0.0.1:8889` | Endpoint WHEP. |
| `VIDEO_CIPHER_KEY` | — | Clé AES-256-GCM des mots de passe caméra. Obligatoire en production. |
| `VIDEO_WHEP_TIMEOUT_MS` | `4500` | Délai maximal de négociation WHEP. |
| `VIDEO_RTSP_PROBE_TIMEOUT_MS` | `1500` | Délai de la sonde TCP avant WHEP. |

Voir aussi : [durcissement vidéo](../02-Securite/VIDEO_HARDENING.md) et
[spécification du module](../05-Specs/MODULE_VIDEO.md).
