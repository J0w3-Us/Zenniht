import { Check, CircleAlert, CircleHelp, LoaderCircle } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import type { ZenitProduct } from '../../lib/zenit-api';

const formatoPrecio = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

interface InventoryTableProps {
  products: ZenitProduct[];
  stockDate: string | null;
  approvingOrderId: number | null;
  actionsDisabled: boolean;
  onApprove: (orderId: number) => void;
}

function kraljicBadgeClass(quadrant: string): string {
  switch (quadrant) {
    case 'Estratégico':
      return 'border-emerald-500/30 bg-emerald-500/12 text-emerald-300';
    case 'Apalancamiento':
      return 'border-teal-500/30 bg-teal-500/12 text-teal-300';
    case 'Cuello de botella':
      return 'border-sky-500/30 bg-sky-500/12 text-sky-300';
    default:
      return 'border-border bg-secondary/70 text-muted-foreground';
  }
}

function ProductStatus({ product }: { product: ZenitProduct }) {
  if (product.en_desabasto === null || product.probabilidad === null) {
    return (
      <Badge variant="outline" className="gap-1.5 text-muted-foreground">
        <CircleHelp aria-hidden="true" size={13} />
        Sin predicción
      </Badge>
    );
  }

  if (product.en_desabasto) {
    return (
      <Badge variant="destructive" className="gap-1.5">
        <CircleAlert aria-hidden="true" size={13} />
        Riesgo de desabasto
      </Badge>
    );
  }

  return (
    <Badge variant="outline" className="gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
      <Check aria-hidden="true" size={13} />
      Sin alerta
    </Badge>
  );
}

function RiskIndicator({ product }: { product: ZenitProduct }) {
  if (product.probabilidad === null) {
    return <span className="font-mono text-xs text-muted-foreground">—</span>;
  }

  const probability = Math.max(0, Math.min(1, product.probabilidad));
  const percent = probability * 100;
  const isAlert = product.en_desabasto === true && probability >= 0.5;

  return (
    <div className={`zenit-risk-indicator${isAlert ? ' is-alert' : ''}`}>
      <span className="zenit-risk-percent">{percent.toFixed(1)}%</span>
      <span
        className="zenit-risk-track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Number(percent.toFixed(1))}
        aria-label={`Riesgo TFT a 7 días: ${percent.toFixed(1)}%`}
      >
        <span className="zenit-risk-fill" style={{ width: `${percent}%` }} />
      </span>
    </div>
  );
}

function OrderStatus({
  product,
  approvingOrderId,
  actionsDisabled,
  onApprove,
}: Pick<InventoryTableProps, 'approvingOrderId' | 'actionsDisabled' | 'onApprove'> & {
  product: ZenitProduct;
}) {
  const order = product.orden;
  if (!order) return <span className="text-xs text-muted-foreground">—</span>;

  if (order.estado === 'aprobada') {
    return (
      <Badge variant="outline" className="gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
        <Check aria-hidden="true" size={13} />
        Aprobada
      </Badge>
    );
  }

  if (order.estado !== 'pendiente') {
    const labels = {
      descartada: 'Descartada',
      pospuesta: 'Pospuesta',
      emitida: 'Emitida',
      recibida: 'Recibida',
      recibida_parcial: 'Recibida parcialmente',
      obsoleta: 'Obsoleta',
    };
    return <Badge variant="secondary">{labels[order.estado]}</Badge>;
  }

  const isApproving = approvingOrderId === order.id;
  const isDisabled = actionsDisabled || approvingOrderId !== null;
  return (
    <div className="flex flex-col items-start gap-1.5 py-0.5">
      <div className="flex items-center gap-2">
        <Badge variant="secondary" className="text-[11px]">
          Pendiente
        </Badge>
        <span
          className="zenit-order-tooltip"
          title={order.motivo || 'Regla de reabasto pendiente de acuerdo'}
        >
          <button
            type="button"
            className="zenit-order-quantity"
            aria-label={
              order.cantidad_sugerida == null
                ? 'Cantidad por definir. Regla de reabasto pendiente de acuerdo.'
                : `${order.cantidad_sugerida} unidades sugeridas`
            }
            disabled
          >
            {order.cantidad_sugerida == null ? 'Cantidad por definir' : `${order.cantidad_sugerida} unidades`}
          </button>
        </span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={isDisabled}
        onClick={() => onApprove(order.id)}
        className="border-primary/35 bg-primary/10 text-primary hover:bg-primary hover:text-primary-foreground"
        aria-label={`Aprobar sugerencia para ${product.producto}`}
      >
        {isApproving && <LoaderCircle aria-hidden="true" size={13} className="animate-spin" />}
        Aprobar sugerencia
      </Button>
    </div>
  );
}

export function InventoryTable({
  products,
  stockDate,
  approvingOrderId,
  actionsDisabled,
  onApprove,
}: InventoryTableProps) {
  return (
    <div
      className="zenit-table-scroll"
      role="region"
      aria-label="Tabla de productos, desplázate horizontalmente para ver todas las columnas"
      tabIndex={0}
    >
      <Table className="min-w-[920px]">
        <TableCaption className="sr-only">
          Existencias del {stockDate ?? 'último corte disponible'} y predicción TFT de desabasto a siete días
          para {products.length} productos del inventario
        </TableCaption>
        <TableHeader className="bg-muted/45">
          <TableRow className="hover:bg-transparent">
            <TableHead className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Producto
            </TableHead>
            <TableHead className="px-4 py-3 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Existencia
              {stockDate && (
                <span className="mt-0.5 block text-[10px] font-normal tracking-normal text-muted-foreground/80 normal-case">
                  al {stockDate}
                </span>
              )}
            </TableHead>
            <TableHead className="px-4 py-3 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Precio unitario (MXN)
              <span className="mt-0.5 block text-[10px] font-normal tracking-normal text-muted-foreground/80 normal-case">
                Compra · antes de IVA
              </span>
            </TableHead>
            <TableHead className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Kraljic
            </TableHead>
            <TableHead className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Cobertura estimada
            </TableHead>
            <TableHead className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Riesgo TFT a 7 días
            </TableHead>
            <TableHead className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Estado
            </TableHead>
            <TableHead className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Sugerencia
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((product) => {
            const isAlert = product.en_desabasto === true;
            return (
              <TableRow
                key={product.producto}
                className={isAlert ? 'bg-destructive/8 hover:bg-destructive/14' : 'hover:bg-muted/35'}
              >
                <th
                  scope="row"
                  className={`px-4 py-3 text-left text-[0.84rem] font-semibold whitespace-nowrap ${
                    isAlert ? 'text-destructive' : 'text-foreground'
                  }`}
                >
                  {product.producto}
                  {product.presentacion ? (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      · {product.presentacion}
                    </span>
                  ) : null}
                </th>
                <td className="zenit-stock-cell">{
                  typeof product.existencia === 'number' && Number.isFinite(product.existencia)
                    ? product.existencia.toLocaleString('es-MX')
                    : '—'
                }</td>
                <TableCell className="px-4 py-3 text-right font-mono text-[0.8125rem] tabular-nums">
                  {typeof product.precio_compra_centavos === 'number'
                    && Number.isFinite(product.precio_compra_centavos)
                    && product.precio_compra_centavos > 0 ? (
                      formatoPrecio.format(product.precio_compra_centavos / 100)
                    ) : (
                      <span className="font-sans text-xs text-muted-foreground">Sin precio</span>
                    )}
                </TableCell>
                <TableCell className="px-4 py-3">
                  <Badge variant="outline" className={kraljicBadgeClass(product.cuadrante_kraljic)}>
                    {product.cuadrante_kraljic}
                  </Badge>
                </TableCell>
                <TableCell className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                  {product.analisis_reabasto?.dias_cobertura == null ? (
                    <span className="font-sans text-muted-foreground/75">Sin datos</span>
                  ) : (
                    <span className="text-foreground">{product.analisis_reabasto.dias_cobertura.toFixed(1)} días</span>
                  )}
                </TableCell>
                <TableCell className="px-4 py-3">
                  <RiskIndicator product={product} />
                </TableCell>
                <TableCell className="px-4 py-3">
                  <ProductStatus product={product} />
                </TableCell>
                <TableCell className="px-4 py-3">
                  <OrderStatus
                    product={product}
                    approvingOrderId={approvingOrderId}
                    actionsDisabled={actionsDisabled}
                    onApprove={onApprove}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
