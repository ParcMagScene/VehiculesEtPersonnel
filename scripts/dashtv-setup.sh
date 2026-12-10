#!/usr/bin/env bash
# =============================================================
# dashtv-setup.sh — configure le Raspberry Pi DashTV pour le
# kiosk eM@g servi par SRV-LOCMAT en HTTPS.
#
# À lancer SUR le Raspberry (ou depuis le Mac via ssh) :
#
#   scp scripts/dashtv-setup.sh admin@dashtv.local:/tmp/
#   ssh -t admin@dashtv.local 'sudo bash /tmp/dashtv-setup.sh'
#
# Ce script est sans effet de bord s'il est relancé : il remplace
# l'adresse du kiosk, réinstalle le certificat et redémarre le
# service.
#
# Options :
#   --host <nom>    nom du serveur (défaut : srv-locmat.local)
#   --user <nom>    utilisateur du kiosk (défaut : celui de sudo)
#   --check         ne change rien, vérifie seulement l'état
# =============================================================

set -euo pipefail

HOST="${EMAG_HOST:-srv-locmat.local}"
KIOSK_USER="${KIOSK_USER:-${SUDO_USER:-admin}}"
CHECK_ONLY=0
LAUNCHER=/usr/local/bin/cage-tv-start.sh
SERVICE=cage-kiosk.service
CA_URL_PATH=/emag-ca.crt
NICKNAME="eM@g Caddy CA"

while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="${2:?nom manquant}"; shift 2 ;;
    --user) KIOSK_USER="${2:?utilisateur manquant}"; shift 2 ;;
    --check) CHECK_ONLY=1; shift ;;
    -h | --help)
      sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Option inconnue : $1" >&2
      exit 2
      ;;
  esac
done

KIOSK_HOME="$(getent passwd "$KIOSK_USER" | cut -d: -f6)"
KIOSK_HOME="${KIOSK_HOME:-/home/$KIOSK_USER}"
NSS_DB="sql:$KIOSK_HOME/.pki/nssdb"
TV_URL="https://$HOST/tv-client/index.html"
CA_URL="https://$HOST$CA_URL_PATH"

say() { printf '\n▶ %s\n' "$*"; }
ok() { printf '   ✅ %s\n' "$*"; }
warn() { printf '   ⚠️  %s\n' "$*"; }
die() { printf '\n❌ %s\n' "$*" >&2; exit 1; }

# ── Vérifications de l'état ────────────────────────────────────
check_state() {
  say "État du kiosk"

  if getent hosts "$HOST" >/dev/null; then
    ok "$HOST résout : $(getent hosts "$HOST" | awk '{print $1}' | head -1)"
  else
    warn "$HOST ne résout pas : le DNS ou le Wi-Fi est à vérifier"
  fi

  if [ -f "$LAUNCHER" ]; then
    ok "lanceur présent : $LAUNCHER"
    if grep -q "https://$HOST/tv-client/index.html" "$LAUNCHER"; then
      ok "adresse configurée : $TV_URL"
    else
      warn "adresse actuelle : $(grep -oE 'https?://[^" ]+' "$LAUNCHER" | tail -1)"
    fi
  else
    warn "lanceur absent : $LAUNCHER"
  fi

  if [ -f /usr/local/share/ca-certificates/emag-ca.crt ]; then
    ok "autorité racine installée dans le magasin système"
  else
    warn "autorité racine absente du magasin système"
  fi

  if command -v certutil >/dev/null 2>&1 && certutil -L -d "$NSS_DB" 2>/dev/null | grep -q "$NICKNAME"; then
    ok "autorité racine présente dans Chromium ($KIOSK_USER)"
  else
    warn "autorité racine absente de Chromium ($KIOSK_USER)"
  fi

  if curl -fsS -m 15 -o /dev/null "$TV_URL" 2>/dev/null; then
    ok "le serveur répond en HTTPS de confiance : $TV_URL"
  else
    warn "le serveur ne répond pas en HTTPS de confiance : $TV_URL"
  fi

  if systemctl is-active --quiet "$SERVICE"; then
    ok "$SERVICE actif"
  else
    warn "$SERVICE inactif"
  fi
}

if [ "$CHECK_ONLY" = 1 ]; then
  check_state
  exit 0
fi

[ "$(id -u)" -eq 0 ] || die "lancez ce script avec sudo : sudo bash $0"
id "$KIOSK_USER" >/dev/null 2>&1 || die "utilisateur inconnu : $KIOSK_USER"

say "1. Autorité racine de Caddy"
# Le premier téléchargement ignore le certificat : il n'est pas encore connu.
curl -fsk -m 20 "$CA_URL" -o /tmp/emag-ca.crt || die "téléchargement impossible : $CA_URL"
openssl x509 -in /tmp/emag-ca.crt -noout >/dev/null 2>&1 || die "le fichier reçu n'est pas un certificat"
install -m 644 /tmp/emag-ca.crt /usr/local/share/ca-certificates/emag-ca.crt
update-ca-certificates >/dev/null
ok "installée dans le magasin système ($(openssl x509 -in /tmp/emag-ca.crt -noout -subject | sed 's/^subject=//'))"

say "2. Autorité racine pour Chromium ($KIOSK_USER)"
command -v certutil >/dev/null 2>&1 || die "certutil absent : apt install libnss3-tools"
run_as_user() {
  sudo -u "$KIOSK_USER" env HOME="$KIOSK_HOME" "$@"
}
run_as_user mkdir -p "$KIOSK_HOME/.pki/nssdb"
if [ ! -f "$KIOSK_HOME/.pki/nssdb/cert9.db" ]; then
  run_as_user certutil -N --empty-password -d "$NSS_DB"
fi
run_as_user certutil -D -d "$NSS_DB" -n "$NICKNAME" >/dev/null 2>&1 || true
run_as_user certutil -A -d "$NSS_DB" -t "C,C,," -n "$NICKNAME" -i /tmp/emag-ca.crt
ok "ajoutée à la base NSS de $KIOSK_USER"

say "3. Adresse du kiosk"
if [ ! -f "$LAUNCHER" ]; then
  cat >"$LAUNCHER" <<'LAUNCH'
#!/bin/sh
# Force 1920x1080 @ 60 Hz avant de lancer Chromium.
wlr-randr --output HDMI-A-1 --mode 1920x1080@60Hz 2>/dev/null || true
# Force PipeWire sur HDMI stereo.
pactl set-card-profile alsa_card.platform-fef00700.hdmi output:hdmi-stereo 2>/dev/null || true
pactl set-default-sink alsa_output.platform-fef00700.hdmi.hdmi-stereo 2>/dev/null || true

exec /usr/lib/chromium/chromium \
  --kiosk \
  --autoplay-policy=no-user-gesture-required \
  --ozone-platform=wayland \
  --disable-features=Translate \
  --no-first-run \
  --no-default-browser-check \
  --noerrdialogs \
  --disable-session-crashed-bubble \
  --disable-infobars \
  --disable-pinch \
  --overscroll-history-navigation=0 \
  --disable-background-networking \
  --disable-sync \
  --disable-translate \
  --password-store=basic \
  --remote-debugging-port=9222 \
  --remote-debugging-address=127.0.0.1 \
  "https://srv-locmat.local/tv-client/index.html"
LAUNCH
  chmod 755 "$LAUNCHER"
  ok "lanceur créé : $LAUNCHER"
else
  ok "lanceur existant : $LAUNCHER"
fi
# Toute ancienne adresse du client TV est remplacée (DuckDNS, IP, port…).
sed -i -E "s#https?://[^\"' ]*/tv-client/index\.html#$TV_URL#g" "$LAUNCHER"
grep -q "$TV_URL" "$LAUNCHER" || die "adresse non remplacée dans $LAUNCHER"
ok "adresse : $TV_URL"

say "4. Redémarrage du kiosk"
if systemctl list-unit-files "$SERVICE" >/dev/null 2>&1 && systemctl cat "$SERVICE" >/dev/null 2>&1; then
  systemctl restart "$SERVICE"
  sleep 3
  systemctl is-active --quiet "$SERVICE" && ok "$SERVICE actif" || warn "$SERVICE ne démarre pas (journalctl -u $SERVICE)"
else
  warn "$SERVICE absent : le kiosk démarre par un autre chemin sur ce poste"
fi

check_state

cat <<EOF

Terminé. Le kiosk charge $TV_URL
Si l'écran affiche une erreur de certificat, redémarrez le Pi :
  sudo reboot
Wi-Fi à utiliser sur ce poste : « Mag Scene UBIQUITI ».
EOF
