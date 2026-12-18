# HTTPS : noms publics et réseau local (Caddy)

La PROD est publiée sur deux noms publics DuckDNS, servis par Caddy sur
SRV-LOCMAT avec des certificats Let's Encrypt automatiques :

- eM@g : `https://emag.duckdns.org`
- MagTools : `https://magtools.duckdns.org`

Les noms locaux (`srv-locmat.local`, `192.168.30.250`) restent servis par Caddy
pour le réseau local, avec une autorité interne (`tls internal`).

| Fichier | Environnement | Adresse | Cible |
| --- | --- | --- | --- |
| `Caddyfile.dev` | DEV (LAN) | `https://srv-locmat.local:8443` | Vite DEV, 5174 |
| `Caddyfile.prod` | Modèle LAN (obsolète pour la PROD publique) | `https://srv-locmat.local` (443) + `:4173` | 4273 |
| `/Users/emag/.config/caddy/Caddyfile` (SRV, actif) | PROD publique | `https://emag.duckdns.org`, `https://magtools.duckdns.org` | 4273, 8081 |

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

## 2. Autorité locale (réseau local uniquement)

Les noms publics `emag.duckdns.org` et `magtools.duckdns.org` utilisent des
certificats Let's Encrypt reconnus par tous les appareils. Aucune autorité à
installer pour eux.

L'autorité interne ne sert plus qu'aux noms LAN `srv-locmat.local` et
`192.168.30.250`. Fichier :
`~/Library/Application Support/Caddy/pki/authorities/local/root.crt`
(téléchargeable en DEV sur `https://srv-locmat.local:8443/emag-ca.crt`).

En LAN, la page `http://srv-locmat.local/ca` (`ca-install.html`) reste servie en
HTTP sur le port 80, avec `/emag-ca.crt`. Sur le nom public `emag.duckdns.org`,
`/ca` et `/emag-ca.crt` sont limités au réseau local (`remote_ip private_ranges`).

- **iPhone / iPad** : envoyer le fichier par AirDrop ou par mail, l'ouvrir,
  puis Réglages → Général → VPN et gestion de l'appareil → installer le
  profil. Ensuite Réglages → Général → À propos → Réglages de confiance des
  certificats → activer « Caddy Local Authority … ».
- **Android** : Réglages → Sécurité → Chiffrement et identifiants → Installer
  un certificat → Certificat d'autorité → choisir `root.crt`.
- **macOS** : double-clic sur `root.crt`, ajouter au trousseau « Système »,
  puis ouvrir le certificat et choisir « Toujours approuver ».

Sans cette installation, les noms LAN affichent un avertissement HTTPS. Les
noms publics, eux, sont valides sans rien installer.

## 3. PROD publique

Le fichier actif est `/Users/emag/.config/caddy/Caddyfile` sur SRV-LOCMAT. Il
définit deux sites publics :

- `emag.duckdns.org` → `reverse_proxy 127.0.0.1:4273` (front PROD), avec
  en-têtes de sécurité et `/ca`, `/emag-ca.crt` limités au LAN ;
- `magtools.duckdns.org` → `reverse_proxy 127.0.0.1:8081` (Laravel MagTools),
  avec HSTS et en-têtes de sécurité.

Let's Encrypt délivre et renouvelle les certificats automatiquement. Le port 80
redirige vers HTTPS pour les noms publics (quand le routeur transmet le port 80
à SRV-LOCMAT).

`Caddyfile.prod` est l'ancien modèle LAN (`tls internal`, `srv-locmat.local` +
`192.168.30.250`). Ne pas le copier sur la PROD publique.

Points à ne pas oublier après un changement :

1. `ALLOWED_ORIGINS` (`apps/api/ecosystem.config.cjs` et `apps/api/.env`) :
   contenir `https://emag.duckdns.org`, les origines LAN et les ports de DEV.
   Puis `pm2 restart vehicules-backend --update-env` et
   `pm2 logs vehicules-backend --lines 30 --nostream | grep "Origines CORS"`.
2. `apps/web/.env.production` : `VITE_PUBLIC_URL=https://emag.duckdns.org`
   (valeur figée au build ; nécessaire pour « Accès mobile » et les QR codes).
   Reconstruire : `npm run build --workspace=apps/web`.
3. Recharger Caddy (`pm2 restart caddy`), puis vérifier :

```bash
curl -Is https://emag.duckdns.org/ | head -1
curl -Is https://emag.duckdns.org/api/health | head -1
curl -Is https://magtools.duckdns.org/ | head -1
```

## 4. État actuellement en service

- PROD eM@g : `https://emag.duckdns.org` et `https://magtools.duckdns.org`
  répondent en 200 avec des certificats Let's Encrypt valides (renouvelés par
  Caddy).
- Les noms LAN `https://srv-locmat.local` (443) et le port 4173 restent servis
  pour les postes du réseau local et les QR codes déjà imprimés.
- Le Caddyfile actif est `/Users/emag/.config/caddy/Caddyfile`. Une seule
  sauvegarde est conservée : `Caddyfile.bak-20261218-105727`.
- `VITE_PUBLIC_URL` vaut `https://emag.duckdns.org` dans
  `apps/web/.env.production` : l'adresse des QR codes est figée au build.
- L'instance DEV porte `auto_https disable_redirects` : sans cette ligne, Caddy
  prend aussi le port 80 pour rediriger vers 8443 et casse l'accès PROD.
