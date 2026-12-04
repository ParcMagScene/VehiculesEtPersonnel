/* ================================================================= */
/*  audit:modals — garde-fou CI : toute fenêtre doit rester déplaçable */
/*                                                                    */
/*  Reproduit les règles d'useDraggableModals sur le JSX source :      */
/*   - les `<Modal>` / `<ModalLayout>` rendent .ui-modal dans           */
/*     .ui-modal-overlay (portail) → enhancés sauf opt-out explicite ;  */
/*   - un overlay custom doit avoir un enfant direct reconnu comme      */
/*     fenêtre.                                                        */
/*  Échoue si une fenêtre échappe au hook (no-drag, no-drag-resize,    */
/*  classe ignorée) ou si un overlay de fenêtre n'a pas de conteneur.   */
/* ================================================================= */
import fs from 'node:fs';
import path from 'node:path';

import * as espree from 'espree';

const ROOT = path.resolve('apps/web/src');
const MODAL_TAGS = new Set(['Modal', 'ModalLayout']);
const OVERLAY_RE = /-overlay/;
const MODAL_RE = /-modal|-dialog|modal-content|modal-container|confirm-dialog/;
const IGNORE_CLASSES = ['toast', 'tooltip', 'popover', 'dropdown', 'snackbar'];

/**
 * Overlays qui ne sont pas des fenêtres : voiles de chargement, contrôles de
 * carte, étiquettes de page, menu utilisateur. Ils ne doivent pas être
 * déplaçables — et ne sont donc pas audités comme fenêtres.
 */
const NON_WINDOW_OVERLAYS = [
  /loading-overlay/,
  /overlay-controls/,
  /page-label-overlay/,
  /canvas-overlay/,
  /user-menu-overlay/,
];

function walkDir(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === '__tests__') continue;
      walkDir(full, out);
    } else if (/\.jsx$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Fragments textuels d'une expression className (littéral, gabarit, concaténation). */
function classText(node) {
  if (!node) return '';
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? node.value : '';
    case 'TemplateLiteral':
      return node.quasis.map((q) => q.value.cooked).join(' ');
    case 'BinaryExpression':
    case 'LogicalExpression':
      return `${classText(node.left)} ${classText(node.right)}`;
    case 'ConditionalExpression':
      return `${classText(node.consequent)} ${classText(node.alternate)}`;
    case 'CallExpression':
      return (node.arguments || []).map(classText).join(' ');
    case 'ArrayExpression':
      return node.elements.map(classText).join(' ');
    case 'JSXExpressionContainer':
      return classText(node.expression);
    default:
      return '';
  }
}

function classNameOf(element) {
  const attr = (element.openingElement?.attributes || []).find(
    (a) => a.type === 'JSXAttribute' && a.name?.name === 'className',
  );
  return attr ? classText(attr.value).trim() : '';
}

const problems = [];
const warnings = [];

for (const file of walkDir(ROOT)) {
  const code = fs.readFileSync(file, 'utf8');
  if (!/overlay|<Modal\b|<ModalLayout\b/.test(code)) continue;

  let ast;
  try {
    ast = espree.parse(code, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      ecmaFeatures: { jsx: true },
      loc: true,
    });
  } catch (error) {
    problems.push(`${path.relative(ROOT, file)} — parse impossible : ${error.message}`);
    continue;
  }

  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;

    if (node.type === 'JSXElement') {
      const tag = node.openingElement?.name?.name;
      const cls = classNameOf(node);
      const lower = cls.toLowerCase();
      const where = `${path.relative(ROOT, file)}:${node.loc.start.line}`;

      // 1) Fenêtres rendues par le composant Modal (portail .ui-modal-overlay)
      if (MODAL_TAGS.has(tag)) {
        const full = `ui-modal ${lower}`;
        const reasons = [];
        if (/\bno-drag\b/.test(full)) reasons.push('no-drag');
        if (/no-drag-resize/.test(full)) reasons.push('no-drag-resize');
        for (const ignored of IGNORE_CLASSES) {
          if (full.includes(ignored)) reasons.push(`classe ignorée (${ignored})`);
        }
        if (reasons.length) {
          problems.push(`${where} <${tag} className="${cls}"> — ${reasons.join(', ')}`);
        }
      }

      // 2) Overlays custom déclarés dans le composant
      if (OVERLAY_RE.test(lower) && !NON_WINDOW_OVERLAYS.some((re) => re.test(lower))) {
        const children = node.children.filter((c) => c.type === 'JSXElement');
        const container = children.find((c) => MODAL_RE.test(classNameOf(c).toLowerCase()));
        const chosen = container || children[0];

        if (!chosen) {
          problems.push(
            `${where} overlay .${cls} — aucun conteneur enfant, fenêtre non détectable`,
          );
        } else {
          const containerCls = classNameOf(chosen).toLowerCase();
          const reasons = [];
          if (/\bno-drag\b/.test(containerCls)) reasons.push('no-drag');
          if (/no-drag-resize/.test(containerCls)) reasons.push('no-drag-resize');
          for (const ignored of IGNORE_CLASSES) {
            if (containerCls.includes(ignored)) reasons.push(`classe ignorée (${ignored})`);
          }
          if (!container) {
            // Le hook accepte le premier enfant de l'overlay : on le signale
            // pour que la fenêtre soit un jour nommée -modal/-dialog.
            warnings.push(
              `${where} overlay .${cls} > .${containerCls} — conteneur reconnu par fallback`,
            );
          }
          if (reasons.length) {
            problems.push(`${where} overlay .${cls} > .${containerCls} — ${reasons.join(', ')}`);
          }
        }
      }
    }

    for (const key of Object.keys(node)) {
      if (key === 'parent') continue;
      const value = node[key];
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value.type === 'string') visit(value);
    }
  };

  visit(ast);
}

for (const warning of warnings) console.warn(`⚠️  ${warning}`);

if (problems.length) {
  console.error(`❌ audit:modals — ${problems.length} fenêtre(s) échapperaient au déplacement :\n`);
  for (const problem of problems) console.error(`  • ${problem}`);
  console.error('\nCorrigez la classe (no-drag / no-drag-resize) ou déclarez l’overlay dans');
  console.error(
    'NON_WINDOW_OVERLAYS de scripts/audit-modals.mjs s’il ne s’agit pas d’une fenêtre.',
  );
  process.exit(1);
}

console.log('✅ audit:modals — toutes les fenêtres sont détectées comme déplaçables.');
