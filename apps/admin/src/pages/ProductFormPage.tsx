import { useEffect, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { Category, Product } from '../lib/resources.js';
import { formatARS } from '../lib/format.js';
import {
  Badge,
  Button,
  ConfirmButton,
  ErrorBox,
  Field,
  SelectInput,
  Spinner,
  TextArea,
  TextInput,
} from '../components/ui.js';

interface VariantForm {
  id?: string;
  name: string;
  sku: string;
  price: string;
  compareAtPrice: string;
  stock: string;
  threshold: string;
}

interface ProductForm {
  name: string;
  slug: string;
  description: string;
  brand: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  categoryIds: string[];
  weightGrams: string;
  heightMm: string;
  widthMm: string;
  depthMm: string;
  specialHandling: '' | 'FRAGILE' | 'BULKY' | 'FRAGILE_BULKY';
  variants: VariantForm[];
}

export function optionalInt(value: string, max: number): number | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`Ingresá un entero entre 1 y ${max}`);
  }
  return parsed;
}

export function validateOptionalInt(value: string, max: number): true | string {
  const trimmed = value.trim();
  if (trimmed === '') {
    return true;
  }
  const parsed = Number(trimmed);
  return /^\d+$/.test(trimmed) && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= max
    ? true
    : `Ingresá un entero entre 1 y ${max}`;
}

const PRICE_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseAttributes(text: string): {
  ok: boolean;
  value: Record<string, string> | null;
  error?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  const value: Record<string, string> = {};
  for (const part of trimmed.split(';')) {
    const separator = part.indexOf('=');
    const key = separator > 0 ? part.slice(0, separator).trim() : '';
    const val = separator > 0 ? part.slice(separator + 1).trim() : '';
    if (!/^[a-z0-9_]{1,40}$/.test(key) || !val || val.length > 120) {
      return { ok: false, value: null, error: 'Formato clave=valor separadas por ;' };
    }
    value[key] = val;
  }
  return { ok: true, value };
}

export function ProductFormPage() {
  const { productId } = useParams();
  const isEdit = Boolean(productId);
  const { activeTenant, canManage } = useAuth();
  const navigate = useNavigate();
  const [categories, setCategories] = useState<Category[]>([]);
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [serverError, setServerError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [imageAlt, setImageAlt] = useState('');
  const [uploading, setUploading] = useState(false);
  const [attributesByVariant, setAttributesByVariant] = useState<Record<string, string>>({});

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    getValues,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ProductForm>({
    defaultValues: {
      name: '',
      slug: '',
      description: '',
      brand: '',
      status: 'DRAFT',
      categoryIds: [],
      weightGrams: '',
      heightMm: '',
      widthMm: '',
      depthMm: '',
      specialHandling: '',
      variants: [{ name: '', sku: '', price: '', compareAtPrice: '', stock: '0', threshold: '' }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'variants' });
  const watchedName = watch('name');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!activeTenant) {
        return;
      }
      try {
        const cats = await api.listCategories(activeTenant.id);
        if (cancelled) {
          return;
        }
        setCategories(cats.categories);
        if (isEdit && productId) {
          const { product: current } = await api.getProduct(activeTenant.id, productId);
          if (cancelled) {
            return;
          }
          setProduct(current);
          const attrs: Record<string, string> = {};
          current.variants.forEach((v, index) => {
            attrs[String(index)] = v.attributes
              ? Object.entries(v.attributes)
                  .map(([k, val]) => `${k}=${val}`)
                  .join(';')
              : '';
          });
          setAttributesByVariant(attrs);
          reset({
            name: current.name,
            slug: current.slug,
            description: current.description ?? '',
            brand: current.brand ?? '',
            status: current.status,
            categoryIds: current.categories.map((link) => link.category.id),
            weightGrams: current.weightGrams != null ? String(current.weightGrams) : '',
            heightMm: current.heightMm != null ? String(current.heightMm) : '',
            widthMm: current.widthMm != null ? String(current.widthMm) : '',
            depthMm: current.depthMm != null ? String(current.depthMm) : '',
            specialHandling:
              current.specialHandling === 'FRAGILE' ||
              current.specialHandling === 'BULKY' ||
              current.specialHandling === 'FRAGILE_BULKY'
                ? current.specialHandling
                : '',
            variants: current.variants.map((v) => ({
              id: v.id,
              name: v.name,
              sku: v.sku,
              price: v.price,
              compareAtPrice: v.compareAtPrice ?? '',
              stock: String(v.stock),
              threshold: v.lowStockThreshold === null ? '' : String(v.lowStockThreshold),
            })),
          });
        }
      } catch (err) {
        if (!cancelled) {
          setServerError(err instanceof ApiError ? err.message : 'No se pudo cargar');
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
  }, [activeTenant, isEdit, productId, reset]);

  if (!canManage) {
    return <ErrorBox message="Tu rol no permite gestionar productos." />;
  }

  const onSubmit = async (values: ProductForm) => {
    if (!activeTenant) {
      return;
    }
    setServerError(null);
    setNotice(null);
    try {
      const categoryIds = values.categoryIds;
      if (isEdit && productId) {
        const previousIds = new Set(product?.variants.map((v) => v.id) ?? []);
        const currentIds = new Set(
          values.variants.map((v) => v.id).filter((id): id is string => Boolean(id)),
        );
        for (const variant of values.variants) {
          const attrs = parseAttributes(attributesByVariant[variant.id ?? ''] ?? '');
          void attrs;
        }
        await api.updateProduct(activeTenant.id, productId, {
          name: values.name,
          description: values.description || null,
          brand: values.brand || null,
          status: values.status,
          categoryIds,
          weightGrams: optionalInt(values.weightGrams, 1_000_000),
          heightMm: optionalInt(values.heightMm, 3000),
          widthMm: optionalInt(values.widthMm, 3000),
          depthMm: optionalInt(values.depthMm, 3000),
          specialHandling: values.specialHandling === '' ? null : values.specialHandling,
        });
        // Variantes: actualizar existentes, crear nuevas, eliminar quitadas.
        for (const [index, variant] of values.variants.entries()) {
          const parsed = parseAttributes(
            attributesByVariant[variant.id ?? `new-${index}`] ??
              attributesByVariant[String(index)] ??
              '',
          );
          if (!parsed.ok) {
            throw new ApiError(
              400,
              'VALIDATION_ERROR',
              `Atributos inválidos en variante ${index + 1}`,
            );
          }
          const payload = {
            name: variant.name,
            price: variant.price,
            compareAtPrice: variant.compareAtPrice || null,
            lowStockThreshold: variant.threshold === '' ? null : Number(variant.threshold),
            attributes: parsed.value,
          };
          if (variant.id) {
            await api.updateVariant(activeTenant.id, productId, variant.id, payload);
          } else {
            if (!variant.sku) {
              throw new ApiError(400, 'VALIDATION_ERROR', 'El SKU es obligatorio');
            }
            await api.createVariant(activeTenant.id, productId, {
              ...payload,
              sku: variant.sku,
              stock: Number(variant.stock || '0'),
            });
          }
        }
        for (const id of previousIds) {
          if (!currentIds.has(id)) {
            await api.deleteVariant(activeTenant.id, productId, id);
          }
        }
        setNotice('Producto actualizado.');
      } else {
        for (const [index, variant] of values.variants.entries()) {
          const parsed = parseAttributes(
            attributesByVariant[`new-${index}`] ?? attributesByVariant[String(index)] ?? '',
          );
          if (!parsed.ok) {
            throw new ApiError(
              400,
              'VALIDATION_ERROR',
              `Atributos inválidos en variante ${index + 1}`,
            );
          }
        }
        const created = await api.createProduct(activeTenant.id, {
          name: values.name,
          slug: values.slug,
          description: values.description || null,
          brand: values.brand || null,
          status: values.status,
          categoryIds,
          weightGrams: optionalInt(values.weightGrams, 1_000_000),
          heightMm: optionalInt(values.heightMm, 3000),
          widthMm: optionalInt(values.widthMm, 3000),
          depthMm: optionalInt(values.depthMm, 3000),
          specialHandling: values.specialHandling === '' ? null : values.specialHandling,
          variants: values.variants.map((variant, index) => {
            const parsed = parseAttributes(
              attributesByVariant[`new-${index}`] ?? attributesByVariant[String(index)] ?? '',
            );
            return {
              name: variant.name,
              sku: variant.sku,
              price: variant.price,
              compareAtPrice: variant.compareAtPrice || null,
              stock: Number(variant.stock || '0'),
              lowStockThreshold: variant.threshold === '' ? null : Number(variant.threshold),
              attributes: parsed.value,
            };
          }),
        });
        navigate(`/productos/${created.product.id}`);
        return;
      }
      const { product: refreshed } = await api.getProduct(activeTenant.id, productId);
      setProduct(refreshed);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'No se pudo guardar');
    }
  };

  const uploadImage = async (file: File) => {
    if (!activeTenant || !productId) {
      return;
    }
    setUploading(true);
    setServerError(null);
    try {
      await api.uploadImage(activeTenant.id, productId, file, imageAlt || undefined);
      setImageAlt('');
      const { product: refreshed } = await api.getProduct(activeTenant.id, productId);
      setProduct(refreshed);
      setNotice('Imagen subida.');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'No se pudo subir la imagen');
    } finally {
      setUploading(false);
    }
  };

  const removeImage = async (imageId: string) => {
    if (!activeTenant || !productId) {
      return;
    }
    try {
      await api.deleteImage(activeTenant.id, productId, imageId);
      const { product: refreshed } = await api.getProduct(activeTenant.id, productId);
      setProduct(refreshed);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'No se pudo eliminar la imagen');
    }
  };

  if (loading) {
    return <Spinner label="Cargando producto…" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link to="/productos">
          <Button variant="secondary">← Volver</Button>
        </Link>
        <h1 className="text-2xl font-bold">{isEdit ? 'Editar producto' : 'Nuevo producto'}</h1>
      </div>
      {serverError && <ErrorBox message={serverError} />}
      {notice && (
        <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-green-800">
          {notice}
        </p>
      )}
      <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} className="space-y-6">
        <section className="space-y-3 rounded border bg-white p-4">
          <h2 className="font-bold">Datos básicos</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Nombre" error={errors.name?.message}>
              <TextInput
                {...register('name', {
                  required: 'El nombre es obligatorio',
                  onBlur: (event: React.FocusEvent<HTMLInputElement>) => {
                    if (!isEdit && !getValues('slug')) {
                      setValue('slug', slugify(event.target.value), { shouldValidate: true });
                    }
                  },
                })}
              />
            </Field>
            <Field label="Slug" error={errors.slug?.message}>
              <TextInput
                disabled={isEdit}
                placeholder={
                  isEdit ? undefined : watchedName ? slugify(watchedName) : 'ventilador-turbo'
                }
                {...register('slug', {
                  validate: (value) =>
                    isEdit || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || 'Slug inválido',
                })}
              />
            </Field>
          </div>
          <Field label="Descripción">
            <TextArea {...register('description')} />
          </Field>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Marca">
              <TextInput {...register('brand')} />
            </Field>
            <Field label="Estado">
              <select
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
                {...register('status')}
              >
                <option value="DRAFT">Borrador</option>
                <option value="PUBLISHED">Publicado</option>
                <option value="ARCHIVED">Archivado</option>
              </select>
            </Field>
          </div>
          <div className="rounded border border-slate-200 p-3">
            <h2 className="text-sm font-semibold text-slate-700">Logística del producto</h2>
            <p className="mt-1 text-xs text-slate-500">
              Peso en gramos y dimensiones del paquete en milímetros. Si faltan, las tarifas que
              requieren peso o volumen no se cotizan y el checkout muestra un error controlado.
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <Field label="Peso (gramos)" error={errors.weightGrams?.message}>
                <TextInput
                  inputMode="numeric"
                  {...register('weightGrams', {
                    validate: (value) => validateOptionalInt(value, 1_000_000),
                  })}
                />
              </Field>
              <Field label="Alto (mm)" error={errors.heightMm?.message}>
                <TextInput
                  inputMode="numeric"
                  {...register('heightMm', {
                    validate: (value) => validateOptionalInt(value, 3000),
                  })}
                />
              </Field>
              <Field label="Ancho (mm)" error={errors.widthMm?.message}>
                <TextInput
                  inputMode="numeric"
                  {...register('widthMm', {
                    validate: (value) => validateOptionalInt(value, 3000),
                  })}
                />
              </Field>
              <Field label="Profundidad (mm)" error={errors.depthMm?.message}>
                <TextInput
                  inputMode="numeric"
                  {...register('depthMm', {
                    validate: (value) => validateOptionalInt(value, 3000),
                  })}
                />
              </Field>
              <Field label="Tratamiento especial">
                <select
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
                  {...register('specialHandling')}
                >
                  <option value="">Ninguno</option>
                  <option value="FRAGILE">Frágil</option>
                  <option value="BULKY">Voluminoso</option>
                  <option value="FRAGILE_BULKY">Frágil y voluminoso</option>
                </select>
              </Field>
            </div>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">Categorías</legend>
            {categories.length === 0 ? (
              <p className="text-sm text-slate-500">
                Sin categorías.{' '}
                <Link to="/categorias" className="underline">
                  Crear una
                </Link>
                .
              </p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {categories.map((category) => (
                  <label key={category.id} className="flex items-center gap-1 text-sm">
                    <input type="checkbox" value={category.id} {...register('categoryIds')} />
                    {category.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        </section>

        <section className="space-y-3 rounded border bg-white p-4">
          <h2 className="font-bold">Variantes (precio fuente única)</h2>
          {fields.map((field, index) => (
            <div key={field.id} className="space-y-2 rounded border border-slate-200 p-3">
              <div className="grid gap-2 md:grid-cols-3">
                <Field label="Nombre" error={errors.variants?.[index]?.name?.message}>
                  <TextInput {...register(`variants.${index}.name`, { required: 'Obligatorio' })} />
                </Field>
                <Field label="SKU" error={errors.variants?.[index]?.sku?.message}>
                  <TextInput
                    disabled={isEdit && Boolean(watch(`variants.${index}.id`))}
                    {...register(`variants.${index}.sku`, { required: 'Obligatorio' })}
                  />
                </Field>
                <Field label="Precio ARS" error={errors.variants?.[index]?.price?.message}>
                  <TextInput
                    inputMode="decimal"
                    placeholder="1500.00"
                    {...register(`variants.${index}.price`, {
                      required: 'Obligatorio',
                      validate: (value) => PRICE_PATTERN.test(value) || 'Formato 0.00',
                    })}
                  />
                </Field>
                <Field label="Precio comparativo">
                  <TextInput
                    inputMode="decimal"
                    placeholder="Opcional"
                    {...register(`variants.${index}.compareAtPrice`, {
                      validate: (value) => !value || PRICE_PATTERN.test(value) || 'Formato 0.00',
                    })}
                  />
                </Field>
                {isEdit ? (
                  <Field label="Stock actual">
                    <TextInput
                      disabled
                      value={
                        product?.variants.find((v) => v.id === watch(`variants.${index}.id`))
                          ?.stock ?? variantStock(index)
                      }
                    />
                    <span className="text-xs text-slate-500">
                      Se ajusta desde{' '}
                      <Link to="/inventario" className="underline">
                        Inventario
                      </Link>
                      .
                    </span>
                  </Field>
                ) : (
                  <Field label="Stock inicial">
                    <TextInput
                      inputMode="numeric"
                      {...register(`variants.${index}.stock`, {
                        validate: (value) =>
                          /^\d+$/.test(value || '0') || 'Entero mayor o igual a 0',
                      })}
                    />
                  </Field>
                )}
                <Field label="Umbral stock bajo">
                  <TextInput
                    inputMode="numeric"
                    placeholder="Opcional"
                    {...register(`variants.${index}.threshold`, {
                      validate: (value) => !value || /^\d+$/.test(value) || 'Entero ≥ 0',
                    })}
                  />
                </Field>
              </div>
              <Field label="Atributos (clave=valor;…)">
                <TextInput
                  placeholder="voltaje=220;color=negro"
                  value={
                    attributesByVariant[watch(`variants.${index}.id`) ?? `new-${index}`] ??
                    attributesByVariant[String(index)] ??
                    ''
                  }
                  onChange={(event) =>
                    setAttributesByVariant((previous) => ({
                      ...previous,
                      [watch(`variants.${index}.id`) ?? `new-${index}`]: event.target.value,
                    }))
                  }
                />
              </Field>
              {product?.variants.find((v) => v.id === watch(`variants.${index}.id`)) && (
                <p className="text-xs text-slate-500">
                  Precio actual:{' '}
                  {formatARS(
                    product.variants.find((v) => v.id === watch(`variants.${index}.id`))?.price ??
                      '0',
                  )}
                </p>
              )}
              {fields.length > 1 && (
                <Button variant="secondary" onClick={() => remove(index)}>
                  Quitar variante
                </Button>
              )}
            </div>
          ))}
          <Button
            variant="secondary"
            onClick={() =>
              append({
                name: '',
                sku: '',
                price: '',
                compareAtPrice: '',
                stock: '0',
                threshold: '',
              })
            }
          >
            Agregar variante
          </Button>
        </section>

        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Crear producto'}
        </Button>
      </form>

      {isEdit && product && (
        <section className="space-y-3 rounded border bg-white p-4">
          <h2 className="font-bold">Imágenes</h2>
          {product.images.length === 0 ? (
            <p className="text-sm text-slate-500">Sin imágenes.</p>
          ) : (
            <ul className="flex flex-wrap gap-3">
              {product.images.map((image) => (
                <li key={image.id} className="relative">
                  <img
                    src={`/${image.path}`}
                    alt={image.alt ?? product.name}
                    className="h-24 w-24 rounded object-cover"
                    loading="lazy"
                  />
                  <button
                    type="button"
                    aria-label={`Eliminar imagen ${image.alt ?? ''}`}
                    onClick={() => void removeImage(image.id)}
                    className="absolute right-1 top-1 rounded bg-red-600 px-2 py-0.5 text-xs text-white"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Texto alternativo">
              <TextInput value={imageAlt} onChange={(event) => setImageAlt(event.target.value)} />
            </Field>
            <Field label="Archivo (jpg, png, webp)">
              <TextInput
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    void uploadImage(file);
                    event.target.value = '';
                  }
                }}
              />
            </Field>
            {uploading && <span className="text-sm text-slate-500">Subiendo…</span>}
          </div>
          <p className="text-xs text-slate-500">
            La imagen se guarda al confirmarla el servidor{' '}
            <Badge>({product.images.length}/10)</Badge>.
          </p>
        </section>
      )}
    </div>
  );

  function variantStock(index: number): string {
    return watch(`variants.${index}.stock`) ?? '0';
  }
}
