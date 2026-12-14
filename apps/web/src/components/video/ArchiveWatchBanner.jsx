// ═══════════════════════════════════════════════════════════════
// ArchiveWatchBanner.jsx — Surveillance des chemins d'archive
// Affiche le bloc `watch` du statut d'archive : chemins attendus, chemins
// arrêtés (absents du proxy ou sans enregistrement), espace libre.
// Réservé aux admins : la route `/api/video/archive/status` l'exige.
// ═══════════════════════════════════════════════════════════════

import './ArchiveWatchBanner.css';

import { AlertTriangle, CheckCircle, RefreshCw, VideoOff } from 'lucide-react';

import { Button } from '@/design-system';

import { useArchiveStatus } from '../../hooks/useArchiveStatus';

const STATE_LABELS = {
  absent: 'absent du proxy',
  sans_enregistrement: 'sans enregistrement',
  inconnu: 'état inconnu',
};

const MAX_NAMES = 6;

function formatTime(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

/** Date et heure du dernier fichier écrit, jour compris. */
function formatDay(ms) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ArchiveWatchBanner() {
  const { status, error, loading, refresh } = useArchiveStatus();

  if (loading && !status && !error) return null;

  const watch = status?.watch || null;
  const paths = Array.isArray(status?.paths) ? status.paths : [];
  const stateByName = new Map(paths.map((path) => [path.name, path.state]));
  const stopped = watch ? [...(watch.missing || []), ...(watch.notRecording || [])] : [];
  const checkedAt = formatTime(watch?.checkedAt);
  const freeGb = Number.isFinite(status?.freeGb) ? status.freeGb : null;
  // Preuve que l'archive écrit vraiment : le fichier le plus récent du disque.
  const lastWrittenMs = paths.reduce((newest, path) => {
    const time = path?.newestAt ? new Date(path.newestAt).getTime() : NaN;
    if (!Number.isFinite(time)) return newest;
    return newest === null || time > newest ? time : newest;
  }, null);
  const lastWritten = lastWrittenMs === null ? null : formatDay(lastWrittenMs);

  let variant = 'ok';
  if (!status || error) variant = 'error';
  else if (!status.enabled) variant = 'off';
  else if (stopped.length > 0) variant = 'alert';

  let title = '';
  let detail = '';
  let icon = <CheckCircle size={14} />;

  if (variant === 'error') {
    title = "État de l'archivage illisible";
    detail = watch?.error || error || 'Lecture impossible.';
    icon = <AlertTriangle size={14} />;
  } else if (variant === 'off') {
    title = 'Archivage désactivé sur ce serveur';
    detail = "Ce serveur n'enregistre pas les caméras (VIDEO_ARCHIVE_ENABLED=false).";
    icon = <VideoOff size={14} />;
  } else if (variant === 'alert') {
    const count = stopped.length;
    title = `${count} chemin${count > 1 ? 's' : ''} arrêté${count > 1 ? 's' : ''} sur ${watch.expected}`;
    detail = "L'archive ne reçoit plus ces flux.";
    icon = <AlertTriangle size={14} />;
  } else {
    title = `Archivage actif, ${watch.active}/${watch.expected} chemins`;
    detail = freeGb === null ? '' : `${freeGb} Go libres`;
  }

  return (
    <div
      className={`video-archive-watch video-archive-watch--${variant}`}
      role="status"
      aria-live="polite"
    >
      <span className="video-archive-watch__icon">{icon}</span>
      <span className="video-archive-watch__text">
        <strong>{title}</strong>
        {detail ? <span className="video-archive-watch__detail"> {detail}</span> : null}
        {lastWritten ? (
          <span className="video-archive-watch__detail">
            {' '}
            Dernier fichier écrit : {lastWritten}
          </span>
        ) : null}
      </span>
      {stopped.length > 0 && (
        <ul className="video-archive-watch__list">
          {stopped.slice(0, MAX_NAMES).map((name) => (
            <li key={name}>
              <code>{name}</code> {STATE_LABELS[stateByName.get(name)] || 'arrêté'}
            </li>
          ))}
          {stopped.length > MAX_NAMES && <li>+{stopped.length - MAX_NAMES} autre(s)</li>}
        </ul>
      )}
      {checkedAt && <span className="video-archive-watch__time">Vérifié à {checkedAt}</span>}
      <Button
        variant="ghost"
        size="xs"
        iconOnly
        className="video-archive-watch__refresh"
        onClick={() => refresh()}
        aria-label="Relire l'état de l'archivage"
        title="Relire l'état de l'archivage"
      >
        <RefreshCw size={14} />
      </Button>
    </div>
  );
}
