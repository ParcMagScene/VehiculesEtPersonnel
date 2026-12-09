import { Filter } from 'lucide-react';

import { SearchBar, Select, ToolbarGroup } from '@/design-system';

import { PERSON_TYPES } from './personnelConstants';

// ═══════════════════════════════════════════════════════════════
// PlanningToolbar Component
// Search, filtering, and personnel type selection
// ═══════════════════════════════════════════════════════════════

export const PlanningToolbar = ({
  planningSearch,
  setPlanningSearch,
  planningFilter,
  setPlanningFilter,
  filteredCount,
  totalCount,
}) => {
  const typeOptions = [{ value: '', label: 'Tous les types' }, ...PERSON_TYPES];

  return (
    <ToolbarGroup align="end" className="pp-planning-filters">
      <ToolbarGroup className="pp-planning-filters-search" grow>
        <SearchBar
          placeholder="Chercher un prénom, un nom..."
          value={planningSearch}
          onChange={(e) => setPlanningSearch(e.target.value)}
        />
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

      {filteredCount !== totalCount && (
        <span className="pp-filter-badge">
          <Filter size={14} />
          {filteredCount} / {totalCount}
        </span>
      )}
    </ToolbarGroup>
  );
};

export default PlanningToolbar;
