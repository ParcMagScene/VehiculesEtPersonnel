#!/usr/bin/env python3
"""Applique publicUrl() aux six fichiers qui gardaient des chemins /Logos/...

Ces fichiers appartiennent a ladmin : ce script se lance avec ses droits.

    python3 scripts/apply-public-url-locked-files.py --check   # ne modifie rien
    python3 scripts/apply-public-url-locked-files.py           # applique
    python3 scripts/apply-public-url-locked-files.py --root /chemin/du/depot

Le script est idempotent : le relancer ne change rien et le signale.
Il corrige aussi le nom du logo des etiquettes : logo_Noir_Transp.png
n'existe pas, le vrai fichier est Logo_MAGSCENE_Noir_Transp.png.
"""

import argparse
import os
import shutil
import sys
import tempfile
import time

IMPORT_LINE = "import {{ {names} }} from '{spec}';"

# (fichier, import relatif, [ (ancien, nouveau), ... ])
EDITS = [
    (
        'components/QRCodeModal.jsx',
        '../utils/publicUrl',
        [
            (
                '<img src="/Logos/LogoEmag.png" alt="eM@g Scene" />',
                '<img src="${publicUrl(\'Logos/LogoEmag.png\')}" alt="eM@g Scene" />',
            ),
        ],
    ),
    (
        'components/auth/MobileAccess.jsx',
        '../../utils/publicUrl',
        [
            (
                '<img src="/Logos/LogoEmag.png" alt="eM@g" class="poster-logo" />',
                '<img src="${publicUrl(\'Logos/LogoEmag.png\')}" alt="eM@g" class="poster-logo" />',
            ),
            (
                '<img src="/Logos/LogoEmag.png" alt="eM@g" className="access-logo-img" />',
                '<img src={publicUrl(\'Logos/LogoEmag.png\')} alt="eM@g" className="access-logo-img" />',
            ),
        ],
    ),
    (
        'components/equipment/EquipmentFlightCaseLabels.jsx',
        '../../utils/publicUrl',
        [
            (
                "        '/Logos/Logo_MAGSCENE_Noir_Transp.png',\n"
                "        '/Logos/Logo_MAGSCENE_Noir_Crop.png',\n"
                "        '/Logos/LogoEmagTransp.png',",
                "        publicUrl('Logos/Logo_MAGSCENE_Noir_Transp.png'),\n"
                "        publicUrl('Logos/Logo_MAGSCENE_Noir_Crop.png'),\n"
                "        publicUrl('Logos/LogoEmagTransp.png'),",
            ),
        ],
    ),
    (
        'components/equipment/EquipmentLabelPrint.jsx',
        '../../utils/publicUrl',
        [
            (
                '<div class="label-logo"><img src="/Logos/logo_Noir_Transp.png" alt="Logo" /></div>',
                '<div class="label-logo"><img src="\' + publicUrl(\'Logos/Logo_MAGSCENE_Noir_Transp.png\') + \'" alt="Logo" /></div>',
            ),
            (
                'src="/Logos/logo_Noir_Transp.png"',
                'src={publicUrl(\'Logos/Logo_MAGSCENE_Noir_Transp.png\')}',
            ),
        ],
    ),
    (
        'components/equipment/EquipmentBatchLabels.jsx',
        '../../utils/publicUrl',
        [
            (
                '<div class="batch-logo"><img src="/Logos/logo_Noir_Transp.png" alt="Logo eM@g" /></div>',
                '<div class="batch-logo"><img src="\' + publicUrl(\'Logos/Logo_MAGSCENE_Noir_Transp.png\') + \'" alt="Logo eM@g" /></div>',
            ),
            (
                "        '/Logos/Logo_MAGSCENE_Noir_Transp.png',\n"
                "        '/Logos/Logo_MAGSCENE_Noir_Crop.png',\n"
                "        '/Logos/LogoEmagTransp.png',\n"
                "        '/Logos/LogoEmag.png',",
                "        publicUrl('Logos/Logo_MAGSCENE_Noir_Transp.png'),\n"
                "        publicUrl('Logos/Logo_MAGSCENE_Noir_Crop.png'),\n"
                "        publicUrl('Logos/LogoEmagTransp.png'),\n"
                "        publicUrl('Logos/LogoEmag.png'),",
            ),
            (
                "                                          src: '/Logos/Logo_MAGSCENE_Noir_Transp.png',",
                "                                          src: publicUrl('Logos/Logo_MAGSCENE_Noir_Transp.png'),",
            ),
        ],
    ),
    (
        'components/equipment/EquipmentSheetPrint.jsx',
        '../../utils/publicUrl',
        [
            (
                'logoPath = `/Logos/${l}`;',
                'logoPath = publicUrl(`Logos/${l}`);',
            ),
        ],
    ),
]

# Adresse du logo arrivee : la copie sert uniquement aux etiquettes.
COPY = 'public/Logos/logo_Noir_Transp.png'
REAL = 'public/Logos/Logo_MAGSCENE_Noir_Transp.png'


BACKUP_DIR = os.path.join(tempfile.gettempdir(), 'emag-publicurl-%s' % time.strftime('%Y%m%d-%H%M%S'))


def backup(path, rel_path):
    """Copie le fichier hors du depot avant modification."""
    target = os.path.join(BACKUP_DIR, rel_path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    shutil.copy2(path, target)


def read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


def write(path, content):
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(content)


def ensure_import(content, spec):
    """Ajoute l'import de publicUrl apres le dernier import du fichier."""
    if "from '%s'" % spec in content or 'from "%s"' % spec in content:
        return content, False

    lines = content.split('\n')
    last_import = -1
    inside_import = False
    for index, line in enumerate(lines[:80]):
        stripped = line.strip()
        if inside_import:
            if ';' in stripped:
                last_import = index
                inside_import = False
            continue
        if stripped.startswith('import '):
            if ';' in stripped:
                last_import = index
            else:
                # Import sur plusieurs lignes : attendre le point-virgule.
                inside_import = True
        elif stripped and not stripped.startswith('//'):
            break
    if last_import < 0:
        raise SystemExit('Aucun import trouve : ajout manuel requis.')

    line = IMPORT_LINE.format(names='publicUrl', spec=spec)
    lines.insert(last_import + 1, line)
    return '\n'.join(lines), True


def apply_file(root, rel_path, spec, edits, check_only):
    path = os.path.join(root, 'apps', 'web', 'src', rel_path)
    if not os.path.isfile(path):
        return ('erreur', rel_path, 'fichier introuvable : %s' % path)

    content = read(path)
    original = content
    changed = []

    for old, new in edits:
        if new is None:
            continue
        if old in content:
            if content.count(old) > 1:
                return ('erreur', rel_path, 'motif present %d fois : %s' % (content.count(old), old[:40]))
            content = content.replace(old, new, 1)
            changed.append(old[:50])
        elif new in content:
            continue  # deja applique
        else:
            return ('erreur', rel_path, 'motif introuvable : %s' % old[:60])

    if changed:
        content, import_added = ensure_import(content, spec)
        if import_added:
            changed.append('import publicUrl')

    if content == original:
        return ('deja', rel_path, '')

    if not check_only:
        backup(path, rel_path)
        write(path, content)
    return ('modifie', rel_path, '%d changement(s)' % len(changed))


def scan_leftovers(root, rel_paths):
    """Liste les /Logos/ restants dans les six fichiers."""
    leftovers = []
    for rel_path in rel_paths:
        path = os.path.join(root, 'apps', 'web', 'src', rel_path)
        if not os.path.isfile(path):
            continue
        for number, line in enumerate(read(path).split('\n'), start=1):
            if '/Logos/' in line:
                leftovers.append('%s:%d: %s' % (rel_path, number, line.strip()))
    return leftovers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default=None, help='racine du depot (defaut : deux niveaux au-dessus)')
    parser.add_argument('--check', action='store_true', help='ne modifie rien, code retour 1 si du travail reste')
    args = parser.parse_args()

    root = args.root or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if not os.path.isdir(os.path.join(root, 'apps', 'web', 'src')):
        raise SystemExit('Racine invalide : %s' % root)

    print('Depot : %s' % root)
    print('Mode  : %s\n' % ('controle' if args.check else 'application'))

    results = []
    for rel_path, spec, edits in EDITS:
        results.append(apply_file(root, rel_path, spec, edits, args.check))

    errors = [r for r in results if r[0] == 'erreur']
    for state, rel_path, detail in results:
        label = {'modifie': 'MODIFIE', 'deja': 'deja fait', 'erreur': 'ERREUR '}[state]
        print('%-9s %s %s' % (label, rel_path, detail))

    rel_paths = [entry[0] for entry in EDITS]
    leftovers = [] if args.check else scan_leftovers(root, rel_paths)

    print('')
    if args.check:
        print('Mode controle : aucun fichier ecrit.')
    elif leftovers:
        print('Chemins /Logos/ restants (a traiter a la main) :')
        for line in leftovers:
            print('  ' + line)
    else:
        print('Plus aucun chemin /Logos/ dans les six fichiers.')

    if errors:
        print('\n%d erreur(s) : rien n\'a ete ecrit pour ces fichiers.' % len(errors))
        return 1

    todo = any(state == 'modifie' for state, _, _ in results)
    if args.check:
        return 1 if todo else 0

    if todo:
        print('\nCopies de securite : %s (hors depot, a supprimer apres controle).' % BACKUP_DIR)
    print(
        '\nA faire ensuite :\n'
        '  1. Controler : cd apps/web && npx esbuild src/components/QRCodeModal.jsx '
        'src/components/auth/MobileAccess.jsx src/components/equipment/Equipment{LabelPrint,BatchLabels,FlightCaseLabels,SheetPrint}.jsx '
        '--loader:.jsx=jsx --outdir=/tmp/esbuild-check\n'
        '  2. Tester a l\'ecran en DEV : modale QR, affiche mobile, etiquettes volant, lot et fiche.\n'
        '  3. Retirer la copie du logo, devenue inutile :\n'
        '       git rm %s\n'
        '     (le vrai fichier est %s)\n'
        '  4. Supprimer les copies de securite : rm -rf %s\n'
        '  5. Commiter, par exemple :\n'
        '       git add -A apps/web/src public/Logos\n'
        '       git commit -m "fix(web): charger les logos sous la base de l\'application"\n'
        '\n'
        'La route Caddy de DEV (scripts/caddy/Caddyfile.dev, fichiers de public/ servis\n'
        'a la racine du 8443) peut rester : elle sert de filet pour d\'autres chemins\n'
        'absolus. La retirer est possible quand plus aucun ecran n\'en depend.\n'
        % (COPY, REAL, BACKUP_DIR)
    )
    return 0


if __name__ == '__main__':
    sys.exit(main())
