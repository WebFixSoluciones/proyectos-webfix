import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X, Package, FileText, Plus } from 'lucide-react';
import { createThemedPortal } from '../ui/themePortal';
import { matchProductsByQuery } from '../../utils/kardexHelpers';

/**
 * Buscador predictivo con indicio para vincular cada línea de compra a un producto
 * del inventario (sin `<select>` largo) o marcarla como gasto sin stock.
 * Usa portal con posicionamiento fijo para nunca recortarse dentro de tablas con scroll.
 */
export default function LineProductSearchPicker({
  item,
  products = [],
  onSelectValue,
  onCreateNew
}) {
  const [queryText, setQueryText] = useState('');
  const [open, setOpen] = useState(false);
  const [dropdownRect, setDropdownRect] = useState(null);
  const inputRef = useRef(null);

  const selectedProduct = useMemo(
    () => (item?.productId ? products.find(p => p.id === item.productId) || null : null),
    [item?.productId, products]
  );

  const suggestions = useMemo(
    () => matchProductsByQuery(products, queryText, 12),
    [products, queryText]
  );

  const updatePosition = () => {
    const el = inputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 230 && rect.top > 240;
    setDropdownRect({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 280) - 8)),
      width: Math.max(rect.width, 280),
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? (window.innerHeight - rect.top + 4) : undefined
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  // Estado 1: Ya vinculado a un producto físico del inventario
  if (selectedProduct && !item?.skipInventory) {
    return (
      <div className="flex items-center justify-between gap-1.5 mt-1 px-2.5 py-1.5 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <Package size={12} className="text-[#0B996F] shrink-0" />
          <span className="font-semibold text-[#004227] truncate" title={`${selectedProduct.name} (${selectedProduct.sku || selectedProduct.id})`}>
            {selectedProduct.name}
          </span>
          {selectedProduct.sku && (
            <span className="text-[10px] font-mono text-[#004227]/80 shrink-0">· {selectedProduct.sku}</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            onSelectValue('');
            setQueryText('');
            setTimeout(() => {
              setOpen(true);
              inputRef.current?.focus();
            }, 20);
          }}
          title="Cambiar producto asignado"
          className="text-[#004227]/70 hover:text-[#004227] shrink-0 cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>
    );
  }

  // Estado 2: Marcado explícitamente como gasto sin inventario
  if (item?.skipInventory) {
    return (
      <div className="flex items-center justify-between gap-1.5 mt-1 px-2.5 py-1.5 rounded-lg bg-[#F4F4F5] border border-[#E3E3E3] text-xs">
        <div className="flex items-center gap-1.5 min-w-0 text-[#474747]">
          <FileText size={12} className="shrink-0" />
          <span className="font-semibold truncate">Sin inventario (solo gasto)</span>
        </div>
        <button
          type="button"
          onClick={() => {
            onSelectValue('');
            setQueryText('');
            setTimeout(() => {
              setOpen(true);
              inputRef.current?.focus();
            }, 20);
          }}
          title="Cambiar asignación"
          className="text-[#696969] hover:text-[#1B1B1B] shrink-0 cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>
    );
  }

  // Estado 3: Buscador predictivo por indicio
  return (
    <div className="flex items-center gap-1.5 mt-1">
      <div className="relative flex-1 min-w-[170px]">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#696969] pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={queryText}
          onChange={(e) => {
            setQueryText(e.target.value);
            if (!open) setOpen(true);
          }}
          onFocus={() => {
            setOpen(true);
            updatePosition();
          }}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && suggestions.length > 0) {
              e.preventDefault();
              onSelectValue(suggestions[0].id);
              setQueryText('');
              setOpen(false);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          aria-label={`Buscar producto de inventario para ${item?.name || 'línea'}`}
          placeholder="Buscar por nombre, SKU o barras…"
          className="w-full h-8 pl-7 pr-6 rounded-lg border border-[#F0DF8A] bg-[#FFFDF5] focus:bg-white focus:border-[#0B996F] focus:outline-hidden text-xs text-[#1B1B1B]"
        />
        {queryText && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              setQueryText('');
              inputRef.current?.focus();
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#696969] hover:text-[#1B1B1B] cursor-pointer"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {onCreateNew && (
        <button
          type="button"
          onClick={onCreateNew}
          title="Crear este producto en inventario con su costo exacto y vincularlo"
          className="h-8 px-2 rounded-lg border border-[#B3F4CB] bg-[#E8FEDF] hover:bg-[#d1fae5] text-[#004227] text-[11px] font-bold inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
        >
          <Plus size={12} />
          <span>Crear</span>
        </button>
      )}

      {open && dropdownRect && createThemedPortal(
        <div
          style={{
            position: 'fixed',
            left: `${dropdownRect.left}px`,
            width: `${dropdownRect.width}px`,
            top: dropdownRect.top !== undefined ? `${dropdownRect.top}px` : undefined,
            bottom: dropdownRect.bottom !== undefined ? `${dropdownRect.bottom}px` : undefined,
            zIndex: 360
          }}
          className="bg-white border border-[#E3E3E3] rounded-xl shadow-xl overflow-hidden text-xs"
        >
          <div className="max-h-60 overflow-y-auto divide-y divide-[#EFEFEF]">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelectValue('__SKIP_INVENTORY__');
                setQueryText('');
                setOpen(false);
              }}
              className="w-full text-left px-3 py-2 bg-[#FAFAFA] hover:bg-[#F4F4F5] text-[#474747] font-semibold flex items-center gap-2 cursor-pointer"
            >
              <FileText size={13} className="text-[#696969] shrink-0" />
              <span>Sin inventario (solo gasto / no suma stock)</span>
            </button>

            {suggestions.length === 0 ? (
              <div className="px-3 py-3 text-[#696969] flex items-center justify-between gap-2">
                <span>Sin coincidencias para "{queryText}".</span>
                {onCreateNew && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setOpen(false);
                      onCreateNew();
                    }}
                    className="text-[#0B996F] font-bold hover:underline shrink-0 cursor-pointer"
                  >
                    + Crear nuevo
                  </button>
                )}
              </div>
            ) : (
              suggestions.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelectValue(p.id);
                    setQueryText('');
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-[#F0FDF4] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#1B1B1B] truncate">{p.name}</div>
                    <div className="text-[10px] font-mono text-[#696969] truncate">
                      SKU: {p.sku || 'S/N'}{p.codigoBarras ? ` · ${p.codigoBarras}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[11px] font-mono font-bold text-[#004227]">{Number(p.stock || 0)} u.</div>
                    <div className="text-[10px] font-mono text-[#696969]">${Number(p.baseCost ?? p.cost ?? 0).toFixed(2)}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
