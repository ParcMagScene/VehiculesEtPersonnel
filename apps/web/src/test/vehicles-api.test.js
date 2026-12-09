import { describe, expect, it, vi } from 'vitest';

import { registerVehicleMethods } from '../utils/api/vehicles.js';

class TestApiClient {
  request(...args) {
    return this.requestMock(...args);
  }
}

registerVehicleMethods(TestApiClient);

describe('vehicle API reservations', () => {
  it('converts ReservationModal date fields to the reservation API contract', async () => {
    const requestMock = vi.fn().mockResolvedValue({});
    const api = new TestApiClient();
    api.requestMock = requestMock;

    await api.createReservation({
      id: 'reservation-1',
      vehicleId: 'vehicle-1',
      date: '2026-12-03',
      period: 'AM',
      endDate: '2026-12-04',
      endPeriod: 'PM',
      affaires: ['AF34275'],
    });

    const [path, options] = requestMock.mock.calls[0];
    expect(path).toBe('/reservations');
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual({
      id: 'reservation-1',
      vehicle_id: 'vehicle-1',
      start_date: '2026-12-03',
      start_period: 'AM',
      end_date: '2026-12-04',
      end_period: 'PM',
      affaire: 'AF34275',
      affaires: ['AF34275'],
    });
  });
});
