import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PublicProduct } from '../lib/api.js';
import { formatARS } from '../lib/format.js';
import {
  discountPercent,
  firstAvailableVariant,
  initials,
  selectCarouselProducts,
} from '../lib/product.js';

const ROTATE_MS = 6000;
const MAX_SLIDES = 6;

function SlideImage({ product }: { product: PublicProduct }) {
  const image = product.images[0];
  if (!image) {
    return (
      <span
        aria-hidden="true"
        className="flex aspect-square w-full max-w-md items-center justify-center rounded-[var(--sv-radius-xl)] bg-white/[0.04]"
        style={{ border: 'var(--sv-border-dark)' }}
      >
        <span className="sv-placeholder flex h-24 w-24 items-center justify-center rounded-[16px] text-3xl">
          {initials(product.name)}
        </span>
      </span>
    );
  }
  return (
    <img
      src={`/${image.path}`}
      alt={image.alt ?? product.name}
      className="aspect-square w-full max-w-md rounded-[var(--sv-radius-xl)] object-cover"
      loading="eager"
    />
  );
}

export function HeroCarousel({ products }: { products: PublicProduct[] }) {
  const slides = useMemo(() => selectCarouselProducts(products, MAX_SLIDES), [products]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hidden, setHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const idsKey = slides.map((slide) => slide.id).join(',');
  const idsRef = useRef(idsKey);

  useEffect(() => {
    if (idsRef.current !== idsKey) {
      idsRef.current = idsKey;
      setIndex(0);
    }
  }, [idsKey]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const running = slides.length > 1 && !reducedMotion && !paused && !hidden;

  useEffect(() => {
    if (!running) {
      return;
    }
    const id = window.setInterval(() => {
      setIndex((current) => (current + 1) % slides.length);
    }, ROTATE_MS);
    return () => window.clearInterval(id);
  }, [running, slides.length]);

  const goTo = useCallback(
    (next: number) => {
      if (slides.length === 0) {
        return;
      }
      setIndex(((next % slides.length) + slides.length) % slides.length);
    },
    [slides.length],
  );

  if (slides.length === 0) {
    return (
      <section
        aria-label="Productos destacados"
        className="relative overflow-hidden rounded-[var(--sv-radius-xl)] bg-[var(--sv-black)] p-6 text-white md:p-12"
      >
        <div aria-hidden="true" className="sv-grid-lines absolute inset-0" />
        <div className="relative max-w-xl">
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-[var(--sv-cyan)]">
            StoreVT
          </p>
          <p className="mt-3 text-2xl font-extrabold tracking-tight md:text-4xl">
            Todavía no hay productos destacados.
          </p>
          <Link
            to="/catalogo"
            className="sv-cta mt-6 inline-block rounded-[var(--sv-radius-md)] px-6 py-3 text-sm text-black"
          >
            Explorar productos
          </Link>
        </div>
      </section>
    );
  }

  const current = slides[index] ?? slides[0];
  if (!current) {
    return null;
  }
  const variant = firstAvailableVariant(current);
  const discount = variant ? discountPercent(variant) : 0;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Carrusel de productos destacados"
      className="relative overflow-hidden rounded-[var(--sv-radius-xl)] bg-[var(--sv-black)] text-white"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div aria-hidden="true" className="sv-grid-lines absolute inset-0" />
      <div aria-hidden="true" className="sv-glow absolute -left-24 top-0 h-96 w-96" />
      <span aria-live="polite" className="sr-only">
        {current.name}
      </span>

      <div className="relative grid gap-6 p-5 sm:p-8 md:grid-cols-2 md:items-center md:p-12">
        <div className="relative mx-auto w-full max-w-md">
          <div aria-hidden="true" className="sv-glow absolute inset-0" />
          <div className="sv-float relative">
            <div className="grid">
              {slides.map((slide, slideIndex) => {
                const active = slideIndex === index;
                const slideImage = slide.images[0];
                return (
                  <div
                    key={slide.id}
                    aria-hidden={!active}
                    className={`col-start-1 row-start-1 transition-[opacity,transform] duration-500 ${
                      active ? 'visible opacity-100' : 'invisible opacity-0'
                    } ${reducedMotion ? '' : active ? '' : 'translate-x-4'}`}
                  >
                    {slideImage ? (
                      <img
                        src={`/${slideImage.path}`}
                        alt={active ? (slideImage.alt ?? slide.name) : ''}
                        className="aspect-square w-full rounded-[var(--sv-radius-xl)] object-cover"
                        loading={slideIndex === 0 ? 'eager' : 'lazy'}
                      />
                    ) : (
                      <span className="flex aspect-square w-full items-center justify-center rounded-[var(--sv-radius-xl)] bg-white/[0.04]">
                        <span className="sv-placeholder flex h-24 w-24 items-center justify-center rounded-[16px] text-3xl">
                          {initials(slide.name)}
                        </span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="sv-glass rounded-[var(--sv-radius-xl)] p-6 md:p-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--sv-cyan)]">
            Destacado
          </p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight md:text-4xl">
            {current.name}
          </h2>
          {current.description && (
            <p className="mt-2 line-clamp-3 text-[var(--sv-ink-inverse)]">{current.description}</p>
          )}
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold md:text-3xl">
              {formatARS(current.minPrice, current.currency)}
            </span>
            {discount > 0 && (
              <span className="rounded-[var(--sv-radius-pill)] bg-[var(--sv-cyan)]/15 px-2.5 py-0.5 text-xs font-bold text-[var(--sv-cyan)]">
                -{discount}%
              </span>
            )}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              to={`/producto/${current.slug}`}
              className="sv-cta rounded-[var(--sv-radius-md)] px-6 py-3 text-sm text-black"
            >
              Ver producto
            </Link>
            {slides.length > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Producto anterior"
                  onClick={() => goTo(index - 1)}
                  className="rounded-[var(--sv-radius-md)] border border-white/20 px-3 py-2 text-sm font-semibold text-white transition-colors duration-200 hover:bg-white/10"
                >
                  ←
                </button>
                <button
                  type="button"
                  aria-label="Producto siguiente"
                  onClick={() => goTo(index + 1)}
                  className="rounded-[var(--sv-radius-md)] border border-white/20 px-3 py-2 text-sm font-semibold text-white transition-colors duration-200 hover:bg-white/10"
                >
                  →
                </button>
              </div>
            )}
          </div>
          {slides.length > 1 && (
            <div className="mt-4 flex gap-2" role="group" aria-label="Elegir producto">
              {slides.map((slide, slideIndex) => (
                <button
                  key={slide.id}
                  type="button"
                  aria-label={`Mostrar producto ${slideIndex + 1}: ${slide.name}`}
                  aria-current={slideIndex === index}
                  onClick={() => goTo(slideIndex)}
                  className={`h-2 rounded-full transition-all duration-300 ${
                    slideIndex === index
                      ? 'w-8 bg-[var(--sv-cyan)]'
                      : 'w-2 bg-white/25 hover:bg-white/50'
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
