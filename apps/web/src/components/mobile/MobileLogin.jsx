import './MobileLogin.css';
import './MobileSheet.css';

import { ChevronDown, Key, LogIn, Mail, User, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';

import { BottomSheet, Button, Card, FormField, InlineAlert, Input } from '@/design-system';

import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import AccessRequestModal from '../management/AccessRequestModal';

function MobileLogin({ onLogin }) {
  const toast = useToast();
  const [mode, setMode] = useState('login'); // 'login', 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showAccessRequest, setShowAccessRequest] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetFormEmail, setResetFormEmail] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetNewPasswordConfirm, setResetNewPasswordConfirm] = useState('');
  const [_resetFormName, setResetFormName] = useState('');
  const [resetError, setResetError] = useState('');
  const [users, setUsers] = useState([]);
  const [showUserList, setShowUserList] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);

  // Même liste publique que l'interface desktop, pour choisir un utilisateur
  // existant au lieu de saisir son email à la main.
  useEffect(() => {
    let alive = true;
    api
      .getUsersPublic()
      .then((data) => {
        if (alive) setUsers(Array.isArray(data) ? data : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const handleUserSelect = (user) => {
    setSelectedUser(user);
    setEmail(user.email || '');
    setShowUserList(false);
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      if (mode === 'register') {
        await api.register(email, name, password);
        setMode('login');
        setPassword('');
        setError('');
        toast.success('Compte créé avec succès ! Vous pouvez maintenant vous connecter.');
      } else {
        try {
          const data = await api.login(email, password);
          onLogin(data.user);
        } catch (loginErr) {
          // Vérifier si c'est une réinitialisation de mot de passe requise
          if (loginErr.response?.data?.error === 'PASSWORD_RESET_REQUIRED') {
            setResetFormEmail(loginErr.response.data.email || email);
            setShowResetPassword(true);
            setResetError('Votre compte nécessite une réinitialisation du mot de passe.');
            return;
          }
          throw loginErr;
        }
      }
    } catch (err) {
      setError(err.message || 'Erreur de connexion');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="mobile-login">
      <Card className="login-card">
        <div className="login-header">
          <div className="login-icon">
            {mode === 'register' ? <UserPlus size={32} /> : <LogIn size={32} />}
          </div>
          <h1>Connexion eM@g</h1>
          <p>{mode === 'register' ? 'Créer un compte' : 'Connectez-vous pour continuer'}</p>
          {mode === 'register' && (
            <small className="login-register-warning">⚠️ Email autorisé requis</small>
          )}
        </div>

        <form onSubmit={handleSubmit} className="login-form">
          {mode === 'register' && (
            <FormField className="form-group" label="Nom complet" htmlFor="name">
              <Input
                id="name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Votre nom"
                required
              />
            </FormField>
          )}

          {mode === 'login' && users.length > 0 && (
            <FormField className="form-group" label="Utilisateur">
              <Button
                variant="ghost"
                type="button"
                className="user-picker-button"
                onClick={() => setShowUserList(true)}
              >
                <User size={18} />
                <span className="user-picker-name">
                  {selectedUser ? selectedUser.name : 'Choisir un utilisateur'}
                </span>
                <ChevronDown size={18} />
              </Button>
            </FormField>
          )}

          <FormField className="form-group" label="Email" htmlFor="email">
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="votre@email.com"
              required
              autoComplete="email"
            />
          </FormField>

          <FormField className="form-group" label="Mot de passe" htmlFor="password">
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              minLength={6}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            />
          </FormField>

          {error && <InlineAlert>{error}</InlineAlert>}

          <Button variant="ghost" type="submit" className="login-button" disabled={isLoading}>
            {isLoading
              ? mode === 'register'
                ? 'Création...'
                : 'Connexion...'
              : mode === 'register'
                ? 'Créer le compte'
                : 'Se connecter'}
          </Button>

          <Button
            variant="ghost"
            type="button"
            className="toggle-mode-button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError('');
              setPassword('');
            }}
          >
            {mode === 'login' ? 'Créer un compte' : 'Déjà un compte ? Se connecter'}
          </Button>

          <Button
            variant="ghost"
            type="button"
            className="access-request-button"
            onClick={() => setShowAccessRequest(true)}
          >
            <Mail size={16} />
            Pas d'accès ? Faire une demande
          </Button>

          {mode === 'login' && (
            <Button
              variant="ghost"
              type="button"
              className="forgot-password-button"
              onClick={() => {
                setShowResetPassword(true);
                setResetFormEmail(email);
                setResetFormName('');
                setResetError('');
              }}
            >
              <Key size={16} />
              Réinitialiser le mot de passe
            </Button>
          )}
        </form>

        <div className="login-footer">
          <p>Interface mobile simplifiée</p>
        </div>
      </Card>

      {showAccessRequest && (
        <AccessRequestModal
          onClose={() => setShowAccessRequest(false)}
          onSuccess={() => {
            toast.success('Demande envoyée. Un administrateur la validera prochainement.');
          }}
        />
      )}

      <BottomSheet
        open={showUserList}
        onClose={() => setShowUserList(false)}
        title="👤 Choisir un utilisateur"
      >
        <div className="mobile-user-list">
          {users.map((user) => (
            <Button
              key={user.id}
              variant="ghost"
              type="button"
              className={`mobile-user-item${selectedUser?.id === user.id ? ' active' : ''}`}
              onClick={() => handleUserSelect(user)}
            >
              {user.name}
            </Button>
          ))}
        </div>
      </BottomSheet>

      {/* Modal Réinitialisation du mot de passe (reset direct) */}
      <BottomSheet
        open={showResetPassword}
        onClose={() => {
          setShowResetPassword(false);
          setResetError('');
        }}
        title="🔑 Réinitialiser le mot de passe"
      >
        <div className="mobile-sheet-form">
          <p className="mobile-sheet-desc">
            Votre compte a été réinitialisé par un administrateur. Choisissez votre nouveau mot de
            passe.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setResetError('');
              if (resetNewPassword.length < 8) {
                setResetError('Le mot de passe doit contenir au moins 8 caractères.');
                return;
              }
              if (resetNewPassword !== resetNewPasswordConfirm) {
                setResetError('Les deux mots de passe ne correspondent pas.');
                return;
              }
              setIsLoading(true);
              try {
                await api.selfResetPassword(resetFormEmail, resetNewPassword);
                setShowResetPassword(false);
                setResetNewPassword('');
                setResetNewPasswordConfirm('');
                setError('Mot de passe défini. Vous pouvez maintenant vous connecter.');
              } catch (err) {
                if (err?.response?.data?.message) {
                  setResetError(err.response.data.message);
                } else if (err?.response?.data?.error) {
                  setResetError(err.response.data.error);
                } else {
                  setResetError(err.message || 'Erreur lors de la réinitialisation');
                }
              } finally {
                setIsLoading(false);
              }
            }}
          >
            <FormField className="form-group" label="Adresse email" htmlFor="reset-email">
              <Input
                id="reset-email"
                type="email"
                value={resetFormEmail}
                onChange={(e) => setResetFormEmail(e.target.value)}
                placeholder="email@exemple.com"
                required
                autoFocus
              />
            </FormField>
            <FormField className="form-group" label="Nouveau mot de passe" htmlFor="reset-new-pw">
              <Input
                id="reset-new-pw"
                type="password"
                value={resetNewPassword}
                onChange={(e) => setResetNewPassword(e.target.value)}
                placeholder="Minimum 8 caractères"
                required
                minLength={8}
                autoComplete="new-password"
              />
            </FormField>
            <FormField className="form-group" label="Confirmer" htmlFor="reset-new-pw-confirm">
              <Input
                id="reset-new-pw-confirm"
                type="password"
                value={resetNewPasswordConfirm}
                onChange={(e) => setResetNewPasswordConfirm(e.target.value)}
                placeholder="Ressaisir le mot de passe"
                required
                minLength={8}
                autoComplete="new-password"
              />
            </FormField>
            {resetError && <InlineAlert>{resetError}</InlineAlert>}
            <div className="mobile-sheet-form-actions">
              <Button
                variant="ghost"
                type="button"
                className="toggle-mode-button"
                onClick={() => {
                  setShowResetPassword(false);
                  setResetError('');
                  setResetNewPassword('');
                  setResetNewPasswordConfirm('');
                }}
                disabled={isLoading}
              >
                Annuler
              </Button>
              <Button
                variant="ghost"
                type="submit"
                className="login-button"
                disabled={
                  isLoading || !resetFormEmail || !resetNewPassword || !resetNewPasswordConfirm
                }
              >
                {isLoading ? 'Enregistrement…' : 'Définir le mot de passe'}
              </Button>
            </div>
          </form>
        </div>
      </BottomSheet>
    </div>
  );
}

export default MobileLogin;
