import './LocationSelect.css';

import { Check, ChevronDown, MapPin, Plus, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import Input from './Input';
import Select from './Select';

const LOCATION_TYPE_OPTIONS = [
  'Salle de spectacle',
  'Lycée',
  'Ecole',
  'Salle municipale',
  'Prestataire',
  'Dépôt',
  'Garage',
  'Autre',
];

const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const getName = (location = {}) =>
  String(location.name ?? location.nom ?? location.label ?? '').trim();
const getAddress = (location = {}) => String(location.address ?? location.adresse ?? '').trim();
const getType = (location = {}) => String(location.type ?? location.locationType ?? '').trim();
const getId = (location = {}) => location.id ?? location.locationId ?? '';

const makeItem = (raw, fallbackKey = '') => {
  const name = getName(raw);
  const address = getAddress(raw);
  const type = getType(raw);
  const id = getId(raw);
  const key =
    id !== '' && id !== null && id !== undefined
      ? `id:${id}`
      : `name:${name || address || fallbackKey}`;
  return {
    raw,
    key,
    id,
    name: name || address || 'Lieu sans nom',
    address,
    type,
    lat: raw?.lat ?? null,
    lng: raw?.lng ?? null,
  };
};

export default function LocationSelect({
  value = '',
  onChange,
  locations = [],
  valueKey = 'name',
  typeFilter = '',
  defaultType = '',
  placeholder = 'Sélectionner un lieu…',
  loading = false,
  error = '',
  disabled = false,
  id,
  size = 'md',
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dropUp, setDropUp] = useState(false);
  const [createdLocations, setCreatedLocations] = useState([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickAddress, setQuickAddress] = useState('');
  const [quickType, setQuickType] = useState(defaultType || typeFilter || 'Autre');
  const [quickError, setQuickError] = useState('');
  const [creating, setCreating] = useState(false);
  const containerRef = useRef(null);
  const listRef = useRef(null);
  const listboxId = useId();
  const quickNameId = useId();
  const quickAddressId = useId();
  const quickTypeId = useId();

  const normalizedLocations = useMemo(() => {
    const seen = new Set();
    const items = [];
    [...(Array.isArray(locations) ? locations : []), ...createdLocations].forEach(
      (location, idx) => {
        if (!location) return;
        const item = makeItem(location, idx);
        if (seen.has(item.key)) return;
        seen.add(item.key);
        items.push(item);
      },
    );
    return items;
  }, [locations, createdLocations]);

  const typeOptions = useMemo(() => {
    const types = new Set(LOCATION_TYPE_OPTIONS);
    normalizedLocations.forEach((item) => {
      if (item.type) types.add(item.type);
    });
    if (defaultType) types.add(defaultType);
    if (typeFilter) types.add(typeFilter);
    return [...types];
  }, [normalizedLocations, defaultType, typeFilter]);

  const optionValue = useCallback(
    (item) => {
      if (!item) return '';
      if (valueKey === 'address') return item.address || item.name;
      return item.name;
    },
    [valueKey],
  );

  const selectedItem = useMemo(() => {
    if (value === '' || value === null || value === undefined) return null;
    const rawValue =
      typeof value === 'object' ? getName(value) || getAddress(value) : String(value);
    if (!rawValue) return null;
    const match = normalizedLocations.find(
      (item) =>
        optionValue(item) === rawValue || item.name === rawValue || item.address === rawValue,
    );
    if (match) return match;
    return {
      raw: { name: rawValue, address: rawValue, source: 'free' },
      key: `free:${rawValue}`,
      id: '',
      name: rawValue,
      address: rawValue,
      type: '',
      isFree: true,
    };
  }, [value, normalizedLocations, optionValue]);

  const visibleLocations = useMemo(() => {
    const query = normalizeText(search.trim());
    const typed = typeFilter
      ? normalizedLocations.filter((item) => item.type === typeFilter)
      : normalizedLocations;
    const filtered = query
      ? typed.filter((item) =>
          normalizeText(`${item.name} ${item.address} ${item.type}`).includes(query),
        )
      : typed;
    return filtered.slice(0, 60);
  }, [normalizedLocations, search, typeFilter]);

  const selectableItems = useMemo(() => {
    const items = [];
    const query = search.trim();
    const normalizedQuery = normalizeText(query);
    const exactSaved =
      query &&
      visibleLocations.some(
        (item) =>
          normalizeText(item.name) === normalizedQuery ||
          normalizeText(item.address) === normalizedQuery,
      );
    if (query && !exactSaved) {
      items.push({
        key: '__free__',
        isFree: true,
        value: query,
        raw: { name: query, address: query, source: 'free' },
      });
    }
    items.push(...visibleLocations);
    if (!disabled) {
      items.push({ key: '__create__', isCreate: true, value: '__create__', raw: null });
    }
    return items;
  }, [search, visibleLocations, disabled]);

  const close = useCallback(() => {
    setOpen(false);
    setQuickOpen(false);
    setQuickError('');
  }, []);

  const openDropdown = useCallback(() => {
    if (!disabled) setOpen(true);
  }, [disabled]);

  const toggleDropdown = useCallback(() => {
    if (disabled) return;
    if (open) close();
    else openDropdown();
  }, [disabled, open, close, openDropdown]);

  const openQuickCreate = useCallback(() => {
    const query = search.trim();
    setQuickName(query);
    setQuickAddress(query);
    setQuickType(typeFilter || defaultType || 'Autre');
    setQuickError('');
    setQuickOpen(true);
  }, [search, typeFilter, defaultType]);

  const selectItem = useCallback(
    (item) => {
      if (!item) return;
      if (item.isCreate) {
        openQuickCreate();
        return;
      }
      if (item.isFree) {
        onChange?.(item.value, item.raw);
      } else {
        onChange?.(optionValue(item), item.raw);
      }
      close();
    },
    [onChange, close, optionValue, openQuickCreate],
  );

  const handleClear = useCallback(
    (event) => {
      event.stopPropagation();
      onChange?.('', null);
      setSearch('');
      setQuickOpen(false);
    },
    [onChange],
  );

  const handleQuickCreate = useCallback(async () => {
    if (creating) return;
    const name = quickName.trim();
    const address = quickAddress.trim();
    const type = quickType || defaultType || typeFilter || 'Autre';
    if (!name) {
      setQuickError('Le nom du lieu est obligatoire.');
      return;
    }
    setCreating(true);
    setQuickError('');
    try {
      const payload = { name, address, type };
      const created = await api.createLocation(payload);
      const createdLocation = created || payload;
      setCreatedLocations((prev) => [...prev, createdLocation]);
      refreshBus.publish('annuaire');
      onChange?.(optionValue(makeItem(createdLocation)), createdLocation);
      close();
    } catch (err) {
      setQuickError(err?.message || 'Impossible de créer le lieu.');
    } finally {
      setCreating(false);
    }
  }, [
    creating,
    quickName,
    quickAddress,
    quickType,
    defaultType,
    typeFilter,
    onChange,
    optionValue,
    close,
  ]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [search, open]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      setDropUp(false);
      setQuickOpen(false);
      setQuickError('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
        setQuickOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;
    setDropUp(spaceBelow < 320 && spaceAbove > spaceBelow);
  }, [open, selectableItems.length, quickOpen]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const highlighted = listRef.current.querySelector('.is-highlighted');
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightIdx, open]);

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
      if (quickOpen) {
        if (event.key === 'Escape') {
          event.preventDefault();
          setQuickOpen(false);
          setQuickError('');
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
    [disabled, open, quickOpen, openDropdown, selectableItems, highlightIdx, selectItem, close],
  );

  const handleQuickKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleQuickCreate();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setQuickOpen(false);
      setQuickError('');
    }
  };

  const rootClassName = [
    'location-select',
    open ? 'open' : '',
    dropUp ? 'is-drop-up' : '',
    disabled ? 'is-disabled' : '',
    size === 'sm' ? 'location-select--sm' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const controlClassName = `location-select__control${disabled ? ' is-disabled' : ''}`;
  const query = search.trim();
  const freeLabel = `Utiliser « ${query} » comme adresse libre`;
  const createText = query ? `Créer le lieu « ${query} »` : 'Créer un lieu…';

  return (
    <div className={rootClassName} ref={containerRef}>
      <div
        id={id}
        className={controlClassName}
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open && !quickOpen ? listboxId : undefined}
        aria-disabled={disabled || undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid || undefined}
        aria-required={ariaRequired ? true : undefined}
        onClick={toggleDropdown}
        onKeyDown={handleKeyDown}
      >
        {selectedItem ? (
          <span className="location-select__value">
            <MapPin size={15} className="location-select__icon" aria-hidden="true" />
            <span className="location-select__selected-main">
              <span className="location-select__name">{selectedItem.name}</span>
              {selectedItem.address && selectedItem.address !== selectedItem.name && (
                <span className="location-select__address">{selectedItem.address}</span>
              )}
            </span>
            {selectedItem.type && (
              <span className="location-select__type">{selectedItem.type}</span>
            )}
            {selectedItem.isFree && (
              <span className="location-select__free-tag">adresse libre</span>
            )}
          </span>
        ) : (
          <span className="location-select__placeholder">
            <MapPin size={15} aria-hidden="true" />
            <span>{placeholder}</span>
          </span>
        )}
        <span className="location-select__actions">
          {selectedItem && !disabled && (
            <button
              type="button"
              className="location-select__clear"
              onClick={handleClear}
              tabIndex={-1}
              aria-label="Effacer le lieu"
            >
              <X size={13} />
            </button>
          )}
          <ChevronDown size={15} className="location-select__chevron" aria-hidden="true" />
        </span>
      </div>

      {open && (
        <div className="location-select__dropdown">
          {quickOpen ? (
            <div className="location-select__quick">
              <div className="location-select__quick-title">
                <Plus size={14} aria-hidden="true" /> Nouveau lieu
              </div>
              <label className="location-select__quick-label" htmlFor={quickNameId}>
                Nom du lieu
              </label>
              <Input
                id={quickNameId}
                type="text"
                size="sm"
                value={quickName}
                onChange={(event) => setQuickName(event.target.value)}
                onKeyDown={handleQuickKeyDown}
                placeholder="Nom du lieu"
                autoFocus
                disabled={creating}
              />
              <label className="location-select__quick-label" htmlFor={quickAddressId}>
                Adresse
              </label>
              <Input
                id={quickAddressId}
                type="text"
                size="sm"
                value={quickAddress}
                onChange={(event) => setQuickAddress(event.target.value)}
                onKeyDown={handleQuickKeyDown}
                placeholder="Adresse (optionnel)"
                disabled={creating}
              />
              <label className="location-select__quick-label" htmlFor={quickTypeId}>
                Type de lieu
              </label>
              <Select
                id={quickTypeId}
                size="sm"
                value={quickType}
                onChange={(event) => setQuickType(event.target.value)}
                onKeyDown={handleQuickKeyDown}
                disabled={creating}
              >
                {typeOptions.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </Select>
              {quickError && (
                <div className="location-select__quick-error" role="alert">
                  {quickError}
                </div>
              )}
              <div className="location-select__quick-actions">
                <button
                  type="button"
                  className="location-select__quick-cancel"
                  onClick={() => {
                    setQuickOpen(false);
                    setQuickError('');
                  }}
                  disabled={creating}
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className="location-select__quick-save"
                  onClick={handleQuickCreate}
                  disabled={creating || !quickName.trim()}
                >
                  {creating ? 'Création…' : 'Créer le lieu'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="location-select__search">
                <Search size={14} className="location-select__search-icon" aria-hidden="true" />
                <Input
                  type="search"
                  size="sm"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Rechercher un lieu ou une adresse…"
                  aria-label="Rechercher un lieu ou une adresse…"
                  aria-controls={listboxId}
                  autoFocus
                  autoComplete="off"
                />
              </div>

              <ul id={listboxId} className="location-select__list" role="listbox" ref={listRef}>
                {loading && <li className="location-select__empty">Chargement…</li>}
                {error && (
                  <li className="location-select__empty location-select__empty--error">{error}</li>
                )}
                {!loading && !error && selectableItems.length === 0 && (
                  <li className="location-select__empty">Aucun lieu trouvé</li>
                )}
                {selectableItems.map((item, idx) => {
                  if (item.isCreate) {
                    return (
                      <li
                        key="__create__"
                        role="option"
                        aria-selected={false}
                        className={`location-select__option is-create${
                          idx === highlightIdx ? ' is-highlighted' : ''
                        }`}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          selectItem(item);
                        }}
                      >
                        <Plus
                          size={15}
                          className="location-select__option-icon"
                          aria-hidden="true"
                        />
                        <span className="location-select__option-main">
                          <span className="location-select__option-title">{createText}</span>
                        </span>
                      </li>
                    );
                  }
                  if (item.isFree) {
                    return (
                      <li
                        key="__free__"
                        role="option"
                        aria-selected={false}
                        className={`location-select__option is-free${
                          idx === highlightIdx ? ' is-highlighted' : ''
                        }`}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          selectItem(item);
                        }}
                      >
                        <MapPin
                          size={15}
                          className="location-select__option-icon"
                          aria-hidden="true"
                        />
                        <span className="location-select__option-main">
                          <span className="location-select__option-title">{freeLabel}</span>
                        </span>
                      </li>
                    );
                  }
                  const isSelected = Boolean(
                    selectedItem && !selectedItem.isFree && selectedItem.key === item.key,
                  );
                  return (
                    <li
                      key={item.key}
                      role="option"
                      aria-selected={isSelected}
                      className={`location-select__option${isSelected ? ' is-selected' : ''}${
                        idx === highlightIdx ? ' is-highlighted' : ''
                      }`}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        selectItem(item);
                      }}
                    >
                      <MapPin
                        size={15}
                        className="location-select__option-icon"
                        aria-hidden="true"
                      />
                      <span className="location-select__option-main">
                        <span className="location-select__option-title">{item.name}</span>
                        {item.address && item.address !== item.name && (
                          <span className="location-select__option-address">{item.address}</span>
                        )}
                      </span>
                      {item.type && (
                        <span className="location-select__option-type">{item.type}</span>
                      )}
                      {isSelected && <Check size={15} className="location-select__check" />}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Le contrôle est un div role="combobox" : le label doit passer par aria-labelledby,
// pas par htmlFor (qui ne cible qu'un élément natif labelable).
LocationSelect.requiresAriaLabelledBy = true;
