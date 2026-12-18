import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { AnalyticsDashboard } from './components/AnalyticsDashboard';
import { AuditModule } from './components/AuditModule';
import { CatalogModule } from './components/CatalogModule';
import { CustomerStorefront } from './components/CustomerStorefront';
import { InventoryModule } from './components/InventoryModule';
import { Layout } from './components/Layout';
import { LoginView } from './components/LoginView';
import { OrdersModule } from './components/OrdersModule';
import { AppDispatch, RootState } from './store';
import {
  fetchVendors,
  fetchWarehouses,
  setActiveTab,
} from './store/platformSlice';

export function App() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId, activeTab } = useSelector(
    (state: RootState) => state.platform
  );

  useEffect(() => {
    if (user) {
      dispatch(fetchVendors());
      if (user.role === 'CUSTOMER') {
        dispatch(setActiveTab('catalog'));
      } else if (!user.permissions.includes('analytics:read')) {
        dispatch(setActiveTab('inventory'));
      }
    }
  }, [user, dispatch]);

  useEffect(() => {
    if (user && selectedVendorId) {
      dispatch(fetchWarehouses(selectedVendorId));
    }
  }, [user, selectedVendorId, dispatch]);

  if (!user) {
    return <LoginView />;
  }

  if (user.role === 'CUSTOMER') {
    return (
      <Layout>
        <CustomerStorefront />
      </Layout>
    );
  }

  return (
    <Layout>
      {activeTab === 'analytics' && <AnalyticsDashboard />}
      {activeTab === 'catalog' && <CatalogModule />}
      {activeTab === 'inventory' && <InventoryModule />}
      {activeTab === 'orders' && <OrdersModule />}
      {activeTab === 'audit' && <AuditModule />}
    </Layout>
  );
}

export default App;
