// ═══════════════════════════════════════════════════════════════
// CameraThumb.jsx — Miniature d'une caméra (capture instantanée)
// ═══════════════════════════════════════════════════════════════
// La capture vient de `/api/video/cameras/:id/snapshot`. L'URL porte la date
// de dernière image pour ne pas garder une capture périmée en cache.

import { Camera } from 'lucide-react';
import { useState } from 'react';

import api from '../../utils/api';

export function snapshotUrl(camera, refreshKey = '') {
  if (!camera?.id) return '';
  const version = [camera.lastSeen, refreshKey].filter(Boolean).join('-');
  return `${api.getSnapshotUrl(camera.id)}${version ? `?v=${encodeURIComponent(version)}` : ''}`;
}

const CameraThumb = ({ camera, className = '', width = 96, height = 54, refreshKey = '' }) => {
  const [failed, setFailed] = useState(false);

  if (!camera?.id) {
    return (
      <span className={`camera-thumb camera-thumb--empty ${className}`} style={{ width, height }}>
        <Camera size={16} />
      </span>
    );
  }

  return (
    <span
      className={`camera-thumb ${className}`}
      style={{ width, height }}
      title={`Aperçu de ${camera.name || 'la caméra'}`}
    >
      {failed ? (
        <Camera size={16} className="camera-thumb__icon" />
      ) : (
        <img
          src={snapshotUrl(camera, refreshKey)}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
};

export default CameraThumb;
