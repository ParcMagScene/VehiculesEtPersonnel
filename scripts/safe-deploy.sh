#!/bin/bash
# =============================================================
# Script de déploiement sécurisé - NE COUPE JAMAIS la production
# Usage: npm run deploy
# =============================================================

set -e

PROJ_DIR="$(cd "$(dirname "$0")/.." && pwd)"
WEB_DIR="$PROJ_DIR/apps/web"
DIST_DIR="$WEB_DIR/dist"
BACKUP_DIR="$PROJ_DIR/dist-backup"

echo "🔒 Déploiement sécurisé en cours..."
echo ""

# 1. Sauvegarder le dist actuel
if [ -d "$DIST_DIR" ]; then
  echo "📦 Sauvegarde du dist/ actuel vers dist-backup/..."
  rm -rf "$BACKUP_DIR"
  cp -r "$DIST_DIR" "$BACKUP_DIR"
  echo "   ✅ Sauvegarde créée"
else
  echo "   ⚠️  Pas de dist/ existant à sauvegarder"
fi

# 2. Build dans un dossier temporaire
echo ""
echo "🔨 Build en cours..."
cd "$PROJ_DIR"

# Build normal (écrase dist/)
# [PERF Phase 4.K] On enchaîne inject-sw-version.mjs pour remplacer le
# placeholder __BUILD_VERSION__ du Service Worker par un timestamp unique.
if (cd "$WEB_DIR" && npx vite build && node scripts/inject-sw-version.mjs); then
  echo "   ✅ Build réussi"
else
  echo "   ❌ Build échoué !"
  # Restaurer le backup
  if [ -d "$BACKUP_DIR" ]; then
    echo "   🔄 Restauration du dist/ précédent..."
    rm -rf "$DIST_DIR"
    cp -r "$BACKUP_DIR" "$DIST_DIR"
    echo "   ✅ Production restaurée - AUCUNE COUPURE"
  fi
  echo "   ⚠️  Corrigez les erreurs et réessayez"
  exit 1
fi

# 3. Vérifier que dist/index.html existe
if [ ! -f "$DIST_DIR/index.html" ]; then
  echo "   ❌ dist/index.html manquant après le build !"
  if [ -d "$BACKUP_DIR" ]; then
    echo "   🔄 Restauration..."
    rm -rf "$DIST_DIR"
    cp -r "$BACKUP_DIR" "$DIST_DIR"
  fi
  exit 1
fi

# 4. Redémarrer le frontend PM2
echo ""
echo "🔄 Redémarrage du serveur frontend..."
pm2 restart vehicules --update-env 2>/dev/null && echo "   ✅ Frontend redémarré" || echo "   ⚠️  PM2 vehicules non trouvé"

# 5. Redémarrer le backend PM2
echo "🔄 Redémarrage du serveur backend..."
pm2 restart vehicules-backend --update-env 2>/dev/null && echo "   ✅ Backend redémarré" || echo "   ⚠️  PM2 vehicules-backend non trouvé"

# 6. Smoke test — vérifier que l'API répond
echo ""
echo "🩺 Smoke test santé API..."
sleep 2
HEALTH=""
HEALTH_STATUS=""
HEALTH_SOURCE=""

# 1) Tente l'URL HTTP historique (peut rediriger vers HTTPS)
HEALTH_RESPONSE=$(curl -sS -L --max-time 8 -w $'\n__HTTP_STATUS__:%{http_code}' http://localhost:3002/api/health 2>/dev/null || true)
if [ -n "$HEALTH_RESPONSE" ]; then
  HEALTH="${HEALTH_RESPONSE%$'\n__HTTP_STATUS__:*'}"
  HEALTH_STATUS="${HEALTH_RESPONSE##*$'\n__HTTP_STATUS__:'}"
  HEALTH_SOURCE="http://localhost:3002/api/health"
fi

# 2) Fallback HTTPS local (certificat auto-signé en environnement local)
if [ -z "$HEALTH" ] || [ "$HEALTH_STATUS" = "000" ]; then
  HEALTH_RESPONSE=$(curl -k -sS --max-time 8 -w $'\n__HTTP_STATUS__:%{http_code}' https://localhost:3443/api/health 2>/dev/null || true)
  if [ -n "$HEALTH_RESPONSE" ]; then
    HEALTH="${HEALTH_RESPONSE%$'\n__HTTP_STATUS__:*'}"
    HEALTH_STATUS="${HEALTH_RESPONSE##*$'\n__HTTP_STATUS__:'}"
    HEALTH_SOURCE="https://localhost:3443/api/health"
  fi
fi

# Valeur par défaut si les deux appels échouent
if [ -z "$HEALTH" ]; then
  HEALTH='{"ok":false}'
fi

if [ -n "$HEALTH_SOURCE" ]; then
  echo "   ℹ️  Santé API via $HEALTH_SOURCE (HTTP ${HEALTH_STATUS:-inconnu})"
fi

if echo "$HEALTH" | grep -q '"ok":true'; then
  echo "   ✅ API opérationnelle"
else
  echo "   ⚠️  L'API ne répond pas correctement (HTTP ${HEALTH_STATUS:-inconnu}) — vérifiez pm2 logs vehicules-backend"
fi

# 6ter. Proxy vidéo (MediaMTX) : l'API peut répondre alors que le proxy est
# arrêté. Le module vidéo serait alors mort sans aucune alerte. On interroge
# l'API du proxy avec le compte du backend.
echo ""
echo "🎥 Contrôle du proxy vidéo (MediaMTX)..."
MTX_USER=$(grep -E '^MEDIAMTX_USER=' "$PROJ_DIR/apps/api/.env" 2>/dev/null | cut -d= -f2- | tr -d '"' || true)
MTX_PASS=$(grep -E '^MEDIAMTX_PASSWORD=' "$PROJ_DIR/apps/api/.env" 2>/dev/null | cut -d= -f2- | tr -d '"' || true)
MTX_STATUS=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -u "$MTX_USER:$MTX_PASS" \
  http://127.0.0.1:9997/v3/config/paths/list 2>/dev/null || echo "000")
if [ "$MTX_STATUS" = "200" ]; then
  echo "   ✅ Proxy vidéo opérationnel (API 127.0.0.1:9997, HTTP 200)"
else
  echo "   ⚠️  Proxy vidéo injoignable ou refusé (HTTP ${MTX_STATUS}) — pm2 restart mediamtx ; pm2 logs mediamtx"
  echo "       Sans proxy, les caméras ne s'affichent plus (le reste de l'application fonctionne)."
fi

# 6bis. Client TV : le scheduler servi doit rester autonome
# La route `/tv-client/pollScheduler.js` renvoie un fichier tel quel au
# navigateur du kiosque, qui n'a ni bundler ni résolution de modules hors de
# `/tv-client` : un réexport ou un import y produit un 404 silencieux,
# `main.js` ne s'exécute pas et l'écran TV reste blanc. On échoue explicitement
# plutôt que de laisser passer.
echo ""
echo "🖥️  Contrôle du scheduler servi au client TV..."
TV_SCHED=""
for tv_url in "http://localhost:3002/tv-client/pollScheduler.js" "https://localhost:3443/tv-client/pollScheduler.js"; do
  TV_BODY=$(curl -sSkL --max-time 8 "$tv_url" 2>/dev/null) || TV_BODY=""
  if [ -n "$TV_BODY" ]; then
    TV_SCHED="$TV_BODY"
    TV_SCHED_SOURCE="$tv_url"
    break
  fi
done

TV_SCHED_OK=1
if [ -z "$TV_SCHED" ]; then
  echo "   ❌ /tv-client/pollScheduler.js ne répond pas"
  TV_SCHED_OK=0
elif ! printf '%s' "$TV_SCHED" | grep -q 'export function registerPoll'; then
  echo "   ❌ /tv-client/pollScheduler.js ne contient pas l'API du scheduler"
  TV_SCHED_OK=0
elif printf '%s' "$TV_SCHED" | grep -Eq "^[[:space:]]*(import|export)[^;]*from[[:space:]]+[\"']"; then
  echo "   ❌ /tv-client/pollScheduler.js n'est pas autonome (réexport ou import détecté) :"
  echo "      le kiosque resterait blanc, car il ne peut pas résoudre ce module."
  TV_SCHED_OK=0
fi

if [ "$TV_SCHED_OK" -ne 1 ]; then
  echo "   ↪ La route doit servir shared/pollScheduler.js (apps/api/server.js)."
  rm -rf "$BACKUP_DIR"
  exit 1
fi
echo "   ✅ Scheduler TV autonome (${TV_SCHED_SOURCE:-route locale})"

# 7. Nettoyage
rm -rf "$BACKUP_DIR"

echo ""
echo "✅ Déploiement terminé avec succès !"
echo "   Frontend: http://localhost:4173/"
echo "   Backend:  http://localhost:3002/"
pm2 list
