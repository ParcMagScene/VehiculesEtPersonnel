import { Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button, SearchBar, Select, ToolbarGroup, Tooltip } from '@/design-system';

import { PERSON_TYPES } from './personnelConstants';

// ═══════════════════════════════════════════════════════════════
// PlanningToolbar Component
// Search with results dropdown, filtering, and personnel creation
// ═══════════════════════════════════════════════════════════════

const typeLabel = (type) => PERSON_TYPES.find((t) => t.value === type)?.label || type;

export const PlanningToolbar = ({
  planningSearch,
  setPlanningSearch,
  planningFilter,
  setPlanningFilter,
  onPersonCreate,
  searchResults = [],
  isFavorite = () => false,
  onToggleFavorite,
  onShowPerson,
  onEditPerson,
  onDeletePerson,
}) => {
  const typeOptions = [{ value: '', label: 'Tous les types' }, ...PERSON_TYPES];
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const handleSearchChange = (value) => {
    setPlanningSearch(value);
    setOpen(!!value.trim());
  };

  const runAction = (action, person) => {
    action?.(person);
  };

  const showResults = open && planningSearch.trim().length > 0;

  return (
    <ToolbarGroup align="end" className="pp-planning-filters">
      <ToolbarGroup className="pp-planning-filters-search" grow>
        <div className="pp-search-wrap" ref={wrapRef}>
          <SearchBar
            placeholder="Chercher un prénom, un nom..."
            value={planningSearch}
            onChange={handleSearchChange}
          />

          {showResults && (
            <ul className="pp-search-results" role="listbox" aria-label="Résultats de recherche">
              {searchResults.length === 0 && <li className="pp-search-empty">Aucun résultat</li>}

              {searchResults.map((person) => (
                <li key={person.id} className="pp-search-item">
                  {/* eslint-disable-next-line react/forbid-elements -- Ligne de résultat multi-éléments en pleine largeur, hors Button */}
                  <button
                    type="button"
                    className="pp-search-main"
                    onClick={() => {
                      onShowPerson?.(person);
                      setOpen(false);
                    }}
                  >
                    <span className="pp-search-name">
                      {person.firstName} {person.lastName || ''}
                    </span>
                    <span className={`person-type-badge mini type-${person.type}`}>
                      {typeLabel(person.type)}
                    </span>
                  </button>

                  <span className="pp-search-actions">
                    <Tooltip
                      content={
                        isFavorite(person.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'
                      }
                      position="bottom"
                    >
                      {/* eslint-disable-next-line react/forbid-elements -- Bouton icône 26 px des actions de résultat, taille hors DS */}
                      <button
                        type="button"
                        className={`pp-search-action${isFavorite(person.id) ? ' active' : ''}`}
                        aria-label={
                          isFavorite(person.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'
                        }
                        onClick={() => runAction(onToggleFavorite, person)}
                      >
                        <Star size={14} fill={isFavorite(person.id) ? 'currentColor' : 'none'} />
                      </button>
                    </Tooltip>

                    {onEditPerson && (
                      <Tooltip content="Modifier la personne" position="bottom">
                        {/* eslint-disable-next-line react/forbid-elements -- Bouton icône 26 px des actions de résultat, taille hors DS */}
                        <button
                          type="button"
                          className="pp-search-action"
                          aria-label="Modifier la personne"
                          onClick={() => {
                            setOpen(false);
                            runAction(onEditPerson, person);
                          }}
                        >
                          <Pencil size={14} />
                        </button>
                      </Tooltip>
                    )}

                    {onDeletePerson && (
                      <Tooltip content="Supprimer la personne" position="bottom">
                        {/* eslint-disable-next-line react/forbid-elements -- Bouton icône 26 px des actions de résultat, taille hors DS */}
                        <button
                          type="button"
                          className="pp-search-action danger"
                          aria-label="Supprimer la personne"
                          onClick={() => {
                            setOpen(false);
                            runAction(onDeletePerson, person);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </Tooltip>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </ToolbarGroup>

      <Select
        value={planningFilter}
        onChange={(e) => setPlanningFilter(e.target.value)}
        className="pp-filter-select"
      >
        {typeOptions.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Select>

      {onPersonCreate && (
        <Tooltip content="Ajouter une personne" position="bottom">
          <Button variant="primary" onClick={onPersonCreate} aria-label="Ajouter une personne">
            <Plus size={14} />
          </Button>
        </Tooltip>
      )}
    </ToolbarGroup>
  );
};

export default PlanningToolbar;
