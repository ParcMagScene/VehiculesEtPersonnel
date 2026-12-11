import './MobileListSkeleton.css';
import './MobileModuleWrapper.css';

import { lazy, Suspense } from 'react';

import MobileListSkeleton from './MobileListSkeleton';
const EquipmentPanel = lazy(() => import('../equipment/EquipmentPanel'));

function MobileEquipment({ initialTab = 'inventory', currentUser }) {
  return (
    <div className="mobile-module-wrapper">
      <div className="mobile-module-content">
        <Suspense fallback={<MobileListSkeleton rows={6} variant="cards" />}>
          <EquipmentPanel initialTab={initialTab} isMobile={true} currentUser={currentUser} />
        </Suspense>
      </div>
    </div>
  );
}

export default MobileEquipment;
