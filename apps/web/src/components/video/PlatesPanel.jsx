// ═══════════════════════════════════════════════════════════════
// PlatesPanel.jsx — Plaques lues par les caméras
// ═══════════════════════════════════════════════════════════════
// Liste branchée sur GET /api/video/plates. Chaque ligne montre l'image de la
// plaque. Une plaque reconnue affiche le nom et la miniature du véhicule du
// parc ; une plaque inconnue propose d'enregistrer un véhicule et de
// l'attribuer à un utilisateur, d'attribuer une fiche ou d'activer une alerte
// de suivi.

import './PlatesPanel.css';

import { AlertTriangle, Calendar, Clock, ScanLine } from 'lucide-react';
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

/** Texte court des plages : « 00:00–08:00, 12:00–14:00 ». */
function windowsLabel(windows) {
  if (!Array.isArray(windows) || windows.length === 0) return 'toute la journée';
  return windows.map((item) => `${item.start}–${item.end}`).join(', ');
}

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

/** Heure courte : 14:05, en heure locale du poste. */
function formatPurgeHour(isoValue) {
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

/** Relit le délai, l'heure de la prochaine purge et les lignes à venir. */
function loadRetention(setRetention, setNextPurgeAt, setPurgeDue) {
  return api
    .getPlateRetention()
    .then((data) => {
      if (!data) return;
      if (Number(data.days) > 0) setRetention(Number(data.days));
      setNextPurgeAt(data.nextPurgeAt || null);
      setPurgeDue({
        readings: Number(data.pending?.readings) || 0,
        alerts: Number(data.pending?.alerts) || 0,
      });
    })
    .catch(() => {});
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

/** Miniature de l'image d'une alerte : l'adresse locale est rendue à la sortie. */
function AlertThumb({ alert }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    let alive = true;
    let objectUrl = null;
    api
      .getPlateAlertImage(alert.id)
      .then((value) => {
        objectUrl = value;
        if (alive) setUrl(value);
        else URL.revokeObjectURL(value);
      })
      .catch(() => {
        /* image absente : la ligne reste lisible */
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [alert.id]);

  if (!url) return <span className="plates__thumb plates__thumb--empty" aria-hidden="true" />;
  return (
    <img className="plates__alert-image" src={url} alt={`Plaque ${alert.plate}`} loading="lazy" />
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
  const [alerts, setAlerts] = useState([]);
  const [blocked, setBlocked] = useState(0);
  // Plages horaires : `watch` pour les plaques suivies, `unknown` sinon.
  const [windows, setWindows] = useState({ watch: [], unknown: [] });
  const [windowsKind, setWindowsKind] = useState(null);
  const [windowsDraft, setWindowsDraft] = useState([]);
  const [windowsError, setWindowsError] = useState(null);
  // Plafond horaire et délai par plaque des alertes de plaques inconnues.
  const [rules, setRules] = useState({ maxPerHour: 12, cooldownMinutes: 30 });
  const [rulesDraft, setRulesDraft] = useState({ maxPerHour: 12, cooldownMinutes: 30 });
  // Délai de conservation des lectures et alertes, en jours.
  const [retention, setRetention] = useState(30);
  const [retentionOpen, setRetentionOpen] = useState(false);
  const [retentionDraft, setRetentionDraft] = useState('30');
  const [retentionError, setRetentionError] = useState(null);
  const [savingRetention, setSavingRetention] = useState(false);
  // Purge en attente d'accord : rien ne part avant la confirmation.
  const [purgePending, setPurgePending] = useState(null);
  // Purge automatique : heure de la prochaine passe et lignes qu'elle effacera.
  const [nextPurgeAt, setNextPurgeAt] = useState(null);
  const [purgeDue, setPurgeDue] = useState({ readings: 0, alerts: 0 });
  const [savingWindows, setSavingWindows] = useState(false);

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

  // Plaques suivies vues : relues à l'ouverture de l'écran.
  useEffect(() => {
    let alive = true;
    api
      .getPlateAlerts()
      .then((data) => {
        if (alive) {
          setAlerts(Array.isArray(data.alerts) ? data.alerts : []);
          setBlocked(Number(data.blocked) || 0);
        }
      })
      .catch(() => {
        if (alive) {
          setAlerts([]);
          setBlocked(0);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  // Plages horaires des alertes : relues à l'ouverture de l'écran.
  useEffect(() => {
    let alive = true;
    Promise.all([
      api.getPlateAlertWindows('watch'),
      api.getPlateAlertWindows('unknown'),
      api.getPlateUnknownRules(),
    ])
      .then(([suivies, inconnues, currentRules]) => {
        if (!alive) return;
        setWindows({
          watch: Array.isArray(suivies?.windows) ? suivies.windows : [],
          unknown: Array.isArray(inconnues?.windows) ? inconnues.windows : [],
        });
        if (currentRules && Number(currentRules.maxPerHour) > 0) {
          setRules({
            maxPerHour: Number(currentRules.maxPerHour),
            cooldownMinutes: Number(currentRules.cooldownMinutes) || 0,
          });
        }
      })
      .catch(() => {
        if (alive) setWindows({ watch: [], unknown: [] });
      });
    return () => {
      alive = false;
    };
  }, []);

  // Conservation : délai, heure de la prochaine purge et lignes à venir.
  // Relu régulièrement pour que l'avertissement reste juste.
  useEffect(() => {
    const refresh = () => loadRetention(setRetention, setNextPurgeAt, setPurgeDue);
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    return () => clearInterval(timer);
  }, []);

  const openWindows = (kind) => {
    setWindowsDraft((windows[kind] || []).map((item) => ({ ...item })));
    setRulesDraft({ ...rules });
    setWindowsKind(kind);
    setWindowsError(null);
  };

  const closeWindows = () => {
    setWindowsKind(null);
    setWindowsError(null);
  };

  const openRetention = () => {
    setRetentionDraft(String(retention));
    setRetentionError(null);
    setRetentionOpen(true);
  };

  const closeRetention = () => {
    setRetentionOpen(false);
    setRetentionError(null);
    setPurgePending(null);
  };

  /** Enregistre le délai et purge : appelé seulement après accord. */
  const applyRetention = async () => {
    const data = await api.savePlateRetention(Number(retentionDraft), true);
    const days = Number(data?.days) || Number(retentionDraft);
    setRetention(days);
    setPurgePending(null);
    setRetentionOpen(false);
    // La purge peut avoir effacé des lignes : la liste se recharge.
    await reload();
    loadRetention(setRetention, setNextPurgeAt, setPurgeDue);
  };

  const saveRetention = async () => {
    setSavingRetention(true);
    setRetentionError(null);
    try {
      // On regarde d'abord combien de lignes partiraient.
      const preview = await api.getPlateRetention(Number(retentionDraft));
      const pending = {
        readings: Number(preview?.pending?.readings) || 0,
        alerts: Number(preview?.pending?.alerts) || 0,
      };
      if (pending.readings > 0 || pending.alerts > 0) {
        // Accord demandé : aucune ligne n'est effacée pour l'instant.
        setPurgePending(pending);
        return;
      }
      await applyRetention();
    } catch (saveError) {
      setRetentionError(saveError?.message || 'Délai non enregistré');
    } finally {
      setSavingRetention(false);
    }
  };

  const confirmPurge = async () => {
    setSavingRetention(true);
    setRetentionError(null);
    try {
      await applyRetention();
    } catch (saveError) {
      setRetentionError(saveError?.message || 'Délai non enregistré');
    } finally {
      setSavingRetention(false);
    }
  };

  const setWindowPart = (index, key, value) => {
    setWindowsDraft((list) =>
      list.map((item, position) => (position === index ? { ...item, [key]: value } : item)),
    );
  };

  const addWindow = () => {
    setWindowsDraft((list) => [...list, { start: '08:00', end: '12:00' }]);
  };

  const removeWindow = (index) => {
    setWindowsDraft((list) => list.filter((_, position) => position !== index));
  };

  const saveWindows = async () => {
    setSavingWindows(true);
    setWindowsError(null);
    try {
      const kind = windowsKind || 'watch';
      // Les deux réglages des inconnues partent avec leurs plages.
      const [data, savedRules] =
        kind === 'unknown'
          ? await Promise.all([
              api.savePlateAlertWindows(windowsDraft, kind),
              api.savePlateUnknownRules(rulesDraft),
            ])
          : [await api.savePlateAlertWindows(windowsDraft, kind), null];
      setWindows((current) => ({
        ...current,
        [kind]: Array.isArray(data.windows) ? data.windows : [],
      }));
      if (savedRules?.rules) {
        setRules({
          maxPerHour: Number(savedRules.rules.maxPerHour),
          cooldownMinutes: Number(savedRules.rules.cooldownMinutes) || 0,
        });
      }
      setWindowsKind(null);
    } catch (saveError) {
      setWindowsError(saveError?.message || 'Horaires non enregistrés');
    } finally {
      setSavingWindows(false);
    }
  };

  const ackAlert = async (id) => {
    try {
      await api.ackPlateAlert(id);
      setAlerts((list) => list.filter((item) => item.id !== id));
      window.dispatchEvent(new Event('emag:plate-alerts'));
    } catch (ackError) {
      setActionError(ackError?.message || 'Alerte non marquée');
    }
  };

  const ackAllAlerts = async () => {
    try {
      await api.ackAllPlateAlerts();
      setAlerts([]);
      window.dispatchEvent(new Event('emag:plate-alerts'));
    } catch (ackError) {
      setActionError(ackError?.message || 'Alertes non marquées');
    }
  };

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
  const purgeDueTotal = purgeDue.readings + purgeDue.alerts;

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

      <div className="plates__windows">
        <span className="plates__hint">
          Alertes de plaques suivies : {windowsLabel(windows.watch)}
        </span>
        <Button variant="ghost" onClick={() => openWindows('watch')}>
          <Clock size={14} /> Horaires
        </Button>
      </div>

      <div className="plates__windows">
        <span className="plates__hint">
          Alertes de plaques inconnues : {windowsLabel(windows.unknown)} · plafond{' '}
          {rules.maxPerHour}/h · délai {rules.cooldownMinutes} min
        </span>
        <Button variant="ghost" onClick={() => openWindows('unknown')}>
          <Clock size={14} /> Horaires
        </Button>
      </div>

      <div className="plates__windows">
        <span className="plates__hint">
          Conservation des lectures et alertes : {retention} jour{retention > 1 ? 's' : ''}
        </span>
        <Button variant="ghost" onClick={openRetention}>
          <Clock size={14} /> Réglages
        </Button>
      </div>

      {nextPurgeAt && (
        <Button
          variant="ghost"
          className={`plates__purge ${purgeDueTotal > 0 ? 'plates__purge--due' : ''}`}
          onClick={openRetention}
          aria-haspopup="dialog"
          title="Ouvrir la conservation des plaques"
        >
          {purgeDueTotal > 0 && <AlertTriangle size={14} />}
          <span>
            Purge automatique à {formatPurgeHour(nextPurgeAt)}
            {purgeDueTotal > 0
              ? ` : ${purgeDue.readings} lecture${purgeDue.readings > 1 ? 's' : ''} et ${purgeDue.alerts} alerte${purgeDue.alerts > 1 ? 's' : ''} plus vieilles que ${retention} jour${retention > 1 ? 's' : ''} seront effacées.`
              : ". Rien à effacer pour l'instant."}
          </span>
        </Button>
      )}

      {blocked > 0 && (
        <p className="plates__cap" role="status">
          <AlertTriangle size={14} /> Plafond d&apos;alertes atteint : {blocked} plaque
          {blocked > 1 ? 's' : ''} inconnue{blocked > 1 ? 's' : ''} non signalée
          {blocked > 1 ? 's' : ''} cette heure. Les plaques suivies restent signalées.
        </p>
      )}

      {alerts.length > 0 && (
        <section className="plates__alerts" aria-label="Alertes de plaques">
          <div className="plates__alerts-head">
            <strong>
              <AlertTriangle size={14} /> Alertes de plaques
            </strong>
            <span className="plates__hint">
              {alerts.length} passage{alerts.length > 1 ? 's' : ''} pas encore vu
              {alerts.length > 1 ? 's' : ''}
            </span>
            <Button variant="secondary" onClick={ackAllAlerts}>
              Tout marquer comme vu
            </Button>
          </div>
          <ul className="plates__alerts-list">
            {alerts.map((alert) => (
              <li key={alert.id} className="plates__alerts-item">
                <AlertThumb alert={alert} />
                <span className="plates__alerts-text">
                  <code className="plates__plate">{alert.plate}</code>
                  {alert.kind === 'unknown' ? (
                    <span className="plates__tag plates__tag--unknown">Inconnue</span>
                  ) : (
                    <span className="plates__tag plates__tag--alert">Suivie</span>
                  )}
                  <em>
                    {alert.cameraName || `Caméra ${alert.cameraId}`} —{' '}
                    {formatPlateMoment(alert.detectedAt)}
                  </em>
                </span>
                <Button variant="ghost" onClick={() => ackAlert(alert.id)}>
                  Vu
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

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

      {windowsKind && (
        <Modal open onClose={closeWindows} size="sm">
          <ModalHeader icon={<Clock size={18} />} onClose={closeWindows}>
            {windowsKind === 'unknown'
              ? 'Horaires des plaques inconnues'
              : 'Horaires des plaques suivies'}
          </ModalHeader>
          <ModalBody>
            <p className="plates__hint">
              {windowsKind === 'unknown'
                ? 'Une plaque absente du parc ne crée une alerte que dans ces plages.'
                : 'Une plaque suivie ne crée une alerte que dans ces plages.'}{' '}
              Une plage qui finit à 00:00 va jusqu&apos;à minuit. Sans plage, les alertes passent
              toute la journée.
            </p>
            {windowsDraft.map((range, index) => (
              <div className="plates__window-row" key={`plage-${index}`}>
                <Input
                  type="time"
                  value={range.start}
                  aria-label={`Début de la plage ${index + 1}`}
                  onChange={(event) => setWindowPart(index, 'start', event.target.value)}
                />
                <span>à</span>
                <Input
                  type="time"
                  value={range.end}
                  aria-label={`Fin de la plage ${index + 1}`}
                  onChange={(event) => setWindowPart(index, 'end', event.target.value)}
                />
                <Button
                  variant="ghost"
                  onClick={() => removeWindow(index)}
                  aria-label={`Retirer la plage ${index + 1}`}
                >
                  Retirer
                </Button>
              </div>
            ))}
            <Button variant="secondary" onClick={addWindow} disabled={windowsDraft.length >= 6}>
              Ajouter une plage
            </Button>
            {windowsKind === 'unknown' && (
              <div className="plates__windows-limits">
                <label>
                  Plafond par heure
                  <Input
                    type="number"
                    min="1"
                    max="500"
                    value={rulesDraft.maxPerHour}
                    aria-label="Plafond d alertes par heure"
                    onChange={(event) =>
                      setRulesDraft((current) => ({ ...current, maxPerHour: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Délai par plaque (minutes)
                  <Input
                    type="number"
                    min="0"
                    max="1440"
                    value={rulesDraft.cooldownMinutes}
                    aria-label="Délai par plaque en minutes"
                    onChange={(event) =>
                      setRulesDraft((current) => ({
                        ...current,
                        cooldownMinutes: event.target.value,
                      }))
                    }
                  />
                </label>
                <p className="plates__hint">
                  Une même plaque inconnue ne crée qu&apos;une alerte par délai. Au-delà du plafond,
                  les autres plaques de l&apos;heure sont comptées, sans alerte.
                </p>
              </div>
            )}
            {windowsError && <p className="plates__error">{windowsError}</p>}
          </ModalBody>
          <ModalFooter align="end">
            <Button variant="secondary" onClick={closeWindows}>
              Annuler
            </Button>
            <Button onClick={saveWindows} disabled={savingWindows}>
              {savingWindows ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {retentionOpen && (
        <Modal open onClose={closeRetention} size="sm">
          <ModalHeader icon={<Clock size={18} />} onClose={closeRetention}>
            Conservation des plaques
          </ModalHeader>
          <ModalBody>
            <p className="plates__hint">
              Les lectures et les alertes plus vieilles que ce délai sont effacées après votre
              accord. L&apos;écran annonce l&apos;heure et le nombre de lignes avant chaque purge
              automatique, qui passe chaque heure. Les images du direct ne sont pas touchées.
            </p>
            <label className="plates__windows-limits">
              <span>Délai (jours)</span>
              <Input
                type="number"
                min="1"
                max="3650"
                value={retentionDraft}
                aria-label="Délai de conservation en jours"
                onChange={(event) => setRetentionDraft(event.target.value)}
              />
            </label>
            {purgePending && (
              <div className="plates__cap" role="alert">
                <AlertTriangle size={14} />
                <span>
                  {purgePending.readings} lecture{purgePending.readings > 1 ? 's' : ''} et{' '}
                  {purgePending.alerts} alerte{purgePending.alerts > 1 ? 's' : ''} plus vieilles que{' '}
                  {retentionDraft} jour{Number(retentionDraft) > 1 ? 's' : ''} seront effacées. Rien
                  n&apos;est encore effacé.
                </span>
              </div>
            )}
            {retentionError && <p className="plates__error">{retentionError}</p>}
          </ModalBody>
          <ModalFooter align="end">
            <Button variant="secondary" onClick={closeRetention}>
              Annuler
            </Button>
            {purgePending ? (
              <Button onClick={confirmPurge} disabled={savingRetention}>
                {savingRetention ? 'Effacement…' : 'Effacer et enregistrer'}
              </Button>
            ) : (
              <Button onClick={saveRetention} disabled={savingRetention}>
                {savingRetention ? 'Enregistrement…' : 'Enregistrer'}
              </Button>
            )}
          </ModalFooter>
        </Modal>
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
