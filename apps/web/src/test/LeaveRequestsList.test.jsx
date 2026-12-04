import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import LeaveRequestsList from '../components/leaves/LeaveRequestsList';

const pendingRequest = {
  id: 17,
  status: 'pending',
  leave_type: 'conge_paye',
  start_date: '2026-12-10',
  end_date: '2026-12-11',
  working_days: 2,
};

describe('LeaveRequestsList self-validation', () => {
  it('lets the current user validate their own pending request', () => {
    const onSelfValidate = vi.fn();
    render(
      <LeaveRequestsList
        filteredRequests={[pendingRequest]}
        adminView="mine"
        expandedId={pendingRequest.id}
        canSelfValidate
        onSelfValidate={onSelfValidate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Valider ma demande' }));

    expect(onSelfValidate).toHaveBeenCalledWith(pendingRequest.id);
  });

  it('does not expose self-validation for other views or non-pending requests', () => {
    const acceptedRequest = { ...pendingRequest, status: 'accepted' };
    const { rerender } = render(
      <LeaveRequestsList
        filteredRequests={[pendingRequest]}
        adminView="all"
        expandedId={pendingRequest.id}
        canSelfValidate={false}
        onSelfValidate={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Valider ma demande' })).not.toBeInTheDocument();

    rerender(
      <LeaveRequestsList
        filteredRequests={[acceptedRequest]}
        adminView="mine"
        expandedId={acceptedRequest.id}
        canSelfValidate
        onSelfValidate={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Valider ma demande' })).not.toBeInTheDocument();
  });
});
