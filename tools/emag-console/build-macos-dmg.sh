#!/usr/bin/env bash
# Construit « Console eM@g.app » et son image disque (dmg) dans dist/.
#
#   npm run console:dmg          # ou : bash tools/emag-console/build-macos-dmg.sh
#
# Le paquet ne contient pas le projet : le lanceur démarre
# <projet>/tools/emag-console/server.js avec le node du Mac, puis ouvre
# http://127.0.0.1:<port console>/ dans le navigateur par défaut.
# Le dossier du projet est enregistré à la construction ; il peut être changé
# après installation via « Projet local » dans ~/.emag-console/config.json.
#
# Résultat : tools/emag-console/dist/Console-emag.dmg
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "❌ Ce script construit un paquet macOS : lancez-le sur macOS." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MACOS_DIR="$SCRIPT_DIR/macos"
PROJECT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
DIST_DIR="$SCRIPT_DIR/dist"
APP_NAME="Console eM@g"
APP_BUNDLE="$DIST_DIR/$APP_NAME.app"
LAUNCHER="$APP_BUNDLE/Contents/MacOS/EmagConsole"
DMG_PATH="$DIST_DIR/Console-emag.dmg"
STAGE_DIR="$DIST_DIR/dmg-stage"

[[ -f "$MACOS_DIR/icon.png" ]] || {
  echo "❌ Icône manquante : $MACOS_DIR/icon.png" >&2
  exit 1
}

echo "🔨 Construction de « $APP_NAME.app »"
rm -rf "$APP_BUNDLE" "$STAGE_DIR" "$DMG_PATH"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

# ── 1. Structure du paquet ──
cp "$MACOS_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"

# Lanceur : le dossier du projet remplace la ligne d'exemple. `%q` échappe
# correctement les espaces et les caractères spéciaux du chemin.
while IFS= read -r line; do
  if [[ "$line" == 'DEFAULT_PROJECT_DIR="__PROJECT_DIR__"' ]]; then
    printf 'DEFAULT_PROJECT_DIR=%q\n' "$PROJECT_DIR"
  else
    printf '%s\n' "$line"
  fi
done <"$MACOS_DIR/EmagConsole.sh" >"$LAUNCHER"
chmod +x "$LAUNCHER"

# ── 2. Icône (.icns à partir du PNG 1024) ──
ICONSET="$DIST_DIR/AppIcon.iconset"
rm -rf "$ICONSET"
mkdir -p "$ICONSET"
while IFS=: read -r size name; do
  sips -z "$size" "$size" "$MACOS_DIR/icon.png" --out "$ICONSET/$name" >/dev/null
done <<'ICONS'
16:icon_16x16.png
32:icon_16x16@2x.png
32:icon_32x32.png
64:icon_32x32@2x.png
128:icon_128x128.png
256:icon_128x128@2x.png
256:icon_256x256.png
512:icon_256x256@2x.png
512:icon_512x512.png
1024:icon_512x512@2x.png
ICONS
iconutil -c icns "$ICONSET" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"

# ── 3. Signature ad-hoc (évite « application endommagée » sur Apple Silicon) ──
codesign --force --sign - "$APP_BUNDLE" >/dev/null 2>&1 \
  && echo "   ✅ Signature ad-hoc appliquée" \
  || echo "   ⚠️  Signature ad-hoc impossible (le paquet reste utilisable)"

plutil -lint "$APP_BUNDLE/Contents/Info.plist" >/dev/null && echo "   ✅ Info.plist valide"

# ── 4. Image disque avec raccourci vers Applications ──
echo "💿 Création de l'image disque"
mkdir -p "$STAGE_DIR"
cp -R "$APP_BUNDLE" "$STAGE_DIR/"
ln -s /Applications "$STAGE_DIR/Applications"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_PATH" >/dev/null
rm -rf "$STAGE_DIR"

echo ""
echo "✅ Terminé"
echo "   Paquet : $APP_BUNDLE"
echo "   Image  : $DMG_PATH"
echo "   Projet : $PROJECT_DIR"
echo ""
echo "Installation : ouvrir le dmg, glisser « $APP_NAME » dans Applications,"
echo "puis la garder dans le Dock (clic droit sur l'icône → Options → Garder dans le Dock)."
