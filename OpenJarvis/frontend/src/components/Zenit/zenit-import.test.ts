import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyZenitImport, hasValidZenitInventory, prepareZenitImportText, registerZenitImport, type ZenitState } from '../../lib/zenit-api';

afterEach(() => vi.unstubAllGlobals());

describe('carga por lotes', () => {
  it('registra filas completas sin exigir una revisión manual previa', async () => {
    const draft = { id: 'nuevo', filas: [], valido: true, aplicado: false };
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => draft })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ estado: {}, resultado: { creados: 1 } }) });
    vi.stubGlobal('fetch', fetch);
    const reviewed = vi.fn();
    const filas = [{ producto: 'Losartan', cantidad: '10', precio: '200', presentacion: 'caja', refrigeracion: 'no' }];
    const result = await registerZenitImport(filas, 'entrega', 'Ana', reviewed);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ filas, referencia: 'entrega', modo: 'mixto' });
    expect(reviewed).toHaveBeenCalledWith(draft);
    expect(fetch.mock.calls[1][0]).toContain('/importaciones/nuevo/aplicar');
    expect(result.resultado.creados).toBe(1);
  });
  it('muestra las filas inválidas y no intenta guardar sus movimientos', async () => {
    const draft = { id: 'invalido', filas: [{ errores: ['Falta precio'] }], valido: false, aplicado: false };
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => draft });
    vi.stubGlobal('fetch', fetch);
    const reviewed = vi.fn();
    await expect(registerZenitImport([], 'entrega', 'Ana', reviewed)).rejects.toThrow('Corrige las filas');
    expect(fetch).toHaveBeenCalledOnce();
    expect(reviewed).toHaveBeenCalledWith(draft);
  });
  it('envía el modo de suma para que el servidor impida crear productos', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'suma', filas: [], valido: true, aplicado: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ estado: {}, resultado: {} }) });
    vi.stubGlobal('fetch', fetch);
    await registerZenitImport([], 'entrega', 'Ana', vi.fn(), 'sumar');
    expect(JSON.parse(fetch.mock.calls[0][1].body).modo).toBe('sumar');
  });
  it('acepta un inventario operativo de más de 50 productos', () => {
    const state = { datos_cargados: true, filas: 4500, total_productos: 70,
      productos: Array.from({ length: 70 }, () => ({})), inferencia: null } as ZenitState;
    expect(hasValidZenitInventory(state)).toBe(true);
    expect(hasValidZenitInventory({ ...state, total_productos: 71 })).toBe(false);
  });
  it('envía el lote completo y referencia en una sola solicitud de revisión', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'lote', filas: [], valido: true, aplicado: false }) });
    vi.stubGlobal('fetch', fetch);
    await prepareZenitImportText('Loratadina: 20 cajas\nParacetamol: 10 cajas', 'REM-1');
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ texto: 'Loratadina: 20 cajas\nParacetamol: 10 cajas', referencia: 'REM-1' });
  });
  it('aplica el identificador revisado y registra al responsable', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ estado: {}, resultado: {} }) });
    vi.stubGlobal('fetch', fetch);
    await applyZenitImport('lote-1', 'Ana');
    expect(fetch.mock.calls[0][0]).toContain('/importaciones/lote-1/aplicar');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ usuario: 'Ana' });
  });
});
