import { describe, expect, it } from 'vitest';

import {
  buildMagtrisWindowFeatures,
  buildMagtrisWindowUrl,
  MAGTRIS_WINDOW_HEIGHT,
  MAGTRIS_WINDOW_WIDTH,
} from '../utils/magtrisWindow';

describe('magtrisWindow', () => {
  it('construit l’URL de la fenêtre détachée', () => {
    expect(buildMagtrisWindowUrl({ origin: 'https://emag.local', pathname: '/app' })).toBe(
      'https://emag.local/app?detached-magtris=1',
    );
  });

  it('ouvre une fenêtre au format smartphone, centrée sur l’écran', () => {
    const features = buildMagtrisWindowFeatures({
      screenX: 100,
      screenY: 50,
      outerWidth: 1930,
      outerHeight: 1050,
    });
    expect(MAGTRIS_WINDOW_WIDTH).toBe(430);
    expect(MAGTRIS_WINDOW_HEIGHT).toBe(900);
    expect(features).toContain('popup=yes');
    expect(features).toContain('width=430');
    expect(features).toContain('height=900');
    expect(features).toContain('left=850');
    expect(features).toContain('top=125');
  });
});
