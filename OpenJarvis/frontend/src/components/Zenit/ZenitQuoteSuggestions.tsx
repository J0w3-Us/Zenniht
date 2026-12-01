import { useState } from 'react';
import { Button } from '../ui/button';
import type { ZenitQuote } from '../../lib/zenit-planning';
import { paginateItems, ZenitPagination } from './ZenitPagination';
import './ZenitPlanning.css';

const money = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);

export function ZenitQuoteSuggestions({ quotes, busy, decidingId, onDecide }: {
  quotes: ZenitQuote[]; busy: boolean; decidingId: number | null;
  onDecide: (id: number, decision: 'aprobada' | 'rechazada') => void;
}) {
  const [page, setPage] = useState(1);
  const pending = quotes.filter((q) => !q.estado || q.estado === 'pendiente');
  const paginated = paginateItems(pending, page);
  return <section className="zenit-planning" aria-labelledby="zenit-quote-review-title">
    <h3 id="zenit-quote-review-title">Cotizaciones por revisar ({pending.length})</h3>
    <p>Revisa las partidas incluidas antes de aceptar o rechazar cada cotización. La decisión queda guardada; no se emite un pedido ni se modifica inventario.</p>
    {pending.length === 0 && <p>No hay cotizaciones pendientes de revisión.</p>}
    {paginated.items.map((q) => <article key={q.id} className="zenit-quote-review" aria-label={`Revisar ${q.folio}`}>
      <div className="zenit-planning-heading"><strong>{q.folio}</strong><strong>{money(q.resumen.total_mxn)} MXN</strong></div>
      <p>{q.resumen.lineas_financiadas} partidas incluidas · {q.resumen.lineas_no_financiadas} excluidas</p>
      {q.resumen.precios_demostracion && <p>Contiene precios de demostración.</p>}
      {q.resumen.iva_por_confirmar && <p>IVA pendiente de confirmar: el total es provisional.</p>}
      <details><summary>Ver medicamentos e importes de {q.folio}</summary>
        <p>{q.nota}</p>
        <div className="zenit-planning-scroll"><table><thead><tr><th>Medicamento</th><th>Cantidad</th><th>Precio unitario</th><th>IVA</th><th>Total</th><th>Estado de la partida</th></tr></thead>
          <tbody>{[...q.financiadas, ...q.no_financiadas].map((line) => <tr key={line.producto}>
            <th scope="row">{line.producto}</th><td>{line.cantidad}</td>
            <td>{line.precio_unitario_mxn == null ? 'Sin precio' : money(line.precio_unitario_mxn)}</td>
            <td>{line.banderas.includes('iva_por_definir') ? 'Por confirmar' : `${line.tasa_iva_pct}%`}</td>
            <td>{line.precio_unitario_mxn == null ? 'Sin importe' : money(line.total_mxn)}</td>
            <td>{line.motivo_exclusion ?? 'Incluida'}</td>
          </tr>)}</tbody></table></div>
        <p>Subtotal {money(q.resumen.subtotal_mxn)} · IVA {money(q.resumen.iva_mxn)} · Total incluido {money(q.resumen.total_mxn)}</p>
      </details>
      {q.financiadas.length === 0 && <p>No hay partidas con importe válido para aceptar. Puedes rechazarla y generar otra con los datos corregidos.</p>}
      <div className="zenit-quote-actions">
        <Button disabled={busy || decidingId !== null || !q.id || q.financiadas.length === 0}
          aria-label={`Aceptar cotización ${q.folio}`} onClick={() => q.id && onDecide(q.id, 'aprobada')}>Aceptar</Button>
        <Button variant="outline" disabled={busy || decidingId !== null || !q.id}
          aria-label={`Rechazar cotización ${q.folio}`} onClick={() => q.id && onDecide(q.id, 'rechazada')}>Rechazar</Button>
        {decidingId === q.id && <span role="status">Guardando decisión…</span>}
      </div>
    </article>)}
    <ZenitPagination label="cotizaciones pendientes" page={paginated.page} totalItems={pending.length} onPageChange={setPage} />
  </section>;
}
