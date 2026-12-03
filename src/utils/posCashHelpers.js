/**
 * Utilidades puras de dominio para el Punto de Venta (POS):
 * - Búsqueda y filtrado inteligente de catálogo (multipalabra, sin tildes, SKU, código de barras)
 * - Movimientos de efectivo en caja (entradas / salidas)
 * - Arqueo, conteo de denominaciones USD y cierre de caja
 */

import { isSellable } from '../services/productModel.js';

export const USD_DENOMINATIONS = [
  { key: 'b100', label: '$100', value: 100, kind: 'billete' },
  { key: 'b50', label: '$50', value: 50, kind: 'billete' },
  { key: 'b20', label: '$20', value: 20, kind: 'billete' },
  { key: 'b10', label: '$10', value: 10, kind: 'billete' },
  { key: 'b5', label: '$5', value: 5, kind: 'billete' },
  { key: 'b1', label: '$1', value: 1, kind: 'billete' },
  { key: 'm50', label: '$0.50', value: 0.5, kind: 'moneda' },
  { key: 'm25', label: '$0.25', value: 0.25, kind: 'moneda' },
  { key: 'm10', label: '$0.10', value: 0.1, kind: 'moneda' },
  { key: 'm05', label: '$0.05', value: 0.05, kind: 'moneda' },
  { key: 'm01', label: '$0.01', value: 0.01, kind: 'moneda' },
];

export const CASH_MOVEMENT_CATEGORIES = {
  ingreso: [
    'Refuerzo de cambio / sueltos',
    'Ingreso de caja chica',
    'Cobro manual en efectivo',
    'Otro ingreso',
  ],
  egreso: [
    'Retiro parcial a bóveda / banco',
    'Gasto menor de caja',
    'Pago a proveedor en efectivo',
    'Transporte / mensajería',
    'Devolución a cliente',
    'Otro retiro',
  ],
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Fusiona productos recibidos por prop y snapshot en vivo del POS,
 * dando prioridad a los documentos en vivo y evitando ocultar productos activos
 * cuando existen registros históricos inactivos con el mismo SKU.
 */
export function mergeCatalogProducts(propProducts = [], liveProducts = []) {
  const byId = new Map();
  for (const p of propProducts || []) {
    if (p?.id) byId.set(p.id, p);
  }
  for (const p of liveProducts || []) {
    if (p?.id) byId.set(p.id, p);
  }

  const all = Array.from(byId.values());
  // Ordenar: activos y visibles primero, luego más recientemente actualizados
  all.sort((a, b) => {
    const aActive = isSellable(a) ? 1 : 0;
    const bActive = isSellable(b) ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;
    const aTime = a?.updatedAt?.toMillis?.() ?? new Date(a?.updatedAt || 0).getTime() ?? 0;
    const bTime = b?.updatedAt?.toMillis?.() ?? new Date(b?.updatedAt || 0).getTime() ?? 0;
    return bTime - aTime;
  });

  return all;
}

/**
 * Filtra el catálogo para el POS con búsqueda predictiva multipalabra,
 * insensible a mayúsculas y tildes, sobre nombre, SKU, código de barras, marca y categoría.
 */
export function filterPosProducts(
  products = [],
  {
    searchTerm = '',
    filterBrand = 'all',
    filterCategory = 'all',
    filterWarehouse = 'all',
    filterStock = 'all',
  } = {}
) {
  const normalizedQuery = normalizeSearchText(searchTerm);
  const tokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  return (products || []).filter((p) => {
    if (!isSellable(p)) return false;

    if (tokens.length > 0) {
      const haystack = normalizeSearchText(
        [
          p.name,
          p.sku,
          p.code,
          p.codigoBarras,
          p.marca,
          p.categoria,
          p.description,
        ]
          .filter(Boolean)
          .join(' ')
      );
      const matchesAllTokens = tokens.every((tok) => haystack.includes(tok));
      if (!matchesAllTokens) return false;
    }

    if (filterBrand !== 'all' && p.marca !== filterBrand) return false;
    if (filterCategory !== 'all' && p.categoria !== filterCategory) return false;
    if (filterWarehouse !== 'all' && p.bodega !== filterWarehouse) return false;
    if (filterStock === 'instock' && p.type === 'producto' && p.inventoryType !== 'VIRTUAL' && Number(p.stock || 0) <= 0) {
      return false;
    }

    return true;
  });
}

/**
 * Normaliza un movimiento de efectivo de caja (entrada o salida).
 */
export function normalizeCashMovement(raw = {}) {
  const type = raw.type === 'egreso' || raw.type === 'salida' ? 'egreso' : 'ingreso';
  const amount = round2(Math.abs(Number(raw.amount) || 0));
  return {
    id: raw.id || `cmov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sessionId: String(raw.sessionId || ''),
    type,
    amount,
    category: String(raw.category || (type === 'ingreso' ? 'Refuerzo de cambio / sueltos' : 'Gasto menor de caja')).trim(),
    reason: String(raw.reason || '').trim(),
    reference: String(raw.reference || '').trim(),
    createdBy: String(raw.createdBy || 'Cajero').trim(),
    createdAt: raw.createdAt || new Date().toISOString(),
    status: raw.status === 'anulado' ? 'anulado' : 'activo',
  };
}

/**
 * Suma el conteo físico de billetes y monedas USD.
 */
export function computeDenominationTotal(counts = {}) {
  const total = USD_DENOMINATIONS.reduce((sum, d) => {
    const qty = Math.max(0, Math.floor(Number(counts?.[d.key]) || 0));
    return sum + qty * d.value;
  }, 0);
  return round2(total);
}

/**
 * Determina si una transacción de venta del POS debe contabilizarse en el arqueo de caja.
 * Incluye facturas autorizadas y notas de venta emitidas; excluye egresos, borradores,
 * cotizaciones, anuladas y facturas pendientes/rechazadas.
 */
export function isCountableCashSale(tx) {
  if (!tx) return false;
  if (tx.type === 'egreso') return false;
  if (tx.isDraft || tx.status === 'borrador' || tx.status === 'anulado') return false;

  const docType = String(tx.documentType || '').toLowerCase().trim();
  if (docType === 'cotizacion' || docType === 'preventa') return false;

  const sriStatus = String(tx.sriStatus || '').toLowerCase().trim();
  if (sriStatus === 'anulado' || sriStatus === 'rechazado' || sriStatus === 'devuelta') return false;

  // Facturas electrónicas deben estar autorizadas; notas de venta no requieren autorización SRI
  if (docType === 'nota_venta') {
    return sriStatus !== 'borrador';
  }
  return sriStatus === 'autorizado';
}

/**
 * Calcula el arqueo completo de la sesión de caja integrando:
 * - Fondo inicial
 * - Ventas válidas de la sesión separadas por método de pago
 * - Entradas y salidas manuales de efectivo
 * - Conteo físico ingresado y diferencias (cuadrado / sobrante / faltante)
 */
export function computeCashRegisterArqueo({
  session = null,
  transactions = [],
  movements = [],
  counted = null,
} = {}) {
  const initialAmount = round2(Number(session?.initialAmount || 0));

  const salesByMethod = {
    efectivo: 0,
    tarjeta: 0,
    transferencia: 0,
    cruce_cuentas: 0,
  };
  let validSalesCount = 0;

  for (const tx of transactions || []) {
    if (!isCountableCashSale(tx)) continue;
    validSalesCount += 1;

    if (tx.paymentsBreakdown && typeof tx.paymentsBreakdown === 'object') {
      for (const method of Object.keys(salesByMethod)) {
        salesByMethod[method] = round2(salesByMethod[method] + (Number(tx.paymentsBreakdown[method]) || 0));
      }
    } else {
      const method = Object.prototype.hasOwnProperty.call(salesByMethod, tx.paymentMethod)
        ? tx.paymentMethod
        : 'efectivo';
      salesByMethod[method] = round2(salesByMethod[method] + (Number(tx.total) || 0));
    }
  }

  let cashEntries = 0;
  let cashWithdrawals = 0;
  let entriesCount = 0;
  let withdrawalsCount = 0;

  for (const rawMov of movements || []) {
    const mov = normalizeCashMovement(rawMov);
    if (mov.status === 'anulado' || mov.amount <= 0) continue;
    if (mov.type === 'ingreso') {
      cashEntries = round2(cashEntries + mov.amount);
      entriesCount += 1;
    } else {
      cashWithdrawals = round2(cashWithdrawals + mov.amount);
      withdrawalsCount += 1;
    }
  }

  const expectedCash = round2(initialAmount + salesByMethod.efectivo + cashEntries - cashWithdrawals);
  const expectedTotals = {
    efectivo: expectedCash,
    tarjeta: salesByMethod.tarjeta,
    transferencia: salesByMethod.transferencia,
    cruce_cuentas: salesByMethod.cruce_cuentas,
  };
  const expectedGrandTotal = round2(
    expectedTotals.efectivo +
    expectedTotals.tarjeta +
    expectedTotals.transferencia +
    expectedTotals.cruce_cuentas
  );

  const realTotals = {
    efectivo: counted ? round2(Number(counted.efectivoReal ?? counted.efectivo ?? 0)) : expectedTotals.efectivo,
    tarjeta: counted ? round2(Number(counted.tarjetaReal ?? counted.tarjeta ?? 0)) : expectedTotals.tarjeta,
    transferencia: counted ? round2(Number(counted.transferenciaReal ?? counted.transferencia ?? 0)) : expectedTotals.transferencia,
    cruce_cuentas: counted ? round2(Number(counted.cruceReal ?? counted.cruce_cuentas ?? 0)) : expectedTotals.cruce_cuentas,
  };

  const differences = {
    efectivo: round2(realTotals.efectivo - expectedTotals.efectivo),
    tarjeta: round2(realTotals.tarjeta - expectedTotals.tarjeta),
    transferencia: round2(realTotals.transferencia - expectedTotals.transferencia),
    cruce_cuentas: round2(realTotals.cruce_cuentas - expectedTotals.cruce_cuentas),
  };
  differences.total = round2(
    differences.efectivo + differences.tarjeta + differences.transferencia + differences.cruce_cuentas
  );

  const status = Math.abs(differences.total) < 0.005
    ? 'cuadrado'
    : differences.total > 0
      ? 'sobrante'
      : 'faltante';

  return {
    initialAmount,
    validSalesCount,
    salesByMethod,
    salesTotal: round2(
      salesByMethod.efectivo +
      salesByMethod.tarjeta +
      salesByMethod.transferencia +
      salesByMethod.cruce_cuentas
    ),
    cashMovements: {
      entries: cashEntries,
      withdrawals: cashWithdrawals,
      net: round2(cashEntries - cashWithdrawals),
      entriesCount,
      withdrawalsCount,
    },
    expectedTotals,
    expectedGrandTotal,
    realTotals,
    differences,
    status,
  };
}
