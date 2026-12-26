import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RateRulesSection } from './RateRulesSection.js';
import * as api from '../lib/resources.js';
import type { ShippingRateRule, ShippingZone } from '../lib/resources.js';

vi.mock('../lib/resources.js', async (original) => ({
  ...((await original()) as object),
  createShippingRateRule: vi.fn(),
  updateShippingRateRule: vi.fn(),
  deactivateShippingRateRule: vi.fn(),
}));

const zones: ShippingZone[] = [
  {
    id: 'z1',
    name: 'Lanús',
    provinceCode: 'B',
    city: 'Lanús Oeste',
    postalCodePrefix: '1824',
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    methods: [
      { method: 'local_delivery', price: '5000.00', isActive: true },
      { method: 'standard_shipping', price: '10000.00', isActive: true },
    ],
  },
];

function renderSection(rules: ShippingRateRule[] = []) {
  const onChanged = vi.fn(async () => undefined);
  render(
    <RateRulesSection
      tenantId="t1"
      storeId="s1"
      zones={zones}
      rules={rules}
      canManage
      onChanged={onChanged}
    />,
  );
  return { onChanged };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RateRulesSection', () => {
  it('crea una tarifa fija válida con prioridad y enteros estrictos', async () => {
    const user = userEvent.setup();
    const { onChanged } = renderSection();

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Envío fijo');
    await user.clear(screen.getByLabelText('Prioridad'));
    await user.type(screen.getByLabelText('Prioridad'), '5');
    await user.type(screen.getByLabelText('Importe base (ARS)'), '7500.00');
    await user.type(screen.getByLabelText('Importe mínimo (ARS, opcional)'), '100.00');
    await user.type(screen.getByLabelText('Recargo (ARS, opcional)'), '250.00');
    await user.type(screen.getByLabelText('Peso mínimo (gramos, opcional)'), '100');
    await user.type(screen.getByLabelText('Peso máximo (gramos, opcional)'), '5000');
    await user.type(screen.getByLabelText('Días estimados mínimos (opcional)'), '1');
    await user.type(screen.getByLabelText('Días estimados máximos (opcional)'), '3');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));

    await waitFor(() => expect(api.createShippingRateRule).toHaveBeenCalledTimes(1));
    expect(api.createShippingRateRule).toHaveBeenCalledWith('t1', 's1', {
      zoneId: 'z1',
      method: 'standard_shipping',
      name: 'Envío fijo',
      strategy: 'FLAT',
      carrierCode: null,
      basePrice: '7500.00',
      pricePerKg: null,
      minPrice: '100.00',
      minWeightGrams: 100,
      maxWeightGrams: 5000,
      surcharge: '250.00',
      estimatedDaysMin: 1,
      estimatedDaysMax: 3,
      priority: 5,
      isActive: true,
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Tarifa creada.');
  });

  it('mantiene las estrategias existentes y valida los campos propios de cada una', async () => {
    const user = userEvent.setup();
    renderSection();

    const strategy = screen.getByLabelText('Estrategia');
    expect(
      Array.from((strategy as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(['FLAT', 'PER_WEIGHT', 'WEIGHT_RANGE', 'VOLUMETRIC']);

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Por peso');
    await user.selectOptions(strategy, 'PER_WEIGHT');
    await user.type(screen.getByLabelText('Precio por kg (ARS)'), '125.50');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));

    await waitFor(() => expect(api.createShippingRateRule).toHaveBeenCalledTimes(1));
    expect(api.createShippingRateRule).toHaveBeenCalledWith(
      't1',
      's1',
      expect.objectContaining({
        name: 'Por peso',
        strategy: 'PER_WEIGHT',
        basePrice: null,
        pricePerKg: '125.50',
        priority: 0,
      }),
    );
  });

  it('rechaza campos obligatorios vacíos sin enviar la regla', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent('El nombre de la tarifa es obligatorio.');

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Fija');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Completá el campo importe base.');

    await user.type(screen.getByLabelText('Importe base (ARS)'), '100.00');
    await user.clear(screen.getByLabelText('Prioridad'));
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Completá el campo prioridad.');

    expect(api.createShippingRateRule).not.toHaveBeenCalled();
  });

  it('rechaza decimales, no numéricos y prioridades fuera de rango sin guardar 0', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Fija');
    await user.type(screen.getByLabelText('Importe base (ARS)'), '100.00');
    await user.type(screen.getByLabelText('Peso mínimo (gramos, opcional)'), '100.5');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El campo peso mínimo debe ser un número entero, sin decimales.',
    );

    await user.clear(screen.getByLabelText('Peso mínimo (gramos, opcional)'));
    await user.clear(screen.getByLabelText('Prioridad'));
    await user.type(screen.getByLabelText('Prioridad'), 'alta');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El campo prioridad debe ser un número entero, sin decimales.',
    );

    await user.clear(screen.getByLabelText('Prioridad'));
    await user.type(screen.getByLabelText('Prioridad'), '1001');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El campo prioridad debe estar entre -1000 y 1000.',
    );

    await user.clear(screen.getByLabelText('Prioridad'));
    await user.type(screen.getByLabelText('Prioridad'), '0');
    await user.type(screen.getByLabelText('Días estimados máximos (opcional)'), '366');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El campo días máximos debe estar entre 0 y 365.',
    );

    expect(api.createShippingRateRule).not.toHaveBeenCalled();
  });

  it('rechaza importes con formato inválido y rangos inconsistentes', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Fija');
    await user.type(screen.getByLabelText('Importe base (ARS)'), '10.999');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El campo importe base debe ser un importe válido, sin negativos y con hasta 2 decimales.',
    );

    await user.clear(screen.getByLabelText('Importe base (ARS)'));
    await user.type(screen.getByLabelText('Importe base (ARS)'), '0.00');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El campo importe base debe ser mayor a 0.',
    );

    await user.clear(screen.getByLabelText('Importe base (ARS)'));
    await user.type(screen.getByLabelText('Importe base (ARS)'), '100.00');
    await user.type(screen.getByLabelText('Peso mínimo (gramos, opcional)'), '5000');
    await user.type(screen.getByLabelText('Peso máximo (gramos, opcional)'), '100');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El peso máximo no puede ser menor al mínimo.',
    );

    await user.clear(screen.getByLabelText('Peso mínimo (gramos, opcional)'));
    await user.clear(screen.getByLabelText('Peso máximo (gramos, opcional)'));
    await user.type(screen.getByLabelText('Días estimados mínimos (opcional)'), '5');
    await user.type(screen.getByLabelText('Días estimados máximos (opcional)'), '2');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Los días máximos no pueden ser menores a los mínimos.',
    );

    expect(api.createShippingRateRule).not.toHaveBeenCalled();
  });

  it('rechaza un tramo de peso sin ambos límites y lo acepta completo', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Tramo');
    await user.selectOptions(screen.getByLabelText('Estrategia'), 'WEIGHT_RANGE');
    await user.type(screen.getByLabelText('Importe base (ARS)'), '50.00');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El tramo de peso necesita un peso mínimo.',
    );

    await user.type(screen.getByLabelText('Peso mínimo (gramos, opcional)'), '1000');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El tramo de peso necesita un peso máximo.',
    );

    await user.type(screen.getByLabelText('Peso máximo (gramos, opcional)'), '5000');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));
    await waitFor(() => expect(api.createShippingRateRule).toHaveBeenCalledTimes(1));
    expect(api.createShippingRateRule).toHaveBeenCalledWith(
      't1',
      's1',
      expect.objectContaining({
        strategy: 'WEIGHT_RANGE',
        basePrice: '50.00',
        minWeightGrams: 1000,
        maxWeightGrams: 5000,
      }),
    );
  });

  it('no valida ni envía campos propios deshabilitados en una tarifa de transportista', async () => {
    const user = userEvent.setup();
    const { onChanged } = renderSection();

    await user.type(screen.getByLabelText('Nombre de la tarifa'), 'Tarifa Andreani');
    await user.type(screen.getByLabelText('Importe base (ARS)'), '10.999');
    await user.type(screen.getByLabelText('Peso mínimo (gramos, opcional)'), 'abc');
    await user.selectOptions(
      screen.getByLabelText('Transportista (opcional, tarifa externa)'),
      'andreani',
    );
    await user.type(screen.getByLabelText('Días estimados mínimos (opcional)'), '2');
    await user.type(screen.getByLabelText('Días estimados máximos (opcional)'), '4');
    await user.click(screen.getByRole('button', { name: 'Crear tarifa' }));

    await waitFor(() => expect(api.createShippingRateRule).toHaveBeenCalledTimes(1));
    expect(api.createShippingRateRule).toHaveBeenCalledWith('t1', 's1', {
      zoneId: 'z1',
      method: 'standard_shipping',
      name: 'Tarifa Andreani',
      strategy: 'FLAT',
      carrierCode: 'andreani',
      basePrice: null,
      pricePerKg: null,
      minPrice: null,
      minWeightGrams: null,
      maxWeightGrams: null,
      surcharge: null,
      estimatedDaysMin: 2,
      estimatedDaysMax: 4,
      priority: 0,
      isActive: true,
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
