import {
  AlertTriangle,
  Bell,
  Briefcase,
  CalendarCheck,
  ClipboardList,
  Clock,
  LayoutGrid,
  Mail,
  Megaphone,
  MessageSquare,
  Music,
  Settings,
  UserCog,
  XCircle,
} from 'lucide-react';
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Avatar, Button, Tooltip } from '@/design-system';

import { STATUS_COLORS } from '../../constants/colors';
import { getModalRoot } from '../../utils/modalManager';
import BroadcastAlertModal from '../alerts/BroadcastAlertModal';
import TaskAlertPill from '../alerts/TaskAlertPill';
import ProfileEditModal from '../auth/ProfileEditModal';

const MonEspacePanel = lazy(() => import('../auth/MonEspacePanel'));

const HeaderActions = ({
  currentUser,
  reportedMaintenances,
  immobilizedVehicles,
  pendingMaintenances,
  activeInterventions,
  overdueInterventions,
  conflictingMaintenances,
  pendingRequestsCounts,
  pendingAccessRequests,
  unreadMsgCount,
  onToggleMessaging,
  onToggleMailing,
  onDetachSonos,
  onOpenSettings,
  onOpenPreferences,
  onLogout,
  onUserUpdate,
  setNotificationFilter,
  setShowNotificationsPopup,
}) => {
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showMonEspaceModal, setShowMonEspaceModal] = useState(false);
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const avatarTriggerRef = useRef(null);
  const [userMenuPos, setUserMenuPos] = useState({ top: 0, right: 0 });

  // Recalcule la position fixed du menu utilisateur à partir du rect de l'avatar.
  // Nécessaire depuis que le menu est portalisé sur #emag-modal-root (il sort du
  // stacking context du header sticky).
  const updateUserMenuPos = useCallback(() => {
    const trigger = avatarTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setUserMenuPos({
      top: rect.bottom + 8,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  }, []);

  useEffect(() => {
    if (!showUserMenu) return undefined;
    updateUserMenuPos();
    const onScroll = () => updateUserMenuPos();
    const onResize = () => updateUserMenuPos();
    const onKey = (e) => {
      if (e.key === 'Escape') setShowUserMenu(false);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [showUserMenu, updateUserMenuPos]);

  return (
    <>
      <div className="header-controls">
        <div className="header-right-actions">
          <div className="header-notification-badges">
            {/* Pastille : tâches en alerte d'échéance (remplace l'ancien bandeau) */}
            <TaskAlertPill />
            {/* Pastille admin : diffuser un message d'alerte */}
            {currentUser?.isAdmin && (
              <Button
                type="button"
                variant="ghost"
                className="notification-badge unified broadcast-alert-trigger"
                onClick={() => setShowBroadcastModal(true)}
                aria-label="Diffuser une alerte"
                title="Diffuser une alerte"
              >
                <Megaphone size={16} strokeWidth={2.5} />
              </Button>
            )}
            {/* Badge 1: Pannes signalées (reported) */}
            {currentUser?.isAdmin && reportedMaintenances.length > 0 && (
              <div
                className="notification-badge unified has-reported u-relative"
                onClick={() => {
                  setNotificationFilter('reported');
                  setShowNotificationsPopup(true);
                }}
                title={`${reportedMaintenances.length} panne(s) signalée(s)`}
              >
                <AlertTriangle size={16} strokeWidth={2.5} />
                <span className="notification-count">{reportedMaintenances.length}</span>
                {immobilizedVehicles.length > 0 && (
                  <span className="notification-alert-badge">
                    <XCircle size={10} strokeWidth={3} />
                  </span>
                )}
              </div>
            )}

            {/* Badge 2: Demandes d'intervention / CT (pending) */}
            {currentUser?.isAdmin && pendingMaintenances.length > 0 && (
              <div
                className="notification-badge unified has-pending u-relative"
                onClick={() => {
                  setNotificationFilter('pending');
                  setShowNotificationsPopup(true);
                }}
                title={`${pendingMaintenances.length} demande(s) d'intervention/CT`}
              >
                <ClipboardList size={16} strokeWidth={2.5} />
                <span className="notification-count">{pendingMaintenances.length}</span>
              </div>
            )}

            {/* Badge 3: Demandes de réservation (admin) */}
            {currentUser?.isAdmin && pendingRequestsCounts.reservationRequests > 0 && (
              <div
                className="notification-badge unified requests-badge u-relative"
                onClick={() => {
                  setNotificationFilter('reservations');
                  setShowNotificationsPopup(true);
                }}
                title={`${pendingRequestsCounts.reservationRequests} demande(s) de réservation`}
              >
                <CalendarCheck size={16} strokeWidth={2.5} />
                <span className="notification-count">
                  {pendingRequestsCounts.reservationRequests}
                </span>
              </div>
            )}

            {/* Badge 4: Interventions actives (programmées, en cours, en retard) */}
            {activeInterventions.length > 0 && (
              <div
                className={`notification-badge unified ${
                  overdueInterventions.length > 0
                    ? 'has-overdue'
                    : conflictingMaintenances.length > 0
                      ? 'has-conflict'
                      : 'has-scheduled'
                } u-relative`}
                onClick={() => {
                  setNotificationFilter('active');
                  setShowNotificationsPopup(true);
                }}
                title={`${activeInterventions.length} intervention(s) active(s)`}
              >
                <Bell size={16} strokeWidth={2.5} />
                <span className="notification-count">{activeInterventions.length}</span>
                {overdueInterventions.length > 0 && (
                  <span className="notification-alert-badge">
                    <Clock size={10} strokeWidth={3} />
                  </span>
                )}
              </div>
            )}
          </div>

          <Tooltip content="Messages" position="bottom">
            <Button
              variant="ghost"
              className="msg-toggle-button"
              onClick={onToggleMessaging}
              aria-label="Messages"
            >
              <MessageSquare size={20} />
              {unreadMsgCount > 0 && (
                <span className="msg-toggle-badge">
                  {unreadMsgCount > 9 ? '9+' : unreadMsgCount}
                </span>
              )}
            </Button>
          </Tooltip>

          {currentUser?.isAdmin && (
            <Tooltip content="Mailing" position="bottom">
              <Button
                variant="ghost"
                className="msg-toggle-button"
                onClick={onToggleMailing}
                aria-label="Mailing"
              >
                <Mail size={20} />
              </Button>
            </Tooltip>
          )}

          {currentUser?.isAdmin && (
            <Tooltip content="Ouvrir Sonos dans une fenêtre" position="bottom">
              <Button
                variant="ghost"
                className="msg-toggle-button sonos-detach-button"
                onClick={onDetachSonos}
                aria-label="Détacher Sonos"
              >
                <Music size={16} />
              </Button>
            </Tooltip>
          )}

          <Button
            variant="ghost"
            className="settings-button u-relative"
            onClick={onOpenSettings}
            aria-label="Ouvrir les paramètres"
          >
            <Settings size={18} />
            {currentUser?.isAdmin && pendingAccessRequests > 0 && (
              <span
                className={[
                  'u-absolute u-rounded-full u-flex-center u-font-bold',
                  'u-dyn-color u-dyn-border',
                  STATUS_COLORS.danger ? 'u-dyn-background' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  top: '-4px',
                  right: '-4px',
                  '--u-background': STATUS_COLORS.danger,
                  '--u-color': 'white',
                  width: '20px',
                  height: '20px',
                  fontSize: '11px',
                  '--u-border': '2px solid white',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
                }}
              >
                {pendingAccessRequests}
              </span>
            )}
          </Button>

          {currentUser && (
            <div className="u-relative">
              <Button
                ref={avatarTriggerRef}
                variant="ghost"
                onClick={() => setShowUserMenu(!showUserMenu)}
                title={currentUser.name}
                aria-label={`Menu utilisateur (${currentUser.name})`}
                className="u-rounded-full u-flex-center u-cursor-pointer u-overflow-hidden u-dyn-border u-dyn-padding u-dyn-background"
                style={{
                  width: '40px',
                  height: '40px',
                  '--u-border': '2px solid rgba(255, 255, 255, 0.3)',
                  boxShadow: '0 2px 6px rgba(0, 0, 0, 0.2)',
                  transition: 'background-color 0.2s, color 0.2s, border-color 0.2s',
                  '--u-padding': '0',
                  '--u-background': 'transparent',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'scale(1.1)';
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.3)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'scale(1)';
                  e.currentTarget.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.2)';
                }}
              >
                <Avatar name={currentUser.name} avatar={currentUser.avatar} size={36} />
              </Button>

              {showUserMenu &&
                createPortal(
                  <>
                    <div className="user-menu-overlay" onMouseDown={() => setShowUserMenu(false)} />
                    <div
                      className="user-menu-dropdown"
                      style={{
                        position: 'fixed',
                        top: userMenuPos.top,
                        right: userMenuPos.right,
                      }}
                    >
                      <div className="user-menu-header">
                        <Avatar name={currentUser.name} avatar={currentUser.avatar} size="md" />
                        <div>
                          <div className="user-menu-name">{currentUser.name}</div>
                          <div className="user-menu-role">
                            {currentUser.isAdmin ? 'Administrateur' : 'Utilisateur'}
                          </div>
                        </div>
                      </div>

                      <Button
                        variant="ghost"
                        className="user-menu-btn"
                        onClick={() => {
                          setShowUserMenu(false);
                          setShowProfileModal(true);
                        }}
                      >
                        <UserCog size={16} />
                        Mon profil
                      </Button>

                      <Button
                        variant="ghost"
                        className="user-menu-btn"
                        onClick={() => {
                          setShowUserMenu(false);
                          setShowMonEspaceModal(true);
                        }}
                      >
                        <Briefcase size={16} />
                        Mon espace
                      </Button>

                      <Button
                        variant="ghost"
                        className="user-menu-btn"
                        onClick={() => {
                          setShowUserMenu(false);
                          if (onOpenPreferences) onOpenPreferences();
                        }}
                      >
                        <Settings size={16} />
                        Préférences
                      </Button>

                      <Button
                        variant="ghost"
                        className="user-menu-btn"
                        onClick={() => {
                          setShowUserMenu(false);
                          onLogout();
                        }}
                      >
                        <LayoutGrid size={16} />
                        Changer d'utilisateur
                      </Button>

                      <Button
                        variant="ghost"
                        className="user-menu-btn danger"
                        onClick={() => {
                          setShowUserMenu(false);
                          onLogout();
                        }}
                      >
                        <XCircle size={16} />
                        Se déconnecter
                      </Button>

                      <Button
                        variant="ghost"
                        className="user-menu-cancel"
                        onClick={() => setShowUserMenu(false)}
                      >
                        Annuler
                      </Button>
                    </div>
                  </>,
                  getModalRoot(),
                )}
            </div>
          )}
        </div>
      </div>

      {showProfileModal && (
        <ProfileEditModal
          currentUser={currentUser}
          onClose={() => setShowProfileModal(false)}
          onUserUpdate={(updatedUser) => {
            if (onUserUpdate) onUserUpdate(updatedUser);
            setShowProfileModal(false);
          }}
        />
      )}

      {showMonEspaceModal && (
        <Suspense fallback={null}>
          <MonEspacePanel currentUser={currentUser} onClose={() => setShowMonEspaceModal(false)} />
        </Suspense>
      )}

      <BroadcastAlertModal open={showBroadcastModal} onClose={() => setShowBroadcastModal(false)} />
    </>
  );
};

export default React.memo(HeaderActions);
