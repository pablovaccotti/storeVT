import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { STORE_SLUG } from '../lib/config.js';
import { validateCart } from '../lib/api.js';
import type { CartValidation } from '../lib/api.js';

// El carrito guarda solo identificadores y cantidades (D29): nunca precios,
// stock ni totales. Todo importe se revalida en el servidor.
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
  add: (variantId: string, quantity?: number) => void;
  setQuantity: (variantId: string, quantity: number) => void;
  remove: (variantId: string) => void;
  removeUnavailable: () => void;
  revalidate: () => Promise<void>;
  clear: () => void;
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

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(() => loadLines());
  const [validation, setValidation] = useState<CartValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(lines));
    } catch {
      // Almacenamiento no disponible: el carrito vive solo en memoria.
    }
  }, [lines]);

  const revalidate = useCallback(async () => {
    if (lines.length === 0) {
      setValidation(null);
      setError(null);
      return;
    }
    setValidating(true);
    setError(null);
    try {
      const result = await validateCart(STORE_SLUG, lines);
      setValidation(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo validar el carrito');
    } finally {
      setValidating(false);
    }
  }, [lines]);

  useEffect(() => {
    void revalidate();
  }, [revalidate]);

  const add = useCallback((variantId: string, quantity = 1) => {
    setLines((previous) => {
      const existing = previous.find((line) => line.variantId === variantId);
      if (existing) {
        return previous.map((line) =>
          line.variantId === variantId
            ? { ...line, quantity: Math.min(99, line.quantity + quantity) }
            : line,
        );
      }
      return [...previous, { variantId, quantity: Math.min(99, Math.max(1, quantity)) }].slice(
        0,
        50,
      );
    });
  }, []);

  const setQuantity = useCallback((variantId: string, quantity: number) => {
    setLines((previous) =>
      quantity <= 0
        ? previous.filter((line) => line.variantId !== variantId)
        : previous.map((line) =>
            line.variantId === variantId ? { ...line, quantity: Math.min(99, quantity) } : line,
          ),
    );
  }, []);

  const remove = useCallback((variantId: string) => {
    setLines((previous) => previous.filter((line) => line.variantId !== variantId));
  }, []);

  const removeUnavailable = useCallback(() => {
    setLines((previous) => {
      const okIds = new Set(
        (validation?.items ?? []).filter((item) => item.ok).map((item) => item.variantId),
      );
      // Sin validación vigente se conservan todas (no se adivina).
      if (!validation) {
        return previous;
      }
      return previous.filter((line) => okIds.has(line.variantId));
    });
  }, [validation]);

  const clear = useCallback(() => {
    setLines([]);
    setValidation(null);
  }, []);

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
