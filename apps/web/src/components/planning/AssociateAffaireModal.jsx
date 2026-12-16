import './AssociateAffaireModal.css';

import { Briefcase, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  FormField,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
} from '@/design-system';

import useAffaireOperations from '../../hooks/useAffaireOperations';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import AffaireBadge from '../AffaireBadge';

export default function AssociateAffaireModal({ tasks = [], onClose, onDone }) {
  const toast = useToast();
  const [affaires, setAffaires] = useState([]);
  const [loadingAffaires, setLoadingAffaires] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedAffaire, setSelectedAffaire] = useState(null);
  const [operationId, setOperationId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const pickerRef = useRef(null);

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

  useEffect(() => {
    const handleClick = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const filteredAffaires = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return affaires.slice(0, 30);
    return affaires
      .filter(
        (a) =>
          (a.numeroAffaire || '').toLowerCase().includes(q) ||
          (a.client || '').toLowerCase().includes(q) ||
          (a.nom || '').toLowerCase().includes(q) ||
          (a.titre || '').toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [affaires, search]);

  const {
    operations: affaireOperations,
    loading: operationsLoading,
    error: operationsError,
  } = useAffaireOperations(selectedAffaire?.id);

  const handleSelectAffaire = (affaire) => {
    setSelectedAffaire(affaire);
    setOperationId('');
    setSearch('');
    setDropdownOpen(false);
    setSubmitError('');
  };

  const handleSubmit = async () => {
    if (!selectedAffaire) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const result = await api.associateTasksAffaire({
        taskIds: tasks.map((t) => t.id),
        affaire_num: selectedAffaire.numeroAffaire,
        operation_id: operationId ? Number(operationId) : null,
      });
      const updated = result?.updated ?? tasks.length;
      toast.success(`${updated} tâche(s) associée(s) à ${selectedAffaire.numeroAffaire}`);
      onDone?.();
      onClose?.();
    } catch (e) {
      const message = e?.message || "Impossible d'associer l'affaire.";
      setSubmitError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const visibleTasks = tasks.slice(0, 5);
  const remaining = tasks.length - visibleTasks.length;

  return (
    <Modal open onClose={onClose} size="md">
      <ModalHeader icon={<Briefcase size={18} />} onClose={onClose}>
        Associer une affaire
      </ModalHeader>
      <ModalBody className="aam-body">
        <p className="aam-intro">
          {tasks.length === 1
            ? 'Associer cette tâche à une affaire :'
            : `Associer ${tasks.length} tâches à une affaire :`}
        </p>
        <ul className="aam-task-list">
          {visibleTasks.map((task) => (
            <li key={task.id}>{task.title || 'Tâche sans titre'}</li>
          ))}
          {remaining > 0 && <li className="aam-task-more">+ {remaining} autre(s)</li>}
        </ul>

        {submitError && (
          <p className="aam-error" role="alert">
            {submitError}
          </p>
        )}

        <FormField className="aam-field" label="Affaire" required>
          {selectedAffaire ? (
            <div className="aam-selected">
              <AffaireBadge numero={selectedAffaire.numeroAffaire} type={selectedAffaire.type} />
              <span className="aam-selected-client">
                {selectedAffaire.client || selectedAffaire.nom || ''}
              </span>
              <Button
                variant="ghost"
                type="button"
                className="aam-clear"
                onClick={() => {
                  setSelectedAffaire(null);
                  setOperationId('');
                }}
                aria-label="Changer d'affaire"
              >
                <X size={13} />
              </Button>
            </div>
          ) : (
            <div className="aam-picker" ref={pickerRef}>
              <div className="aam-search-wrap">
                <Search size={14} className="aam-search-icon" />
                <Input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setDropdownOpen(true);
                  }}
                  onFocus={() => setDropdownOpen(true)}
                  placeholder="Rechercher une affaire…"
                  className="aam-search"
                  autoFocus
                />
              </div>
              {dropdownOpen && (
                <div className="aam-dropdown">
                  {loadingAffaires ? (
                    <div className="aam-empty">Chargement…</div>
                  ) : loadError ? (
                    <div className="aam-empty">{loadError}</div>
                  ) : filteredAffaires.length === 0 ? (
                    <div className="aam-empty">Aucune affaire trouvée</div>
                  ) : (
                    filteredAffaires.map((a) => (
                      <Button
                        variant="ghost"
                        type="button"
                        key={a.numeroAffaire}
                        className="aam-option"
                        onClick={() => handleSelectAffaire(a)}
                      >
                        <span className="aam-opt-num">{a.numeroAffaire}</span>
                        <span className="aam-opt-client">{a.client || a.nom || ''}</span>
                        {a.titre && <span className="aam-opt-titre">{a.titre}</span>}
                      </Button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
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
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose} disabled={submitting}>
          Annuler
        </Button>
        <Button variant="primary" onClick={handleSubmit} disabled={!selectedAffaire || submitting}>
          {submitting ? 'Association…' : `Associer (${tasks.length})`}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
