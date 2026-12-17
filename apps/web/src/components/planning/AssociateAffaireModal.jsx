import './AssociateAffaireModal.css';

import { Briefcase } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  FormField,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
} from '@/design-system';

import useAffaireOperations from '../../hooks/useAffaireOperations';
import useLocations from '../../hooks/useLocations';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { getDefaultTaskLocation } from '../../utils/taskLocation';
import AffaireSelect from '../ui/AffaireSelect';
import LocationSelect from '../ui/LocationSelect';

const SKIP_REASON_LABELS = {
  already_linked: 'Déjà liée à une affaire',
  duplicate_ignored: 'Doublon ignoré',
  not_found: 'Introuvable ou supprimée',
};

function getSkipReasonLabel(reason) {
  return SKIP_REASON_LABELS[reason] || 'Raison non communiquée';
}

function getExistingLocation(task) {
  return String(task?.locationAddress ?? task?.location_address ?? '').trim();
}

function getExistingClient(task) {
  return String(task?.clientName ?? task?.client_name ?? '').trim();
}

function normalizeSkipped(skipped, tasks) {
  if (!Array.isArray(skipped)) return [];
  const titles = new Map((tasks || []).map((task) => [String(task.id), task.title || '']));
  return skipped
    .map((entry) => {
      if (typeof entry === 'string' || typeof entry === 'number') {
        const id = String(entry);
        return { id, title: titles.get(id) || '', reason: 'unknown', affaire_num: null };
      }
      const id = String(entry?.id ?? '');
      return {
        id,
        title: entry?.title || titles.get(id) || '',
        reason: entry?.reason || 'unknown',
        affaire_num: entry?.affaire_num || entry?.affaireNum || null,
        duplicate_title: entry?.duplicate_title || entry?.duplicateTitle || '',
      };
    })
    .filter((item) => item.id);
}

function normalizeDuplicates(duplicates, tasks) {
  if (!Array.isArray(duplicates)) return [];
  const titles = new Map((tasks || []).map((task) => [String(task.id), task.title || '']));
  return duplicates
    .map((entry) => {
      const taskId = String(entry?.task_id ?? entry?.taskId ?? '');
      const existing = entry?.existing_task || entry?.existingTask || {};
      const existingId = String(existing.id ?? '');
      return {
        task_id: taskId,
        task_title: entry?.task_title || entry?.taskTitle || titles.get(taskId) || '',
        date: entry?.date || '',
        section: entry?.section || '',
        existing_task: {
          id: existingId,
          title: existing.title || '',
          date: existing.date || '',
          section: existing.section || '',
          affaire_num: existing.affaire_num || existing.affaireNum || null,
          operation_id: existing.operation_id ?? existing.operationId ?? null,
        },
      };
    })
    .filter((item) => item.task_id && item.existing_task.id);
}

function normalizeMerged(merged, tasks) {
  if (!Array.isArray(merged)) return [];
  const titles = new Map((tasks || []).map((task) => [String(task.id), task.title || '']));
  return merged
    .map((entry) => {
      const id = String(entry?.id ?? '');
      return {
        id,
        title: entry?.title || titles.get(id) || '',
        targetId: entry?.target_id || entry?.targetId || '',
        targetTitle: entry?.target_title || entry?.targetTitle || '',
      };
    })
    .filter((item) => item.id);
}

export default function AssociateAffaireModal({ tasks = [], onClose, onDone }) {
  const toast = useToast();
  const [affaires, setAffaires] = useState([]);
  const [loadingAffaires, setLoadingAffaires] = useState(true);
  const [loadError, setLoadError] = useState('');
  const { locations, loading: loadingLocations, error: locationsError } = useLocations();
  const [selectedAffaire, setSelectedAffaire] = useState(null);
  const [operationId, setOperationId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [result, setResult] = useState(null);
  const [locationMode, setLocationMode] = useState('keep');
  const [customLocation, setCustomLocation] = useState('');
  const [duplicates, setDuplicates] = useState([]);
  const [duplicatesLoading, setDuplicatesLoading] = useState(false);
  const [duplicatesError, setDuplicatesError] = useState('');
  const [duplicateAction, setDuplicateAction] = useState('');
  const [duplicateCheckNonce, setDuplicateCheckNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadingAffaires(true);
    setLoadError('');
    api
      .getAffaires()
      .then((data) => {
        if (active) setAffaires(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (active) setLoadError('Impossible de charger les affaires.');
      })
      .finally(() => {
        if (active) setLoadingAffaires(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const {
    operations: affaireOperations,
    loading: operationsLoading,
    error: operationsError,
  } = useAffaireOperations(selectedAffaire?.id);

  const defaultLocation = useMemo(
    () => getDefaultTaskLocation(selectedAffaire, affaireOperations, operationId),
    [selectedAffaire, affaireOperations, operationId],
  );
  const hasExistingLocation = useMemo(
    () => tasks.some((task) => getExistingLocation(task)),
    [tasks],
  );
  useEffect(() => {
    if (!selectedAffaire || tasks.length === 0) {
      setDuplicates([]);
      setDuplicatesLoading(false);
      setDuplicatesError('');
      setDuplicateAction('');
      return undefined;
    }
    let active = true;
    setDuplicates([]);
    setDuplicatesLoading(true);
    setDuplicatesError('');
    setDuplicateAction('');
    api
      .getAssociationDuplicates({
        taskIds: tasks.map((task) => task.id),
        affaire_num: selectedAffaire.numeroAffaire,
        operation_id: operationId ? Number(operationId) : null,
      })
      .then((data) => {
        if (!active) return;
        setDuplicates(normalizeDuplicates(data?.duplicates, tasks));
      })
      .catch(() => {
        if (!active) return;
        setDuplicates([]);
        setDuplicatesError('Impossible de vérifier les doublons.');
      })
      .finally(() => {
        if (active) setDuplicatesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedAffaire, operationId, tasks, duplicateCheckNonce]);

  const previewTasks = useMemo(() => {
    if (!selectedAffaire) return [];
    const affaireClient = String(selectedAffaire.client || '').trim();
    const overrideLocation = customLocation.trim();
    return tasks.map((task) => {
      const existingLocation = getExistingLocation(task);
      const existingClient = getExistingClient(task);
      return {
        id: task.id,
        title: task.title || `Tâche ${task.id}`,
        client: existingClient || affaireClient,
        clientKept: Boolean(existingClient),
        location:
          locationMode === 'custom' ? overrideLocation : existingLocation || defaultLocation,
        locationKept: locationMode !== 'custom' && Boolean(existingLocation),
      };
    });
  }, [tasks, selectedAffaire, locationMode, customLocation, defaultLocation]);
  const isLocationMissing = locationMode === 'custom' && !customLocation.trim();
  const isDuplicateChoiceMissing = duplicates.length > 0 && !duplicateAction;
  const keepLocationLabel = hasExistingLocation
    ? tasks.length === 1
      ? 'Garder le lieu existant'
      : 'Garder les lieux existants'
    : 'Utiliser le lieu par défaut';
  const hasMissingExistingLocation =
    hasExistingLocation && tasks.some((task) => !getExistingLocation(task));

  const handleSelectAffaire = (affaire) => {
    setSelectedAffaire(affaire);
    setOperationId('');
    setSubmitError('');
    setLocationMode('keep');
    setCustomLocation('');
  };

  const handleSelectCustomLocation = () => {
    setLocationMode('custom');
    if (!customLocation.trim()) {
      const firstExistingLocation = tasks.map(getExistingLocation).find(Boolean);
      setCustomLocation(defaultLocation || firstExistingLocation || '');
    }
  };

  const handleSubmit = async () => {
    if (!selectedAffaire || isLocationMissing) return;
    if (duplicatesLoading || duplicatesError) return;
    if (duplicates.length > 0 && !duplicateAction) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const payload = {
        taskIds: tasks.map((t) => t.id),
        affaire_num: selectedAffaire.numeroAffaire,
        operation_id: operationId ? Number(operationId) : null,
      };
      if (locationMode === 'custom') payload.location_address = customLocation.trim();
      if (duplicates.length > 0) payload.duplicate_action = duplicateAction;
      const response = await api.associateTasksAffaire(payload);
      const updated = response?.updated ?? tasks.length;
      const skipped = normalizeSkipped(response?.skipped, tasks);
      const merged = normalizeMerged(response?.merged, tasks);
      if (skipped.length === 0 && merged.length === 0) {
        toast.success(`${updated} tâche(s) associée(s) à ${selectedAffaire.numeroAffaire}`);
        onDone?.();
        onClose?.();
        return;
      }
      setResult({ updated, skipped, merged, affaireNum: selectedAffaire.numeroAffaire });
      if (updated > 0) {
        toast.success(`${updated} tâche(s) associée(s) à ${selectedAffaire.numeroAffaire}`);
      }
      if (merged.length > 0) {
        toast.success(`${merged.length} doublon(s) fusionné(s) avec une tâche existante.`);
      }
      if (skipped.length > 0) {
        toast.warning(`${skipped.length} tâche(s) ignorée(s).`);
      }
    } catch (e) {
      const message = e?.message || "Impossible d'associer l'affaire.";
      if (e?.response?.status === 409) {
        const conflictDuplicates = Array.isArray(e.response.data?.duplicates)
          ? e.response.data.duplicates
          : [];
        const normalizedDuplicates = normalizeDuplicates(conflictDuplicates, tasks);
        if (normalizedDuplicates.length > 0) {
          setDuplicates(normalizedDuplicates);
          setDuplicateAction('');
        }
      }
      setSubmitError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (result) {
      onDone?.();
    }
    onClose?.();
  };

  const visibleTasks = tasks.slice(0, 5);
  const remaining = tasks.length - visibleTasks.length;

  return (
    <Modal open onClose={handleClose} size="lg">
      <ModalHeader icon={<Briefcase size={18} />} onClose={handleClose}>
        Associer une affaire
      </ModalHeader>
      <ModalBody className="aam-body">
        {result ? (
          <div className="aam-result" role="status" aria-live="polite">
            <p className="aam-result-summary">
              {result.updated > 0
                ? `${result.updated} tâche(s) associée(s) à ${result.affaireNum}.`
                : `Aucune tâche n'a été associée à ${result.affaireNum}.`}
            </p>
            {result.merged.length > 0 && (
              <p className="aam-result-summary">
                {`${result.merged.length} doublon(s) fusionné(s) avec une tâche existante.`}
              </p>
            )}
            {result.skipped.length > 0 && (
              <div className="aam-skipped">
                <h4 className="aam-skipped-title">Tâches ignorées ({result.skipped.length})</h4>
                <ul className="aam-skipped-list">
                  {result.skipped.map((item) => (
                    <li key={item.id} className="aam-skipped-item">
                      <div className="aam-skipped-task">
                        <span className="aam-skipped-name">{item.title || `Tâche ${item.id}`}</span>
                        {item.reason === 'already_linked' && item.affaire_num && (
                          <span className="aam-skipped-detail">
                            Affaire actuelle : {item.affaire_num}
                          </span>
                        )}
                        {item.reason === 'duplicate_ignored' && item.duplicate_title && (
                          <span className="aam-skipped-detail">
                            Doublon de : {item.duplicate_title}
                          </span>
                        )}
                      </div>
                      <span className={`aam-skipped-reason is-${item.reason}`}>
                        {getSkipReasonLabel(item.reason)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.merged.length > 0 && (
              <div className="aam-skipped">
                <h4 className="aam-skipped-title">Doublons fusionnés ({result.merged.length})</h4>
                <ul className="aam-skipped-list">
                  {result.merged.map((item) => (
                    <li key={item.id} className="aam-skipped-item">
                      <div className="aam-skipped-task">
                        <span className="aam-skipped-name">{item.title || `Tâche ${item.id}`}</span>
                        {item.targetTitle && (
                          <span className="aam-skipped-detail">
                            Fusionnée avec : {item.targetTitle}
                          </span>
                        )}
                      </div>
                      <span className="aam-skipped-reason is-merged">Fusionnée</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <>
            <p className="aam-intro">
              {tasks.length === 1
                ? 'Associer cette tâche à une affaire :'
                : `Associer ${tasks.length} tâches à une affaire :`}
            </p>
            {!selectedAffaire && (
              <ul className="aam-task-list">
                {visibleTasks.map((task) => (
                  <li key={task.id}>{task.title || 'Tâche sans titre'}</li>
                ))}
                {remaining > 0 && <li className="aam-task-more">+ {remaining} autre(s)</li>}
              </ul>
            )}

            {submitError && (
              <p className="aam-error" role="alert">
                {submitError}
              </p>
            )}

            <FormField className="aam-field" label="Affaire" required>
              <AffaireSelect
                value={selectedAffaire}
                onChange={(val, affaire) => {
                  if (affaire) {
                    handleSelectAffaire(affaire);
                  } else {
                    setSelectedAffaire(null);
                    setOperationId('');
                    setLocationMode('keep');
                    setCustomLocation('');
                  }
                }}
                affaires={affaires}
                loading={loadingAffaires}
                error={loadError}
                placeholder="Rechercher une affaire…"
              />
            </FormField>

            {selectedAffaire && (
              <FormField className="aam-field" label="Opération / bon de livraison">
                <Select
                  value={operationId}
                  onChange={(e) => setOperationId(e.target.value)}
                  disabled={operationsLoading || !!operationsError}
                >
                  <option value="">Affaire entière (sans opération)</option>
                  {affaireOperations.map((operation) => (
                    <option key={operation.id} value={operation.id}>
                      {operation.name}
                      {operation.blFilename ? ` — ${operation.blFilename}` : ''}
                    </option>
                  ))}
                </Select>
                {operationsError && (
                  <p className="aam-error" role="alert">
                    {operationsError}
                  </p>
                )}
              </FormField>
            )}

            {selectedAffaire && (
              <div className="aam-preview">
                <h4 className="aam-preview-title">Aperçu avant validation</h4>
                <div className="aam-preview-summary">
                  <div className="aam-preview-row">
                    <span className="aam-preview-label">Client de l'affaire</span>
                    <span className="aam-preview-value">
                      {selectedAffaire.client || 'Non renseigné'}
                    </span>
                  </div>
                  <div className="aam-preview-row">
                    <span className="aam-preview-label">Lieu par défaut</span>
                    <span className="aam-preview-value">
                      {defaultLocation || 'Aucun lieu par défaut'}
                    </span>
                  </div>
                </div>
                <fieldset className="aam-location-choice">
                  <legend className="aam-preview-label">Lieu à appliquer</legend>
                  <label className="aam-location-option">
                    <input
                      type="radio"
                      name="aam-location-mode"
                      value="keep"
                      checked={locationMode === 'keep'}
                      onChange={() => setLocationMode('keep')}
                    />
                    <span>{keepLocationLabel}</span>
                  </label>
                  <label className="aam-location-option">
                    <input
                      type="radio"
                      name="aam-location-mode"
                      value="custom"
                      checked={locationMode === 'custom'}
                      onChange={handleSelectCustomLocation}
                    />
                    <span>Choisir un autre lieu</span>
                  </label>
                  {locationMode === 'custom' && (
                    <LocationSelect
                      value={customLocation}
                      onChange={(val) => setCustomLocation(val || '')}
                      locations={locations}
                      loading={loadingLocations}
                      error={locationsError}
                      placeholder={defaultLocation || 'Adresse du lieu…'}
                      valueKey="address"
                      size="sm"
                      aria-label="Autre lieu"
                    />
                  )}
                  {locationMode === 'keep' && hasMissingExistingLocation && defaultLocation && (
                    <p className="aam-location-hint">
                      Les tâches sans lieu existant recevront le lieu par défaut.
                    </p>
                  )}
                  {isLocationMissing && (
                    <p className="aam-location-error" role="alert">
                      Saisissez l'adresse du lieu à appliquer.
                    </p>
                  )}
                </fieldset>
                {duplicatesLoading && (
                  <p className="aam-duplicates-loading" role="status">
                    Vérification des doublons…
                  </p>
                )}
                {duplicatesError && (
                  <div className="aam-duplicates-error" role="alert">
                    <span>{duplicatesError}</span>
                    <Button
                      variant="ghost"
                      type="button"
                      size="sm"
                      onClick={() => setDuplicateCheckNonce((n) => n + 1)}
                    >
                      Réessayer
                    </Button>
                  </div>
                )}
                {!duplicatesLoading && !duplicatesError && duplicates.length > 0 && (
                  <fieldset className="aam-duplicates" aria-label="Doublons détectés">
                    <legend className="aam-duplicates-title">
                      Doublons détectés ({duplicates.length})
                    </legend>
                    <p className="aam-duplicates-hint">
                      Ces tâches ont déjà le même jour, le même type et la même affaire ou opération
                      :
                    </p>
                    <ul className="aam-duplicates-list">
                      {duplicates.map((duplicate) => (
                        <li key={duplicate.task_id} className="aam-duplicate-item">
                          <span className="aam-duplicates-task">
                            {duplicate.task_title || `Tâche ${duplicate.task_id}`}
                          </span>
                          <span className="aam-duplicates-detail">
                            Existe déjà :{' '}
                            {duplicate.existing_task?.title ||
                              `Tâche ${duplicate.existing_task?.id || ''}`}
                            {duplicate.date ? ` · ${duplicate.date}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="aam-duplicate-choice">
                      <span className="aam-preview-label">Que faire de ces doublons ?</span>
                      <label className="aam-location-option">
                        <input
                          type="radio"
                          name="aam-duplicate-action"
                          value="ignore"
                          checked={duplicateAction === 'ignore'}
                          onChange={() => setDuplicateAction('ignore')}
                        />
                        <span>Ignorer les doublons</span>
                      </label>
                      <label className="aam-location-option">
                        <input
                          type="radio"
                          name="aam-duplicate-action"
                          value="merge"
                          checked={duplicateAction === 'merge'}
                          onChange={() => setDuplicateAction('merge')}
                        />
                        <span>Fusionner les doublons</span>
                      </label>
                    </div>
                    <p className="aam-duplicates-hint">
                      {duplicateAction === 'ignore'
                        ? 'Les tâches en doublon restent sans affaire.'
                        : duplicateAction === 'merge'
                          ? 'Les tâches en doublon seront fusionnées avec la tâche existante.'
                          : 'Choisissez une action pour continuer.'}
                    </p>
                  </fieldset>
                )}
                <div className="aam-preview-tasks">
                  <div className="aam-preview-tasks-title">
                    Résultat par tâche ({previewTasks.length})
                  </div>
                  <ul className="aam-preview-list" aria-label="Aperçu des tâches">
                    {previewTasks.map((task) => (
                      <li key={task.id} className="aam-preview-item">
                        <span className="aam-preview-task-name">{task.title}</span>
                        <span className="aam-preview-task-line">
                          Client : {task.client || 'Non renseigné'}
                          {task.clientKept ? ' (existant conservé)' : ''}
                        </span>
                        <span className="aam-preview-task-line">
                          Lieu : {task.location || 'Non renseigné'}
                          {task.locationKept ? ' (existant conservé)' : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </>
        )}
      </ModalBody>
      <ModalFooter>
        {result ? (
          <Button variant="primary" onClick={handleClose}>
            Fermer
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={submitting}>
              Annuler
            </Button>
            <Button
              variant="primary"
              onClick={handleSubmit}
              disabled={
                !selectedAffaire ||
                submitting ||
                isLocationMissing ||
                duplicatesLoading ||
                Boolean(duplicatesError) ||
                isDuplicateChoiceMissing
              }
            >
              {submitting ? 'Association…' : `Associer (${tasks.length})`}
            </Button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}
