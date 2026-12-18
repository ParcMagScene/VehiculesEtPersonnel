// ═══════════════════════════════════════════════════════════════
// MobileSneakyPhoto.jsx — Photo furtive depuis le téléphone
// ═══════════════════════════════════════════════════════════════
// Mêmes routes que l'onglet TV : un fichier, une durée, et la photo défile
// en bas de l'écran du showroom. Réservé aux administrateurs.

import './MobileSneakyPhoto.css';

import { Camera, Clock, FileImage, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Select } from '@/design-system';

import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';

const DURATIONS = [
  { value: '15', label: '15 minutes' },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 heure' },
  { value: '240', label: '4 heures' },
  { value: 'endOfDay', label: "Jusqu'à la fin de la journée" },
  { value: 'endOfWeek', label: "Jusqu'à la fin de la semaine" },
];

function MobileSneakyPhoto({ currentUser }) {
  const toast = useToast();
  const isAdmin = !!currentUser?.isAdmin || currentUser?.role === 'admin';
  const [status, setStatus] = useState({ active: false });
  const [duration, setDuration] = useState('60');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);

  const loadStatus = useCallback(async () => {
    try {
      setLoading(true);
      const data = await api.getDisplaySneakyPhotoStatus();
      setStatus(data || { active: false });
    } catch {
      toast.error('Impossible de lire la photo furtive.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    loadStatus();
  }, [isAdmin, loadStatus]);

  const handleFile = (event) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    setFile(selected);
    setPreview(URL.createObjectURL(selected));
  };

  const handleActivate = async () => {
    if (!file) {
      toast.error('Choisissez une photo.');
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('photo', file);
      form.append('duration', duration);
      await api.uploadDisplaySneakyPhoto(form);
      toast.success('Photo furtive activée.');
      setFile(null);
      setPreview(null);
      await loadStatus();
    } catch (err) {
      toast.error(
        err?.message ? `Activation impossible : ${err.message}` : 'Activation impossible.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    try {
      await api.deleteDisplaySneakyPhoto();
      toast.success('Photo furtive désactivée.');
      await loadStatus();
    } catch (err) {
      toast.error(
        err?.message ? `Désactivation impossible : ${err.message}` : 'Désactivation impossible.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mobile-sneaky">
      {!isAdmin && <p className="msneaky-hint">Cette page est réservée aux administrateurs.</p>}

      {isAdmin && loading && <p className="msneaky-hint">Chargement…</p>}

      {isAdmin && !loading && (
        <>
          <section className="msneaky-card">
            <h3>
              <Camera size={16} /> Nouvelle photo
            </h3>
            <p className="msneaky-hint">
              La photo défile en bas de l&apos;écran TV pendant la durée choisie.
            </p>
            <div className="msneaky-pickers">
              <Button
                variant="secondary"
                className="msneaky-picker-btn"
                onClick={() => cameraInputRef.current?.click()}
              >
                <Camera size={18} /> Appareil photo
              </Button>
              <Button
                variant="secondary"
                className="msneaky-picker-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileImage size={18} /> Fichier
              </Button>
            </div>
            <input
              ref={cameraInputRef}
              className="msneaky-file-input"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFile}
            />
            <input
              ref={fileInputRef}
              className="msneaky-file-input"
              type="file"
              accept="image/*"
              onChange={handleFile}
            />
            {preview && <img className="msneaky-preview" src={preview} alt="Aperçu" />}
            <div className="msneaky-duration">
              <span className="msneaky-duration-label">
                <Clock size={16} /> Durée d&apos;affichage
              </span>
              <Select
                size="md"
                fullWidth
                className="msneaky-duration-select"
                aria-label="Durée d'affichage"
                options={DURATIONS}
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
              />
            </div>
            <Button variant="primary" onClick={handleActivate} disabled={busy || !file}>
              <Upload size={16} /> {busy ? 'Envoi…' : 'Activer la photo'}
            </Button>
          </section>

          <section className="msneaky-card">
            <h3>
              <Clock size={16} /> Photo active
            </h3>
            {status.active ? (
              <>
                <p className="msneaky-state">
                  Active jusqu&apos;au{' '}
                  {status.expiresAt ? new Date(status.expiresAt).toLocaleString('fr-FR') : '—'}
                </p>
                {status.path && (
                  <img
                    className="msneaky-preview"
                    src={`${status.path}?t=${Date.now()}`}
                    alt="Contenu actif"
                  />
                )}
                <Button variant="danger" onClick={handleDisable} disabled={busy}>
                  <Trash2 size={16} /> Désactiver
                </Button>
              </>
            ) : (
              <p className="msneaky-hint">Aucune photo active.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default MobileSneakyPhoto;
