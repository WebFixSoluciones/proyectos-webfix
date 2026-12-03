/**
 * Helpers puros para consulta, filtrado predictivo, normalización de fechas Timestamp
 * y cálculo de resúmenes del Kardex de inventario.
 */

export const KARDEX_TYPE_META = {
  PURCHASE_RECEIPT: { label: 'Compra / Ingreso', direction: 'in', tone: 'green' },
  CUSTOMER_RETURN: { label: 'Devolución Cliente', direction: 'in', tone: 'green' },
  POSITIVE_ADJUSTMENT: { label: 'Ajuste Positivo', direction: 'in', tone: 'teal' },
  TRANSFER_IN: { label: 'Ingreso Traslado', direction: 'in', tone: 'blue' },
  SALE: { label: 'Venta / Egreso', direction: 'out', tone: 'red' },
  TRANSFER_OUT: { label: 'Salida Traslado', direction: 'out', tone: 'purple' },
  NEGATIVE_ADJUSTMENT: { label: 'Ajuste Negativo', direction: 'out', tone: 'amber' },
  SHRINKAGE: { label: 'Merma / Pérdida', direction: 'out', tone: 'orange' },
  MASSIVE_ZERO: { label: 'Cero Inventario', direction: 'out', tone: 'red' }
};

export function normalizeKardexDate(raw) {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw?.toDate === 'function') {
    const d = raw.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  if (typeof raw === 'object' && typeof raw.seconds === 'number') {
    const d = new Date(raw.seconds * 1000 + Math.floor((raw.nanoseconds || 0) / 1e6));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === 'number' || typeof raw === 'string') {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function toLocalDateKey(date) {
  const d = normalizeKardexDate(date);
  if (!d) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeKardexEntry(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object') return null;
  const dateObj = normalizeKardexDate(raw.date) || normalizeKardexDate(raw.createdAt) || new Date(0);
  const createdObj = normalizeKardexDate(raw.createdAt) || dateObj;
  const quantity = Number(raw.quantity ?? 0);
  const unitCost = Number(raw.unitCost ?? 0);
  const totalCost = raw.totalCost !== undefined ? Number(raw.totalCost) : Math.abs(quantity) * unitCost;

  return {
    ...raw,
    id: String(raw.id || fallbackId || ''),
    productId: String(raw.productId || ''),
    branchId: String(raw.branchId || 'sucursal-central-uuid'),
    type: String(raw.type || ''),
    referenceId: String(raw.referenceId || ''),
    date: dateObj,
    createdAt: createdObj,
    quantity: Number.isFinite(quantity) ? quantity : 0,
    unitCost: Number.isFinite(unitCost) ? unitCost : 0,
    totalCost: Number.isFinite(totalCost) ? totalCost : 0,
    balanceQuantity: Number.isFinite(Number(raw.balanceQuantity)) ? Number(raw.balanceQuantity) : 0,
    balanceAverageCost: Number.isFinite(Number(raw.balanceAverageCost)) ? Number(raw.balanceAverageCost) : 0
  };
}

export function formatKardexReference(referenceId) {
  const raw = String(referenceId || '').trim();
  if (!raw) return '—';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  if (decoded.startsWith('compra_')) {
    const rest = decoded.slice('compra_'.length);
    return `Compra ${rest}`;
  }
  return decoded;
}

export function matchesBranchFilter(entryBranchId, filterBranchId) {
  if (!filterBranchId || filterBranchId === 'all') return true;
  const entry = String(entryBranchId || '').trim();
  const target = String(filterBranchId || '').trim();
  if (entry === target) return true;
  // Compatibilidad con alias históricos de Bodega Central
  const centralAliases = new Set(['sucursal-central-uuid', 'bodega-bodega-central-principal', 'bodega-central']);
  if (centralAliases.has(entry) && centralAliases.has(target)) return true;
  return false;
}

/**
 * Buscador predictivo con indicio para productos físicos (por nombre, SKU o código de barras).
 */
export function matchProductsByQuery(products = [], queryText = '', limit = 12) {
  const physical = (Array.isArray(products) ? products : []).filter(
    p => p && p.id && p.type !== 'SERVICE' && p.inventoryType !== 'VIRTUAL'
  );
  const q = String(queryText || '').trim().toLowerCase();
  if (!q) return physical.slice(0, limit);

  const scored = [];
  for (const p of physical) {
    const name = String(p.name || '').toLowerCase();
    const sku = String(p.sku || '').toLowerCase();
    const barcode = String(p.codigoBarras || '').toLowerCase();

    let score = 0;
    if (sku === q || barcode === q || name === q) score = 100;
    else if (sku.startsWith(q) || name.startsWith(q) || barcode.startsWith(q)) score = 70;
    else if (name.includes(q) || sku.includes(q) || barcode.includes(q)) score = 40;
    else {
      // Coincidencia multi-palabra (ej. "cable hdmi")
      const tokens = q.split(/\s+/).filter(Boolean);
      if (tokens.length > 1 && tokens.every(t => name.includes(t) || sku.includes(t))) {
        score = 30;
      }
    }
    if (score > 0) scored.push({ product: p, score });
  }

  scored.sort((a, b) => b.score - a.score || String(a.product.name || '').localeCompare(String(b.product.name || '')));
  return scored.slice(0, limit).map(s => s.product);
}

/**
 * Filtra movimientos de Kardex en memoria por producto, texto de indicio, bodega, tipo,
 * dirección (entradas/salidas), rango de fechas y referencia.
 */
export function filterKardexEntries(entries = [], filters = {}, productMap = new Map()) {
  const {
    productId = '',
    productQuery = '',
    branchId = 'all',
    type = 'all',
    direction = 'all',
    dateFrom = '',
    dateTo = '',
    referenceQuery = ''
  } = filters || {};

  const cleanProdQ = String(productQuery || '').trim().toLowerCase();
  const cleanRefQ = String(referenceQuery || '').trim().toLowerCase();

  return (Array.isArray(entries) ? entries : []).filter((tx) => {
    if (!tx) return false;
    if (productId && tx.productId !== productId) return false;

    if (!productId && cleanProdQ) {
      const prod = productMap.get(tx.productId);
      const haystack = `${prod?.name || ''} ${prod?.sku || ''} ${prod?.codigoBarras || ''} ${tx.productId}`.toLowerCase();
      const tokens = cleanProdQ.split(/\s+/).filter(Boolean);
      if (!tokens.every(t => haystack.includes(t))) return false;
    }

    if (!matchesBranchFilter(tx.branchId, branchId)) return false;

    if (type && type !== 'all') {
      if (type === 'TRANSFERS') {
        if (!['TRANSFER_IN', 'TRANSFER_OUT'].includes(tx.type)) return false;
      } else if (type === 'ADJUSTMENTS') {
        if (!['POSITIVE_ADJUSTMENT', 'NEGATIVE_ADJUSTMENT', 'SHRINKAGE', 'MASSIVE_ZERO'].includes(tx.type)) return false;
      } else if (tx.type !== type) {
        return false;
      }
    }

    if (direction === 'entries' && !(Number(tx.quantity) > 0)) return false;
    if (direction === 'exits' && !(Number(tx.quantity) < 0)) return false;

    if (dateFrom || dateTo) {
      const key = toLocalDateKey(tx.date);
      if (!key) return false;
      if (dateFrom && key < dateFrom) return false;
      if (dateTo && key > dateTo) return false;
    }

    if (cleanRefQ) {
      const formattedRef = formatKardexReference(tx.referenceId).toLowerCase();
      const rawRef = String(tx.referenceId || '').toLowerCase();
      const prod = productMap.get(tx.productId);
      const prodText = `${prod?.name || ''} ${prod?.sku || ''}`.toLowerCase();
      if (!formattedRef.includes(cleanRefQ) && !rawRef.includes(cleanRefQ) && !prodText.includes(cleanRefQ)) {
        return false;
      }
    }

    return true;
  });
}

export function summarizeKardexEntries(entries = [], selectedProduct = null) {
  let entriesQty = 0;
  let exitsQty = 0;
  let entriesValue = 0;
  let exitsValue = 0;
  const distinctProducts = new Set();

  for (const tx of entries) {
    if (tx.productId) distinctProducts.add(tx.productId);
    const qty = Number(tx.quantity || 0);
    const val = Math.abs(Number(tx.totalCost || qty * Number(tx.unitCost || 0)));
    if (qty > 0) {
      entriesQty += qty;
      entriesValue += val;
    } else if (qty < 0) {
      exitsQty += Math.abs(qty);
      exitsValue += val;
    }
  }

  const latest = entries[0] || null;
  const currentBalanceQty = selectedProduct
    ? (latest ? latest.balanceQuantity : Number(selectedProduct.stock || 0))
    : 0;
  const currentAvgCost = selectedProduct
    ? (latest ? latest.balanceAverageCost : Number(selectedProduct.baseCost || 0))
    : 0;

  return {
    totalMovements: entries.length,
    entriesQty: Number(entriesQty.toFixed(4)),
    exitsQty: Number(exitsQty.toFixed(4)),
    netQty: Number((entriesQty - exitsQty).toFixed(4)),
    entriesValue: Number(entriesValue.toFixed(2)),
    exitsValue: Number(exitsValue.toFixed(2)),
    distinctProductsCount: distinctProducts.size,
    currentBalanceQty,
    currentAvgCost,
    currentValuation: Number((currentBalanceQty * currentAvgCost).toFixed(2))
  };
}
