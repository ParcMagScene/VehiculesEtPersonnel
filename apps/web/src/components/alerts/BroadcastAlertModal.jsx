import './BroadcastAlertModal.css';

import { Megaphone, Search, Send, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  Checkbox,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  SegmentedControl,
  Select,
  Textarea,
} from '@/design-system';

import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';

const DURATION_OPTIONS = [
  { value: '5', label: '5 minutes' },
  { value: '15', label: '15 minutes' },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 heure' },
  { value: '120', label: '2 heures' },
  { value: '240', label: '4 heures' },
  { value: '480', label: '8 heures' },
  { value: '1440', label: '24 heures' },
];

function BroadcastAlertModal({ open, onClose }) {
  const [message, setMessage] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [targetMode, setTargetMode] = useState('all'); // 'all' | 'selected'
  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState('');
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setMessage('');
    setDurationMinutes('30');
    setTargetMode('all');
    setSelectedUserIds([]);
    setSearch('');
    setSubmitError('');
    setUsersError('');
    setLoadingUsers(true);
    api
      .getUsers()
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : data?.users || data?.data || [];
        setUsers(list.filter((user) => user && !user.isBlocked));
      })
      .catch((err) => {
        if (cancelled) return;
        setUsersError(err?.message || 'Impossible de charger la liste des utilisateurs.');
      })
      .finally(() => {
        if (!cancelled) setLoadingUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return users;
    return users.filter(
      (user) =>
        (user.name || '').toLowerCase().includes(query) ||
        (user.email || '').toLowerCase().includes(query),
    );
  }, [users, search]);

  const toggleUser = (id, checked) => {
    setSelectedUserIds((prev) => {
      if (checked) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((userId) => userId !== id);
    });
  };

  const selectAllVisible = () => {
    setSelectedUserIds((prev) => [...new Set([...prev, ...filteredUsers.map((user) => user.id)])]);
  };

  const clearSelection = () => setSelectedUserIds([]);

  const canSubmit =
    message.trim().length > 0 &&
    (targetMode === 'all' || selectedUserIds.length > 0) &&
    !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      await api.createBroadcastAlert({
        message: message.trim(),
        durationMinutes: Number(durationMinutes),
        targetAll: targetMode === 'all',
        userIds: targetMode === 'selected' ? selectedUserIds : [],
      });
      refreshBus.publish('broadcast-alerts');
      onClose();
    } catch (err) {
      setSubmitError(err?.message || "Erreur lors de la diffusion de l'alerte.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={submitting ? () => {} : onClose}
      size="md"
      className="broadcast-alert-modal"
    >
      <ModalHeader icon={<Megaphone size={18} />} onClose={submitting ? undefined : onClose}>
        Diffuser une alerte
      </ModalHeader>
      <ModalBody>
        <div className="broadcast-modal-form">
          <div className="broadcast-modal-field">
            <label htmlFor="broadcast-message">Message</label>
            <Textarea
              id="broadcast-message"
              size="md"
              rows={4}
              maxLength={500}
              value={message}
              placeholder="Écrivez le message à afficher aux utilisateurs…"
              onChange={(event) => setMessage(event.target.value)}
            />
            <span className="broadcast-modal-hint">{message.length}/500 caractères</span>
          </div>

          <div className="broadcast-modal-field">
            <label htmlFor="broadcast-duration">Durée de diffusion</label>
            <Select
              id="broadcast-duration"
              size="md"
              value={durationMinutes}
              onChange={(event) => setDurationMinutes(event.target.value)}
            >
              {DURATION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="broadcast-modal-field">
            <span className="broadcast-modal-label">Destinataires</span>
            <SegmentedControl
              label="Destinataires de l'alerte"
              value={targetMode}
              onChange={setTargetMode}
              options={[
                { value: 'all', label: 'Tous les utilisateurs' },
                { value: 'selected', label: 'Sélection' },
              ]}
            />
          </div>

          {targetMode === 'selected' && (
            <div className="broadcast-modal-recipients">
              <div className="broadcast-modal-search">
                <Input
                  size="md"
                  prefix={<Search size={16} />}
                  placeholder="Rechercher un utilisateur…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Rechercher un utilisateur"
                />
              </div>

              <div className="broadcast-modal-recipients-toolbar">
                <span>
                  <Users size={14} /> {selectedUserIds.length} sélectionné
                  {selectedUserIds.length > 1 ? 's' : ''}
                </span>
                <div className="broadcast-modal-recipients-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={selectAllVisible}
                    disabled={filteredUsers.length === 0}
                  >
                    Tout sélectionner
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearSelection}
                    disabled={selectedUserIds.length === 0}
                  >
                    Effacer
                  </Button>
                </div>
              </div>

              {loadingUsers ? (
                <p className="broadcast-modal-info">Chargement des utilisateurs…</p>
              ) : usersError ? (
                <p className="broadcast-modal-error" role="alert">
                  {usersError}
                </p>
              ) : filteredUsers.length === 0 ? (
                <p className="broadcast-modal-info">Aucun utilisateur trouvé.</p>
              ) : (
                <div
                  className="broadcast-modal-users"
                  role="group"
                  aria-label="Liste des utilisateurs"
                >
                  {filteredUsers.map((user) => (
                    <div key={user.id} className="broadcast-modal-user">
                      <Checkbox
                        checked={selectedUserIds.includes(user.id)}
                        onChange={(event) => toggleUser(user.id, event.target.checked)}
                        label={
                          <span className="broadcast-modal-user-label">
                            <strong>{user.name || user.email}</strong>
                            {user.name && user.email && (
                              <span className="broadcast-modal-user-email">{user.email}</span>
                            )}
                          </span>
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {submitError && (
            <p className="broadcast-modal-error" role="alert">
              {submitError}
            </p>
          )}

          <p className="broadcast-modal-note">
            L&apos;alerte s&apos;affiche en haut de l&apos;écran des destinataires pendant la durée
            choisie.
          </p>
        </div>
      </ModalBody>
      <ModalFooter align="end">
        <Button variant="ghost" onClick={onClose} disabled={submitting}>
          Annuler
        </Button>
        <Button variant="primary" onClick={handleSubmit} disabled={!canSubmit} loading={submitting}>
          <Send size={16} /> Diffuser
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default BroadcastAlertModal;
