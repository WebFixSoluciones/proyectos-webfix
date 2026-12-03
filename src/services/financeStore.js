import * as firebase from 'firebase/firestore';
import { getAppId, db as defaultDb } from '../firebase.js';

export * from 'firebase/firestore';
export const LEGACY_ISSUER_RUC = '1754376901001';
export const FINANCE_COLLECTIONS = ['fin_movimientos', 'fin_movimientos_bancarios', 'fin_bancos', 'fin_tarjetas', 'fin_consumos_tarjeta', 'fin_prestamos', 'fin_capturas', 'fin_cuentas', 'fin_centros_costo', 'fin_asientos', 'fin_auditoria', 'fin_cxc', 'fin_cxp'];
const pending = new Map();

export function financePath(tenantId, ...segments) {
  return FINANCE_COLLECTIONS.includes(segments[0]) ? ['artifacts', tenantId, 'public', 'data', ...segments] : segments;
}

export const collection = (db, ...segments) => firebase.collection(db, ...financePath(getAppId(), ...segments));
export const doc = (db, ...segments) => firebase.doc(db, ...financePath(getAppId(), ...segments));

/** Copy legacy records once for the issuer explicitly identified by the owner. Never delete originals. */
export async function migrateLegacyFinance(db, tenantId, api = firebase) {
  const scoped = (name, id) => api.doc(db, ...financePath(tenantId, name, id));
  const marker = api.doc(db, 'artifacts', tenantId, 'public', 'data', 'migrations', 'finance-v1');
  if ((await api.getDoc(marker)).data()?.complete) return;
  const config = (await api.getDoc(api.doc(db, 'artifacts', tenantId, 'public', 'data', 'finances_settings', 'config'))).data();
  if (String(config?.ruc || '').trim() !== LEGACY_ISSUER_RUC) return;
  const counts = {};
  for (const name of FINANCE_COLLECTIONS) {
    const rows = await api.getDocs(api.collection(db, name));
    counts[name] = rows.docs.length;
    for (let index = 0; index < rows.docs.length; index += 80) {
      const group = rows.docs.slice(index, index + 80);
      await api.runTransaction(db, async tx => {
        const snapshots = [];
        for (const row of group) snapshots.push(await tx.get(scoped(name, row.id)));
        group.forEach((row, i) => {
          const legacy = row.data();
          if (legacy.tenantId && legacy.tenantId !== tenantId) throw new Error('Un registro histórico identifica otra empresa; revisa la migración.');
          if (!snapshots[i].exists()) tx.set(scoped(name, row.id), { ...legacy, tenantId, legacyCollection: name });
        });
      });
    }
  }
  await api.setDoc(marker, { complete: true, ruc: LEGACY_ISSUER_RUC, counts, completedAt: api.serverTimestamp() });
}

export function ensureFinanceMigration(db = defaultDb, tenant = getAppId()) {
  if (!tenant) return Promise.reject(new Error('No hay una empresa seleccionada.'));
  if (!pending.has(tenant)) pending.set(tenant, migrateLegacyFinance(db, tenant).catch(error => { pending.delete(tenant); throw error; }));
  return pending.get(tenant);
}

function isFinanceCollectionTarget(target) {
  const path = String(target?.path || target?._query?.path?.segments?.join('/') || '');
  if (!path) return false;
  return FINANCE_COLLECTIONS.some(name => path.includes(`/${name}`) || path.startsWith(name));
}

function ready(db = defaultDb, target = null) {
  // No bloquear operaciones de colecciones fuera de fin_* (p.ej. caja POS, inventario, cotizaciones)
  // con la migración heredada de colecciones raíz fin_*.
  if (target && !isFinanceCollectionTarget(target)) {
    return Promise.resolve();
  }
  const tenant = getAppId();
  return ensureFinanceMigration(db, tenant).catch(err => {
    console.warn('Migración financiera omitida o pendiente:', err?.message || err);
  });
}
export async function getDoc(ref, ...args) { await ready(defaultDb, ref); return firebase.getDoc(ref, ...args); }
export async function getDocs(q, ...args) { await ready(defaultDb, q); return firebase.getDocs(q, ...args); }
export async function addDoc(ref, ...args) { await ready(defaultDb, ref); return firebase.addDoc(ref, ...args); }
export async function setDoc(ref, ...args) { await ready(defaultDb, ref); return firebase.setDoc(ref, ...args); }
export async function updateDoc(ref, ...args) { await ready(defaultDb, ref); return firebase.updateDoc(ref, ...args); }
export async function deleteDoc(ref, ...args) { await ready(defaultDb, ref); return firebase.deleteDoc(ref, ...args); }
export async function runTransaction(db, ...args) { await ready(db); return firebase.runTransaction(db, ...args); }
