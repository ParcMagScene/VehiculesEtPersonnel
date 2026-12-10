# 📺 Kiosk DashTV (Raspberry Pi)

> Poste : Raspberry Pi `dashtv.local` (`192.168.30.66`), utilisateur `admin`.
> Rôle : afficher le client TV eM@g en plein écran, sans interaction.
> Script d'installation : `scripts/dashtv-setup.sh`.

Le Pi affiche `https://srv-locmat.local/tv-client/index.html` dans Chromium,
lancé par `cage` (compositeur Wayland minimal) sous le service
`cage-kiosk.service`.

Le serveur est signé par l'**autorité locale de Caddy** : le Pi doit donc
connaître ce certificat, sinon Chromium affiche une page d'erreur à la place du
planning.

---

## 1. Ce que le script configure

| Élément | Valeur |
| --- | --- |
| Adresse du kiosk | `https://srv-locmat.local/tv-client/index.html` |
| Autorité racine | `https://srv-locmat.local/emag-ca.crt` |
| Magasin système | `/usr/local/share/ca-certificates/emag-ca.crt` |
| Chromium (NSS) | `~/.pki/nssdb`, nom « eM@g Caddy CA » |
| Lanceur | `/usr/local/bin/cage-tv-start.sh` |
| Service | `cage-kiosk.service` |

Le script est **rejouable** : il remplace toute ancienne adresse
(`magsav.duckdns.org`, une IP, un port), réinstalle le certificat et redémarre
le service.

---

## 2. Installer ou réinstaller le Pi

Prérequis : Raspberry Pi OS, `chromium`, `cage`, `libnss3-tools` et `curl`.

```bash
sudo apt update
sudo apt install -y chromium cage libnss3-tools curl
```

Depuis le Mac, copier puis lancer le script :

```bash
scp scripts/dashtv-setup.sh admin@dashtv.local:/tmp/
ssh -t admin@dashtv.local 'sudo bash /tmp/dashtv-setup.sh'
```

Options :
- `--host <nom>` : autre nom pour le serveur (défaut `srv-locmat.local`) ;
- `--user <nom>` : autre utilisateur pour la base Chromium (défaut : celui de
  `sudo`, ici `admin`) ;
- `--check` : ne change rien, affiche seulement l'état (aucun droit root).

---

## 3. Vérifier

```bash
ssh admin@dashtv.local 'bash /tmp/dashtv-setup.sh --check'
```

Attendu :

```
✅ srv-locmat.local résout : 192.168.30.250
✅ adresse configurée : https://srv-locmat.local/tv-client/index.html
✅ autorité racine installée dans le magasin système
✅ autorité racine présente dans Chromium (admin)
✅ le serveur répond en HTTPS de confiance : https://srv-locmat.local/tv-client/index.html
✅ cage-kiosk.service actif
```

Deux contrôles utiles :

```bash
# le certificat est reconnu (pas de -k)
curl -s -o /dev/null -w '%{http_code}\n' https://srv-locmat.local/tv-client/index.html

# capture de l'écran du kiosk
XDG_RUNTIME_DIR=/run/user/1000 WAYLAND_DISPLAY=wayland-0 grim /tmp/tv.png
```

---

## 4. Wi-Fi

Le Pi doit être sur le réseau **« Mag Scene UBIQUITI »** (mot de passe
`Mag2456@`), pas sur « wifi Mag Scene ». Le nom `srv-locmat.local` ne se
résout pas sur l'autre réseau, et le kiosk reste sur une page d'erreur.

---

## 5. En cas de problème

| Symptôme | Cause probable | Solution |
| --- | --- | --- |
| Page blanche ou erreur de certificat | racine absente ou ancienne | relancer le script, puis `sudo reboot` |
| `srv-locmat.local` ne résout pas | mauvais Wi-Fi, ou serveur éteint | rejoindre « Mag Scene UBIQUITI », vérifier la PROD |
| Écran figé sur l'ancienne adresse | lanceur non modifié | `grep https:// /usr/local/bin/cage-tv-start.sh` |
| Pas de son | profil PipeWire | le lanceur force `output:hdmi-stereo` |
| Service arrêté | erreur Chromium | `journalctl -u cage-kiosk.service -n 50` |

---

## 6. Retour arrière

L'ancienne adresse est remplacée dans le lanceur, sans sauvegarde. Pour revenir
en arrière, relancer le script avec l'ancien nom :

```bash
ssh -t admin@dashtv.local 'sudo bash /tmp/dashtv-setup.sh --host ancien.serveur.local'
```

Pour retirer le certificat du poste :

```bash
sudo rm /usr/local/share/ca-certificates/emag-ca.crt && sudo update-ca-certificates --fresh
certutil -D -d sql:$HOME/.pki/nssdb -n "eM@g Caddy CA"
```
