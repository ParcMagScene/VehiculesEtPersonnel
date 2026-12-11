import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

import { Button, SegmentedControl, ToolbarGroup } from '@/design-system';

import MonthSelector from '../MonthSelector';
import WeekSelector from '../WeekSelector';
import YearSelector from '../YearSelector';

// ═══════════════════════════════════════════════════════════════
// PlanningHeader Component
// Date navigation, view selectors, calendar pickers
// ═══════════════════════════════════════════════════════════════

export const PlanningHeader = ({
  view,
  setView,
  currentDate,
  setCurrentDate,
  getDateLabel,
  ppShowTodayHighlight,
  goToPrevious,
  goToNext,
  goToToday,
  showMonthSelector,
  setShowMonthSelector,
  showWeekSelector,
  setShowWeekSelector,
  showYearSelector,
  setShowYearSelector,
}) => {
  const viewOptions = [
    { value: 'week', label: 'Semaine' },
    { value: 'month', label: 'Mois' },
    { value: 'year', label: 'Année' },
  ];

  const openPeriodSelector = () => {
    if (view === 'week') setShowWeekSelector(!showWeekSelector);
    else if (view === 'month') setShowMonthSelector(!showMonthSelector);
    else setShowYearSelector(!showYearSelector);
  };

  return (
    <>
      <ToolbarGroup>
        <SegmentedControl
          label="Vue du planning du personnel"
          value={view}
          onChange={setView}
          options={viewOptions}
        />
      </ToolbarGroup>

      <ToolbarGroup align="center">
        <Button variant="ghost" onClick={goToPrevious} aria-label="Période précédente">
          <ChevronLeft size={16} />
        </Button>
        <Button
          variant="ghost"
          className={`pp-today-btn ${ppShowTodayHighlight ? 'highlight' : ''}`}
          onClick={goToToday}
        >
          Aujourd'hui
        </Button>
        <Button variant="ghost" onClick={goToNext} aria-label="Période suivante">
          <ChevronRight size={16} />
        </Button>
        <Button variant="ghost" className="pp-period-button" onClick={openPeriodSelector}>
          <Calendar size={16} />
          <span className="pp-period-label">{getDateLabel()}</span>
        </Button>
      </ToolbarGroup>

      {/* Date selector modals */}
      {showMonthSelector && (
        <MonthSelector
          currentDate={currentDate}
          onSelectMonth={(date) => {
            setCurrentDate?.(date);
            setShowMonthSelector(false);
          }}
          onClose={() => setShowMonthSelector(false)}
        />
      )}
      {showWeekSelector && (
        <WeekSelector
          currentDate={currentDate}
          onSelectWeek={(date) => {
            setCurrentDate?.(date);
            setShowWeekSelector(false);
          }}
          onClose={() => setShowWeekSelector(false)}
        />
      )}
      {showYearSelector && (
        <YearSelector
          currentDate={currentDate}
          onSelectYear={(date) => {
            setCurrentDate?.(date);
            setShowYearSelector(false);
          }}
          onClose={() => setShowYearSelector(false)}
        />
      )}
    </>
  );
};

export default PlanningHeader;
