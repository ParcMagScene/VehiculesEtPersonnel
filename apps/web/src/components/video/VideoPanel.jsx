// ═══════════════════════════════════════════════════════════════
// VideoPanel.jsx — Module principal de surveillance vidéo
// ═══════════════════════════════════════════════════════════════

import './VideoPanel.css';

import {
  ChevronLeft,
  ChevronRight,
  Film,
  Grid,
  LayoutGrid,
  List,
  Map,
  Maximize2,
  Monitor,
  RefreshCw,
  Repeat,
  ScanEye,
  ScanLine,
  Video,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  Button,
  Divider,
  InlineAlert,
  LoadingOverlay,
  SegmentedControl,
  Table,
  Toolbar,
  ToolbarGroup,
  Tooltip,
} from '@/design-system';

import { useAuth } from '../../contexts/AuthContext';
import { useCameraList } from '../../hooks/useCameraList';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useProxyStatus } from '../../hooks/useProxyStatus';
import { usePTZ } from '../../hooks/usePTZ';
import { useToast } from '../../hooks/useToast';
import ArchiveWatchBanner from './ArchiveWatchBanner';
import CameraGrid from './CameraGrid';
import CameraPlanView from './CameraPlanView';
import CameraPTZControls from './CameraPTZControls';
import CameraStatus from './CameraStatus';
import LiveEventsPanel from './LiveEventsPanel';
import PlateAlertsBanner from './PlateAlertsBanner';
import PlatesPanel from './PlatesPanel';
import PlaybackPanel from './PlaybackPanel';
import PresetPanel from './PresetPanel';

// Grille limitée à 4 flux simultanés : le NVR ne tient pas plus de flux.
const GRID_LAYOUTS = [
  { id: 1, label: '1', cols: 1 },
  { id: 4, label: '4', cols: 2 },
];

const VideoPanel = () => {
  const toast = useToast();
  const { currentUser } = useAuth();
  const { cameras, loading, error, refresh } = useCameraList();
  const [viewMode, setViewMode] = useState('grid'); // grid | list | admin
  const [selectedCamera, setSelectedCamera] = useState(null);
  const [playbackCameraId, setPlaybackCameraId] = useState(null);

  // État grille (remonté de CameraGrid)
  const [gridSize, setGridSize] = useState(4);
  const [gridPage, setGridPage] = useState(0);
  const [isRotating, setIsRotating] = useState(false);
  const { ConfirmDialogRenderer } = useConfirmDialog();
  const rotateTimer = useRef(null);
  const detachedPresetWindowRef = useRef(null);

  // PTZ clavier
  const { startMove, stopMove, moving } = usePTZ(selectedCamera);
  const activeKeys = useRef(new Set());

  // État du proxy : relu au montage, toutes les 30 s, et après une erreur de flux.
  const { proxyAvailable, refresh: refreshProxy } = useProxyStatus();

  const enabledCameras = cameras.filter((c) => c.enabled);

  const totalPages = Math.ceil(enabledCameras.length / gridSize);

  useEffect(() => {
    if (!selectedCamera) return;
    const isStillEnabled = cameras.some((cam) => cam.id === selectedCamera.id && cam.enabled);
    if (!isStillEnabled) {
      setSelectedCamera(null);
    }
  }, [cameras, selectedCamera]);

  // Reset page si hors limites
  useEffect(() => {
    if (gridPage >= totalPages && totalPages > 0) setGridPage(totalPages - 1);
  }, [gridPage, totalPages]);

  // Rotation automatique des pages
  useEffect(() => {
    if (isRotating && totalPages > 1) {
      rotateTimer.current = setInterval(() => {
        setGridPage((prev) => (prev + 1) % totalPages);
      }, 15000);
    }
    return () => clearInterval(rotateTimer.current);
  }, [isRotating, totalPages]);

  // Contrôle PTZ au clavier
  useEffect(() => {
    if (!selectedCamera?.ptzSupported) return;
    const KEY_MAP = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      '+': 'zoomin',
      '=': 'zoomin',
      '-': 'zoomout',
    };
    const onKeyDown = (e) => {
      const cmd = KEY_MAP[e.key];
      if (!cmd || activeKeys.current.has(e.key)) return;
      if (
        e.target.tagName === 'INPUT' ||
        e.target.tagName === 'TEXTAREA' ||
        e.target.tagName === 'SELECT'
      )
        return;
      e.preventDefault();
      activeKeys.current.add(e.key);
      startMove(cmd);
    };
    const onKeyUp = (e) => {
      const cmd = KEY_MAP[e.key];
      if (!cmd) return;
      activeKeys.current.delete(e.key);
      if (activeKeys.current.size === 0) stopMove();
    };
    // On arrete la camera des que le clavier ou l onglet perd le focus :
    // sinon la camera continue de tourner sans fin.
    const stopAll = () => {
      const hadKeys = activeKeys.current.size > 0;
      activeKeys.current.clear();
      if (hadKeys) stopMove();
    };
    const onVisibility = () => {
      if (document.hidden) stopAll();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', stopAll);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', stopAll);
      document.removeEventListener('visibilitychange', onVisibility);
      stopAll();
    };
  }, [selectedCamera, startMove, stopMove]);

  const handleSelectCamera = useCallback((cam) => {
    setSelectedCamera((prev) => (prev?.id === cam.id ? null : cam));
  }, []);

  const handlePlayback = useCallback((cam) => {
    setPlaybackCameraId(String(cam.id));
    setViewMode('playback');
  }, []);

  const handleDetachPreset = useCallback(
    (presetId) => {
      const normalizedPresetId = Number(presetId);
      if (!Number.isInteger(normalizedPresetId) || normalizedPresetId <= 0) {
        toast.error('Aucun preset actif a detacher.');
        return;
      }

      const url = `${window.location.origin}${window.location.pathname}?detached-preset=${normalizedPresetId}`;

      if (detachedPresetWindowRef.current && !detachedPresetWindowRef.current.closed) {
        try {
          detachedPresetWindowRef.current.location.href = url;
          detachedPresetWindowRef.current.focus();
          return;
        } catch {
          // Ignore cross-window access failures and open a new popup instead.
        }
      }

      detachedPresetWindowRef.current = window.open(
        url,
        'video-preset-detached',
        'width=960,height=720,menubar=no,toolbar=no,location=no,status=no',
      );

      if (!detachedPresetWindowRef.current) {
        toast.error(
          'Popup bloquee. Autorisez les popups pour ouvrir le preset dans une fenetre detachee.',
        );
        return;
      }

      detachedPresetWindowRef.current.focus();
    },
    [toast],
  );

  if (loading) {
    return (
      <div className="video-panel">
        <LoadingOverlay label="Chargement du module vidéo..." />
      </div>
    );
  }

  return (
    <div className="video-panel">
      {/* Toolbar unifiée */}
      <Toolbar label="Navigation de la vidéosurveillance">
        <ToolbarGroup className="video-panel__title">
          <Video size={20} />
          <h2>Surveillance Vidéo</h2>
          <span className="video-panel__count">
            {enabledCameras.length} caméra{enabledCameras.length !== 1 ? 's' : ''}
          </span>
        </ToolbarGroup>
        <ToolbarGroup align="end" wrap>
          {/* Vues */}
          <SegmentedControl
            label="Vue de la vidéosurveillance"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'grid', icon: Grid, title: 'Vue grille', 'aria-label': 'Vue grille' },
              { value: 'list', icon: List, title: 'Vue liste', 'aria-label': 'Vue liste' },
              {
                value: 'playback',
                icon: Film,
                title: 'Enregistrements',
                'aria-label': 'Enregistrements',
              },
              {
                value: 'live',
                icon: ScanEye,
                title: 'Détections du direct',
                'aria-label': 'Détections du direct',
              },
              {
                value: 'plates',
                icon: ScanLine,
                title: 'Plaques lues',
                'aria-label': 'Plaques lues',
              },
              {
                value: 'preset',
                icon: Monitor,
                title: 'Presets multi-caméras',
                'aria-label': 'Presets multi-caméras',
              },
              {
                value: 'plan',
                icon: Map,
                title: 'Plan des caméras',
                'aria-label': 'Plan des caméras',
              },
            ]}
          />

          {/* Layout grille (visible en mode grille) */}
          {viewMode === 'grid' && enabledCameras.length > 0 && (
            <>
              <Divider orientation="vertical" />
              <SegmentedControl
                label="Grille d'affichage des caméras"
                value={gridSize}
                onChange={(size) => {
                  setGridSize(size);
                  setGridPage(0);
                }}
                options={GRID_LAYOUTS.map((l) => ({
                  value: l.id,
                  label: l.label,
                  icon: l.label === '1' ? Maximize2 : LayoutGrid,
                  title: `Grille ${l.label} caméras`,
                }))}
              />

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="video-panel__page-controls">
                  <Tooltip content="Page précédente" position="bottom">
                    <Button
                      variant="ghost"
                      onClick={() => setGridPage((p) => Math.max(0, p - 1))}
                      disabled={gridPage === 0}
                      aria-label="Page précédente"
                    >
                      <ChevronLeft size={16} />
                    </Button>
                  </Tooltip>
                  <span className="video-panel__page-info">
                    {gridPage + 1}/{totalPages}
                  </span>
                  <Tooltip content="Page suivante" position="bottom">
                    <Button
                      variant="ghost"
                      onClick={() => setGridPage((p) => Math.min(totalPages - 1, p + 1))}
                      disabled={gridPage >= totalPages - 1}
                      aria-label="Page suivante"
                    >
                      <ChevronRight size={16} />
                    </Button>
                  </Tooltip>
                </div>
              )}

              {/* Rotation auto */}
              {totalPages > 1 && (
                <Tooltip
                  content={isRotating ? 'Arrêter la rotation' : 'Rotation automatique'}
                  position="bottom"
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    className={isRotating ? 'active' : ''}
                    onClick={() => setIsRotating((v) => !v)}
                    aria-label={
                      isRotating ? 'Arrêter la rotation automatique' : 'Rotation automatique'
                    }
                  >
                    <Repeat size={16} />
                  </Button>
                </Tooltip>
              )}
            </>
          )}

          <Divider orientation="vertical" />

          <Tooltip content="Rafraîchir" position="bottom">
            <Button
              variant="secondary"
              size="sm"
              onClick={refresh}
              aria-label="Rafraîchir les caméras"
            >
              <RefreshCw size={16} />
            </Button>
          </Tooltip>
        </ToolbarGroup>
      </Toolbar>

      {/* Surveillance des chemins d'archive : montre un chemin arrêté. */}
      {currentUser?.isAdmin && <ArchiveWatchBanner />}

      {/* Plaques suivies vues : visible sans lire les journaux. */}
      {currentUser?.isAdmin && <PlateAlertsBanner onOpen={() => setViewMode('plates')} />}

      {/* Indicateur PTZ clavier */}
      {selectedCamera?.ptzSupported && (
        <div className="video-panel__ptz-indicator">
          🎮 PTZ clavier actif — <strong>{selectedCamera.name}</strong>
          {moving && <span className="video-panel__ptz-moving">● En mouvement</span>}
        </div>
      )}

      {error && <InlineAlert>{error}</InlineAlert>}

      {/* Contenu principal */}
      {viewMode === 'grid' && (
        <div className="video-panel__content">
          {enabledCameras.length === 0 ? (
            <div className="video-panel__empty">
              <Video size={48} style={{ opacity: 0.3 }} />
              <p>Aucune caméra configurée</p>
              <p className="video-panel__empty-hint">
                Ajoutez une caméra depuis Paramètres → Gestion → Caméras vidéo.
              </p>
            </div>
          ) : (
            <>
              <CameraGrid
                cameras={cameras}
                proxyAvailable={proxyAvailable}
                gridSize={gridSize}
                page={gridPage}
                onSelectCamera={handleSelectCamera}
                selectedCameraId={selectedCamera?.id}
                onPlayback={handlePlayback}
                onStreamError={refreshProxy}
              />
              {selectedCamera?.ptzSupported && (
                <div className="video-panel__ptz-sidebar">
                  <CameraPTZControls camera={selectedCamera} />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {viewMode === 'playback' && (
        <PlaybackPanel cameras={cameras} initialCameraId={playbackCameraId} />
      )}

      {viewMode === 'live' && (
        <div className="video-panel__content">
          <LiveEventsPanel />
        </div>
      )}

      {viewMode === 'plates' && (
        <div className="video-panel__content">
          <PlatesPanel />
        </div>
      )}

      {viewMode === 'preset' && (
        <div className="video-panel__content">
          <PresetPanel
            cameras={cameras}
            proxyAvailable={proxyAvailable}
            onDetach={handleDetachPreset}
          />
        </div>
      )}

      {viewMode === 'plan' && <CameraPlanView cameras={cameras} proxyAvailable={proxyAvailable} />}

      {viewMode === 'list' && (
        <div className="video-panel__list">
          <Table className="video-panel__table">
            <thead>
              <tr>
                <th>Statut</th>
                <th>Nom</th>
                <th>Marque</th>
                <th>IP</th>
                <th>Emplacement</th>
                <th>PTZ</th>
                <th>Dernière vue</th>
              </tr>
            </thead>
            <tbody>
              {cameras.map((cam) => (
                <tr key={cam.id} className={cam.enabled ? '' : 'disabled-row'}>
                  <td>
                    <CameraStatus camera={cam} />
                  </td>
                  <td>{cam.name}</td>
                  <td>{cam.brand}</td>
                  <td>
                    <code>{cam.ip}</code>
                  </td>
                  <td>{cam.location || '—'}</td>
                  <td>{cam.ptzSupported ? '✓' : '—'}</td>
                  <td>{cam.lastSeen ? new Date(cam.lastSeen).toLocaleString('fr-FR') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      {ConfirmDialogRenderer}
    </div>
  );
};

export default VideoPanel;
