# 🖥️ Installation de SRV-LOCMAT

> Serveur de production : Mac mini, `srv-locmat.local` / `192.168.30.250`.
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

L'API refuse toute origine absente de `ALLOWED_ORIGINS` (`apps/api/.env`). Une
origine oubliée casse la connexion et l'écran de demande d'accès :

```
POST /api/auth/login 500 (Internal Server Error)
❌ CORS bloqué pour origin: "http://srv-locmat.local:4273"
[UNHANDLED] POST /api/auth/login: Error: CORS non autorisé
```

La liste attendue sur SRV-LOCMAT, une ligne, sans espace :

```bash
ALLOWED_ORIGINS=https://srv-locmat.local,https://srv-locmat.local:4173,https://srv-locmat.local:4273,https://192.168.30.250,https://192.168.30.250:4173,https://192.168.30.250:4273,http://localhost:4173,http://127.0.0.1:4173,http://localhost:5174,http://localhost:5175,http://localhost:5178
```

- `https://srv-locmat.local` et `https://192.168.30.250` : Caddy, port 443.
- `https://…:4173` : les QR codes déjà imprimés.
- `localhost:4173/5174/5175/5178` : les ports de développement, en HTTP.

`vite preview` n'écoute plus que sur `127.0.0.1:4273`. Aucune origine `:4273`
n'est donc possible depuis le réseau, et `ALLOWED_ORIGINS` n'en contient plus.
Tout accès passe par Caddy, en HTTPS ; le port 4273 n'est plus joignable
depuis un autre poste (`curl http://192.168.30.250:4273` échoue).
- Les anciennes entrées en `http://` vers le serveur restent tolérées, au cas où
  un poste aurait une page en cache.

Un port compte comme une origine différente : `https://srv-locmat.local` et
`https://srv-locmat.local:4173` sont deux entrées, pas une.

`apps/api/.env` n'est pas versionné. Le modèle versionné est
`apps/api/.env.example` : il porte la valeur SRV-LOCMAT en commentaire, à
recopier sur un poste neuf avant le premier démarrage de l'API. Après une
modification, redémarrer le service pour relire le fichier :

```bash
pm2 restart vehicules-backend --update-env
pm2 logs vehicules-backend --lines 30 --nostream | grep "Origines CORS"
```

---

## 5. HTTPS sur le réseau local

Le bloc DuckDNS servait de certificat public. Sans lui, Caddy ne servait plus
que du HTTP : mots de passe et cookie de session passaient en clair.

La solution est l'autorité locale de Caddy (`tls internal`). Caddy signe
lui-même les certificats de `srv-locmat.local` et de `192.168.30.250`, les
renouvelle seul, et n'a besoin d'aucun domaine public.

| Fichier                     | Usage                          | Adresse                                  |
| --------------------------- | ------------------------------ | ---------------------------------------- |
| `scripts/caddy/Caddyfile.dev`  | instance DEV, port 8443     | `https://srv-locmat.local:8443`          |
| `scripts/caddy/Caddyfile.prod` | PROD, ports 80 et 443       | `https://srv-locmat.local`               |

Démarrage en DEV (l'API DEV doit accepter l'origine https dans
`apps/api/.env.development`) :

```bash
npm run dev:start
caddy run --config scripts/caddy/Caddyfile.dev   # autre terminal
```

L'autorité racine se télécharge sur `https://srv-locmat.local:8443/emag-ca.crt`.
Tant qu'elle n'est pas installée sur un appareil, le navigateur affiche un
avertissement, mais la connexion est déjà chiffrée. Procédure par appareil,
basculée PROD et points à ne pas oublier : voir `scripts/caddy/README.md`.

---

## 6. Certificat sur les téléphones et raccourcis d'écran d'accueil

En PROD, le port 80 ne redirige plus tout vers HTTPS. Deux adresses y restent
en HTTP, exprès :

| Adresse | Contenu |
| --- | --- |
| `http://srv-locmat.local/ca` | page d'installation (`scripts/caddy/ca-install.html`) |
| `http://srv-locmat.local/emag-ca.crt` | le certificat à télécharger |

Raison : un téléphone qui ne connaît pas encore l'autorité ne peut pas ouvrir
la page HTTPS, et l'avertissement accepté à la main ne suit pas dans un
raccourci d'écran d'accueil (nouveau processus). Sans autorité de confiance, le
raccourci redemande le certificat à chaque ouverture.

Points à respecter :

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
  résoudre un nom `.local`. Utiliser le menu › « Ajouter à l'écran d'accueil » :
  le raccourci est simple et fonctionne.

Le certificat du site est renouvelé par Caddy toutes les 12 heures. Avec
l'autorité installée, ce renouvellement ne demande rien à l'utilisateur.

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

# CORS : l'origine LAN doit être acceptée (en-tête présent)
curl -sk -D - -o /dev/null -H 'Origin: http://srv-locmat.local:4273' \
  https://127.0.0.1:3443/api/health | grep -i access-control-allow-origin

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
