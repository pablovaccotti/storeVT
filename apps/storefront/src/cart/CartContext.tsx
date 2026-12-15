import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { STORE_SLUG } from '../lib/config.js';
import {
  addServerItem,
  clearServerCart,
  getServerCart,
  removeServerItem,
  syncServerCart,
  updateServerItem,
} from '../lib/api.js';
import type { CartValidation, ServerCartView } from '../lib/api.js';

// El carrito persistido vive en el servidor (B5.0, D31): `localStorage` es
// solo caché de interfaz. Toda mutación se confirma contra la API y la UI
// adopta la vista canónica (precios, stock y subtotal del servidor).
export interface CartLine {
  variantId: string;
  quantity: number;
}

interface CartContextValue {
  lines: CartLine[];
  validation: CartValidation | null;
  validating: boolean;
  error: string | null;
  count: number;
  add: (variantId: string, quantity?: number) => Promise<void>;
  setQuantity: (variantId: string, quantity: number) => Promise<void>;
  remove: (variantId: string) => Promise<void>;
  removeUnavailable: () => Promise<void>;
  revalidate: () => Promise<void>;
  clear: () => Promise<void>;
}

const CartContext = createContext<CartContextValue | null>(null);

function storageKey(): string {
  return `storefront:cart:${STORE_SLUG}`;
}

function loadLines(): CartLine[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (item): item is CartLine =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as CartLine).variantId === 'string' &&
          Number.isInteger((item as CartLine).quantity) &&
          (item as CartLine).quantity > 0,
      )
      .slice(0, 50);
  } catch {
    return [];
  }
}

function toValidation(view: ServerCartView): CartValidation {
  return {
    items: view.items,
    subtotal: view.subtotal,
    currency: view.currency,
    okCount: view.okCount,
    totalCount: view.totalCount,
  };
}

function toLines(view: ServerCartView): CartLine[] {
  return view.items.map((item) => ({ variantId: item.variantId, quantity: item.quantity }));
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(() => loadLines());
  const [validation, setValidation] = useState<CartValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Descarta respuestas viejas: al recuperar un carrito, la carga inicial del
  // proveedor puede resolver después y no debe pisar la vista recuperada.
  const loadSeq = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(lines));
    } catch {
      // Almacenamiento no disponible: el carrito vive solo en memoria.
    }
  }, [lines]);

  const applyView = useCallback((view: ServerCartView) => {
    setLines(toLines(view));
    setValidation(toValidation(view));
    setError(null);
  }, []);

  // Carga inicial: adopta el servidor. Si el servidor está vacío pero hay
  // líneas locales (caché previa), las sube una vez y adopta la respuesta
  // canónica; nunca se pisa un carrito del servidor con datos locales.
  const revalidate = useCallback(async () => {
    const seq = ++loadSeq.current;
    setValidating(true);
    setError(null);
    try {
      const view = await getServerCart(STORE_SLUG);
      if (seq !== loadSeq.current) {
        return;
      }
      if (view.totalCount === 0) {
        const local = loadLines();
        if (local.length > 0) {
          const synced = await syncServerCart(STORE_SLUG, local);
          if (seq !== loadSeq.current) {
            return;
          }
          applyView(synced);
          return;
        }
      }
      applyView(view);
    } catch (err) {
      if (seq !== loadSeq.current) {
        return;
      }
      setError(err instanceof Error ? err.message : 'No se pudo cargar el carrito');
    } finally {
      if (seq === loadSeq.current) {
        setValidating(false);
      }
    }
  }, [applyView]);

  useEffect(() => {
    void revalidate();
  }, [revalidate]);

  // Ante un error de mutación se relee el servidor: la UI siempre refleja la
  // respuesta canónica, nunca un estado local divergente.
  const mutate = useCallback(
    async (run: () => Promise<ServerCartView>) => {
      // Invalida cualquier carga previa en vuelo: la mutación es más reciente.
      loadSeq.current += 1;
      setValidating(true);
      try {
        const view = await run();
        applyView(view);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'No se pudo actualizar el carrito';
        try {
          const view = await getServerCart(STORE_SLUG);
          setLines(toLines(view));
          setValidation(toValidation(view));
        } catch {
          // Sin red se conserva la caché local hasta el próximo reintento.
        }
        setError(message);
      } finally {
        setValidating(false);
      }
    },
    [applyView],
  );

  const add = useCallback(
    (variantId: string, quantity = 1) =>
      mutate(() => addServerItem(STORE_SLUG, variantId, quantity)),
    [mutate],
  );

  const setQuantity = useCallback(
    (variantId: string, quantity: number) =>
      quantity <= 0
        ? mutate(() => removeServerItem(STORE_SLUG, variantId))
        : mutate(() => updateServerItem(STORE_SLUG, variantId, quantity)),
    [mutate],
  );

  const remove = useCallback(
    (variantId: string) => mutate(() => removeServerItem(STORE_SLUG, variantId)),
    [mutate],
  );

  // Quita del servidor las líneas inválidas según la última validación.
  const removeUnavailable = useCallback(async () => {
    if (!validation) {
      return;
    }
    const okIds = new Set(validation.items.filter((item) => item.ok).map((item) => item.variantId));
    const remaining = lines
      .filter((line) => okIds.has(line.variantId))
      .map((line) => ({ variantId: line.variantId, quantity: line.quantity }));
    await mutate(() => syncServerCart(STORE_SLUG, remaining));
  }, [validation, lines, mutate]);

  const clear = useCallback(() => mutate(() => clearServerCart(STORE_SLUG)), [mutate]);

  const value = useMemo<CartContextValue>(
    () => ({
      lines,
      validation,
      validating,
      error,
      count: lines.reduce((total, line) => total + line.quantity, 0),
      add,
      setQuantity,
      remove,
      removeUnavailable,
      revalidate,
      clear,
    }),
    [
      lines,
      validation,
      validating,
      error,
      add,
      setQuantity,
      remove,
      removeUnavailable,
      revalidate,
      clear,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart fuera del proveedor');
  }
  return context;
}
