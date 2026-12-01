import { ClipboardCheck, PackageCheck, RefreshCw } from 'lucide-react';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import type { ZenitState } from '../../lib/zenit-api';
import { ZenitPendingOrders } from './ZenitPendingOrders';
import { ZenitQuoteSuggestions } from './ZenitQuoteSuggestions';
import './ZenitSuggestionsPage.css';
import { getPendingSuggestions } from './zenit-suggestions';
import { hasValidZenitInventory } from '../../lib/zenit-api';

interface ZenitSuggestionsPageProps {
  state: ZenitState | null;
  busy: boolean;
  approvingOrderId: number | null;
  rejectingOrderId?: number | null;
  page: number;
  onPageChange: (page: number) => void;
  onApprove: (orderId: number) => void;
  onReject?: (orderId: number) => void;
  highlightedOrderIds?: readonly number[];
  onRefreshPlanning?: () => void;
  onDecideQuote?: (id: number, decision: 'aprobada' | 'rechazada') => void;
  decidingQuoteId?: number | null;
  quoteReviewMessage?: string;
}

function isValidDataset(state: ZenitState | null): boolean {
  return hasValidZenitInventory(state);
}

export function ZenitSuggestionsPage({
  state,
  busy,
  approvingOrderId,
  rejectingOrderId = null,
  page,
  onPageChange,
  onApprove,
  onReject,
  highlightedOrderIds = [],
  onRefreshPlanning,
  onDecideQuote,
  decidingQuoteId = null,
  quoteReviewMessage,
}: ZenitSuggestionsPageProps) {
  const hasValidDataset = isValidDataset(state);
  const pendingCount = state
    ? getPendingSuggestions(state).length + (state.cotizaciones_pendientes?.length ?? 0)
    : null;

  return (
    <section className="zenit-suggestions-page" aria-labelledby="zenit-suggestions-title" aria-busy={busy}>
      <Card size="sm" className="border-border/80 bg-card/75 shadow-xs">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-1">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-primary/30 bg-primary/12 text-primary">
              <PackageCheck aria-hidden="true" size={18} />
            </span>
            <div>
              <h2 id="zenit-suggestions-title">Sugerencias</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Cada sugerencia requiere aprobación humana individual. Puedes aprobar o rechazar cada solicitud; ninguna acción emite pedidos automáticos ni modifica existencias.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onRefreshPlanning && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRefreshPlanning}>
                <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
                {busy ? 'Actualizando…' : 'Recalcular sugerencias'}
              </Button>
            )}
            <div
              className="zenit-suggestions-count"
              aria-label={pendingCount === null
                ? 'Conteo de sugerencias no disponible'
                : `${pendingCount} ${pendingCount === 1 ? 'sugerencia pendiente' : 'sugerencias pendientes'}`}
            >
              <ClipboardCheck aria-hidden="true" size={18} />
              <span className="zenit-suggestions-count-value">{pendingCount ?? '—'}</span>
              <span className="zenit-suggestions-count-label">
                {pendingCount === null ? 'sin datos' : pendingCount === 1 ? 'pendiente' : 'pendientes'}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {quoteReviewMessage && <p role="status" className="zenit-quote-review-message">{quoteReviewMessage}</p>}
      {state && onDecideQuote && (
        <ZenitQuoteSuggestions
          quotes={state.cotizaciones_pendientes ?? []}
          busy={busy}
          decidingId={decidingQuoteId}
          onDecide={onDecideQuote}
        />
      )}

      {state === null ? (
        busy ? (
          <Card className="border-dashed border-border bg-card/50">
            <CardContent className="zenit-suggestions-state" role="status" aria-busy="true">
              <span className="zenit-suggestions-loading-mark" aria-hidden="true" />
              <p>Consultando el estado local de las sugerencias…</p>
            </CardContent>
          </Card>
        ) : (
          <Card className="border-dashed border-border bg-card/50">
            <CardContent className="zenit-suggestions-state" role="status">
              <h2>Sin datos para revisar</h2>
              <p>Carga el dataset de ZENIT para consultar sugerencias de desabasto.</p>
            </CardContent>
          </Card>
        )
      ) : (
        <>
          {!hasValidDataset && (
            <div className="zenit-suggestions-dataset is-invalid" role="status">
              <span className="zenit-suggestions-dataset-indicator" aria-hidden="true" />
              Dataset no validado. Se requieren 4,500 filas y exactamente 50 productos.
            </div>
          )}

          {hasValidDataset ? (
            <ZenitPendingOrders
              state={state}
              hasValidDataset={hasValidDataset}
              busy={busy}
              approvingOrderId={approvingOrderId}
              rejectingOrderId={rejectingOrderId}
              page={page}
              onPageChange={onPageChange}
              onApprove={onApprove}
              onReject={onReject}
              highlightedOrderIds={highlightedOrderIds}
            />
          ) : (
            <Card className="border-dashed border-border bg-card/50">
              <CardContent className="zenit-suggestions-state" role="status">
                <h2>Sugerencias no disponibles</h2>
                <p>Verifica la carga del dataset antes de revisar o aprobar órdenes.</p>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </section>
  );
}
