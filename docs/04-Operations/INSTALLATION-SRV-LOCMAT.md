# 🖥️ Installation de SRV-LOCMAT

> Serveur de production : Mac mini SRV-LOCMAT (LAN `srv-locmat.local` / `192.168.30.250`).
> Noms publics HTTPS : eM@g `https://emag.duckdns.org` et MagTools `https://magtools.duckdns.org`.
> Deux comptes : `ladmin` (propriétaire du dossier projet) et `emag` (services pm2).
> Cette page décrit les quatre réglages à refaire sur un nouveau poste.

Le projet vit dans `/Users/ladmin/eM@g`. Les services pm2 tournent sous `emag`
et utilisent `/Users/emag/.pm2`.

---

## 1. Démarrage au boot : LaunchDaemon `com.PM2`

`pm2 startup` seul ne suffit pas : sur macOS il écrit un **agent de session**
dans `~/Library/LaunchAgents`, et il échoue si le dossier n'existe pas :

```
Target path   /Users/ladmin/Library/LaunchAgents/pm2.emag.plist
[PM2][ERROR] Failure when trying to write startup script
```

Un agent ne démarre qu'à l'ouverture de session. Pour un serveur sans session
ouverte, il faut un **démon système** dans `/Library/LaunchDaemons`.

Fichier `/Library/LaunchDaemons/com.PM2.plist` (`root:wheel`, `644`) :

```xml
<key>Label</key><string>com.PM2</string>
<key>UserName</key><string>emag</string>
<key>KeepAlive</key><true/>
<key>RunAtLoad</key><true/>
<key>OnDemand</key><false/>
<key>LaunchOnlyOnce</key><true/>
<key>ProgramArguments</key>
<array>
  <string>/bin/sh</string>
  <string>-c</string>
  <string>/Users/emag/.nvm/versions/node/v22.24.0/lib/node_modules/pm2/bin/pm2 resurrect</string>
</array>
<key>EnvironmentVariables</key>
<dict>
  <key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin:/Users/emag/.nvm/versions/node/v22.24.0/bin</string>
  <key>PM2_HOME</key><string>/Users/emag/.pm2</string>
</dict>
```

`LaunchOnlyOnce` est indispensable : avec `KeepAlive` seul, launchd relance
`pm2 resurrect` en boucle, car la commande se termine après avoir démarré les
process.

Enregistrer la liste des process, sinon `resurrect` ne démarre rien :

```bash
pm2 save          # écrit /Users/emag/.pm2/dump.pm2
```

Installation et contrôle :

```bash
sudo install -m 644 -o root -g wheel com.PM2.plist /Library/LaunchDaemons/
plutil -lint /Library/LaunchDaemons/com.PM2.plist
# après redémarrage
pm2 list && curl -sk https://127.0.0.1:3443/api/health
```

Ne pas charger le démon à chaud quand les process tournent déjà : `resurrect`
créerait des doublons sur les mêmes ports.

---

## 2. Accès GitHub de `emag` : deploy key

Le dépôt distant est `git@github.com:ParcMagScene/VehiculesEtPersonnel.git`.

```bash
# sur SRV-LOCMAT, en emag
ssh-keygen -t ed25519 -N "" -C "emag@srv-locmat" -f ~/.ssh/id_ed25519
ssh-keyscan -t rsa,ecdsa,ed25519 github.com >> ~/.ssh/known_hosts
cat ~/.ssh/id_ed25519.pub
```

Clé actuelle : `SHA256:cAmqlXn/XBT17EiSqBKN2KTq7vbiuYs6m57GxxtFpH8`.

Dans GitHub : dépôt → Settings → Deploy keys → Add deploy key.
Cocher **Allow write access** si le serveur doit aussi faire des `git push`.

C'est une deploy key, pas une clé de compte : elle n'ouvre que ce dépôt.

Le dépôt appartient à `ladmin`, donc `git` refuse de travailler dedans pour un
autre compte. À déclarer une fois :

```bash
git config --global --add safe.directory /Users/ladmin/eM@g
```

Contrôle :

```bash
git ls-remote origin dev
git fetch origin
```

### Synchroniser le dépôt : un seul compte

Le dépôt appartient à `ladmin`, la deploy key appartient à `emag`. Les deux
comptes doivent donc écrire dans `.git`. Réglage à faire une fois, en `ladmin`
dans le dépôt :

```bash
git config core.sharedRepository group
chgrp -R staff .git
chmod -R g+rwX .git
find .git -type d -exec chmod g+ws {} \;
```

`core.sharedRepository group` fait créer par git des fichiers `660` et des
dossiers `2770` : les deux comptes restent capables de commiter et de récupérer.
Sans cela, `emag` échoue avec `failed to write object` et `ladmin` n'a aucun
accès GitHub.

La synchronisation se fait ensuite en `emag`, qui détient la clé :

```bash
# sur SRV-LOCMAT, en emag
cd /Users/ladmin/eM@g && ./scripts/srv-sync.sh
./scripts/srv-sync.sh --deploy    # récupère puis déploie
```

Le script `scripts/srv-sync.sh` fait `git pull --ff-only origin dev`, affiche le
commit obtenu et le nombre de fichiers modifiés, puis lance `npm run deploy`
avec `--deploy`. Il remet aussi `node` et `pm2` dans le `PATH`, ce qu'une
session SSH non interactive ne fait pas.

---

## 3. Node et npm hors session nvm

`node` et `npm` vivent dans nvm :
`/Users/emag/.nvm/versions/node/v22.24.0/bin`.

Une session SSH non interactive ne charge pas le profil du shell : son `PATH`
reste `/usr/bin:/bin:/usr/sbin:/sbin`. Le hook husky de `git push` échoue alors :

```
.husky/pre-push: line 27: npm: command not found
```

Un lien dans `/usr/local/bin` ne règle rien : ce dossier n'existe pas sur ce
Mac, et il n'est pas dans ce `PATH`. La solution est de faire passer le `PATH`
par `sshd` :

```bash
# /etc/ssh/sshd_config  (sauvegarder le fichier avant)
PermitUserEnvironment yes
sudo sshd -t && sudo launchctl kickstart -k system/com.openssh.sshd
```

```bash
# /Users/emag/.ssh/environment  (chmod 600)
PATH=/Users/emag/.nvm/versions/node/v22.24.0/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
```

Contrôle (nouvelle connexion obligatoire) :

```bash
ssh emag@srv-locmat.local 'echo $PATH; command -v npm'
```

---

## 4. Origines CORS autorisées : `ALLOWED_ORIGINS`

L'API refuse toute origine absente de `ALLOWED_ORIGINS` (`apps/api/ecosystem.config.cjs`
pour pm2, et `apps/api/.env`). Une
origine oubliée casse la connexion et l'écran de demande d'accès :

```
POST /api/auth/login 500 (Internal Server Error)
❌ CORS bloqué pour origin: "http://srv-locmat.local:4273"
[UNHANDLED] POST /api/auth/login: Error: CORS non autorisé
```

La valeur active sur SRV-LOCMAT, une ligne, sans espace :

```bash
ALLOWED_ORIGINS=http://localhost:4173,http://127.0.0.1:4173,http://localhost:4273,http://127.0.0.1:4273,http://srv-locmat.local,http://srv-locmat.local:4273,http://192.168.30.250,http://192.168.30.250:4273,https://srv-locmat.local,https://srv-locmat.local:4173,https://192.168.30.250,https://192.168.30.250:4173,https://emag.duckdns.org,http://localhost:5174,http://localhost:5175,http://localhost:5178
```

- `https://emag.duckdns.org` : nom public eM@g (Caddy, Let's Encrypt).
- `https://srv-locmat.local` et `https://192.168.30.250` : accès LAN.
- `https://…:4173` : QR codes déjà imprimés.
- `localhost` et `127.0.0.1` : développement (4173, 4273, 5174, 5175, 5178).
- Les entrées `http://` vers le serveur restent pour les pages en cache.

La même valeur doit être dans `apps/api/ecosystem.config.cjs` et
`apps/api/.env`. Après modification, relancer :

```bash
pm2 restart vehicules-backend --update-env
pm2 logs vehicules-backend --lines 30 --nostream | grep "Origines CORS"
```

Un port compte comme une origine différente : `https://srv-locmat.local` et
`https://srv-locmat.local:4173` sont deux entrées, pas une. Chaque origine
publique ou LAN utilisée doit être présente.

`apps/api/.env` n'est pas versionné. Le modèle versionné est
`apps/api/.env.example` : il porte un exemple en commentaire, à recopier sur un
poste neuf avant le premier démarrage de l'API.

---

## 5. HTTPS : noms publics et réseau local

Deux noms publics DuckDNS pointent sur SRV-LOCMAT :

- eM@g : `https://emag.duckdns.org`
- MagTools : `https://magtools.duckdns.org`

Caddy les sert avec des certificats **Let's Encrypt** renouvelés
automatiquement. Le fichier actif est
`/Users/emag/.config/caddy/Caddyfile` :

- `emag.duckdns.org` → `reverse_proxy 127.0.0.1:4273` (front PROD), `/ca` et
  `/emag-ca.crt` limités au LAN (`remote_ip private_ranges`) ;
- `magtools.duckdns.org` → `reverse_proxy 127.0.0.1:8081` (Laravel MagTools) ;
- les blocs LAN `srv-locmat.local` / `192.168.30.250` restent servis avec
  l'autorité interne de Caddy (`tls internal`).

| Fichier | Usage | Adresse |
| --- | --- | --- |
| `/Users/emag/.config/caddy/Caddyfile` (SRV) | PROD publique | `https://emag.duckdns.org`, `https://magtools.duckdns.org` |
| `scripts/caddy/Caddyfile.dev` | instance DEV, port 8443 (LAN) | `https://srv-locmat.local:8443` |
| `scripts/caddy/Caddyfile.prod` | modèle LAN (non public) | `https://srv-locmat.local` |

`scripts/caddy/Caddyfile.prod` est conservé comme modèle pour le réseau local.
Ne pas l'utiliser pour les noms publics.

Démarrage en DEV (l'API DEV doit accepter l'origine https dans
`apps/api/.env.development`) :

```bash
npm run dev:start
caddy run --config scripts/caddy/Caddyfile.dev   # autre terminal
```

L'autorité racine LAN se télécharge sur `https://srv-locmat.local:8443/emag-ca.crt`.
Les noms publics n'ont pas besoin de cette autorité. Procédure par appareil et
points à ne pas oublier : voir `scripts/caddy/README.md`.

---

## 6. Certificat sur les téléphones et raccourcis d'écran d'accueil

Pour les noms publics `https://emag.duckdns.org` et
`https://magtools.duckdns.org`, le certificat Let's Encrypt est reconnu par
tous les téléphones : rien à installer, et l'application PWA s'ajoute
normalement à l'écran d'accueil.

L'autorité interne de Caddy ne reste utile que pour les noms LAN
(`https://srv-locmat.local`). En PROD LAN, le port 80 ne redirige pas tout vers
HTTPS : deux adresses y restent en HTTP, exprès :

| Adresse | Contenu |
| --- | --- |
| `http://srv-locmat.local/ca` | page d'installation (`scripts/caddy/ca-install.html`) |
| `http://srv-locmat.local/emag-ca.crt` | le certificat à télécharger |

Sur le nom public `emag.duckdns.org`, ces deux chemins sont limités au réseau
local (`remote_ip private_ranges`).

Raison : un téléphone qui ne connaît pas encore l'autorité ne peut pas ouvrir
la page HTTPS LAN, et l'avertissement accepté à la main ne suit pas dans un
raccourci d'écran d'accueil (nouveau processus). Sans autorité de confiance, le
raccourci LAN redemande le certificat à chaque ouverture.

Points à respecter pour le LAN :

- **iPhone et iPad** : télécharger dans Safari, Réglages › Profil téléchargé ›
  Installer, puis Réglages › Général › Informations › Réglages de confiance et
  activer « Caddy Local Authority … ». Sans cette activation, Safari redemande
  le certificat.
- **Android** : Paramètres › Sécurité › Chiffrement et identifiants › Installer
  un certificat › Certificat d'AC. Le message « un tiers peut surveiller votre
  réseau » est normal.
- **Raccourci** : le créer après l'installation du certificat, puis se
  connecter une fois dedans. Un raccourci garde sa propre session, séparée de
  celle du navigateur.
- **Android, erreur pendant l'installation de l'application** : Chrome délègue
  la création de l'application à des serveurs Google, qui ne savent pas
  résoudre un nom `.local`. Utiliser le nom public
  `https://emag.duckdns.org/#/mobile` ou le menu › « Ajouter à l'écran
  d'accueil ».

Le certificat LAN est renouvelé par Caddy toutes les 12 heures. Les certificats
Let's Encrypt des noms publics sont renouvelés automatiquement par Caddy.

---

## 7. Accès distant au DEV par Tailscale

Le DEV n'est pas ouvert sur Internet : le port 5174 écoute seulement sur
`127.0.0.1` (réglage `server.host` dans `apps/web/vite.config.js`). Pour y
accéder depuis l'extérieur, le serveur rejoint un réseau privé Tailscale et
Tailscale Serve publie Vite uniquement dans ce réseau, en HTTPS. Aucun
transfert de port sur la box n'est nécessaire.

- **Nom du serveur dans le tailnet** : `srv-locmat-dev`
- **Adresse IP Tailscale** : `100.84.167.13`
- **Suffixe MagicDNS** : `tail61b481.ts.net`
- **Adresse DEV distante** : `https://srv-locmat-dev.tail61b481.ts.net/dev/`

### Installation sur SRV-LOCMAT

La variante open source `tailscale` / `tailscaled` fonctionne sans droit
administrateur, en mode « userspace » (pas d'interface réseau système).
Les binaires sont dans `/Users/emag/bin/` (version 1.106.7, macOS arm64,
extraits du paquet Homebrew `tailscale`).

```bash
# Depuis un poste avec Homebrew (même architecture arm64)
brew fetch --formula tailscale
mkdir -p /tmp/ts-tailscale
tar -xzf "$(brew --cache --formula tailscale)" -C /tmp/ts-tailscale
scp /tmp/ts-tailscale/tailscale/1.106.7/bin/tailscale \
    /tmp/ts-tailscale/tailscale/1.106.7/bin/tailscaled \
    emag@srv-locmat.local:/Users/emag/bin/
ssh emag@srv-locmat.local "chmod 755 ~/bin/tailscale ~/bin/tailscaled"

# État local et identité du nœud
ssh emag@srv-locmat.local "mkdir -p ~/.tailscale && chmod 700 ~/.tailscale"
```

La connexion au compte Tailscale se fait une fois, avec le lien affiché par
`tailscale up` :

```bash
/Users/emag/bin/tailscale --socket=/Users/emag/.tailscale/tailscaled.sock \
  up --hostname=srv-locmat-dev
```

Contrôle :

```bash
/Users/emag/bin/tailscale --socket=/Users/emag/.tailscale/tailscaled.sock status
/Users/emag/bin/tailscale --socket=/Users/emag/.tailscale/tailscaled.sock ip -4
# 100.84.167.13
```

### Service PM2

`tailscaled` tourne sous l'utilisateur `emag`, géré par PM2 et donc relancé au
boot par le LaunchDaemon `com.PM2` après `pm2 save` :

```bash
pm2 start /Users/emag/bin/tailscaled --name tailscale -- \
  --tun=userspace-networking \
  --statedir=/Users/emag/.tailscale \
  --socket=/Users/emag/.tailscale/tailscaled.sock \
  --socks5-server=127.0.0.1:1055
pm2 save
```

Le proxy SOCKS5 local (`127.0.0.1:1055`) sert aux contrôles depuis le serveur
lui-même ; il n'est pas exposé sur le réseau. Commandes utiles :

```bash
pm2 status tailscale
pm2 logs tailscale --lines 30 --nostream
pm2 restart tailscale
```

### Tailscale Serve

Tailscale Serve expose le nom `srv-locmat-dev.tail61b481.ts.net` en HTTPS, avec
un certificat reconnu par les appareils du tailnet. La fonction doit être
activée une fois dans la console d'administration Tailscale (propriétaire du
tailnet : `alexandervdf.github`) ; sinon la commande répond
`Serve is not enabled on your tailnet` avec un lien d'activation.

Le relais vise Caddy DEV (`https+insecure://127.0.0.1:8443`), et non Vite
directement : Caddy sert le front sous `/dev/` et les fichiers publics à la
racine (`/Photos/...`, `/Logos/...`, `/photos-list.json`). Un proxy direct vers
Vite (`5174`) renvoie 404 sur ces chemins absolus et casse les photos.

`scripts/caddy/Caddyfile.dev` doit donc écouter aussi les noms
`srv-locmat-dev.tail61b481.ts.net:8443` et `127.0.0.1:8443` (SNI utilisé par
Tailscale Serve) :

```caddyfile
https://srv-locmat.local:8443, https://192.168.30.250:8443, https://srv-locmat-dev.tail61b481.ts.net:8443, https://127.0.0.1:8443 {
```

Après modification du fichier, relancer `pm2 restart caddy-dev`.

```bash
# Publication de Caddy DEV (8443) dans le tailnet uniquement
/Users/emag/bin/tailscale --socket=/Users/emag/.tailscale/tailscaled.sock \
  serve --bg https+insecure://127.0.0.1:8443

# Vérification de la configuration
/Users/emag/bin/tailscale --socket=/Users/emag/.tailscale/tailscaled.sock \
  serve status
```

La configuration Serve est enregistrée dans l'état de `tailscaled` et revient
après un redémarrage du service. Pour l'arrêter :
`tailscale --socket=… serve --https=443 off` (ou `pm2 stop tailscale`).

L'API DEV doit accepter l'origine HTTPS du tailnet dans
`apps/api/.env.development` :

```bash
ALLOWED_ORIGINS=...,https://srv-locmat-dev.tail61b481.ts.net
```

Après modification, relancer le backend DEV :
`pm2 restart vehicules-backend-dev`.

### Connexion depuis l'extérieur

1. Installer l'application Tailscale sur le téléphone ou l'ordinateur distant.
2. Se connecter avec le même compte Tailscale (`AlexanderVDF@`).
3. Activer le VPN Tailscale.
4. Ouvrir `https://srv-locmat-dev.tail61b481.ts.net/dev/`.

L'accès LAN existant reste disponible via `https://srv-locmat.local/dev/` ou
`https://srv-locmat.local:8443/dev/` (Caddy DEV). Vérifier que Vite n'écoute
jamais sur `0.0.0.0` : `lsof -nP -iTCP:5174 -sTCP:LISTEN` doit afficher
`127.0.0.1:5174`. Ne pas activer Tailscale Funnel : Serve reste limité au
tailnet.

Contrôle depuis un appareil du tailnet :

```bash
curl -sI https://srv-locmat-dev.tail61b481.ts.net/dev/ | head -1
curl -s -H 'Origin: https://srv-locmat-dev.tail61b481.ts.net' \
  https://srv-locmat-dev.tail61b481.ts.net/dev/api/health
```

Depuis le serveur lui-même, passer par le proxy SOCKS5 local :

```bash
curl -s -x socks5h://127.0.0.1:1055 -o /dev/null -w '%{http_code}\n' \
  https://srv-locmat-dev.tail61b481.ts.net/dev/
curl -s -x socks5h://127.0.0.1:1055 -o /dev/null -w '%{http_code}\n' \
  https://srv-locmat-dev.tail61b481.ts.net/Logos/LogoEmagTransp.png
```

---

## ✅ Contrôles après une migration

```bash
# services
pm2 list                                   # 4 process online
pm2 save
curl -sk https://127.0.0.1:3443/api/health # prod
curl -s  http://127.0.0.1:3003/api/health  # dev

# démarrage au boot
plutil -lint /Library/LaunchDaemons/com.PM2.plist
ls -l /Library/LaunchDaemons/com.PM2.plist # root:wheel 644

# git depuis emag, hooks compris
cd /Users/ladmin/eM@g
git fetch origin && git push --dry-run origin dev

# ssh sans mot de passe
ssh -o BatchMode=yes emag@srv-locmat.local id -un
ssh -o BatchMode=yes ladmin@srv-locmat.local id -un

# CORS : l'origine publique doit être acceptée (en-tête présent)
curl -s -D - -o /dev/null -H 'Origin: https://emag.duckdns.org' \
  https://emag.duckdns.org/api/health | grep -i access-control-allow-origin

# HTTPS public (PROD) : certificats Let's Encrypt
curl -Is https://emag.duckdns.org/ | head -1
curl -Is https://magtools.duckdns.org/ | head -1

# HTTPS local (instance DEV) : certificat signé par l'autorité de Caddy
curl -kIs https://srv-locmat.local:8443/api/health | head -1
```

## Points d'attention

- `pm2 startup` doit rester un `LaunchDaemon` : un agent de session ne démarre
  pas sans ouverture de session, et l'ouverture automatique n'est pas activée.
- `PermitUserEnvironment yes` laisse chaque compte définir ses variables dans
  `~/.ssh/environment`. Garder une sauvegarde de `sshd_config`.
- `pkill`/`pm2 restart` sur `vehicules-backend` et `vehicules` touche la
  production : à faire uniquement sur demande.
