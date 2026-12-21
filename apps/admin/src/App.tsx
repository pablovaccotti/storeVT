import { Route, BrowserRouter, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.js';
import { RequireAuth } from './auth/RequireAuth.js';
import { Layout } from './components/Layout.js';
import { AbandonedPage } from './pages/AbandonedPage.js';
import { AppearancePage } from './pages/AppearancePage.js';
import { CategoriesPage } from './pages/CategoriesPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { AuditPage } from './pages/AuditPage.js';
import { ImportsPage } from './pages/ImportsPage.js';
import { InventoryPage } from './pages/InventoryPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { OrderDetailPage } from './pages/OrderDetailPage.js';
import { OrdersPage } from './pages/OrdersPage.js';
import { PaymentSettingsPage } from './pages/PaymentSettingsPage.js';
import { ProductFormPage } from './pages/ProductFormPage.js';
import { ProductsPage } from './pages/ProductsPage.js';
import { ReportsPage } from './pages/ReportsPage.js';
import { ShippingPage } from './pages/ShippingPage.js';
import { TeamPage } from './pages/TeamPage.js';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/ingresar" element={<LoginPage />} />
          <Route
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="pedidos" element={<OrdersPage />} />
            <Route path="pedidos/:orderId" element={<OrderDetailPage />} />
            <Route path="abandonados" element={<AbandonedPage />} />
            <Route path="reportes" element={<ReportsPage />} />
            <Route path="productos" element={<ProductsPage />} />
            <Route path="productos/nuevo" element={<ProductFormPage />} />
            <Route path="productos/:productId" element={<ProductFormPage />} />
            <Route path="categorias" element={<CategoriesPage />} />
            <Route path="inventario" element={<InventoryPage />} />
            <Route path="envios" element={<ShippingPage />} />
            <Route path="pagos" element={<PaymentSettingsPage />} />
            <Route path="apariencia" element={<AppearancePage />} />
            <Route path="importacion" element={<ImportsPage />} />
            <Route path="auditoria" element={<AuditPage />} />
            <Route path="equipo" element={<TeamPage />} />
          </Route>
          <Route path="*" element={<LoginPage />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
