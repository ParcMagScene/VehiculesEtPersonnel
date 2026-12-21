// ═══════════════════════════════════════════════════════════════════
// MagtrisDetachedView.jsx — TetriMag en fenêtre séparée (format smartphone)
// ═══════════════════════════════════════════════════════════════════

import './MagtrisDetachedView.css';

import { lazy, Suspense, useEffect, useState } from 'react';

import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../hooks/useTheme';
import { DESKTOP_MODULES, isModuleAllowed } from '../../router/routes.config';
import api from '../../utils/api';
import MagtrisLocked from './MagtrisLocked';

const MagtrisGame = lazy(() => import('../mobile/MagtrisGame'));

const MAGTRIS_MODULE = DESKTOP_MODULES.find((module) => module.id === 'magtris');

function MagtrisDetachedView() {
  useTheme();
  const { isAuthenticated, currentUser, isAuthLoading } = useAuth();
  const [magtrisPublic, setMagtrisPublic] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    document.title = 'TetriMag — eM@g';
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let cancelled = false;
    api
      .request('/magtris/settings')
      .then((data) => {
        if (!cancelled) setMagtrisPublic(Boolean(data?.settings?.options?.publicAccess));
      })
      .catch(() => {
        /* pas de réglages : le jeu reste réservé aux admins */
      })
      .finally(() => {
        if (!cancelled) setSettingsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  if (isAuthLoading || (isAuthenticated && !settingsLoaded)) {
    return <div className="magtris-detached magtris-detached--message">Chargement...</div>;
  }

  if (!isAuthenticated) {
    return (
      <div className="magtris-detached magtris-detached--message">
        Session expirée. Reconnectez-vous dans la fenêtre principale.
      </div>
    );
  }

  const user = { ...currentUser, magtrisPublic };
  return (
    <div className="magtris-detached">
      {isModuleAllowed(MAGTRIS_MODULE, user) ? (
        <Suspense fallback={<div className="magtris-detached--message">Chargement du jeu...</div>}>
          <MagtrisGame currentUser={user} />
        </Suspense>
      ) : (
        <MagtrisLocked onBack={() => window.close()} backLabel="Fermer la fenêtre" />
      )}
    </div>
  );
}

export default MagtrisDetachedView;
