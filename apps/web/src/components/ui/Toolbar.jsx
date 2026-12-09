import './Toolbar.css';

/**
 * Toolbar — barre d'outils standard des modules.
 *
 * Organisation commune :
 *   [groupe début] [groupe centre] [groupe fin]
 *
 * Les groupes restent des simples conteneurs : la logique métier des boutons
 * et des filtres ne change pas.
 */
function Toolbar({ className = '', variant = 'default', label, children, ...props }) {
  const cls = ['ui-toolbar', variant !== 'default' && `ui-toolbar--${variant}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls} role="toolbar" aria-label={label} {...props}>
      {children}
    </div>
  );
}

/**
 * ToolbarGroup — zone alignée à gauche, au centre ou à droite.
 * `grow` laisse le groupe occuper l'espace disponible ; `wrap` autorise
 * ses contrôles à passer à la ligne.
 */
function ToolbarGroup({
  align = 'start',
  grow = false,
  wrap = false,
  className = '',
  children,
  ...props
}) {
  const cls = [
    'ui-toolbar-group',
    align !== 'start' && `ui-toolbar-group--${align}`,
    grow && 'ui-toolbar-group--grow',
    wrap && 'ui-toolbar-group--wrap',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls} {...props}>
      {children}
    </div>
  );
}

export { Toolbar, ToolbarGroup };
export default Toolbar;
