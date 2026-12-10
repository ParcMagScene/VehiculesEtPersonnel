#!/bin/bash
# =============================================================
# Synchronise le dépôt de SRV-LOCMAT (branche dev), puis déploie
# en option.
#
# À lancer SUR SRV-LOCMAT avec le compte emag : c'est ce compte qui
# détient la deploy key GitHub du dépôt.
#
#   ./scripts/srv-sync.sh            # récupère les commits
#   ./scripts/srv-sync.sh --deploy   # récupère puis npm run deploy
#
# Le dépôt appartient à ladmin ; les droits sont partagés par groupe
# (core.sharedRepository=group), donc emag peut écrire dans .git.
# =============================================================

set -e

# Le script vit dans scripts/ du dépôt. Copié ailleurs (par exemple dans
# ~/bin), il retombe sur le dossier du projet sur SRV-LOCMAT.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if git -C "$SCRIPT_DIR/.." rev-parse --git-dir >/dev/null 2>&1; then
  PROJ_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
else
  PROJ_DIR="${SRV_PROJ_DIR:-/Users/ladmin/eM@g}"
fi
cd "$PROJ_DIR"

# node et pm2 vivent dans nvm : une session SSH non interactive ne les charge pas.
export PATH="/Users/emag/.nvm/versions/node/v22.24.0/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

echo "▶ Dépôt : $PROJ_DIR"
echo "▶ Récupération de origin/dev"
git pull --ff-only origin dev
echo "   ✅ $(git log --oneline -1)"
echo "   branche $(git rev-parse --abbrev-ref HEAD), arbre suivi : $(git status --porcelain | grep -vc '^??' || true) fichier(s) modifié(s)"

if [ "${1:-}" = "--deploy" ]; then
  echo ""
  echo "▶ Déploiement"
  npm run deploy
fi
