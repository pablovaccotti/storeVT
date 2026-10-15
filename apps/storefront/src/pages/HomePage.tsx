import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { STORE_SLUG } from '../lib/config.js';
import { listCategories, listProducts } from '../lib/api.js';
import type { Category, PublicProduct } from '../lib/api.js';
import { ApiError } from '../lib/api.js';
import { HeroCarousel } from '../components/HeroCarousel.js';
import { ProductCard } from '../components/ProductCard.js';
import { EmptyState, ErrorBox, SectionHeading, Spinner } from '../components/ui.js';

function BenefitIcon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      className="h-6 w-6 text-[var(--sv-cyan)]"
    >
      <path d={d} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const BENEFITS = [
  {
    title: 'Precios en pesos',
    text: 'Importes claros en ARS, calculados en el servidor.',
    icon: 'M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  },
  {
    title: 'Disponibilidad verificada',
    text: 'El stock se confirma contra inventario real.',
    icon: 'M20 6 9 17l-5-5',
  },
  {
    title: 'Catálogo actualizado',
    text: 'Productos publicados y vigentes de la tienda.',
    icon: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6',
  },
];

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

  const bentoMain = categories.slice(0, 1);
  const bentoRest = categories.slice(1, 5);

  return (
    <div className="space-y-12 md:space-y-16">
      <HeroCarousel products={latest} />

      {/* 02 · Beneficios */}
      <section aria-label="Beneficios de compra">
        <ul className="grid gap-3 md:grid-cols-3">
          {BENEFITS.map((benefit) => (
            <li key={benefit.title} className="sv-card flex items-start gap-3 p-5">
              <BenefitIcon d={benefit.icon} />
              <div>
                <p className="font-bold text-white">{benefit.title}</p>
                <p className="mt-0.5 text-sm text-[var(--sv-ink-inverse)]">{benefit.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 03 · Destacados */}
      <section id="novedades" aria-label="Productos destacados">
        <SectionHeading
          eyebrow="Selección StoreVT"
          title="Elegidos para vos"
          subtitle="Tecnología útil para todos los días."
        />
        {latest.length === 0 ? (
          <EmptyState title="Todavía no hay productos publicados" />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
              {latest.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
            <div className="mt-4 text-center">
              <Link
                to="/catalogo"
                className="text-sm font-semibold text-slate-300 underline underline-offset-4 hover:text-white"
              >
                Ver todo el catálogo
              </Link>
            </div>
          </>
        )}
      </section>

      {/* 04 · Bento de categorías */}
      {categories.length > 0 && (
        <section aria-label="Categorías">
          <SectionHeading eyebrow="Explorar" title="Comprá por categoría" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:grid-rows-2 md:gap-4">
            {bentoMain.map((category) => (
              <Link
                key={category.id}
                to={`/catalogo?categoria=${encodeURIComponent(category.slug)}`}
                className="relative col-span-2 row-span-2 overflow-hidden rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-6 text-white transition-transform duration-200 hover:-translate-y-0.5 md:p-8"
              >
                <div aria-hidden="true" className="sv-glow absolute -right-16 -top-16 h-64 w-64" />
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--sv-cyan)]">
                  Destacada
                </p>
                <p className="mt-2 text-2xl font-extrabold tracking-tight md:text-3xl">
                  {category.name}
                </p>
                <p className="mt-2 text-sm text-[var(--sv-ink-inverse)]">Ver productos →</p>
              </Link>
            ))}
            {bentoRest.map((category) => (
              <Link
                key={category.id}
                to={`/catalogo?categoria=${encodeURIComponent(category.slug)}`}
                className="sv-card sv-card-lift p-5"
              >
                <p className="text-lg font-bold tracking-tight text-white">{category.name}</p>
                <p className="mt-1 text-sm text-[var(--sv-fog)]">Ver productos →</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 05 · Innovación */}
      <section className="relative overflow-hidden rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-6 text-white md:p-12">
        <div aria-hidden="true" className="sv-grid-lines absolute inset-0" />
        <div aria-hidden="true" className="sv-glow absolute -left-24 bottom-0 h-80 w-80" />
        <div className="relative max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-[var(--sv-cyan)]">
            Diseño y funcionalidad
          </p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight md:text-4xl">
            Pensados para el hogar real.
          </h2>
          <p className="mt-3 text-[var(--sv-ink-inverse)]">
            Cada producto del catálogo está elegido por su utilidad diaria: instalación simple,
            materiales durables y precios claros en pesos. Sin vueltas, sin letra chica.
          </p>
          <Link
            to="/catalogo"
            className="sv-cta mt-5 inline-block rounded-[var(--sv-radius-md)] px-6 py-3 text-sm text-black"
          >
            Explorar productos
          </Link>
        </div>
      </section>
    </div>
  );
}
