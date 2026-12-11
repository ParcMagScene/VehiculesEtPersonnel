// ═══════════════════════════════════════════════════════════════
// CameraPlanEditor.jsx — Placement des caméras sur le plan (Paramètres)
// ═══════════════════════════════════════════════════════════════
// Éditeur utilisé dans Paramètres → Caméras vidéo.
// Le plan vient des zones existantes de l'application (`depot-zones.json`,
// dépôt 1) : mêmes coordonnées, mêmes étages (RDC et Mezzanine). Chaque
// caméra a une position (x, y) et une orientation en degrés.

import './CameraPlanView.css';

import { Crosshair, MapPin, RotateCw, Save, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button, InlineAlert, Select, Spinner, Tooltip } from '@/design-system';

import api from '../../utils/api';
import CameraThumb from './CameraThumb';

const DEPOT_ID = 1;
const DEFAULT_WIDTH = 900;
const DEFAULT_HEIGHT = 1000;
const FLOORS = [
  { id: 'RDC', label: 'Rez-de-chaussée' },
  { id: 'MEZZ', label: 'Mezzanine' },
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const normalizeAngle = (angle) => ((Math.round(angle) % 360) + 360) % 360;

const positionOf = (camera) => ({
  x: Number.isFinite(camera?.planX) ? camera.planX : null,
  y: Number.isFinite(camera?.planY) ? camera.planY : null,
  angle: normalizeAngle(Number(camera?.planAngle) || 0),
  floor: camera?.planFloor || 'RDC',
});

const CameraPlanEditor = ({ cameras = [], onSaved }) => {
  const [zones, setZones] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [floor, setFloor] = useState('RDC');
  const [positions, setPositions] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [savedMessage, setSavedMessage] = useState(null);
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  // Positions enregistrées : elles priment sur une liste de caméras périmée.
  const savedRef = useRef({});

  // Chargement du plan existant.
  useEffect(() => {
    let cancelled = false;
    api
      .getEquipmentDepotZones(DEPOT_ID)
      .then((data) => {
        if (!cancelled) setZones(data);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error?.message || 'Plan indisponible');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Positions de départ : celles enregistrées sur chaque caméra. Une position
  // sauvée à l'instant gagne sur une réponse de liste arrivée avant l'écriture.
  useEffect(() => {
    setPositions(
      Object.fromEntries(
        cameras.map((camera) => [camera.id, savedRef.current[camera.id] || positionOf(camera)]),
      ),
    );
  }, [cameras]);

  const width = zones?.svgWidth || DEFAULT_WIDTH;
  const height = zones?.svgHeight || DEFAULT_HEIGHT;
  const floorList = zones?.floors?.length ? zones.floors : FLOORS;
  const floorZones = useMemo(
    () => (zones?.zones || []).filter((zone) => zone.floor === floor),
    [zones, floor],
  );

  const selectedCamera = cameras.find((camera) => camera.id === selectedId) || null;
  const selectedPosition = selectedId ? positions[selectedId] : null;

  const placedOnFloor = useMemo(
    () =>
      cameras.filter((camera) => {
        const position = positions[camera.id];
        return position && position.floor === floor && Number.isFinite(position.x);
      }),
    [cameras, positions, floor],
  );

  const unplaced = useMemo(
    () => cameras.filter((camera) => !Number.isFinite(positions[camera.id]?.x)),
    [cameras, positions],
  );

  const changedIds = useMemo(
    () =>
      cameras
        .filter((camera) => {
          const before = positionOf(camera);
          const after = positions[camera.id];
          if (!after) return false;
          return (
            after.x !== before.x ||
            after.y !== before.y ||
            after.angle !== before.angle ||
            after.floor !== before.floor
          );
        })
        .map((camera) => camera.id),
    [cameras, positions],
  );

  const setPosition = useCallback((cameraId, patch) => {
    setPositions((prev) => {
      const current = prev[cameraId] || { x: null, y: null, angle: 0, floor: 'RDC' };
      return { ...prev, [cameraId]: { ...current, ...patch } };
    });
    setSavedMessage(null);
  }, []);

  // Point du plan correspondant à un point de l'écran.
  const toPlanPoint = useCallback((event) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const plan = point.matrixTransform(matrix.inverse());
    return { x: plan.x, y: plan.y };
  }, []);

  const startDrag = (event, camera, mode) => {
    event.preventDefault();
    event.stopPropagation();
    const position = positions[camera.id];
    if (!position || !Number.isFinite(position.x)) return;
    setSelectedId(camera.id);
    const point = toPlanPoint(event);
    dragRef.current = {
      cameraId: camera.id,
      mode,
      offsetX: position.x - point.x,
      offsetY: position.y - point.y,
    };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = toPlanPoint(event);
    if (drag.mode === 'rotate') {
      const position = positions[drag.cameraId];
      if (!position) return;
      const angle = (Math.atan2(point.x - position.x, position.y - point.y) * 180) / Math.PI;
      setPosition(drag.cameraId, { angle: normalizeAngle(angle) });
      return;
    }
    setPosition(drag.cameraId, {
      x: Math.round(clamp(point.x + drag.offsetX, 0, width)),
      y: Math.round(clamp(point.y + drag.offsetY, 0, height)),
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const placeCamera = (camera) => {
    const position = positions[camera.id];
    setPosition(camera.id, {
      x: Math.round(width / 2),
      y: Math.round(height / 2),
      angle: position?.angle ?? 0,
      floor,
    });
    setSelectedId(camera.id);
  };

  const handleSave = useCallback(async () => {
    setSaving(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      for (const cameraId of changedIds) {
        const position = positions[cameraId];
        if (!position) continue;
        await api.updateVideoCamera(cameraId, {
          planX: position.x,
          planY: position.y,
          planAngle: position.angle,
          planFloor: position.floor,
        });
        savedRef.current[cameraId] = { ...position };
      }
      setSavedMessage('Positions enregistrées.');
      if (onSaved) await onSaved();
    } catch (error) {
      setSaveError(error?.message || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  }, [changedIds, positions, onSaved]);

  const handleReset = useCallback(() => {
    savedRef.current = {};
    setPositions(Object.fromEntries(cameras.map((camera) => [camera.id, positionOf(camera)])));
    setSavedMessage(null);
    setSaveError(null);
  }, [cameras]);

  // Déplacement fin au clavier depuis la barre d'édition.
  const moveSelected = (dx, dy) => {
    if (!selectedPosition || !Number.isFinite(selectedPosition.x)) return;
    setPosition(selectedId, {
      x: Math.round(clamp(selectedPosition.x + dx, 0, width)),
      y: Math.round(clamp(selectedPosition.y + dy, 0, height)),
    });
  };

  if (loadError) {
    return (
      <div className="camera-plan">
        <InlineAlert>{loadError}</InlineAlert>
      </div>
    );
  }

  if (!zones) {
    return (
      <div className="camera-plan camera-plan--loading">
        <Spinner size="lg" />
        <span>Chargement du plan…</span>
      </div>
    );
  }

  return (
    <div className="camera-plan">
      <header className="camera-plan__head">
        <div className="camera-plan__floors" role="group" aria-label="Étage du plan">
          {floorList.map((item) => (
            <Button
              key={item.id}
              variant={floor === item.id ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setFloor(item.id)}
              aria-pressed={floor === item.id}
            >
              {item.label}
            </Button>
          ))}
        </div>
        <p className="camera-plan__hint">
          Glissez une caméra pour la placer. La poignée au bout de la ligne règle son orientation.
          Les boutons de la barre du bas déplacent la caméra sélectionnée.
        </p>
        <div className="camera-plan__actions">
          <Button variant="ghost" size="sm" onClick={handleReset} disabled={!changedIds.length}>
            <Undo2 size={16} /> Annuler
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleSave}
            disabled={saving || !changedIds.length}
          >
            <Save size={16} /> {saving ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </div>
      </header>

      {saveError && <InlineAlert>{saveError}</InlineAlert>}
      {savedMessage && <p className="camera-plan__saved">{savedMessage}</p>}

      <div className="camera-plan__body">
        <div className="camera-plan__canvas" role="group" aria-label="Plan des caméras">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            className="camera-plan__svg"
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerLeave={endDrag}
            onPointerDown={() => setSelectedId(null)}
          >
            <rect x={0} y={0} width={width} height={height} className="camera-plan__floor" />
            {floorZones.map((zone) => (
              <rect
                key={zone.id}
                x={zone.bbox.x}
                y={zone.bbox.y}
                width={zone.bbox.width}
                height={zone.bbox.height}
                rx={4}
                fill={zone.color}
                className="camera-plan__zone"
              >
                <title>{zone.label}</title>
              </rect>
            ))}

            {placedOnFloor.map((camera) => {
              const position = positions[camera.id];
              const isSelected = camera.id === selectedId;
              return (
                <g
                  key={camera.id}
                  transform={`translate(${position.x} ${position.y})`}
                  className={`camera-plan__cam ${isSelected ? 'is-selected' : ''} camera-plan__cam--${camera.status || 'offline'}`}
                  onPointerDown={(event) => startDrag(event, camera, 'move')}
                >
                  <g transform={`rotate(${position.angle})`}>
                    <path
                      d="M 0 0 L -26 -46 A 53 53 0 0 1 26 -46 Z"
                      className="camera-plan__cone"
                    />
                    <circle r={11} className="camera-plan__dot" />
                  </g>
                  <text y={30} className="camera-plan__name">
                    {camera.name}
                  </text>
                  {isSelected && (
                    <g className="camera-plan__handle">
                      <line x1={0} y1={0} x2={0} y2={-78} />
                      <circle
                        cy={-78}
                        r={9}
                        onPointerDown={(event) => startDrag(event, camera, 'rotate')}
                        aria-label={`Orienter ${camera.name}`}
                      />
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="camera-plan__side">
          <h3 className="camera-plan__side-title">
            <MapPin size={16} /> Caméras
          </h3>
          <ul className="camera-plan__list">
            {cameras.map((camera) => {
              const position = positions[camera.id];
              const isPlaced = Number.isFinite(position?.x);
              return (
                <li key={camera.id}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={`camera-plan__item ${camera.id === selectedId ? 'is-selected' : ''}`}
                    aria-pressed={camera.id === selectedId}
                    onClick={() => {
                      setSelectedId(camera.id);
                      if (isPlaced) setFloor(position.floor);
                    }}
                  >
                    <CameraThumb camera={camera} width={64} height={36} />
                    <span className="camera-plan__item-text">
                      <span className="camera-plan__item-name">{camera.name}</span>
                      <span className="camera-plan__item-meta">
                        {isPlaced
                          ? `${floorList.find((f) => f.id === position.floor)?.label || position.floor} · ${position.angle}°`
                          : 'Hors plan'}
                      </span>
                    </span>
                    <span
                      className={`camera-plan__status camera-plan__status--${camera.status || 'offline'}`}
                      title={camera.status || 'offline'}
                    />
                  </Button>
                </li>
              );
            })}
          </ul>
          {unplaced.length > 0 && (
            <p className="camera-plan__hint">
              {unplaced.length} caméra(s) sans position : sélectionnez-la puis « Placer sur le plan
              ».
            </p>
          )}
        </aside>
      </div>

      {selectedCamera && selectedPosition && (
        <div className="camera-plan__editor">
          <strong>{selectedCamera.name}</strong>
          <label className="camera-plan__field">
            Étage
            <Select
              value={selectedPosition.floor}
              onChange={(event) => {
                setPosition(selectedCamera.id, { floor: event.target.value });
                setFloor(event.target.value);
              }}
              aria-label={`Étage de ${selectedCamera.name}`}
            >
              {floorList.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          </label>
          <Tooltip content="Orienter vers la gauche" position="bottom">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setPosition(selectedCamera.id, {
                  angle: normalizeAngle(selectedPosition.angle - 15),
                })
              }
              aria-label="Tourner de 15 degrés vers la gauche"
            >
              <RotateCw size={16} style={{ transform: 'scaleX(-1)' }} />
            </Button>
          </Tooltip>
          <Tooltip content="Orienter vers la droite" position="bottom">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setPosition(selectedCamera.id, {
                  angle: normalizeAngle(selectedPosition.angle + 15),
                })
              }
              aria-label="Tourner de 15 degrés vers la droite"
            >
              <RotateCw size={16} />
            </Button>
          </Tooltip>
          <span className="camera-plan__angle">{selectedPosition.angle}°</span>
          {Number.isFinite(selectedPosition.x) && (
            <div className="camera-plan__nudge" role="group" aria-label="Déplacer la caméra">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => moveSelected(0, -10)}
                aria-label="Monter la caméra"
              >
                ↑
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => moveSelected(-10, 0)}
                aria-label="Déplacer la caméra à gauche"
              >
                ←
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => moveSelected(10, 0)}
                aria-label="Déplacer la caméra à droite"
              >
                →
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => moveSelected(0, 10)}
                aria-label="Descendre la caméra"
              >
                ↓
              </Button>
            </div>
          )}
          {!Number.isFinite(selectedPosition.x) && (
            <Button variant="secondary" size="sm" onClick={() => placeCamera(selectedCamera)}>
              <Crosshair size={16} /> Placer sur le plan
            </Button>
          )}
          {Number.isFinite(selectedPosition.x) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPosition(selectedCamera.id, { x: null, y: null })}
            >
              Retirer du plan
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

export default CameraPlanEditor;
