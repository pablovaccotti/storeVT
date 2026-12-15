import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCart } from '../cart/CartContext.js';
import { ApiError, recoverCart } from '../lib/api.js';
import { STORE_SLUG } from '../lib/config.js';
import { Button, EmptyState, ErrorBox, Spinner } from '../components/ui.js';

type RecoveryState =
  | { kind: 'loading' }
  | { kind: 'ok' }
  | { kind: 'auth' }
  | { kind: 'error'; message: string };

// El token viaja en el fragmento (`#<token>`), que el navegador no envía al
// servidor. Se valida el formato antes de llamar a la API.
function tokenFromHash(): string {
  const hash = window.location.hash.replace(/^#/, '').trim();
  return /^[0-9a-f]{64}$/.test(hash) ? hash : '';
}

function recoveryMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'RECOVERY_EXPIRED') {
      return 'El enlace venció. Volvé a armar tu carrito o escribinos.';
    }
    if (err.code === 'RECOVERY_USED') {
      return 'Este enlace ya fue usado. Si necesitás ayuda, escribinos.';
    }
    if (err.code === 'RECOVERY_UNAVAILABLE') {
      return 'El carrito ya no se puede recuperar.';
    }
    if (err.code === 'RECOVERY_INVALID') {
      return 'El enlace de recuperación no es válido.';
    }
  }
  return 'No pudimos recuperar el carrito.';
}

export function RecoveryPage() {
  const { revalidate } = useCart();
  const navigate = useNavigate();
  const [state, setState] = useState<RecoveryState>({ kind: 'loading' });
  // Se lee una sola vez: el efecto se reejecuta bajo StrictMode y el token ya
  // se habrá quitado del fragmento. Un token es de un solo uso, así que no se
  // dispara más de una petición por montaje.
  const tokenRef = useRef(tokenFromHash());
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    startedRef.current = true;
    const token = tokenRef.current;
    if (!token) {
      setState({ kind: 'error', message: 'El enlace no incluye un código válido.' });
      return;
    }
    // El token ya se leyó: se quita del historial/barra de direcciones para
    // reducir su exposición. El fragmento nunca llegó al servidor.
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    recoverCart(STORE_SLUG, token)
      .then(async (result) => {
        if (result.authRequired) {
          setState({ kind: 'auth' });
          return;
        }
        // El recupero ya se confirmó en el servidor. Si refrescar el carrito
        // local falla, no se presenta como error del enlace: se navega igual y
        // el carrito se vuelve a leer al entrar.
        await revalidate().catch(() => undefined);
        setState({ kind: 'ok' });
        navigate('/carrito', { replace: true });
      })
      .catch((err: unknown) => {
        setState({ kind: 'error', message: recoveryMessage(err) });
      });
  }, [navigate, revalidate]);

  if (state.kind === 'loading') {
    return <Spinner label="Recuperando tu carrito…" />;
  }

  if (state.kind === 'ok') {
    return <EmptyState title="Carrito recuperado" hint="Te llevamos al carrito…" />;
  }

  if (state.kind === 'auth') {
    return (
      <div className="space-y-3">
        <EmptyState
          title="Carrito asociado a una cuenta"
          hint="Por seguridad no mostramos sus datos sin sesión. Si la cuenta es tuya, ingresá con ella; si no, escribinos."
        />
        <Link to="/carrito">
          <Button variant="secondary">Ir al carrito</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <ErrorBox message={state.message} />
      <Link to="/catalogo">
        <Button>Ver catálogo</Button>
      </Link>
    </div>
  );
}
