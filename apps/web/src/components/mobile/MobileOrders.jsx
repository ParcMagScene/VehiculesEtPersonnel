import './MobileModuleWrapper.css';

import { lazy, Suspense } from 'react';

const OrdersPanel = lazy(() => import('../orders/OrdersPanel'));

function MobileOrders({ currentUser }) {
  return (
    <div className="mobile-module-wrapper">
      <div className="mobile-module-content">
        <Suspense fallback={<div className="mobile-module-loading">Chargement...</div>}>
          <OrdersPanel currentUser={currentUser} isMobile />
        </Suspense>
      </div>
    </div>
  );
}

export default MobileOrders;
