// ═══════════════════════════════════════════════════════════════
// PlaybackCameraPicker.jsx — Choix de la caméra pour la relecture
// ═══════════════════════════════════════════════════════════════
// Trois modes : liste avec miniatures, mosaïque, plan du dépôt.
// Le choix pilote la recherche des enregistrements du panneau de relecture.

import { ChevronDown, ChevronUp, LayoutGrid, List, Map } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';
import CameraThumb from './CameraThumb';

const DEPOT_ID = 1;
const DEFAULT_WIDTH = 900;
const DEFAULT_HEIGHT = 1000;
const FLOORS = [
  { id: 'RDC', label: 'Rez-de-chaussée' },
  { id: 'MEZZ', label: 'Mezzanine' },
];

const MODES = [
  { id: 'list', label: 'Liste', icon: List },
  { id: 'grid', label: 'Mosaïque', icon: LayoutGrid },
  { id: 'plan', label: 'Plan', icon: Map },
];

const STATUS_LABELS = { online: 'En ligne', offline: 'Hors ligne', error: 'Erreur' };

const positionOf = (camera) => ({
  x: Number.isFinite(camera?.planX) ? camera.planX : null,
  y: Number.isFinite(camera?.planY) ? camera.planY : null,
  floor: camera?.planFloor || 'RDC',
});

const PlaybackCameraPicker = ({ cameras = [], selectedId = null, onSelect }) => {
  const [mode, setMode] = useState('list');
  // Replié, le sélecteur laisse la place au lecteur.
  const [open, setOpen] = useState(true);
  const [zones, setZones] = useState(null);
  const [zonesError, setZonesError] = useState(null);
  const [floor, setFloor] = useState('RDC');

  // Le plan n'est chargé qu'au premier affichage du mode « Plan ».
  useEffect(() => {
    if (mode !== 'plan' || zones || zonesError) return undefined;
    let cancelled = false;
    api
      .getEquipmentDepotZones(DEPOT_ID)
      .then((data) => {
        if (!cancelled) setZones(data);
      })
      .catch((error) => {
        if (!cancelled) setZonesError(error?.message || 'Plan indisponible');
      });
    return () => {
      cancelled = true;
    };
  }, [mode, zones, zonesError]);

  const positions = useMemo(
    () => Object.fromEntries(cameras.map((camera) => [camera.id, positionOf(camera)])),
    [cameras],
  );

  // Un clic sur une caméra garde le mode courant : on peut enchaîner.
  const choose = (camera) => {
    onSelect?.(camera.id);
    const position = positions[camera.id];
    if (position && Number.isFinite(position.x)) setFloor(position.floor);
  };

  const width = zones?.svgWidth || DEFAULT_WIDTH;
  const height = zones?.svgHeight || DEFAULT_HEIGHT;
  const floorList = zones?.floors?.length ? zones.floors : FLOORS;
  const floorZones = useMemo(
    () => (zones?.zones || []).filter((zone) => zone.floor === floor),
    [zones, floor],
  );
  const placed = cameras.filter((camera) => {
    const position = positions[camera.id];
    return position && position.floor === floor && Number.isFinite(position.x);
  });
  // Caméras de l'étage sans position sur le plan : elles restent choisissables
  // dans la liste sous le plan.
  const unplaced = cameras.filter((camera) => {
    const position = positions[camera.id];
    return position && position.floor === floor && !Number.isFinite(position.x);
  });

  const selectedName = cameras.find((camera) => camera.id === selectedId)?.name;

  return (
    <section
      className={`playback-picker ${open ? '' : 'playback-picker--collapsed'}`}
      aria-label="Choix de la caméra"
    >
      <header className="playback-picker__head">
        <Button
          variant="ghost"
          size="sm"
          className="playback-picker__toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          <span className="playback-picker__title">Caméra</span>
          <span className="playback-picker__current">{selectedName || 'Aucune sélectionnée'}</span>
        </Button>
        {open && (
          <div className="playback-picker__modes" role="group" aria-label="Mode de choix">
            {MODES.map(({ id, label, icon: Icon }) => (
              <Button
                key={id}
                variant={mode === id ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
              >
                <Icon size={15} /> {label}
              </Button>
            ))}
          </div>
        )}
      </header>

      {open && mode === 'list' && (
        <ul className="playback-picker__list">
          {cameras.map((camera) => (
            <li key={camera.id}>
              <Button
                variant="ghost"
                size="sm"
                className={`playback-picker__item ${camera.id === selectedId ? 'is-selected' : ''}`}
                aria-pressed={camera.id === selectedId}
                onClick={() => choose(camera)}
              >
                <CameraThumb camera={camera} width={64} height={36} />
                <span className="playback-picker__item-text">
                  <span className="playback-picker__item-name">{camera.name}</span>
                  <span className="playback-picker__item-meta">
                    {STATUS_LABELS[camera.status] || 'Inconnu'}
                  </span>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}

      {open && mode === 'grid' && (
        <div className="playback-picker__grid">
          {cameras.map((camera) => (
            <div
              key={camera.id}
              role="button"
              tabIndex={0}
              className={`playback-picker__tile ${camera.id === selectedId ? 'is-selected' : ''}`}
              aria-pressed={camera.id === selectedId}
              aria-label={`Caméra ${camera.name}`}
              onClick={() => choose(camera)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  choose(camera);
                }
              }}
            >
              <span className="playback-picker__tile-thumb">
                <CameraThumb camera={camera} width="100%" height="100%" />
              </span>
              <span className="playback-picker__tile-name">{camera.name}</span>
            </div>
          ))}
        </div>
      )}

      {open && mode === 'plan' && (
        <div className="playback-picker__plan">
          {zonesError && <p className="playback-picker__hint">{zonesError}</p>}
          {!zonesError && !zones && <p className="playback-picker__hint">Chargement du plan…</p>}
          {zones && (
            <>
              <div className="playback-picker__floors" role="group" aria-label="Étage du plan">
                {floorList.map((item) => (
                  <Button
                    key={item.id}
                    variant={floor === item.id ? 'primary' : 'secondary'}
                    size="sm"
                    aria-pressed={floor === item.id}
                    onClick={() => setFloor(item.id)}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="playback-picker__svg"
                role="group"
                aria-label="Plan des caméras"
              >
                <rect
                  x={0}
                  y={0}
                  width={width}
                  height={height}
                  className="playback-picker__floor"
                />
                {floorZones.map((zone) => (
                  <rect
                    key={zone.id}
                    x={zone.bbox.x}
                    y={zone.bbox.y}
                    width={zone.bbox.width}
                    height={zone.bbox.height}
                    rx={4}
                    fill={zone.color}
                    className="playback-picker__zone"
                  >
                    <title>{zone.label}</title>
                  </rect>
                ))}
                {placed.map((camera) => {
                  const position = positions[camera.id];
                  return (
                    <g
                      key={camera.id}
                      transform={`translate(${position.x} ${position.y})`}
                      className={`playback-picker__cam ${camera.id === selectedId ? 'is-selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Caméra ${camera.name}`}
                      onClick={() => choose(camera)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          choose(camera);
                        }
                      }}
                    >
                      <circle r={16} className="playback-picker__hit" />
                      <circle r={10} className="playback-picker__dot" />
                      <text y={30} className="playback-picker__name">
                        {camera.name}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {placed.length === 0 && unplaced.length === 0 && (
                <p className="playback-picker__hint">Aucune caméra sur cet étage.</p>
              )}
              {unplaced.length > 0 && (
                <div className="playback-picker__unplaced">
                  <span className="playback-picker__hint">
                    Non placées sur cet étage ({unplaced.length}) :
                  </span>
                  <div className="playback-picker__unplaced-list">
                    {unplaced.map((camera) => (
                      <Button
                        key={camera.id}
                        variant="ghost"
                        size="sm"
                        className={`playback-picker__item ${camera.id === selectedId ? 'is-selected' : ''}`}
                        aria-pressed={camera.id === selectedId}
                        onClick={() => choose(camera)}
                      >
                        <CameraThumb camera={camera} width={48} height={27} />
                        <span className="playback-picker__item-text">
                          <span className="playback-picker__item-name">{camera.name}</span>
                          <span className="playback-picker__item-meta">Hors plan</span>
                        </span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};

export default PlaybackCameraPicker;
