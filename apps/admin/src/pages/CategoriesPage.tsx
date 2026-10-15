import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { Category } from '../lib/resources.js';
import {
  Badge,
  Button,
  ConfirmButton,
  EmptyState,
  ErrorBox,
  Field,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';

interface CategoryForm {
  name: string;
  slug: string;
  parentId: string;
  position: string;
  isActive: boolean;
}

export function CategoriesPage() {
  const { activeTenant, canManage } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CategoryForm>({
    defaultValues: { name: '', slug: '', parentId: '', position: '0', isActive: true },
  });

  const load = useCallback(async () => {
    if (!activeTenant) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.listCategories(activeTenant.id);
      setCategories(res.categories);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar');
    } finally {
      setLoading(false);
    }
  }, [activeTenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const startEdit = (category: Category) => {
    setEditingId(category.id);
    reset({
      name: category.name,
      slug: category.slug,
      parentId: category.parentId ?? '',
      position: String(category.position),
      isActive: category.isActive,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    reset({ name: '', slug: '', parentId: '', position: '0', isActive: true });
  };

  const onSubmit = async (values: CategoryForm) => {
    if (!activeTenant) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      if (editingId) {
        await api.updateCategory(activeTenant.id, editingId, {
          name: values.name,
          parentId: values.parentId === '' ? null : values.parentId,
          position: Number(values.position || '0'),
          isActive: values.isActive,
        });
        setNotice('Categoría actualizada.');
      } else {
        await api.createCategory(activeTenant.id, {
          name: values.name,
          slug: values.slug,
          parentId: values.parentId === '' ? null : values.parentId,
        });
        setNotice('Categoría creada.');
      }
      cancelEdit();
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar');
    }
  };

  const remove = async (category: Category) => {
    if (!activeTenant) {
      return;
    }
    try {
      await api.deleteCategory(activeTenant.id, category.id);
      setNotice(`«${category.name}» eliminada.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar');
    }
  };

  const parentName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? '—';

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Categorías</h1>
      {notice && (
        <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-green-800">
          {notice}
        </p>
      )}
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {canManage && (
        <form
          onSubmit={(event) => void handleSubmit(onSubmit)(event)}
          className="space-y-3 rounded border bg-white p-4"
        >
          <h2 className="font-bold">{editingId ? 'Editar categoría' : 'Nueva categoría'}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Nombre" error={errors.name?.message}>
              <TextInput {...register('name', { required: 'El nombre es obligatorio' })} />
            </Field>
            <Field label="Slug" error={errors.slug?.message}>
              <TextInput
                disabled={Boolean(editingId)}
                placeholder="climatizacion"
                {...register('slug', {
                  validate: (value) =>
                    editingId || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || 'Slug inválido',
                })}
              />
            </Field>
            <Field label="Categoría padre">
              <SelectInput {...register('parentId')}>
                <option value="">Sin padre (raíz)</option>
                {categories
                  .filter((c) => c.id !== editingId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </SelectInput>
            </Field>
            <Field label="Posición">
              <TextInput inputMode="numeric" {...register('position')} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register('isActive')} /> Activa
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Guardando…' : editingId ? 'Guardar' : 'Crear'}
            </Button>
            {editingId && (
              <Button variant="secondary" onClick={cancelEdit}>
                Cancelar
              </Button>
            )}
          </div>
        </form>
      )}
      {loading ? (
        <Spinner label="Cargando categorías…" />
      ) : categories.length === 0 ? (
        <EmptyState title="Sin categorías" />
      ) : (
        <div className="overflow-x-auto rounded border bg-white">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="bg-slate-100 text-left">
                <th className="p-2">Nombre</th>
                <th className="p-2">Slug</th>
                <th className="p-2">Padre</th>
                <th className="p-2">Estado</th>
                {canManage && <th className="p-2">Acciones</th>}
              </tr>
            </thead>
            <tbody>
              {categories.map((category) => (
                <tr key={category.id} className="border-t">
                  <td className="p-2 font-medium">{category.name}</td>
                  <td className="p-2 font-mono text-xs">{category.slug}</td>
                  <td className="p-2">{parentName(category.parentId)}</td>
                  <td className="p-2">
                    <Badge tone={category.isActive ? 'green' : 'slate'}>
                      {category.isActive ? 'Activa' : 'Inactiva'}
                    </Badge>
                  </td>
                  {canManage && (
                    <td className="p-2">
                      <div className="flex gap-1">
                        <Button variant="secondary" onClick={() => startEdit(category)}>
                          Editar
                        </Button>
                        <ConfirmButton onConfirm={() => void remove(category)} />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
