import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useCart } from '../cart/CartContext.js';
import { STORE_SLUG } from '../lib/config.js';
import { getStore } from '../lib/api.js';
import type { StoreInfo, StoreThemePreset } from '../lib/api.js';

function resolveThemePreset(value: string | undefined): StoreThemePreset {
  return value === 'emerald' || value === 'amber' ? value : 'storevt';
}

function navClass({ isActive }: { isActive: boolean }): string {
  return `rounded-[var(--sv-radius-md)] px-3 py-1.5 text-sm font-medium transition-colors duration-200 ${
    isActive ? 'bg-[var(--sv-cyan)] text-black' : 'text-[var(--sv-ink-inverse)] hover:bg-white/10'
  }`;
}

export function Layout() {
  const { count } = useCart();
  const [store, setStore] = useState<StoreInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStore(STORE_SLUG)
      .then(({ store: info }) => {
        if (!cancelled) {
          setStore(info);
          document.title = `${info.name} · StoreVT`;
        }
      })
      .catch(() => {
        if (!cancelled) {
          document.title = 'StoreVT';
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const themePreset = resolveThemePreset(store?.themePreset);

  return (
    <div data-theme={themePreset} className="min-h-screen bg-[var(--sv-black)] text-white">
      <header className="bg-[var(--sv-black)]" style={{ borderBottom: 'var(--sv-border-ghost)' }}>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <Link
            to="/"
            className="text-xl font-extrabold tracking-tight text-white"
            aria-label="StoreVT · Inicio"
          >
            Store<span className="text-[var(--sv-cyan)]">VT</span>
          </Link>
          <nav aria-label="Tienda" className="ml-auto">
            <ul className="flex items-center gap-1">
              <li>
                <NavLink to="/" end className={navClass}>
                  Inicio
                </NavLink>
              </li>
              <li>
                <NavLink to="/catalogo" className={navClass}>
                  Catálogo
                </NavLink>
              </li>
              <li>
                <NavLink to="/carrito" className={navClass}>
                  Carrito
                  {count > 0 && (
                    <span
                      aria-label={`${count} productos en el carrito`}
                      className="ml-1.5 inline-block min-w-5 rounded-[var(--sv-radius-pill)] bg-[var(--sv-cyan)] px-1.5 py-0.5 text-center text-xs font-bold text-black"
                    >
                      {count}
                    </span>
                  )}
                </NavLink>
              </li>
            </ul>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
      <footer className="bg-[var(--sv-black)]" style={{ borderTop: 'var(--sv-border-ghost)' }}>
        <div className="mx-auto max-w-6xl space-y-3 px-4 py-8 text-sm text-[var(--sv-fog)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-base font-extrabold tracking-tight text-white">
              Store<span className="text-[var(--sv-cyan)]">VT</span>
            </p>
            <nav aria-label="Secundaria">
              <ul className="flex gap-4">
                <li>
                  <Link to="/" className="hover:text-white">
                    Inicio
                  </Link>
                </li>
                <li>
                  <Link to="/catalogo" className="hover:text-white">
                    Catálogo
                  </Link>
                </li>
                <li>
                  <Link to="/carrito" className="hover:text-white">
                    Carrito
                  </Link>
                </li>
              </ul>
            </nav>
          </div>
          <hr className="border-white/5" />
          <p>
            {store?.name ?? 'Tienda'} · Pequeños electrodomésticos y productos eléctricos ·
            Argentina
          </p>
          <p>Precios en {store?.currency ?? 'ARS'}. Checkout online con envío o retiro en local.</p>
        </div>
      </footer>
    </div>
  );
}
