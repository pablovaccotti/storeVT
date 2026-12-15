import { Route, BrowserRouter, Routes } from 'react-router-dom';
import { CartProvider } from './cart/CartContext.js';
import { Layout } from './components/Layout.js';
import { CartPage } from './pages/CartPage.js';
import { CatalogPage } from './pages/CatalogPage.js';
import { CheckoutPage } from './pages/CheckoutPage.js';
import { HomePage } from './pages/HomePage.js';
import { OrderPage } from './pages/OrderPage.js';
import { ProductDetailPage } from './pages/ProductDetailPage.js';
import { RecoveryPage } from './pages/RecoveryPage.js';
import { EmptyState } from './components/ui.js';

export function App() {
  return (
    <BrowserRouter>
      <CartProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="catalogo" element={<CatalogPage />} />
            <Route path="producto/:productSlug" element={<ProductDetailPage />} />
            <Route path="carrito" element={<CartPage />} />
            <Route path="checkout" element={<CheckoutPage />} />
            <Route path="pedido/:number" element={<OrderPage />} />
            <Route path="recuperar" element={<RecoveryPage />} />
            <Route
              path="*"
              element={<EmptyState title="Página no encontrada" hint="Volvé al inicio." />}
            />
          </Route>
        </Routes>
      </CartProvider>
    </BrowserRouter>
  );
}
