// ═══════════════════════════════════════════════════════════════
// PlatesPanel.jsx — Plaques lues par les caméras
// ═══════════════════════════════════════════════════════════════
// Liste branchée sur GET /api/video/plates. Les lectures viennent de l'API :
// aucun modèle ne lit encore l'image 1080p.

import './PlatesPanel.css';

import { Calendar, ScanLine } from 'lucide-react';
import { useEffect, useState } from 'react';

import { DateField, SearchBar, Spinner, Table } from '@/design-system';

import api from '../../utils/api';

const todayIso = () => new Date().toISOString().slice(0, 10);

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

const PlatesPanel = () => {
  const [date, setDate] = useState(todayIso);
  const [plate, setPlate] = useState('');
  const [plates, setPlates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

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
            La lecture automatique n&apos;est pas encore installée : les plaques arrivent par
            l&apos;API.
          </p>
        </div>
      )}

      {plates.length > 0 && (
        <Table className="plates__table">
          <thead>
            <tr>
              <th>Plaque</th>
              <th>Caméra</th>
              <th>Heure</th>
              <th>Vues</th>
              <th>Confiance</th>
            </tr>
          </thead>
          <tbody>
            {plates.map((row) => (
              <tr key={row.id}>
                <td>
                  <code className="plates__plate">{row.plate}</code>
                </td>
                <td>{row.cameraName || `Caméra ${row.cameraId}`}</td>
                <td>{formatPlateMoment(row.detectedAt)}</td>
                <td>{row.hits}</td>
                <td>{typeof row.score === 'number' ? `${Math.round(row.score * 100)} %` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
};

export default PlatesPanel;
