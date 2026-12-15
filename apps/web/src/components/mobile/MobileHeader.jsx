import './MobileHeader.css';

import { Home, Megaphone, MessageSquare } from 'lucide-react';

import { Button } from '@/design-system';

import TaskAlertPill from '../alerts/TaskAlertPill';

const SCREEN_TITLES = {
  home: 'Accueil',
  'parc-dashboard': 'Véhicules',
  planning: 'Planning',
  reservations: 'Réservations',
  maintenances: 'Interventions',
  availability: 'Disponibilité',
  affaires: 'Affaires',
  tasks: 'Tâches du jour',
  personnel: 'Personnel',
  messaging: 'Messagerie',
  equipment: 'Équipements',
  sav: 'SAV',
  'equipment-qr': 'Fiche équipement',
  orders: 'Commandes',
  leaves: 'Congés',
  inventory: 'Inventaire',
  location: 'Plan',
  sonos: 'Sonos',
  suivi: 'Suivi',
  'qr-landing': 'Matériel',
  'qr-ref-landing': 'Matériel',
  'suivi-detail': 'Détail suivi',
  'suivi-add': 'Nouvelle entrée',
  video: 'Vidéosurveillance',
  sneaky: 'Photo furtive',
  magtris: 'TetriMag',
};

function MobileHeader({
  currentScreen,
  onHome,
  onMessaging,
  unreadMsgCount = 0,
  currentUser,
  onUserMenu,
  onBroadcastAlert,
}) {
  const isHome = currentScreen === 'home';
  const title = SCREEN_TITLES[currentScreen] || 'eM@g';

  return (
    <header className={`mobile-header${currentUser?.isAdmin ? ' mobile-header--admin' : ''}`}>
      <div className="mh-left"></div>

      <span className="mh-title">{title}</span>

      <div className="mh-right">
        <TaskAlertPill variant="mobile" />
        {currentUser?.isAdmin && (
          <Button
            variant="ghost"
            className="mh-btn mh-broadcast"
            onClick={onBroadcastAlert}
            aria-label="Diffuser une alerte"
            title="Diffuser une alerte"
          >
            <Megaphone size={20} />
          </Button>
        )}
        <Button
          variant="ghost"
          className="mh-btn mh-msg"
          onClick={onMessaging}
          aria-label="Messagerie"
        >
          <MessageSquare size={20} />
          {unreadMsgCount > 0 && (
            <span className="mh-badge">{unreadMsgCount > 9 ? '9+' : unreadMsgCount}</span>
          )}
        </Button>
        {!isHome && (
          <Button variant="ghost" className="mh-btn mh-home" onClick={onHome} aria-label="Accueil">
            <Home size={20} />
          </Button>
        )}
        <Button
          variant="ghost"
          className="mh-avatar"
          onClick={onUserMenu}
          aria-label="Menu utilisateur"
        >
          {currentUser?.name?.charAt(0)}
        </Button>
      </div>
    </header>
  );
}

export default MobileHeader;
