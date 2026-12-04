#!/usr/bin/env bash
# ──────────────────────────────────────────────
# kiosk-dashboard-pi.sh — Lance Chromium en kiosk sur le Dashboard TV (Raspberry Pi)
#
# Usage :
#   ./scripts/kiosk-dashboard-pi.sh [URL]
#   TV_URL="https://magsav.duckdns.org:3443/tv-client/index.html" ./scripts/kiosk-dashboard-pi.sh
#
# Par défaut : http://localhost:4173/tv-client/index.html
#
# ⚠️ --autoplay-policy=no-user-gesture-required est INDISPENSABLE :
# un écran kiosk n'a aucune interaction, donc Chromium refuse `audio.play()`
# (NotAllowedError) et les alertes sonores restent muettes. Le client TV
# (apps/tv-client/main.js) tente un rejeu automatique et au premier geste,
# mais l'autorisation à la source est la seule solution fiable.
#
# Sortie audio : vérifier la carte avec `aplay -l`, puis
#   amixer -c 0 sset PCM unmute && amixer -c 0 sset PCM 90%
# et forcer HDMI vs jack avec `sudo raspi-config` (System Options > Audio).
# ──────────────────────────────────────────────
set -euo pipefail

URL="${1:-${TV_URL:-http://localhost:4173/tv-client/index.html}}"

# Navigateur disponible (Pi OS : chromium-browser, Debian : chromium)
BROWSER=""
for candidate in chromium-browser chromium google-chrome google-chrome-stable; do
  if command -v "$candidate" >/dev/null 2>&1; then
    BROWSER="$(command -v "$candidate")"
    break
  fi
done

if [ -z "$BROWSER" ]; then
  echo "❌ Chromium introuvable — installer avec : sudo apt install chromium-browser" >&2
  exit 1
fi

# Session graphique : lancé par systemd/autostart, DISPLAY peut manquer.
export DISPLAY="${DISPLAY:-:0}"

echo "🖥️  Kiosk TV : $URL"
echo "   Navigateur : $BROWSER"
echo "   Quitter : Alt+F4"

exec "$BROWSER" \
    --kiosk \
    --start-fullscreen \
    --autoplay-policy=no-user-gesture-required \
    --noerrdialogs \
    --disable-infobars \
    --disable-translate \
    --disable-features=TranslateUI \
    --disable-session-crashed-bubble \
    --check-for-update-interval=31536000 \
    --password-store=basic \
    --no-first-run \
    --user-data-dir="${TV_USER_DATA_DIR:-/tmp/chromium-kiosk-dashboard}" \
    "$URL"
