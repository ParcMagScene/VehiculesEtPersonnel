# SPEC — Sécurisation du module Vidéo (MediaMTX + proxy backend)

> **Version** : 1.0.0
> **Statut** : `Actif — durcissement continu`
> **Dernière MÀJ** : 8 décembre 2026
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
| V3 | **Publication arbitraire** sur MediaMTX | Publish RTSP depuis le LAN/WAN | Bind loopback en production, pas d’exposition WAN, auth interne si publication légitime |
| V4 | **Fuite URI RTSP** dans les logs | Log d’une URL complète | Masquage systématique dans `video_access_logs.resource_uri` et les logs |
| V5 | **Abus de rate** | Boucle start/stop ou WHEP | 120 requêtes/min/utilisateur, reconnexions front bornées |
| V6 | **Traçabilité insuffisante** | Accès non attribuable | `video_access_logs` : utilisateur, caméra, action, IP, user-agent, request-id, URI masquée, statut |

---

## 2. État constaté au 8 décembre 2026

- **API MediaMTX** : le `mediamtx.yml` local écoute encore sur `:9997`
  (toutes interfaces), et non `127.0.0.1:9997`.
- **RTSP** : le fichier local écoute sur `:8554` (toutes interfaces), alors que
  le canevas `mediamtx.yml.example` cible `127.0.0.1:8554`.
- **WHEP** : `:8889` est exposé sur toutes interfaces pour permettre aux
  clients du LAN de lire les flux ; il doit rester derrière le reverse proxy
  et ne jamais être publié sur le WAN.
- **Paths** : `cam-<id>` et `playback-<id>` sont créés dynamiquement par le
  backend via l’API MediaMTX, avec `sourceOnDemand`. Aucun credential n’est
  stocké dans `mediamtx.yml`.
- **Credentials** : les mots de passe sont chiffrés en base. Une URL RTSP
  personnalisée peut contenir d’anciens identifiants ; depuis le correctif
  `buildRtspUrl`, un mot de passe fourni remplace ceux de l’URL avant
  publication dans MediaMTX.

> ⚠️ Le fichier `mediamtx.yml` local n’est pas encore aligné sur la cible
> loopback. C’est un point à corriger avant toute exposition du proxy au WAN.

---

## 3. Isolation réseau

Le fichier `mediamtx.yml` est **hors dépôt Git** (voir `.gitignore`). Chaque
déploiement doit suivre le canevas `mediamtx.yml.example` :

```yaml
api: yes
apiAddress: 127.0.0.1:9997

webrtc: yes
webrtcAddress: :8889

rtsp: yes
rtspAddress: 127.0.0.1:8554

rtmp: no
hls: no
srt: no
```

- **API** : loopback uniquement. Un accès distant passe par un tunnel SSH.
- **RTSP** : loopback uniquement tant que toutes les sources sont en `pull`.
  Pour un `push` légitime, ajouter `authMethod: internal` et des utilisateurs
  restreints par IP.
- **WHEP** : ne pas exposer 8889 directement sur Internet. Le reverse proxy
  TLS doit être le seul point d’entrée.
- **Firewall** : vérifier depuis l’extérieur que 9997 / 8554 / 8889 sont
  fermés (`nmap`).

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
- [ ] `mediamtx.yml` prod : `apiAddress: 127.0.0.1:9997`,
      `rtspAddress: 127.0.0.1:8554`.
- [ ] Aucun port MediaMTX accessible depuis le WAN (9997, 8554, 8889).
- [ ] WHEP derrière le reverse proxy TLS, jamais exposé en clair.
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
- Le fichier `mediamtx.yml` n’est jamais modifié automatiquement par le code :
  seul `mediamtx.yml.example` documente la cible.

Réf. : [`EXECUTION_PLAN_EMAG_3_0.md`](../08-Pilotage/EXECUTION_PLAN_EMAG_3_0.md) —
T-P0-17.
