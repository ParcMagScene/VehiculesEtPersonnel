// ═══════════════════════════════════════════════════════════════
// PresetDetachedView.jsx — Vue preset détachée (fenêtre indépendante)
// ═══════════════════════════════════════════════════════════════

import './VideoPanel.css';

import { useEffect, useState } from 'react';

import { useProxyStatus } from '../../hooks/useProxyStatus';
import { useVideoGridFit } from '../../hooks/useVideoGridFit';
import api from '../../utils/api';
import CameraPlayerWebRTC from './CameraPlayerWebRTC';
import { normalizePresetSize, presetColumns, presetSlots } from './presetLayout';

const PresetDetachedView = ({ presetId }) => {
  const [preset, setPreset] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [error, setError] = useState(null);
  const { proxyAvailable, refresh: refreshProxy } = useProxyStatus();

  // Calcul fait avant les sorties anticipees : les hooks doivent toucher
  // le meme nombre de fois a chaque rendu.
  const size = normalizePresetSize(preset?.size, preset?.cameraIds?.length ?? 0);
  const cols = presetColumns(size);
  const rows = Math.ceil(size / cols);
  const { wrapRef, gridStyle } = useVideoGridFit({ cols, rows, gap: 4 });

  useEffect(() => {
    let cancelled = false;

    const loadData = async () => {
      setError(null);
      try {
        const [allPresets, allCameras] = await Promise.all([
          api.getVideoPresets(),
          api.getVideoCameras(),
        ]);
        if (cancelled) return;

        const found = allPresets.find((p) => p.id === Number(presetId));
        if (!found) {
          setPreset(null);
          setError('Preset introuvable');
          return;
        }

        setPreset(found);
        setCameras(allCameras);
        document.title = `Preset — ${found.name}`;
      } catch (err) {
        if (cancelled) return;
        setPreset(null);
        setError(err.message || 'Erreur de chargement');
      }
    };

    loadData();
    return () => {
      cancelled = true;
    };
  }, [presetId]);

  if (error) {
    return (
      <div className="preset-detached">
        <div className="preset-detached__error">{error}</div>
      </div>
    );
  }

  if (!preset) {
    return (
      <div className="preset-detached">
        <div className="preset-detached__loading">Chargement du preset...</div>
      </div>
    );
  }

  const slots = presetSlots(preset.cameraIds, size);
  const presetCameras = preset.cameraIds
    .map((id) => cameras.find((c) => c.id === id))
    .filter(Boolean);

  return (
    <div className="preset-detached">
      <div className="preset-detached__header">
        <span className="preset-detached__title">{preset.name}</span>
        <span className="preset-detached__count">
          {presetCameras.length}/{size} caméra{presetCameras.length !== 1 ? 's' : ''}
        </span>
      </div>
      <div className="camera-grid__fit" ref={wrapRef}>
        <div
          className="preset-detached__grid"
          style={{
            ...(gridStyle || {}),
            gridTemplateColumns: `repeat(${cols}, 1fr)`,
            gridTemplateRows: `repeat(${rows}, 1fr)`,
          }}
        >
          {slots.map((cameraId, idx) => {
            if (!cameraId) {
              return (
                <div key={`empty-${idx}`} className="camera-player camera-player--empty">
                  <div className="camera-player__viewport">
                    <div className="camera-player__overlay">
                      <span style={{ opacity: 0.4 }}>Emplacement libre</span>
                    </div>
                  </div>
                </div>
              );
            }
            const camera = cameras.find((c) => c.id === cameraId);
            if (!camera) {
              return (
                <div key={`missing-${idx}`} className="camera-player camera-player--empty">
                  <div className="camera-player__viewport">
                    <div className="camera-player__overlay">
                      <span style={{ opacity: 0.4 }}>Caméra introuvable</span>
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <CameraPlayerWebRTC
                key={camera.id}
                camera={camera}
                autoConnect={proxyAvailable}
                connectDelay={idx * 500}
                onStreamError={refreshProxy}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default PresetDetachedView;
