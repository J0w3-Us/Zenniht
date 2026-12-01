import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ZenitAnalysis, ZenitCoverageProduct, ZenitQuote } from './zenit-planning';


export interface ZenitOrder {
  id: number;
  estado: 'pendiente' | 'aprobada' | 'descartada' | 'pospuesta' | 'emitida' | 'recibida' | 'recibida_parcial' | 'obsoleta';
  cantidad_sugerida: number | null;
  origen?: 'tft' | 'cobertura';
  motivo?: string | null;
}

export interface ZenitProduct {
  analisis_reabasto?: ZenitCoverageProduct | null;
  producto: string;
  cuadrante_kraljic: string;
  /** Existencia observada en la fecha del último corte local. */
  existencia?: number | null;
  /** Precio de compra por unidad, antes de IVA, en centavos de MXN. */
  precio_compra_centavos?: number | null;
  origen_precio?: string | null;
  presentacion?: string;
  requiere_refrigeracion?: boolean;
  inventario_operativo?: boolean;
  probabilidad: number | null;
  en_desabasto: boolean | null;
  orden: ZenitOrder | null;
}

export interface ZenitState {
  cotizaciones_pendientes?: ZenitQuote[];
  analisis?: ZenitAnalysis | null;
  datos_cargados: boolean;
  filas: number;
  total_productos?: number;
  /** Última fecha registrada que corresponde a las existencias por producto. */
  fecha_existencia?: string | null;
  productos: ZenitProduct[];
  /** Lista completa del servidor; la orden por producto es solo un resumen. */
  ordenes?: ZenitAgentOrderSummary[];
  inferencia: {
    fecha_corte: string;
    tiempo_inferencia_ms: number;
    cumple_umbral_tiempo: boolean;
  } | null;
}

export interface ZenitAgentStatus {
  ollama_disponible: boolean;
  url: string;
  modelos: string[];
  modelo_activo: string | null;
  detalle: string;
}

export interface ZenitAgentTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ZenitAgentToolUse {
  nombre: string;
  fuente: string;
}

export interface ZenitAgentOrderSummary {
  origen?: 'tft' | 'cobertura';
  motivo?: string | null;
  id: number;
  producto: string;
  cuadrante_kraljic: string;
  probabilidad_desabasto: number;
  estado: ZenitOrder['estado'];
  cantidad_sugerida: number | null;
  fecha_corte: string;
}

export interface ZenitAgentChatResponse {
  registro_inventario?: { exito: boolean; duplicado?: boolean };
  respuesta: string;
  modelo: string;
  herramientas_usadas: ZenitAgentToolUse[];
  fuentes: string[];
  estado_actualizado: ZenitState | null;
  alertas: ZenitProduct[];
  mostrar_alertas?: boolean;
  ordenes_pendientes: ZenitAgentOrderSummary[];
  sugerencias_destacadas_ids?: number[];
  importacion?: ZenitImportDraft;
}

export interface ZenitImportRow {
  producto: string;
  cantidad: string | number;
  precio: string;
  presentacion: string;
  refrigeracion: string;
  accion?: 'crear' | 'sumar';
  existencia_anterior?: number;
  errores?: string[];
}

export interface ZenitImportDraft {
  referencia?: string;
  id: string;
  filas: ZenitImportRow[];
  valido: boolean;
  aplicado: boolean;
}

export function hasValidZenitInventory(state: ZenitState | null): boolean {
  return Boolean(state?.datos_cargados && (state.total_productos !== undefined
    ? state.productos.length > 0 && state.total_productos === state.productos.length
    : state.filas === 4500 && state.productos.length === 50));
}

const API_ORIGIN = isTauri() ? 'http://127.0.0.1:8000' : 'http://localhost:8000';

export async function getZenitStartupError(): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string | null>('zenit_api_startup_error');
}

export function apiUrl(path: string): string {
  return `${API_ORIGIN}${path}`;
}

export async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string };
    if (typeof body.detail === 'string') return body.detail;
    if (body.detail) return 'Revisa los datos enviados: hay campos incompletos o valores no válidos.';
  } catch {
    // The local API may return a plain-text server error.
  }
  return `Error del servicio local (${response.status}).`;
}

async function requestState(path: string, init?: RequestInit): Promise<ZenitState> {
  const response = await fetch(apiUrl(path), init);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as ZenitState;
}

export function getZenitState(): Promise<ZenitState> {
  return requestState('/api/zenit/estado', { cache: 'no-store' });
}

export async function uploadZenitDataset(file: File): Promise<void> {
  const response = await fetch(apiUrl('/api/zenit/cargar'), {
    method: 'POST',
    headers: { 'Content-Type': 'text/csv' },
    body: file,
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function loadZenitCanonicalDataset(): Promise<void> {
  const response = await fetch(apiUrl('/api/zenit/cargar-local'), {
    method: 'POST',
  });
  if (!response.ok) throw new Error(await readError(response));
}

export function predictZenitStock(fechaCorte: string): Promise<ZenitState> {
  return requestState('/api/zenit/predecir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fecha_corte: fechaCorte }),
  });
}

export async function approveZenitOrder(orderId: number): Promise<void> {
  const response = await fetch(apiUrl(`/api/zenit/ordenes/${orderId}/aprobar`), {
    method: 'POST',
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function rejectZenitOrder(orderId: number): Promise<void> {
  const response = await fetch(apiUrl(`/api/zenit/ordenes/${orderId}/descartar`), {
    method: 'POST',
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function getZenitAgentStatus(model?: string): Promise<ZenitAgentStatus> {
  const query = model ? `?modelo=${encodeURIComponent(model)}` : '';
  const response = await fetch(apiUrl(`/api/zenit/agente/estado${query}`), {
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as ZenitAgentStatus;
}

export async function sendZenitAgentMessage(payload: {
  mensaje: string;
  historial: ZenitAgentTurn[];
  modelo?: string | null;
  fecha_corte?: string;
}): Promise<ZenitAgentChatResponse> {
  const response = await fetch(apiUrl('/api/zenit/agente/chat'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mensaje: payload.mensaje,
      historial: payload.historial,
      modelo: payload.modelo ?? undefined,
      fecha_corte: payload.fecha_corte,
      id_operacion: crypto.randomUUID(),
    }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as ZenitAgentChatResponse;
}

async function importRequest(path: string, body: unknown): Promise<ZenitImportDraft> {
  const response = await fetch(apiUrl(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

export type ZenitImportMode = 'mixto' | 'crear' | 'sumar';

export function prepareZenitImport(filas: ZenitImportRow[], referencia: string, modo: ZenitImportMode = 'mixto'): Promise<ZenitImportDraft> {
  return importRequest('/api/zenit/importaciones/preparar', { filas, referencia, modo });
}

export async function registerZenitImport(
  filas: ZenitImportRow[], referencia: string, usuario: string,
  onReviewed: (draft: ZenitImportDraft) => void,
  modo: ZenitImportMode = 'mixto',
) {
  if (!usuario.trim()) throw new Error('Indica el responsable del registro.');
  const reviewed = await prepareZenitImport(filas, referencia, modo);
  onReviewed(reviewed);
  if (!reviewed.valido) throw new Error('Corrige las filas señaladas antes de registrar el lote.');
  return applyZenitImport(reviewed.id, usuario.trim());
}

export function prepareZenitImportText(texto: string, referencia: string): Promise<ZenitImportDraft> {
  return importRequest('/api/zenit/importaciones/preparar', { texto, referencia });
}

export async function prepareZenitImportFile(file: File, referencia: string): Promise<ZenitImportDraft> {
  const query = new URLSearchParams({ nombre: file.name, referencia });
  const response = await fetch(apiUrl(`/api/zenit/importaciones/archivo?${query}`), { method: 'POST', body: file,
    headers: { 'Content-Type': 'application/octet-stream' } });
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

export async function applyZenitImport(id: string, usuario: string): Promise<{estado: ZenitState; resultado: {
  creados: number; actualizados: number; unidades_agregadas: number; ya_aplicado: boolean;
}}> {
  const response = await fetch(apiUrl(`/api/zenit/importaciones/${id}/aplicar`), { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario }) });
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}
