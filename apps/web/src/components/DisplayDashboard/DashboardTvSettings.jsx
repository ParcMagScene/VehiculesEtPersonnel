// ═══════════════════════════════════════════════════════════════
// DashboardTvSettings — Configuration du Dashboard TV
// Section « Dashboard TV » des paramètres de l'application.
// Les mêmes onglets qu'avant (apparence, messages, couleurs, icônes,
// alertes, photo furtive, Sonos) sans l'aperçu TV.
// ═══════════════════════════════════════════════════════════════

import './DisplayDashboardPanel.css';

import { Bell, Camera, Film, MessageCircle, Music, Palette, Tag } from 'lucide-react';
import { lazy, memo, Suspense, useState } from 'react';

import { Tab, TabList, TabPanel, Tabs } from '@/design-system';

import ErrorBoundary from '../ErrorBoundary';

const AppearanceTab = lazy(() => import('./AppearanceTab'));
const WelcomeMessagesTab = lazy(() => import('./WelcomeMessagesTab'));
const ColorRulesTab = lazy(() => import('./ColorRulesTab'));
const LocationIconsTab = lazy(() => import('./LocationIconsTab'));
const SneakyTab = lazy(() => import('./SneakyTab'));
const TaskAlertsTab = lazy(() => import('./TaskAlertsTab'));
const SonosPanel = lazy(() => import('../sonos/SonosPanel'));

const CONFIG_TABS = [
  { id: 'appearance', label: 'Apparence', icon: Palette },
  { id: 'welcomeMessages', label: 'Messages TV', icon: MessageCircle },
  { id: 'colorRules', label: 'Couleurs', icon: Tag },
  { id: 'locationIcons', label: 'Icônes tâches', icon: Film },
  { id: 'alerts', label: 'Alertes', icon: Bell },
  { id: 'sneaky', label: 'Photo furtive', icon: Camera },
  { id: 'sonos', label: 'Sonos', icon: Music },
];

function DashboardTvSettings({ currentUser }) {
  const [activeTab, setActiveTab] = useState('appearance');

  return (
    <Tabs value={activeTab} onChange={setActiveTab} className="dtv-settings">
      <TabList className="display-subtabs prefs-dashboard-tabs">
        {CONFIG_TABS.map((tab) => (
          <Tab key={tab.id} value={tab.id} icon={<tab.icon size={14} />}>
            {tab.label}
          </Tab>
        ))}
      </TabList>

      <div className="dtv-settings-panel">
        <ErrorBoundary moduleName="Paramètres Dashboard TV">
          <Suspense fallback={<div className="display-loading">Chargement…</div>}>
            <TabPanel value="appearance">
              <AppearanceTab currentUser={currentUser} />
            </TabPanel>
            <TabPanel value="welcomeMessages">
              <WelcomeMessagesTab currentUser={currentUser} />
            </TabPanel>
            <TabPanel value="colorRules">
              <ColorRulesTab currentUser={currentUser} />
            </TabPanel>
            <TabPanel value="locationIcons">
              <LocationIconsTab currentUser={currentUser} />
            </TabPanel>
            <TabPanel value="alerts">
              <TaskAlertsTab currentUser={currentUser} />
            </TabPanel>
            <TabPanel value="sneaky">
              <SneakyTab currentUser={currentUser} />
            </TabPanel>
            <TabPanel value="sonos">
              <SonosPanel currentUser={currentUser} />
            </TabPanel>
          </Suspense>
        </ErrorBoundary>
      </div>
    </Tabs>
  );
}

export default memo(DashboardTvSettings);
