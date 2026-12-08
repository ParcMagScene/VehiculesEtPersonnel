# Console d'administration eM@g

Interface locale (Mac personnel) pour administrer une installation eM@g hébergée
sur un Mac mini : état PROD/DEV, démarrage/arrêt/redémarrage, déploiement,
journaux, et liste des accès (Prod, Dev, Mobile, DashboardTV, SSH, VS Code).

```bash
npm run console          # → http://127.0.0.1:4319  (ouvre le navigateur)
EMAG_CONSOLE_PORT=4320 npm run console   # si le port est pris
npm run console -- --no-open             # sans ouvrir le navigateur
```

La configuration vit **hors du dépôt** : `~/.emag-console/config.json`
(utilisateur SSH, hôte, répertoires, ports, noms pm2, nom public). Elle est
modifiable depuis l'onglet « Configuration » de l'interface.

## Ce que fait la console

- **Cible** : `Mac mini (SSH)` (commandes envoyées par `ssh`, `BatchMode`) ou
  `Cette machine` (utile tant que PROD tourne encore sur le Mac personnel).
- **État** : `pm2 jlist` sur la cible + sondes HTTP depuis le Mac personnel
  (PROD web, PROD API, PROD direct LAN, DEV front, DEV API, DashboardTV).
- **Commandes** (liste blanche, aucune commande libre n'est exposée) :
  - PROD : démarrer / redémarrer / arrêter / **déployer** (`npm run deploy`) ;
  - DEV : démarrer (`npm run dev:start` en arrière-plan) / redémarrer / arrêter ;
  - Médias : redémarrer `mediamtx`.
- **Journaux** : `pm2 logs` (PROD) ou `logs/dev-console.log` (DEV).
- **Accès** : tous les liens prêts à ouvrir/copier, y compris `ssh` et
  `code --remote ssh-remote+…` pour VS Code.

### Sécurité

- écoute **uniquement sur 127.0.0.1** ;
- actions limitées aux commandes de `lib/actions.js`, dérivées de la config ;
- les requêtes mutantes vérifient l'origine (localhost) ;
- l'outil ne stocke aucun secret : il s'appuie sur les clés SSH du Mac personnel.

---

# Migrer eM@g sur un Mac mini serveur

Objectif : le Mac mini héberge **PROD** (pm2 + Caddy + mediamtx) et **DEV** ;
le Mac personnel administre et développe à distance (SSH / VS Code Remote-SSH).

## 0. Vue d'ensemble des ports

| Service | Où | Port |
| --- | --- | --- |
| Caddy (TLS, `magsav.duckdns.org`) | mini | 443 / 80 / 4173 |
| PROD front (`vite preview`) | mini, loopback | 4273 |
| PROD API (HTTP → redirect HTTPS) | mini | 3002 |
| PROD API (HTTPS) | mini | 3443 |
| DEV front (Vite) | mini, LAN | 5174 |
| DEV API (`server.js --dev`) | mini, LAN | 3003 |
| mediamtx (vidéo) | mini | selon `mediamtx.yml` |

## 1. Préparer le Mac mini

1. Compte utilisateur, **Réglages → Économiseur d'énergie** : désactiver la
   mise en veille (`sudo pmset -a sleep 0 disksleep 0 womp 1`), activer
   « Redémarrer automatiquement après une coupure ».
2. Outils : Xcode Command Line Tools, [Homebrew](https://brew.sh), `node@22`
   (le projet exige `>=22 <23`), `git`, `pm2`, `caddy`, `mediamtx`, `ffmpeg`.
   ```bash
   brew install node@22 git pm2 caddy ffmpeg
   brew services start caddy      # ou lancement manuel avec le Caddyfile
   ```
3. Démarrage automatique de pm2 au login :
   ```bash
   pm2 startup            # exécuter la ligne affichée
   pm2 save
   ```

## 2. Installer le projet

```bash
# sur le mini
git clone git@github.com:ParcMagScene/VehiculesEtPersonnel.git ~/eM@g
cd ~/eM@g && git checkout dev
npm ci
npm run build --workspace=apps/web        # ou laisser `npm run deploy` le faire
```

À récupérer de l'ancienne machine (ce qui n'est pas dans Git) :

```bash
# depuis l'ancienne machine, vers le mini
rsync -av --progress apps/api/vehicules.db* mini.local:~/eM@g/apps/api/
rsync -av --progress ssl/ mini.local:~/eM@g/ssl/
rsync -av --progress public/ mini.local:~/eM@g/public/
rsync -av --progress backups/ mini.local:~/eM@g/backups/
rsync -av --progress .env* mini.local:~/eM@g/
rsync -av --progress mediamtx.yml mini.local:~/eM@g/
```

> Les `.env` (clés Google/Sonos/Sentry, secrets JWT) ne sont pas versionnés :
> c'est le point à ne pas oublier. Vérifier aussi `apps/api/.env*`.

## 3. Démarrer PROD sur le mini

```bash
cd ~/eM@g
pm2 start apps/api/ecosystem.config.cjs    # vehicules-backend + vehicules + mediamtx
pm2 save
npm run deploy                             # build + smoke /api/health (comme d'habitude)
```

Vérifications : `curl -s http://127.0.0.1:3002/api/health`,
`curl -s http://127.0.0.1:4273/ | head`, `pm2 list`.

## 4. Caddy (le domaine public)

`/opt/homebrew/etc/Caddyfile` (ou `~/Caddyfile` selon l'installation) :

```caddyfile
# noms du même site : public, LAN et (optionnel) Tailscale
magsav.duckdns.org, Mac-mini-de-reunion.local {
  encode zstd gzip
  header {
    X-Content-Type-Options nosniff
    X-Frame-Options SAMEORIGIN
    Referrer-Policy strict-origin-when-cross-origin
  }
  reverse_proxy localhost:4273
}
```

Puis `brew services restart caddy` (ou `caddy reload --config ~/Caddyfile`).
Sans le nom LAN dans le bloc de site, Caddy répond `400` sur
`http://Mac-mini-de-reunion.local:4173/` (Host inconnu) — c'est le seul cas où
l'accès direct au LAN échoue.
Chez DuckDNS, faire pointer `magsav.duckdns.org` sur l'IP publique du mini et
rediriger les ports **80 et 443** du routeur vers le mini (Caddy gère le TLS).
Si l'opérateur n'offre pas d'IP fixe, `duckdns` + un cron de mise à jour d'IP
suffit ; sinon, Tailscale (voir plus bas) évite toute redirection de port.

## 5. Accès depuis le Mac personnel

### SSH + VS Code (développement)

```bash
ssh-copy-id reunion@mac-mini-de-reunion.local     # une seule fois
```

`~/.ssh/config` sur le Mac personnel :

```
Host emag
  HostName mac-mini-de-reunion.local
  User reunion
  IdentityFile ~/.ssh/id_ed25519
  ServerAliveInterval 30
```

Puis `code --remote ssh-remote+emag /Users/reunion/eM@g` : le code est édité
directement sur le mini, les commandes (npm, git, pm2) y sont exécutées — DEV
comme PROD restent sur le serveur, cohérent avec la console.

### DEV accessible depuis le navigateur du Mac personnel

`npm run dev:start` sur le mini lance Vite sur `0.0.0.0:5174` et l'API sur
`3003` : `http://mac-mini-de-reunion.local:5174` fonctionne tel quel sur le LAN.
Le proxy `/api` du front pointe sur `localhost:3003`, donc tout passe par le mini.

### Hors du LAN (mobile, déplacements)

Recommandé : **Tailscale** sur le mini et sur le Mac personnel (et le téléphone).
- PROD : `https://magsav.duckdns.org` (Caddy) ou `https://mac-mini.<tailnet>.ts.net` ;
- DEV : `http://mac-mini.<tailnet>.ts.net:5174` (aucun port à ouvrir sur le routeur) ;
- SSH : `ssh reunion@mac-mini` via MagicDNS.

Alternative sans Tailscale : rediriger 80/443 vers Caddy pour la PROD uniquement,
et laisser DEV strictement sur le LAN (ne jamais exposer 3003/5174 sur Internet :
ce sont des serveurs de développement, sans TLS ni durcissement).

## 6. DashboardTV (Raspberry Pi)

Rien à changer côté code : le kiosque pointe sur
`https://magsav.duckdns.org/tv-client/index.html` (voir
`scripts/kiosk-dashboard-pi.sh`). Après bascule, vérifier sur le Pi :

```bash
curl -sI https://magsav.duckdns.org/tv-client/index.html | head -3
```

Le client TV interroge `/api/sonos/now-playing` toutes les 5 s via le proxy du
front : le 503 transitoire pendant un redémarrage est désormais géré sans
message d'erreur (dernier état conservé).

## 7. Sauvegardes et supervision

- `scripts/backup-databases.sh` (déjà branché en `post_update` pm2) : planifier
  un `launchd`/`cron` quotidien vers `~/eM@g/backups/`, et copier ce dossier
  hors du mini (Time Machine ou `rsync` vers le Mac personnel).
- `pm2 monit` / la console pour l'état ; `pm2 logs --lines 200` en cas d'incident.
- Mise à jour : `git pull`, `npm ci` si les dépendances changent, puis
  `npm run deploy` — jamais de `pm2 restart` manuel du front sans build.

## 8. Checklist de bascule

1. Mini prêt : projet cloné, `.env`, `ssl/`, base `vehicules.db`, build OK.
2. `pm2 start apps/api/ecosystem.config.cjs` + `pm2 save` + `npm run deploy`
   (smoke `/api/health` OK).
3. Caddy actif sur le mini, `https://magsav.duckdns.org` répond.
4. DuckDNS/routeur pointés sur le mini ; l'ancienne machine **arrêtée**
   (`pm2 stop all`) pour éviter deux serveurs sur le même domaine.
5. Kiosque TV et mobile rechargés ; console lancée depuis le Mac personnel
   (`npm run console`) et cible « Mac mini (SSH) » verte.
6. Ancienne machine conservée quelques jours en secours (base en lecture seule).
