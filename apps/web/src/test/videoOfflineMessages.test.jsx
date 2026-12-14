// Test de rendu — message clair quand une caméra est injoignable.
// L'API renvoie un code ; l'écran doit écrire une phrase simple, et la
// vignette doit remplacer l'image cassée par un mot lisible.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import CameraThumb from '../components/video/CameraThumb';
import { describeStreamError } from '../utils/videoErrors';

vi.mock('../utils/api', () => ({
  default: { getSnapshotUrl: (id) => `/api/video/cameras/${id}/snapshot` },
}));

describe('message caméra injoignable', () => {
  it('traduit le code SOURCE_UNREACHABLE', () => {
    const { titre, aide } = describeStreamError(
      'SOURCE_UNREACHABLE',
      'Source RTSP injoignable (192.168.205.10:554)',
    );
    expect(titre).toBe('Caméra injoignable, enregistreur hors ligne');
    expect(aide).toMatch(/enregistreur/);
  });

  it('traduit les autres codes connus', () => {
    expect(describeStreamError('PROXY_UNAVAILABLE', null).titre).toBe('Service vidéo arrêté');
    expect(describeStreamError('STREAM_LOST', null).titre).toBe('Flux interrompu');
  });

  it('garde le texte de l API pour un code inconnu', () => {
    expect(describeStreamError(null, 'Erreur réseau').titre).toBe('Erreur réseau');
    expect(describeStreamError(null, null).titre).toBe('Flux indisponible');
  });

  it('remplace l image cassée par un mot clair', () => {
    render(<CameraThumb camera={{ id: 4, name: 'Caméra 4' }} />);

    const image = document.querySelector('img');
    expect(image).toBeTruthy();
    fireEvent.error(image);

    expect(screen.getByLabelText('Caméra injoignable : Caméra 4')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});
