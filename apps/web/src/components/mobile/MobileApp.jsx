import './MobileApp.css';

import {
  Bell,
  ClipboardList,
  Gamepad2,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  Sun,
  Volume2,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { BottomSheet, Button, Skeleton, Spinner } from '@/design-system';

import { useAuth } from '../../contexts/AuthContext';
import { useMagtrisInvites } from '../../hooks/useMagtrisInvites';
import { useMessagingStream } from '../../hooks/useMessagingStream';
import useMobileRouter from '../../hooks/useMobileRouter';
import useSwipeBack from '../../hooks/useSwipeBack';
import { useTaskNotifications } from '../../hooks/useTaskNotifications';
import { PALETTES, useTheme } from '../../hooks/useTheme';
import api from '../../utils/api';
import {
  playNotificationVariant,
  requestNotificationPermission,
  showBrowserNotification,
  vibrate,
} from '../../utils/notificationSound';
import BroadcastAlertBanner from '../alerts/BroadcastAlertBanner';
import BroadcastAlertModal from '../alerts/BroadcastAlertModal';
import MagtrisLocked from '../magtris/MagtrisLocked';
import MobileHeader from './MobileHeader';
import MobileHome from './MobileHome';
import MobileLogin from './MobileLogin';
import MobileParcDashboard from './MobileParcDashboard';
import MobileQRLanding from './MobileQRLanding';
import MobileQRRefLanding from './MobileQRRefLanding';

const MobilePlanning = lazy(() => import('./MobilePlanning'));
const MobileAvailability = lazy(() => import('./MobileAvailability'));
const MobileReservations = lazy(() => import('./MobileReservations'));
const MobileMaintenances = lazy(() => import('./MobileMaintenances'));
const MobileAffaires = lazy(() => import('./MobileAffaires'));
const MobileTasks = lazy(() => import('./MobileTasks'));
const MobilePersonnel = lazy(() => import('./MobilePersonnel'));
const MobileMessaging = lazy(() => import('./MobileMessaging'));
const MobileEquipment = lazy(() => import('./MobileEquipment'));
const MobileEquipmentQR = lazy(() => import('./MobileEquipmentQR'));
const MobileOrders = lazy(() => import('./MobileOrders'));
const MobileLeaves = lazy(() => import('./MobileLeaves'));
const MobileInventory = lazy(() => import('./MobileInventory'));
const MobileLocation = lazy(() => import('./MobileLocation'));
const MobileSonos = lazy(() => import('./MobileSonos'));
const MobileSuivi = lazy(() => import('./MobileSuivi'));
const MobileVideo = lazy(() => import('./MobileVideo'));
const MobileSneakyPhoto = lazy(() => import('./MobileSneakyPhoto'));
const MagtrisGame = lazy(() => import('./MagtrisGame'));

const supportsBrowserNotif = typeof window !== 'undefined' && 'Notification' in window;

function MobileScreenFallback() {
  return (
    <div className="mobile-loading">
      <Spinner size="lg" />
    </div>
  );
}

function MobileApp({ onSwitchToDesktop }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  // Magtris : ouvert a tous seulement si les parametres le disent.
  const [magtrisPublic, setMagtrisPublic] = useState(false);
  const {
    currentScreen,
    qrUid: routerQrUid,
    qrRef: routerQrRef,
    params: routerParams,
    navigate,
    goBack,
  } = useMobileRouter();
  const setCurrentScreen = navigate; // Bridge — migration progressive
  const [affaireToOpen, setAffaireToOpen] = useState(null);
  const [qrEquipmentUid, setQrEquipmentUid] = useState(null);
  const [qrEquipmentRef, setQrEquipmentRef] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [maintenances, setMaintenances] = useState([]);
  const [coreLoaded, setCoreLoaded] = useState(false);
  const [coreDataLoading, setCoreDataLoading] = useState(false);
  const [clients, setClients] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [garages, setGarages] = useState([]);
  const [auxLoaded, setAuxLoaded] = useState({
    clients: false,
    drivers: false,
    garages: false,
  });
  const [auxDataLoading, setAuxDataLoading] = useState(false);
  const { theme: _theme, isDark, toggleTheme, palette, setPalette } = useTheme();
  const [isLoading, setIsLoading] = useState(true);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [msgToast, setMsgToast] = useState(null);
  // Réglages de notification : mêmes préférences de compte que le bureau.
  const { userPrefsRef, updatePreferences } = useAuth();
  const [notifPrefs, setNotifPrefs] = useState({ sound: true, vibration: true, browser: true });
  // Préférences complètes du compte : évite une lecture réseau à chaque case cochée.
  const prefsSourceRef = useRef({});
  const [taskToast, setTaskToast] = useState(null);
  const taskToastTimerRef = useRef(null);
  const [notifHint, setNotifHint] = useState('');

  // Swipe-back : retour à l'écran précédent (goBack fourni par useMobileRouter)
  const { swipeBackProps, swipeProgress } = useSwipeBack(goBack, {
    disabled: currentScreen === 'home',
  });

  // Refs pour contrôler les formulaires
  const reservationFormRef = useRef(null);
  const maintenanceFormRef = useRef(null);
  const msgToastTimerRef = useRef(null);
  const currentScreenRef = useRef('home');
  const coreLoadPromiseRef = useRef(null);

  // SSE messagerie temps réel (flux partagé, repli polling auto)
  const handleNewMessage = useCallback(
    (msg) => {
      if (currentScreenRef.current !== 'messaging') {
        if (userPrefsRef.current.vibrationEnabled !== false) vibrate('notification');
        if (msgToastTimerRef.current) clearTimeout(msgToastTimerRef.current);
        const label =
          msg.type === 'text'
            ? `💬 ${msg.sender_name}: ${msg.content?.substring(0, 50) || ''}`
            : `📎 ${msg.sender_name} a envoyé un fichier`;
        setMsgToast(label);
        msgToastTimerRef.current = setTimeout(() => setMsgToast(null), 6000);
      }
    },
    [userPrefsRef],
  );

  // Alerte pour une nouvelle tâche assignée : son, vibration, bandeau, navigateur.
  const handleNewTasks = useCallback(
    (nouvelles) => {
      const prefs = userPrefsRef.current;
      const label =
        nouvelles.length > 1
          ? `${nouvelles.length} nouvelles tâches assignées`
          : `Nouvelle tâche : ${nouvelles[0].title || 'sans titre'}`;

      if (prefs.soundEnabled !== false) playNotificationVariant(prefs.notificationSoundVariant);
      if (prefs.vibrationEnabled !== false) vibrate('notification');

      if (taskToastTimerRef.current) clearTimeout(taskToastTimerRef.current);
      setTaskToast(label);
      taskToastTimerRef.current = setTimeout(() => setTaskToast(null), 6000);

      if (prefs.notificationsEnabled) {
        showBrowserNotification(label, {
          body: 'Ouvrez l’application pour la voir',
          tag: 'emag-task',
        });
      }
    },
    [userPrefsRef],
  );

  useTaskNotifications({
    currentUser: isAuthenticated ? currentUser : null,
    onNewTasks: handleNewTasks,
  });

  // Défi Magtris reçu : son, vibration, bandeau et notification navigateur.
  const [magtrisToast, setMagtrisToast] = useState(null);
  const magtrisToastTimerRef = useRef(null);
  const handleMagtrisInvites = useCallback(
    (invites) => {
      const prefs = userPrefsRef.current;
      const first = invites[0];
      if (!first) return;
      const label =
        invites.length > 1
          ? `${invites.length} défis TetriMag en attente`
          : `${first.hostName} vous défie sur ${first.levelLabel}`;

      if (prefs.soundEnabled !== false) playNotificationVariant(prefs.notificationSoundVariant);
      if (prefs.vibrationEnabled !== false) vibrate('notification');

      if (magtrisToastTimerRef.current) clearTimeout(magtrisToastTimerRef.current);
      setMagtrisToast(label);
      magtrisToastTimerRef.current = setTimeout(() => setMagtrisToast(null), 6000);

      if (prefs.notificationsEnabled) {
        showBrowserNotification('Défi TetriMag', { body: label, tag: 'emag-magtris' });
      }
    },
    [userPrefsRef],
  );
  const handleMagtrisStarted = useCallback(
    (matches) => {
      const prefs = userPrefsRef.current;
      const first = matches[0];
      if (!first) return;
      const label =
        matches.length > 1
          ? `${matches.length} défis TetriMag ont démarré`
          : `${first.guestName} a accepté votre défi (${first.levelLabel})`;

      if (prefs.soundEnabled !== false) playNotificationVariant(prefs.notificationSoundVariant);
      if (prefs.vibrationEnabled !== false) vibrate('notification');

      if (magtrisToastTimerRef.current) clearTimeout(magtrisToastTimerRef.current);
      setMagtrisToast(label);
      magtrisToastTimerRef.current = setTimeout(() => setMagtrisToast(null), 6000);

      if (prefs.notificationsEnabled) {
        showBrowserNotification('Défi accepté', { body: label, tag: 'emag-magtris' });
      }
    },
    [userPrefsRef],
  );
  const { inviteCount: magtrisInviteCount } = useMagtrisInvites({
    currentUser: isAuthenticated ? currentUser : null,
    enabled: Boolean(currentUser?.isAdmin || magtrisPublic),
    onInvites: handleMagtrisInvites,
    onStarted: handleMagtrisStarted,
  });

  const { unreadMsgCount } = useMessagingStream({
    currentUser: isAuthenticated ? currentUser : null,
    onNewMessage: handleNewMessage,
    // eslint-disable-next-line react-hooks/refs
    isMessagingOpen: currentScreenRef.current === 'messaging',
    userPrefsRef,
  });

  // Vérifier l'authentification
  useEffect(() => {
    const checkAuth = async () => {
      if (api.isAuthenticated()) {
        const user = api.getCurrentUser();
        setIsAuthenticated(true);
        setCurrentUser(user);
      }
      setIsLoading(false);
    };
    checkAuth();
  }, []);

  const handleLogout = useCallback(async () => {
    await api.logout();
    setIsAuthenticated(false);
    setCurrentUser(null);
    setCoreLoaded(false);
    setCurrentScreen('home');
  }, [setCurrentScreen]);

  // Charger les données coeur (utilisées par l'accueil/parc)
  const loadCoreParcData = useCallback(async () => {
    if (coreLoadPromiseRef.current) return coreLoadPromiseRef.current;

    const loadPromise = (async () => {
      setCoreDataLoading(true);
      try {
        const [vehiclesData, reservationsData, maintenancesData] = await Promise.all([
          api.getVehicles(),
          api.getReservations(),
          api.getMaintenances(),
        ]);

        setVehicles(vehiclesData.sort((a, b) => (a.order || 0) - (b.order || 0)));
        setReservations(reservationsData);
        setMaintenances(maintenancesData);
        setCoreLoaded(true);
      } catch (error) {
        console.error('Erreur lors du chargement des données:', error);
        if (error.message.includes('authentification') || error.message.includes('401')) {
          handleLogout();
        }
      } finally {
        setCoreDataLoading(false);
      }
    })();

    coreLoadPromiseRef.current = loadPromise;
    return loadPromise.finally(() => {
      if (coreLoadPromiseRef.current === loadPromise) {
        coreLoadPromiseRef.current = null;
      }
    });
  }, [handleLogout]);

  // Charger les référentiels à la demande (écrans planning/réservation/maintenance)
  const loadAuxiliaryParcData = useCallback(
    async ({
      includeClients = false,
      includeDrivers = false,
      includeGarages = false,
      force = false,
    } = {}) => {
      const needClients = includeClients && (force || !auxLoaded.clients);
      const needDrivers = includeDrivers && (force || !auxLoaded.drivers);
      const needGarages = includeGarages && (force || !auxLoaded.garages);

      if (!needClients && !needDrivers && !needGarages) return;

      setAuxDataLoading(true);
      try {
        const tasks = [];
        if (needClients) {
          tasks.push(
            api.getAllClients().then((data) => {
              setClients(data);
            }),
          );
        }
        if (needDrivers) {
          tasks.push(
            api.getDrivers().then((data) => {
              setDrivers(data);
            }),
          );
        }
        if (needGarages) {
          tasks.push(
            api.getGarages().then((data) => {
              setGarages(data);
            }),
          );
        }

        await Promise.all(tasks);

        setAuxLoaded((prev) => ({
          clients: prev.clients || needClients,
          drivers: prev.drivers || needDrivers,
          garages: prev.garages || needGarages,
        }));
      } catch (error) {
        console.error('Erreur lors du chargement des référentiels:', error);
        if (error.message.includes('authentification') || error.message.includes('401')) {
          handleLogout();
        }
      } finally {
        setAuxDataLoading(false);
      }
    },
    [auxLoaded, handleLogout],
  );

  // Refresh complet demandé par certains écrans
  const loadParcData = useCallback(async () => {
    await Promise.all([
      loadCoreParcData(),
      loadAuxiliaryParcData({
        includeClients: true,
        includeDrivers: true,
        includeGarages: true,
        force: true,
      }),
    ]);
  }, [loadCoreParcData, loadAuxiliaryParcData]);

  const needsParcCoreData =
    currentScreen === 'parc-dashboard' ||
    currentScreen === 'planning' ||
    currentScreen === 'availability' ||
    currentScreen === 'reservations' ||
    currentScreen === 'maintenances';

  useEffect(() => {
    if (!isAuthenticated || isLoading) return;
    if (!needsParcCoreData || coreLoaded || coreDataLoading) return;
    loadCoreParcData();
  }, [
    isAuthenticated,
    isLoading,
    needsParcCoreData,
    coreLoaded,
    coreDataLoading,
    loadCoreParcData,
  ]);

  useEffect(() => {
    if (!isAuthenticated || isLoading) return;

    if (currentScreen === 'planning' || currentScreen === 'reservations') {
      loadAuxiliaryParcData({ includeClients: true, includeDrivers: true });
      return;
    }

    if (currentScreen === 'maintenances') {
      loadAuxiliaryParcData({ includeGarages: true });
    }
  }, [currentScreen, isAuthenticated, isLoading, loadAuxiliaryParcData]);

  // Sync currentScreen ref
  useEffect(() => {
    currentScreenRef.current = currentScreen;
  }, [currentScreen]);

  // Sync QR UID depuis le router hash
  useEffect(() => {
    if (routerQrUid) setQrEquipmentUid(routerQrUid);
  }, [routerQrUid]);

  // Sync QR Référence depuis le router hash (plaques flight-case)
  useEffect(() => {
    if (routerQrRef) setQrEquipmentRef(routerQrRef);
  }, [routerQrRef]);

  // Notifications messages non lus — flux SSE partagé (useMessagingStream)

  const handleLogin = (user) => {
    setIsAuthenticated(true);
    setCurrentUser(user);
  };

  // Magtris : ouvert a tous seulement si les parametres le disent.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let cancelled = false;
    api
      .request('/magtris/settings')
      .then((data) => {
        if (!cancelled) setMagtrisPublic(Boolean(data?.settings?.options?.publicAccess));
      })
      .catch(() => {
        /* pas de reglages : la tuile reste cachee */
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Charge les réglages du compte à la connexion.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const prefs = await api.getPreferences();
        if (cancelled) return;
        prefsSourceRef.current = prefs || {};
        setNotifPrefs({
          sound: prefs.soundEnabled !== false,
          vibration: prefs.vibrationEnabled !== false,
          browser: prefs.notificationsEnabled !== false,
        });
      } catch {
        // Sans réponse, on garde les valeurs par défaut.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Écrit les réglages dans les préférences du compte (bureau et mobile).
  const updateNotifPrefs = async (patch) => {
    const next = { ...notifPrefs, ...patch };
    setNotifPrefs(next);
    const merged = {
      ...prefsSourceRef.current,
      soundEnabled: next.sound,
      vibrationEnabled: next.vibration,
      notificationsEnabled: next.browser,
    };
    prefsSourceRef.current = merged;
    updatePreferences(merged);
    try {
      await api.savePreferences(merged);
    } catch (error) {
      console.error('Enregistrement des préférences impossible:', error);
    }
  };

  // La permission navigateur exige un geste de l'utilisateur (iOS notamment).
  const handleToggleBrowserNotif = async (enabled) => {
    if (!enabled) {
      updateNotifPrefs({ browser: false });
      setNotifHint('');
      return;
    }
    const granted = await requestNotificationPermission();
    updateNotifPrefs({ browser: granted });
    setNotifHint(
      granted
        ? 'Notifications du navigateur activées.'
        : 'Autorisation refusée. Changez-la dans les réglages du navigateur.',
    );
  };

  const handleTestNotification = () => {
    playNotificationVariant(userPrefsRef.current.notificationSoundVariant);
    vibrate('notification');
  };

  const handleReservationCreated = (newReservation) => {
    setReservations([...reservations, newReservation]);
    setCurrentScreen('home');
  };

  const handleMaintenanceCreated = (newMaintenance) => {
    setMaintenances([...maintenances, newMaintenance]);
    setCurrentScreen('home');
  };

  const handleCreateReservation = () => {
    reservationFormRef.current?.openForm();
  };

  const handleCreateMaintenance = () => {
    maintenanceFormRef.current?.openForm();
  };

  const planningDepsReady = auxLoaded.clients && auxLoaded.drivers;
  const reservationsDepsReady = auxLoaded.clients && auxLoaded.drivers;
  const maintenancesDepsReady = auxLoaded.garages;

  if (isLoading) {
    return (
      <div className="mobile-app">
        <div className="mobile-loading">
          <Skeleton width="60%" height={28} style={{ marginBottom: 16 }} />
          <Skeleton count={3} width="100%" height={64} gap={12} style={{ borderRadius: 12 }} />
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <MobileLogin onLogin={handleLogin} />;
  }

  // Écran d'atterrissage QR — plein écran, sans header/menu
  if (currentScreen === 'qr-landing' && qrEquipmentUid) {
    return (
      <MobileQRLanding
        uid={qrEquipmentUid}
        onGoToEquipment={() => setCurrentScreen('equipment-qr')}
        onGoHome={() => {
          setQrEquipmentUid(null);
          navigate('home');
        }}
      />
    );
  }

  // Écran d'atterrissage QR par référence — plaques flight-case
  if (currentScreen === 'qr-ref-landing' && qrEquipmentRef) {
    return (
      <MobileQRRefLanding
        reference={qrEquipmentRef}
        onSelectUid={(uid) => {
          setQrEquipmentUid(uid);
          setCurrentScreen('equipment-qr');
        }}
        onGoHome={() => {
          setQrEquipmentRef(null);
          navigate('home');
        }}
      />
    );
  }

  return (
    <div className="mobile-app">
      {/* Header unifié */}
      <MobileHeader
        currentScreen={currentScreen}
        onHome={() => navigate('home')}
        onMessaging={() => {
          setCurrentScreen('messaging');
          currentScreenRef.current = 'messaging';
        }}
        unreadMsgCount={unreadMsgCount}
        currentUser={currentUser}
        onUserMenu={() => setShowUserMenu(!showUserMenu)}
        onBroadcastAlert={() => setShowBroadcastModal(true)}
      />

      <BroadcastAlertBanner />
      <BroadcastAlertModal open={showBroadcastModal} onClose={() => setShowBroadcastModal(false)} />

      {/* User menu bottom-sheet (+ thème + actions) */}
      <BottomSheet open={showUserMenu} onClose={() => setShowUserMenu(false)} title="">
        <div className="mobile-sheet-user">
          <div className="mobile-sheet-avatar">{currentUser?.name?.charAt(0)}</div>
          <div>
            <div className="mobile-sheet-name">{currentUser?.name}</div>
            <div className="mobile-sheet-email">{currentUser?.email}</div>
          </div>
        </div>
        <div className="mobile-sheet-actions">
          {/* Thème */}
          <div className="mobile-sheet-theme">
            <Button variant="ghost" onClick={toggleTheme}>
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
              {isDark ? 'Mode clair' : 'Mode sombre'}
            </Button>
            <div className="mobile-sheet-palette-grid">
              {PALETTES.map((p) => {
                const colors = isDark ? p.darkColors : p.colors;
                return (
                  <Button
                    type="button"
                    key={p.id}
                    className={`mobile-sheet-palette-btn ${palette === p.id ? 'active' : ''}`}
                    onClick={() => setPalette(p.id)}
                    title={p.name}
                  >
                    <span
                      className="mobile-sheet-palette-dot"
                      style={{
                        background: `linear-gradient(135deg, ${colors.primary} 50%, ${colors.accent} 50%)`,
                      }}
                    />
                  </Button>
                );
              })}
            </div>
          </div>
          {/* Notifications : son, vibration, navigateur */}
          <div className="mobile-sheet-notifs">
            <div className="mobile-sheet-notif-title">
              <Bell size={16} /> Notifications
            </div>
            <label className="mobile-sheet-notif-row">
              <input
                type="checkbox"
                checked={notifPrefs.sound}
                onChange={(event) => updateNotifPrefs({ sound: event.target.checked })}
              />
              <span>Son des notifications</span>
            </label>
            <label className="mobile-sheet-notif-row">
              <input
                type="checkbox"
                checked={notifPrefs.vibration}
                onChange={(event) => updateNotifPrefs({ vibration: event.target.checked })}
              />
              <span>Vibration</span>
            </label>
            <label className="mobile-sheet-notif-row">
              <input
                type="checkbox"
                checked={notifPrefs.browser}
                disabled={!supportsBrowserNotif}
                onChange={(event) => handleToggleBrowserNotif(event.target.checked)}
              />
              <span>
                Notification du navigateur
                {!supportsBrowserNotif ? ' (non disponible ici)' : ''}
              </span>
            </label>
            {notifHint && <p className="mobile-sheet-notif-hint">{notifHint}</p>}
            <Button variant="ghost" onClick={handleTestNotification}>
              <Volume2 size={18} /> Tester le son et la vibration
            </Button>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              setShowUserMenu(false);
              window.location.reload();
            }}
          >
            <LayoutGrid size={18} />
            Changer d&apos;utilisateur
          </Button>
          {onSwitchToDesktop && (
            <Button
              variant="ghost"
              onClick={() => {
                setShowUserMenu(false);
                onSwitchToDesktop();
              }}
            >
              <Monitor size={18} />
              Version bureau
            </Button>
          )}
          <Button
            variant="ghost"
            className="danger"
            onClick={() => {
              setShowUserMenu(false);
              handleLogout();
            }}
          >
            <LogOut size={18} />
            Se déconnecter
          </Button>
        </div>
      </BottomSheet>

      {/* Contenu principal */}
      <main className="mobile-content" {...swipeBackProps}>
        {swipeProgress > 0 && (
          <div
            className="swipe-back-indicator"
            style={{
              opacity: swipeProgress,
              transform: `translateX(${swipeProgress * 20 - 20}px)`,
            }}
          >
            ‹
          </div>
        )}
        {currentScreen === 'home' && (
          <MobileHome
            vehicles={vehicles}
            reservations={reservations}
            maintenances={maintenances}
            onNavigate={setCurrentScreen}
            currentUser={currentUser}
            magtrisPublic={magtrisPublic}
            magtrisInviteCount={magtrisInviteCount}
          />
        )}

        {currentScreen === 'parc-dashboard' &&
          (coreDataLoading || !coreLoaded ? (
            <MobileScreenFallback />
          ) : (
            <MobileParcDashboard
              vehicles={vehicles}
              reservations={reservations}
              maintenances={maintenances}
              onNavigate={setCurrentScreen}
              onBack={() => setCurrentScreen('home')}
              onCreateReservation={handleCreateReservation}
              onCreateMaintenance={handleCreateMaintenance}
            />
          ))}

        {currentScreen === 'planning' &&
          (!coreLoaded || coreDataLoading || !planningDepsReady || auxDataLoading ? (
            <MobileScreenFallback />
          ) : (
            <Suspense fallback={<MobileScreenFallback />}>
              <MobilePlanning
                vehicles={vehicles}
                reservations={reservations}
                maintenances={maintenances}
                currentDate={new Date()}
                onClose={() => setCurrentScreen('parc-dashboard')}
                clients={clients}
                drivers={drivers}
                onRefresh={loadParcData}
              />
            </Suspense>
          ))}

        {currentScreen === 'availability' &&
          (coreDataLoading || !coreLoaded ? (
            <MobileScreenFallback />
          ) : (
            <Suspense fallback={<MobileScreenFallback />}>
              <MobileAvailability
                vehicles={vehicles}
                reservations={reservations}
                maintenances={maintenances}
                onClose={() => setCurrentScreen('parc-dashboard')}
                onCreateReservation={(_vehicleId, _date) => {
                  setCurrentScreen('reservations');
                }}
              />
            </Suspense>
          ))}

        {currentScreen === 'reservations' &&
          (!coreLoaded || coreDataLoading || !reservationsDepsReady || auxDataLoading ? (
            <MobileScreenFallback />
          ) : (
            <Suspense fallback={<MobileScreenFallback />}>
              <MobileReservations
                ref={reservationFormRef}
                vehicles={vehicles}
                reservations={reservations}
                clients={clients}
                drivers={drivers}
                currentUser={currentUser}
                onReservationCreated={handleReservationCreated}
                onBack={() => setCurrentScreen('parc-dashboard')}
                onRefresh={loadParcData}
              />
            </Suspense>
          ))}

        {currentScreen === 'maintenances' &&
          (!coreLoaded || coreDataLoading || !maintenancesDepsReady || auxDataLoading ? (
            <MobileScreenFallback />
          ) : (
            <Suspense fallback={<MobileScreenFallback />}>
              <MobileMaintenances
                ref={maintenanceFormRef}
                vehicles={vehicles}
                maintenances={maintenances}
                garages={garages}
                currentUser={currentUser}
                onMaintenanceCreated={handleMaintenanceCreated}
                onBack={() => setCurrentScreen('parc-dashboard')}
                onRefresh={loadParcData}
              />
            </Suspense>
          ))}

        {currentScreen === 'affaires' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileAffaires
              onBack={() => setCurrentScreen('home')}
              initialAffaireNum={affaireToOpen}
            />
          </Suspense>
        )}

        {currentScreen === 'tasks' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileTasks
              currentUser={currentUser}
              onBack={() => setCurrentScreen('home')}
              initialDate={routerParams?.date || null}
              onOpenAffaire={(numero) => {
                setAffaireToOpen(numero);
                setCurrentScreen('affaires');
              }}
            />
          </Suspense>
        )}

        {currentScreen === 'personnel' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobilePersonnel onBack={() => setCurrentScreen('home')} currentUser={currentUser} />
          </Suspense>
        )}

        {currentScreen === 'messaging' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileMessaging currentUser={currentUser} onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'equipment' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileEquipment
              onBack={() => setCurrentScreen('home')}
              initialTab="inventory"
              currentUser={currentUser}
            />
          </Suspense>
        )}

        {currentScreen === 'sav' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileEquipment
              onBack={() => setCurrentScreen('home')}
              initialTab="sav"
              currentUser={currentUser}
            />
          </Suspense>
        )}

        {currentScreen === 'equipment-qr' && qrEquipmentUid && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileEquipmentQR
              uid={qrEquipmentUid}
              currentUser={currentUser}
              onBack={() => {
                setQrEquipmentUid(null);
                navigate('equipment');
              }}
              onNavigateHome={() => {
                setQrEquipmentUid(null);
                navigate('home');
              }}
            />
          </Suspense>
        )}

        {currentScreen === 'orders' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileOrders onBack={() => setCurrentScreen('home')} currentUser={currentUser} />
          </Suspense>
        )}

        {currentScreen === 'leaves' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileLeaves currentUser={currentUser} onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'inventory' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileInventory onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'location' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileLocation onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'sonos' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileSonos currentUser={currentUser} onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'suivi' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileSuivi
              currentUser={currentUser}
              onBack={() => setCurrentScreen('home')}
              initialDate={routerParams?.date || null}
              initialPersonId={routerParams?.person || null}
            />
          </Suspense>
        )}

        {currentScreen === 'video' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileVideo currentUser={currentUser} onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'sneaky' && (
          <Suspense fallback={<MobileScreenFallback />}>
            <MobileSneakyPhoto currentUser={currentUser} onBack={() => setCurrentScreen('home')} />
          </Suspense>
        )}

        {currentScreen === 'magtris' &&
          (currentUser?.isAdmin || magtrisPublic ? (
            <Suspense fallback={<MobileScreenFallback />}>
              <MagtrisGame currentUser={currentUser} onBack={() => setCurrentScreen('home')} />
            </Suspense>
          ) : (
            /* Lien direct ouvert par un non-admin : un message clair
               remplace le jeu, que l’API refuse de toute façon. */
            <MagtrisLocked onBack={() => setCurrentScreen('home')} backLabel="Retour à l’accueil" />
          ))}
      </main>

      {/* Toast notification messages */}
      {taskToast && (
        <div
          className="mobile-msg-toast mobile-task-toast"
          role="button"
          tabIndex={0}
          onClick={() => {
            setTaskToast(null);
            setCurrentScreen('tasks');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setTaskToast(null);
              setCurrentScreen('tasks');
            }
          }}
        >
          <ClipboardList size={16} />
          <span>{taskToast}</span>
        </div>
      )}

      {msgToast && (
        <div
          className="mobile-msg-toast"
          role="button"
          tabIndex={0}
          onClick={() => {
            setMsgToast(null);
            setCurrentScreen('messaging');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setMsgToast(null);
              setCurrentScreen('messaging');
            }
          }}
        >
          <MessageSquare size={16} />
          <span>{msgToast}</span>
        </div>
      )}

      {magtrisToast && (
        <div
          className="mobile-msg-toast"
          role="button"
          tabIndex={0}
          onClick={() => {
            setMagtrisToast(null);
            setCurrentScreen('magtris');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setMagtrisToast(null);
              setCurrentScreen('magtris');
            }
          }}
        >
          <Gamepad2 size={16} />
          <span>{magtrisToast}</span>
        </div>
      )}
    </div>
  );
}

export default MobileApp;
