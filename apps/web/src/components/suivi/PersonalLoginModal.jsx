/* ═══════════════════════════════════════════════════════════════
   PersonalLoginModal — Modal d'authentification personnelle
   Permet à un utilisateur du compte Equipe de s'authentifier
   comme personnel pour accéder à ses données
   ═══════════════════════════════════════════════════════════════ */

import './PersonalLoginModal.css';

import { Eye, EyeOff, Lock, LogIn } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  PersonnelSelect,
} from '@/design-system';

import { usePersonalAuth } from '../../contexts/PersonalAuthContext.jsx';
import usePersonnelFavorites from '../../hooks/usePersonnelFavorites';

function PersonalLoginModal({ personnel = [], isOpen, onClose }) {
  const { authenticatePersonal, authError, authLoading, clearError } = usePersonalAuth();
  const { getPersonName } = usePersonnelFavorites();

  const [selectedPersonId, setSelectedPersonId] = useState('');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState('pin'); // 'pin' | 'password'
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPin('');
      setPassword('');
      setSelectedPersonId('');
      setAuthMode('pin');
      setShowPassword(false);
      clearError();
    }
  }, [isOpen, clearError]);

  const handleAuthModeChange = (mode) => {
    setAuthMode(mode);
    setPin('');
    setPassword('');
    clearError();
  };

  const handleLogin = async () => {
    if (!selectedPersonId) {
      return;
    }

    const result = await authenticatePersonal(Number(selectedPersonId), {
      pin: authMode === 'pin' ? pin : '',
      password: authMode === 'password' ? password : '',
    });

    if (result && result.success) {
      onClose();
    }
  };

  const isFormValid =
    selectedPersonId &&
    ((authMode === 'pin' && pin.length === 4) || (authMode === 'password' && password.length > 0));

  const selectedPersonName = useMemo(() => {
    const person = personnel.find((p) => p.id === Number(selectedPersonId));
    return person ? getPersonName(person) : '';
  }, [personnel, selectedPersonId, getPersonName]);

  return (
    <Modal open={isOpen} onClose={onClose} size="sm">
      <ModalHeader icon={<Lock size={18} />} onClose={onClose}>
        Accès Personnel — Planning et Suivi
      </ModalHeader>
      <ModalBody>
        <div className="personal-login-modal">
          <p className="personal-login-description">
            Entrez votre PIN (4 chiffres) ou mot de passe pour accéder à vos données.
          </p>

          {/* Sélection du personnel */}
          <div className="form-field">
            <label id="personal-login-personnel-label" className="form-label">
              Personnel
            </label>
            <PersonnelSelect
              id="personnel-select"
              aria-labelledby="personal-login-personnel-label"
              value={selectedPersonId}
              onChange={(val) => {
                setSelectedPersonId(val || '');
                clearError();
              }}
              persons={personnel}
              placeholder="— Sélectionnez un personnel —"
              disabled={authLoading}
              allowClear={false}
            />
          </div>

          {selectedPersonName && (
            <div className="selected-person-info">
              <strong>{selectedPersonName}</strong>
            </div>
          )}

          {/* Onglets PIN/Mot de passe */}
          <div className="auth-mode-tabs">
            <Button
              type="button"
              className={`auth-tab ${authMode === 'pin' ? 'active' : ''}`}
              onClick={() => handleAuthModeChange('pin')}
              disabled={authLoading}
            >
              Code PIN
            </Button>
            <Button
              type="button"
              className={`auth-tab ${authMode === 'password' ? 'active' : ''}`}
              onClick={() => handleAuthModeChange('password')}
              disabled={authLoading}
            >
              Mot de passe
            </Button>
          </div>

          {/* Champ PIN */}
          {authMode === 'pin' && (
            <div className="form-field">
              <label htmlFor="pin-input" className="form-label">
                Code PIN (4 chiffres)
              </label>
              <Input
                id="pin-input"
                size="md"
                type="text"
                inputMode="numeric"
                placeholder="0000"
                maxLength="4"
                value={pin}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^\d]/g, '');
                  setPin(val);
                  if (authError) clearError();
                }}
                disabled={authLoading}
                className="pin-input"
              />
            </div>
          )}

          {/* Champ Mot de passe */}
          {authMode === 'password' && (
            <div className="form-field">
              <label htmlFor="password-input" className="form-label">
                Mot de passe
              </label>
              <div className="password-input-wrapper">
                <Input
                  id="password-input"
                  size="md"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Entrez votre mot de passe"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (authError) clearError();
                  }}
                  disabled={authLoading}
                  className="password-input"
                />
                <Button
                  type="button"
                  className="toggle-password-btn"
                  onClick={() => setShowPassword(!showPassword)}
                  disabled={authLoading}
                  aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </Button>
              </div>
            </div>
          )}

          {/* Message d'erreur */}
          {authError && <div className="error-message">{authError}</div>}

          {/* Info d'aide */}
          <div className="modal-info">
            <Lock size={14} />
            <span>Vos données personnelles sont protégées et filtrées.</span>
          </div>
        </div>
      </ModalBody>
      <ModalFooter align="end">
        <Button variant="ghost" onClick={onClose} disabled={authLoading}>
          Annuler
        </Button>
        <Button
          variant="primary"
          onClick={handleLogin}
          disabled={!isFormValid || authLoading}
          loading={authLoading}
        >
          <LogIn size={16} />
          Accéder
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default PersonalLoginModal;
