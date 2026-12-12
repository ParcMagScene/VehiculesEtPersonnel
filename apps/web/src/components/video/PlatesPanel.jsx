// ═══════════════════════════════════════════════════════════════
// PlatesPanel.jsx — Plaques lues par les caméras
// ═══════════════════════════════════════════════════════════════
// Liste branchée sur GET /api/video/plates. Chaque ligne montre l'image de la
// plaque. Une plaque reconnue affiche le nom et la miniature du véhicule du
// parc ; une plaque inconnue propose d'enregistrer un véhicule et de
// l'attribuer à un utilisateur, d'attribuer une fiche ou d'activer une alerte
// de suivi.

import './PlatesPanel.css';

import { Calendar, ScanLine } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  Button,
  DateField,
  FormField,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  SearchBar,
  Select,
  Spinner,
  Table,
} from '@/design-system';

import api from '../../utils/api';

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Fiches proposées : un mot simple, choisi par l'exploitant. */
const FICHE_SUGGESTIONS = ['Livreur UPS', 'VL 20m3', 'Artisan', 'Visiteur', 'Client'];

/** Moment court : 12/12 17:20:34, en heure locale du poste. */
export function formatPlateMoment(isoValue) {
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return String(isoValue);
  const day = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  const time = date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${day} ${time}`;
}

/**
 * Images chargées : nombre d'affichages et adresse d'objet.
 * Une adresse d'objet garde la mémoire tant qu'elle n'est pas libérée : le
 * cache est borné et `URL.revokeObjectURL` part quand plus personne ne
 * l'affiche.
 */
const IMAGE_CACHE_MAX = 60;
const imageCache = new Map();

/** Rend la mémoire d'une image que plus personne n'affiche. */
function freeImage(entry) {
  if (!entry || entry.users > 0 || !entry.url) return;
  URL.revokeObjectURL(entry.url);
  entry.url = null;
}

/** Retire les images les plus anciennes que personne n'affiche. */
function trimImageCache() {
  if (imageCache.size <= IMAGE_CACHE_MAX) return;
  for (const [key, entry] of imageCache) {
    if (imageCache.size <= IMAGE_CACHE_MAX) break;
    if (entry.users > 0) continue;
    imageCache.delete(key);
    freeImage(entry);
  }
}

/** Demande l'image d'une lecture et garde son adresse locale. */
function acquireImage(plateId) {
  const cached = imageCache.get(plateId);
  if (cached) {
    cached.users += 1;
    return cached;
  }
  const entry = { url: null, users: 1, promise: null };
  entry.promise = api
    .getVideoPlateImage(plateId)
    .then((objectUrl) => {
      entry.url = objectUrl;
      // L'écran a lâché l'image avant la fin du chargement : on la libère.
      if (entry.users === 0) freeImage(entry);
      return objectUrl;
    })
    .catch((error) => {
      entry.promise = null;
      if (imageCache.get(plateId) === entry) imageCache.delete(plateId);
      throw error;
    });
  imageCache.set(plateId, entry);
  trimImageCache();
  return entry;
}

/** L'écran n'affiche plus cette image. */
function releaseImage(plateId, entry) {
  entry.users = Math.max(0, entry.users - 1);
  if (entry.users === 0) trimImageCache();
}

/** Adresse locale de l'image d'une lecture, chargée avec le jeton. */
function usePlateImage(plateId) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    setUrl(null);
    if (!plateId) return undefined;
    const entry = acquireImage(plateId);
    let alive = true;
    if (entry.url) {
      setUrl(entry.url);
    } else if (entry.promise) {
      entry.promise
        .then((objectUrl) => {
          if (alive) setUrl(objectUrl);
        })
        .catch(() => {
          if (alive) setUrl(null);
        });
    }
    return () => {
      alive = false;
      releaseImage(plateId, entry);
    };
  }, [plateId]);

  return url;
}

function PlateThumb({ row, onOpen }) {
  const url = usePlateImage(row.id);
  if (!url) return <span className="plates__thumb plates__thumb--empty" aria-hidden="true" />;
  return (
    <Button
      variant="ghost"
      className="plates__thumb"
      onClick={onOpen}
      title={`Agrandir la plaque ${row.plate}`}
      aria-label={`Agrandir la plaque ${row.plate}`}
    >
      <img src={url} alt={`Plaque ${row.plate}`} loading="lazy" />
    </Button>
  );
}

function VehicleCell({ row }) {
  return (
    <span className="plates__vehicle-cell">
      {row.vehicle ? (
        <span className="plates__vehicle-cell">
          {row.vehicle.photo ? (
            <img src={`/Photos/${row.vehicle.photo}`} alt="" loading="lazy" />
          ) : null}
          <span>
            <strong>{row.vehicle.name}</strong>
            <em>{row.vehicle.type || row.vehicle.registration}</em>
          </span>
        </span>
      ) : (
        <span className="plates__tag plates__tag--unknown">
          {row.mark?.label || 'Plaque inconnue'}
        </span>
      )}
      {row.mark?.alert ? <span className="plates__tag plates__tag--alert">Suivi</span> : null}
    </span>
  );
}

const PlatesPanel = () => {
  const [date, setDate] = useState(todayIso);
  const [plate, setPlate] = useState('');
  const [plates, setPlates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selected, setSelected] = useState(null);
  const [users, setUsers] = useState([]);
  const [name, setName] = useState('');
  const [fiche, setFiche] = useState('');
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(null);
  const [actionError, setActionError] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .getVideoPlates({ date, plate })
      .then((list) => {
        if (alive) setPlates(list);
      })
      .catch((loadError) => {
        if (!alive) return;
        setPlates([]);
        setError(loadError?.message || 'Chargement des plaques impossible');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [date, plate]);

  const detailUrl = usePlateImage(selected?.id);

  const reload = async () => {
    const list = await api.getVideoPlates({ date, plate });
    setPlates(list);
    return list;
  };

  const openReading = (row) => {
    setSelected(row);
    setActionError(null);
    setName(`Véhicule ${row.plate}`);
    setFiche(row.mark?.label || '');
    setUserId(row.mark?.userId ? String(row.mark.userId) : '');
    if (users.length === 0) {
      api
        .request('/users/names')
        .then((list) => setUsers(Array.isArray(list) ? list : []))
        .catch(() => setUsers([]));
    }
  };

  const closeReading = () => {
    setSelected(null);
    setActionError(null);
  };

  const runAction = async (key, action) => {
    setBusy(key);
    setActionError(null);
    try {
      await action();
      await reload();
      closeReading();
    } catch (actionFailure) {
      setActionError(actionFailure?.message || 'Action impossible');
    } finally {
      setBusy(null);
    }
  };

  const saveVehicle = () =>
    runAction('vehicle', () =>
      api.savePlateVehicle(selected.id, {
        name,
        userId: userId ? Number(userId) : null,
        label: fiche || null,
      }),
    );

  const saveFiche = () =>
    runAction('fiche', () =>
      api.setPlateLabel(selected.id, { label: fiche, userId: userId ? Number(userId) : null }),
    );

  const toggleAlert = () =>
    runAction('alert', () => api.setPlateAlert(selected.id, !selected.mark?.alert));

  const totalHits = plates.reduce((sum, row) => sum + (row.hits || 0), 0);

  return (
    <div className="plates">
      <div className="plates__bar">
        <div className="plates__field">
          <label>
            <Calendar size={14} /> Date
          </label>
          <DateField
            value={date}
            max={todayIso()}
            onChange={(value) => setDate(value)}
            ariaLabel="Date des plaques"
          />
        </div>
        <div className="plates__field plates__field--grow">
          <label>Plaque</label>
          <SearchBar
            value={plate}
            onChange={(value) => setPlate(value)}
            debounce={300}
            placeholder="AB-123-CD"
            aria-label="Chercher une plaque"
          />
        </div>
        <div className="plates__count" role="status">
          {loading ? (
            <Spinner size={16} />
          ) : (
            `${plates.length} plaque${plates.length > 1 ? 's' : ''}, ${totalHits} vue${totalHits > 1 ? 's' : ''}`
          )}
        </div>
      </div>

      <p className="plates__hint">Videz la date pour voir toutes les dates.</p>

      {error && <p className="plates__error">{error}</p>}

      {!loading && !error && plates.length === 0 && (
        <div className="plates__empty">
          <ScanLine size={40} />
          <p>Aucune plaque lue sur cette période.</p>
          <p className="plates__hint">
            La lecture part toute seule quand la surveillance du direct enregistre un événement.
          </p>
        </div>
      )}

      {plates.length > 0 && (
        <Table className="plates__table">
          <thead>
            <tr>
              <th>Image</th>
              <th>Plaque</th>
              <th>Véhicule</th>
              <th>Caméra</th>
              <th>Heure</th>
              <th>Vues</th>
              <th>Confiance</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {plates.map((row) => (
              <tr key={row.id}>
                <td>
                  <PlateThumb row={row} onOpen={() => openReading(row)} />
                </td>
                <td>
                  <code className="plates__plate">{row.plate}</code>
                </td>
                <td>
                  <VehicleCell row={row} />
                </td>
                <td>{row.cameraName || `Caméra ${row.cameraId}`}</td>
                <td>{formatPlateMoment(row.detectedAt)}</td>
                <td>{row.hits}</td>
                <td>{typeof row.score === 'number' ? `${Math.round(row.score * 100)} %` : '—'}</td>
                <td>
                  <Button variant="secondary" onClick={() => openReading(row)}>
                    Ouvrir
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {selected && (
        <Modal open onClose={closeReading} size="lg">
          <ModalHeader icon={<ScanLine size={18} />} onClose={closeReading}>
            Plaque {selected.plate}
          </ModalHeader>
          <ModalBody>
            <div className="plates__detail">
              {detailUrl ? (
                <img
                  className="plates__detail-image"
                  src={detailUrl}
                  alt={`Plaque ${selected.plate}`}
                />
              ) : (
                <p className="plates__hint">Image non gardée pour cette lecture.</p>
              )}
              <p className="plates__meta">
                {selected.cameraName || `Caméra ${selected.cameraId}`} —{' '}
                {formatPlateMoment(selected.detectedAt)}
                {typeof selected.score === 'number'
                  ? ` — ${Math.round(selected.score * 100)} %`
                  : ''}
              </p>

              {selected.mark?.label ? (
                <p className="plates__tag">Fiche : {selected.mark.label}</p>
              ) : null}
              {selected.mark?.userName ? (
                <p className="plates__tag">Attribuée à {selected.mark.userName}</p>
              ) : null}

              {selected.vehicle ? (
                <div className="plates__vehicle">
                  {selected.vehicle.photo ? (
                    <img
                      src={`/Photos/${selected.vehicle.photo}`}
                      alt={selected.vehicle.name}
                      loading="lazy"
                    />
                  ) : null}
                  <div>
                    <strong>{selected.vehicle.name}</strong>
                    <p>
                      {[selected.vehicle.type, selected.vehicle.registration]
                        .filter(Boolean)
                        .join(' — ')}
                    </p>
                    <span className="plates__tag plates__tag--known">Véhicule du parc</span>
                  </div>
                </div>
              ) : (
                <>
                  <p className="plates__hint">Plaque inconnue du parc de véhicules.</p>

                  <section className="plates__sheet">
                    <h4>Enregistrer le véhicule et l&apos;attribuer</h4>
                    <FormField label="Nom du véhicule">
                      <Input value={name} onChange={(event) => setName(event.target.value)} />
                    </FormField>
                    <FormField label="Utilisateur">
                      <Select value={userId} onChange={(event) => setUserId(event.target.value)}>
                        <option value="">Aucun</option>
                        {users.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.name || user.email}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <Button onClick={saveVehicle} disabled={busy !== null}>
                      {busy === 'vehicle' ? 'Enregistrement…' : 'Enregistrer et attribuer'}
                    </Button>
                  </section>

                  <section className="plates__sheet">
                    <h4>Attribuer une fiche</h4>
                    <FormField label="Fiche" hint="Par exemple : Livreur UPS, VL 20m3">
                      <Input
                        value={fiche}
                        list="plates-fiches"
                        placeholder="Livreur UPS, VL 20m3"
                        onChange={(event) => setFiche(event.target.value)}
                      />
                    </FormField>
                    <datalist id="plates-fiches">
                      {FICHE_SUGGESTIONS.map((item) => (
                        <option key={item} value={item} />
                      ))}
                    </datalist>
                    <Button
                      variant="secondary"
                      onClick={saveFiche}
                      disabled={busy !== null || !fiche.trim()}
                    >
                      {busy === 'fiche' ? 'Attribution…' : 'Attribuer la fiche'}
                    </Button>
                  </section>

                  <section className="plates__sheet">
                    <h4>Alerte de suivi</h4>
                    <p className="plates__hint">
                      Un signal est noté quand cette plaque passe de nouveau devant une caméra.
                    </p>
                    <Button
                      variant={selected.mark?.alert ? 'secondary' : 'primary'}
                      onClick={toggleAlert}
                      disabled={busy !== null}
                    >
                      {selected.mark?.alert ? 'Arrêter le suivi' : 'Activer le suivi'}
                    </Button>
                  </section>
                </>
              )}

              {actionError && <p className="plates__error">{actionError}</p>}
            </div>
          </ModalBody>
          <ModalFooter align="end">
            <Button variant="secondary" onClick={closeReading}>
              Fermer
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
};

export default PlatesPanel;
