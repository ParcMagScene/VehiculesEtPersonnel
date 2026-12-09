import './DriverSelect.css';

import { Check, ChevronDown, Search, User } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Avatar, Button, Input } from '@/design-system';

import { PERMANENT_TYPES } from '../personnel/personnelConstants';

/**
 * Sélecteur de conducteur avec avatars (photo ou initiales).
 * Liste tout le personnel actif. Filtres : catégorie (permanent / non-permanent)
 * et recherche par nom ou compétence.
 *
 * @param {string} value - Nom du conducteur sélectionné
 * @param {Function} onChange - Callback (driverName: string)
 * @param {Array} drivers - [{id, name, photo, type, skills: string[]}]
 * @param {Array} historySuggestions - string[] noms historiques
 * @param {string} placeholder - Texte placeholder
 * @param {boolean} disabled - Désactiver le sélecteur
 */
const DriverSelect = ({
  value,
  onChange,
  drivers = [],
  historySuggestions = [],
  placeholder = 'Sélectionner un conducteur',
  disabled = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const containerRef = useRef(null);

  // Fermer au clic en dehors
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  // Fermer sur Escape
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      return () => document.removeEventListener('keydown', handleEscape);
    }
  }, [isOpen]);

  // Repartir d'une liste complète à chaque ouverture
  useEffect(() => {
    if (!isOpen) {
      setSearch('');
      setCategory('all');
    }
  }, [isOpen]);

  const query = search.trim().toLowerCase();
  const matchesSearch = (driver) =>
    !query ||
    driver.name.toLowerCase().includes(query) ||
    (driver.skills || []).some((skill) => String(skill).toLowerCase().includes(query));

  const visibleDrivers = drivers.filter(matchesSearch);
  const permanents = visibleDrivers.filter((d) => PERMANENT_TYPES.includes(d.type));
  const nonPermanents = visibleDrivers.filter((d) => !PERMANENT_TYPES.includes(d.type));
  const showPermanents = category !== 'non_permanent';
  const showNonPermanents = category !== 'permanent';

  // Suggestions historiques non présentes dans le personnel
  const otherDrivers = historySuggestions.filter(
    (s) => !drivers.some((d) => d.name === s) && (!query || s.toLowerCase().includes(query)),
  );

  // Trouver le conducteur sélectionné
  const selectedDriver = drivers.find((d) => d.name === value);

  const handleSelect = (name) => {
    onChange(name);
    setIsOpen(false);
  };

  const renderAvatar = (driver, size = 28) => (
    <Avatar
      name={driver?.name || ''}
      avatar={driver?.photo ? `/avatars/${driver.photo}` : undefined}
      size={size}
    />
  );

  const renderOption = (driver, keyPrefix) => (
    <div
      key={`${keyPrefix}-${driver.id}`}
      className={`driver-select-option ${value === driver.name ? 'selected' : ''}`}
      onClick={() => handleSelect(driver.name)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleSelect(driver.name);
        }
      }}
    >
      <div className="driver-select-option-avatar">{renderAvatar(driver, 28)}</div>
      <div className="driver-select-option-info">
        <span className="driver-select-option-name">{driver.name}</span>
        {driver.skills?.length > 0 && (
          <span className="driver-select-option-skill">{driver.skills.join(', ')}</span>
        )}
      </div>
      {value === driver.name && <Check size={16} className="driver-select-check" />}
    </div>
  );

  const hasResults =
    (showPermanents && permanents.length > 0) ||
    (showNonPermanents && nonPermanents.length > 0) ||
    otherDrivers.length > 0;

  return (
    <div className={`driver-select ${disabled ? 'disabled' : ''}`} ref={containerRef}>
      {/* Bouton trigger */}
      <Button
        variant="ghost"
        type="button"
        className={`driver-select-trigger ${isOpen ? 'open' : ''} ${value ? 'has-value' : ''}`}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        disabled={disabled}
      >
        {value ? (
          <div className="driver-select-value">
            {renderAvatar(selectedDriver || { name: value }, 24)}
            <span className="driver-select-name">{value}</span>
            {selectedDriver?.skills?.length > 0 && (
              <span className="driver-select-skill">{selectedDriver.skills.join(', ')}</span>
            )}
          </div>
        ) : (
          <span className="driver-select-placeholder">{placeholder}</span>
        )}
        <ChevronDown size={16} className={`driver-select-chevron ${isOpen ? 'rotated' : ''}`} />
      </Button>

      {/* Dropdown */}
      {isOpen && (
        <div className="driver-select-dropdown">
          <div className="driver-select-filters">
            <div className="driver-select-search">
              <Search size={14} className="driver-select-search-icon" />
              <Input
                type="text"
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un nom…"
                autoComplete="off"
              />
            </div>
            <div className="driver-select-tabs">
              <Button
                variant="ghost"
                type="button"
                className={`driver-select-tab ${category === 'all' ? 'active' : ''}`}
                onClick={() => setCategory('all')}
              >
                Tous
              </Button>
              <Button
                variant="ghost"
                type="button"
                className={`driver-select-tab ${category === 'permanent' ? 'active' : ''}`}
                onClick={() => setCategory('permanent')}
              >
                Permanents
              </Button>
              <Button
                variant="ghost"
                type="button"
                className={`driver-select-tab ${category === 'non_permanent' ? 'active' : ''}`}
                onClick={() => setCategory('non_permanent')}
              >
                Non-permanents
              </Button>
            </div>
          </div>

          {/* Option vide */}
          <div
            className={`driver-select-option ${!value ? 'selected' : ''}`}
            onClick={() => handleSelect('')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleSelect('');
              }
            }}
          >
            <div className="driver-select-option-avatar">
              <User size={16} className="driver-select-option-icon-muted" />
            </div>
            <span className="driver-select-option-label driver-select-option-label-muted">
              Aucun conducteur
            </span>
          </div>

          {/* Permanents */}
          {showPermanents && permanents.length > 0 && (
            <>
              <div className="driver-select-group-label">Permanents</div>
              {permanents.map((driver) => renderOption(driver, 'p'))}
            </>
          )}

          {/* Non-permanents */}
          {showNonPermanents && nonPermanents.length > 0 && (
            <>
              <div className="driver-select-group-label">Non-permanents</div>
              {nonPermanents.map((driver) => renderOption(driver, 'np'))}
            </>
          )}

          {/* Section historique */}
          {otherDrivers.length > 0 && (
            <>
              <div className="driver-select-group-label">Historique</div>
              {otherDrivers.map((name, idx) => (
                <div
                  key={`h-${idx}`}
                  className={`driver-select-option ${value === name ? 'selected' : ''}`}
                  onClick={() => handleSelect(name)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelect(name);
                    }
                  }}
                >
                  <div className="driver-select-option-avatar">{renderAvatar({ name }, 28)}</div>
                  <div className="driver-select-option-info">
                    <span className="driver-select-option-name">{name}</span>
                    <span className="driver-select-option-skill">historique</span>
                  </div>
                  {value === name && <Check size={16} className="driver-select-check" />}
                </div>
              ))}
            </>
          )}

          {!hasResults && <div className="driver-select-empty">Aucun conducteur trouvé</div>}
        </div>
      )}
    </div>
  );
};

export default DriverSelect;
