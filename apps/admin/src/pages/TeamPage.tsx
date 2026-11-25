import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBox,
  Field,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { Membership, Role } from '../lib/resources.js';

const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Dueño',
  ADMIN: 'Administrador',
  STAFF: 'Staff',
  PLATFORM_ADMIN: 'Admin de plataforma',
  CUSTOMER: 'Cliente',
};

// Solo los roles que el backend acepta para invitaciones desde el panel. Dar
// OWNER queda fuera de la UI: no hay flujo definido para transferir propiedad.
const INVITABLE_ROLES: Array<'ADMIN' | 'STAFF'> = ['ADMIN', 'STAFF'];

function roleLabel(role: Role): string {
  return ROLE_LABELS[role] ?? role;
}

export function TeamPage() {
  const { activeTenant, canManage, user } = useAuth();
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'STAFF'>('STAFF');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const isOwner = activeTenant?.role === 'OWNER';

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    if (!activeTenant || !canManage) {
      setLoading(false);
      setMemberships([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api.listMemberships(activeTenant.id);
      if (sequence === loadSequence.current) {
        setMemberships(data.memberships);
      }
    } catch (err) {
      if (sequence === loadSequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar el equipo');
      }
    } finally {
      if (sequence === loadSequence.current) {
        setLoading(false);
      }
    }
  }, [activeTenant, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setNotice(null);
    setFormError(null);
    setRowError(null);
    setRowBusy(null);
  }, [activeTenant?.id]);

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  if (!canManage) {
    return (
      <EmptyState
        title="Acceso restringido"
        hint="Solo dueños y administradores pueden ver el equipo del comercio."
      />
    );
  }

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setFormError('Ingresá el email del usuario.');
      return;
    }
    setSaving(true);
    setFormError(null);
    setNotice(null);
    try {
      const result = await api.addMembership(activeTenant.id, { email: trimmed, role });
      setEmail('');
      setNotice(
        `Se agregó a ${result.membership.user.email} como ${roleLabel(result.membership.role)}.`,
      );
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'No se pudo agregar al usuario');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (membership: Membership, role: 'ADMIN' | 'STAFF') => {
    if (!activeTenant || membership.role === role) {
      return;
    }
    setRowBusy(membership.id);
    setRowError(null);
    setNotice(null);
    try {
      await api.updateMembershipRole(activeTenant.id, membership.id, role);
      setNotice(`${membership.user.email} ahora es ${roleLabel(role)}.`);
      await load();
    } catch (err) {
      setRowError(err instanceof ApiError ? err.message : 'No se pudo cambiar el rol');
    } finally {
      setRowBusy(null);
    }
  };

  const handleRemove = async (membership: Membership) => {
    if (!activeTenant) {
      return;
    }
    const confirmed = window.confirm(
      `¿Quitar a ${membership.user.email} del comercio? Perderá el acceso al panel.`,
    );
    if (!confirmed) {
      return;
    }
    setRowBusy(membership.id);
    setRowError(null);
    setNotice(null);
    try {
      await api.removeMembership(activeTenant.id, membership.id);
      setNotice(`${membership.user.email} ya no pertenece al comercio.`);
      await load();
    } catch (err) {
      setRowError(err instanceof ApiError ? err.message : 'No se pudo quitar al miembro');
    } finally {
      setRowBusy(null);
    }
  };

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Equipo</h1>
        <p className="text-sm text-slate-600">
          Personas con acceso a este comercio. El alta requiere que el usuario ya esté registrado.
        </p>
      </div>

      {isOwner ? (
        <form
          onSubmit={(event) => void handleAdd(event)}
          className="grid gap-3 rounded border bg-white p-4 md:grid-cols-[2fr_1fr_auto]"
        >
          <Field label="Email del usuario">
            <TextInput
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="persona@ejemplo.com"
            />
          </Field>
          <Field label="Rol">
            <SelectInput
              value={role}
              onChange={(event) => setRole(event.target.value as 'ADMIN' | 'STAFF')}
            >
              {INVITABLE_ROLES.map((value) => (
                <option key={value} value={value}>
                  {roleLabel(value)}
                </option>
              ))}
            </SelectInput>
          </Field>
          <div className="flex items-end">
            <Button type="submit" disabled={saving}>
              {saving ? 'Agregando…' : 'Agregar'}
            </Button>
          </div>
          {formError && (
            <p role="alert" className="text-sm text-red-600 md:col-span-3">
              {formError}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-green-700 md:col-span-3">
              {notice}
            </p>
          )}
        </form>
      ) : (
        <p className="rounded border border-dashed border-slate-300 p-3 text-sm text-slate-600">
          Solo el dueño puede agregar miembros. Podés consultar el equipo actual.
        </p>
      )}

      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {rowError && (
        <p role="alert" className="text-sm text-red-600">
          {rowError}
        </p>
      )}

      {loading && <Spinner />}

      {!loading && memberships.length === 0 && !error && (
        <EmptyState title="Todavía no hay miembros" hint="Agregá a la primera persona por email." />
      )}

      {!loading && memberships.length > 0 && (
        <div className="overflow-x-auto rounded border bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">Persona</th>
                <th className="px-3 py-2 font-semibold">Email</th>
                <th className="px-3 py-2 font-semibold">Rol</th>
                <th className="px-3 py-2 font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {memberships.map((membership) => (
                <tr key={membership.id} className="border-t">
                  <td className="px-3 py-2">
                    {membership.user.name ?? '—'}
                    {membership.user.id === user?.id && (
                      <span className="ml-2 text-xs text-slate-500">(vos)</span>
                    )}
                  </td>
                  <td className="px-3 py-2">{membership.user.email}</td>
                  <td className="px-3 py-2">
                    <Badge tone={membership.role === 'OWNER' ? 'blue' : 'slate'}>
                      {roleLabel(membership.role)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {isOwner && membership.role !== 'OWNER' && membership.user.id !== user?.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <SelectInput
                          aria-label={`Rol de ${membership.user.email}`}
                          value={membership.role === 'ADMIN' ? 'ADMIN' : 'STAFF'}
                          disabled={rowBusy === membership.id}
                          onChange={(event) =>
                            void handleRoleChange(
                              membership,
                              event.target.value as 'ADMIN' | 'STAFF',
                            )
                          }
                        >
                          {INVITABLE_ROLES.map((value) => (
                            <option key={value} value={value}>
                              {roleLabel(value)}
                            </option>
                          ))}
                        </SelectInput>
                        <Button
                          variant="secondary"
                          disabled={rowBusy === membership.id}
                          onClick={() => void handleRemove(membership)}
                        >
                          Quitar
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
