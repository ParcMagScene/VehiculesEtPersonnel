import './DateField.css';

import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isAfter,
  isBefore,
  isSameDay,
  isSameMonth,
  isValid,
  isWeekend,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { fr } from 'date-fns/locale';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Modal } from './Modal';

/**
 * DateField — sélecteur de jour unique, style unique pour toute l'application.
 *
 * Affiche un champ avec la date en clair. Au clic, une fenêtre de taille
 * moyenne montre un calendrier mensuel.
 *
 * Props :
 *   value      date ISO `YYYY-MM-DD` (ou '')
 *   onChange   (value: string) => void — reçoit une date ISO ou ''
 *   min / max  bornes ISO : les jours hors bornes sont désactivés
 *   required   garde la validation HTML5 du formulaire parent
 *   id, disabled, placeholder, ariaLabel, className, clearable
 *
 * Le champ natif `input[type=date]` reste dans le DOM, sous le bouton, pour
 * que les formulaires existants gardent la validation `required` du navigateur
 * (le bouton seul ne peut pas bloquer un submit). Il ne prend pas le focus
 * clavier et laisse passer les clics.
 */

const ISO_FORMAT = 'yyyy-MM-dd';
const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

/** 'YYYY-MM-DD' → Date locale, ou null si la valeur est vide / invalide. */
function toDate(value) {
  const iso = typeof value === 'string' ? value.slice(0, 10) : '';
  if (!iso) return null;
  const date = parseISO(iso);
  return isValid(date) ? date : null;
}

function DateField({
  id,
  value = '',
  onChange,
  min,
  max,
  disabled = false,
  required = false,
  placeholder = 'Choisir une date',
  ariaLabel,
  className = '',
  clearable = true,
}) {
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => toDate(value), [value]);
  const minDate = useMemo(() => toDate(min), [min]);
  const maxDate = useMemo(() => toDate(max), [max]);
  const today = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState(() => selected || today);
  const [focused, setFocused] = useState(() => selected || today);
  const gridRef = useRef(null);

  const isDisabledDay = useCallback(
    (day) => Boolean((minDate && isBefore(day, minDate)) || (maxDate && isAfter(day, maxDate))),
    [minDate, maxDate],
  );

  const openCalendar = useCallback(() => {
    const start = selected || new Date();
    setCursor(start);
    setFocused(start);
    setOpen(true);
  }, [selected]);

  // Le jour ciblé au clavier (ou à l'ouverture) reçoit le focus.
  useEffect(() => {
    if (!open) return;
    gridRef.current?.querySelector(`[data-date="${format(focused, ISO_FORMAT)}"]`)?.focus();
  }, [focused, open]);

  const days = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }),
        end: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }),
      }),
    [cursor],
  );

  const selectDay = useCallback(
    (day) => {
      if (isDisabledDay(day)) return;
      onChange?.(format(day, ISO_FORMAT));
      setOpen(false);
    },
    [isDisabledDay, onChange],
  );

  const moveTo = useCallback((next) => {
    setCursor(next);
    setFocused(next);
  }, []);

  const handleKeyDown = useCallback(
    (event) => {
      const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      if (event.key in offsets) {
        event.preventDefault();
        moveTo(addDays(focused, offsets[event.key]));
        return;
      }
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        moveTo(addMonths(focused, event.key === 'PageUp' ? -1 : 1));
      }
    },
    [focused, moveTo],
  );

  const isoValue = selected ? format(selected, ISO_FORMAT) : '';
  const label = selected ? format(selected, 'EEE d MMM yyyy', { locale: fr }) : placeholder;
  const accessibleName = ariaLabel || (selected ? `Date : ${label}` : placeholder);
  const classes = ['ui-datefield', !selected && 'is-empty', className].filter(Boolean).join(' ');

  return (
    <>
      <span className="ui-datefield-wrap">
        <button
          type="button"
          id={id}
          className={classes}
          onClick={openCalendar}
          disabled={disabled}
          aria-label={accessibleName}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-value={isoValue}
        >
          <CalendarDays size={16} aria-hidden="true" className="ui-datefield__icon" />
          <span className="ui-datefield__label">{label}</span>
        </button>

        {/* Doublon technique : valeur + validation HTML5 du formulaire.
            Sans libellé et hors de la navigation clavier/lecteur d'écran,
            le bouton reste le seul contrôle annoncé.
            `onChange` sert si le navigateur préremplit le champ (autofill). */}
        <input
          type="date"
          className="ui-datefield__native"
          tabIndex={-1}
          aria-hidden="true"
          value={isoValue}
          min={minDate ? format(minDate, ISO_FORMAT) : undefined}
          max={maxDate ? format(maxDate, ISO_FORMAT) : undefined}
          required={required}
          disabled={disabled}
          onChange={(event) => onChange?.(event.target.value)}
        />
      </span>

      {open && (
        <Modal
          open
          onClose={() => setOpen(false)}
          size="sm"
          className="ui-datefield-modal"
          ariaLabel="Choisir une date"
        >
          <div className="ui-datefield-cal">
            <div className="ui-datefield-cal__header">
              <button
                type="button"
                className="ui-datefield-cal__nav"
                onClick={() => moveTo(subMonths(cursor, 1))}
                aria-label="Mois précédent"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="ui-datefield-cal__month">
                <span className="ui-datefield-cal__month-label">
                  {format(cursor, 'MMMM yyyy', { locale: fr })}
                </span>
                {selected && (
                  <span className="ui-datefield-cal__selection">
                    {format(selected, 'EEEE d MMMM yyyy', { locale: fr })}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="ui-datefield-cal__nav"
                onClick={() => moveTo(addMonths(cursor, 1))}
                aria-label="Mois suivant"
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <div className="ui-datefield-cal__grid" ref={gridRef} onKeyDown={handleKeyDown}>
              {WEEKDAYS.map((day) => (
                <span key={day} className="ui-datefield-cal__weekday">
                  {day}
                </span>
              ))}
              {days.map((day) => {
                const key = format(day, ISO_FORMAT);
                const isSelected = Boolean(selected && isSameDay(day, selected));
                return (
                  <button
                    type="button"
                    key={key}
                    data-date={key}
                    className={[
                      'ui-datefield-cal__day',
                      !isSameMonth(day, cursor) && 'is-outside',
                      isWeekend(day) && 'is-weekend',
                      isSelected && 'is-selected',
                      isSameDay(day, today) && 'is-today',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => selectDay(day)}
                    disabled={isDisabledDay(day)}
                    tabIndex={isSameDay(day, focused) ? 0 : -1}
                    aria-label={format(day, 'EEEE d MMMM yyyy', { locale: fr })}
                    aria-pressed={isSelected}
                  >
                    {format(day, 'd')}
                  </button>
                );
              })}
            </div>

            <div className="ui-datefield-cal__footer">
              <button
                type="button"
                className="ui-datefield-cal__action"
                onClick={() => selectDay(today)}
                disabled={isDisabledDay(today)}
              >
                Aujourd'hui
              </button>
              {clearable && !required && selected && (
                <button
                  type="button"
                  className="ui-datefield-cal__action ui-datefield-cal__action--muted"
                  onClick={() => {
                    onChange?.('');
                    setOpen(false);
                  }}
                >
                  Effacer
                </button>
              )}
              <button
                type="button"
                className="ui-datefield-cal__action ui-datefield-cal__action--close"
                onClick={() => setOpen(false)}
              >
                Fermer
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export default DateField;
