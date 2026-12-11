// ═══════════════════════════════════════════════════════════════
// CameraZonesEditor.jsx — Zones de détection d'une caméra
// ═══════════════════════════════════════════════════════════════
// On dessine sur le carré 640 × 640 envoyé au modèle : l'image de la caméra
// est posée dedans avec des bandes noires sur les côtés (lettrage ffmpeg).
// Les coordonnées sont stockées en 0..1 dans ce carré, comme les boîtes
// des détections : aucune conversion n'est nécessaire.

import './CameraZonesEditor.css';

import { Eraser, Plus, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Checkbox, InlineAlert, Input } from '@/design-system';

import api from '../../utils/api';
import { snapshotUrl } from './CameraThumb';

const MAX_ZONES = 8;
const MIN_SIZE = 0.01;
const NEW_ZONE_SIZE = 0.2;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const round3 = (value) => Math.round(value * 1000) / 1000;

const normalize = (zone) => ({ ...zone, enabled: zone.enabled !== 0 && zone.enabled !== false });

const CameraZonesEditor = ({ camera, onDirtyChange }) => {
  const cameraId = camera?.id;
  const [zones, setZones] = useState([]);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const stageRef = useRef(null);
  const originRef = useRef(null);

  useEffect(() => {
    if (!cameraId) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getCameraZones(cameraId)
      .then((list) => {
        if (cancelled) return;
        setZones(list.map(normalize));
        setDirty(false);
        setSaved(false);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Impossible de lire les zones.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cameraId]);

  // Le parent doit savoir qu'une zone tracée n'est pas encore enregistrée.
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const pointOf = useCallback((event) => {
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    };
  }, []);

  const addZone = (zone) => {
    setZones((prev) => [...prev, zone]);
    setDirty(true);
    setSaved(false);
  };

  const handlePointerDown = (event) => {
    if (event.button !== 0) return;
    if (zones.length >= MAX_ZONES) {
      setError('Huit zones au plus. Supprimez une zone pour en tracer une autre.');
      return;
    }
    // La capture garde le tracé même si la souris sort du carré. Elle peut
    // lever si le pointeur n'est plus actif : le tracé marche sans elle.
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      /* capture refusée : on continue sans */
    }
    const point = pointOf(event);
    originRef.current = point;
    setError(null);
    setSaved(false);
    setDraft({ x: point.x, y: point.y, w: 0, h: 0 });
  };

  const handlePointerMove = (event) => {
    const origin = originRef.current;
    if (!origin) return;
    const point = pointOf(event);
    setDraft({
      x: Math.min(origin.x, point.x),
      y: Math.min(origin.y, point.y),
      w: Math.abs(point.x - origin.x),
      h: Math.abs(point.y - origin.y),
    });
  };

  const handlePointerUp = () => {
    originRef.current = null;
    if (!draft) return;
    setDraft(null);
    if (draft.w < MIN_SIZE || draft.h < MIN_SIZE) return;
    addZone({
      name: `Zone ${zones.length + 1}`,
      x: round3(draft.x),
      y: round3(draft.y),
      w: round3(Math.min(draft.w, 1 - draft.x)),
      h: round3(Math.min(draft.h, 1 - draft.y)),
      enabled: true,
    });
  };

  const updateZone = (index, patch) => {
    setZones((prev) => prev.map((zone, i) => (i === index ? { ...zone, ...patch } : zone)));
    setDirty(true);
    setSaved(false);
  };

  const removeZone = (index) => {
    setZones((prev) => prev.filter((_, i) => i !== index));
    setDirty(true);
    setSaved(false);
  };

  const clearZones = () => {
    setZones([]);
    setDirty(true);
    setSaved(false);
  };

  const handleSave = async () => {
    if (!cameraId) return;
    setSaving(true);
    setError(null);
    try {
      const list = await api.updateCameraZones(
        cameraId,
        zones.map((zone) => ({
          name: zone.name || '',
          x: round3(zone.x),
          y: round3(zone.y),
          w: round3(zone.w),
          h: round3(zone.h),
          enabled: zone.enabled !== false,
        })),
      );
      setZones(list.map(normalize));
      setDirty(false);
      setSaved(true);
    } catch (err) {
      setError(err?.message || "Impossible d'enregistrer les zones.");
    } finally {
      setSaving(false);
    }
  };

  const activeCount = zones.filter((zone) => zone.enabled !== false).length;
  const full = zones.length >= MAX_ZONES;

  return (
    <section className="camera-zones">
      <header className="camera-zones__head">
        <div>
          <strong>Zones de détection</strong>
          <p className="camera-zones__hint">
            Tirez un rectangle sur l’image pour ajouter une zone. L’IA ne garde une personne que si
            le centre de sa boîte est dans une zone active. Sans zone active, tout est gardé.
          </p>
        </div>
        <span className="camera-zones__count">
          {activeCount} active{activeCount > 1 ? 's' : ''} / {MAX_ZONES}
        </span>
      </header>

      <div
        ref={stageRef}
        className={`camera-zones__stage${full ? ' camera-zones__stage--full' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerUp}
        role="presentation"
      >
        {cameraId && (
          <img className="camera-zones__image" src={snapshotUrl(camera)} alt="" draggable={false} />
        )}
        <svg className="camera-zones__svg" viewBox="0 0 1 1" preserveAspectRatio="none">
          {zones.map((zone, index) => (
            <rect
              key={zone.id ?? `zone-${index}`}
              x={zone.x}
              y={zone.y}
              width={zone.w}
              height={zone.h}
              className={`camera-zones__rect${zone.enabled === false ? ' camera-zones__rect--off' : ''}`}
            />
          ))}
          {draft && (
            <rect
              x={draft.x}
              y={draft.y}
              width={draft.w}
              height={draft.h}
              className="camera-zones__rect camera-zones__rect--draft"
            />
          )}
        </svg>
        {zones.map((zone, index) => (
          <span
            key={zone.id ?? `badge-${index}`}
            className="camera-zones__badge"
            style={{ left: `${zone.x * 100}%`, top: `${zone.y * 100}%` }}
          >
            {index + 1}
          </span>
        ))}
      </div>

      {zones.length > 0 && (
        <ul className="camera-zones__list">
          {zones.map((zone, index) => (
            <li key={zone.id ?? `item-${index}`} className="camera-zones__item">
              <span className="camera-zones__number">{index + 1}</span>
              <Input
                className="camera-zones__field"
                value={zone.name || ''}
                onChange={(e) => updateZone(index, { name: e.target.value })}
                placeholder={`Zone ${index + 1}`}
                aria-label={`Nom de la zone ${index + 1}`}
              />
              <label className="camera-zones__toggle">
                <Checkbox
                  checked={zone.enabled !== false}
                  onChange={(e) => updateZone(index, { enabled: e.target.checked })}
                />
                Active
              </label>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => removeZone(index)}
                aria-label={`Supprimer la zone ${index + 1}`}
              >
                <Trash2 size={14} />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="camera-zones__foot">
        <Button
          variant="secondary"
          size="sm"
          type="button"
          onClick={() => {
            if (full) {
              setError('Huit zones au plus. Supprimez une zone pour en ajouter une autre.');
              return;
            }
            addZone({
              name: `Zone ${zones.length + 1}`,
              x: 0.4,
              y: 0.4,
              w: NEW_ZONE_SIZE,
              h: NEW_ZONE_SIZE,
              enabled: true,
            });
          }}
        >
          <Plus size={14} /> Ajouter une zone
        </Button>
        <Button
          variant="primary"
          size="sm"
          type="button"
          onClick={handleSave}
          disabled={saving || !dirty}
        >
          <Save size={14} /> {saving ? 'Enregistrement...' : 'Enregistrer les zones'}
        </Button>
        {zones.length > 0 && (
          <Button variant="ghost" size="sm" type="button" onClick={clearZones}>
            <Eraser size={14} /> Tout effacer
          </Button>
        )}
        <span className="camera-zones__state">
          {loading
            ? 'Chargement...'
            : dirty
              ? 'Modifications non enregistrées'
              : saved
                ? 'Zones enregistrées.'
                : ''}
        </span>
      </div>

      {error && <InlineAlert>{error}</InlineAlert>}
    </section>
  );
};

export default CameraZonesEditor;
