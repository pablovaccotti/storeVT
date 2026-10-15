import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { STORE_SLUG } from '../lib/config.js';
import { ApiError, listCategories, listProducts } from '../lib/api.js';
import type { Category, Paginated, PublicProduct } from '../lib/api.js';
import { ProductCard } from '../components/ProductCard.js';
import {
  EmptyState,
  ErrorBox,
  Pagination,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';

const PAGE_SIZE = 12;

export function CatalogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState<Category[]>([]);
  const [result, setResult] = useState<Paginated<PublicProduct> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const search = searchParams.get('buscar') ?? '';
  const category = searchParams.get('categoria') ?? '';
  const order = searchParams.get('orden') ?? 'newest';
  const page = Number(searchParams.get('pagina') ?? '1') || 1;

  const update = useCallback(
    (next: Record<string, string>) => {
      const updated = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(next)) {
        if (value) {
          updated.set(key, value);
        } else {
          updated.delete(key);
        }
      }
      setSearchParams(updated);
    },
    [searchParams, setSearchParams],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cats, products] = await Promise.all([
        listCategories(STORE_SLUG),
        listProducts(STORE_SLUG, {
          search: search || undefined,
          category: category || undefined,
          order,
          page,
          pageSize: PAGE_SIZE,
        }),
      ]);
      setCategories(cats.categories);
      setResult(products);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el catálogo');
    } finally {
      setLoading(false);
    }
  }, [search, category, order, page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div
        className="bg-[var(--sv-space)] p-6 sm:p-8 md:p-10"
        style={{ borderRadius: 'var(--sv-radius-card)', border: 'var(--sv-border-ghost)' }}
      >
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--sv-cyan)]">Tienda</p>
        <h1 className="mt-1 text-3xl font-extrabold leading-[1.1] tracking-[-0.03em] text-white md:text-5xl">
          Catálogo
        </h1>
        <p className="mt-1 text-[var(--sv-ink-inverse)]">
          Precios en pesos, disponibilidad verificada y novedades primero si querés.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
          <TextInput
            aria-label="Buscar productos"
            placeholder="Buscar…"
            defaultValue={search}
            onChange={(event) => update({ buscar: event.target.value, pagina: '' })}
          />
          <SelectInput
            aria-label="Categoría"
            value={category}
            onChange={(event) => update({ categoria: event.target.value, pagina: '' })}
          >
            <option value="">Todas las categorías</option>
            {categories.map((c) => (
              <option key={c.id} value={c.slug}>
                {c.name}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            aria-label="Orden"
            value={order}
            onChange={(event) => update({ orden: event.target.value })}
          >
            <option value="newest">Novedades</option>
            <option value="name">Nombre</option>
            <option value="price_asc">Menor precio</option>
            <option value="price_desc">Mayor precio</option>
          </SelectInput>
        </div>
      </div>
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {loading || !result ? (
        <Spinner label="Buscando productos…" />
      ) : result.items.length === 0 ? (
        <EmptyState title="Sin resultados" hint="Probá con otra búsqueda o categoría." />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            {result.items.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
          <div className="flex justify-center">
            <Pagination
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
              onPage={(next) => update({ pagina: String(next) })}
            />
          </div>
        </>
      )}
    </div>
  );
}
