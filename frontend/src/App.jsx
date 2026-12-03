import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import AppLayout from './components/AppLayout.jsx';
import LoginPage from './pages/Login.jsx';
import DashboardPage from './pages/Dashboard.jsx';
import ItemsPage from './pages/items/ItemsPage.jsx';
import ItemsDownloadPage from './pages/items/ItemsDownloadPage.jsx';
import ItemsTrashPage from './pages/items/ItemsTrashPage.jsx';
import OverstockPage from './pages/items/OverstockPage.jsx';
import BarcodeReceptionPage from './pages/items/BarcodeReceptionPage.jsx';
import InventoryAlertsPage from './pages/InventoryAlerts.jsx';
import GroupsPage from './pages/groups/GroupsPage.jsx';
import MovementRequestsPage from './pages/movements/MovementRequestsPage.jsx';
import ApprovalsPage from './pages/movements/ApprovalsPage.jsx';
import LocationsPage from './pages/locations/LocationsPage.jsx';
import ReportsPage from './pages/reports/ReportsPage.jsx';
import AuditLogsPage from './pages/audit/AuditLogsPage.jsx';
import UsersPage from './pages/users/UsersPage.jsx';
import ShopifyPage from './pages/shopify/ShopifyPage.jsx';
import ShopifyCatalogPage from './pages/shopify/ShopifyCatalogPage.jsx';
import StockDistributionPage from './pages/shopify/StockDistributionPage.jsx';
import LocalSalePage from './pages/local-sales/LocalSalePage.jsx';
import { useAuth } from './context/AuthContext.jsx';

function StartPage() {
  const { user } = useAuth();
  return user?.role === 'Vendedor' ? <Navigate to="/venta-local" replace /> : <DashboardPage />;
}

function NonSellerRoutes() {
  const { user } = useAuth();
  return user?.role === 'Vendedor' ? <Navigate to="/venta-local" replace /> : <Outlet />;
}

function AdminRoute() {
  const { user } = useAuth();
  return user?.role === 'Administrador' ? <Outlet /> : <Navigate to="/requests" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<StartPage />} />
        <Route path="venta-local" element={<LocalSalePage />} />
        <Route element={<NonSellerRoutes />}>
          <Route path="inventory/alerts" element={<InventoryAlertsPage />} />
          <Route path="items" element={<ItemsPage key="items-all" />} />
          <Route path="items/local" element={<ItemsPage key="items-local" localOnly />} />
          <Route path="overstock" element={<OverstockPage />} />
          <Route path="items/barcode-reception" element={<BarcodeReceptionPage />} />
          <Route path="items/download" element={<ItemsDownloadPage />} />
          <Route path="items/trash" element={<ItemsTrashPage />} />
          <Route path="groups" element={<GroupsPage />} />
          <Route path="requests" element={<MovementRequestsPage />} />
          <Route element={<AdminRoute />}>
            <Route path="local-requests" element={<MovementRequestsPage localSalesOnly />} />
          </Route>
          <Route path="approvals" element={<ApprovalsPage />} />
          <Route path="locations" element={<LocationsPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="shopify" element={<ShopifyPage />} />
          <Route path="shopify/catalogo" element={<ShopifyCatalogPage />} />
          <Route path="shopify/distribution" element={<StockDistributionPage />} />
          <Route path="audit" element={<AuditLogsPage />} />
          <Route path="users" element={<UsersPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
