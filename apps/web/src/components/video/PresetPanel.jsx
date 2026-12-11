// ═══════════════════════════════════════════════════════════════
// PresetPanel.jsx — Vue preset multi-caméras (2-8 caméras)
// ═══════════════════════════════════════════════════════════════

import { Camera, Edit2, ExternalLink, Plus, Save, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Input, Select, Tooltip } from '@/design-system';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import CameraPlayerWebRTC from './CameraPlayerWebRTC';
import { normalizePresetSize, PRESET_SIZES, presetColumns, presetSlots } from './presetLayout';

// La vignette porte la date de derniere image : le navigateur ne garde pas
// une capture perimee en cache.
const snapshotVersion = (camera) =>
  camera?.lastSeen ? `?v=${encodeURIComponent(camera.lastSeen)}` : '';

const CameraThumbnail = ({ camera, className = '', onDragStart }) => (
  <div
    className={`preset-panel__thumb ${className}`}
    draggable={Boolean(onDragStart)}
    onDragStart={onDragStart}
    title={camera.name}
  >
    <span className="preset-panel__thumb-fallback">
      <Camera size={18} />
    </span>
    <img
      src={`${api.getSnapshotUrl(camera.id)}${snapshotVersion(camera)}`}
      alt=""
      loading="lazy"
      draggable={false}
      onError={(e) => {
        e.currentTarget.style.visibility = 'hidden';
      }}
    />
    <span className="preset-panel__thumb-name">{camera.name}</span>
  </div>
);

const PresetPanel = ({ cameras = [], proxyAvailable = false, onDetach }) => {
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [presets, setPresets] = useState([]);
  const [activePresetId, setActivePresetId] = useState(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editSize, setEditSize] = useState(4);
  const [editSlots, setEditSlots] = useState([]);
  const [draggingCameraId, setDraggingCameraId] = useState(null);
  const [dragOverSlot, setDragOverSlot] = useState(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const isMountedRef = useRef(true);

  const enabledCameras = cameras.filter((c) => c.enabled);

  // Charger les presets
  const loadPresets = useCallback(async () => {
    try {
      const data = await api.getVideoPresets();
      if (!isMountedRef.current) return;

      setPresets(data);
      setActivePresetId((currentId) => {
        if (data.length === 0) return null;
        const hasCurrent = data.some((preset) => preset.id === currentId);
        return hasCurrent ? currentId : data[0].id;
      });
    } catch (err) {
      console.error('Erreur chargement presets:', err);
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    loadPresets();
    return () => {
      isMountedRef.current = false;
    };
  }, [loadPresets]);

  // Synchronisation cross-vues (fenêtre détachée ↔ panneau principal)
  useRefreshSubscription('video-presets', loadPresets);

  const activePreset = presets.find((p) => p.id === activePresetId);
  const activeCameraIds = Array.isArray(activePreset?.cameraIds) ? activePreset.cameraIds : [];
  const activeSize = activePreset
    ? normalizePresetSize(activePreset.size, activeCameraIds.length)
    : 4;
  const activeSlots = activePreset ? presetSlots(activeCameraIds, activeSize) : [];
  const cols = presetColumns(activeSize);
  const selectedCount = editSlots.filter(Boolean).length;

  // Créer / mettre à jour un preset
  const handleSave = useCallback(async () => {
    const cameraIds = Array.isArray(editSlots) ? editSlots.filter(Boolean) : [];
    if (!editName.trim() || cameraIds.length < 2 || cameraIds.length > editSize) return;
    if (saving) return;
    setSaving(true);
    try {
      if (creating) {
        const created = await api.createVideoPreset({
          name: editName,
          cameraIds,
          size: editSize,
        });
        setActivePresetId(created.id);
      } else {
        await api.updateVideoPreset(activePresetId, {
          name: editName,
          cameraIds,
          size: editSize,
        });
      }
      await loadPresets();
      refreshBus.publish('video-presets');
      setEditing(false);
      setCreating(false);
      toast.success(creating ? 'Preset créé' : 'Preset mis à jour');
    } catch (err) {
      console.error('Erreur sauvegarde preset:', err);
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      if (isMountedRef.current) setSaving(false);
    }
  }, [editName, editSlots, editSize, creating, activePresetId, loadPresets, toast, saving]);

  const handleDelete = useCallback(() => {
    if (!activePresetId) return;
    confirm({
      title: 'Supprimer le preset',
      message: 'Supprimer ce preset vidéo ?',
      variant: 'danger',
      confirmLabel: 'Supprimer',
      onConfirm: async () => {
        try {
          await api.deleteVideoPreset(activePresetId);
          setActivePresetId(null);
          await loadPresets();
          refreshBus.publish('video-presets');
          toast.success('Preset supprimé');
        } catch (err) {
          console.error('Erreur suppression preset:', err);
          toast.error('Erreur lors de la suppression');
        }
      },
    });
  }, [activePresetId, loadPresets, confirm, toast]);

  const startCreate = () => {
    const defaultSize = Math.max(2, Math.min(4, enabledCameras.length || 4));
    setEditName('');
    setEditSize(defaultSize);
    setEditSlots(Array.from({ length: defaultSize }, () => null));
    setDraggingCameraId(null);
    setDragOverSlot(null);
    setCreating(true);
    setEditing(true);
  };

  const startEdit = () => {
    if (!activePreset) return;
    const cameraIds = Array.isArray(activePreset.cameraIds) ? activePreset.cameraIds : [];
    const size = normalizePresetSize(activePreset.size, cameraIds.length);
    setEditName(activePreset.name);
    setEditSize(size);
    setEditSlots(presetSlots(cameraIds, size));
    setDraggingCameraId(null);
    setDragOverSlot(null);
    setCreating(false);
    setEditing(true);
  };

  const handleSizeChange = (nextSize) => {
    setEditSize(nextSize);
    setEditSlots((prev) => Array.from({ length: nextSize }, (_, index) => prev[index] ?? null));
  };

  const assignCameraToSlot = (cameraId, slotIndex) => {
    if (!cameraId) return;
    setEditSlots((prev) => {
      const next = [...prev];
      const previousIndex = next.indexOf(cameraId);
      // Réorganisation : échange les deux emplacements au lieu d'écraser
      // la caméra déjà présente dans l'emplacement cible.
      const displaced = next[slotIndex] ?? null;
      if (previousIndex >= 0) next[previousIndex] = displaced;
      next[slotIndex] = cameraId;
      return next;
    });
  };

  const removeCameraFromSlot = (slotIndex) => {
    setEditSlots((prev) => prev.map((id, index) => (index === slotIndex ? null : id)));
  };

  const handleCameraClick = (cameraId) => {
    const existingIndex = editSlots.indexOf(cameraId);
    if (existingIndex >= 0) {
      removeCameraFromSlot(existingIndex);
      return;
    }
    const emptyIndex = editSlots.findIndex((id) => !id);
    if (emptyIndex < 0) {
      toast.warning('Le preset est complet. Retirez une caméra ou agrandissez-le.');
      return;
    }
    assignCameraToSlot(cameraId, emptyIndex);
  };

  const handleDragStart = (event, cameraId) => {
    event.dataTransfer.setData('text/plain', String(cameraId));
    event.dataTransfer.effectAllowed = 'move';
    setDraggingCameraId(cameraId);
  };

  const handleDropOnSlot = (event, slotIndex) => {
    event.preventDefault();
    const droppedId = Number.parseInt(event.dataTransfer.getData('text/plain'), 10);
    assignCameraToSlot(Number.isInteger(droppedId) ? droppedId : draggingCameraId, slotIndex);
    setDraggingCameraId(null);
    setDragOverSlot(null);
  };

  // Mode édition
  if (editing) {
    return (
      <div className="preset-panel">
        <div className="preset-panel__editor">
          <div className="preset-panel__editor-header">
            <h3>{creating ? 'Nouveau preset' : 'Modifier le preset'}</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setCreating(false);
              }}
              aria-label="Fermer l’édition du preset"
            >
              <X size={16} />
            </Button>
          </div>

          <div className="preset-panel__editor-name">
            <label>Nom</label>
            <Input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Ex: Entrée principale"
              maxLength={50}
              autoFocus
            />
          </div>

          <div className="preset-panel__editor-size">
            <label>Taille du preset</label>
            <div className="preset-panel__size-options" role="group" aria-label="Taille du preset">
              {PRESET_SIZES.map((size) => (
                <Button
                  key={size}
                  variant={editSize === size ? 'primary' : 'secondary'}
                  size="sm"
                  className={`preset-panel__size-btn ${editSize === size ? 'active' : ''}`}
                  onClick={() => handleSizeChange(size)}
                >
                  {size} caméras
                </Button>
              ))}
            </div>
          </div>

          <div className="preset-panel__editor-mosaic">
            <div className="preset-panel__editor-column">
              <label>Miniatures disponibles</label>
              <p className="preset-panel__editor-hint">
                Glissez une miniature dans un emplacement, ou cliquez-la pour l’ajouter.
              </p>
              <div className="preset-panel__source-grid">
                {enabledCameras.map((cam) => {
                  const selected = editSlots.includes(cam.id);
                  return (
                    <div
                      key={cam.id}
                      className={`preset-panel__source-card ${selected ? 'selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleCameraClick(cam.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleCameraClick(cam.id);
                        }
                      }}
                    >
                      <CameraThumbnail
                        camera={cam}
                        onDragStart={(e) => handleDragStart(e, cam.id)}
                      />
                    </div>
                  );
                })}
                {enabledCameras.length === 0 && (
                  <div className="preset-panel__editor-empty">Aucune caméra activée</div>
                )}
              </div>
            </div>

            <div className="preset-panel__editor-column">
              <label>
                Preset ({selectedCount}/{editSize})
              </label>
              <p className="preset-panel__editor-hint">
                Les emplacements vides resteront visibles dans la mosaïque.
              </p>
              <div
                className="preset-panel__slot-grid"
                style={{ gridTemplateColumns: `repeat(${presetColumns(editSize)}, 1fr)` }}
              >
                {editSlots.map((cameraId, index) => {
                  const camera = enabledCameras.find((cam) => cam.id === cameraId);
                  const isOver = dragOverSlot === index;
                  return (
                    <div
                      key={`slot-${index}`}
                      className={`preset-panel__slot ${isOver ? 'drag-over' : ''}`}
                      onDragOver={(event) => {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        if (dragOverSlot !== index) setDragOverSlot(index);
                      }}
                      onDragLeave={() => {
                        if (dragOverSlot === index) setDragOverSlot(null);
                      }}
                      onDrop={(event) => handleDropOnSlot(event, index)}
                    >
                      {camera ? (
                        <>
                          <CameraThumbnail
                            camera={camera}
                            className="preset-panel__thumb--slot"
                            onDragStart={(e) => handleDragStart(e, camera.id)}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            className="preset-panel__slot-remove"
                            aria-label={`Retirer ${camera.name}`}
                            onClick={() => removeCameraFromSlot(index)}
                          >
                            <X size={12} />
                          </Button>
                        </>
                      ) : (
                        <div className="preset-panel__slot-empty">
                          <Plus size={18} />
                          <span>Glisser ici</span>
                        </div>
                      )}
                      <span className="preset-panel__slot-index">{index + 1}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="preset-panel__editor-actions">
            <Button
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={saving || !editName.trim() || selectedCount < 2 || selectedCount > editSize}
              aria-label={saving ? 'Sauvegarde du preset en cours' : 'Sauvegarder le preset'}
            >
              <Save size={14} /> {saving ? 'Sauvegarde…' : 'Sauvegarder'}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Chargement initial
  if (loading) {
    return (
      <div className="preset-panel">
        <div className="preset-panel__empty">
          <p>Chargement des presets…</p>
        </div>
      </div>
    );
  }

  // Aucun preset
  if (presets.length === 0) {
    return (
      <div className="preset-panel">
        {ConfirmDialogRenderer}
        <div className="preset-panel__empty">
          <p>Aucun preset configuré</p>
          <Button variant="primary" size="sm" onClick={startCreate}>
            <Plus size={16} /> Créer un preset
          </Button>
        </div>
      </div>
    );
  }

  // Affichage normal
  return (
    <div className="preset-panel">
      {ConfirmDialogRenderer}
      {/* Barre de sélection / actions */}
      <div className="preset-panel__bar">
        <Select
          className="preset-panel__select"
          value={activePresetId || ''}
          onChange={(e) => {
            const nextId = Number.parseInt(e.target.value, 10);
            setActivePresetId(Number.isInteger(nextId) && nextId > 0 ? nextId : null);
          }}
        >
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.cameraIds.length}/{normalizePresetSize(p.size, p.cameraIds.length)} cam)
            </option>
          ))}
        </Select>
        <div className="preset-panel__bar-actions">
          <Tooltip content="Modifier le preset" position="bottom">
            <Button
              variant="ghost"
              size="sm"
              onClick={startEdit}
              disabled={!activePreset}
              aria-label="Modifier le preset"
            >
              <Edit2 size={14} />
            </Button>
          </Tooltip>
          <Tooltip content="Supprimer le preset" position="bottom">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDelete}
              disabled={!activePreset}
              aria-label="Supprimer le preset"
            >
              <Trash2 size={14} />
            </Button>
          </Tooltip>
          <Tooltip content="Nouveau preset" position="bottom">
            <Button variant="ghost" size="sm" onClick={startCreate} aria-label="Nouveau preset">
              <Plus size={14} />
            </Button>
          </Tooltip>
          {onDetach && (
            <Tooltip content="Détacher dans une fenêtre" position="bottom">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onDetach(activePresetId)}
                disabled={!activePresetId}
                aria-label="Détacher le preset dans une fenêtre"
              >
                <ExternalLink size={14} />
              </Button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Mosaïque du preset (la taille choisie reste visible, même incomplète) */}
      <div className="preset-panel__grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {activePreset &&
          activeSlots.map((cameraId, index) => {
            if (!cameraId) {
              return (
                <div key={`empty-${index}`} className="camera-player camera-player--empty">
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
                <div key={`missing-${index}`} className="camera-player camera-player--empty">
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
                connectDelay={index * 500}
              />
            );
          })}
      </div>
    </div>
  );
};

export default PresetPanel;
