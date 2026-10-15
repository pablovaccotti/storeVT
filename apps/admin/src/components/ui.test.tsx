import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmButton, EmptyState, ErrorBox, Pagination } from './ui.js';

describe('Pagination', () => {
  it('muestra página y deshabilita bordes', () => {
    render(<Pagination page={1} pageSize={20} total={45} onPage={() => {}} />);
    expect(screen.getByText(/Página 1 de 3/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
  });

  it('llama onPage al avanzar', async () => {
    const user = userEvent.setup();
    const onPage = vi.fn();
    render(<Pagination page={2} pageSize={20} total={45} onPage={onPage} />);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(onPage).toHaveBeenCalledWith(3);
  });
});

describe('ConfirmButton', () => {
  it('pide confirmación antes de ejecutar', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ConfirmButton onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Sí' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('EmptyState y ErrorBox', () => {
  it('muestran título y mensaje', () => {
    render(
      <>
        <EmptyState title="Sin productos" hint="Creá uno" />
        <ErrorBox message="Falló la carga" />
      </>,
    );
    expect(screen.getByText('Sin productos')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Falló la carga');
  });
});
