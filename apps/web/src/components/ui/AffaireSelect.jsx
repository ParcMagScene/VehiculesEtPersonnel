import './AffaireSelect.css';

import { Briefcase, Check, ChevronDown, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import AffaireBadge from '../AffaireBadge';
import Input from './Input';

const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const getNumero = (affaire = {}) =>
  String(
    affaire.numeroAffaire ??
      affaire.numero_affaire ??
      affaire.affaireNumber ??
      affaire.affaire_num ??
      '',
  ).trim();

const getClient = (affaire = {}) =>
  String(affaire.client ?? affaire.clientName ?? affaire.client_name ?? affaire.nom ?? '').trim();

const getTitre = (affaire = {}) =>
  String(affaire.titre ?? affaire.title ?? affaire.eventName ?? affaire.event_name ?? '').trim();

const getType = (affaire = {}) => affaire.type ?? affaire.affaireType ?? '';

const getDateDebut = (affaire = {}) =>
  affaire.dateDebut ?? affaire.date_debut ?? affaire.startDate ?? affaire.start_date ?? '';

const getDateFin = (affaire = {}) =>
  affaire.dateFin ?? affaire.date_fin ?? affaire.endDate ?? affaire.end_date ?? '';

const formatShortDate = (value) => {
  const raw = String(value || '').slice(0, 10);
  const parts = raw.split('-');
  if (parts.length !== 3) return '';
  return `${parts[2]}/${parts[1]}`;
};

const formatDateRange = (debut, fin) => {
  const start = formatShortDate(debut);
  if (!start) return '';
  const end = formatShortDate(fin);
  return end && end !== start ? `${start} → ${end}` : start;
};

const makeItem = (raw, fallbackKey = '') => {
  const numero = getNumero(raw);
  const client = getClient(raw);
  const titre = getTitre(raw);
  const type = getType(raw);
  const id = raw?.id ?? raw?.affaireId ?? '';
  const key = numero ? `num:${numero}` : `id:${id || titre || client || fallbackKey}`;
  const value = numero || String(id || titre || client || fallbackKey);
  return {
    raw,
    key,
    value,
    numero,
    client,
    titre,
    type,
    dateDebut: getDateDebut(raw),
    dateFin: getDateFin(raw),
  };
};

export default function AffaireSelect({
  value = '',
  onChange,
  affaires = [],
  multiple = false,
  placeholder,
  loading = false,
  error = '',
  allowClear = true,
  allowFreeText = false,
  showDates = false,
  disabled = false,
  id,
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
  const containerRef = useRef(null);
  const listRef = useRef(null);
  const listboxId = useId();

  const normalizedAffaires = useMemo(() => {
    const seen = new Set();
    const items = [];
    (Array.isArray(affaires) ? affaires : []).forEach((affaire, idx) => {
      if (!affaire) return;
      const item = makeItem(affaire, idx);
      if (!item.numero && !item.titre && !item.client) return;
      if (seen.has(item.key)) return;
      seen.add(item.key);
      items.push(item);
    });
    return items;
  }, [affaires]);

  const selectedItems = useMemo(() => {
    if (multiple) {
      const values = Array.isArray(value) ? value : [];
      return values
        .map((entry, idx) => {
          const str = String(entry ?? '');
          if (!str) return null;
          return (
            normalizedAffaires.find((item) => item.value === str || item.numero === str) ||
            makeItem({ numeroAffaire: str }, `selected-${idx}`)
          );
        })
        .filter(Boolean);
    }
    if (value === '' || value === null || value === undefined) return [];
    if (typeof value === 'object') {
      const numero = getNumero(value);
      if (numero) {
        return [
          normalizedAffaires.find((item) => item.numero === numero) || makeItem(value, 'selected'),
        ];
      }
      if (!getTitre(value) && !getClient(value)) return [];
      return [makeItem(value, 'selected')];
    }
    const str = String(value);
    if (!str) return [];
    return [
      normalizedAffaires.find((item) => item.value === str || item.numero === str) ||
        makeItem({ numeroAffaire: str }, 'selected'),
    ];
  }, [multiple, value, normalizedAffaires]);

  const selectedItem = multiple ? null : selectedItems[0] || null;
  const selectedValues = useMemo(() => selectedItems.map((item) => item.value), [selectedItems]);

  const visibleAffaires = useMemo(() => {
    const query = normalizeText(search.trim());
    const filtered = query
      ? normalizedAffaires.filter((item) =>
          normalizeText(`${item.numero} ${item.client} ${item.titre} ${item.type}`).includes(query),
        )
      : normalizedAffaires;
    return filtered.slice(0, 60);
  }, [normalizedAffaires, search]);

  const selectableItems = useMemo(() => {
    const items = [];
    const query = search.trim();
    if (allowFreeText && !multiple && query) {
      items.push({
        key: '__free__',
        value: '__free__',
        isFree: true,
        raw: { id: null, numeroAffaire: '', titre: query, source: 'free' },
      });
    }
    return [...items, ...visibleAffaires];
  }, [allowFreeText, multiple, search, visibleAffaires]);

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

  useEffect(() => {
    setHighlightIdx(0);
  }, [search, open]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      setDropUp(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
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
    setDropUp(spaceBelow < 300 && spaceAbove > spaceBelow);
  }, [open, selectableItems.length]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const highlighted = listRef.current.querySelector('.is-highlighted');
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightIdx, open]);

  const selectItem = useCallback(
    (item) => {
      if (!item) return;
      if (item.isFree) {
        onChange?.('', item.raw);
        close();
        return;
      }
      if (multiple) {
        const exists = selectedValues.includes(item.value);
        const nextItems = exists
          ? selectedItems.filter((selected) => selected.value !== item.value)
          : [...selectedItems, item];
        onChange?.(
          nextItems.map((selected) => selected.numero || selected.value),
          nextItems.map((selected) => selected.raw),
        );
        return;
      }
      onChange?.(item.numero || item.value, item.raw);
      close();
    },
    [multiple, selectedValues, selectedItems, onChange, close],
  );

  const removeItem = useCallback(
    (item) => {
      const nextItems = selectedItems.filter((selected) => selected.key !== item.key);
      onChange?.(
        nextItems.map((selected) => selected.numero || selected.value),
        nextItems.map((selected) => selected.raw),
      );
    },
    [selectedItems, onChange],
  );

  const handleClear = useCallback(
    (event) => {
      event.stopPropagation();
      onChange?.('', null);
      setSearch('');
    },
    [onChange],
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

  const rootClassName = [
    'affaire-select',
    open ? 'open' : '',
    dropUp ? 'is-drop-up' : '',
    disabled ? 'is-disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const controlClassName = `affaire-select__control${disabled ? ' is-disabled' : ''}`;
  const resolvedPlaceholder =
    placeholder || (multiple ? 'Ajouter une affaire…' : 'Sélectionner une affaire…');
  const freeLabel = `Utiliser « ${search.trim()} » comme nom libre`;

  const renderBadge = (item) =>
    item.numero ? (
      <AffaireBadge numero={item.numero} type={item.type} size="sm" />
    ) : (
      <span className="affaire-select__free-tag">libre</span>
    );

  return (
    <div className={rootClassName} ref={containerRef}>
      {multiple && selectedItems.length > 0 && (
        <div className="affaire-select__selected-list">
          {selectedItems.map((item, idx) => (
            <div className="affaire-select__selected-row" key={item.key}>
              <span className="affaire-select__rank">{idx + 1}</span>
              {renderBadge(item)}
              <span className="affaire-select__selected-main">
                {item.titre && <span className="affaire-select__selected-title">{item.titre}</span>}
                {item.client && (
                  <span className="affaire-select__selected-client">{item.client}</span>
                )}
              </span>
              {showDates && item.dateDebut && (
                <span className="affaire-select__dates">
                  {formatDateRange(item.dateDebut, item.dateFin)}
                </span>
              )}
              {allowClear && !disabled && (
                <button
                  type="button"
                  className="affaire-select__remove"
                  onClick={() => removeItem(item)}
                  aria-label={`Retirer l'affaire ${item.numero || item.titre}`}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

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
        {selectedItem ? (
          <span className="affaire-select__value">
            {renderBadge(selectedItem)}
            <span className="affaire-select__selected-main">
              {(selectedItem.titre || selectedItem.client) && (
                <span className="affaire-select__name">
                  {selectedItem.titre || selectedItem.client}
                </span>
              )}
              {selectedItem.titre && selectedItem.client && (
                <span className="affaire-select__client">{selectedItem.client}</span>
              )}
            </span>
            {showDates && selectedItem.dateDebut && (
              <span className="affaire-select__dates">
                {formatDateRange(selectedItem.dateDebut, selectedItem.dateFin)}
              </span>
            )}
          </span>
        ) : (
          <span className="affaire-select__placeholder">
            <Briefcase size={15} aria-hidden="true" />
            <span>{resolvedPlaceholder}</span>
          </span>
        )}
        <span className="affaire-select__actions">
          {allowClear && !multiple && selectedItem && !disabled && (
            <button
              type="button"
              className="affaire-select__clear"
              onClick={handleClear}
              tabIndex={-1}
              aria-label="Effacer la sélection"
            >
              <X size={13} />
            </button>
          )}
          <ChevronDown size={15} className="affaire-select__chevron" aria-hidden="true" />
        </span>
      </div>

      {open && (
        <div className="affaire-select__dropdown">
          <div className="affaire-select__search">
            <Search size={14} className="affaire-select__search-icon" aria-hidden="true" />
            <Input
              type="search"
              size="sm"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Rechercher une affaire…"
              aria-label="Rechercher une affaire…"
              aria-controls={listboxId}
              autoFocus
              autoComplete="off"
            />
          </div>

          <ul
            id={listboxId}
            className="affaire-select__list"
            role="listbox"
            ref={listRef}
            aria-multiselectable={multiple || undefined}
          >
            {loading ? (
              <li className="affaire-select__empty">Chargement…</li>
            ) : error ? (
              <li className="affaire-select__empty affaire-select__empty--error">{error}</li>
            ) : selectableItems.length === 0 ? (
              <li className="affaire-select__empty">Aucune affaire trouvée</li>
            ) : (
              selectableItems.map((item, idx) => {
                const isSelected = item.isFree
                  ? false
                  : multiple
                    ? selectedValues.includes(item.value)
                    : selectedItem?.key === item.key;
                const outOfRange = item.raw?._overlaps === false;
                return (
                  <li
                    key={item.key}
                    role="option"
                    aria-selected={isSelected}
                    className={`affaire-select__option${isSelected ? ' is-selected' : ''}${
                      idx === highlightIdx ? ' is-highlighted' : ''
                    }${outOfRange ? ' is-out-of-range' : ''}${item.isFree ? ' is-free' : ''}`}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      selectItem(item);
                    }}
                  >
                    {item.isFree ? (
                      <span className="affaire-select__free-tag">libre</span>
                    ) : (
                      <AffaireBadge numero={item.numero} type={item.type} size="sm" />
                    )}
                    <span className="affaire-select__option-main">
                      <span className="affaire-select__option-title">
                        {item.isFree ? freeLabel : item.titre || item.client || item.numero}
                      </span>
                      {!item.isFree && item.titre && item.client && (
                        <span className="affaire-select__option-client">{item.client}</span>
                      )}
                    </span>
                    {showDates && item.dateDebut && (
                      <span className="affaire-select__option-dates">
                        {formatDateRange(item.dateDebut, item.dateFin)}
                      </span>
                    )}
                    {outOfRange && <span className="affaire-select__warn">hors période</span>}
                    {isSelected && <Check size={15} className="affaire-select__check" />}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

// Le contrôle est un div role="combobox" : le label doit passer par aria-labelledby.
AffaireSelect.requiresAriaLabelledBy = true;
