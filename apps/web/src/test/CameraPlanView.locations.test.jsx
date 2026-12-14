// Test de rendu — plan des caméras : emplacements et comptes.
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import CameraPlanView from '../components/video/CameraPlanView';
import api from '../utils/api';

vi.mock('../utils/api', () => ({
  default: {
    getEquipmentDepotZones: vi.fn(),
    getSnapshotUrl: vi.fn(() => '/snapshot.jpg'),
  },
}));

const plan = {
  svgWidth: 900,
  svgHeight: 1000,
  floors: [
    { id: 'RDC', label: 'Rez-de-chaussée' },
    { id: 'MEZZ', label: 'Mezzanine' },
  ],
  zones: [],
};

const cameras = [
  {
    id: 1,
    name: 'Entrée',
    location: 'Entrée dépôt',
    status: 'online',
    planX: 100,
    planY: 120,
    planAngle: 45,
    planFloor: 'RDC',
  },
  { id: 2, name: 'Atelier', status: 'offline', planX: 300, planY: 400, planFloor: 'RDC' },
  { id: 3, name: 'CAM 15', location: 'Parking', status: 'offline' },
];

describe('CameraPlanView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getEquipmentDepotZones.mockResolvedValue(plan);
  });

  it('dessine les caméras placées et compte les caméras sans position', async () => {
    render(<CameraPlanView cameras={cameras} proxyAvailable={false} />);

    expect(await screen.findByLabelText('Regarder Entrée')).toBeTruthy();
    expect(screen.getByLabelText('Regarder Atelier')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('2 caméras placées');
    expect(screen.getByRole('status').textContent).toContain('1 sans position');
  });

  it('affiche l emplacement de la caméra dans la liste', async () => {
    render(<CameraPlanView cameras={cameras} proxyAvailable={false} />);

    expect(await screen.findByText(/Entrée dépôt/)).toBeTruthy();
    expect(screen.getByText(/Parking/)).toBeTruthy();
  });

  it('garde les caméras visibles quand le plan ne se charge pas', async () => {
    api.getEquipmentDepotZones.mockRejectedValue(new Error('Plan indisponible'));
    render(<CameraPlanView cameras={cameras} proxyAvailable={false} />);

    expect(await screen.findByText('Plan indisponible')).toBeTruthy();
    expect(screen.getByLabelText('Regarder Entrée')).toBeTruthy();
  });
});
