import './PersonnelSelect.css';

import { Check, ChevronDown, Search, Star, User, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import usePersonnelFavorites from '../../hooks/usePersonnelFavorites';
import {
  getModalRoot,
  size as modalStackSize,
  Z_BACKDROP_BASE,
  Z_STEP,
} from '../../utils/modalManager';
import { PERMANENT_TYPES, PERSON_TYPES } from '../personnel/personnelConstants';
import Avatar from './Avatar';
import Input from './Input';

const getFirstName = (person = {}) => person.firstName || person.first_name || person.prenom || '';
const getLastName = (person = {}) => person.lastName || person.last_name || person.nom || '';
const getFullName = (person = {}) =>
  `${getFirstName(person)} ${getLastName(person)}`.trim() ||
  person.fullName ||
  person.full_name ||
  person.name ||
  'Personnel sans nom';

const getTypeLabel = (type) => {
  const normalized = String(type || '')
    .trim()
    .toLowerCase();
  if (!normalized) return '';
  return PERSON_TYPES.find((item) => item.value === normalized)?.label || String(type);
};

const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const getPhotoSrc = (photo) => {
  if (!photo) return undefined;
  if (photo.startsWith('/') || photo.startsWith('http') || photo.startsWith('data:')) {
    return photo;
  }
  return `/avatars/${photo}`;
};

const isNumericId = (id) =>
  id !== '' && id !== null && id !== undefined && Number.isFinite(Number(id));

const DROPDOWN_GAP = 4;
const DROPDOWN_MAX_HEIGHT = 360;
const VIEWPORT_MARGIN = 8;

const getSkillsText = (person) => {
  const skills = Array.isArray(person?.skills) ? person.skills : [];
  return skills
    .map((skill) => (typeof skill === 'string' ? skill : skill?.name || skill?.label || ''))
    .filter(Boolean)
    .join(', ');
};

export default function PersonnelSelect({
  value = '',
  onChange,
  persons = [],
  placeholder = 'Sélectionner un personnel…',
  emptyLabel = 'Aucun personnel trouvé',
  allowClear = true,
  allowNone = false,
  noneLabel = 'Aucun',
  disabled = false,
  id,
  valueKey = 'id',
  excludeIds = [],
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dropdownStyle, setDropdownStyle] = useState(null);
  const containerRef = useRef(null);
  const dropdownRef = useRef(null);
  const listRef = useRef(null);
  const listboxId = useId();
  const { isFavorite, toggleFavorite } = usePersonnelFavorites();

  const excludedSet = useMemo(() => new Set(excludeIds.map((item) => String(item))), [excludeIds]);

  const normalizedPersons = useMemo(() => {
    const seen = new Set();
    return (Array.isArray(persons) ? persons : [])
      .filter((person) => person && person.id !== undefined && person.id !== null)
      .filter((person) => !excludedSet.has(String(person.id)))
      .map((person) => {
        const idValue = String(person.id);
        const fullName = getFullName(person);
        const firstName = getFirstName(person);
        const lastName = getLastName(person);
        const optionValue = valueKey === 'name' ? person.name || fullName : idValue;
        const type = String(person.type || '')
          .trim()
          .toLowerCase();
        return {
          raw: person,
          id: idValue,
          value: String(optionValue),
          fullName,
          firstName,
          lastName,
          photo: getPhotoSrc(person.photo || person.avatar),
          type,
          typeClass: normalizeText(type),
          typeLabel: getTypeLabel(person.type || person.contractType || person.contract_type),
          isPermanent: PERMANENT_TYPES.includes(type),
          subtitle: person.subtitle || getSkillsText(person),
          isFavorite: isFavorite(person.id),
          canFavorite: isNumericId(person.id),
          isDisabled: Boolean(person.disabled || person.isDisabled),
        };
      })
      .filter((item) => {
        if (seen.has(item.value)) return false;
        seen.add(item.value);
        return true;
      });
  }, [persons, excludedSet, valueKey, isFavorite]);

  const selectedPerson = useMemo(() => {
    if (value === '' || value === null || value === undefined) return null;
    const str = String(value);
    const match = normalizedPersons.find((item) => item.value === str);
    if (match) return match;
    // Valeur existante absente de la liste (conducteur historique, personne
    // devenue non éligible, etc.) : on garde un affichage de secours.
    const fallbackName = valueKey === 'name' ? str : `Personnel #${str}`;
    return {
      raw: null,
      id: str,
      value: str,
      fullName: fallbackName,
      firstName: fallbackName,
      lastName: '',
      photo: undefined,
      type: '',
      typeClass: '',
      typeLabel: '',
      isPermanent: false,
      subtitle: '',
      isFavorite: false,
      canFavorite: false,
      isDisabled: false,
    };
  }, [normalizedPersons, value, valueKey]);

  const hasPermanents = useMemo(
    () => normalizedPersons.some((item) => item.isPermanent),
    [normalizedPersons],
  );
  const hasNonPermanents = useMemo(
    () => normalizedPersons.some((item) => !item.isPermanent),
    [normalizedPersons],
  );
  const hasCategoryTabs = hasPermanents && hasNonPermanents;

  const visiblePersons = useMemo(() => {
    const query = normalizeText(search.trim());
    const list = normalizedPersons
      .filter((item) => {
        if (category === 'permanent' && !item.isPermanent) return false;
        if (category === 'non_permanent' && item.isPermanent) return false;
        if (!query) return true;
        const haystack = normalizeText(
          `${item.fullName} ${item.typeLabel} ${item.subtitle} ${item.firstName} ${item.lastName}`,
        );
        return haystack.includes(query);
      })
      .sort((a, b) => {
        if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
        return a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase(), 'fr');
      });
    return list;
  }, [normalizedPersons, search, category]);

  const selectableItems = useMemo(() => {
    const items = [];
    if (allowNone && !search.trim()) {
      items.push({ value: '', isNone: true, fullName: noneLabel, raw: null });
    }
    return [...items, ...visiblePersons];
  }, [allowNone, noneLabel, search, visiblePersons]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [search, category, open]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      setCategory('all');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (event) => {
      const inTrigger = containerRef.current?.contains(event.target);
      const inDropdown = dropdownRef.current?.contains(event.target);
      if (!inTrigger && !inDropdown) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  // Le menu est portalisé et positionné en fixed : il échappe aux corps de
  // modale défilants (overflow-y: auto) qui coupaient le bas de la liste.
  const updateDropdownPosition = useCallback(() => {
    const trigger = containerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const width = Math.min(rect.width, Math.max(0, viewportWidth - VIEWPORT_MARGIN * 2));
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, viewportWidth - width - VIEWPORT_MARGIN),
    );
    const spaceBelow = viewportHeight - rect.bottom - DROPDOWN_GAP - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - DROPDOWN_GAP - VIEWPORT_MARGIN;
    const placeAbove = spaceBelow < 300 && spaceAbove > spaceBelow;
    const availableHeight = Math.max(0, placeAbove ? spaceAbove : spaceBelow);
    const maxHeight = Math.min(DROPDOWN_MAX_HEIGHT, availableHeight);
    const stackSize = modalStackSize();
    const zIndex = Z_BACKDROP_BASE + Math.max(stackSize - 1, 0) * Z_STEP + 5;

    if (placeAbove) {
      setDropdownStyle({
        position: 'fixed',
        top: 'auto',
        right: 'auto',
        bottom: viewportHeight - rect.top + DROPDOWN_GAP,
        left,
        width,
        maxHeight,
        zIndex,
      });
    } else {
      setDropdownStyle({
        position: 'fixed',
        top: rect.bottom + DROPDOWN_GAP,
        right: 'auto',
        bottom: 'auto',
        left,
        width,
        maxHeight,
        zIndex,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setDropdownStyle(null);
      return undefined;
    }
    updateDropdownPosition();
    window.addEventListener('resize', updateDropdownPosition);
    window.addEventListener('scroll', updateDropdownPosition, true);
    return () => {
      window.removeEventListener('resize', updateDropdownPosition);
      window.removeEventListener('scroll', updateDropdownPosition, true);
    };
  }, [open, updateDropdownPosition]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const highlighted = listRef.current.querySelector('.is-highlighted');
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightIdx, open]);

  const close = useCallback(() => {
    setOpen(false);
  }, []);

  const openDropdown = useCallback(() => {
    if (!disabled) setOpen(true);
  }, [disabled]);

  const toggleDropdown = useCallback(() => {
    if (disabled) return;
    if (open) close();
    else openDropdown();
  }, [disabled, open, close, openDropdown]);

  const selectItem = useCallback(
    (item) => {
      if (!item || item.isDisabled) return;
      if (item.isNone) {
        onChange?.('', null);
      } else {
        onChange?.(item.value, item.raw);
      }
      close();
    },
    [onChange, close],
  );

  const handleKeyDown = useCallback(
    (event) => {
      if (disabled) return;
      if (!open) {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
          event.preventDefault();
          openDropdown();
        }
        return;
      }
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          setHighlightIdx((idx) => Math.min(idx + 1, Math.max(selectableItems.length - 1, 0)));
          break;
        case 'ArrowUp':
          event.preventDefault();
          setHighlightIdx((idx) => Math.max(idx - 1, 0));
          break;
        case 'Enter':
          event.preventDefault();
          if (selectableItems[highlightIdx]) selectItem(selectableItems[highlightIdx]);
          break;
        case 'Escape':
          event.preventDefault();
          close();
          break;
        case 'Tab':
          close();
          break;
        default:
          break;
      }
    },
    [disabled, open, openDropdown, selectableItems, highlightIdx, selectItem, close],
  );

  const handleClear = useCallback(
    (event) => {
      event.stopPropagation();
      onChange?.('', null);
      setSearch('');
    },
    [onChange],
  );

  const rootClassName = ['personnel-select', open ? 'open' : '', disabled ? 'is-disabled' : '']
    .filter(Boolean)
    .join(' ');
  const controlClassName = `personnel-select__control${disabled ? ' is-disabled' : ''}`;
  const modalRoot = open ? getModalRoot() : null;

  return (
    <div className={rootClassName} ref={containerRef}>
      <div
        id={id}
        className={controlClassName}
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-disabled={disabled || undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid || undefined}
        aria-required={ariaRequired ? true : undefined}
        onClick={toggleDropdown}
        onKeyDown={handleKeyDown}
      >
        {selectedPerson ? (
          <span className="personnel-select__value">
            <Avatar name={selectedPerson.fullName} avatar={selectedPerson.photo} size={24} />
            <span className="personnel-select__name">{selectedPerson.fullName}</span>
            {selectedPerson.typeLabel && (
              <span className={`personnel-select__type type-${selectedPerson.typeClass}`}>
                {selectedPerson.typeLabel}
              </span>
            )}
          </span>
        ) : (
          <span className="personnel-select__placeholder">
            <User size={15} aria-hidden="true" />
            <span>{placeholder}</span>
          </span>
        )}
        <span className="personnel-select__actions">
          {allowClear && selectedPerson && !disabled && (
            <button
              type="button"
              className="personnel-select__clear"
              onClick={handleClear}
              tabIndex={-1}
              aria-label="Effacer la sélection"
            >
              <X size={13} />
            </button>
          )}
          <ChevronDown size={15} className="personnel-select__chevron" aria-hidden="true" />
        </span>
      </div>

      {open &&
        dropdownStyle &&
        modalRoot &&
        createPortal(
          <div className="personnel-select__dropdown" ref={dropdownRef} style={dropdownStyle}>
            <div className="personnel-select__filters">
              <div className="personnel-select__search">
                <Search size={14} className="personnel-select__search-icon" aria-hidden="true" />
                <Input
                  type="search"
                  size="sm"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Rechercher un personnel…"
                  aria-label="Rechercher un personnel…"
                  aria-controls={listboxId}
                  autoFocus
                  autoComplete="off"
                />
              </div>
              {hasCategoryTabs && (
                <div
                  className="personnel-select__tabs"
                  role="tablist"
                  aria-label="Filtrer par catégorie"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === 'all'}
                    className={`personnel-select__tab${category === 'all' ? ' is-active' : ''}`}
                    onClick={() => setCategory('all')}
                  >
                    Tous
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === 'permanent'}
                    className={`personnel-select__tab${category === 'permanent' ? ' is-active' : ''}`}
                    onClick={() => setCategory('permanent')}
                  >
                    Permanents
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === 'non_permanent'}
                    className={`personnel-select__tab${category === 'non_permanent' ? ' is-active' : ''}`}
                    onClick={() => setCategory('non_permanent')}
                  >
                    Non-permanents
                  </button>
                </div>
              )}
            </div>

            <ul id={listboxId} className="personnel-select__list" role="listbox" ref={listRef}>
              {selectableItems.length === 0 ? (
                <li className="personnel-select__empty">{emptyLabel}</li>
              ) : (
                selectableItems.map((item, idx) => {
                  if (item.isNone) {
                    const isSelected = !selectedPerson;
                    return (
                      <li
                        key="__none__"
                        role="option"
                        aria-selected={isSelected}
                        className={`personnel-select__option is-none${isSelected ? ' is-selected' : ''}${idx === highlightIdx ? ' is-highlighted' : ''}`}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          selectItem(item);
                        }}
                      >
                        <span className="personnel-select__avatar">
                          <User size={16} />
                        </span>
                        <span className="personnel-select__option-info">
                          <span className="personnel-select__option-name">{noneLabel}</span>
                        </span>
                        {isSelected && <Check size={15} className="personnel-select__check" />}
                      </li>
                    );
                  }

                  const isSelected = selectedPerson?.value === item.value;
                  return (
                    <li
                      key={item.value}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={item.isDisabled || undefined}
                      className={`personnel-select__option${isSelected ? ' is-selected' : ''}${
                        idx === highlightIdx ? ' is-highlighted' : ''
                      }${item.isDisabled ? ' is-disabled' : ''}`}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        selectItem(item);
                      }}
                    >
                      <span className="personnel-select__avatar">
                        <Avatar name={item.fullName} avatar={item.photo} size={28} />
                      </span>
                      <span className="personnel-select__option-info">
                        <span className="personnel-select__option-name">{item.fullName}</span>
                        {item.subtitle && (
                          <span className="personnel-select__option-subtitle">{item.subtitle}</span>
                        )}
                      </span>
                      {item.typeLabel && (
                        <span className={`personnel-select__type type-${item.typeClass}`}>
                          {item.typeLabel}
                        </span>
                      )}
                      {item.canFavorite && (
                        <button
                          type="button"
                          className={`personnel-select__fav${item.isFavorite ? ' is-active' : ''}`}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleFavorite(item.raw.id);
                          }}
                          title={item.isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                          aria-label={
                            item.isFavorite
                              ? `Retirer ${item.fullName} des favoris`
                              : `Ajouter ${item.fullName} aux favoris`
                          }
                          tabIndex={-1}
                        >
                          <Star size={13} fill={item.isFavorite ? 'currentColor' : 'none'} />
                        </button>
                      )}
                      {isSelected && <Check size={15} className="personnel-select__check" />}
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          modalRoot,
        )}
    </div>
  );
}

// Le contrôle est un div role="combobox" : le label doit passer par aria-labelledby,
// pas par htmlFor (qui ne cible qu'un élément natif labelable).
PersonnelSelect.requiresAriaLabelledBy = true;
