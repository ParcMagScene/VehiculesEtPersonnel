/**
 * SAVImportUpload — Étape 1 : drag-drop ou sélection d'un export texte LocMat.
 * Lance le preview et passe le résultat au parent via `onPreviewReady`.
 *
 * Usage :
 *   <SAVImportUpload onPreviewReady={(file, previewResp) => ...} />
 */
import { FileText, Upload } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';

import { Button, InlineAlert, Input, Spinner } from '@/design-system';

import api from '../../utils/api';

export default function SAVImportUpload({ onPreviewReady }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFiles = useCallback((files) => {
    if (!files || files.length === 0) return;
    const f = files[0];
    if (!/\.(csv|txt)$/i.test(f.name)) {
      setError('Veuillez sélectionner un fichier .csv ou .txt exporté depuis LocMat');
      return;
    }
    setError(null);
    setFile(f);
  }, []);

  const onDrop = useCallback(
    (e) => {
      e.preventDefault();
      setDragOver(false);
      handleFiles(e.dataTransfer.files);
    },
    [handleFiles],
  );

  const launchPreview = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await api.savImportPreview(file);
      if (!resp.success) throw new Error(resp.error || 'Erreur preview');
      onPreviewReady(file, resp);
    } catch (e) {
      setError(e.message || 'Erreur lors du preview');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="u-dyn-padding" style={{ '--u-padding': '16px' }}>
      <h3 className="u-dyn-margin" style={{ '--u-margin': '0 0 12px 0' }}>
        Import SAV depuis LocMat
      </h3>
      <p className="u-dyn-color" style={{ marginTop: 0, '--u-color': '#666', fontSize: 14 }}>
        Glissez-déposez un fichier .csv ou .txt exporté depuis LocMat, ou cliquez pour sélectionner.
        <br />
        Colonnes attendues (export tabulé ou séparé par ;/,) :{' '}
        <code>Code Libre;Code Article;Nom Article;Numéro de série;Début;Fin;Coût;A</code>
      </p>

      <div
        className="u-dyn-border u-dyn-padding u-dyn-background"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        style={{
          '--u-border': '2px dashed ' + (dragOver ? '#3b82f6' : '#d1d5db'),
          borderRadius: 8,
          '--u-padding': '32px',
          textAlign: 'center',
          cursor: 'pointer',
          '--u-background': dragOver ? '#eff6ff' : '#f9fafb',
          transition: 'border-color 0.15s, background-color 0.15s',
        }}
      >
        <Upload size={32} color="#6b7280" style={{ marginBottom: 8 }} />
        <div className="u-dyn-color" style={{ fontSize: 14, '--u-color': '#374151' }}>
          {file ? (
            <>
              <FileText size={16} style={{ verticalAlign: 'middle' }} />{' '}
              <strong>{file.name}</strong>{' '}
              <span className="u-dyn-color" style={{ '--u-color': '#9ca3af' }}>
                ({Math.round(file.size / 1024)} Ko)
              </span>
            </>
          ) : (
            'Cliquer ou glisser un export LocMat .csv ou .txt ici'
          )}
        </div>
        <Input
          ref={inputRef}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          style={{ display: 'none' }}
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      {error && (
        <div style={{ marginTop: 12 }}>
          <InlineAlert type="error">{error}</InlineAlert>
        </div>
      )}

      <div
        className="u-dyn-gap"
        style={{ marginTop: 16, display: 'flex', '--u-gap': '8px', justifyContent: 'flex-end' }}
      >
        <Button variant="primary" disabled={!file || loading} onClick={launchPreview}>
          {loading ? <Spinner size="sm" /> : 'Analyser le fichier'}
        </Button>
      </div>
    </div>
  );
}
