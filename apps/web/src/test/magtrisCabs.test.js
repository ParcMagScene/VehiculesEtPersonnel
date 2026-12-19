import { describe, expect, it } from 'vitest';

import {
  cabWheelCount,
  cargoAxlePositions,
  cargoWheelCount,
  getCabGeometry,
  MAGTRIS_CAB_PROFILES,
  MAGTRIS_CAB_WINDSHIELD_HEIGHT,
} from '../utils/magtrisCabs';

describe('magtris — cabines des véhicules', () => {
  it('donne une cabine différente à chaque type de véhicule', () => {
    const kinds = ['van', 'truck', 'semi'];
    const geometries = kinds.map((kind) => getCabGeometry(kind));

    expect(new Set(geometries.map((cab) => cab.width)).size).toBe(kinds.length);
    expect(new Set(geometries.map((cab) => cab.roofHeight)).size).toBe(kinds.length);
  });

  it('double le toit et baisse un peu le pare-brise', () => {
    expect(MAGTRIS_CAB_WINDSHIELD_HEIGHT).toBe(8);
    expect(MAGTRIS_CAB_PROFILES.van.roofHeight).toBe(32);
    expect(MAGTRIS_CAB_PROFILES.truck.roofHeight).toBe(36);
    expect(MAGTRIS_CAB_PROFILES.semi.roofHeight).toBe(40);

    Object.keys(MAGTRIS_CAB_PROFILES).forEach((kind) => {
      const cab = getCabGeometry(kind);
      expect(cab.roofHeight).toBeGreaterThan(MAGTRIS_CAB_WINDSHIELD_HEIGHT);
      expect(cab.viewBoxHeight).toBeGreaterThan(cab.bottom);
      expect(cab.left).toBeGreaterThanOrEqual(0);
      expect(cab.right).toBeLessThanOrEqual(100);
    });
  });

  it('compte les roues de la cabine et de la caisse par véhicule', () => {
    expect(cabWheelCount('van')).toBe(2);
    expect(cargoWheelCount('van')).toBe(2);
    expect(cabWheelCount('truck')).toBe(2);
    expect(cargoWheelCount('truck')).toBe(4);
    expect(cabWheelCount('semi')).toBe(4);
    expect(cargoWheelCount('semi')).toBe(6);
    expect(cargoAxlePositions('semi')).toHaveLength(3);
  });

  it("garde des cabines proches de la largeur de la caisse et des essieux groupés à l'arrière", () => {
    ['van', 'truck', 'semi'].forEach((kind) => {
      const cab = getCabGeometry(kind);
      expect(cab.width).toBeGreaterThanOrEqual(80);
      cargoAxlePositions(kind).forEach((position) => {
        expect(position).toBeGreaterThanOrEqual(0.75);
        expect(position).toBeLessThan(0.95);
      });
    });
  });

  it('prévoit une ou deux antennes par véhicule', () => {
    expect(MAGTRIS_CAB_PROFILES.van.antennas).toBe(1);
    expect(MAGTRIS_CAB_PROFILES.truck.antennas).toBe(1);
    expect(MAGTRIS_CAB_PROFILES.semi.antennas).toBe(2);
  });

  it('retombe sur la cabine fourgon pour un type inconnu', () => {
    expect(getCabGeometry('inconnu')).toEqual(getCabGeometry('van'));
  });
});
