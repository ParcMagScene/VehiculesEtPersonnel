import './MobileParcDashboard.css';

import { lazy, Suspense, useState } from 'react';

import { SegmentedControl, Spinner } from '@/design-system';

import { PARC_TABS } from './parcTabs';

const MobilePlanning = lazy(() => import('./MobilePlanning'));
const MobileReservations = lazy(() => import('./MobileReservations'));
const MobileMaintenances = lazy(() => import('./MobileMaintenances'));

function ParcTabFallback() {
  return (
    <div className="mobile-parc-loading">
      <Spinner size="lg" />
    </div>
  );
}

function MobileParcDashboard({
  activeTab = 'planning',
  onTabChange,
  onOpenAvailability,
  reservationPrefill,
  onReservationPrefillConsumed,
  vehicles = [],
  reservations = [],
  maintenances = [],
  clients = [],
  drivers = [],
  garages = [],
  currentUser,
  onReservationCreated,
  onMaintenanceCreated,
  onRefresh,
  reservationsReady = true,
  maintenancesReady = true,
}) {
  const [visitedTabs, setVisitedTabs] = useState(() => new Set([activeTab]));

  const handleTabChange = (tab) => {
    setVisitedTabs((previous) => {
      if (previous.has(activeTab) && previous.has(tab)) return previous;
      const next = new Set(previous);
      next.add(activeTab);
      next.add(tab);
      return next;
    });
    onTabChange?.(tab);
  };

  const shouldRender = (tab) => visitedTabs.has(tab) || activeTab === tab;

  return (
    <div className="mobile-parc">
      <div className="mobile-parc-nav">
        <SegmentedControl
          label="Navigation des véhicules"
          value={activeTab}
          onChange={handleTabChange}
          options={PARC_TABS}
        />
      </div>

      <div className="mobile-parc-content">
        <div className="mobile-parc-panel" hidden={activeTab !== 'planning'}>
          {shouldRender('planning') && (
            <Suspense fallback={<ParcTabFallback />}>
              <MobilePlanning
                vehicles={vehicles}
                reservations={reservations}
                maintenances={maintenances}
                onRefresh={onRefresh}
                onOpenAvailability={onOpenAvailability}
              />
            </Suspense>
          )}
        </div>

        <div
          className="mobile-parc-panel mobile-parc-panel--scroll"
          hidden={activeTab !== 'reservations'}
        >
          {shouldRender('reservations') &&
            (reservationsReady ? (
              <Suspense fallback={<ParcTabFallback />}>
                <MobileReservations
                  vehicles={vehicles}
                  reservations={reservations}
                  clients={clients}
                  drivers={drivers}
                  currentUser={currentUser}
                  reservationPrefill={reservationPrefill}
                  onReservationPrefillConsumed={onReservationPrefillConsumed}
                  onReservationCreated={onReservationCreated}
                  onRefresh={onRefresh}
                />
              </Suspense>
            ) : (
              <ParcTabFallback />
            ))}
        </div>

        <div
          className="mobile-parc-panel mobile-parc-panel--scroll"
          hidden={activeTab !== 'maintenances'}
        >
          {shouldRender('maintenances') &&
            (maintenancesReady ? (
              <Suspense fallback={<ParcTabFallback />}>
                <MobileMaintenances
                  vehicles={vehicles}
                  maintenances={maintenances}
                  garages={garages}
                  currentUser={currentUser}
                  onMaintenanceCreated={onMaintenanceCreated}
                  onRefresh={onRefresh}
                />
              </Suspense>
            ) : (
              <ParcTabFallback />
            ))}
        </div>
      </div>
    </div>
  );
}

export default MobileParcDashboard;
