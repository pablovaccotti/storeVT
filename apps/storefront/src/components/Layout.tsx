import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useCart } from '../cart/CartContext.js';
import { STORE_SLUG } from '../lib/config.js';
import { getStore } from '../lib/api.js';
import type { StoreInfo } from '../lib/api.js';

export function Layout() {
  const { count } = useCart();
  const [store, setStore] = useState<StoreInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStore(STORE_SLUG)
      .then(({ store: info }) => {
        if (!cancelled) {
          setStore(info);
          document.title = info.name;
        }
      })
      .catch(() => {
        if (!cancelled) {
          document.title = 'Tienda';
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <Link to="/" className="text-lg font-bold text-emerald-800">
            {store?.name ?? 'Tienda'}
          </Link>
          <nav aria-label="Tienda" className="ml-auto">
            <ul className="flex items-center gap-1">
              <li>
                <NavLink
                  to="/"
                  end
                  className={({ isActive }) =>
                    `rounded px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-200'}`
                  }
                >
                  Inicio
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/catalogo"
                  className={({ isActive }) =>
                    `rounded px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-200'}`
                  }
                >
                  Catálogo
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/carrito"
                  className={({ isActive }) =>
                    `rounded px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-200'}`
                  }
                >
                  Carrito{count > 0 ? ` (${count})` : ''}
                </NavLink>
              </li>
            </ul>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t bg-white">
        <div className="mx-auto max-w-6xl px-4 py-4 text-sm text-slate-500">
          <p>
            {store?.name ?? 'Tienda'} · Pequeños electrodomésticos y productos eléctricos ·
            Argentina
          </p>
          <p>Precios en {store?.currency ?? 'ARS'}. El checkout estará disponible próximamente.</p>
        </div>
      </footer>
    </div>
  );
}
