import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import type { ZenitState } from '../../lib/zenit-api';
import { normalizeProductSearch } from './zenit-product-filters';
import { hasValidZenitInventory } from '../../lib/zenit-api';

interface ZenitProductSearchProps {
  state: ZenitState | null;
  hasValidDataset: boolean;
  onProductSelect: (productName: string | null) => void;
}

export function ZenitProductSearch({
  state,
  hasValidDataset,
  onProductSelect,
}: ZenitProductSearchProps) {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const normalizedQuery = normalizeProductSearch(query.trim());
    if (!normalizedQuery || !state || !hasValidZenitInventory(state)) {
      return [];
    }
    return state.productos
      .filter((product) => normalizeProductSearch(product.producto).includes(normalizedQuery))
      .slice(0, 6);
  }, [query, state]);

  return (
    <div className="zenit-assistant-search">
      <label htmlFor="zenit-assistant-product" className="sr-only">
        Consultar un producto
      </label>
      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          size={15}
          className="pointer-events-none absolute left-3 text-muted-foreground"
        />
        <Input
          id="zenit-assistant-product"
          type="search"
          className="pl-9"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            onProductSelect(null);
          }}
          placeholder="Buscar medicamento…"
          disabled={!hasValidDataset}
        />
      </div>
      {query.trim() && (
        <div className="zenit-assistant-matches" role="listbox" aria-label="Productos encontrados">
          {matches.length ? matches.map((product) => (
            <button
              key={product.producto}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => {
                onProductSelect(product.producto);
                setQuery('');
              }}
            >
              <span className="font-medium text-foreground">{product.producto}</span>
              <Badge variant="secondary" className="text-[11px]">
                {product.cuadrante_kraljic}
              </Badge>
            </button>
          )) : (
            <p role="status">
              {hasValidDataset
                ? 'No se encontró en el catálogo.'
                : 'Carga o registra productos para habilitar la búsqueda.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
