#!/usr/bin/env bash
# Installe la console d'administration eM@g comme service launchd de
# l'utilisateur : démarrage à l'ouverture de session et relance automatique
# si le processus s'arrête (KeepAlive).
#
#   bash tools/emag-console/install-macos-service.sh
#   bash tools/emag-console/install-macos-service.sh --uninstall
set -euo pipefail

LABEL="com.emag.console"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_JS="$SCRIPT_DIR/server.js"
AGENTS_DIR="$HOME/Library/LaunchAgents"
PLIST="$AGENTS_DIR/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/emag-console"
DOMAIN="gui/$(id -u)"

if [[ "${1:-}" == "--uninstall" ]]; then
  launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
  rm -f "$PLIST"
  echo "Service $LABEL arrêté et désinstallé."
  echo "Journaux conservés : $LOG_DIR"
  exit 0
fi

if [[ -n "${1:-}" && "${1:-}" != "--install" ]]; then
  echo "Usage : $0 [--install|--uninstall]" >&2
  exit 2
fi

if [[ ! -f "$SERVER_JS" ]]; then
  echo "❌ Serveur introuvable : $SERVER_JS" >&2
  exit 1
fi

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "❌ node introuvable dans le PATH." >&2
  exit 1
fi

# Le serveur lit le port dans ~/.emag-console/config.json (défaut 4319).
PORT="$("$NODE_BIN" -e '
  const fs = require("fs")
  const file = process.env.HOME + "/.emag-console/config.json"
  try {
    const config = JSON.parse(fs.readFileSync(file, "utf8"))
    process.stdout.write(String(config.consolePort || 4319))
  } catch {
    process.stdout.write("4319")
  }
')"

# PID qui écoute sur le port de la console (vide si libre).
# `|| true` : lsof sort en erreur quand personne n'écoute, ce qui ne doit pas
# arrêter le script (set -e + pipefail).
port_pid() {
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | head -1 || true
}

# Refuse d'installer si un autre programme occupe déjà le port. On compare au
# PID du service lui-même pour qu'une réinstallation à chaud reste possible.
SERVICE_PID="$(launchctl print "$DOMAIN/$LABEL" 2>/dev/null | sed -n 's/^[[:space:]]*pid = //p' | head -1 || true)"
PORT_PID="$(port_pid)"
if [[ -n "$PORT_PID" && "$PORT_PID" != "$SERVICE_PID" ]]; then
  OWNER="$(ps -p "$PORT_PID" -o comm= 2>/dev/null || true)"
  OWNER_NAME="$(basename "${OWNER:-processus inconnu}")"
  echo "❌ Le port $PORT est déjà utilisé par $OWNER_NAME (PID $PORT_PID)." >&2
  echo "   Arrête ce processus, ou choisis un autre « Port console » dans ~/.emag-console/config.json," >&2
  echo "   puis relance ce script. Le service n'a pas été modifié." >&2
  exit 1
fi

mkdir -p "$AGENTS_DIR" "$LOG_DIR"
# Remplace une éventuelle instance déjà chargée.
launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true

# Laisse le temps à l'ancien processus de libérer son port d'écoute.
for _ in $(seq 1 20); do
  if [[ -z "$(port_pid)" ]]; then break; fi
  sleep 0.25
done
PORT_PID="$(port_pid)"
if [[ -n "$PORT_PID" ]]; then
  echo "❌ Le port $PORT est encore occupé (PID $PORT_PID) après l'arrêt du service." >&2
  echo "   Libère le port puis relance ce script." >&2
  exit 1
fi

cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>

    <key>ProgramArguments</key>
    <array>
        <string>$NODE_BIN</string>
        <string>$SERVER_JS</string>
        <string>--no-open</string>
    </array>

    <key>WorkingDirectory</key>
    <string>$SCRIPT_DIR</string>

    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    </dict>

    <key>RunAtLoad</key>
    <true/>

    <key>KeepAlive</key>
    <true/>

    <key>ThrottleInterval</key>
    <integer>5</integer>

    <key>StandardOutPath</key>
    <string>$LOG_DIR/console.log</string>

    <key>StandardErrorPath</key>
    <string>$LOG_DIR/console.error.log</string>
</dict>
</plist>
PLIST_EOF

plutil -lint "$PLIST" >/dev/null

if ! launchctl bootstrap "$DOMAIN" "$PLIST"; then
  echo "❌ launchctl n'a pas pu charger le service $LABEL." >&2
  exit 1
fi
if ! launchctl kickstart -k "$DOMAIN/$LABEL"; then
  echo "❌ launchctl n'a pas pu démarrer le service $LABEL." >&2
  exit 1
fi

# Un port libre ne suffit pas : vérifie que le serveur répond vraiment
# (configuration invalide, course avec un autre programme, node cassé…).
READY=0
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null; then
    READY=1
    break
  fi
  sleep 0.5
done
if [[ "$READY" != 1 ]]; then
  echo "❌ Le service est chargé mais ne répond pas sur http://127.0.0.1:$PORT/." >&2
  echo "   Dernières lignes des journaux :" >&2
  tail -n 6 "$LOG_DIR/console.error.log" 2>/dev/null >&2 || true
  tail -n 6 "$LOG_DIR/console.log" 2>/dev/null >&2 || true
  launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
  rm -f "$PLIST"
  echo "   Service retiré pour éviter une boucle de relance. Corrige puis relance ce script." >&2
  exit 1
fi

echo "✅ Console installée comme service macOS ($LABEL)"
echo "   URL    : http://127.0.0.1:$PORT/"
echo "   Plist  : $PLIST"
echo "   Logs   : $LOG_DIR/console.log"
echo "   Arrêt  : $0 --uninstall"
