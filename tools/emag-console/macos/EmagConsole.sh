#!/bin/bash
# Lanceur de la console eM@g (contenu du paquet « Console eM@g.app »).
#
# 1. Vérifie que la console tourne déjà sur le port console.
# 2. Sinon la démarre en arrière-plan (journal : ~/Library/Logs/emag-console/).
# 3. Ouvre la console dans le navigateur par défaut.
#
# Port : EMAG_CONSOLE_PORT, sinon `consolePort` de ~/.emag-console/config.json, sinon 4319.
# Dossier du projet : `localProjectDir` du même fichier s'il contient la console,
# sinon le dossier enregistré à la construction du paquet.
#
# EMAG_APP_NO_OPEN=1 : ne pas ouvrir le navigateur (test du lanceur).

set -uo pipefail

DEFAULT_PROJECT_DIR="__PROJECT_DIR__"
CONFIG="$HOME/.emag-console/config.json"
LOG_DIR="$HOME/Library/Logs/emag-console"

fail() {
  /usr/bin/osascript -e "display alert \"Console eM@g\" message \"$1\" as critical" >/dev/null 2>&1 || true
  exit 1
}

# Un .app démarre avec un PATH minimal : node peut venir de Homebrew, de
# l'installeur officiel, ou d'un gestionnaire de versions (nvm, fnm, volta)
# visible seulement dans le shell de connexion.
NODE_BIN=""
for candidate in /opt/homebrew/bin/node /usr/local/bin/node "$(/bin/zsh -lc 'command -v node' 2>/dev/null)"; do
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    NODE_BIN="$candidate"
    break
  fi
done
[[ -n "$NODE_BIN" ]] || fail "Node.js est introuvable. Installez-le (brew install node) puis relancez."

# Lit une clé de config.json. Une valeur par ligne : les chemins avec espaces
# restent entiers (pas de découpage du shell).
config_value() {
  [[ -f "$CONFIG" ]] || return 0
  "$NODE_BIN" -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const value = c[process.argv[2]];
      if (typeof value === "string" || typeof value === "number") process.stdout.write(String(value));
    } catch {}
  ' "$CONFIG" "$1" 2>/dev/null || true
}

PORT="${EMAG_CONSOLE_PORT:-$(config_value consolePort)}"
[[ "$PORT" =~ ^[0-9]+$ ]] || PORT=4319
URL="http://127.0.0.1:$PORT/"

PROJECT_DIR="$(config_value localProjectDir)"
[[ -n "$PROJECT_DIR" && -f "$PROJECT_DIR/tools/emag-console/server.js" ]] || PROJECT_DIR="$DEFAULT_PROJECT_DIR"
SERVER_JS="$PROJECT_DIR/tools/emag-console/server.js"

# Le port peut être tenu par un autre programme : on regarde d'abord qui
# écoute. Un simple « la page répond » ne prouve pas que c'est la console.
port_pid() {
  /usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | /usr/bin/head -1
}
is_console_pid() {
  [[ -n "${1:-}" ]] && /bin/ps -p "$1" -o command= 2>/dev/null | /usr/bin/grep -q 'tools/emag-console/server.js'
}

PID="$(port_pid)"
if [[ -n "$PID" ]] && ! is_console_pid "$PID"; then
  OWNER="$(/bin/ps -p "$PID" -o comm= 2>/dev/null || true)"
  fail "Le port $PORT est occupé par $(/usr/bin/basename "${OWNER:-un autre programme}") (PID $PID). Fermez-le, ou changez « Port console » dans ~/.emag-console/config.json."
fi

if [[ -z "$PID" ]]; then
  [[ -f "$SERVER_JS" ]] || fail "Console introuvable : $SERVER_JS. Le dossier du projet a peut-être changé : corrigez « Projet local » dans la configuration."
  /bin/mkdir -p "$LOG_DIR"
  /usr/bin/nohup "$NODE_BIN" "$SERVER_JS" --no-open >>"$LOG_DIR/console.log" 2>&1 &
  for _ in $(/usr/bin/seq 1 60); do
    PID="$(port_pid)"
    is_console_pid "$PID" && break
    /bin/sleep 0.25
  done
  is_console_pid "$PID" || fail "La console n'a pas démarré. Voir ~/Library/Logs/emag-console/console.log"
fi

if [[ "${EMAG_APP_NO_OPEN:-0}" == "1" ]]; then
  echo "Console disponible : $URL"
  exit 0
fi

/usr/bin/open "$URL"
