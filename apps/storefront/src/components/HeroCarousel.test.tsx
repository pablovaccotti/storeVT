import { fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeroCarousel } from './HeroCarousel.js';
import type { PublicProduct } from '../lib/api.js';

function makeProduct(id: string, name: string): PublicProduct {
  return {
    id,
    slug: `prod-${id}`,
    name,
    description: `Descripción de ${name}`,
    brand: null,
    currency: 'ARS',
    minPrice: '1500.00',
    images: [],
    variants: [
      {
        id: `v-${id}`,
        name: 'Única',
        price: '1500.00',
        compareAtPrice: null,
        stock: 5,
        available: true,
        attributes: null,
        position: 0,
      },
    ],
    categories: [],
  };
}

const products = [makeProduct('a', 'Ventilador Turbo'), makeProduct('b', 'Pava Eléctrica')];

function renderCarousel(items: PublicProduct[] = products) {
  return render(
    <MemoryRouter>
      <HeroCarousel products={items} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('HeroCarousel', () => {
  it('muestra el primer producto con precio y enlace real', () => {
    renderCarousel();
    expect(screen.getByRole('heading', { name: 'Ventilador Turbo' })).toBeInTheDocument();
    expect(screen.getByText(/1\.500/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver producto' })).toHaveAttribute(
      'href',
      '/producto/prod-a',
    );
  });

  it('avanza automáticamente cada 6 segundos', () => {
    renderCarousel();
    expect(screen.getByRole('heading', { name: 'Ventilador Turbo' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByRole('heading', { name: 'Pava Eléctrica' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByRole('heading', { name: 'Ventilador Turbo' })).toBeInTheDocument();
  });

  it('pausa al interactuar y reanuda al salir', () => {
    renderCarousel();
    const region = screen.getByRole('region', { name: 'Carrusel de productos destacados' });
    fireEvent.pointerEnter(region);
    act(() => {
      vi.advanceTimersByTime(12000);
    });
    expect(screen.getByRole('heading', { name: 'Ventilador Turbo' })).toBeInTheDocument();
    fireEvent.pointerLeave(region);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByRole('heading', { name: 'Pava Eléctrica' })).toBeInTheDocument();
  });

  it('permite elegir manualmente y no duplica con pocos productos', () => {
    renderCarousel([products[0]!]);
    expect(screen.queryByRole('button', { name: /Producto anterior/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Elegir producto' })).not.toBeInTheDocument();
    renderCarousel();
    fireEvent.click(screen.getByRole('button', { name: /Mostrar producto 2/ }));
    expect(screen.getByRole('heading', { name: 'Pava Eléctrica' })).toBeInTheDocument();
  });

  it('no rota con movimiento reducido', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    renderCarousel();
    act(() => {
      vi.advanceTimersByTime(18000);
    });
    expect(screen.getByRole('heading', { name: 'Ventilador Turbo' })).toBeInTheDocument();
  });

  it('muestra estado elegante sin productos', () => {
    renderCarousel([]);
    expect(screen.getByText('Todavía no hay productos destacados.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Explorar productos' })).toHaveAttribute(
      'href',
      '/catalogo',
    );
  });

  it('se desmonta sin errores pendientes', () => {
    const { unmount } = renderCarousel();
    unmount();
    act(() => {
      vi.advanceTimersByTime(60000);
    });
  });
});
