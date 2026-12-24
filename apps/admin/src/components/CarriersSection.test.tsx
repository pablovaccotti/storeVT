import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CarriersSection } from './CarriersSection.js';
import * as api from '../lib/resources.js';
import type { ShippingCarrierStatus } from '../lib/resources.js';

vi.mock('../lib/resources.js', async (original) => ({
  ...((await original()) as object),
  updateShippingCarrier: vi.fn(),
}));

function carriersWith(enabled: boolean): ShippingCarrierStatus[] {
  return [
    {
      provider: 'andreani',
      displayName: 'Andreani',
      enabled,
      configured: false,
      credentialsSaved: false,
      integrationStatus: 'NOT_CONFIGURED',
      externalValidation: 'pendiente',
      message: 'Integración pendiente de validación externa',
    },
  ];
}

function renderSection(carriers: ShippingCarrierStatus[]) {
  const onChanged = vi.fn(async () => undefined);
  const result = render(
    <CarriersSection
      tenantId="t1"
      storeId="s1"
      carriers={carriers}
      encryptionConfigured={false}
      canManage
      onChanged={onChanged}
    />,
  );
  return { ...result, onChanged };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CarriersSection', () => {
  it('sincroniza el checkbox cuando cambia carrier.enabled tras una recarga', async () => {
    const { rerender, onChanged } = renderSection(carriersWith(false));
    const checkbox = screen.getByRole('checkbox', { name: /transportista habilitado/i });
    expect(checkbox).not.toBeChecked();

    rerender(
      <CarriersSection
        tenantId="t1"
        storeId="s1"
        carriers={carriersWith(true)}
        encryptionConfigured={false}
        canManage
        onChanged={onChanged}
      />,
    );

    await waitFor(() => expect(checkbox).toBeChecked());
  });

  it('conserva el cambio local mientras la prop no cambie', async () => {
    const user = userEvent.setup();
    const { rerender, onChanged } = renderSection(carriersWith(false));
    const checkbox = screen.getByRole('checkbox', { name: /transportista habilitado/i });

    await user.click(checkbox);
    expect(checkbox).toBeChecked();

    rerender(
      <CarriersSection
        tenantId="t1"
        storeId="s1"
        carriers={carriersWith(false)}
        encryptionConfigured={false}
        canManage
        onChanged={onChanged}
      />,
    );
    expect(checkbox).toBeChecked();
  });

  it('envía el estado habilitado y notifica la recarga', async () => {
    const user = userEvent.setup();
    const { onChanged } = renderSection(carriersWith(false));
    const checkbox = screen.getByRole('checkbox', { name: /transportista habilitado/i });

    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: 'Guardar transportista' }));

    await waitFor(() =>
      expect(api.updateShippingCarrier).toHaveBeenCalledWith('t1', 's1', 'andreani', {
        enabled: true,
      }),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
