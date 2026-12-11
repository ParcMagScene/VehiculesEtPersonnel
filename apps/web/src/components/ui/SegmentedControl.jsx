import './SegmentedControl.css';

/**
 * SegmentedControl — Sélecteur de vue segmenté du Design System.
 *
 * Reprend exactement le style du sélecteur Jour / Semaine de l'onglet
 * « Tâches » : une seule barre bordée, un segment actif en couleur primaire.
 * À utiliser partout où un module propose plusieurs vues ou modes.
 *
 * <SegmentedControl
 *   label="Vue du planning"
 *   value={view}
 *   onChange={setView}
 *   options={[
 *     { value: 'day', label: 'Jour', icon: LayoutList, title: 'Vue jour' },
 *     { value: 'week', label: 'Semaine', icon: CalendarDays, title: 'Vue semaine' },
 *   ]}
 * />
 *
 * Une option sans `label` devient un segment icône seule (largeur fixe).
 */
function SegmentedControl({ options = [], value, onChange, label, className = '', ...props }) {
  const cls = ['ui-segmented', className].filter(Boolean).join(' ');

  return (
    <div className={cls} role="group" aria-label={label} {...props}>
      {options.map(({ value: optionValue, label: optionLabel, icon: Icon, title, ...rest }) => {
        const active = optionValue === value;
        const iconOnly = !optionLabel;
        return (
          <button
            key={optionValue}
            type="button"
            className={[
              'ui-segmented__item',
              iconOnly && 'ui-segmented__item--icon',
              active && 'is-active',
            ]
              .filter(Boolean)
              .join(' ')}
            aria-pressed={active}
            title={title || undefined}
            onClick={() => onChange?.(optionValue)}
            {...rest}
          >
            {Icon ? <Icon size={15} aria-hidden="true" /> : null}
            {optionLabel}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
