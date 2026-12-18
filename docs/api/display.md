# 📺 API Affichage TV (Dashboard)

> **Version** : 1.0.0  
> **Sources** : `displayRoutes.js`, `display/contentRoutes.js`, `display/configRoutes.js`, `display/sneakyRoutes.js`, `display/tvStateRoutes.js`, `display/tvPublicRoutes.js`, `display/weatherGifsRoutes.js`, `display/legacyTvRoutes.js`, `display/shared.js`  
> **Dernière MÀJ** : 18 décembre 2026

---

## Organisation des fichiers

Les routes `/api/display/*` sont réparties dans `apps/api/` :

| Fichier | Routes |
|---------|--------|
| `displayRoutes.js` | Montage des sous-modules |
| `display/contentRoutes.js` | Écrans, playlists, médias, messages, templates, logs, statistiques |
| `display/configRoutes.js` | Apparence, messages d'accueil, sidebar, règles de couleurs et d'icônes, GIFs de lieux, logo |
| `display/sneakyRoutes.js` | Photo furtive et message furtif |
| `display/tvStateRoutes.js` | État complet pour l'aperçu TV admin (`tv-state`) |
| `display/tvPublicRoutes.js` | État public TV (`tv-public-state`), alarme de test, événements terminés (`completed-events`, `complete-event`, `uncomplete-event`) |
| `display/weatherGifsRoutes.js` | Météo (`weather`) et GIFs statiques (`gifs/:filename`) |
| `display/legacyTvRoutes.js` | Routes legacy du client TV |
| `display/shared.js` | Helpers partagés : libellés de sections, MIME images, lecture config, fichiers JSON, garde anti-traversée de chemin, proxy météo |

---

## Écrans

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/display/screens` | ✅🔑 | Liste écrans TV liés aux affaires |
| POST | `/api/display/screens` | ✅🔑 | Configure écran (nom, layout, affaire assignée) |
| PUT | `/api/display/screens/:id` | ✅🔑 | MAJ config écran |
| DELETE | `/api/display/screens/:id` | ✅🔑 | Supprime écran |

---

## Playlists

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/display/playlists` | ✅ | Playlists média (rotation sur écrans) |
| POST | `/api/display/playlists` | ✅🔑 | Crée playlist |
| PUT | `/api/display/playlists/:id` | ✅🔑 | MAJ playlist |
| DELETE | `/api/display/playlists/:id` | ✅🔑 | Supprime playlist |

---

## Médias

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| POST | `/api/display/media/upload` | ✅🔑 | Upload média (image/vidéo, max 50Mo, multer) |
| GET | `/api/display/media/:id` | ✅ | Sert fichier média |
| DELETE | `/api/display/media/:id` | ✅🔑 | Supprime média |

---

## Messages

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| GET | `/api/display/messages` | ✅ | Messages alerte/info pour écrans |
| POST | `/api/display/messages` | ✅🔑 | Crée message (expiration, catégorie) |
| PUT | `/api/display/messages/:id` | ✅🔑 | MAJ message |
| DELETE | `/api/display/messages/:id` | ✅🔑 | Supprime message |

---

## Endpoints spéciaux

| Méthode | Endpoint | Auth | Description |
|---------|----------|:----:|-------------|
| POST | `/api/display/alarm/test` | ✅🔑 | Déclenche alarme test sur tous les écrans |
| GET | `/api/display/current-affaires` | TV Token | Affaires du jour (pour client TV, auth par `verifyTvToken` — Phase 1) |

---

## Client TV

Le client TV (`apps/tv-client/`) s'authentifie via un token spécifique (`TV_ACCESS_TOKEN`).  
Les endpoints publics pour le client TV sont protégés par le middleware `verifyTvToken` (Phase 1 sécurité).

### Alertes sonores : autoplay et déverrouillage

Le client TV joue deux sons avec `new Audio()` : `/SNCF.wav` (fin de tâche, `checkAlarms`
chaque seconde) et le `soundPath` des alertes par section (`/alert-sounds/<fichier>.wav`,
règles `task_alert_rules`, joué une fois puis arrêté à l'acquittement).

Un écran kiosk n'a **aucune interaction** : Chromium considère qu'il n'y a pas d'activation
utilisateur et refuse `audio.play()` (`NotAllowedError`) → écran muet. Deux protections :

1. **Lanceur kiosk** (`scripts/kiosk-dashboard-pi.sh`) : `--autoplay-policy=no-user-gesture-required`
   autorise le son dès le chargement (solution de fond).
2. **Rejeu côté client** (`apps/tv-client/main.js`, moteur `playSound` / `flushPendingSounds`) :
   un son refusé reste en attente et est rejoué automatiquement (backoff 5 s / 15 s / 60 s),
   ainsi qu'au premier geste réel (clic, toucher, clavier), au focus et au retour au premier plan.

### Lanceur kiosk Raspberry Pi

```bash
./scripts/kiosk-dashboard-pi.sh "https://magsav.duckdns.org:3443/tv-client/index.html"
# ou via TV_URL=… / TV_USER_DATA_DIR=…
```

Le script détecte `chromium-browser`/`chromium`, force `DISPLAY=:0` si absent et lance
Chromium en `--kiosk` avec l'autoplay autorisé. Pour un démarrage automatique, unité
systemd utilisateur :

```ini
# ~/.config/systemd/user/kiosk-tv.service
[Unit]
Description=Kiosk Dashboard TV
After=graphical-session.target

[Service]
Environment=TV_URL=https://magsav.duckdns.org:3443/tv-client/index.html
ExecStart=/home/pi/eMag/scripts/kiosk-dashboard-pi.sh
Restart=always

[Install]
WantedBy=graphical-session.target
```

```bash
systemctl --user enable --now kiosk-tv.service
```

Si l'image est figée alors que le son fonctionne ailleurs, contrôler la sortie audio du Pi :
`aplay -l`, `amixer -c 0 sset PCM unmute && amixer -c 0 sset PCM 90%`, puis HDMI vs jack
dans `sudo raspi-config` (System Options → Audio).
