/**
 * Motor de dominio unificado para Cotizaciones / Proformas:
 * - Preserva tax_mode (INCLUIDO vs EXCLUIDO) y tarifa_iva para evitar doble IVA
 * - Hidrata cotizaciones heredadas que no guardaron tax_mode desde el catálogo actual
 * - Reutiliza calculateTransactionTotals (mismo motor que POS y Facturación SRI)
 * - Verifica disponibilidad de stock en inventario (sin descontar hasta facturar)
 * - Prepara conversión exacta a Factura Electrónica o Nota de Venta + vista RIDE
 */

import { normalizeProduct, productKind, tracksStock } from '../services/productModel.js';
import { calculateTransactionTotals } from '../services/discountCalcService.js';
import { roundMoney } from '../services/paymentModel.js';

export function normalizeTaxMode(mode) {
  return String(mode || '').toUpperCase().trim() === 'INCLUIDO' ? 'INCLUIDO' : 'EXCLUIDO';
}

export function normalizeIvaCategory(rawIva) {
  if (rawIva === 'no_objeto' || rawIva === 'exento') return rawIva;
  const num = Number(rawIva);
  if (!Number.isFinite(num) || num < 0) return 15;
  return num <= 1 && num > 0 ? roundMoney(num * 100) : num;
}

export function ivaRateFromCategory(ivaCategory) {
  if (ivaCategory === 'no_objeto' || ivaCategory === 'exento') return 0;
  const num = Number(ivaCategory);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num > 1 ? num / 100 : num;
}

/**
 * Crea un ítem de cotización a partir de un producto/servicio del inventario,
 * preservando su régimen de IVA (INCLUIDO o EXCLUIDO), tarifa y metadatos de stock.
 */
export function buildQuoteItemFromProduct(product, overrides = {}) {
  const norm = normalizeProduct(product);
  const taxMode = normalizeTaxMode(overrides.tax_mode ?? norm.tax_mode);
  const ivaCategory = normalizeIvaCategory(
    overrides.ivaCategory !== undefined ? overrides.ivaCategory : norm.ivaCategory
  );
  const tarifaIva = ivaRateFromCategory(ivaCategory);

  // Precio coherente con tax_mode: INCLUIDO -> precio_con_iva, EXCLUIDO -> precio_sin_iva
  const defaultPrice = taxMode === 'INCLUIDO'
    ? roundMoney(norm.precio_con_iva || norm.price || 0)
    : roundMoney(norm.precio_sin_iva || norm.price || 0);

  return {
    lineId: overrides.lineId || crypto.randomUUID(),
    productId: norm.id || '',
    sku: norm.sku || '',
    name: norm.name || '',
    invoiceDescription: overrides.invoiceDescription || norm.name || '',
    type: norm.type || 'producto',
    productType: norm.productType || productKind(norm),
    inventoryType: norm.inventoryType || 'PHYSICAL',
    price: overrides.price !== undefined ? Number(overrides.price) : defaultPrice,
    quantity: overrides.quantity !== undefined ? Number(overrides.quantity) : 1,
    tax_mode: taxMode,
    ivaCategory,
    tarifa_iva: tarifaIva,
    discount_value: Number(overrides.discount_value ?? overrides.discount ?? 0) || 0,
    discount_type: overrides.discount_type || 'PORCENTAJE',
    id_descuento_aplicado: overrides.id_descuento_aplicado || '',
    id_promocion_aplicada: overrides.id_promocion_aplicada || '',
  };
}

/**
 * Hidrata un ítem de cotización (nuevo o heredado) para garantizar que tenga
 * tax_mode y tarifa_iva correctos antes de calcular totales o facturar.
 */
export function hydrateQuoteItem(item = {}, products = []) {
  const matchedRaw = item.productId ? (products || []).find((p) => p.id === item.productId) : null;
  const catalogProd = matchedRaw ? normalizeProduct(matchedRaw) : null;

  const hasExplicitTaxMode = item.tax_mode !== undefined && item.tax_mode !== null && String(item.tax_mode).trim() !== '';
  const taxMode = hasExplicitTaxMode
    ? normalizeTaxMode(item.tax_mode)
    : normalizeTaxMode(catalogProd?.tax_mode || 'EXCLUIDO');

  const rawIvaCat = item.ivaCategory !== undefined && item.ivaCategory !== ''
    ? item.ivaCategory
    : item.tarifa_iva !== undefined
      ? Number(item.tarifa_iva) * 100
      : catalogProd?.ivaCategory ?? 15;
  const ivaCategory = normalizeIvaCategory(rawIvaCat);
  const tarifaIva = ivaRateFromCategory(ivaCategory);

  const discountVal = Number(item.discount_value ?? item.itemDiscount ?? item.discount ?? 0) || 0;
  const discountType = item.discount_type || 'PORCENTAJE';

  return {
    ...item,
    lineId: item.lineId || `${item.productId || 'custom'}_${item.name || 'item'}`,
    productId: item.productId || '',
    sku: item.sku || catalogProd?.sku || '',
    name: item.name || catalogProd?.name || '',
    invoiceDescription: item.invoiceDescription || item.name || catalogProd?.name || '',
    type: item.type || catalogProd?.type || 'producto',
    productType: item.productType || catalogProd?.productType || productKind(catalogProd || item),
    inventoryType: item.inventoryType || catalogProd?.inventoryType || 'PHYSICAL',
    price: Number(item.price) || 0,
    quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
    tax_mode: taxMode,
    ivaCategory,
    tarifa_iva: tarifaIva,
    discount_value: discountVal,
    discount_type: discountType,
    id_descuento_aplicado: item.id_descuento_aplicado || (discountVal > 0 ? 'manual' : ''),
    descuento_objeto:
      discountVal > 0 && !item.descuento_objeto
        ? {
            id: 'manual',
            manual: true,
            nombre: discountType === 'SIN_IVA' ? 'Sin IVA' : 'Descuento',
            tipo_valor: discountType,
            valor: discountVal,
            metodo: 'SIEMPRE',
            activo: true,
          }
        : item.descuento_objeto || null,
  };
}

/**
 * Calcula los totales exactos de una cotización usando el motor unificado del ERP.
 * Respeta tax_mode INCLUIDO (extrae la base sin volver a sumar IVA), EXCLUIDO,
 * tarifas 15% / 5% / 0% y descuentos por línea o generales.
 */
export function calculateQuoteSummary(items = [], products = [], generalDiscount = null) {
  const hydrated = (items || []).map((it) => hydrateQuoteItem(it, products));
  const result = calculateTransactionTotals(hydrated, generalDiscount);

  let base15 = 0;
  let base5 = 0;
  let base0 = 0;
  let iva15 = 0;
  let iva5 = 0;

  const calculatedItems = (result.items || []).map((line) => {
    const ratePct = Math.round((Number(line.tarifa_iva) || 0) * 100);
    const netBase = Number(line.subtotal_neto_linea_final ?? line.subtotal_neto_linea ?? 0);
    const lineIva = Number(line.iva_linea ?? 0);
    if (ratePct === 15) {
      base15 += netBase;
      iva15 += lineIva;
    } else if (ratePct === 5) {
      base5 += netBase;
      iva5 += lineIva;
    } else {
      base0 += netBase;
    }
    return {
      ...line,
      // No persistir objetos de descuento transitorios complejos
      descuento_objeto: null,
    };
  });

  return {
    items: calculatedItems,
    subtotalBruto: roundMoney(result.subtotalBruto),
    descuentosTotal: roundMoney((result.descuentosProducto || 0) + (result.descuentoVenta || 0)),
    subtotalNeto: roundMoney(result.baseImponible),
    ivaValor: roundMoney(result.ivaValor),
    total: roundMoney(result.total),
    ivaBreakdown: {
      base15: roundMoney(base15),
      base5: roundMoney(base5),
      base0: roundMoney(base0),
      iva15: roundMoney(iva15),
      iva5: roundMoney(iva5),
    },
  };
}

/**
 * Valida existencias de inventario para los ítems físicos de una cotización.
 * Las cotizaciones NO descuentan stock; esto sirve para alertar antes de facturar.
 */
export function validateQuoteStockAvailability(items = [], products = []) {
  const requiredByProduct = new Map();

  for (const item of items || []) {
    if (!item?.productId) continue;
    const prod = (products || []).find((p) => p.id === item.productId);
    if (!prod) continue;
    const norm = normalizeProduct(prod);
    if (!tracksStock(norm)) continue;
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;

    if (productKind(norm) === 'COMBO' && Array.isArray(norm.comboItems)) {
      for (const comp of norm.comboItems) {
        const compQty = qty * (Number(comp.quantity) || 0);
        requiredByProduct.set(comp.productId, (requiredByProduct.get(comp.productId) || 0) + compQty);
      }
    } else {
      requiredByProduct.set(norm.id, (requiredByProduct.get(norm.id) || 0) + qty);
    }
  }

  const warnings = [];
  for (const [productId, requested] of requiredByProduct.entries()) {
    const raw = (products || []).find((p) => p.id === productId);
    if (!raw) {
      warnings.push({
        productId,
        name: 'Producto eliminado',
        sku: '',
        requested,
        available: 0,
        reason: 'missing',
      });
      continue;
    }
    const prod = normalizeProduct(raw);
    const available = Number(prod.stock || 0);
    if (prod.status === 'INACTIVE') {
      warnings.push({
        productId,
        name: prod.name,
        sku: prod.sku,
        requested,
        available,
        reason: 'inactive',
      });
    } else if (requested > available + 0.000001) {
      warnings.push({
        productId,
        name: prod.name,
        sku: prod.sku,
        requested,
        available,
        reason: 'insufficient_stock',
      });
    }
  }

  return {
    ok: warnings.length === 0,
    warnings,
  };
}

/**
 * Resuelve el estado efectivo de la cotización detectando vencimiento automático.
 */
export function resolveEffectiveQuoteStatus(quote, todayStr) {
  const status = String(quote?.status || 'borrador').toLowerCase().trim();
  if (status === 'facturado' || status === 'rechazado') return status;
  const validUntil = String(quote?.validUntil || '').slice(0, 10);
  if (validUntil && todayStr && validUntil < todayStr) {
    return 'vencido';
  }
  return status || 'borrador';
}

/**
 * Convierte una cotización en el payload prellenado exacto para Factura Electrónica o Nota de Venta.
 * Preserva sourceQuoteId para marcar automáticamente la cotización como 'facturado' al emitir.
 */
export function buildSaleFromQuote(quote, products = [], { documentType = 'factura', date = '' } = {}) {
  const summary = calculateQuoteSummary(quote?.items || [], products);
  const dominantIvaPct = summary.ivaBreakdown.base15 > 0
    ? 15
    : summary.ivaBreakdown.base5 > 0
      ? 5
      : 0;

  return {
    id: '',
    type: 'ingreso',
    date: date || quote?.date || '',
    documentType,
    thirdPartyId: quote?.thirdPartyId || '',
    category: 'ventas',
    currency: 'USD',
    baseImponible: summary.subtotalNeto,
    descuentoValor: summary.descuentosTotal,
    ivaPorcentaje: dominantIvaPct,
    ivaValor: summary.ivaValor,
    retencionFuente: 0,
    retencionIva: 0,
    total: summary.total,
    paymentMethod: 'transferencia',
    paymentStatus: 'pendiente',
    sriStatus: documentType === 'nota_venta' ? 'no_aplica' : 'pendiente',
    notes: quote?.notes || '',
    items: summary.items.map((line) => ({
      ...line,
      lineId: line.lineId || crypto.randomUUID(),
      invoiceDescription: line.invoiceDescription || line.name || '',
    })),
    isPromotedFromQuote: true,
    sourceQuoteId: quote?.id || '',
    quoteNumber: quote?.quoteNumber || '',
  };
}

/**
 * Prepara una cotización (nueva o heredada) para impresión / vista previa RIDE Proforma
 * sin riesgo de recalcular IVA doble sobre precios que ya incluían IVA.
 */
export function prepareQuoteForRidePreview(quote, products = []) {
  const summary = calculateQuoteSummary(quote?.items || [], products);
  return {
    ...quote,
    documentType: 'cotizacion',
    documentNumber: quote?.quoteNumber || '',
    items: summary.items,
    baseImponible: summary.subtotalNeto,
    descuentoValor: summary.descuentosTotal,
    ivaValor: summary.ivaValor,
    total: summary.total,
  };
}
