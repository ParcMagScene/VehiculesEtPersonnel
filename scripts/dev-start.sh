#!/bin/bash
# ═══════════════════════════════════════════════════
# Démarrage de l'environnement de DÉVELOPPEMENT
# ═══════════════════════════════════════════════════
# Usage: npm run dev:start
# 
# Ce script :
# 1. Copie la DB de prod vers vehicules-dev.db (si elle n'existe pas)
# 2. Lance le backend DEV sur le port 3003 (ou EMAG_DEV_API_PORT)
# 3. Lance le frontend DEV sur le port 5174 (ou EMAG_DEV_WEB_PORT)
#
# La production (PM2 ports 3002/4173) n'est PAS affectée.
# La console d'administration passe ces deux variables pour appliquer les
# ports configurés ; sans elles, les valeurs historiques restent utilisées.
# ═══════════════════════════════════════════════════

set -e

PROJ_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SERVER_DIR="$PROJ_DIR/apps/api"
WEB_DIR="$PROJ_DIR/apps/web"
DEV_DB="$SERVER_DIR/vehicules-dev.db"
PROD_DB="$SERVER_DIR/vehicules.db"

DEV_API_PORT="${EMAG_DEV_API_PORT:-3003}"
DEV_WEB_PORT="${EMAG_DEV_WEB_PORT:-5174}"
is_port() {
  case "$1" in ''|*[!0-9]*) return 1 ;; esac
  [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}
is_port "$DEV_API_PORT" || DEV_API_PORT=3003
is_port "$DEV_WEB_PORT" || DEV_WEB_PORT=5174

# Attend qu'une URL réponde (max « tries » secondes). Si un PID est fourni, abandonne
# dès que le process meurt. Évite de se fier à un simple `sleep` après le lancement.
# Usage : wait_for_health <url> [pid] [tentatives]
wait_for_health() {
  local url="$1" pid="${2:-}" tries="${3:-30}"
  for _ in $(seq 1 "$tries"); do
    curl -fsS -o /dev/null "$url" 2>/dev/null && return 0
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      return 1
    fi
    sleep 1
  done
  return 1
}

echo ""
echo "═══════════════════════════════════════════"
echo "  🔧 Démarrage environnement DÉVELOPPEMENT"
echo "═══════════════════════════════════════════"
echo ""

# 1. S'assurer que la DB dev existe
if [ ! -f "$DEV_DB" ]; then
  echo "📋 Copie de la base de données de production vers dev..."
  cp "$PROD_DB" "$DEV_DB"
  # Copier aussi le WAL et SHM s'ils existent
  [ -f "$PROD_DB-wal" ] && cp "$PROD_DB-wal" "$DEV_DB-wal"
  [ -f "$PROD_DB-shm" ] && cp "$PROD_DB-shm" "$DEV_DB-shm"
  echo "   ✅ vehicules-dev.db créée (copie de la prod)"
else
  echo "   ✅ vehicules-dev.db existe déjà"
  echo "   💡 Pour rafraîchir depuis la prod: npm run dev:reset-db"
fi

# 2-3. Libérer les ports DEV.
# `lsof -i:PORT` matche aussi les connexions *clientes* vers ce port : sans
# `-sTCP:LISTEN`, on tuait tout process ayant une socket ouverte vers 3003/5174
# (la console d'administration qui sonde l'API, un `curl`, un test…), et un
# `kill` sur un PID déjà mort faisait sortir le script via `set -e`.
free_port() {
  local port="$1"
  local pids
  pids=$(lsof -ti:"$port" -sTCP:LISTEN 2>/dev/null || true)
  [ -z "$pids" ] && return 0
  echo ""
  echo "⚠️  Port $port déjà utilisé. Arrêt du processus..."
  for pid in $pids; do kill -9 "$pid" 2>/dev/null || true; done
  sleep 2
}

free_port "$DEV_API_PORT"
free_port "$DEV_WEB_PORT"

# 4. Vérifier que la production tourne toujours
echo ""
echo "🔍 Vérification de la production..."
if pm2 pid vehicules-backend > /dev/null 2>&1 && [ "$(pm2 pid vehicules-backend)" != "" ]; then
  echo "   ✅ Production backend (port 3002) — EN LIGNE"
else
  echo "   ⚠️  Production backend semble arrêtée"
fi
if pm2 pid vehicules > /dev/null 2>&1 && [ "$(pm2 pid vehicules)" != "" ]; then
  echo "   ✅ Production frontend (port 4173) — EN LIGNE"
else
  echo "   ⚠️  Production frontend semble arrêtée"
fi

echo ""
echo "🚀 Lancement du backend DEV (port $DEV_API_PORT)..."
echo "   DB: vehicules-dev.db"
echo ""

# 5. Lancer le backend dev en arrière-plan
# PORT explicite : .env.development contient PORT=0 (port éphémère),
# ce qui rendait le proxy Vite (/api → localhost:3003) injoignable.
cd "$SERVER_DIR"
PORT="$DEV_API_PORT" NODE_ENV=development node server.js --dev &
DEV_BACKEND_PID=$!

# Attendre que /api/health réponde vraiment (max 30 s) plutôt qu'un simple sleep.
if wait_for_health "http://127.0.0.1:$DEV_API_PORT/api/health" "$DEV_BACKEND_PID" 30; then
  echo "   ✅ Backend dev prêt sur http://127.0.0.1:$DEV_API_PORT (PID: $DEV_BACKEND_PID)"
else
  echo "   ❌ Le backend dev ne répond pas sur /api/health (port $DEV_API_PORT). Vérifiez les erreurs ci-dessus."
  kill $DEV_BACKEND_PID 2>/dev/null
  exit 1
fi

echo ""
echo "🚀 Lancement du frontend DEV (port $DEV_WEB_PORT)..."
echo "   Proxy /api → http://localhost:$DEV_API_PORT"
echo ""

# 6. Lancer le frontend dev (en premier plan)
cd "$WEB_DIR"

# Vérification du proxy /api une fois Vite prêt (tâche de fond, ne bloque pas le front).
(
  if wait_for_health "http://127.0.0.1:$DEV_WEB_PORT/dev/api/health" "" 60; then
    echo "   ✅ Proxy Vite → API DEV opérationnel (http://127.0.0.1:$DEV_WEB_PORT/dev/api/health)"
  else
    echo "   ⚠️  Proxy Vite → API DEV indisponible après 60 s (API sur $DEV_API_PORT ?)"
  fi
) &
PROXY_CHECK_PID=$!

EMAG_DEV_API_PORT="$DEV_API_PORT" EMAG_DEV_WEB_PORT="$DEV_WEB_PORT" npx vite

# Quand vite est arrêté (Ctrl+C), arrêter aussi le backend dev
echo ""
echo "🛑 Arrêt du backend dev..."
kill $PROXY_CHECK_PID 2>/dev/null
kill $DEV_BACKEND_PID 2>/dev/null
wait $DEV_BACKEND_PID 2>/dev/null
echo "✅ Environnement de développement arrêté"
echo "   ℹ️  La production n'a PAS été affectée"
