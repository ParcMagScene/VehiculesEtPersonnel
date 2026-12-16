# SPEC — Sécurisation du module Vidéo (MediaMTX + proxy backend)

> **Version** : 1.1.0
> **Statut** : `Actif — durcissement continu`
> **Dernière MÀJ** : 11 décembre 2026
> **Ticket source** : [`EXECUTION_PLAN_EMAG_3_0.md`](../08-Pilotage/EXECUTION_PLAN_EMAG_3_0.md) — T-P0-17.

---

## 1. Modèle de menaces

Le module Vidéo (`apps/api/videoRoutes.js`, `apps/api/videoProxyService.js`,
`mediamtx.yml`) expose trois surfaces :

- **API REST MediaMTX** (`:9997`) — administration des paths.
- **RTSP source pull** (`:8554`) — MediaMTX tire les flux des caméras/NVR.
- **WebRTC WHEP** (`:8889`) — le backend y négocie les flux pour le navigateur.

| # | Menace | Vecteur | Contrôle |
|---|--------|---------|----------|
| V1 | **SSRF** via URI RTSP fabriquée | Admin saisissant `rtsp://127.0.0.1:22/` ou une IP link-local | `isBlockedIP()` (loopback IPv4/IPv6, link-local, ULA, `10.*`, `172.16-31.*`, `169.254.*`) |
| V2 | **Fuite credentials caméra** | Dump DB, log accidentel, réponse API | Chiffrement AES-256-GCM (`VIDEO_CIPHER_KEY`), `rtsp_url` et `password_encrypted` absents des réponses, drapeaux `has_password` / `has_custom_rtsp_url`, masquage `***@` |
| V3 | **Publication arbitraire** sur MediaMTX | Publish RTSP depuis le LAN/WAN | API et RTSP sur loopback, WebRTC sur l’adresse locale, authentification interne active (compte `emag-backend`) |
| V4 | **Fuite URI RTSP** dans les logs | Log d’une URL complète | Masquage systématique dans `video_access_logs.resource_uri` et les logs |
| V5 | **Abus de rate** | Boucle start/stop ou WHEP | 120 requêtes/min/utilisateur, reconnexions front bornées |
| V6 | **Traçabilité insuffisante** | Accès non attribuable | `video_access_logs` : utilisateur, caméra, action, IP, user-agent, request-id, URI masquée, statut |

---

## 2. État constaté au 11 décembre 2026

- **API MediaMTX** : `127.0.0.1:9997`, authentification interne active.
- **RTSP** : `127.0.0.1:8554`. Aucun client externe : toutes les sources sont
  en `pull`.
- **WHEP et média WebRTC** : `192.168.30.250:8889` (TCP) et
  `192.168.30.250:8189` (UDP), c’est-à-dire l’adresse IPv4 du réseau local
  uniquement. Cette adresse n’est écrite dans aucun fichier : elle est
  détectée au démarrage.
- **Authentification** : `authMethod: internal`. Seul le compte
  `emag-backend` est autorisé, avec les permissions `api` et `read`. Sans
  identifiant, l’API répond 401. Le backend envoie cet identifiant sur tous
  ses appels : paths, WHEP, statut, purge.
- **Configuration générée** : `mediamtx.yml` est écrit par
  `scripts/render-mediamtx-config.mjs` à partir de `mediamtx.yml.tpl`. Le
  modèle contient `{{LAN_IP}}` et `{{MEDIAMTX_PASSWORD}}`, jamais une adresse.
  L’adresse vient de `apps/api/lanIp.js` : interface de la route par défaut,
  commande appelée en `/sbin/route`.
- **Lancement** : pm2 lance `scripts/start-mediamtx.sh`. Le script régénère la
  configuration, puis démarre MediaMTX. Il résout `node` en chemin absolu
  (`MEDIAMTX_NODE`, Homebrew, nvm, puis PATH en dernier recours). Il ne dépend
  donc pas du PATH de pm2 ni du PATH de démarrage du serveur.
- **Paths** : `<prefix>cam-<id>` et `<prefix>playback-<id>` sont créés à la demande
  par le backend via l’API MediaMTX, avec `sourceOnDemand`. Le préfixe vient de
  `VIDEO_STREAM_PREFIX` (`dev` en DEV, `prod` en PROD) : DEV et PROD partagent un
  seul MediaMTX, et un nettoyage lancé depuis DEV ne peut plus supprimer les
  paths de PROD.
  Le chemin d’enregistrement est préfixé comme les autres
  (`<prefix>cam-<id>-sub`) et il enregistre. L’ancien nom `cam-<id>-sub` est
  déclaré sans enregistrement (`record: false`) : il sert seulement à relire
  les segments écrits avant. S’il enregistre encore (chemin créé avant le
  préfixe, ou remis par l’ancien code de l’autre environnement), la
  synchronisation le repasse en lecture seule : plus de double enregistrement,
  et aucun fichier n’est touché. La purge au démarrage ne supprime que les
  chemins de son préfixe ; elle signale l’ancien nom sans y toucher.
  Comme l’ancien nom n’enregistre plus, MediaMTX n’y applique plus la durée de
  conservation (`recordDeleteAfter`). Une purge dédiée retire donc ses segments
  plus vieux que `VIDEO_ARCHIVE_RETENTION_HOURS`, au démarrage puis une fois par
  jour. Un fichier au nom inconnu est signalé (`skipped`) et gardé.
  L’enregistrement local est coupé par défaut : sans `VIDEO_ARCHIVE_ENABLED=true`,
  le chemin `<prefix>cam-<id>-sub` reste en lecture seule (`record: false`) et ne
  tire pas la source. Sur ce serveur, le NVR ne supporte pas 16 flux permanents
  de plus : l’archive reste donc coupée. Pour l’activer, mettre
  `VIDEO_ARCHIVE_ENABLED=true` sur un seul environnement (DEV et PROD partagent
  un MediaMTX et les mêmes caméras).
  La purge couvre aussi le dossier de l’environnement qui n’enregistre plus :
  sans elle, ses segments resteraient pour toujours. Quand l’enregistrement est
  actif, MediaMTX s’en charge et la purge ne touche pas au dossier préfixé.
  Les chemins d’enregistrement sont surveillés : toutes les 5 min, l’API
  compare les chemins attendus à la liste de MediaMTX, puis lit les fichiers
  du dossier d’archive. Trois cas écrivent
  `⚠️ Chemin(s) d’enregistrement hors service` : un chemin absent, un chemin
  présent dont `record` est faux — l’enregistrement peut s’arrêter sans que le
  chemin disparaisse —, et un chemin qui enregistre sans écrire de fichier
  récent ; le message porte alors la date du dernier fichier. Rien n’est
  recréé automatiquement : un redémarrage de l’API le fait.
  L’état se lit sans les logs : `GET /api/video/archive/status` renvoie `watch`
  (`expected`, `active`, `missing`, `notRecording`, `error`) et, par chemin,
  `present`, `recording` et `state` (`ok`, `absent`, `sans_enregistrement`,
  `desactive`, `inconnu`), plus les octets réellement écrits : `bytes`,
  `files`, `newestAt` et `fresh`.
  Un chemin ne compte dans `active` que si deux preuves se rejoignent : le
  proxy l’enregistre, et son dossier d’archive porte des octets écrits depuis
  moins de `VIDEO_ARCHIVE_FRESH_MS` (2 h par défaut). Un chemin qui déclare
  `record` sans écrire de fichier prend donc l’état `sans_enregistrement` : un
  dossier vide, un fichier de zéro octet ou un fichier ancien ne comptent pas.
  La surveillance toutes les 5 min et `GET /api/video/archive/status` lisent
  les deux le disque. Le bandeau d’archive affiche la date du dernier fichier
  écrit, pour montrer d’un coup d’œil depuis quand l’archive n’écrit plus.
- **Credentials caméra** : chiffrés en base (AES-256-GCM). Un mot de passe
  saisi remplace celui d’une URL RTSP personnalisée avant publication.
- **Supervision** : `npm run deploy` interroge l’API du proxy
  (`127.0.0.1:9997/v3/config/paths/list`) avec le compte du backend, et
  prévient si le proxy est arrêté ou refuse l’identifiant. Le backend écrit en
  outre une alerte « Boucle de reconnexion vidéo » quand un utilisateur ouvre le
  même flux plus de 8 fois en une minute.

> ⚠️ La restriction au réseau local vient de la liaison réseau, pas d’un
> pare-feu. Les règles `pf` restent à appliquer pour filtrer au niveau paquet.
> Deux lignes de `.env` gardent encore l’adresse en dur : `API_BASE_URL` et
> `ALLOWED_ORIGINS` (hors module vidéo).

---

## 3. Isolation réseau

`mediamtx.yml` reste **hors dépôt Git** (`.gitignore`). Il est régénéré à
chaque démarrage depuis `mediamtx.yml.tpl`, qui ne contient aucune adresse :

```yaml
api: yes
apiAddress: 127.0.0.1:9997

webrtc: yes
webrtcAddress: {{LAN_IP}}:8889
webrtcLocalUDPAddress: {{LAN_IP}}:8189

rtsp: yes
rtspAddress: 127.0.0.1:8554

rtmp: no
hls: no
srt: no

authMethod: internal
authInternalUsers:
  - user: emag-backend
    pass: {{MEDIAMTX_PASSWORD}}
    permissions:
      - action: api
      - action: read
```

- **API** : loopback uniquement, et authentifiée. Un accès distant passe par
  un tunnel SSH.
- **RTSP** : loopback uniquement tant que toutes les sources sont en `pull`.
  Un `push` légitime demanderait un utilisateur supplémentaire avec
  `action: publish`.
- **WHEP et média** : uniquement l’adresse du réseau local. Depuis un autre
  réseau, il n’y a pas de réponse.
- **Adresse** : détectée par `apps/api/lanIp.js`. Pour forcer une valeur,
  définir `EMAG_LAN_IP` avant le script de rendu.
- **Pare-feu** : la liaison réseau ne remplace pas un filtrage paquet. Les
  règles `pf` restent à appliquer avec les droits administrateur.

---

## 4. Credentials et rotation

1. Le mot de passe est saisi dans **Paramètres → Gestion → Caméras vidéo →
   Configurer → Mot de passe RTSP**, puis chiffré en base. Un champ vide
   conserve le secret existant ; une valeur le définit ou le remplace.
2. La liste et la fiche caméra ne renvoient jamais `password_encrypted` ni
   `rtsp_url` ; elles exposent `username`, `has_password` et
   `has_custom_rtsp_url` pour que le formulaire reste utilisable sans fuite.
3. `buildRtspUrl(camera, password)` construit l’URL :
   - URL personnalisée + mot de passe fourni → remplace `username` et
     `password` dans l’URL ;
   - URL personnalisée sans mot de passe → conserve l’URL existante ;
   - pas d’URL personnalisée → construit le chemin selon la marque et le
     profil (`main`/`sub`).
4. Le path MediaMTX est ajouté ou patché avec cette URL.
5. En cas de `401`, le compte NVR est peut-être verrouillé après plusieurs
   échecs. Ne pas lancer de boucle de reconnexion agressive ; attendre le
   déverrouillage ou vérifier le compte dans l’interface du NVR.

Ne jamais journaliser l’URL complète : utiliser `maskRtspUri()`.

---

## 5. Journalisation

Colonnes de `video_access_logs` : `id`, `user_id`, `user_name`, `camera_id`,
`camera_name`, `action`, `ip_address`, `details`, `user_agent`, `request_id`,
`resource_uri`, `response_status`, `created_at`.

`resource_uri` contient uniquement `rtsp://***@host:port/path`.
Actions : `view`, `snapshot`, `ptz`, `start_stream`, `stop_stream`,
`playback`.

---

## 6. Checklist déploiement production

- [ ] `VIDEO_CIPHER_KEY` défini dans `.env` prod (64 caractères hex).
- [ ] `mediamtx.yml` généré : `apiAddress: 127.0.0.1:9997`,
      `rtspAddress: 127.0.0.1:8554`, `webrtcAddress` = adresse locale.
- [ ] `authMethod: internal` actif, compte `emag-backend` présent dans les
      deux `.env` (`MEDIAMTX_USER`, `MEDIAMTX_PASSWORD`).
- [ ] pm2 lance `scripts/start-mediamtx.sh`, pas le binaire directement.
- [ ] Aucun port MediaMTX accessible depuis le WAN (9997, 8554, 8889).
- [ ] WHEP et média accessibles seulement depuis le réseau local
      (revoir la configuration si le proxy sort du réseau).
- [ ] Rate limit actif sur les routes WHEP / snapshots.
- [ ] `video_access_logs` contient les colonnes d’audit (13 colonnes).
- [ ] Tests `video-proxy-service` verts (SSRF, chiffrement, URL personnalisée).
- [ ] Un flux réel a été testé après rotation de mot de passe, sans boucle de
      reconnexion.

---

## 7. Rollback

- Les colonnes d’audit supplémentaires sont additives ; les anciens inserts
  restent valides.
- Le rate limit peut être désactivé par configuration sans changer le schéma.
- Une rotation de mot de passe peut être annulée en ressaisissant l’ancien
  mot de passe dans la fiche caméra ; le path MediaMTX est patché à la
  prochaine négociation WHEP.
- `mediamtx.yml` est généré : pour revenir à un état antérieur, restaurer
  une sauvegarde `/tmp/mediamtx.yml.bak-*`, ou modifier `mediamtx.yml.tpl`
  puis relancer `scripts/start-mediamtx.sh`.
- Si l’adresse détectée est fausse, définir `EMAG_LAN_IP` et `MEDIAMTX_NODE`
  dans l’environnement pm2, puis `pm2 restart mediamtx`.

Plan de corrections issu de l’audit du 11 décembre 2026 :
[`PLAN-CORRECTIONS-VIDEO.md`](../03-Guides/PLAN-CORRECTIONS-VIDEO.md).

Réf. : [`EXECUTION_PLAN_EMAG_3_0.md`](../08-Pilotage/EXECUTION_PLAN_EMAG_3_0.md) —
T-P0-17.
