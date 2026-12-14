// ═══════════════════════════════════════════════════════════════
// SurveillanceSettings.jsx — Réglages de surveillance vidéo
// ═══════════════════════════════════════════════════════════════
// Rendu dans Paramètres → Gestion → Surveillance vidéo.
// Un interrupteur par caméra et par fonction : enregistrement, personnes,
// plaques, notifications. Chaque clic part en base tout de suite, sans
// redémarrage du backend. Les alertes communes sont dans le second bloc.

import './SurveillanceSettings.css';

import { BellRing, Clock, ScanEye, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button, Checkbox, FormField, InlineAlert, Input, Spinner } from '@/design-system';

import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';

const FLAGS = [
  { key: 'recordEnabled', label: 'Enregistrement' },
  { key: 'personDetectEnabled', label: 'Personnes' },
  { key: 'plateDetectEnabled', label: 'Plaques' },
  { key: 'alertNotifyEnabled', label: 'Notifications' },
];

const FLAG_KEYS = FLAGS.map((flag) => flag.key);

const STATUS_LABELS = { online: 'En ligne', offline: 'Hors ligne', error: 'Erreur' };

// Deux jeux de plages : plaques suivies, plaques inconnues. Six au maximum.
const WINDOW_KINDS = [
  {
    kind: 'watch',
    label: 'Plaques suivies',
    hint: 'Une plaque suivie ne crée une alerte que dans ces plages.',
  },
  {
    kind: 'unknown',
    label: 'Plaques inconnues',
    hint: 'Une plaque absente du parc ne crée une alerte que dans ces plages.',
  },
];

const MAX_WINDOWS = 6;

/** Garde les quatre interrupteurs d'une caméra, rien d'autre. */
function flagsOf(camera) {
  const picked = {};
  for (const key of FLAG_KEYS) {
    const value = camera?.[key];
    if (value !== undefined && value !== null) picked[key] = Boolean(value);
  }
  return picked;
}

/** Date de la prochaine purge, en clair, ou null. */
function purgeLabel(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

const SurveillanceSettings = () => {
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();

  const [cameras, setCameras] = useState([]);
  const [watcherEnabled, setWatcherEnabled] = useState(true);
  const [nextPurgeAt, setNextPurgeAt] = useState(null);
  const [form, setForm] = useState({ days: 30, maxPerHour: 0, cooldownMinutes: 0 });
  const [loading, setLoading] = useState(true);
  const [savingFlag, setSavingFlag] = useState(null);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [error, setError] = useState(null);
  const [windowsDraft, setWindowsDraft] = useState({ watch: [], unknown: [] });
  const [savingWindows, setSavingWindows] = useState(null);
  const [windowsError, setWindowsError] = useState(null);

  const applyPayload = useCallback((data) => {
    const list = Array.isArray(data?.cameras) ? data.cameras : [];
    const alerts = data?.alerts || {};
    const rules = alerts.unknownRules || {};
    setCameras(list.map((camera) => ({ ...camera, ...flagsOf(camera) })));
    setWatcherEnabled(data?.watcher?.enabled !== false);
    setNextPurgeAt(alerts.nextPurgeAt || null);
    setForm({
      days: Number(alerts.plateRetentionDays) || 30,
      maxPerHour: Number(rules.maxPerHour) || 0,
      cooldownMinutes: Number(rules.cooldownMinutes) || 0,
    });
    const watchWindows = Array.isArray(alerts.watchWindows) ? alerts.watchWindows : [];
    const unknownWindows = Array.isArray(alerts.unknownWindows) ? alerts.unknownWindows : [];
    setWindowsDraft({
      watch: watchWindows.map((range) => ({ ...range })),
      unknown: unknownWindows.map((range) => ({ ...range })),
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      applyPayload(await api.getSurveillance());
    } catch (loadError) {
      setError(
        loadError?.message ? `Lecture impossible : ${loadError.message}` : 'Lecture impossible',
      );
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggle = useCallback(
    async (camera, key, next) => {
      setSavingFlag(`${camera.id}:${key}`);
      setError(null);
      // Affichage immédiat ; la valeur revient en arrière si le serveur refuse.
      setCameras((list) =>
        list.map((item) => (item.id === camera.id ? { ...item, [key]: next } : item)),
      );
      try {
        const saved = await api.setCameraSurveillance(camera.id, { [key]: next });
        const merged = flagsOf(saved);
        if (Object.keys(merged).length > 0) {
          setCameras((list) =>
            list.map((item) => (item.id === camera.id ? { ...item, ...merged } : item)),
          );
        }
        const label = FLAGS.find((flag) => flag.key === key)?.label || key;
        toast.success(`${camera.name} : ${label.toLowerCase()} ${next ? 'activé' : 'coupé'}.`);
      } catch (saveError) {
        setCameras((list) =>
          list.map((item) => (item.id === camera.id ? { ...item, [key]: !next } : item)),
        );
        setError(
          saveError?.message
            ? `Enregistrement impossible : ${saveError.message}`
            : 'Enregistrement impossible',
        );
      } finally {
        setSavingFlag(null);
      }
    },
    [toast],
  );

  const saveAlerts = useCallback(async () => {
    const days = Number(form.days) || 30;
    const maxPerHour = Number(form.maxPerHour) || 0;
    const cooldownMinutes = Number(form.cooldownMinutes) || 0;
    setSavingAlerts(true);
    setError(null);
    try {
      await api.savePlateUnknownRules({ maxPerHour, cooldownMinutes });
      try {
        await api.savePlateRetention(days);
        toast.success(`Alertes enregistrées. Plaques conservées ${days} jours.`);
        await load();
      } catch (retentionError) {
        // 409 : la purge effacerait des lignes, il faut une confirmation.
        const pending =
          retentionError?.response?.status === 409 ? retentionError.response.data?.pending : null;
        if (!pending) throw retentionError;
        const readings = Number(pending.readings) || 0;
        const alertCount = Number(pending.alerts) || 0;
        confirm({
          title: 'Confirmer la purge des plaques',
          message: `Cette conservation efface ${readings} lecture(s) et ${alertCount} alerte(s) de plaque. Continuer ?`,
          variant: 'danger',
          confirmLabel: 'Effacer et enregistrer',
          onConfirm: async () => {
            try {
              await api.savePlateRetention(days, true);
              toast.success(`Plaques conservées ${days} jours.`);
              await load();
            } catch (purgeError) {
              setError(
                purgeError?.message
                  ? `Purge impossible : ${purgeError.message}`
                  : 'Purge impossible',
              );
            }
          },
        });
      }
    } catch (rulesError) {
      setError(
        rulesError?.message
          ? `Enregistrement impossible : ${rulesError.message}`
          : 'Enregistrement impossible',
      );
    } finally {
      setSavingAlerts(false);
    }
  }, [confirm, form, load, toast]);

  const changeField = useCallback((key) => {
    return (event) => {
      const value = Number(event.target.value);
      setForm((current) => ({ ...current, [key]: Number.isFinite(value) ? value : 0 }));
    };
  }, []);

  const setWindowPart = (kind, index, key, value) => {
    setWindowsDraft((current) => ({
      ...current,
      [kind]: current[kind].map((range, position) =>
        position === index ? { ...range, [key]: value } : range,
      ),
    }));
  };

  const addWindow = (kind) => {
    setWindowsDraft((current) => ({
      ...current,
      [kind]: [...current[kind], { start: '08:00', end: '12:00' }],
    }));
  };

  const removeWindow = (kind, index) => {
    setWindowsDraft((current) => ({
      ...current,
      [kind]: current[kind].filter((_, position) => position !== index),
    }));
  };

  const saveWindows = async (kind) => {
    setSavingWindows(kind);
    setWindowsError(null);
    try {
      const data = await api.savePlateAlertWindows(windowsDraft[kind], kind);
      const saved = Array.isArray(data?.windows) ? data.windows : [];
      setWindowsDraft((current) => ({ ...current, [kind]: saved.map((range) => ({ ...range })) }));
      toast.success('Plages horaires enregistrées.');
    } catch (saveError) {
      setWindowsError(
        saveError?.message
          ? `Plages non enregistrées : ${saveError.message}`
          : 'Plages non enregistrées',
      );
    } finally {
      setSavingWindows(null);
    }
  };

  const purge = purgeLabel(nextPurgeAt);

  return (
    <div className="surv">
      <header className="surv__head">
        <h3 className="surv__title">
          <ScanEye size={18} />
          Surveillance vidéo
        </h3>
        <p className="surv__sub">
          Coupez ou activez chaque fonction, caméra par caméra. Chaque changement s'applique tout de
          suite, sans redémarrer le serveur.
        </p>
      </header>

      {error && <InlineAlert>{error}</InlineAlert>}

      {!watcherEnabled && (
        <InlineAlert variant="warning">
          L'analyse en direct est arrêtée sur le serveur. Les réglages sont gardés pour plus tard.
        </InlineAlert>
      )}

      <section className="surv__card">
        <h4 className="surv__card-title">
          <ShieldCheck size={16} />
          Par caméra
        </h4>

        {loading ? (
          <div className="surv__loading">
            <Spinner size="lg" />
          </div>
        ) : cameras.length === 0 ? (
          <div className="surv__empty">
            <ScanEye size={26} />
            <p>Aucune caméra configurée. Ajoutez-en dans Gestion → Caméras vidéo.</p>
          </div>
        ) : (
          <div className="surv__table-wrap">
            <table className="surv__table">
              <thead>
                <tr>
                  <th scope="col">Caméra</th>
                  {FLAGS.map((flag) => (
                    <th key={flag.key} scope="col">
                      {flag.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cameras.map((camera) => (
                  <tr key={camera.id} className={camera.enabled ? '' : 'surv__row--off'}>
                    <th scope="row" className="surv__camera">
                      <span className="surv__name">{camera.name}</span>
                      <span className="surv__muted">
                        {camera.enabled
                          ? STATUS_LABELS[camera.status] || 'État inconnu'
                          : 'Caméra désactivée'}
                      </span>
                    </th>
                    {FLAGS.map((flag) => {
                      const busy = savingFlag === `${camera.id}:${flag.key}`;
                      return (
                        <td key={flag.key}>
                          {/* Le label rend la case visible cliquable : le composant
                              Checkbox cache son entrée (1 px) et n'expose que la
                              case. Sans ce label, un clic sur la case ne fait rien. */}
                          <label className="surv__flag">
                            <Checkbox
                              aria-label={`${camera.name} — ${flag.label}`}
                              checked={Boolean(camera[flag.key])}
                              disabled={Boolean(savingFlag) || !camera.enabled}
                              onChange={(event) =>
                                handleToggle(camera, flag.key, event.target.checked)
                              }
                            />
                          </label>
                          {busy && <Spinner size="sm" />}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="surv__note" role="status">
          Enregistrement : garde les images sur le disque du serveur. Personnes : cherche des
          personnes dans le flux. Plaques : lit les plaques des véhicules. Notifications : envoie
          les alertes de cette caméra.
        </p>
      </section>

      <section className="surv__card">
        <h4 className="surv__card-title">
          <BellRing size={16} />
          Alertes et notifications
        </h4>
        <p className="surv__sub">Ces trois valeurs s'appliquent à toutes les caméras.</p>

        <div className="surv__grid">
          <FormField
            label="Conservation des plaques (jours)"
            hint="Purge automatique après ce délai."
          >
            <Input
              size="md"
              type="number"
              min="1"
              max="3650"
              value={form.days}
              onChange={changeField('days')}
            />
          </FormField>
          <FormField
            label="Plaques inconnues : plafond par heure"
            hint="Nombre d'alertes acceptées pour une plaque inconnue."
          >
            <Input
              size="md"
              type="number"
              min="0"
              max="1000"
              value={form.maxPerHour}
              onChange={changeField('maxPerHour')}
            />
          </FormField>
          <FormField
            label="Plaques inconnues : délai anti-doublon (minutes)"
            hint="Deux lectures plus proches que ce délai ne font qu'une alerte."
          >
            <Input
              size="md"
              type="number"
              min="0"
              max="1440"
              value={form.cooldownMinutes}
              onChange={changeField('cooldownMinutes')}
            />
          </FormField>
        </div>

        <div className="surv__footer">
          <Button type="button" onClick={saveAlerts} loading={savingAlerts}>
            Enregistrer les alertes
          </Button>
          {purge && <span className="surv__muted">Prochaine purge automatique : {purge}</span>}
        </div>
      </section>

      <section className="surv__card">
        <h4 className="surv__card-title">
          <Clock size={16} />
          Plages horaires des alertes
        </h4>
        <p className="surv__sub">
          Une alerte ne part que dans ces plages. Sans plage, les alertes passent toute la journée.
          Une plage qui finit à 00:00 va jusqu'à minuit.
        </p>
        {windowsError && <InlineAlert>{windowsError}</InlineAlert>}
        {WINDOW_KINDS.map(({ kind, label, hint }) => (
          <div className="surv__windows" key={kind}>
            <h5 className="surv__windows-title">{label}</h5>
            <p className="surv__note">{hint}</p>
            {windowsDraft[kind].length === 0 && (
              <p className="surv__muted">Aucune plage : alertes toute la journée.</p>
            )}
            {windowsDraft[kind].map((range, index) => (
              <div className="surv__window-row" key={`${kind}-${index}`}>
                <Input
                  size="md"
                  type="time"
                  value={range.start}
                  aria-label={`${label} — début de la plage ${index + 1}`}
                  onChange={(event) => setWindowPart(kind, index, 'start', event.target.value)}
                />
                <span>à</span>
                <Input
                  size="md"
                  type="time"
                  value={range.end}
                  aria-label={`${label} — fin de la plage ${index + 1}`}
                  onChange={(event) => setWindowPart(kind, index, 'end', event.target.value)}
                />
                <Button
                  variant="ghost"
                  type="button"
                  aria-label={`${label} — retirer la plage ${index + 1}`}
                  onClick={() => removeWindow(kind, index)}
                >
                  Retirer
                </Button>
              </div>
            ))}
            <div className="surv__footer">
              <Button
                variant="secondary"
                type="button"
                aria-label={`Ajouter une plage — ${label}`}
                onClick={() => addWindow(kind)}
                disabled={windowsDraft[kind].length >= MAX_WINDOWS}
              >
                Ajouter une plage
              </Button>
              <Button
                type="button"
                aria-label={`Enregistrer les plages — ${label}`}
                onClick={() => saveWindows(kind)}
                loading={savingWindows === kind}
              >
                Enregistrer les plages
              </Button>
            </div>
          </div>
        ))}
      </section>

      {ConfirmDialogRenderer}
    </div>
  );
};

export default SurveillanceSettings;
