// Fenêtre détachée TetriMag : format smartphone, centrée sur l'écran.
export const MAGTRIS_WINDOW_NAME = 'emag-magtris-detached';
export const MAGTRIS_DETACHED_PARAM = 'detached-magtris';
export const MAGTRIS_WINDOW_WIDTH = 430;
export const MAGTRIS_WINDOW_HEIGHT = 900;

export function buildMagtrisWindowUrl(location = window.location) {
  return `${location.origin}${location.pathname}?${MAGTRIS_DETACHED_PARAM}=1`;
}

export function buildMagtrisWindowFeatures(win = window) {
  const width = MAGTRIS_WINDOW_WIDTH;
  const height = MAGTRIS_WINDOW_HEIGHT;
  const screenLeft = win.screenX ?? win.screenLeft ?? 0;
  const screenTop = win.screenY ?? win.screenTop ?? 0;
  const outerWidth = win.outerWidth || width;
  const outerHeight = win.outerHeight || height;
  const left = Math.max(0, Math.round(screenLeft + (outerWidth - width) / 2));
  const top = Math.max(0, Math.round(screenTop + (outerHeight - height) / 2));
  return [
    'popup=yes',
    `width=${width}`,
    `height=${height}`,
    `left=${left}`,
    `top=${top}`,
    'resizable=yes',
    'scrollbars=yes',
  ].join(',');
}
