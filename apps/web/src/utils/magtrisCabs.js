// ═══════════════════════════════════════════════════════════════════
// magtrisCabs.js — profils de cabine TetriMag par type de véhicule
// ═══════════════════════════════════════════════════════════════════
// Vue de dessus : le pare-brise est un peu moins haut, le toit est
// doublé et la cabine change de largeur, de roues et de détails selon
// le type (fourgon, porteur, semi-remorque).

export const MAGTRIS_CAB_FRONT_Y = 4.5;
export const MAGTRIS_CAB_WINDSHIELD_Y = 7;
export const MAGTRIS_CAB_WINDSHIELD_HEIGHT = 8;
export const MAGTRIS_CAB_ROOF_Y = 19;
export const MAGTRIS_CAB_GROUND_HEIGHT = 6;

export const MAGTRIS_CAB_PROFILES = {
  van: {
    width: 94,
    roofHeight: 32,
    body: '#334155',
    roof: '#475569',
    cabAxles: 1,
    cargoAxles: 1,
    cargoAxleFractions: [0.84],
    antennas: 1,
  },
  truck: {
    width: 90,
    roofHeight: 36,
    body: '#2f3d50',
    roof: '#3f4c5f',
    cabAxles: 1,
    cargoAxles: 2,
    cargoAxleFractions: [0.75, 0.88],
    antennas: 1,
  },
  semi: {
    width: 86,
    roofHeight: 40,
    body: '#283548',
    roof: '#3a475b',
    cabAxles: 2,
    cargoAxles: 3,
    cargoAxleFractions: [0.77, 0.86, 0.93],
    antennas: 2,
  },
};

const getProfile = (kind) => MAGTRIS_CAB_PROFILES[kind] || MAGTRIS_CAB_PROFILES.van;

export function getCabGeometry(kind) {
  const profile = getProfile(kind);
  const left = (100 - profile.width) / 2;
  const right = left + profile.width;
  const roofBottom = MAGTRIS_CAB_ROOF_Y + profile.roofHeight;
  const bottom = roofBottom + 2.5;
  return {
    ...profile,
    left,
    right,
    roofBottom,
    bottom,
    height: bottom - MAGTRIS_CAB_FRONT_Y,
    viewBoxHeight: bottom + MAGTRIS_CAB_GROUND_HEIGHT,
  };
}

/** Positions des essieux de la caisse, en fraction de sa longueur (groupés vers l'arrière). */
export function cargoAxlePositions(kind) {
  const { cargoAxles, cargoAxleFractions } = getProfile(kind);
  if (Array.isArray(cargoAxleFractions) && cargoAxleFractions.length >= cargoAxles) {
    return cargoAxleFractions.slice(0, cargoAxles);
  }
  return Array.from({ length: cargoAxles }, (_, index) => (index + 1) / (cargoAxles + 1));
}

export const cabWheelCount = (kind) => getProfile(kind).cabAxles * 2;
export const cargoWheelCount = (kind) => getProfile(kind).cargoAxles * 2;
