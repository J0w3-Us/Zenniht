import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZenitPlanningPanel } from './ZenitPlanningPanel';
import { ZenitQuotesPage } from './ZenitQuotesPage';
import { ZenitPendingOrders } from './ZenitPendingOrders';
import { ZenitQuoteSuggestions } from './ZenitQuoteSuggestions';
import { buildQuotePdf, createZenitQuote, decideZenitQuote, quoteCsv, type ZenitAnalysis, type ZenitQuote } from '../../lib/zenit-planning';
import type { ZenitState } from '../../lib/zenit-api';

afterEach(() => vi.unstubAllGlobals());
const analysis: ZenitAnalysis = { productos: [{ producto: 'Loratadina', existencia: 20, presentacion: 'caja',
  demanda_diaria: 10, dias_cobertura: 2, existencia_estimada_7d: 0, cantidad_sugerida: 80, nivel: 'critico',
  fecha_ultima_venta: '2026-10-22', fecha_existencia: '2026-11-30', historial_anterior_al_stock: true, motivo: 'Cobertura baja' },
  { producto: 'Nuevo', existencia: 5, presentacion: 'caja', demanda_diaria: null, dias_cobertura: null,
    existencia_estimada_7d: null, cantidad_sugerida: null, nivel: 'sin_historial', fecha_ultima_venta: null,
    fecha_existencia: '2026-11-30', historial_anterior_al_stock: false, motivo: 'Sin historial' }],
  recomendaciones: [], sin_historial: 1, nota: 'Escenario de cobertura; no es una probabilidad TFT.' };
const quote: ZenitQuote = { folio: 'ZEN-000001', tipo: 'productos_solicitados', nota: 'Catálogo de prueba',
  resumen: { subtotal_mxn: 100, iva_mxn: 16, total_mxn: 116, precios_demostracion: true, iva_por_confirmar: false, lineas_financiadas: 1, lineas_no_financiadas: 0 },
  financiadas: [{ producto: '=SUM(A1)', cantidad: 1, precio_unitario_mxn: 100, tasa_iva_pct: 16,
    subtotal_mxn: 100, iva_mxn: 16, total_mxn: 116, proveedor: null, banderas: [] }], no_financiadas: [] };

describe('planificación y cotizaciones', () => {
  it('muestra cotizaciones pendientes con sus partidas y decisiones individuales', () => {
    const html = renderToStaticMarkup(<ZenitQuoteSuggestions quotes={[{ ...quote, id: 1, estado: 'pendiente' }]}
      busy={false} decidingId={null} onDecide={vi.fn()} />);
    expect(html).toContain('Cotizaciones por revisar (1)');
    expect(html).toContain('Aceptar cotización ZEN-000001');
    expect(html).toContain('Rechazar cotización ZEN-000001');
    expect(html).toContain('Ver medicamentos e importes');
    expect(html).toContain('no se emite un pedido');
  });
  it('retira de la cola las cotizaciones ya decididas', () => {
    const html = renderToStaticMarkup(<ZenitQuoteSuggestions quotes={[{ ...quote, id: 1, estado: 'aprobada' }, { ...quote, id: 2, estado: 'rechazada' }]}
      busy={false} decidingId={null} onDecide={vi.fn()} />);
    expect(html).toContain('No hay cotizaciones pendientes');
    expect(html).not.toContain('Aceptar cotización');
  });
  it('envía la decisión explícita al endpoint de la cotización seleccionada', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ cotizacion: quote, estado: {} }) });
    vi.stubGlobal('fetch', fetch);
    await decideZenitQuote(4, 'rechazada');
    expect(fetch.mock.calls[0][0]).toContain('/cotizaciones/4/decision');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ estado: 'rechazada' });
  });
  it('distingue cobertura de probabilidad TFT y no muestra ceros inventados sin historial', () => {
    const html = renderToStaticMarkup(<ZenitPlanningPanel analysis={analysis} busy={false} onRefresh={vi.fn()} />);
    expect(html).toContain('no es una probabilidad TFT');
    expect(html).toContain('2.0 días');
    expect(html).toContain('80 unidades');
    expect(html).toContain('Por definir');
    expect(html).toContain('Sin datos');
    expect(html).toContain('entradas posteriores');
  });
  it('ofrece cotización específica, historial y presupuesto sin funciones de punto de venta', () => {
    const html = renderToStaticMarkup(<ZenitQuotesPage products={[]} />);
    expect(html).toContain('Medicamentos específicos');
    expect(html).toContain('Historial compartido de cotizaciones');
    expect(html).toContain('Todas usan la misma secuencia de folios');
    expect(html).toContain('Presupuesto máximo en MXN');
    expect(html).not.toContain('Registrar venta');
  });
  it('exporta totales y protege las celdas del CSV frente a fórmulas', () => {
    const csv = quoteCsv(quote);
    expect(csv).toContain('"\'=SUM(A1)"');
    expect(csv).toContain('"Total incluido";"116.00"');
    expect(csv).toContain('Sin proveedor asignado');
  });
  it('genera un documento PDF corporativo válido con el folio y totales', () => {
    const doc = buildQuotePdf(quote);
    const raw = doc.output();
    expect(raw.startsWith('%PDF-')).toBe(true);
    expect(raw).toContain('ZEN-000001');
    expect(raw).toContain('Estado de revisión: Pendiente de revisión');
    expect(buildQuotePdf({ ...quote, estado: 'aprobada', resuelto_en: '2026-12-01T12:00:00' }).output())
      .toContain('Estado de revisión: Aceptada');
  });
  it('envía cantidades específicas y respeta un presupuesto de cero', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => quote });
    vi.stubGlobal('fetch', fetch);
    await createZenitQuote([{ producto: 'Loratadina', cantidad: '20' }], 0);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ filas: [{ producto: 'Loratadina', cantidad: '20' }], techo_mxn: 0 });
  });
  it('muestra la cantidad calculada y el motivo de una sugerencia para aprobación individual', () => {
    const state = { datos_cargados: true, filas: 4500, productos: [{ producto: 'Loratadina',
      orden: { id: 1, estado: 'pendiente', cantidad_sugerida: 80, origen: 'cobertura', motivo: 'Cobertura de 2 días' } }] } as unknown as ZenitState;
    const html = renderToStaticMarkup(<ZenitPendingOrders state={state} hasValidDataset busy={false}
      approvingOrderId={null} page={1} onPageChange={vi.fn()} onApprove={vi.fn()} />);
    expect(html).toContain('80 unidades sugeridas');
    expect(html).toContain('Cobertura de 2 días');
    expect(html).toContain('Aprobar sugerencia para Loratadina');
  });
});
