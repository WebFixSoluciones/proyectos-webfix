/**
 * Capa de Dominio — Despachos Posteriores de Bodega (Post-Sale Warehouse Dispatch).
 * Flujo: Venta/Factura -> Orden de Despacho (`PENDIENTE`) -> Picking/Escaneo (`EN_PREPARACION`)
 * -> `DESPACHADO_PARCIAL` -> `DESPACHADO` -> `ENTREGADO`.
 */
import { tracksStock } from '../../../services/productModel.js';

export const DISPATCH_STATUS = {
  PENDIENTE: 'PENDIENTE',
  EN_PREPARACION: 'EN_PREPARACION',
  DESPACHADO_PARCIAL: 'DESPACHADO_PARCIAL',
  DESPACHADO: 'DESPACHADO',
  ENTREGADO: 'ENTREGADO',
  ANULADO: 'ANULADO'
};

export const DISPATCH_STATUS_META = {
  PENDIENTE: { label: 'Pendiente Bodega', color: 'amber' },
  EN_PREPARACION: { label: 'En Preparación', color: 'blue' },
  DESPACHADO_PARCIAL: { label: 'Despacho Parcial', color: 'orange' },
  DESPACHADO: { label: 'Despachado', color: 'emerald' },
  ENTREGADO: { label: 'Entregado al Cliente', color: 'green' },
  ANULADO: { label: 'Anulado', color: 'red' }
};

export function toSafeText(value, fallback = '') {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const candidate =
      value.name ||
      value.razonSocial ||
      value.nombreComercial ||
      value.nombre ||
      value.email ||
      value.ruc ||
      value.id ||
      '';
    return typeof candidate === 'string' ? (candidate.trim() || fallback) : fallback;
  }
  return fallback;
}

export function resolveSaleClientName(saleOrOrder) {
  if (!saleOrOrder || typeof saleOrOrder !== 'object') return 'Consumidor Final';
  const candidates = [
    saleOrOrder.clientName,
    saleOrOrder.clienteNombre,
    saleOrOrder.thirdPartyName,
    saleOrOrder.thirdParty?.name,
    saleOrOrder.thirdParty?.razonSocial,
    saleOrOrder.thirdParty,
    saleOrOrder.cliente?.name,
    saleOrOrder.cliente?.razonSocial,
    saleOrOrder.cliente
  ];
  for (const c of candidates) {
    const text = toSafeText(c, '');
    if (text) return text;
  }
  return 'Consumidor Final';
}

export function resolveSaleClientRuc(saleOrOrder) {
  if (!saleOrOrder || typeof saleOrOrder !== 'object') return '9999999999999';
  const candidates = [
    saleOrOrder.clientRuc,
    saleOrOrder.clienteRuc,
    saleOrOrder.thirdPartyRuc,
    saleOrOrder.thirdParty?.ruc,
    saleOrOrder.cliente?.ruc,
    saleOrOrder.ruc
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
    if (typeof c === 'number') return String(c);
  }
  return '9999999999999';
}

export function isPhysicalSaleItem(item) {
  if (!item || typeof item !== 'object') return false;
  const qty = Number(item.quantity ?? item.cantidad ?? 0);
  if (!Number.isFinite(qty) || qty <= 0) return false;
  return tracksStock(item);
}

export function hasPhysicalSaleItems(sale) {
  return Array.isArray(sale?.items) && sale.items.some(isPhysicalSaleItem);
}

/**
 * Sanitiza cualquier orden de despacho (incluidas órdenes previas en Firestore que pudieran
 * tener `clientName` guardado accidentalmente como objeto `thirdParty`) para evitar React Error #31.
 */
export function sanitizeDispatchOrder(order) {
  if (!order || typeof order !== 'object') return order;
  const safeClientName = resolveSaleClientName(order);
  const safeClientRuc = resolveSaleClientRuc(order);
  const safeBranchName = toSafeText(order.branchName, 'Bodega Central');
  const safeDocNumber = toSafeText(order.documentNumber, toSafeText(order.saleId, order.id || ''));
  const safeItems = Array.isArray(order.items)
    ? order.items.map((l, idx) => ({
        ...l,
        lineId: toSafeText(l?.lineId, `${l?.productId || idx}_${idx}`),
        name: toSafeText(l?.name ?? l?.descripcion, 'Producto'),
        sku: toSafeText(l?.sku ?? l?.code, ''),
        codigoBarras: toSafeText(l?.codigoBarras ?? l?.barcode, ''),
        qtyOrdered: Number(l?.qtyOrdered) || 0,
        qtyDispatched: Number(l?.qtyDispatched) || 0,
        qtyPending: Number(l?.qtyPending) || 0
      }))
    : [];

  return {
    ...order,
    documentNumber: safeDocNumber,
    clientName: safeClientName,
    clientRuc: safeClientRuc,
    branchName: safeBranchName,
    carrier: toSafeText(order.carrier, ''),
    guiaRemisionNumber: toSafeText(order.guiaRemisionNumber, ''),
    recipientName: toSafeText(order.recipientName, ''),
    recipientId: toSafeText(order.recipientId, ''),
    notes: toSafeText(order.notes, ''),
    items: safeItems
  };
}

/**
 * Construye una orden de despacho a partir de una transacción de venta existente
 * (solo incluye productos físicos inventariables; excluye servicios).
 */
export function buildDispatchFromSale(sale, {
  branchId = 'sucursal-central-uuid',
  branchName = 'Bodega Central',
  createdBy = '',
  assignedTo = '',
  notes = ''
} = {}) {
  const rawItems = Array.isArray(sale?.items) ? sale.items : [];
  const physicalItems = rawItems
    .filter(isPhysicalSaleItem)
    .map((item, idx) => {
      const qtyOrdered = Number(item.quantity ?? item.cantidad ?? 0);
      return {
        lineId: item.lineId || `${item.productId || item.id || idx}_${idx}`,
        productId: item.productId || item.id || '',
        sku: String(item.sku || item.code || '').trim(),
        codigoBarras: String(item.codigoBarras || item.barcode || item.sku || '').trim(),
        name: toSafeText(item.name || item.descripcion, 'Producto'),
        qtyOrdered,
        qtyDispatched: 0,
        qtyPending: qtyOrdered,
        scannedCount: 0
      };
    });

  const clientName = resolveSaleClientName(sale);
  const clientRuc = resolveSaleClientRuc(sale);
  const clientId = toSafeText(sale?.thirdPartyId || sale?.thirdParty?.id || sale?.cliente?.id, '');
  const deliveryAddress = toSafeText(sale?.deliveryAddress || sale?.direccion || sale?.thirdParty?.direccion, '');

  return {
    id: `disp_${sale?.id || Date.now()}`,
    saleId: sale?.id || '',
    documentNumber: toSafeText(sale?.documentNumber || sale?.numeroDocumento || sale?.id, ''),
    documentType: toSafeText(sale?.documentType, 'factura'),
    claveAcceso: toSafeText(sale?.claveAcceso, ''),
    clientId,
    clientName,
    clientRuc,
    deliveryAddress,
    branchId: toSafeText(sale?.branchId, branchId),
    branchName: toSafeText(sale?.bodega, branchName),
    status: DISPATCH_STATUS.PENDIENTE,
    items: physicalItems,
    stockAlreadyDeducted: Boolean(sale?.inventarioRegistrado),
    carrier: '',
    guiaRemisionNumber: '',
    recipientName: '',
    recipientId: '',
    assignedTo: toSafeText(assignedTo, ''),
    createdBy: toSafeText(createdBy, 'Sistema'),
    notes: toSafeText(notes, ''),
    history: [
      {
        at: new Date().toISOString(),
        action: 'CREATED',
        by: toSafeText(createdBy, 'Sistema'),
        detail: `Orden de despacho generada desde ${toSafeText(sale?.documentNumber, 'venta')}`
      }
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

/**
 * Aplica un despacho (parcial o total) sobre las líneas de la orden y recalcula el estado.
 */
export function applyDispatchQuantities(dispatchOrder, dispatchDeltaByLine = {}, {
  by = 'Bodeguero',
  carrier = '',
  guiaRemisionNumber = '',
  recipientName = '',
  recipientId = '',
  notes = '',
  markDelivered = false
} = {}) {
  const safeOrder = sanitizeDispatchOrder(dispatchOrder);
  const updatedItems = (safeOrder.items || []).map((line) => {
    const rawDelta = Number(dispatchDeltaByLine[line.lineId] ?? 0);
    const safeDelta = Number.isFinite(rawDelta) && rawDelta > 0
      ? Math.min(rawDelta, Math.max(0, Number(line.qtyOrdered) - Number(line.qtyDispatched || 0)))
      : 0;
    const nextDispatched = Number(((Number(line.qtyDispatched) || 0) + safeDelta).toFixed(4));
    const nextPending = Math.max(0, Number((Number(line.qtyOrdered) - nextDispatched).toFixed(4)));
    return {
      ...line,
      qtyDispatched: nextDispatched,
      qtyPending: nextPending
    };
  });

  const totalOrdered = updatedItems.reduce((s, l) => s + (Number(l.qtyOrdered) || 0), 0);
  const totalDispatched = updatedItems.reduce((s, l) => s + (Number(l.qtyDispatched) || 0), 0);
  const totalPending = updatedItems.reduce((s, l) => s + (Number(l.qtyPending) || 0), 0);

  let nextStatus = safeOrder.status;
  if (totalPending <= 0.0001 && totalOrdered > 0) {
    nextStatus = markDelivered ? DISPATCH_STATUS.ENTREGADO : DISPATCH_STATUS.DESPACHADO;
  } else if (totalDispatched > 0) {
    nextStatus = DISPATCH_STATUS.DESPACHADO_PARCIAL;
  } else {
    nextStatus = DISPATCH_STATUS.EN_PREPARACION;
  }

  const now = new Date().toISOString();
  return {
    ...safeOrder,
    items: updatedItems,
    status: nextStatus,
    carrier: carrier || safeOrder.carrier || '',
    guiaRemisionNumber: guiaRemisionNumber || safeOrder.guiaRemisionNumber || '',
    recipientName: recipientName || safeOrder.recipientName || '',
    recipientId: recipientId || safeOrder.recipientId || '',
    notes: notes !== undefined && notes !== '' ? notes : (safeOrder.notes || ''),
    dispatchedAt: nextStatus === DISPATCH_STATUS.DESPACHADO || nextStatus === DISPATCH_STATUS.ENTREGADO ? now : safeOrder.dispatchedAt || null,
    deliveredAt: nextStatus === DISPATCH_STATUS.ENTREGADO ? now : safeOrder.deliveredAt || null,
    updatedAt: now,
    history: [
      ...(Array.isArray(safeOrder.history) ? safeOrder.history : []),
      {
        at: now,
        action: nextStatus,
        by,
        detail: `Despachado acumulado: ${totalDispatched}/${totalOrdered} unidades${guiaRemisionNumber ? ` (Guía: ${guiaRemisionNumber})` : ''}`
      }
    ]
  };
}

/**
 * Busca una línea de la orden de despacho por código de barras o SKU (para escaneo en bodega).
 */
export function matchDispatchLineByBarcode(dispatchOrder, scannedCode) {
  const code = String(scannedCode || '').trim().toLowerCase();
  if (!code) return null;
  return (dispatchOrder?.items || []).find((line) => {
    const sku = String(line.sku || '').trim().toLowerCase();
    const barcode = String(line.codigoBarras || '').trim().toLowerCase();
    return (barcode && barcode === code) || (sku && sku === code);
  }) || null;
}
