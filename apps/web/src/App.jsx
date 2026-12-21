import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';

const AppChrome = lazy(() => import('./components/app/AppChrome'));
const AppStatusBar = lazy(() => import('./components/app/AppStatusBar'));
const GlobalOverlays = lazy(() => import('./components/app/GlobalOverlays'));
const ModuleHost = lazy(() => import('./components/app/ModuleHost'));
const GoogleCalendarBanner = lazy(() => import('./components/vehicles/GoogleCalendarBanner'));
import './AppBase.css';

import LoginForm from './components/auth/LoginForm';
import ErrorBoundary from './components/ErrorBoundary';
import { PrintPreviewProvider } from './components/ui/PrintPreviewProvider';
import UpdateAvailableBanner from './components/UpdateAvailableBanner';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { PersonalAuthProvider } from './contexts/PersonalAuthContext.jsx';
import { useAppData } from './hooks/useAppData';
import { useDocumentBadge } from './hooks/useDocumentBadge';
import { useDraggableModals } from './hooks/useDraggableModals';
import { useFeedback } from './hooks/useFeedback';
import useGoogleBannerOrchestration from './hooks/useGoogleBannerOrchestration';
import { useGoogleCalendar } from './hooks/useGoogleCalendar';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useMagtrisInvites } from './hooks/useMagtrisInvites';
import { useMessagingStream } from './hooks/useMessagingStream';
import { useSilentRefresh } from './hooks/useSilentRefresh';
import { useTheme } from './hooks/useTheme';
import { ToastProvider } from './hooks/useToast';
import { useVSCodeTheme } from './hooks/useVSCodeTheme';
import { useSearchParamState } from './router/RouterCompat';
import {
  ALLOWED_MODULES,
  CALENDAR_VIEWS,
  DEFAULT_CALENDAR_VIEW,
  DEFAULT_MODULE,
  DEFAULT_STOCK_SUBTAB,
  DESKTOP_MODULES,
  isModuleAllowed,
  STOCK_SUBTABS,
} from './router/routes.config';
import api from './utils/api';
import { getApiNetworkStatus, subscribeApiNetworkStatus } from './utils/api/base';
import {
  buildMagtrisWindowFeatures,
  buildMagtrisWindowUrl,
  MAGTRIS_DETACHED_PARAM,
  MAGTRIS_WINDOW_NAME,
} from './utils/magtrisWindow';
import { size as modalCount } from './utils/modalManager';
import { dataNeedsForModule, OVERLAY_DATA_NEEDS } from './utils/moduleDataNeeds';
import { playNotificationSound, showBrowserNotification } from './utils/notificationSound';

const PresetDetachedView = lazy(() => import('./components/video/PresetDetachedView'));
const MagtrisDetachedView = lazy(() => import('./components/magtris/MagtrisDetachedView'));

const MobileApp = lazy(() => import('./components/mobile/MobileApp'));

function AppShellFallback({ label = 'Chargement...' }) {
  return (
    <div className="app loading">
      <div className="loading-container">
        <div className="loading-spinner" />
        <p>{label}</p>
      </div>
    </div>
  );
}

// Détection fiable d'un appareil mobile (matchMedia)
const detectMobile = () => {
  if (window.location.pathname === '/mobile' || window.location.hash.startsWith('#/mobile')) {
    return true;
  }
  if (sessionStorage.getItem('forceDesktop') === 'true') {
    return false;
  }
  const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const isSmallScreen = window.matchMedia('(max-width: 768px)').matches;
  if (isCoarsePointer && isSmallScreen) return true;
  // Certains navigateurs mobiles (Chrome Android avec souris ou stylet appairé,
  // mode « site pour ordinateur ») ne rapportent pas `pointer: coarse`.
  // On retombe alors sur l'agent utilisateur, sinon l'écran desktop est servi
  // sur un écran de téléphone : la page de connexion est alors coupée.
  const uaIsMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return isSmallScreen && uaIsMobile;
};

const normalizeLegacyModule = (moduleId) => {
  if (moduleId === 'lieux') return 'annuaire';
  return moduleId;
};

// Retrouve un vehicule par id, sinon par immatriculation (les taches liees a
// une affaire n'ont que l'immatriculation).
const findVehicle = (vehicles, { id, registration } = {}) => {
  if (id) return vehicles.find((vehicle) => vehicle.id === id) || null;
  const plate = String(registration || '')
    .trim()
    .toUpperCase();
  if (!plate) return null;
  const plateOf = (vehicle) =>
    String(vehicle.registration || vehicle.immatriculation || '').toUpperCase();
  return vehicles.find((vehicle) => plateOf(vehicle) === plate) || null;
};

function AppContent() {
  // ═══ Auth (contexte) ═══
  const {
    isAuthenticated,
    currentUser,
    isAuthLoading,
    login,
    loginPin,
    logout,
    updateUser,
    tabPrefs,
    userPrefsRef,
    updatePreferences,
  } = useAuth();

  // Magtris : le jeu est reserve aux administrateurs, sauf si les
  // parametres l'ouvrent a tous. Le drapeau vient de l'API.
  const [magtrisPublic, setMagtrisPublic] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let cancelled = false;
    api
      .request('/magtris/settings')
      .then((data) => {
        if (!cancelled) setMagtrisPublic(Boolean(data?.settings?.options?.publicAccess));
      })
      .catch(() => {
        /* pas de reglages : le jeu reste reserve aux admins */
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);
  const moduleUser = useMemo(
    () => (currentUser ? { ...currentUser, magtrisPublic } : currentUser),
    [currentUser, magtrisPublic],
  );

  // ═══ Silent Refresh (renouvellement automatique du token JWT) ═══
  useSilentRefresh(isAuthenticated, updateUser);

  // ═══ Feedback & Theme ═══
  const { toastRef, toast } = useFeedback();
  const { theme, toggleTheme, isDark, palette, setPalette } = useTheme();
  const { isVSCode } = useVSCodeTheme();
  useDraggableModals();

  // ═══ Données métier (hook) ═══
  const data = useAppData({
    isAuthenticated,
    isAuthLoading,
    currentUser,
    toast,
    onAuthError: logout,
  });

  // ═══ Google Calendar (hook) ═══
  const { googleEvents, allGoogleEvents, handleGoogleEventsChange } = useGoogleCalendar();

  // ═══ UI State ═══
  const [isMobile, setIsMobile] = useState(() => detectMobile());
  // [Sprint B] view calendrier persistée dans URL (?view=week|month|day)
  const [view, setView] = useSearchParamState('view', DEFAULT_CALENDAR_VIEW, {
    allowed: CALENDAR_VIEWS,
  });
  const [currentDate, setCurrentDate] = useState(new Date());
  // [Sprint B] activeModule = URL search param ?module=xxx (source de vérité)
  // - refresh F5 → module restauré gratuitement
  // - replace history (clic d'onglet ne pollue pas le bouton "Précédent")
  // - fallback localStorage uniquement au TOUT premier chargement (cf. effet plus bas)
  const [activeModule, _setActiveModule] = useSearchParamState('module', DEFAULT_MODULE, {
    allowed: ALLOWED_MODULES,
  });
  const [, startModuleTransition] = useTransition();
  const magtrisWindowRef = useRef(null);

  // TetriMag s'ouvre dans une fenêtre séparée au format smartphone.
  const openMagtrisWindow = useCallback(() => {
    const url = buildMagtrisWindowUrl(window.location);
    const existing = magtrisWindowRef.current;

    if (existing && !existing.closed) {
      try {
        existing.location.href = url;
        existing.focus();
      } catch {
        // Ignore cross-window focus errors.
      }
      return;
    }

    const popup = window.open(url, MAGTRIS_WINDOW_NAME, buildMagtrisWindowFeatures(window));

    if (popup) {
      magtrisWindowRef.current = popup;
      popup.focus();
    } else {
      toast.error(
        'Popup bloquée. Autorisez les popups pour ouvrir TetriMag dans une fenêtre séparée.',
      );
    }
  }, [toast]);

  const setActiveModule = useCallback(
    (mod) => {
      const normalizedModule = normalizeLegacyModule(mod);
      if (normalizedModule === 'magtris' && !isMobile) {
        openMagtrisWindow();
        return;
      }
      // Fermer les panneaux véhicules à chaque changement de module
      setVehicleForDialog(null);
      setSelectedVehicleForDetails(null);
      setSelectedVehicleForMaintenance(null);
      setSelectedVehicleForKilometrageControl(null);
      setMaintenanceToEdit(null);
      setMaintenanceActionType(null);
      startModuleTransition(() => _setActiveModule(normalizedModule));
    },
    [_setActiveModule, isMobile, openMagtrisWindow],
  );

  // [Sprint B] Restauration unique au tout premier chargement :
  // si l'URL n'a PAS de ?module= mais que localStorage en a un, on le réapplique.
  // Ensuite l'URL devient l'unique source de vérité.
  const restoredFromStorageRef = useRef(false);
  useEffect(() => {
    if (!isAuthenticated || restoredFromStorageRef.current) return;
    restoredFromStorageRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const legacyUrlModule = params.get('module');
    if (legacyUrlModule === 'lieux') {
      _setActiveModule('annuaire');
      return;
    }
    if (!params.get('module')) {
      const stored = localStorage.getItem('emag_last_module');
      const normalizedStored = normalizeLegacyModule(stored);
      if (
        normalizedStored &&
        ALLOWED_MODULES.has(normalizedStored) &&
        normalizedStored !== DEFAULT_MODULE
      ) {
        _setActiveModule(normalizedStored);
      }
    }
  }, [isAuthenticated, _setActiveModule]);

  // Un accès direct à un module admin-only (?module=video) est ramené au module
  // par défaut dès que le profil est connu, plutôt que d'afficher un panneau vide.
  useEffect(() => {
    if (!moduleUser) return;
    const activeModuleConfig = DESKTOP_MODULES.find((m) => m.id === activeModule);
    // Magtris affiche son propre message : on ne renvoie pas ailleurs.
    if (
      activeModuleConfig &&
      activeModuleConfig.id !== 'magtris' &&
      !isModuleAllowed(activeModuleConfig, moduleUser)
    ) {
      setActiveModule(DEFAULT_MODULE);
    }
  }, [moduleUser, activeModule, setActiveModule]);

  // [Sprint B] Miroir localStorage (utile si l'utilisateur ouvre un nouvel onglet
  // depuis un bookmark sans search param). N'est PLUS la source de vérité.
  useEffect(() => {
    if (!isAuthenticated) return;
    try {
      localStorage.setItem('emag_last_module', normalizeLegacyModule(activeModule));
    } catch {
      /* quota / private mode : ignoré */
    }
  }, [activeModule, isAuthenticated]);

  // Accès direct à ?module=magtris sur bureau : ouvre la fenêtre dédiée
  // puis revient au module par défaut dans la fenêtre principale.
  useEffect(() => {
    if (!isAuthenticated || isMobile || activeModule !== 'magtris') return;
    openMagtrisWindow();
    setActiveModule(DEFAULT_MODULE);
  }, [isAuthenticated, isMobile, activeModule, openMagtrisWindow, setActiveModule]);

  const [showManagement, setShowManagement] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMessaging, setShowMessaging] = useState(false);
  const [showMailing, setShowMailing] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  // [Sprint B] sous-onglet Stock persisté dans URL (?tab=vente|sav|inventory)
  const [stockSubTab, setStockSubTab] = useSearchParamState('tab', DEFAULT_STOCK_SUBTAB, {
    allowed: STOCK_SUBTABS,
  });
  const [personnelRefreshKey, setPersonnelRefreshKey] = useState(0);
  const [navigateToPersonId, setNavigateToPersonId] = useState(null);
  const [quickReservationSlot, setQuickReservationSlot] = useState(null);
  const [quickAssignmentSlot, setQuickAssignmentSlot] = useState(null);
  const [hoveredEventId, setHoveredEventId] = useState(null);
  const [apiNetworkStatus, setApiNetworkStatus] = useState(() => getApiNetworkStatus());
  const [reservationToEdit, setReservationToEdit] = useState(null);
  const [selectedVehicleForMaintenance, setSelectedVehicleForMaintenance] = useState(null);
  const [maintenanceToEdit, setMaintenanceToEdit] = useState(null);
  const [maintenanceActionType, setMaintenanceActionType] = useState(null);
  const [selectedVehicleForDetails, setSelectedVehicleForDetails] = useState(null);
  const [vehicleForDialog, setVehicleForDialog] = useState(null);
  const [vehicleForManagementEdit, setVehicleForManagementEdit] = useState(null);
  const [selectedVehicleForKilometrageControl, setSelectedVehicleForKilometrageControl] =
    useState(null);
  const [googleEventForReservation, setGoogleEventForReservation] = useState(null);
  const [globalAffaireDialog, setGlobalAffaireDialog] = useState(null);
  // Demande d'ouverture du modal KM & CT (édition contrôles véhicule) depuis
  // le tableau Contrôles. Les modals d'édition sont rendus au niveau App donc
  // pas besoin de basculer de module.
  const openEventDetailsModalRef = useRef(null);
  const sonosDetachedWindowRef = useRef(null);

  useEffect(() => {
    return subscribeApiNetworkStatus((status) => {
      setApiNetworkStatus(status);
    });
  }, []);

  // Cross-module : ouverture demandée depuis le tableau Contrôles via
  // CustomEvent `emag:open-entity` { type: 'vehicle' | 'equipment', id }.
  // - Véhicule : ouvre directement le modal KM & CT (édition des contrôles).
  //   Le modal est full-screen donc pas besoin de basculer de module.
  // - Équipement : géré localement par ControlsDashboard (ControlEditorModal),
  //   pas traité ici.
  useEffect(() => {
    const onOpen = (e) => {
      const { type, id } = e.detail || {};
      if (type !== 'vehicle' || id == null) return;
      const target = data?.vehicles?.find((v) => String(v.id) === String(id));
      if (target) setSelectedVehicleForKilometrageControl(target);
    };
    window.addEventListener('emag:open-entity', onOpen);
    return () => window.removeEventListener('emag:open-entity', onOpen);
  }, [data?.vehicles]);

  const handleDetachSonos = useCallback(() => {
    const sonosUrl = `${window.location.origin}${window.location.pathname}?module=sonos&detached=1`;
    const existing = sonosDetachedWindowRef.current;

    if (existing && !existing.closed) {
      try {
        existing.location.href = sonosUrl;
        existing.focus();
      } catch {
        // Ignore cross-window focus errors and fallback to a new window.
      }
      return;
    }

    const popup = window.open(
      sonosUrl,
      'emag-sonos-detached',
      'width=1320,height=860,menubar=no,toolbar=no,location=yes,status=no,resizable=yes,scrollbars=yes',
    );

    if (popup) {
      sonosDetachedWindowRef.current = popup;
      popup.focus();
    } else {
      toast.error(
        'Popup bloquee. Autorisez les popups pour ouvrir Sonos dans une fenetre detachee.',
      );
    }
  }, [toast]);

  // ═══ Messaging temps réel (SSE partagé) ═══
  const showMessagingRef = useRef(false);
  useEffect(() => {
    showMessagingRef.current = showMessaging;
  }, [showMessaging]);

  const { unreadMsgCount } = useMessagingStream({
    currentUser,
    userPrefsRef,
    showMessagingRef,
    toast,
  });

  // Badge titre + favicon (visible meme si l'onglet est en arriere-plan).
  useDocumentBadge(unreadMsgCount);

  // ═══ Défis Magtris : badge sur l'onglet et notification ═══
  const magtrisAccess = Boolean(currentUser?.isAdmin || magtrisPublic);
  const handleMagtrisInvites = useCallback(
    (invites) => {
      const first = invites[0];
      if (!first) return;
      const label =
        invites.length > 1
          ? `${invites.length} défis TetriMag en attente`
          : `${first.hostName} vous défie sur ${first.levelLabel}`;
      playNotificationSound();
      toast.info(`🎮 ${label}`);
      showBrowserNotification('Défi TetriMag', { body: label, tag: 'emag-magtris' });
    },
    [toast],
  );
  const handleMagtrisStarted = useCallback(
    (matches) => {
      const first = matches[0];
      if (!first) return;
      const label =
        matches.length > 1
          ? `${matches.length} défis TetriMag ont démarré`
          : `${first.guestName} a accepté votre défi (${first.levelLabel})`;
      playNotificationSound();
      toast.info(`🎮 ${label}`);
      showBrowserNotification('Défi accepté', { body: label, tag: 'emag-magtris' });
    },
    [toast],
  );
  const { inviteCount: magtrisInviteCount } = useMagtrisInvites({
    currentUser,
    enabled: magtrisAccess,
    onInvites: handleMagtrisInvites,
    onStarted: handleMagtrisStarted,
  });

  // ═══ Mobile detection ═══
  // [Sprint C] Le hashchange listener a été retiré : `detectMobile()` se base
  // d'abord sur `pathname === '/mobile'` ou `hash startsWith '#/mobile'`, mais
  // ces deux valeurs ne changent qu'au premier chargement (hashchange déclenché
  // par useMobileRouter) ou sur resize. Le matchMedia couvre déjà le cas
  // viewport, l'effet ci-dessous (qui pose le hash si isMobile) couvre le reste.
  useEffect(() => {
    const mql = window.matchMedia('(max-width: 768px)');
    const handleResize = () => setIsMobile(detectMobile());
    mql.addEventListener('change', handleResize);
    return () => {
      mql.removeEventListener('change', handleResize);
    };
  }, []);

  useEffect(() => {
    if (isMobile && !window.location.hash.startsWith('#/mobile')) {
      window.location.hash = '#/mobile';
    }
  }, [isMobile]);

  // ═══ Raccourcis clavier ═══
  useKeyboardShortcuts(
    {
      mod_vehicles: () => {
        setActiveModule('vehicles');
        setShowManagement(false);
        setShowSettings(false);
      },
      mod_personnel: () => {
        setActiveModule('planning');
        setShowManagement(false);
        setShowSettings(false);
      },
      mod_affaires: () => {
        setActiveModule('affaires');
        setShowManagement(false);
        setShowSettings(false);
      },
      mod_equipment: () => {
        setActiveModule('equipment');
        setShowManagement(false);
        setShowSettings(false);
      },
      mod_orders: () => {
        setActiveModule('orders');
        setShowManagement(false);
        setShowSettings(false);
      },
      // [Sprint A] Raccourci `mod_catalog` supprimé — module orphelin (cf. audit nav).
      open_messaging: () => setShowMessaging((v) => !v),
      open_help: () => setShowHelp((v) => !v),
      open_preferences: () => setShowPreferences(true),
      new_reservation: () => {
        setActiveModule('vehicles');
        setShowManagement(false);
        setShowSettings(false);
        setQuickReservationSlot({
          vehicleId: null,
          date: new Date().toISOString().slice(0, 10),
          period: 'morning',
          endDate: new Date().toISOString().slice(0, 10),
          endPeriod: 'afternoon',
        });
      },
      close_modal: () => {
        // Un modal du design system gère Échap lui-même, avec ses gardes de
        // fermeture : on ne ferme pas le panneau parent par-dessus.
        if (modalCount() > 0) return;
        if (showHelp) {
          setShowHelp(false);
          return;
        }
        if (showPreferences) {
          setShowPreferences(false);
          return;
        }
        if (showMessaging) {
          setShowMessaging(false);
          return;
        }
        if (selectedVehicleForMaintenance) {
          setSelectedVehicleForMaintenance(null);
          setMaintenanceToEdit(null);
          setMaintenanceActionType(null);
          return;
        }
        if (vehicleForDialog) {
          setVehicleForDialog(null);
          return;
        }
        if (selectedVehicleForDetails) {
          setSelectedVehicleForDetails(null);
          return;
        }
        if (showManagement) {
          setShowManagement(false);
          return;
        }
        if (showSettings) {
          setShowSettings(false);
          return;
        }
      },
      nav_prev: () => {
        if (activeModule !== 'vehicles') return;
        const d = new Date(currentDate);
        if (view === 'day') d.setDate(d.getDate() - 1);
        else if (view === 'week') d.setDate(d.getDate() - 7);
        else if (view === 'month') d.setMonth(d.getMonth() - 1);
        else d.setFullYear(d.getFullYear() - 1);
        setCurrentDate(d);
      },
      nav_next: () => {
        if (activeModule !== 'vehicles') return;
        const d = new Date(currentDate);
        if (view === 'day') d.setDate(d.getDate() + 1);
        else if (view === 'week') d.setDate(d.getDate() + 7);
        else if (view === 'month') d.setMonth(d.getMonth() + 1);
        else d.setFullYear(d.getFullYear() + 1);
        setCurrentDate(d);
      },
      nav_today: () => {
        if (activeModule === 'vehicles') setCurrentDate(new Date());
      },
    },
    isAuthenticated && !isMobile,
  );

  // ═══ Valeurs calculées ═══
  const highlightedReservationIds = useMemo(() => {
    if (!hoveredEventId) return [];
    return data.reservations.filter((r) => r.googleEventId === hoveredEventId).map((r) => r.id);
  }, [hoveredEventId, data.reservations]);

  // ═══ Login : appliquer les préférences UI ═══
  const handleLogin = useCallback(
    async (email, password) => {
      const result = await login(email, password);
      const prefs = result.prefs || {};
      if (prefs.defaultModule === 'trucks') setActiveModule('vehicles');
      else if (prefs.defaultModule === 'communication' || prefs.defaultModule === 'personnel')
        setActiveModule('planning');
      else if (prefs.defaultModule === 'inventory') setActiveModule('stock');
      else if (prefs.defaultModule) setActiveModule(normalizeLegacyModule(prefs.defaultModule));
      if (prefs.defaultView) setView(prefs.defaultView);
      return result;
    },
    [login, setActiveModule, setView],
  );

  const handleLoginPin = useCallback(
    async (email, pin) => {
      const result = await loginPin(email, pin);
      const prefs = result.prefs || {};
      if (prefs.defaultModule === 'trucks') setActiveModule('vehicles');
      else if (prefs.defaultModule === 'communication' || prefs.defaultModule === 'personnel')
        setActiveModule('planning');
      else if (prefs.defaultModule === 'inventory') setActiveModule('stock');
      else if (prefs.defaultModule) setActiveModule(normalizeLegacyModule(prefs.defaultModule));
      if (prefs.defaultView) setView(prefs.defaultView);
      return result;
    },
    [loginPin, setActiveModule, setView],
  );

  // ═══ Navigation croisée entre modules ═══
  const handleNavigateToEntity = useCallback(
    (type, entityData) => {
      if (type === 'vehicle') {
        const v = findVehicle(data.vehicles, entityData);
        if (v) {
          setActiveModule('vehicles');
          setShowManagement(false);
          setShowSettings(false);
          setSelectedVehicleForDetails(v);
        }
      } else if (type === 'person') {
        setActiveModule('planning');
        setShowManagement(false);
        setShowSettings(false);
        setNavigateToPersonId(entityData.id);
      } else if (type === 'reservation') {
        setActiveModule('vehicles');
        setShowManagement(false);
        setShowSettings(false);
        setReservationToEdit(entityData.id);
      } else if (type === 'affaire') {
        const numero = entityData.numero || entityData.numeroAffaire;
        if (!numero) return;
        api
          .getAffaires()
          .then((all) => {
            const affairesArr = Array.isArray(all) ? all : all?.affaires || [];
            const found = affairesArr.find(
              (a) => a.numeroAffaire === numero || a.numero_affaire === numero,
            );
            if (found) setGlobalAffaireDialog(found);
          })
          .catch(() => {});
      }
    },
    [data.vehicles, setActiveModule],
  );

  // ═══ Actions maintenance ═══
  const handleRequestMaintenance = (vehicle) => {
    setMaintenanceToEdit(null);
    setMaintenanceActionType('request');
    setSelectedVehicleForMaintenance(vehicle);
  };

  const handleReportBreakdown = (vehicle) => {
    setMaintenanceToEdit(null);
    setMaintenanceActionType('breakdown');
    setSelectedVehicleForMaintenance(vehicle);
  };

  const handleScheduleMaintenance = (vehicle) => {
    setMaintenanceToEdit(null);
    setMaintenanceActionType('schedule');
    setSelectedVehicleForMaintenance(vehicle);
  };

  const { showGoogleBanner, handleCalendarScroll, googleBannerProps } =
    useGoogleBannerOrchestration({
      activeModule,
      view,
      currentDate,
      currentUser,
      data,
      handleGoogleEventsChange,
      setActiveModule,
      setShowManagement,
      setShowSettings,
      setQuickReservationSlot,
      setQuickAssignmentSlot,
      setGoogleEventForReservation,
      setHoveredEventId,
      setReservationToEdit,
      openEventDetailsModalRef,
      toast,
    });

  const { ensureData } = data;

  // ── Chargement des datasets lourds au changement de module ──
  // clients / persons / réservations ne sont plus chargés au démarrage (cf. moduleDataNeeds.js)
  useEffect(() => {
    if (!isAuthenticated) return;
    ensureData(dataNeedsForModule(activeModule));
  }, [isAuthenticated, activeModule, ensureData]);

  // Les panneaux globaux (gestion, réservation, maintenance) ont besoin des réservations
  // et des clients quel que soit le module courant : on les garantit à l'ouverture.
  const overlayNeedsData = Boolean(
    showManagement ||
    showSettings ||
    vehicleForDialog ||
    vehicleForManagementEdit ||
    selectedVehicleForMaintenance ||
    selectedVehicleForKilometrageControl ||
    quickReservationSlot ||
    reservationToEdit ||
    globalAffaireDialog,
  );

  useEffect(() => {
    if (!isAuthenticated || !overlayNeedsData) return;
    ensureData(OVERLAY_DATA_NEEDS);
  }, [isAuthenticated, overlayNeedsData, ensureData]);

  // ═══ Render ═══

  const switchToDesktop = () => {
    sessionStorage.setItem('forceDesktop', 'true');
    window.location.hash = '';
    setIsMobile(false);
  };

  // DEV : le cadre de téléphone (index.css) centre la vue mobile sur un écran
  // large, pour la voir à sa largeur réelle dans un onglet.
  const mobileView = <MobileApp onSwitchToDesktop={switchToDesktop} />;

  if (isMobile) {
    return (
      <ErrorBoundary>
        <ToastProvider toast={toast}>
          <PrintPreviewProvider>
            <Suspense fallback={<AppShellFallback label="Chargement..." />}>
              {import.meta.env.DEV ? (
                <div className="mobile-dev-frame">{mobileView}</div>
              ) : (
                mobileView
              )}
            </Suspense>
          </PrintPreviewProvider>
        </ToastProvider>
      </ErrorBoundary>
    );
  }

  if (isAuthLoading) {
    return (
      <div className="app loading">
        <div className="loading-container">
          <div className="loading-spinner"></div>
          <p>Chargement des données...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="app">
        <LoginForm onLogin={handleLogin} onLoginPin={handleLoginPin} />
      </div>
    );
  }

  if (data.isDataLoading) {
    return (
      <div className="app loading">
        <div className="loading-container">
          <div className="loading-spinner"></div>
          <p>Chargement des données...</p>
        </div>
      </div>
    );
  }

  const headerProps = {
    onOpenSettings: () => setShowSettings(true),
    activeModule,
    setActiveModule,
    maintenances: data.maintenances,
    vehicles: data.vehicles,
    reservations: data.reservations,
    onOpenMaintenance: (vehicle, maintenanceId) => {
      setSelectedVehicleForMaintenance(vehicle);
      setMaintenanceActionType(null);
      setMaintenanceToEdit(maintenanceId);
    },
    onScheduleMaintenance: handleScheduleMaintenance,
    currentUser: moduleUser,
    onLogout: logout,
    onUserUpdate: updateUser,
    onUpdateMaintenance: data.handleUpdateIntervention,
    onRefreshMaintenances: data.loadMaintenances,
    onReservationUpdate: async () => {
      try {
        const res = await api.getReservations();
        data.setReservations(res);
      } catch (e) {
        console.error('Erreur rechargement réservations:', e);
      }
    },
    onToggleMessaging: () => setShowMessaging((v) => !v),
    onToggleMailing: () => setShowMailing((v) => !v),
    onDetachSonos: handleDetachSonos,
    unreadMsgCount,
    magtrisInviteCount,
    onOpenPreferences: () => setShowPreferences(true),
    onOpenHelp: () => setShowHelp(true),
    tabPrefs,
    theme,
    onToggleTheme: toggleTheme,
  };

  return (
    <ErrorBoundary>
      <ToastProvider toast={toast}>
        <UpdateAvailableBanner />
        <Suspense fallback={<AppShellFallback label="Chargement..." />}>
          <AppChrome
            onNavigateToEntity={handleNavigateToEntity}
            apiNetworkStatus={apiNetworkStatus}
            headerProps={headerProps}
            showGoogleBanner={showGoogleBanner && activeModule !== 'vehicles'}
            googleBannerProps={googleBannerProps}
            GoogleCalendarBanner={GoogleCalendarBanner}
          >
            <main id="main-content">
              <ModuleHost
                activeModule={activeModule}
                view={view}
                setView={setView}
                currentDate={currentDate}
                setCurrentDate={setCurrentDate}
                data={data}
                currentUser={moduleUser}
                stockSubTab={stockSubTab}
                setStockSubTab={setStockSubTab}
                allGoogleEvents={allGoogleEvents}
                handleNavigateToEntity={handleNavigateToEntity}
                personnelRefreshKey={personnelRefreshKey}
                navigateToPersonId={navigateToPersonId}
                setNavigateToPersonId={setNavigateToPersonId}
                quickAssignmentSlot={quickAssignmentSlot}
                setQuickAssignmentSlot={setQuickAssignmentSlot}
                googleBannerSlot={
                  <Suspense fallback={null}>
                    <GoogleCalendarBanner {...googleBannerProps} />
                  </Suspense>
                }
                handleCalendarScroll={handleCalendarScroll}
                googleEventForReservation={googleEventForReservation}
                setGoogleEventForReservation={setGoogleEventForReservation}
                googleEvents={googleEvents}
                highlightedReservationIds={highlightedReservationIds}
                reservationToEdit={reservationToEdit}
                setReservationToEdit={setReservationToEdit}
                setSelectedVehicleForDetails={setSelectedVehicleForDetails}
                setVehicleForDialog={setVehicleForDialog}
                setMaintenanceActionType={setMaintenanceActionType}
                setSelectedVehicleForMaintenance={setSelectedVehicleForMaintenance}
                setMaintenanceToEdit={setMaintenanceToEdit}
                openEventDetailsModalRef={openEventDetailsModalRef}
                quickReservationSlot={quickReservationSlot}
                setQuickReservationSlot={setQuickReservationSlot}
                selectedVehicleForDetails={selectedVehicleForDetails}
                handleScheduleMaintenance={handleScheduleMaintenance}
                handleRequestMaintenance={handleRequestMaintenance}
                setSelectedVehicleForKilometrageControl={setSelectedVehicleForKilometrageControl}
                handleReportBreakdown={handleReportBreakdown}
                setShowManagement={setShowManagement}
                setVehicleForManagementEdit={setVehicleForManagementEdit}
                toast={toast}
              />

              <Suspense fallback={null}>
                <GlobalOverlays
                  showManagement={showManagement}
                  setShowManagement={setShowManagement}
                  activeModule={activeModule}
                  setPersonnelRefreshKey={setPersonnelRefreshKey}
                  showSettings={showSettings}
                  setShowSettings={setShowSettings}
                  setActiveModule={setActiveModule}
                  selectedVehicleForMaintenance={selectedVehicleForMaintenance}
                  setSelectedVehicleForMaintenance={setSelectedVehicleForMaintenance}
                  maintenanceToEdit={maintenanceToEdit}
                  setMaintenanceToEdit={setMaintenanceToEdit}
                  maintenanceActionType={maintenanceActionType}
                  setMaintenanceActionType={setMaintenanceActionType}
                  vehicleForDialog={vehicleForDialog}
                  setVehicleForDialog={setVehicleForDialog}
                  vehicleForManagementEdit={vehicleForManagementEdit}
                  setVehicleForManagementEdit={setVehicleForManagementEdit}
                  selectedVehicleForKilometrageControl={selectedVehicleForKilometrageControl}
                  setSelectedVehicleForKilometrageControl={setSelectedVehicleForKilometrageControl}
                  showMessaging={showMessaging}
                  setShowMessaging={setShowMessaging}
                  showMailing={showMailing}
                  setShowMailing={setShowMailing}
                  showPreferences={showPreferences}
                  setShowPreferences={setShowPreferences}
                  palette={palette}
                  setPalette={setPalette}
                  isDark={isDark}
                  toggleTheme={toggleTheme}
                  updatePreferences={updatePreferences}
                  showHelp={showHelp}
                  setShowHelp={setShowHelp}
                  globalAffaireDialog={globalAffaireDialog}
                  setGlobalAffaireDialog={setGlobalAffaireDialog}
                  data={data}
                  currentUser={moduleUser}
                  handleRequestMaintenance={handleRequestMaintenance}
                  handleReportBreakdown={handleReportBreakdown}
                  handleScheduleMaintenance={handleScheduleMaintenance}
                  toast={toast}
                  handleNavigateToEntity={handleNavigateToEntity}
                  toastRef={toastRef}
                />
              </Suspense>
            </main>

            {/* Status bar VS Code */}
            {isVSCode && (
              <Suspense fallback={null}>
                <AppStatusBar activeModule={activeModule} />
              </Suspense>
            )}
          </AppChrome>
        </Suspense>
      </ToastProvider>
    </ErrorBoundary>
  );
}

function App() {
  const searchParams = new URLSearchParams(window.location.search);

  // Fenêtre détachée TetriMag
  if (searchParams.has(MAGTRIS_DETACHED_PARAM)) {
    return (
      <AuthProvider>
        <Suspense fallback={<AppShellFallback label="Chargement de TetriMag..." />}>
          <MagtrisDetachedView />
        </Suspense>
      </AuthProvider>
    );
  }

  // Fenêtre détachée preset vidéo
  const detachedPresetIdParam = searchParams.get('detached-preset');
  const detachedPresetId = Number.parseInt(detachedPresetIdParam || '', 10);
  if (Number.isInteger(detachedPresetId) && detachedPresetId > 0) {
    return (
      <AuthProvider>
        <Suspense
          fallback={
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                height: '100vh',
              }}
            >
              Chargement...
            </div>
          }
        >
          <PresetDetachedView presetId={detachedPresetId} />
        </Suspense>
      </AuthProvider>
    );
  }

  return (
    <AuthProvider>
      <PersonalAuthProvider>
        <AppContent />
      </PersonalAuthProvider>
    </AuthProvider>
  );
}

export default App;
