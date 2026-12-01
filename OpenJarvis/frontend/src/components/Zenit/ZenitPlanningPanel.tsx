import { useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import type { ZenitAnalysis } from '../../lib/zenit-planning';
import { paginateItems, ZenitPagination } from './ZenitPagination';
import './ZenitPlanning.css';

export function ZenitPlanningPanel({ analysis, busy, onRefresh }: {
  analysis: ZenitAnalysis;
  busy: boolean;
  onRefresh: () => void;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
  const rows = analysis.productos.filter((p) => normal(p.producto).includes(normal(search)));
  const paginated = paginateItems(rows, page);
  const low = analysis.productos.filter((p) => ['agotado', 'critico', 'bajo'].includes(p.nivel)).length;

  return (
    <Card className="border-border/80 bg-card/75 shadow-sm" aria-labelledby="zenit-coverage-title">
      <CardHeader className="border-b border-border/60">
        <CardTitle id="zenit-coverage-title" className="text-base font-semibold">
          Cobertura y necesidades de compra
        </CardTitle>
        <CardDescription className="text-xs">
          {low} productos con stock agotado o cobertura baja · {analysis.sin_historial} sin historial suficiente. {analysis.nota}
        </CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" disabled={busy} onClick={onRefresh}>
            <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
            {busy ? 'Actualizando…' : 'Actualizar sugerencias'}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3.5">
        {analysis.productos.some((p) => p.historial_anterior_al_stock) && (
          <div role="note" className="rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
            Hay entradas posteriores al historial de ventas. La estimación supone que el consumo histórico se mantiene.
          </div>
        )}

        <div className="max-w-xs">
          <label htmlFor="zenit-coverage-search" className="sr-only">
            Buscar medicamento en el análisis
          </label>
          <div className="relative flex items-center">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 text-muted-foreground" />
            <Input
              id="zenit-coverage-search"
              className="pl-9"
              placeholder="Filtrar medicamento en análisis…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-border/80">
          <Table className="min-w-[740px]">
            <TableCaption className="sr-only">
              Escenario de cobertura con existencias actuales, independiente de la probabilidad TFT
            </TableCaption>
            <TableHeader className="bg-muted/45">
              <TableRow className="hover:bg-transparent">
                <TableHead className="px-4 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Medicamento
                </TableHead>
                <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Existencia
                </TableHead>
                <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Consumo diario
                </TableHead>
                <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Cobertura
                </TableHead>
                <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Stock en 7 días
                </TableHead>
                <TableHead className="px-4 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Compra sugerida
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginated.items.map((p) => (
                <TableRow key={p.producto} className="hover:bg-muted/35">
                  <th scope="row" className="px-4 py-2.5 text-left font-medium text-foreground">
                    <div>{p.producto}</div>
                    <small className="text-[11px] font-normal text-muted-foreground">
                      Ventas hasta {p.fecha_ultima_venta ?? 'sin historial'}
                    </small>
                  </th>
                  <TableCell className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">
                    {p.existencia}
                  </TableCell>
                  <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
                    {p.demanda_diaria?.toFixed(2) ?? 'Sin datos'}
                  </TableCell>
                  <TableCell className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">
                    {p.dias_cobertura == null ? (
                      <span className="font-sans text-muted-foreground">Sin datos</span>
                    ) : (
                      <span>{p.dias_cobertura.toFixed(1)} días</span>
                    )}
                  </TableCell>
                  <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
                    {p.existencia_estimada_7d?.toFixed(1) ?? 'Sin datos'}
                  </TableCell>
                  <TableCell className="px-4 py-2.5 text-right">
                    {p.cantidad_sugerida == null ? (
                      <span className="text-xs text-muted-foreground">Por definir</span>
                    ) : (
                      <Badge variant="secondary" className="font-mono tabular-nums">
                        {p.cantidad_sugerida} unidades
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {rows.length === 0 && (
          <p className="text-xs text-muted-foreground">No se encontraron medicamentos con ese nombre.</p>
        )}
        <ZenitPagination
          label="análisis de cobertura"
          page={paginated.page}
          totalItems={rows.length}
          onPageChange={setPage}
        />
      </CardContent>
    </Card>
  );
}
