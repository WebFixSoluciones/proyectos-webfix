/**
 * Capa de Infraestructura — Repositorio de Despachos Posteriores de Bodega (`inventory_dispatches`).
 * Guarda bajo `artifacts/{appId}/public/data/inventory_dispatches` (ya cubierto por firestore.rules).
 * Garantiza sanitización anti-Error #31 y sincronización idempotente con el Kardex (`registerTransactionInventory`).
 */
import { collection, doc, getDoc, getDocs, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { db, appId } from '../../../firebase.js';
import { registerTransactionInventory } from '../../../services/inventoryLedger.js';
import {
  buildDispatchFromSale,
  applyDispatchQuantities,
  sanitizeDispatchOrder,
  DISPATCH_STATUS
} from '../domain/dispatchModel.js';

function dispatchesCol(firestore = db, tenantId = appId) {
  return collection(firestore, 'artifacts', tenantId, 'public', 'data', 'inventory_dispatches');
}

export function subscribeDispatches(onChange, { firestore = db, tenantId = appId, onError } = {}) {
  return onSnapshot(
    dispatchesCol(firestore, tenantId),
    (snap) => {
      const list = snap.docs
        .map((d) => sanitizeDispatchOrder({ id: d.id, ...d.data() }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      onChange(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.error('Error subscribing to inventory_dispatches:', err);
    }
  );
}

export async function fetchDispatches({ firestore = db, tenantId = appId } = {}) {
  const snap = await getDocs(dispatchesCol(firestore, tenantId));
  return snap.docs
    .map((d) => sanitizeDispatchOrder({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/**
 * Crea (o recupera si ya existe) una orden de despacho a partir de una venta.
 * También actualiza `dispatchStatus` en la transacción de venta sin alterar datos fiscales.
 */
export async function ensureDispatchForSale(sale, options = {}) {
  const firestore = options.firestore || db;
  const tenantId = options.tenantId || appId;
  const order = buildDispatchFromSale(sale, options);
  if (order.items.length === 0) {
    throw new Error('Esta venta solo contiene servicios o ítems virtuales y no requiere despacho físico de bodega.');
  }
  const ref = doc(dispatchesCol(firestore, tenantId), order.id);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    const cleanExisting = sanitizeDispatchOrder({ id: existing.id, ...existing.data() });
    // Auto-reparar si en Firestore quedó guardado un clientName tipo objeto o stockAlreadyDeducted desactualizado
    const needsRepair =
      typeof existing.data()?.clientName !== 'string' ||
      (sale?.inventarioRegistrado && !existing.data()?.stockAlreadyDeducted);
    if (needsRepair) {
      const patch = {
        clientName: cleanExisting.clientName,
        clientRuc: cleanExisting.clientRuc,
        ...(sale?.inventarioRegistrado ? { stockAlreadyDeducted: true } : {})
      };
      await setDoc(ref, patch, { merge: true }).catch(() => {});
      return { ...cleanExisting, ...patch, alreadyExisted: true };
    }
    return { ...cleanExisting, alreadyExisted: true };
  }

  await setDoc(ref, order);

  if (sale?.id) {
    try {
      await updateDoc(doc(firestore, 'artifacts', tenantId, 'public', 'data', 'finances_transactions', sale.id), {
        dispatchId: order.id,
        dispatchStatus: order.status
      });
    } catch {
      // No fallar si el documento de venta no está disponible
    }
  }

  return order;
}

/**
 * Registra un despacho parcial o total, garantiza que la salida de Kardex haya sido registrada
 * (de forma idempotente: nunca descuenta stock dos veces) y sincroniza el estado con la venta.
 */
export async function recordWarehouseDispatch(dispatchOrder, deltaByLine, meta = {}) {
  const firestore = meta.firestore || db;
  const tenantId = meta.tenantId || appId;
  let updated = applyDispatchQuantities(dispatchOrder, deltaByLine, meta);

  // Verificar si la venta ya registró su movimiento SALE en Kardex; si no, registrarlo de forma idempotente (nunca duplica)
  if (updated.saleId && !updated.stockAlreadyDeducted) {
    try {
      const txRef = doc(firestore, 'artifacts', tenantId, 'public', 'data', 'finances_transactions', updated.saleId);
      const txSnap = await getDoc(txRef);
      if (txSnap.exists()) {
        const saleDoc = { id: txSnap.id, ...txSnap.data() };
        if (saleDoc.inventarioRegistrado) {
          updated = { ...updated, stockAlreadyDeducted: true };
        } else if (saleDoc.type === 'ingreso' && Array.isArray(saleDoc.items) && saleDoc.items.length > 0) {
          await registerTransactionInventory(firestore, tenantId, saleDoc);
          updated = { ...updated, stockAlreadyDeducted: true };
        }
      }
    } catch (kardexErr) {
      console.warn('No se pudo verificar/registrar Kardex desde despacho:', kardexErr);
    }
  }

  await setDoc(doc(dispatchesCol(firestore, tenantId), updated.id), updated, { merge: true });

  if (updated.saleId) {
    try {
      await updateDoc(doc(firestore, 'artifacts', tenantId, 'public', 'data', 'finances_transactions', updated.saleId), {
        dispatchId: updated.id,
        dispatchStatus: updated.status,
        deliveryStatus: updated.status === DISPATCH_STATUS.ENTREGADO || updated.status === DISPATCH_STATUS.DESPACHADO
          ? 'entregado'
          : 'pendiente',
        dispatchedAt: updated.dispatchedAt || null,
        guiaRemisionNumber: updated.guiaRemisionNumber || ''
      });
    } catch {
      // Preservar despacho incluso si la venta fue archivada
    }
  }

  return updated;
}

export async function markDispatchDelivered(dispatchOrder, { by = 'Bodeguero', recipientName = '', recipientId = '', notes = '', firestore = db, tenantId = appId } = {}) {
  const safeOrder = sanitizeDispatchOrder(dispatchOrder);
  const now = new Date().toISOString();
  const updated = {
    ...safeOrder,
    status: DISPATCH_STATUS.ENTREGADO,
    recipientName: recipientName || safeOrder.recipientName || '',
    recipientId: recipientId || safeOrder.recipientId || '',
    notes: notes || safeOrder.notes || '',
    deliveredAt: now,
    updatedAt: now,
    history: [
      ...(Array.isArray(safeOrder.history) ? safeOrder.history : []),
      {
        at: now,
        action: DISPATCH_STATUS.ENTREGADO,
        by,
        detail: `Entrega confirmada${recipientName ? ` a ${recipientName}` : ''}`
      }
    ]
  };
  await setDoc(doc(dispatchesCol(firestore, tenantId), updated.id), updated, { merge: true });
  if (updated.saleId) {
    try {
      await updateDoc(doc(firestore, 'artifacts', tenantId, 'public', 'data', 'finances_transactions', updated.saleId), {
        dispatchStatus: DISPATCH_STATUS.ENTREGADO,
        deliveryStatus: 'entregado',
        deliveredAt: now
      });
    } catch {
      // ignore
    }
  }
  return updated;
}
