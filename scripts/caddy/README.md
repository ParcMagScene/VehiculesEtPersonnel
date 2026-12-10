# HTTPS sur le réseau local (Caddy, autorité interne)

Le serveur n'a pas de domaine public : Let's Encrypt ne peut pas délivrer de
certificat. Caddy sait signer lui-même les certificats avec une **autorité
locale** (`tls internal`). Les navigateurs affichent un avertissement tant que
cette autorité n'est pas installée sur l'appareil.

Ce dossier contient la configuration, à raison d'une instance par
environnement :

| Fichier          | Environnement | Adresse                              | Cible          |
| ---------------- | ------------- | ------------------------------------ | -------------- |
| `Caddyfile.dev`  | DEV           | `https://srv-locmat.local:8443`      | Vite DEV, 5174 |
| `Caddyfile.prod` | PROD          | `https://srv-locmat.local` (443) + `:4173` | 4273      |

## 1. DEV

Les deux services DEV tournent déjà :

```bash
npm run dev:start          # front 5174 + API 3003
```

L'instance DEV de Caddy tourne sous pm2, comme les autres services. Elle
revient donc au redémarrage de la machine (`pm2 resurrect` par le LaunchDaemon
`com.PM2`). Compte `emag` :

```bash
pm2 start /Users/emag/.local/bin/caddy --name caddy-dev --interpreter none \
  -- run --config /Users/ladmin/eM@g/scripts/caddy/Caddyfile.dev
pm2 save                      # indispensable : sinon resurrect l'ignore
pm2 restart caddy-dev         # après une modification de la configuration
pm2 logs caddy-dev --lines 20 --nostream
pm2 delete caddy-dev          # pour arrêter le DEV
```

Contrôles :

```bash
curl -kIs https://srv-locmat.local:8443/ | head -1          # HTTP/2 200
curl -kIs https://srv-locmat.local:8443/api/health         # 200
echo | openssl s_client -connect srv-locmat.local:8443 2>/dev/null \
  | openssl x509 -noout -issuer -subject
# issuer=C=US, O=Caddy, CN=Caddy Local Authority - 2026 ECC Root
```

L'API DEV doit accepter l'origine HTTPS : `ALLOWED_ORIGINS` de
`apps/api/.env.development` contient `https://srv-locmat.local:8443` et
`https://192.168.30.250:8443`. Un port compte comme une origine.

## 2. Installer l'autorité sur les appareils

Fichier : `~/Library/Application Support/Caddy/pki/authorities/local/root.crt`
(téléchargeable en DEV sur `https://srv-locmat.local:8443/emag-ca.crt`).

En PROD, les téléphones passent par une page en **HTTP** :
`http://srv-locmat.local/ca` (`ca-install.html`). Le port 80 sert ce fichier et
`/emag-ca.crt` sans redirection. C'est volontaire : un appareil qui ne connaît
pas encore l'autorité ne peut pas accepter la page HTTPS, et l'avertissement
accepté à la main ne suit pas dans un raccourci d'écran d'accueil.

- **iPhone / iPad** : envoyer le fichier par AirDrop ou par mail, l'ouvrir,
  puis Réglages → Général → VPN et gestion de l'appareil → installer le
  profil. Ensuite Réglages → Général → À propos → Réglages de confiance des
  certificats → activer « Caddy Local Authority … ».
- **Android** : Réglages → Sécurité → Chiffrement et identifiants → Installer
  un certificat → Certificat d'autorité → choisir `root.crt`.
- **macOS** : double-clic sur `root.crt`, ajouter au trousseau « Système »,
  puis ouvrir le certificat et choisir « Toujours approuver ».

Sans cette installation, HTTPS fonctionne quand même, mais le navigateur
affiche un avertissement à chaque première visite.

## 3. PROD

`Caddyfile.prod` remplace le bloc `http://srv-locmat.local` de
`/Users/emag/.config/caddy/Caddyfile`. Points à ne pas oublier :

1. `apps/api/.env` : ajouter `https://srv-locmat.local` et
   `https://192.168.30.250` à `ALLOWED_ORIGINS`.
2. `apps/web/.env.production` : passer `VITE_PUBLIC_URL` en `https://` — la
   valeur est figée au build, donc un `npm run deploy` est nécessaire pour que
   le QR code pointe sur HTTPS.
3. Redémarrer `caddy` (`pm2 restart caddy`), puis vérifier
   `curl -Is https://srv-locmat.local/`.

Le port 4173 sert le même build en HTTPS pour les QR codes déjà imprimés, qui
visent cette adresse. Il a son propre bloc, avec le même certificat.

## 4. État actuellement en service

La PROD est entièrement en HTTPS : `https://srv-locmat.local` (443) et le port
4173 pour les QR déjà imprimés. Le port 80 renvoie vers 443, sauf deux
adresses en HTTP pour installer le certificat sur les téléphones :
`/ca` (page d'installation) et `/emag-ca.crt` (le fichier). Le fichier actif
`/Users/emag/.config/caddy/Caddyfile` est identique à `Caddyfile.prod`.

Deux points concrets :

- la redirection du port 80 est écrite à la main (`redir https://{host}{uri}`).
  Sans elle, Caddy renvoie vers le 4173, le premier site HTTPS du même nom ;
- `VITE_PUBLIC_URL` vaut `https://192.168.30.250` : l'adresse du QR est figée
  au build, donc un changement demande un `npm run deploy`.

L'instance DEV porte `auto_https disable_redirects` : sans cette ligne, Caddy
prend aussi le port 80 pour rediriger vers 8443 et casse l'accès PROD.
