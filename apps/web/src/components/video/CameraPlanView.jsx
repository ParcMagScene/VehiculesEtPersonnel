// ═══════════════════════════════════════════════════════════════
// CameraPlanView.jsx — Plan du dépôt (lecture seule) + aperçu caméra
// ═══════════════════════════════════════════════════════════════
// Le placement des caméras se fait dans Paramètres → Caméras vidéo.
// Ici on affiche le plan, on sélectionne une caméra et on la regarde
// dans le panneau de droite.

import './CameraPlanView.css';

import { MapPin } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Button, InlineAlert, Spinner } from '@/design-system';

import api from '../../utils/api';
import { CAMERA_UNREACHABLE, isCameraUnreachable } from '../../utils/cameraStatus';
import CameraPlayerWebRTC from './CameraPlayerWebRTC';
import CameraStatus from './CameraStatus';
import CameraThumb from './CameraThumb';

const DEPOT_ID = 1;
const DEFAULT_WIDTH = 900;
const DEFAULT_HEIGHT = 1000;
const FLOORS = [
  { id: 'RDC', label: 'Rez-de-chaussée' },
  { id: 'MEZZ', label: 'Mezzanine' },
];

const normalizeAngle = (angle) => ((Math.round(angle) % 360) + 360) % 360;

const positionOf = (camera) => ({
  x: Number.isFinite(camera?.planX) ? camera.planX : null,
  y: Number.isFinite(camera?.planY) ? camera.planY : null,
  angle: normalizeAngle(Number(camera?.planAngle) || 0),
  floor: camera?.planFloor || 'RDC',
});

const CameraPlanView = ({ cameras = [], proxyAvailable = true }) => {
  const [zones, setZones] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [floor, setFloor] = useState('RDC');
  const [selectedId, setSelectedId] = useState(null);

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

  const positions = useMemo(
    () => Object.fromEntries(cameras.map((camera) => [camera.id, positionOf(camera)])),
    [cameras],
  );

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

  const selectCamera = (camera) => {
    setSelectedId(camera.id);
    const position = positions[camera.id];
    if (position && Number.isFinite(position.x)) setFloor(position.floor);
  };

  const unplaced = useMemo(
    () => cameras.filter((camera) => !Number.isFinite(positions[camera.id]?.x)),
    [cameras, positions],
  );

  // Un plan indisponible ne doit pas cacher les caméras : on dessine le plan
  // par défaut, avec le message d'erreur au-dessus.
  if (!zones && !loadError) {
    return (
      <div className="camera-plan camera-plan--loading">
        <Spinner size="lg" />
        <span>Chargement du plan…</span>
      </div>
    );
  }

  return (
    <div className="camera-plan camera-plan--viewer">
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
          Sélectionnez une caméra sur le plan pour la regarder à droite.
        </p>
      </header>

      {loadError && <InlineAlert>{loadError}</InlineAlert>}
      <p className="camera-plan__count" role="status">
        {placedOnFloor.length} caméra{placedOnFloor.length !== 1 ? 's' : ''} placée
        {placedOnFloor.length !== 1 ? 's' : ''} sur cet étage
        {unplaced.length > 0 ? ` · ${unplaced.length} sans position dans les paramètres` : ''}
      </p>

      <div className="camera-plan__body">
        <div className="camera-plan__canvas" role="group" aria-label="Plan des caméras">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="camera-plan__svg"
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
                  className={`camera-plan__cam camera-plan__cam--clickable ${isSelected ? 'is-selected' : ''} camera-plan__cam--${camera.status || 'offline'}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Regarder ${camera.name}`}
                  aria-pressed={isSelected}
                  onClick={(event) => {
                    event.stopPropagation();
                    selectCamera(camera);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      selectCamera(camera);
                    }
                  }}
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
                  {isCameraUnreachable(camera) && (
                    <text y={52} className="camera-plan__warn">
                      {CAMERA_UNREACHABLE}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="camera-plan__side camera-plan__side--viewer">
          <h3 className="camera-plan__side-title">
            <MapPin size={16} /> {selectedCamera ? selectedCamera.name : 'Caméras'}
          </h3>

          {selectedCamera ? (
            <>
              <div className="camera-plan__player">
                <CameraPlayerWebRTC
                  key={selectedCamera.id}
                  camera={selectedCamera}
                  autoConnect={proxyAvailable}
                />
              </div>
              <p className="camera-plan__item-meta">
                {selectedPosition && Number.isFinite(selectedPosition.x)
                  ? `${floorList.find((f) => f.id === selectedPosition.floor)?.label || selectedPosition.floor} · ${selectedPosition.angle}°`
                  : 'Hors plan'}
              </p>
            </>
          ) : (
            <p className="camera-plan__hint">
              Sélectionnez une caméra sur le plan ou dans la liste ci-dessous.
            </p>
          )}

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
                    onClick={() => selectCamera(camera)}
                  >
                    <CameraThumb camera={camera} width={64} height={36} />
                    <span className="camera-plan__item-text">
                      <span className="camera-plan__item-name">{camera.name}</span>
                      <span className="camera-plan__item-meta">
                        {isPlaced
                          ? `${floorList.find((f) => f.id === position.floor)?.label || position.floor} · ${position.angle}°`
                          : 'Hors plan'}
                        {camera.location ? ` · ${camera.location}` : ''}
                      </span>
                    </span>
                    <CameraStatus camera={camera} />
                  </Button>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
};

export default CameraPlanView;
