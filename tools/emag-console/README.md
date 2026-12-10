# Console d'administration eM@g

Interface locale (Mac personnel) pour administrer une installation eM@g hébergée
sur un Mac mini : état PROD/DEV, démarrage/arrêt/redémarrage, déploiement,
journaux, et liste des accès (Prod, Dev, Mobile, DashboardTV, SSH, VS Code).

```bash
npm run console          # → http://127.0.0.1:4319  (ouvre le navigateur)
EMAG_CONSOLE_PORT=4320 npm run console   # si le port est pris
npm run console -- --no-open             # sans ouvrir le navigateur
npm run test:console                     # tests de régression (ports + rollback)
```

La configuration vit **hors du dépôt** : `~/.emag-console/config.json`
(utilisateur SSH, hôte, répertoires, ports, noms pm2, nom public). Elle est
modifiable depuis l'onglet « Configuration » de l'interface.

## Application macOS (dmg, icône dans le Dock)

```bash
npm run console:dmg        # construit tools/emag-console/dist/Console-emag.dmg
```

Ouvrir le dmg, glisser « Console eM@g » dans **Applications**, puis la garder
dans le Dock (clic droit sur l'icône → Options → **Garder dans le Dock**).

Au clic, l'application :

1. regarde quel processus écoute sur le port console ;
2. s'il est libre, démarre `tools/emag-console/server.js` en arrière-plan
   (journal : `~/Library/Logs/emag-console/console.log`) ;
3. ouvre la console dans le navigateur par défaut.

Si le port est déjà pris par **un autre programme**, une alerte donne son nom
et son PID, et rien n'est lancé : ouvrir le navigateur afficherait la mauvaise
application. Si c'est déjà la console, elle est réutilisée (lancement immédiat).

Points utiles :

- le paquet ne contient pas le projet : le lanceur utilise
  `localProjectDir` de `~/.emag-console/config.json` s'il contient la console,
  sinon le dossier enregistré au moment de la construction (relancer
  `npm run console:dmg` si le projet a été déplacé) ;
- le port vient de `consolePort` (`config.json`), sinon 4319 ;
  `EMAG_CONSOLE_PORT` le remplace ;
- un `.app` démarre avec un `PATH` minimal : le lanceur cherche `node` dans
  Homebrew, dans l'installeur officiel, puis dans le shell de connexion (nvm,
  fnm, volta) ;
- un chemin de projet avec des espaces est accepté (config ou dossier
  enregistré à la construction) ;
- le paquet est signé ad-hoc : macOS peut demander « Ouvrir » une fois
  (clic droit → Ouvrir) au premier lancement ;
- la signature n'est pas notariée : à refaire sur un autre Mac, ou lancer
  `npm run console:dmg` sur cet autre Mac.

## Service macOS (démarrage automatique)

```bash
bash tools/emag-console/install-macos-service.sh
bash tools/emag-console/install-macos-service.sh --uninstall
```

Le script installe un LaunchAgent `com.emag.console`
(`~/Library/LaunchAgents/com.emag.console.plist`) : la console démarre à
l'ouverture de session et est relancée automatiquement si le processus
s'arrête (`KeepAlive`). Elle reste accessible sur `http://127.0.0.1:4319/`
(ou le port de `~/.emag-console/config.json`) tant que la session est ouverte.

- journaux : `~/Library/Logs/emag-console/console.log` et `.error.log` ;
- le service lance `node server.js --no-open` (pas d’onglet ouvert à chaque
  connexion) ;
- si le port est déjà utilisé par un autre programme, le script s’arrête avec
  un message clair (PID et commande) sans toucher au service en place ;
- après le chargement, il vérifie que `http://127.0.0.1:<port>/` répond : sinon
  il affiche les journaux et retire le service au lieu de laisser une boucle ;
- ne pas lancer `npm run console` en parallèle sur le même port ;
- après un changement de « Port console » dans l'interface, recharger le
  service : `launchctl kickstart -k gui/$(id -u)/com.emag.console`.

## Ce que fait la console

- **Cible** : `Mac mini (SSH)` (commandes envoyées par `ssh`, `BatchMode`,
  ou clé/agent) ou
  `Cette machine` (utile tant que PROD tourne encore sur le Mac personnel).
  Seuls la liste pm2, la ligne d'état, les journaux, les boutons de commande,
  la Migration et le navigateur de dossiers suivent la cible. Les sondes,
  Accès, Réseau et Configuration viennent de la configuration enregistrée :
  identiques pour les deux cibles (rappel sur chaque panneau).
- **État** : `pm2 jlist` sur la cible + sondes HTTP depuis le Mac personnel
  (PROD web, PROD API, PROD direct LAN, DEV front, DEV API, DashboardTV).
- **Commandes** (liste blanche, aucune commande libre n'est exposée) :
  - PROD : démarrer / redémarrer / arrêter / **déployer** (`npm run deploy`) ;
  - DEV : démarrer (`npm run dev:start` en arrière-plan) / redémarrer / arrêter ;
  - Médias : redémarrer `mediamtx`.
- **Journaux** : `pm2 logs` (PROD) ou `logs/dev-console.log` (DEV).
- **Mode guidé PROD** : « Modifier les ports PROD… » affiche les ports
  d’`ecosystem.config.cjs` (API, preview, origines CORS, URLs MediaMTX), du
  `Caddyfile` (http_port/https_port, port alternatif, reverse_proxy) et de
  `mediamtx.yml`, avec `scripts/safe-deploy.sh` pour que les smoke tests suivent.
  « Vérifier les changements » montre les remplacements sans rien écrire ;
  « Écrire et redémarrer » demande confirmation, sauvegarde les fichiers en
  `*.emag-bak`, valide la configuration Caddy, redémarre l’API, le front et
  MediaMTX, recharge Caddy et tente un rollback en cas d’échec. Seuls les
  services concernés sont redémarrés (front, média, Caddy selon les fichiers
  modifiés). Le port TV et le SSH restent hors de ce mode.
  Le binaire et le Caddyfile viennent de la configuration, avec un couple par
  cible : `caddyBin`/`caddyfilePath` pour cette machine,
  `serverCaddyBin`/`serverCaddyfilePath` pour le Mac mini. Les deux postes
  n'ont pas les mêmes chemins :

  | Clé | Cible | Valeur sur ce poste |
  | --- | --- | --- |
  | `caddyBin` | locale | `/opt/homebrew/bin/caddy` |
  | `caddyfilePath` | locale | `/Users/reunion/eM@g/scripts/caddy/Caddyfile.dev` |
  | `serverCaddyBin` | serveur | `/Users/emag/.local/bin/caddy` |
  | `serverCaddyfilePath` | serveur | `/Users/emag/.config/caddy/Caddyfile` |

  Le défaut du code pour `caddyfilePath` est `/opt/homebrew/etc/Caddyfile` ; la
  valeur ci-dessus est celle enregistrée dans `~/.emag-console/config.json`, sur
  le fichier DEV de ce dépôt.

  La séparation est nécessaire car une seule paire de clés ne peut pas décrire
  les deux postes : le binaire Homebrew du Mac personnel n'existe pas sur le
  Mac mini, et le Caddyfile local est celui de l'instance DEV (port 8443),
  alors que le serveur utilise le fichier de la PROD (443 et 4173). Si un
  chemin manque sur la cible, le plan répond `ok: false` avec le chemin fautif
  et l'application s'arrête avant toute écriture. De même, un Caddyfile
  d'instance secondaire (`auto_https disable_redirects` ou `admin off`) est
  refusé : le plan ne peut pas y écrire `http_port`/`https_port`, car les ports
  80 et 443 appartiennent à l'instance PROD du même Mac.
- **Chemins** : les boutons « Parcourir… » ouvrent un navigateur de dossiers
  (sur le Mac mini via SSH, ou sur cette machine) : dossiers, volumes montés
  (disques réseau compris) et identification des dossiers projet eM@g
  (`package.json` + `apps/api`). Le dossier choisi remplit `Projet sur le
  serveur` / `Projet local` sans taper de chemin.
- **Accès** : tous les liens prêts à ouvrir/copier, y compris `ssh` et
  `code --remote ssh-remote+…` pour VS Code.
- **Adresses des services** : dans « Configuration », sept champs (PROD, PROD
  API, PROD direct LAN, DEV front, DEV API, Mobile, DashboardTV) remplacent
  l'adresse calculée depuis le nom et le port. Vide = calcul automatique ; le
  filigrane montre l'adresse utilisée. Seules les URL `http(s)://` sont
  acceptées. Ces adresses servent aux liens de l'onglet Accès et aux sondes
  d'état, pas aux ports déclarés dans le PDF de pare-feu. Changer l'utilisateur
  ou l'hôte SSH recalcule les filigranes sans écriture
  (`POST /api/config/preview`) ; l'hôte LAN suit l'hôte SSH tant qu'il n'a pas
  été changé. « Enregistrer » applique les adresses.
- **Migration** : onglet dédié pour déplacer eM@g vers un nouveau poste
  distant. « Vérifier (lecture seule) » affiche les contrôles du poste source
  (base, intégrité `PRAGMA integrity_check` en `-readonly`, commit, WAL) et du
  nouveau poste (SSH, Node 22, rsync, sqlite3, curl, espace disque, ports
  PROD libres), les avertissements, puis les trois étapes avec leurs commandes
  exactes. Rien n'est écrit avant :
  1. **pré-copie à chaud** — `rsync` du code, de `public/` et des données
     (hors base, `backups/`, `node_modules`, `.git`) ; la PROD continue ;
  2. **copie finale** — arrêt de la PROD, copie cohérente de la base avec
     `sqlite3 .backup` (jamais `cp` d'une base ouverte), transfert, bascule et
     `PRAGMA integrity_check` sur le nouveau poste. L'ancien serveur reste
     arrêté mais intact ;
  3. **démarrage + contrôles** — `npm ci`, `npm run deploy`, puis `/api/health`,
     intégrité de la base et `pm2 jlist` sur le nouveau poste.
  « Mémoriser ces valeurs » enregistre le poste, le dossier et la base dans
  `~/.emag-console/config.json` (`migration`) ; ils reviennent au démarrage.
  Le mot de passe SSH n'est jamais enregistré.
  L'étape 1 écrit sur le nouveau poste `.emag-precopie` (commit + branche
  copiés), car `.git` n'est jamais copié : le pré-vol lit ce fichier en
  premier, puis git, puis les fichiers `.git`. Sans lui, la version affichée
  serait celle de l'ancien `.git` et l'étape 1 resterait demandée.
  Le pré-vol du nouveau poste lit aussi `PROJECT_PRESENT`, `REMOTE_HEAD`,
  `REMOTE_BRANCH` et `REMOTE_DB_BYTES` : un dossier eM@g copié à la main est
  détecté, l'étape 1 est marquée « déjà copié » quand le commit est celui de la
  source, et une base déjà présente est signalée (l'étape 2 la remplace).
  Chaque étape demande une confirmation séparée. La bascule réseau (DuckDNS,
  routeur, Caddy) reste manuelle : ne laissez jamais les deux serveurs servir
  le même domaine. Un seul champ « Mot de passe SSH » (onglet Configuration)
  sert à tout (test SSH, migration) : il alimente un helper `SSH_ASKPASS`
  (fichier temporaire `0600`) : `ssh` et `rsync` demandent alors
  `BatchMode=no`. « Tester le SSH » teste l'utilisateur, l'hôte, le dossier et
  le mot de passe saisis (sans « Enregistrer ») et affiche le nom du poste,
  Node, la présence du projet et sa taille de base. Le mot de passe reste en
  mémoire, jamais dans `config.json` ni dans les arguments de commande ;
  « Oublier le mot de passe » (`POST /api/ssh/forget`) l'efface sans redémarrer.
- **Guide d'accès** : le bouton « Guide d'accès » imprime `/api/guide.pdf`, un
document d'une page pour les collaborateurs. Il donne le nom et le mot de passe
du Wi-Fi à utiliser, l'adresse de production, un QR code mobile, un QR code
pour le certificat, et la marche à suivre pour l'installer
(`http://<nom public>/ca`). Les adresses du document sont cliquables (liens
  PDF).
  La page `/ca` et le fichier `/emag-ca.crt` sont servis en HTTP par le
  `Caddyfile` de la PROD : un appareil qui ne connaît pas encore le certificat
  ne peut pas ouvrir la page HTTPS. Chaque poste et chaque téléphone l'installe
  une seule fois.
- **Réseau & pare-feu** : tableau de tous les ports (adresse, protocole,
  écoute, exposition, règle conseillée) et **PDF récapitulatif**
  (`/api/report.pdf`) à imprimer pour configurer le pare-feu du routeur et du
  mini. Seuls les ports DEV et console sont modifiables dans « Configuration →
  Ports » et **appliqués au lancement** ; les ports PROD/infrastructure y sont
  en **lecture seule** (avec l’endroit où les régler) pour que le PDF ne puisse
  pas afficher de valeurs fausses.

### Sécurité

- écoute **uniquement sur 127.0.0.1** ;
- actions limitées aux commandes de `lib/actions.js`, dérivées de la config ;
- les requêtes mutantes n'acceptent que l'origine exacte de la console
  (`http://127.0.0.1:<port>` ou `http://localhost:<port>`) ;
- l'outil ne stocke aucun secret : il s'appuie sur les clés SSH du Mac personnel.

---

# Migrer eM@g sur un Mac mini serveur

Objectif : le Mac mini héberge **PROD** (pm2 + Caddy + mediamtx) et **DEV** ;
le Mac personnel administre et développe à distance (SSH / VS Code Remote-SSH).

## 0. Vue d'ensemble des ports

| Service | Écoute | Exposition | Port |
| --- | --- | --- | --- |
| Caddy HTTPS (PROD, API, TV, PWA) | 0.0.0.0 | Internet | 443 |
| Caddy HTTP (ACME + redirection) | 0.0.0.0 | Internet | 80 |
| Caddy port alternatif du site | 0.0.0.0 | LAN (optionnel) | 4173 |
| PROD front (`vite preview`) | 127.0.0.1 | loopback | 4273 |
| PROD API (HTTPS) | 0.0.0.0 | LAN | 3443 |
| PROD API (HTTP → redirect HTTPS) | 0.0.0.0 | LAN | 3002 |
| PROD TV (ancien kiosque) | 0.0.0.0 | LAN | 3001 |
| DEV front (Vite) | 0.0.0.0 | LAN | 5174 (ou `EMAG_DEV_WEB_PORT`) |
| DEV API (`server.js --dev`) | 0.0.0.0 | LAN | 3003 (ou `EMAG_DEV_API_PORT`) |
| Console d'administration | 127.0.0.1 | loopback | 4319 |
| SSH | macOS | LAN/VPN | 22 |
| MediaMTX WebRTC/WHEP | `mediamtx.yml` | LAN | 8889 |
| MediaMTX RTSP | `mediamtx.yml` | loopback (recommandé) | 8554 |
| MediaMTX API REST | `mediamtx.yml` | loopback (recommandé) | 9997 |

Le PDF « Récapitulatif des accès réseau » (bouton de la console) reprend ce
tableau avec les adresses complètes et les règles de pare-feu recommandées.
Pour le pare-feu : ne rediriger que **80 et 443** depuis le routeur ; les
ports DEV, API directe, TV et médias restent sur le LAN/VPN ; le loopback ne
nécessite aucune règle. Seuls les ports DEV/console se changent dans
« Configuration → Ports » de la console (appliqués au redémarrage du DEV) ; les
autres sont affichés en lecture seule et se règlent dans
`apps/api/ecosystem.config.cjs`, le `Caddyfile`, `mediamtx.yml` et macOS.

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
La console peut déplacer ces ports (`EMAG_DEV_WEB_PORT` / `EMAG_DEV_API_PORT`) :
le script et le proxy Vite les lisent, il suffit de redémarrer le DEV depuis
l'interface. Le proxy `/api` du front pointe sur l'API du mini, donc tout passe
par le serveur.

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

### Sauvegarder la base sur ce poste (bouton « Données »)

Le bouton **Sauvegarder la base en local** de l'onglet Services :

1. demande à `sqlite3` une copie cohérente (`.backup`) sur la cible, dans
   `backups/emag-<horodatage>.db` — la PROD continue de tourner, la base est en
   WAL et un simple `cp` donnerait un fichier incohérent ;
2. rapatrie ce fichier en `scp` vers `backupLocalDir` (par défaut
   `~/emag-backups/`) ;
3. vérifie la copie locale avec `pragma quick_check` et affiche la taille.

Le fichier reste aussi sur le serveur, dans `backups/`. Les deux réglages
(`backupLocalDir`, base relative `apps/api/vehicules.db`) viennent de
`~/.emag-console/config.json`.

### Sondes HTTPS et autorité locale de Caddy

La PROD répond en HTTPS signé par l'autorité locale de Caddy. Node ne lit pas
le trousseau macOS : sans fichier d'autorité, chaque sonde HTTPS échoue en
`UNABLE_TO_GET_ISSUER_CERT_LOCALLY` et la console affiche la PROD en panne.

Copier une fois l'autorité racine du serveur sur ce poste :

```bash
scp 'emag@SRV-LOCMAT.local:/Users/emag/Library/Application Support/Caddy/pki/authorities/local/root.crt' \
  ~/.emag-console/caddy-root.crt
```

Le chemin est réglable par `caCertPath` dans la configuration.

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
