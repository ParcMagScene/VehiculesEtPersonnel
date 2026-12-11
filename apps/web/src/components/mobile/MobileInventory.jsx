import './MobileListSkeleton.css';
import './MobileModuleWrapper.css';

import { lazy, Suspense } from 'react';

import MobileListSkeleton from './MobileListSkeleton';
const InventoryPanel = lazy(() => import('../inventory/InventoryPanel'));

function MobileInventory() {
  return (
    <div className="mobile-module-wrapper">
      <div className="mobile-module-content">
        <Suspense fallback={<MobileListSkeleton rows={6} variant="cards" />}>
          <InventoryPanel />
        </Suspense>
      </div>
    </div>
  );
}

export default MobileInventory;
