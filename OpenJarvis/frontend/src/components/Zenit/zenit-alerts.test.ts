import { afterEach, describe, expect, it, vi } from 'vitest';
import Swal from 'sweetalert2';
import { showInventoryAlert } from '../../lib/zenit-alerts';

vi.mock('sweetalert2', () => ({ default: { fire: vi.fn().mockResolvedValue({ isConfirmed: true }) } }));
afterEach(() => vi.clearAllMocks());

describe('avisos de registro de inventario', () => {
  it('confirma el éxito usando texto, sin interpretar los nombres como HTML', async () => {
    const target = {} as HTMLElement;
    await showInventoryAlert(true, 'Producto <ejemplo>: +10', target);
    expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({
      icon: 'success', titleText: 'Registro exitoso', text: 'Producto <ejemplo>: +10', target,
    }));
    expect(Swal.fire).not.toHaveBeenCalledWith(expect.objectContaining({ html: expect.anything() }));
  });
  it('muestra el error dentro del formulario para mantener accesible su botón', async () => {
    const target = {} as HTMLElement;
    await showInventoryAlert(false, 'Corrige las filas', target);
    expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({
      icon: 'error', text: 'Corrige las filas', target, keydownListenerCapture: true, heightAuto: false,
    }));
  });
  it('identifica un duplicado como aviso informativo', async () => {
    await showInventoryAlert(true, 'No se sumaron cantidades otra vez', {} as HTMLElement, true);
    expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ icon: 'info', titleText: 'Registro ya realizado' }));
  });
});
