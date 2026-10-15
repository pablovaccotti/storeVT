import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext.js';
import { Spinner } from '../components/ui.js';

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { ready, user } = useAuth();
  const location = useLocation();

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="Cargando sesión…" />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/ingresar" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}
