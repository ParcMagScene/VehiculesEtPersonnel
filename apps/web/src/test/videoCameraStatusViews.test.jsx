// Test de rendu — le plan et la liste écrivent l'état d'une caméra.
// Une pastille de couleur seule ne dit pas qu'une caméra est injoignable.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import CameraPlanView from '../components/video/CameraPlanView';
import CameraStatus from '../components/video/CameraStatus';
import { cameraStatusLabel, isCameraUnreachable } from '../utils/cameraStatus';

vi.mock('../utils/api', () => ({
  default: {
    getEquipmentDepotZones: () =>
      Promise.resolve({
        svgWidth: 900,
        svgHeight: 1000,
        floors: [{ id: 'RDC', label: 'Rez-de-chaussée' }],
        zones: [],
      }),
    getSnapshotUrl: (id) => `/api/video/cameras/${id}/snapshot`,
  },
}));

const CAMERAS = [
  {
    id: 1,
    name: 'Caméra entrée',
    status: 'offline',
    planX: 120,
    planY: 140,
    planAngle: 90,
    planFloor: 'RDC',
  },
  {
    id: 2,
    name: 'Caméra quai',
    status: 'online',
    planX: 600,
    planY: 500,
    planAngle: 0,
    planFloor: 'RDC',
  },
];

describe('etat lisible d une camera', () => {
  it('traduit offline et error en camera injoignable', () => {
    expect(cameraStatusLabel({ status: 'offline' })).toBe('Caméra injoignable');
    expect(cameraStatusLabel({ status: 'error' })).toBe('Caméra injoignable');
    expect(cameraStatusLabel({ status: 'online' })).toBe('En ligne');
    expect(cameraStatusLabel({})).toBe('État inconnu');
  });

  it('reconnait une camera injoignable', () => {
    expect(isCameraUnreachable({ status: 'offline' })).toBe(true);
    expect(isCameraUnreachable({ status: 'error' })).toBe(true);
    expect(isCameraUnreachable({ status: 'online' })).toBe(false);
  });

  it('ecrit le mot dans la cellule de la liste', () => {
    render(<CameraStatus camera={{ id: 3, name: 'Caméra 3', status: 'error' }} />);

    expect(screen.getByText('Caméra injoignable')).toBeTruthy();
  });

  it('ecrit le mot sur le plan et dans sa liste', async () => {
    render(<CameraPlanView cameras={CAMERAS} proxyAvailable={false} />);

    // Une fois sous le nom sur le plan, une fois dans la liste à droite.
    const words = await screen.findAllByText('Caméra injoignable');
    expect(words.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('En ligne')).toBeTruthy();
  });
});
