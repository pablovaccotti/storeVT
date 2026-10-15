import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HomePage } from './HomePage.js';
import * as api from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  listCategories: vi.fn(),
  listProducts: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCategories).mockResolvedValue({
    categories: [{ id: 'c1', name: 'Clima', slug: 'clima', parentId: null, position: 0 }],
  });
  vi.mocked(api.listProducts).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 8 });
});

describe('HomePage', () => {
  it('muestra categorías y estado vacío', async () => {
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Clima')).toBeInTheDocument();
    expect(screen.getByText('Todavía no hay productos publicados')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver catálogo' })).toBeInTheDocument();
  });

  it('muestra error con reintento', async () => {
    vi.mocked(api.listProducts).mockRejectedValue(new Error('caído'));
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la tienda');
  });
});
