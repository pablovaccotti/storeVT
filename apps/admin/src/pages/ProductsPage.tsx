import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { Category, Paginated, Product } from '../lib/resources.js';
import { formatARS, statusLabel } from '../lib/format.js';
import {
  Badge,
  Button,
  ConfirmButton,
  EmptyState,
  ErrorBox,
  Pagination,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';

const PAGE_SIZE = 20;

export function ProductsPage() {
  const { activeTenant, canManage } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [order, setOrder] = useState('newest');
  const [page, setPage] = useState(1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [result, setResult] = useState<Paginated<Product> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeTenant) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [products, cats] = await Promise.all([
        api.listProducts(activeTenant.id, {
          search: search || undefined,
          status: status || undefined,
          categoryId: categoryId || undefined,
          order,
          page,
          pageSize: PAGE_SIZE,
        }),
        api.listCategories(activeTenant.id),
      ]);
      setResult(products);
      setCategories(cats.categories);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar');
    } finally {
      setLoading(false);
    }
  }, [activeTenant, search, status, categoryId, order, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeStatus = async (product: Product, next: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED') => {
    if (!activeTenant) {
      return;
    }
    setNotice(null);
    try {
      await api.updateProduct(activeTenant.id, product.id, { status: next });
      setNotice(`«${product.name}» ahora está ${statusLabel(next).toLowerCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar');
    }
  };

  const remove = async (product: Product) => {
    if (!activeTenant) {
      return;
    }
    try {
      await api.deleteProduct(activeTenant.id, product.id);
      setNotice(`«${product.name}» eliminado.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Productos</h1>
        {canManage && (
          <Link to="/productos/nuevo">
            <Button>Crear producto</Button>
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <TextInput
          aria-label="Buscar productos"
          placeholder="Buscar nombre, marca o SKU…"
          value={search}
          onChange={(event) => {
            setPage(1);
            setSearch(event.target.value);
          }}
        />
        <SelectInput
          aria-label="Estado"
          value={status}
          onChange={(event) => {
            setPage(1);
            setStatus(event.target.value);
          }}
        >
          <option value="">Todos los estados</option>
          <option value="DRAFT">Borrador</option>
          <option value="PUBLISHED">Publicado</option>
          <option value="ARCHIVED">Archivado</option>
        </SelectInput>
        <SelectInput
          aria-label="Categoría"
          value={categoryId}
          onChange={(event) => {
            setPage(1);
            setCategoryId(event.target.value);
          }}
        >
          <option value="">Todas las categorías</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectInput>
        <SelectInput
          aria-label="Orden"
          value={order}
          onChange={(event) => setOrder(event.target.value)}
        >
          <option value="newest">Más nuevos</option>
          <option value="name">Nombre</option>
          <option value="price_asc">Precio menor</option>
          <option value="price_desc">Precio mayor</option>
        </SelectInput>
        <Button variant="secondary" onClick={() => void load()}>
          Actualizar
        </Button>
      </div>
      {notice && (
        <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-green-800">
          {notice}
        </p>
      )}
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {loading || !result ? (
        <Spinner label="Cargando productos…" />
      ) : result.items.length === 0 ? (
        <EmptyState title="Sin productos" hint="Creá el primero con el botón de arriba." />
      ) : (
        <>
          <div className="overflow-x-auto rounded border bg-white">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className="p-2">Producto</th>
                  <th className="p-2">Categorías</th>
                  <th className="p-2">Variantes / SKU</th>
                  <th className="p-2">Precio desde</th>
                  <th className="p-2">Estado</th>
                  <th className="p-2">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((product) => (
                  <tr key={product.id} className="border-t">
                    <td className="p-2">
                      <div className="flex items-center gap-2">
                        {product.images[0] ? (
                          <img
                            src={`/${product.images[0].path}`}
                            alt={product.images[0].alt ?? product.name}
                            className="h-10 w-10 rounded object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <span className="flex h-10 w-10 items-center justify-center rounded bg-slate-200 text-xs text-slate-500">
                            Sin foto
                          </span>
                        )}
                        <div>
                          <p className="font-medium">{product.name}</p>
                          <p className="text-xs text-slate-500">{product.slug}</p>
                        </div>
                      </div>
                    </td>
                    <td className="p-2">
                      {product.categories.map((link) => link.category.name).join(', ') || '—'}
                    </td>
                    <td className="p-2">
                      {product.variants.map((v) => (
                        <p key={v.id} className="text-xs">
                          {v.name} · <span className="font-mono">{v.sku}</span> · stock {v.stock}
                        </p>
                      ))}
                    </td>
                    <td className="p-2">{formatARS(product.minPrice)}</td>
                    <td className="p-2">
                      <Badge tone={product.status === 'PUBLISHED' ? 'green' : 'slate'}>
                        {statusLabel(product.status)}
                      </Badge>
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-1">
                        <Link to={`/productos/${product.id}`}>
                          <Button variant="secondary">Ver / editar</Button>
                        </Link>
                        {canManage && product.status !== 'PUBLISHED' && (
                          <Button
                            variant="secondary"
                            onClick={() => void changeStatus(product, 'PUBLISHED')}
                          >
                            Publicar
                          </Button>
                        )}
                        {canManage && product.status === 'PUBLISHED' && (
                          <Button
                            variant="secondary"
                            onClick={() => void changeStatus(product, 'DRAFT')}
                          >
                            Despublicar
                          </Button>
                        )}
                        {canManage && <ConfirmButton onConfirm={() => void remove(product)} />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}
