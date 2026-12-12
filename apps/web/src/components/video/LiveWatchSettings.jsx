// ═══════════════════════════════════════════════════════════════
// LiveWatchSettings.jsx — Caméras surveillées par l'IA
// ═══════════════════════════════════════════════════════════════
// Le choix part en base par l'API, qui l'applique tout de suite : plus besoin
// de variable VIDEO_AI_LIVE_CAMERAS ni de redémarrage du backend.

import './LiveWatchSettings.css';

import { ScanEye } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  Button,
  Checkbox,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Spinner,
} from '@/design-system';

import api from '../../utils/api';

const LiveWatchSettings = ({ open, onClose, onSaved }) => {
  const [cameras, setCameras] = useState([]);
  const [selected, setSelected] = useState([]);
  const [limit, setLimit] = useState(4);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .getLiveWatch()
      .then((data) => {
        if (!alive) return;
        setCameras(data.cameras || []);
        setSelected(data.cameraIds || []);
        setLimit(data.limit || 4);
        setEnabled(data.enabled !== false);
      })
      .catch((loadError) => {
        if (alive) setError(loadError?.message || 'Réglage illisible');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const toggle = (id) => {
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  };

  const full = selected.length >= limit;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const data = await api.setLiveWatch(selected);
      if (onSaved) onSaved(data);
      if (onClose) onClose();
    } catch (saveError) {
      setError(saveError?.message || 'Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} size="sm">
      <ModalHeader icon={<ScanEye size={18} />} onClose={onClose}>
        Caméras surveillées
      </ModalHeader>
      <ModalBody>
        <p className="live-watch__intro">
          L'IA analyse les caméras cochées, {limit} au maximum. Le choix s'applique tout de suite,
          sans redémarrer le serveur.
        </p>
        {!enabled && (
          <p className="live-watch__error">
            La surveillance est arrêtée sur le serveur. Le choix sera gardé pour plus tard.
          </p>
        )}
        {loading ? (
          <div className="live-watch__loading">
            <Spinner size={18} />
          </div>
        ) : (
          <ul className="live-watch__list">
            {cameras.map((camera) => (
              <li key={camera.id}>
                <Checkbox
                  label={camera.name}
                  checked={selected.includes(camera.id)}
                  onChange={() => toggle(camera.id)}
                  disabled={!selected.includes(camera.id) && full}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="live-watch__count" role="status">
          {selected.length} caméra{selected.length > 1 ? 's' : ''} sur {limit}
        </p>
        {error && <p className="live-watch__error">{error}</p>}
      </ModalBody>
      <ModalFooter align="end">
        <Button variant="secondary" type="button" onClick={onClose}>
          Annuler
        </Button>
        <Button
          type="button"
          onClick={save}
          loading={saving}
          disabled={loading || selected.length === 0}
        >
          Enregistrer
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default LiveWatchSettings;
