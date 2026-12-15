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
// OWNER queda fuera: la propiedad se transfiere con un flujo explícito.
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
  const [transferTarget, setTransferTarget] = useState<Membership | null>(null);
  const [transferEmail, setTransferEmail] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  // Tras ceder la propiedad, el rol del contexto sigue siendo OWNER hasta
  // recargar la sesión. Este flag oculta de inmediato las acciones que el
  // backend ya no autoriza (el servidor sigue siendo la fuente de verdad).
  const [ownershipTransferred, setOwnershipTransferred] = useState(false);
  const loadSequence = useRef(0);
  const isOwner = activeTenant?.role === 'OWNER' && !ownershipTransferred;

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
    setTransferTarget(null);
    setTransferEmail('');
    setTransferError(null);
    setOwnershipTransferred(false);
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

  // Transferencia de propiedad (B8.1-R1): el dueño elige un ADMIN y confirma
  // escribiendo su email. El backend vuelve OWNER al destino y ADMIN al dueño
  // actual en una transacción; acá solo se pide confirmación explícita.
  const handleTransfer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeTenant || !transferTarget) {
      return;
    }
    const confirmedEmail = transferEmail.trim().toLowerCase();
    if (confirmedEmail !== transferTarget.user.email.toLowerCase()) {
      setTransferError('El email no coincide con el administrador elegido.');
      return;
    }
    const confirmed = window.confirm(
      `¿Transferir la propiedad a ${transferTarget.user.email}? Vas a pasar a Administrador y no podrás revertirlo por tu cuenta.`,
    );
    if (!confirmed) {
      return;
    }
    setTransferring(true);
    setTransferError(null);
    setNotice(null);
    try {
      await api.transferOwnership(activeTenant.id, transferTarget.id, confirmedEmail);
      setTransferTarget(null);
      setTransferEmail('');
      setOwnershipTransferred(true);
      setNotice(`${transferTarget.user.email} ahora es dueño del comercio.`);
      await load();
    } catch (err) {
      setTransferError(
        err instanceof ApiError ? err.message : 'No se pudo transferir la propiedad',
      );
    } finally {
      setTransferring(false);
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
        </form>
      ) : (
        <p className="rounded border border-dashed border-slate-300 p-3 text-sm text-slate-600">
          Solo el dueño puede agregar miembros. Podés consultar el equipo actual.
        </p>
      )}

      {notice && (
        <p role="status" className="text-sm text-green-700">
          {notice}
        </p>
      )}

      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {rowError && (
        <p role="alert" className="text-sm text-red-600">
          {rowError}
        </p>
      )}

      {transferTarget && (
        <form
          onSubmit={(event) => void handleTransfer(event)}
          className="space-y-3 rounded border border-amber-300 bg-amber-50 p-4"
        >
          <div>
            <h2 className="font-semibold">Transferir la propiedad</h2>
            <p className="text-sm text-slate-700">
              Vas a ceder el comercio a {transferTarget.user.email}. Después de la transferencia
              vas a quedar como Administrador. Para confirmar, escribí el email del destinatario.
            </p>
          </div>
          <Field label="Email del nuevo dueño">
            <TextInput
              type="email"
              autoComplete="off"
              value={transferEmail}
              onChange={(event) => setTransferEmail(event.target.value)}
              placeholder={transferTarget.user.email}
            />
          </Field>
          {transferError && (
            <p role="alert" className="text-sm text-red-600">
              {transferError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={transferring}>
              {transferring ? 'Transfiriendo…' : 'Confirmar transferencia'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={transferring}
              onClick={() => {
                setTransferTarget(null);
                setTransferEmail('');
                setTransferError(null);
              }}
            >
              Cancelar
            </Button>
          </div>
        </form>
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
                        {membership.role === 'ADMIN' && (
                          <Button
                            variant="secondary"
                            disabled={rowBusy === membership.id || transferring}
                            onClick={() => {
                              setTransferTarget(membership);
                              setTransferEmail('');
                              setTransferError(null);
                              setNotice(null);
                            }}
                          >
                            Transferir propiedad
                          </Button>
                        )}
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
