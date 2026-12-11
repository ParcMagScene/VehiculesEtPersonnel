#!/usr/bin/env bash
# Démarre MediaMTX avec une configuration régénérée (adresse locale détectée).
# Ne dépend pas du PATH : node et le binaire MediaMTX sont résolus en absolu.
# Démarrage forcé (pm2 / redémarrage serveur) : MEDIAMTX_NODE, MEDIAMTX_BIN.
set -euo pipefail
cd "$(dirname "$0")/.."

resolve_node() {
  if [ -n "${MEDIAMTX_NODE:-}" ] && [ -x "${MEDIAMTX_NODE}" ]; then
    printf '%s' "${MEDIAMTX_NODE}"; return 0
  fi
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node; do
    if [ -x "$candidate" ]; then printf '%s' "$candidate"; return 0; fi
  done
  # nvm : version installée la plus récente
  local latest
  latest=$(ls -1d "${HOME:-/Users/emag}"/.nvm/versions/node/*/bin/node 2>/dev/null | sort | tail -1 || true)
  if [ -n "$latest" ] && [ -x "$latest" ]; then printf '%s' "$latest"; return 0; fi
  if command -v node >/dev/null 2>&1; then command -v node; return 0; fi
  return 1
}

if ! NODE_BIN=$(resolve_node); then
  echo "start-mediamtx: node introuvable — definir MEDIAMTX_NODE" >&2
  exit 1
fi

MEDIAMTX_BIN="${MEDIAMTX_BIN:-/Users/emag/.local/bin/mediamtx}"
if [ ! -x "$MEDIAMTX_BIN" ]; then
  echo "start-mediamtx: binaire introuvable — $MEDIAMTX_BIN" >&2
  exit 1
fi

"$NODE_BIN" scripts/render-mediamtx-config.mjs

if [ "${EMAG_RENDER_ONLY:-0}" = "1" ]; then
  exit 0
fi

exec "$MEDIAMTX_BIN" mediamtx.yml
