import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { CurrentUser } from '@tienda-saas/shared';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { TenantMembership } from '../lib/resources.js';

interface AuthContextValue {
  ready: boolean;
  user: CurrentUser | null;
  tenants: TenantMembership[];
  activeTenant: TenantMembership | null;
  canManage: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  selectTenant: (tenantId: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tenants, setTenants] = useState<TenantMembership[]>([]);
  const [activeTenantId, setActiveTenantId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [{ user: current }, { tenants: mine }] = await Promise.all([api.me(), api.myTenants()]);
      setUser(current);
      setTenants(mine);
      setActiveTenantId((previous) => {
        if (previous && mine.some((t) => t.id === previous)) {
          return previous;
        }
        return mine[0]?.id ?? null;
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setTenants([]);
        setActiveTenantId(null);
      } else {
        throw err;
      }
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => setReady(true));
  }, [refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      await api.login(email, password);
      await refresh();
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setTenants([]);
      setActiveTenantId(null);
    }
  }, []);

  const selectTenant = useCallback(
    (tenantId: string) => {
      if (tenants.some((t) => t.id === tenantId)) {
        setActiveTenantId(tenantId);
      }
    },
    [tenants],
  );

  const value = useMemo<AuthContextValue>(() => {
    const activeTenant = tenants.find((t) => t.id === activeTenantId) ?? null;
    return {
      ready,
      user,
      tenants,
      activeTenant,
      canManage: activeTenant?.role === 'OWNER' || activeTenant?.role === 'ADMIN',
      login,
      logout,
      selectTenant,
    };
  }, [ready, user, tenants, activeTenantId, login, logout, selectTenant]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth fuera del proveedor');
  }
  return context;
}
