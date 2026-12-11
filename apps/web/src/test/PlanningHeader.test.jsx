import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/design-system', () => ({
  Button: ({ children, onClick, ...props }) => (
    <button onClick={onClick} {...props}>
      {children}
    </button>
  ),
  Modal: ({ children }) => <div>{children}</div>,
  SegmentedControl: ({ options = [], onChange }) => (
    <div>
      {options.map((option) => (
        <button key={option.value} onClick={() => onChange?.(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  ),
  ModalBody: ({ children }) => <div>{children}</div>,
  ModalHeader: ({ children }) => <div>{children}</div>,
  ToolbarGroup: ({ children }) => <div>{children}</div>,
}));

import { PlanningHeader } from '../components/personnel/PlanningHeader';

describe('PlanningHeader', () => {
  it('passes a valid date and year-selection callback to YearSelector', () => {
    const currentDate = new Date(2026, 6, 11);
    const setCurrentDate = vi.fn();
    const setShowYearSelector = vi.fn();

    render(
      <PlanningHeader
        view="year"
        setView={vi.fn()}
        currentDate={currentDate}
        setCurrentDate={setCurrentDate}
        getDateLabel={() => '2026'}
        ppShowTodayHighlight={false}
        goToPrevious={vi.fn()}
        goToNext={vi.fn()}
        goToToday={vi.fn()}
        showMonthSelector={false}
        setShowMonthSelector={vi.fn()}
        showWeekSelector={false}
        setShowWeekSelector={vi.fn()}
        showYearSelector
        setShowYearSelector={setShowYearSelector}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '2027' }));

    expect(setCurrentDate).toHaveBeenCalledWith(expect.any(Date));
    expect(setCurrentDate.mock.calls[0][0].getFullYear()).toBe(2027);
    expect(setShowYearSelector).toHaveBeenCalledWith(false);
  });
});
