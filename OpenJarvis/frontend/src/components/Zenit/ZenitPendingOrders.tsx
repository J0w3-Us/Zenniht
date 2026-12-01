import { Check, ClipboardList, LoaderCircle, X } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '../ui/card';
import type { ZenitState } from '../../lib/zenit-api';
import { paginateItems, ZenitPagination } from './ZenitPagination';
import { getPendingSuggestions } from './zenit-suggestions';

interface ZenitPendingOrdersProps {
  state: ZenitState | null;
  hasValidDataset: boolean;
  busy: boolean;
  approvingOrderId: number | null;
  rejectingOrderId?: number | null;
  page: number;
  onPageChange: (page: number) => void;
  onApprove: (orderId: number) => void;
  onReject?: (orderId: number) => void;
  highlightedOrderIds?: readonly number[];
}

export function ZenitPendingOrders({
  state,
  hasValidDataset,
  busy,
  approvingOrderId,
  rejectingOrderId = null,
  page,
  onPageChange,
  onApprove,
  onReject,
  highlightedOrderIds = [],
}: ZenitPendingOrdersProps) {
  const pendingOrders = hasValidDataset ? getPendingSuggestions(state, highlightedOrderIds) : [];
  const paginatedOrders = paginateItems(pendingOrders, page);
  const actionInFlight = busy || approvingOrderId !== null || rejectingOrderId !== null;

  return (
    <Card className="border-border/80 bg-card/75 shadow-sm" aria-labelledby="zenit-assistant-orders-title">
      <CardHeader className="border-b border-border/60">
        <CardTitle id="zenit-assistant-orders-title" className="flex items-center gap-2 text-sm font-semibold">
          <ClipboardList aria-hidden="true" size={16} className="text-primary" />
          Solicitudes pendientes de decisión
        </CardTitle>
        <CardAction>
          <Badge variant="secondary" className="font-mono tabular-nums">
            {pendingOrders.length}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        {pendingOrders.length ? (
          <ul className="zenit-orders-list">
            {paginatedOrders.items.map(({ product, order }) => {
              const isHighlighted = highlightedOrderIds.includes(order.id);
              const isApproving = approvingOrderId === order.id;
              const isRejecting = rejectingOrderId === order.id;
              return (
                <li
                  key={order.id}
                  id={`zenit-suggestion-${order.id}`}
                  className={isHighlighted ? 'is-highlighted' : undefined}
                >
                  <div className="zenit-order-item-copy">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{product.producto}</strong>
                      {product.cuadrante_kraljic && (
                        <Badge variant="outline" className="text-[11px] text-muted-foreground">
                          {product.cuadrante_kraljic}
                        </Badge>
                      )}
                      {isHighlighted && (
                        <Badge variant="default" className="text-[11px]">
                          Mencionada en el chat
                        </Badge>
                      )}
                    </div>
                    <span>
                      {order.cantidad_sugerida == null
                        ? 'Cantidad por definir'
                        : `${order.cantidad_sugerida} unidades sugeridas`}
                    </span>
                    {order.origen === 'cobertura' && (
                      <span className="text-xs text-muted-foreground/85">
                        {order.motivo || 'Cálculo de cobertura a diez días'}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {onReject && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="hover:border-destructive/40 hover:bg-destructive/15 hover:text-destructive"
                        disabled={actionInFlight}
                        aria-label={`Rechazar sugerencia para ${product.producto}`}
                        onClick={() => onReject(order.id)}
                      >
                        {isRejecting ? (
                          <>
                            <LoaderCircle aria-hidden="true" size={14} className="animate-spin" />
                            Rechazando…
                          </>
                        ) : (
                          <>
                            <X aria-hidden="true" size={14} />
                            Rechazar
                          </>
                        )}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={actionInFlight}
                      aria-label={`Aprobar sugerencia para ${product.producto}`}
                      onClick={() => onApprove(order.id)}
                    >
                      {isApproving ? (
                        <>
                          <LoaderCircle aria-hidden="true" size={14} className="animate-spin" />
                          Aprobando…
                        </>
                      ) : (
                        <>
                          <Check aria-hidden="true" size={14} />
                          Aprobar
                        </>
                      )}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-4 text-sm text-muted-foreground">No hay sugerencias pendientes por revisar.</p>
        )}
        <ZenitPagination
          label="sugerencias"
          page={paginatedOrders.page}
          totalItems={pendingOrders.length}
          onPageChange={onPageChange}
        />
      </CardContent>
    </Card>
  );
}
