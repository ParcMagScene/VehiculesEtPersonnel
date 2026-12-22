// ═══════════════════════════════════════════════════════════════
// SneakyTab — Gestion de la photo furtive
// Upload, statut, prévisualisation, désactivation
// ═══════════════════════════════════════════════════════════════

import { Camera, Clock, Trash2, Upload } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';

import { Button, Input, SectionHeader, Select } from '@/design-system';

import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';

const DURATION_OPTIONS = [
  { value: '15', label: '15 minutes' },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 heure' },
  { value: '240', label: '4 heures' },
  { value: 'endOfDay', label: "Jusqu'à la fin de la journée" },
  { value: 'endOfWeek', label: "Jusqu'à la fin de la semaine" },
];

function getStatusPhotos(data) {
  if (!data?.active) return [];
  if (Array.isArray(data.photos) && data.photos.length > 0) return data.photos;
  return data.path ? [data.path] : [];
}

function SneakyTab({ _currentUser, refreshKey }) {
  const toast = useToast();
  const [status, setStatus] = useState({ active: false });
  const [duration, setDuration] = useState('60');
  const [loading, setLoading] = useState(true);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);

  const loadStatus = useCallback(async () => {
    try {
      setLoading(true);
      const data = await api.getDisplaySneakyPhotoStatus();
      setStatus(data);
    } catch {
      toast.error('Impossible de charger le statut de la photo furtive.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus, refreshKey]);

  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const activePhotos = getStatusPhotos(status);
  const maxPhotos = status?.maxPhotos || 10;
  const atLimit = status.active && activePhotos.length >= maxPhotos;

  const handleUpload = useCallback(async () => {
    if (!selectedFile) {
      toast.error('Veuillez sélectionner une photo');
      return;
    }
    try {
      const isAdding = !!status.active;
      const formData = new FormData();
      formData.append('photo', selectedFile);
      if (!isAdding) formData.append('duration', duration);
      await api.uploadDisplaySneakyPhoto(formData);
      refreshBus.publish('display');
      toast.success(
        isAdding
          ? atLimit
            ? 'Photo ajoutée : la première photo a été remplacée !'
            : 'Photo ajoutée au flux !'
          : 'Photo furtive activée !',
      );
      setSelectedFile(null);
      setPreviewUrl(null);
      const data = await api.getDisplaySneakyPhotoStatus();
      setStatus(data);
    } catch (err) {
      toast.error(
        err?.message
          ? `Impossible d'activer la photo furtive : ${err.message}`
          : "Impossible d'activer la photo furtive.",
      );
    }
  }, [selectedFile, duration, toast, status.active, atLimit]);

  const handleDisable = useCallback(async () => {
    try {
      await api.deleteDisplaySneakyPhoto();
      refreshBus.publish('display');
      toast.success('Photo furtive désactivée');
      setStatus({ active: false });
    } catch {
      toast.error('Impossible de désactiver la photo furtive.');
    }
  }, [toast]);

  if (loading) return <div className="display-loading">Chargement…</div>;

  return (
    <div className="dtv-sneaky-photo">
      <div className="dtv-section">
        <SectionHeader
          className="dtv-section-title"
          icon={<Camera size={16} />}
          title="Photo furtive"
        />
        <p className="dtv-hint">
          {status.active
            ? atLimit
              ? `Le flux contient ${maxPhotos} photos. Une nouvelle photo remplacera la première ; la durée reste celle définie au premier envoi.`
              : "Ajoutez une photo au flux actif (10 photos maximum). Les photos défilent l'une après l'autre ; la durée reste celle définie au premier envoi."
            : "Uploadez jusqu'à 10 photos qui défileront l'une après l'autre en bas de l'écran TV pendant la durée choisie."}
        </p>

        {/* Formulaire upload */}
        <div className="dtv-sneaky-upload">
          <div className="dtv-form-group">
            <label>Sélectionner une photo</label>
            <Input type="file" accept="image/*" onChange={handleFileSelect} />
          </div>

          {previewUrl && (
            <div className="dtv-sneaky-local-preview">
              <img src={previewUrl} alt="Prévisualisation" />
            </div>
          )}

          {atLimit && (
            <p className="dtv-hint">
              Flux complet ({maxPhotos}/{maxPhotos}) : une nouvelle photo remplacera la première.
            </p>
          )}

          {!status.active && (
            <div className="dtv-form-group">
              <label>Durée d'affichage</label>
              <Select value={duration} onChange={(e) => setDuration(e.target.value)}>
                {DURATION_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <Button variant="primary" size="sm" onClick={handleUpload} disabled={!selectedFile}>
            <Upload size={14} />{' '}
            {status.active ? 'Ajouter la photo furtive' : 'Activer la photo furtive'}
          </Button>
        </div>
      </div>

      {/* Statut */}
      <div className="dtv-section">
        <SectionHeader
          className="dtv-section-title"
          title={
            activePhotos.length > 1
              ? `Flux furtif actif (${activePhotos.length}/${maxPhotos} photos)`
              : 'Photo furtive active'
          }
        />

        {status.active ? (
          <div className="dtv-sneaky-status">
            <div className="dtv-sneaky-active">
              <span className="dtv-badge-active">✅ Active</span>
              <span className="dtv-sneaky-expires">
                <Clock size={12} /> Expire: {new Date(status.expiresAt).toLocaleString('fr-FR')}
              </span>
            </div>
            {activePhotos.length > 0 && (
              <div className="dtv-sneaky-photos-grid">
                {activePhotos.map((photo, index) => (
                  <div key={photo} className="dtv-sneaky-current-preview">
                    <img
                      src={`${photo}?t=${Date.now()}`}
                      alt={`Aperçu furtif actif ${index + 1}`}
                    />
                  </div>
                ))}
              </div>
            )}
            <Button variant="danger" size="sm" onClick={handleDisable}>
              <Trash2 size={14} /> Désactiver la photo
            </Button>
          </div>
        ) : (
          <div className="dtv-empty-hint">❌ Aucune photo furtive active</div>
        )}
      </div>
    </div>
  );
}

export default memo(SneakyTab);
