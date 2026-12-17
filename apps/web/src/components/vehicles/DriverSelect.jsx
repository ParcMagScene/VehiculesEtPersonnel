import { useMemo } from 'react';

import PersonnelSelect from '../ui/PersonnelSelect';

/**
 * Sélecteur de conducteur basé sur le modèle standard PersonnelSelect.
 * Conserve la valeur par nom (driverName) utilisée par les réservations et trajets,
 * et ajoute les suggestions historiques en option secondaire.
 */
const DriverSelect = ({
  value,
  onChange,
  drivers = [],
  historySuggestions = [],
  placeholder = 'Sélectionner un conducteur',
  disabled = false,
  ...rest
}) => {
  const persons = useMemo(() => {
    const knownNames = new Set(drivers.map((driver) => driver.name));
    const activeDrivers = drivers.map((driver) => ({
      id: driver.id ?? driver.name,
      name: driver.name,
      firstName: driver.name,
      lastName: '',
      photo: driver.photo || null,
      type: driver.type || '',
      skills: Array.isArray(driver.skills) ? driver.skills : [],
    }));
    const history = historySuggestions
      .filter((name) => name && !knownNames.has(name))
      .map((name) => ({
        id: `history:${name}`,
        name,
        firstName: name,
        lastName: '',
        type: '',
        subtitle: 'historique',
      }));
    return [...activeDrivers, ...history];
  }, [drivers, historySuggestions]);

  return (
    <PersonnelSelect
      {...rest}
      value={value || ''}
      onChange={(nextValue) => onChange?.(nextValue || '')}
      persons={persons}
      valueKey="name"
      placeholder={placeholder}
      allowNone
      noneLabel="Aucun conducteur"
      disabled={disabled}
      emptyLabel="Aucun conducteur trouvé"
    />
  );
};

// Le wrapper expose un div role="combobox" via PersonnelSelect.
DriverSelect.requiresAriaLabelledBy = true;

export default DriverSelect;
