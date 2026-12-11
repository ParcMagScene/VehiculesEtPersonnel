// ═══════════════════════════════════════════════════════════════
// VideoCamerasAdmin.jsx — Administration des caméras
// Rendu dans l'onglet Paramètres → Gestion → Caméras vidéo (même fenêtre).
// ═══════════════════════════════════════════════════════════════

import './VideoCamerasAdmin.css';

import { Activity, Map, Plus, RefreshCw, Search, Settings, Video } from 'lucide-react';
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';

import { Button, InlineAlert, Spinner, Tooltip } from '@/design-system';

import { useCameraList } from '../../hooks/useCameraList';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useToast } from '../../hooks/useToast';
import CameraThumb from './CameraThumb';

const CameraSettingsModal = lazy(() => import('./CameraSettingsModal'));
const CameraPlanEditor = lazy(() => import('./CameraPlanEditor'));

const STATUS_LABELS = {
  online: 'En ligne',
  offline: 'Hors ligne',
  error: 'Erreur',
};

const VideoCamerasAdmin = () => {
  const toast = useToast();
  const {
    cameras,
    loading,
    error,
    refresh,
    createCamera,
    updateCamera,
    deleteCamera,
    testCamera,
    testAll,
  } = useCameraList();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [showSettings, setShowSettings] = useState(false);
  const [editingCamera, setEditingCamera] = useState(null);
  const [testingAll, setTestingAll] = useState(false);
  const [query, setQuery] = useState('');
  const [showPlan, setShowPlan] = useState(false);

  const stats = useMemo(
    () => ({
      total: cameras.length,
      actives: cameras.filter((c) => c.enabled).length,
      online: cameras.filter((c) => c.status === 'online').length,
      ptz: cameras.filter((c) => c.ptzSupported).length,
    }),
    [cameras],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cameras;
    return cameras.filter((cam) =>
      [cam.name, cam.brand, cam.model, cam.ip, cam.location, cam.zone]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q)),
    );
  }, [cameras, query]);

  const handleTestAll = useCallback(async () => {
    setTestingAll(true);
    try {
      await testAll();
    } catch (err) {
      toast.error(err?.message ? `Test impossible : ${err.message}` : 'Test impossible.');
    } finally {
      setTestingAll(false);
    }
  }, [testAll, toast]);

  const handleSaveCamera = useCallback(
    async (formData) => {
      if (editingCamera?.id) {
        await updateCamera(editingCamera.id, formData);
      } else {
        await createCamera(formData);
      }
      setEditingCamera(null);
      setShowSettings(false);
    },
    [editingCamera, updateCamera, createCamera],
  );

  const handleDeleteCamera = useCallback(
    (id) => {
      confirm({
        title: 'Supprimer la caméra',
        message: 'Cette caméra sera retirée de la surveillance vidéo.',
        variant: 'danger',
        confirmLabel: 'Supprimer',
        onConfirm: async () => {
          await deleteCamera(id);
          setEditingCamera(null);
          setShowSettings(false);
        },
      });
    },
    [confirm, deleteCamera],
  );

  const openCamera = (cam) => {
    setEditingCamera(cam);
    setShowSettings(true);
  };

  return (
    <div className="cam-admin">
      <header className="cam-admin__head">
        <div className="cam-admin__titles">
          <h3 className="cam-admin__title">
            <Video size={18} /> Caméras
          </h3>
          <p className="cam-admin__sub">
            Ajoutez, testez et configurez les flux RTSP utilisés par le module Vidéo.
          </p>
        </div>
        <div className="cam-admin__chips">
          <span className="cam-admin__chip">{stats.total} caméras</span>
          <span className="cam-admin__chip cam-admin__chip--ok">{stats.online} en ligne</span>
          <span className="cam-admin__chip">{stats.actives} activées</span>
          <span className="cam-admin__chip">{stats.ptz} PTZ</span>
        </div>
        <div className="cam-admin__actions">
          <Tooltip content="Rafraîchir la liste" position="bottom">
            <Button variant="secondary" size="sm" onClick={refresh} aria-label="Rafraîchir">
              <RefreshCw size={16} />
            </Button>
          </Tooltip>
          <Button variant="secondary" size="sm" onClick={handleTestAll} disabled={testingAll}>
            <Activity size={16} />
            {testingAll ? 'Test en cours...' : 'Tester tout'}
          </Button>
          <Button
            variant={showPlan ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setShowPlan((value) => !value)}
            aria-pressed={showPlan}
          >
            <Map size={16} /> {showPlan ? 'Liste des caméras' : 'Plan des caméras'}
          </Button>
          <Button variant="primary" size="sm" onClick={() => openCamera({})}>
            <Plus size={16} /> Ajouter une caméra
          </Button>
        </div>
      </header>

      {!showPlan && (
        <label className="cam-admin__search">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher par nom, IP, marque ou emplacement…"
          />
        </label>
      )}

      {error && <InlineAlert>{error}</InlineAlert>}

      {showPlan ? (
        <Suspense
          fallback={
            <div className="cam-admin__loading">
              <Spinner size="lg" />
            </div>
          }
        >
          <CameraPlanEditor cameras={cameras} onSaved={refresh} />
        </Suspense>
      ) : loading && !cameras.length ? (
        <div className="cam-admin__loading">
          <Spinner size="lg" />
        </div>
      ) : (
        <div className="cam-admin__table-wrap">
          <table className="cam-admin__table">
            <thead>
              <tr>
                <th>Aperçu</th>
                <th>Caméra</th>
                <th>État</th>
                <th>Réseau</th>
                <th>Emplacement</th>
                <th>PTZ</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((cam) => (
                <tr key={cam.id} className={cam.enabled ? '' : 'cam-admin__row--off'}>
                  <td className="cam-admin__thumb-cell">
                    <CameraThumb camera={cam} width={88} height={50} />
                  </td>
                  <td>
                    <div className="cam-admin__name">{cam.name}</div>
                    <div className="cam-admin__muted">
                      {cam.brand}
                      {cam.model ? ` · ${cam.model}` : ''}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`cam-admin__dot ${cam.status === 'online' ? 'cam-admin__dot--online' : 'cam-admin__dot--offline'}`}
                      title={STATUS_LABELS[cam.status] || 'Inconnu'}
                    />{' '}
                    <span className="cam-admin__muted">{STATUS_LABELS[cam.status] || '—'}</span>
                  </td>
                  <td>
                    <span className="cam-admin__ip">
                      {cam.ip}:{cam.rtspPort || 554}
                    </span>
                    <div className="cam-admin__muted">flux {cam.streamProfile || 'main'}</div>
                  </td>
                  <td>
                    {cam.location || '—'}
                    {cam.zone ? <div className="cam-admin__muted">{cam.zone}</div> : null}
                  </td>
                  <td>{cam.ptzSupported ? '✓' : '—'}</td>
                  <td className="cam-admin__actions-cell">
                    <span
                      className={`cam-admin__badge ${cam.enabled ? 'cam-admin__badge--on' : 'cam-admin__badge--off'}`}
                    >
                      {cam.enabled ? 'Activée' : 'Désactivée'}
                    </span>{' '}
                    <Tooltip content="Configurer">
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        aria-label={`Configurer ${cam.name}`}
                        onClick={() => openCamera(cam)}
                      >
                        <Settings size={14} />
                      </Button>
                    </Tooltip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {filtered.length === 0 && (
            <div className="cam-admin__empty">
              <Video size={28} />
              <p>
                {cameras.length === 0
                  ? 'Aucune caméra configurée.'
                  : 'Aucune caméra ne correspond.'}
              </p>
            </div>
          )}
        </div>
      )}

      {showSettings && (
        <Suspense fallback={null}>
          <CameraSettingsModal
            camera={editingCamera}
            onSave={handleSaveCamera}
            onDelete={handleDeleteCamera}
            onTest={testCamera}
            onClose={() => {
              setShowSettings(false);
              setEditingCamera(null);
            }}
          />
        </Suspense>
      )}
      {ConfirmDialogRenderer}
    </div>
  );
};

export default VideoCamerasAdmin;
