// ═══════════════════════════════════════════════════════════
// CameraStatus.jsx — Pastille + mot pour l'état d'une caméra
// ═══════════════════════════════════════════════════════════
// Le plan et la liste utilisent ce composant : la couleur ne suffit pas, le
// mot « Caméra injoignable » doit se lire.

import './CameraStatus.css';

import { cameraStatusLabel, cameraStatusTone } from '../../utils/cameraStatus';

const CameraStatus = ({ camera, className = '' }) => {
  const tone = cameraStatusTone(camera);
  const label = cameraStatusLabel(camera);

  return (
    <span className={`camera-status camera-status--${tone} ${className}`.trim()} title={label}>
      <span className="camera-status__dot" aria-hidden="true" />
      <span className="camera-status__label">{label}</span>
    </span>
  );
};

export default CameraStatus;
