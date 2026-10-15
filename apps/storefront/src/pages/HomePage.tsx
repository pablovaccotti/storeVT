import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { STORE_SLUG } from '../lib/config.js';
import { listCategories, listProducts } from '../lib/api.js';
import type { Category, PublicProduct } from '../lib/api.js';
import { ApiError } from '../lib/api.js';
import { ProductCard } from '../components/ProductCard.js';
import { EmptyState, ErrorBox, Spinner } from '../components/ui.js';

export function HomePage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [latest, setLatest] = useState<PublicProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [cats, products] = await Promise.all([
          listCategories(STORE_SLUG),
          listProducts(STORE_SLUG, { pageSize: 8 }),
        ]);
        if (!cancelled) {
          setCategories(cats.categories.filter((c) => !c.parentId).slice(0, 8));
          setLatest(products.items);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar la tienda');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return <Spinner label="Cargando la tienda…" />;
  }
  if (error) {
    return <ErrorBox message={error} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="space-y-8">
      <section className="rounded bg-emerald-800 p-6 text-white md:p-10">
        <h1 className="text-2xl font-bold md:text-4xl">
          Pequeños electrodomésticos y productos eléctricos
        </h1>
        <p className="mt-2 max-w-xl">
          Catálogo con precios y disponibilidad actualizados. Elegí, agregá al carrito y reservá tu
          compra.
        </p>
        <Link
          to="/catalogo"
          className="mt-4 inline-block rounded bg-white px-5 py-2 font-medium text-emerald-800"
        >
          Ver catálogo
        </Link>
      </section>

      {categories.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">Categorías</h2>
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {categories.map((category) => (
              <li key={category.id}>
                <Link
                  to={`/catalogo?categoria=${encodeURIComponent(category.slug)}`}
                  className="block rounded border bg-white p-3 text-center font-medium hover:shadow"
                >
                  {category.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">Novedades</h2>
          <Link to="/catalogo" className="text-sm text-emerald-800 underline">
            Ver todo
          </Link>
        </div>
        {latest.length === 0 ? (
          <EmptyState title="Todavía no hay productos publicados" />
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {latest.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
