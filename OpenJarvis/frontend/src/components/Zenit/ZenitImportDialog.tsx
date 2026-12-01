import { useRef, useState } from 'react';
import { Check, LoaderCircle, PackagePlus, Plus, Trash2 } from 'lucide-react';
import { showInventoryAlert } from '../../lib/zenit-alerts';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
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
import {
  registerZenitImport,
  type ZenitImportDraft,
  type ZenitImportRow,
  type ZenitProduct,
  type ZenitState,
} from '../../lib/zenit-api';
import './ZenitImportDialog.css';

const emptyRow = (): ZenitImportRow => ({
  producto: '',
  cantidad: '',
  precio: '',
  presentacion: '',
  refrigeracion: '',
});

export function ZenitImportDialog({
  initialDraft,
  onClose,
  onApplied,
  mode = 'crear',
  products = [],
}: {
  mode?: 'crear' | 'sumar';
  products?: ZenitProduct[];
  initialDraft?: ZenitImportDraft;
  onClose: () => void;
  onApplied: (state: ZenitState, summary: string) => void;
}) {
  const addingStock = mode === 'sumar';
  const [rows, setRows] = useState<ZenitImportRow[]>(initialDraft?.filas ?? [emptyRow()]);
  const [draft, setDraft] = useState<ZenitImportDraft | null>(initialDraft?.referencia ? initialDraft : null);
  const [openedAt] = useState(() => new Date());
  const [reference] = useState(
    () =>
      initialDraft?.referencia
      || openedAt.toLocaleString('es-MX', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
  );
  const [user, setUser] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  const adopt = (value: ZenitImportDraft) => {
    setRows(value.filas);
    setDraft(value);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'No se pudo completar el registro.';
      setError(message);
      await showInventoryAlert(false, message, dialogRef.current ?? undefined);
    } finally {
      setBusy(false);
    }
  };

  const edit = (index: number, field: keyof ZenitImportRow, value: string) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [field]: value, errores: [] } : row)));
    setDraft(null);
  };

  const apply = () =>
    run(async () => {
      const response = await registerZenitImport(rows, reference, user, adopt, mode);
      const r = response.resultado;
      const summary = `${r.ya_aplicado ? 'Este lote ya estaba registrado.' : 'Lote registrado.'} ${r.creados} productos nuevos, ${r.actualizados} actualizados y ${r.unidades_agregadas} unidades agregadas.`;
      onApplied(response.estado, summary);
      onClose();
      window.setTimeout(() => void showInventoryAlert(true, summary, undefined, r.ya_aplicado), 0);
    });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        ref={dialogRef}
        className="zenit-import-dialog dark sm:max-w-[1060px]"
        style={{ width: 'calc(100vw - 2rem)', maxHeight: '90dvh', overflowY: 'auto' }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
            <PackagePlus size={18} className="text-primary" />
            {addingStock ? 'Sumar existencias' : 'Registrar medicamentos nuevos'}
          </DialogTitle>
          <DialogDescription>
            {addingStock
              ? 'Selecciona medicamentos del catálogo e indica cuántas unidades recibiste. Solo se actualizan cantidades; se conservan precios y atributos.'
              : 'Completa una fila por medicamento nuevo con precio de compra en MXN, presentación y refrigeración (hasta 200 productos por lote). No se convierten cajas a tabletas.'}
          </DialogDescription>
        </DialogHeader>

        <div className="zenit-import-meta">
          <div className="grid gap-1.5">
            <Label htmlFor="zenit-import-date" className="text-xs text-muted-foreground">
              Fecha del registro
            </Label>
            <Input
              id="zenit-import-date"
              value={openedAt.toLocaleDateString('es-MX', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              })}
              disabled
              tabIndex={-1}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="zenit-import-user" className="text-xs text-muted-foreground">
              Responsable del registro
            </Label>
            <Input
              id="zenit-import-user"
              value={user}
              maxLength={100}
              disabled={busy}
              placeholder="Nombre del empleado responsable"
              onChange={(e) => setUser(e.target.value)}
            />
          </div>
        </div>

        {draft?.aplicado && (
          <div role="status" className="rounded-lg border border-primary/35 bg-primary/10 px-3.5 py-2.5 text-xs text-primary">
            Esta entrega ya fue registrada. No se volverán a sumar sus cantidades. Abre un formulario nuevo para otra entrega.
          </div>
        )}
        {error && (
          <p className="rounded-lg border border-destructive/35 bg-destructive/12 px-3.5 py-2.5 text-xs text-destructive" role="alert">
            {error}
          </p>
        )}

        <div className="overflow-hidden rounded-xl border border-border/80">
          <Table className="min-w-[820px]">
            <TableHeader className="bg-muted/45">
              <TableRow className="hover:bg-transparent">
                <TableHead className="min-w-[230px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Producto
                </TableHead>
                <TableHead className="w-[120px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {addingStock ? 'Cantidad a sumar' : 'Cantidad inicial'}
                </TableHead>
                {addingStock ? (
                  <>
                    <TableHead className="w-[130px] px-3 py-2.5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Existencia actual
                    </TableHead>
                    <TableHead className="w-[140px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Presentación
                    </TableHead>
                  </>
                ) : (
                  <>
                    <TableHead className="w-[130px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Precio MXN
                    </TableHead>
                    <TableHead className="w-[150px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Presentación
                    </TableHead>
                    <TableHead className="w-[130px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Refrigeración
                    </TableHead>
                  </>
                )}
                <TableHead className="min-w-[160px] px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Validación
                </TableHead>
                <TableHead className="w-12 px-2 py-2.5">
                  <span className="sr-only">Quitar</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => {
                const matched = products.find((p) => p.producto === row.producto);
                return (
                  <TableRow key={index} className="align-top hover:bg-muted/25">
                    <TableCell className="p-2.5">
                      {addingStock ? (
                        <select
                          aria-label={`Producto fila ${index + 1}`}
                          className="zenit-native-select"
                          disabled={busy}
                          value={row.producto}
                          onChange={(e) => edit(index, 'producto', e.target.value)}
                        >
                          <option value="">Selecciona un medicamento</option>
                          {products.map((p) => (
                            <option key={p.producto} value={p.producto}>
                              {p.producto}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          aria-label={`Producto fila ${index + 1}`}
                          disabled={busy}
                          placeholder="Ej. Paracetamol 500 mg"
                          value={row.producto}
                          maxLength={140}
                          onChange={(e) => edit(index, 'producto', e.target.value)}
                        />
                      )}
                    </TableCell>
                    <TableCell className="p-2.5">
                      <Input
                        aria-label={`Cantidad fila ${index + 1}`}
                        disabled={busy}
                        type="number"
                        min={1}
                        max={1000000}
                        step={1}
                        placeholder="0"
                        value={row.cantidad}
                        onChange={(e) => edit(index, 'cantidad', e.target.value)}
                      />
                    </TableCell>
                    {addingStock ? (
                      <>
                        <TableCell className="p-2.5 pt-4 text-right font-mono text-xs tabular-nums">
                          {matched?.existencia ?? '—'}
                        </TableCell>
                        <TableCell className="p-2.5 pt-4 text-xs text-muted-foreground">
                          {matched?.presentacion || (row.producto ? 'Unidad de inventario' : '—')}
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="p-2.5">
                          <Input
                            aria-label={`Precio fila ${index + 1}`}
                            disabled={busy}
                            inputMode="decimal"
                            value={row.precio}
                            placeholder="0.00"
                            onChange={(e) => edit(index, 'precio', e.target.value)}
                          />
                        </TableCell>
                        <TableCell className="p-2.5">
                          <Input
                            aria-label={`Presentación fila ${index + 1}`}
                            disabled={busy}
                            value={row.presentacion}
                            placeholder="Caja, frasco…"
                            onChange={(e) => edit(index, 'presentacion', e.target.value)}
                          />
                        </TableCell>
                        <TableCell className="p-2.5">
                          <select
                            aria-label={`Refrigeración fila ${index + 1}`}
                            className="zenit-native-select"
                            disabled={busy}
                            value={row.refrigeracion}
                            onChange={(e) => edit(index, 'refrigeracion', e.target.value)}
                          >
                            <option value="">Seleccionar</option>
                            <option value="si">Sí</option>
                            <option value="no">No</option>
                          </select>
                        </TableCell>
                      </>
                    )}
                    <TableCell className="p-2.5 pt-3.5 text-xs whitespace-normal">
                      {row.errores?.length ? (
                        <ul className="m-0 list-disc space-y-0.5 pl-4 text-destructive">
                          {row.errores.map((msg) => (
                            <li key={msg}>{msg}</li>
                          ))}
                        </ul>
                      ) : draft ? (
                        <Badge variant="outline" className="border-primary/35 text-primary">
                          {row.accion === 'crear' ? 'Nuevo producto' : `Sumar a ${row.existencia_anterior ?? 0}`}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">Se valida al guardar</span>
                      )}
                    </TableCell>
                    <TableCell className="p-2.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Quitar fila ${index + 1}`}
                        disabled={busy || rows.length === 1}
                        onClick={() => {
                          setRows(rows.filter((_, i) => i !== index));
                          setDraft(null);
                        }}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <DialogFooter className="mt-1 items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || rows.length >= 200}
              onClick={() => {
                setRows([...rows, emptyRow()]);
                setDraft(null);
              }}
            >
              <Plus size={14} />
              Agregar fila
            </Button>
            <Badge variant="secondary" className="font-mono tabular-nums">
              {rows.length} {rows.length === 1 ? 'fila' : 'filas'}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={busy || draft?.aplicado || !user.trim() || (addingStock && products.length === 0)}
              onClick={() => void apply()}
            >
              {busy ? (
                <>
                  <LoaderCircle size={15} className="animate-spin" />
                  Procesando…
                </>
              ) : (
                <>
                  <Check size={15} />
                  {addingStock ? 'Sumar existencias' : `Registrar ${rows.length} ${rows.length === 1 ? 'producto' : 'productos'}`}
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
