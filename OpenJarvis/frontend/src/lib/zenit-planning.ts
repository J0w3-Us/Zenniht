import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { apiUrl, readError, type ZenitState } from './zenit-api';

export interface ZenitCoverageProduct {
  producto: string;
  existencia: number;
  presentacion: string;
  demanda_diaria: number | null;
  dias_cobertura: number | null;
  existencia_estimada_7d: number | null;
  cantidad_sugerida: number | null;
  nivel: 'agotado' | 'critico' | 'bajo' | 'sin_historial' | 'suficiente';
  fecha_ultima_venta: string | null;
  fecha_existencia: string;
  historial_anterior_al_stock: boolean;
  motivo: string;
}

export interface ZenitAnalysis {
  productos: ZenitCoverageProduct[];
  recomendaciones: ZenitCoverageProduct[];
  sin_historial: number;
  nota: string;
}

export interface ZenitQuoteLine {
  producto: string;
  cantidad: number;
  precio_unitario_mxn: number | null;
  tasa_iva_pct: number;
  subtotal_mxn: number;
  iva_mxn: number;
  total_mxn: number;
  proveedor: string | null;
  banderas: string[];
  motivo_exclusion?: string;
}

export interface ZenitQuote {
  estado?: 'pendiente' | 'aprobada' | 'rechazada';
  resuelto_en?: string | null;
  id?: number;
  folio?: string;
  creado_en?: string;
  tipo: string;
  resumen: {
    subtotal_mxn: number;
    iva_mxn: number;
    total_mxn: number;
    precios_demostracion: boolean;
    iva_por_confirmar: boolean;
    lineas_financiadas: number;
    lineas_no_financiadas: number;
  };
  financiadas: ZenitQuoteLine[];
  no_financiadas: ZenitQuoteLine[];
  nota: string;
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    apiUrl(path),
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

export const updateZenitPlanning = () => request<ZenitState>('/api/zenit/sugerencias/actualizar', {});
export const getZenitQuotes = () => request<ZenitQuote[]>('/api/zenit/cotizaciones');
export const createZenitQuote = (filas?: { producto: string; cantidad: string }[], techo_mxn?: number) =>
  request<ZenitQuote>('/api/zenit/cotizaciones', { filas, techo_mxn });
export const decideZenitQuote = (id: number, estado: 'aprobada' | 'rechazada') =>
  request<{ cotizacion: ZenitQuote; estado: ZenitState }>(`/api/zenit/cotizaciones/${id}/decision`, { estado });

const money = (value: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);

function pdfSafeText(text: string): string {
  return text
    .replace(/[—–]/g, '-')
    .replace(/[«»]/g, '"')
    .replace(/…/g, '...');
}

export function buildQuotePdf(quote: ZenitQuote): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;

  // Franja superior de acento corporativo
  doc.setFillColor(16, 185, 129); // Esmeralda ZENIT
  doc.rect(0, 0, pageWidth, 6, 'F');

  // Encabezado oscuro elegante
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(marginX, 26, contentWidth, 74, 8, 8, 'F');

  doc.setTextColor(16, 185, 129);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('ZENIT', marginX + 20, 54);

  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('SISTEMA DE GESTIÓN DE INVENTARIO', marginX + 20, 70);
  doc.text('Cotización interna de abastecimiento', marginX + 20, 83);

  // Datos del folio a la derecha
  const folio = pdfSafeText(quote.folio ?? 'COT-PROVISIONAL');
  const fechaTexto = quote.creado_en
    ? new Date(quote.creado_en).toLocaleDateString('es-MX', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : new Date().toLocaleDateString('es-MX', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
  const tipoTexto = quote.tipo === 'reabasto' ? 'Reabasto sugerido' : 'Medicamentos específicos';

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(folio, pageWidth - marginX - 20, 52, { align: 'right' });

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Fecha: ${pdfSafeText(fechaTexto)}`, pageWidth - marginX - 20, 68, { align: 'right' });
  doc.text(`Modalidad: ${tipoTexto}`, pageWidth - marginX - 20, 82, { align: 'right' });

  // Cuadro informativo / notas
  let cursorY = 114;
  const revision = quote.estado === 'aprobada' ? 'Aceptada' : quote.estado === 'rechazada' ? 'Rechazada' : 'Pendiente de revisión';
  const notas: string[] = [
    `Estado de revisión: ${revision}.`,
    ...(quote.resuelto_en ? [`Decisión registrada: ${quote.resuelto_en}.`] : []),
    pdfSafeText(quote.nota),
  ];
  if (quote.resumen.precios_demostracion) {
    notas.push('Aviso: Los precios mostrados pertenecen al catálogo de demostración y no constituyen oferta formal de proveedor.');
  }
  if (quote.resumen.iva_por_confirmar) {
    notas.push('Aviso: Existen partidas con tasa de IVA pendiente de confirmar; el importe total es provisional.');
  }
  const wrappedNotes = doc.splitTextToSize(notas.join(' '), contentWidth - 24) as string[];
  const noteBoxHeight = wrappedNotes.length * 12 + 16;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, cursorY, contentWidth, noteBoxHeight, 6, 6, 'FD');

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(wrappedNotes, marginX + 12, cursorY + 14);

  cursorY += noteBoxHeight + 16;

  // Tabla de partidas
  const allLines = [...quote.financiadas, ...quote.no_financiadas];
  const tableBody = allLines.map((line, index) => [
    String(index + 1),
    pdfSafeText(line.producto),
    String(line.cantidad),
    line.precio_unitario_mxn == null ? 'Sin precio' : money(line.precio_unitario_mxn),
    line.banderas.includes('iva_por_definir') ? 'Por confirmar' : `${line.tasa_iva_pct}%`,
    line.precio_unitario_mxn == null ? '—' : money(line.subtotal_mxn),
    line.precio_unitario_mxn == null ? 'Sin importe' : money(line.total_mxn),
    pdfSafeText(
      `${line.proveedor ?? 'Sin proveedor'}\n${line.motivo_exclusion ?? 'Incluida en el total'}`,
    ),
  ]);

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    head: [[
      '#',
      'Medicamento',
      'Cant.',
      'Precio unit.',
      'IVA',
      'Subtotal',
      'Total MXN',
      'Proveedor / Estado',
    ]],
    body: tableBody.length > 0
      ? tableBody
      : [['-', 'Sin partidas registradas en esta cotización', '-', '-', '-', '-', '-', '-']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 6,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [248, 250, 252],
      fontStyle: 'bold',
      fontSize: 8,
      halign: 'left',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 24, halign: 'center' },
      1: { cellWidth: 125, fontStyle: 'bold' },
      2: { cellWidth: 38, halign: 'right' },
      3: { cellWidth: 64, halign: 'right' },
      4: { cellWidth: 46, halign: 'right' },
      5: { cellWidth: 64, halign: 'right' },
      6: { cellWidth: 68, halign: 'right', fontStyle: 'bold' },
      7: { cellWidth: 'auto', fontSize: 7.5, textColor: [71, 85, 105] },
    },
  });

  const lastTable = (doc as jsPDF & { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  let summaryY = (lastTable?.finalY ?? cursorY + 40) + 18;

  if (summaryY + 95 > pageHeight - 50) {
    doc.addPage();
    summaryY = 48;
  }

  // Resumen financiero alineado a la derecha
  const boxWidth = 228;
  const boxX = pageWidth - marginX - boxWidth;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(boxX, summaryY, boxWidth, 78, 6, 6, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('Subtotal:', boxX + 14, summaryY + 20);
  doc.text(money(quote.resumen.subtotal_mxn), boxX + boxWidth - 14, summaryY + 20, { align: 'right' });

  doc.text('IVA:', boxX + 14, summaryY + 37);
  doc.text(money(quote.resumen.iva_mxn), boxX + boxWidth - 14, summaryY + 37, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.line(boxX + 12, summaryY + 47, boxX + boxWidth - 12, summaryY + 47);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Total MXN:', boxX + 14, summaryY + 64);
  doc.setTextColor(5, 150, 105);
  doc.text(`${money(quote.resumen.total_mxn)} MXN`, boxX + boxWidth - 14, summaryY + 64, { align: 'right' });

  if (quote.no_financiadas.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(180, 83, 9);
    doc.text(
      `${quote.no_financiadas.length} partida(s) excluida(s) del total por presupuesto o falta de precio.`,
      marginX,
      summaryY + 20,
    );
  }

  // Pie de página en todas las hojas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'ZENIT · Documento generado localmente sin validez fiscal',
      marginX,
      pageHeight - 22,
    );
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - marginX, pageHeight - 22, { align: 'right' });
  }

  return doc;
}

export function downloadQuotePdf(quote: ZenitQuote): void {
  const doc = buildQuotePdf(quote);
  const filename = `${(quote.folio ?? 'cotizacion').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  doc.save(filename);
}

export function quoteCsv(quote: ZenitQuote): string {
  const cell = (value: unknown) => {
    let s = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows: unknown[][] = [
    ['Folio', quote.folio ?? 'Sin partidas'],
    ['Estado de revisión', quote.estado === 'aprobada' ? 'Aceptada' : quote.estado === 'rechazada' ? 'Rechazada' : 'Pendiente'],
    ['Nota', quote.nota],
    ['Producto', 'Cantidad', 'Precio MXN', 'IVA %', 'Total MXN', 'Proveedor', 'Estado'],
  ];
  for (const line of [...quote.financiadas, ...quote.no_financiadas]) {
    rows.push([
      line.producto,
      line.cantidad,
      line.precio_unitario_mxn?.toFixed(2),
      line.tasa_iva_pct,
      line.total_mxn.toFixed(2),
      line.proveedor ?? 'Sin proveedor asignado',
      line.motivo_exclusion ?? 'Incluida',
    ]);
  }
  rows.push(
    ['Subtotal', quote.resumen.subtotal_mxn.toFixed(2)],
    ['IVA', quote.resumen.iva_mxn.toFixed(2)],
    ['Total incluido', quote.resumen.total_mxn.toFixed(2)],
  );
  return '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
