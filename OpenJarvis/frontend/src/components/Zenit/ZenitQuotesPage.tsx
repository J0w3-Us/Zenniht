import { useEffect, useState } from 'react';
import { Calculator, FileDown, FileText, History, Plus, Trash2, X } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import type { ZenitProduct } from '../../lib/zenit-api';
import { createZenitQuote, downloadQuotePdf, getZenitQuotes, type ZenitQuote } from '../../lib/zenit-planning';
import './ZenitPlanning.css';

const money = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);
const message = (e: unknown) => (e instanceof Error ? e.message : 'No se pudo completar la cotización.');

export function ZenitQuotesPage({ products, onSaved }: { products: ZenitProduct[]; onSaved?: (quote: ZenitQuote) => void }) {
  const [history, setHistory] = useState<ZenitQuote[]>([]);
  const [quote, setQuote] = useState<ZenitQuote | null>(null);
  const [mode, setMode] = useState<'reabasto' | 'seleccion'>('reabasto');
  const [rows, setRows] = useState([{ producto: '', cantidad: '1' }]);
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const refreshHistory = () => {
      void getZenitQuotes()
        .then((data) => {
          if (active) setHistory(data);
        })
        .catch((e: unknown) => {
          if (active) setError(message(e));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    refreshHistory();
    window.addEventListener('focus', refreshHistory);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshHistory);
    };
  }, []);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const amount = budget.trim() ? Number(budget) : undefined;
      if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
        throw new Error('Indica un presupuesto válido o deja el campo vacío.');
      }
      const result = await createZenitQuote(mode === 'seleccion' ? rows : undefined, amount);
      setQuote(result);
      if (result.id) {
        setHistory((current) => [result, ...current.filter((q) => q.id !== result.id)].slice(0, 30));
        onSaved?.(result);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!quote) return;
    downloadQuotePdf(quote);
  };

  return (
    <section className="flex flex-col gap-5" aria-labelledby="zenit-quotes-title">
      <h2 id="zenit-quotes-title" className="sr-only">
        Cotizaciones
      </h2>

      {/* 1. Formulario de Nueva cotización arriba */}
      <Card className="border-border/80 bg-card/75 shadow-sm" aria-label="Preparar cotización" aria-busy={busy}>
        <CardHeader className="border-b border-border/60">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Calculator size={17} className="text-primary" />
            Nueva cotización
          </CardTitle>
          <CardDescription>
            Cotiza necesidades de reabasto o medicamentos específicos. También puedes pedírselo directamente al agente en el chat.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={mode === 'reabasto' ? 'default' : 'outline'}
              aria-pressed={mode === 'reabasto'}
              disabled={busy}
              onClick={() => setMode('reabasto')}
            >
              Reabasto sugerido
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === 'seleccion' ? 'default' : 'outline'}
              aria-pressed={mode === 'seleccion'}
              disabled={busy}
              onClick={() => setMode('seleccion')}
            >
              Medicamentos específicos
            </Button>
          </div>

          {mode === 'reabasto' ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Usa cantidades calculadas con existencias actuales y consumo histórico para cubrir diez días. No requiere una alerta TFT activa para cotizar.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {rows.map((row, i) => (
                <div key={i} className="zenit-quote-fields">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`zenit-quote-prod-${i}`} className="text-xs text-muted-foreground">
                      Medicamento {i + 1}
                    </Label>
                    <select
                      id={`zenit-quote-prod-${i}`}
                      className="zenit-native-select"
                      disabled={busy}
                      value={row.producto}
                      onChange={(e) => setRows(rows.map((r, n) => (n === i ? { ...r, producto: e.target.value } : r)))}
                    >
                      <option value="">Selecciona un medicamento</option>
                      {products.map((p) => (
                        <option key={p.producto} value={p.producto}>
                          {p.producto}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`zenit-quote-qty-${i}`} className="text-xs text-muted-foreground">
                      Cantidad
                    </Label>
                    <Input
                      id={`zenit-quote-qty-${i}`}
                      type="number"
                      disabled={busy}
                      min={1}
                      max={1000000}
                      step={1}
                      value={row.cantidad}
                      onChange={(e) => setRows(rows.map((r, n) => (n === i ? { ...r, cantidad: e.target.value } : r)))}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Quitar medicamento ${i + 1}`}
                    disabled={busy || rows.length === 1}
                    onClick={() => setRows(rows.filter((_, n) => n !== i))}
                  >
                    <Trash2 size={15} />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy || rows.length >= 200}
                  onClick={() => setRows([...rows, { producto: '', cantidad: '1' }])}
                >
                  <Plus size={14} />
                  Agregar medicamento
                </Button>
              </div>
            </div>
          )}

          <div className="grid max-w-xs gap-1.5">
            <Label htmlFor="zenit-quote-budget" className="text-xs text-muted-foreground">
              Presupuesto máximo en MXN (opcional)
            </Label>
            <Input
              id="zenit-quote-budget"
              disabled={busy}
              type="number"
              min={0}
              step="0.01"
              value={budget}
              placeholder="Sin límite"
              onChange={(e) => setBudget(e.target.value)}
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg border border-destructive/35 bg-destructive/12 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </CardContent>

        <CardFooter className="justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            Estimación local en pesos mexicanos (MXN)
          </span>
          <Button type="button" disabled={busy || products.length === 0} onClick={() => void create()}>
            <FileText size={15} />
            {busy ? 'Calculando…' : 'Guardar y enviar a Sugerencias'}
          </Button>
        </CardFooter>
      </Card>

      {/* 2. Selector de Cotizaciones guardadas encima del detalle abierto */}
      <Card size="sm" className="border-border/80 bg-card/75 shadow-xs" aria-label="Historial de cotizaciones">
        <CardHeader className="border-b border-border/60">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <History size={15} className="text-primary" />
            Historial compartido de cotizaciones
          </CardTitle>
          <CardDescription className="text-xs">
            Incluye las cotizaciones del formulario y del chat. Todas usan la misma secuencia de folios.
          </CardDescription>
          {history.length > 0 && (
            <CardAction>
              <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                {history.length} recientes
              </Badge>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {loading ? (
            <p role="status" className="text-xs text-muted-foreground">
              Cargando cotizaciones…
            </p>
          ) : history.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Aún no hay cotizaciones guardadas.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {history.map((q) => {
                const isSelected = quote?.id !== undefined ? quote.id === q.id : quote?.folio === q.folio;
                return (
                  <Button
                    key={q.id ?? q.folio}
                    type="button"
                    variant={isSelected ? 'default' : 'outline'}
                    size="sm"
                    aria-pressed={isSelected}
                    className="font-mono text-xs tabular-nums"
                    onClick={() => setQuote(q)}
                  >
                    {q.folio} · {money(q.resumen.total_mxn)} · {q.estado === 'aprobada' ? 'Aceptada' : q.estado === 'rechazada' ? 'Rechazada' : 'Pendiente'}
                  </Button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Detalle de la cotización seleccionada debajo de las cotizaciones guardadas */}
      {quote && (
        <Card className="border-border/80 bg-card/75 shadow-sm" aria-label="Detalle de cotización">
          <CardHeader className="border-b border-border/60">
            <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
              <span>{quote.folio ?? 'Sin necesidades de reabasto calculables'}</span>
              <Badge variant="outline" className="border-primary/35 text-[11px] text-primary">
                {quote.estado === 'aprobada' ? 'Aceptada' : quote.estado === 'rechazada' ? 'Rechazada' : 'Pendiente de revisión'}
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs">{quote.nota}</CardDescription>
            <CardAction className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={download}>
                <FileDown size={14} />
                Descargar PDF
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Cerrar detalle de cotización"
                title="Ocultar detalle"
                onClick={() => setQuote(null)}
              >
                <X size={15} />
              </Button>
            </CardAction>
          </CardHeader>

          <CardContent className="flex flex-col gap-3.5">
            {(quote.resumen.precios_demostracion || quote.resumen.iva_por_confirmar) && (
              <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                {quote.resumen.precios_demostracion && (
                  <p className="m-0">Los precios de demostración no constituyen una oferta formal de proveedor.</p>
                )}
                {quote.resumen.iva_por_confirmar && (
                  <p className="m-0">Hay partidas con IVA pendiente de confirmar; el total es provisional.</p>
                )}
              </div>
            )}

            <div className="overflow-hidden rounded-xl border border-border/80">
              <Table className="min-w-[720px]">
                <TableHeader className="bg-muted/45">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="px-4 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Medicamento
                    </TableHead>
                    <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Cantidad
                    </TableHead>
                    <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Precio unitario
                    </TableHead>
                    <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      IVA
                    </TableHead>
                    <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Total
                    </TableHead>
                    <TableHead className="px-4 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Proveedor / estado
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...quote.financiadas, ...quote.no_financiadas].map((line) => (
                    <TableRow
                      key={line.producto}
                      className={line.motivo_exclusion ? 'opacity-65 hover:bg-muted/25' : 'hover:bg-muted/35'}
                    >
                      <th scope="row" className="px-4 py-2.5 text-left font-medium text-foreground">
                        {line.producto}
                      </th>
                      <TableCell className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">
                        {line.cantidad}
                      </TableCell>
                      <TableCell className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">
                        {line.precio_unitario_mxn == null ? 'Sin precio' : money(line.precio_unitario_mxn)}
                      </TableCell>
                      <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
                        {line.banderas.includes('iva_por_definir') ? 'Por confirmar' : `${line.tasa_iva_pct}%`}
                      </TableCell>
                      <TableCell className="px-4 py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                        {line.precio_unitario_mxn == null ? 'Sin importe' : money(line.total_mxn)}
                      </TableCell>
                      <TableCell className="px-4 py-2.5 text-xs">
                        <div className="text-foreground">{line.proveedor ?? 'Sin proveedor asignado'}</div>
                        <small className={line.motivo_exclusion ? 'text-destructive' : 'text-muted-foreground'}>
                          {line.motivo_exclusion ?? 'Incluida en el total'}
                        </small>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {quote.no_financiadas.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {quote.no_financiadas.length} partidas excluidas por presupuesto o falta de precio. Revisa los motivos en la tabla.
              </p>
            )}
          </CardContent>

          <CardFooter className="flex-wrap justify-end gap-6 font-mono text-xs tabular-nums">
            <span className="text-muted-foreground">Subtotal: {money(quote.resumen.subtotal_mxn)}</span>
            <span className="text-muted-foreground">IVA: {money(quote.resumen.iva_mxn)}</span>
            <strong className="text-sm font-semibold text-primary">
              Total incluido: {money(quote.resumen.total_mxn)} MXN
            </strong>
          </CardFooter>
        </Card>
      )}
    </section>
  );
}
