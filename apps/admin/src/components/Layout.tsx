import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';

const LINKS: Array<{ to: string; label: string; end?: boolean; manageOnly?: boolean }> = [
  { to: '/', label: 'Resumen', end: true },
  { to: '/pedidos', label: 'Pedidos' },
  // El barrido de abandonados ejecuta una acción operativa: solo gestión.
  { to: '/abandonados', label: 'Abandonados', manageOnly: true },
  // Los reportes agregan la operación del comercio: solo dueños y administradores.
  { to: '/reportes', label: 'Reportes', manageOnly: true },
  { to: '/productos', label: 'Productos' },
  { to: '/categorias', label: 'Categorías' },
  { to: '/inventario', label: 'Inventario' },
  { to: '/envios', label: 'Envíos' },
  // Los pagos manuales definen cómo cobra la tienda: solo dueños y administradores.
  { to: '/pagos', label: 'Pagos', manageOnly: true },
  // La apariencia cambia la tienda pública: solo dueños y administradores.
  { to: '/apariencia', label: 'Apariencia', manageOnly: true },
  { to: '/importacion', label: 'Importación' },
  // La auditoría expone IPs y actores: solo dueños y administradores.
  { to: '/auditoria', label: 'Auditoría', manageOnly: true },
  { to: '/equipo', label: 'Equipo', manageOnly: true },
];

export function Layout() {
  const { user, tenants, activeTenant, selectTenant, logout, canManage } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/ingresar');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <span className="text-lg font-bold">Panel · Tienda</span>
          {tenants.length > 1 && (
            <label className="ml-auto flex items-center gap-2 text-sm">
              Comercio
              <select
                aria-label="Comercio activo"
                value={activeTenant?.id ?? ''}
                onChange={(event) => selectTenant(event.target.value)}
                className="rounded border border-slate-300 px-2 py-1"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {tenants.length <= 1 && activeTenant && (
            <span className="ml-auto text-sm text-slate-600">{activeTenant.name}</span>
          )}
          <span className="text-sm text-slate-600">{user?.email}</span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
          >
            Salir
          </button>
        </div>
        <nav aria-label="Administración" className="mx-auto max-w-6xl px-4">
          <ul className="flex flex-wrap gap-1 pb-2">
            {LINKS.filter((link) => !link.manageOnly || canManage).map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  end={link.end}
                  className={({ isActive }) =>
                    `rounded px-3 py-1.5 text-sm font-medium ${
                      isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'
                    }`
                  }
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
