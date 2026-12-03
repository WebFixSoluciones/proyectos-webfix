import { collection, doc, getDocs, query, where, setDoc } from 'firebase/firestore';
import { db, getAppId } from '../../../firebase';
import { KardexTransaction, KardexTransactionSchema } from '../domain/schemas/kardex-transfer.schema';
import { normalizeKardexEntry, matchesBranchFilter } from '../../../utils/kardexHelpers';

function sortDescByDate(list: KardexTransaction[]): KardexTransaction[] {
  return [...list].sort((a, b) => {
    const ta = a.date instanceof Date ? a.date.getTime() : new Date(a.date as any).getTime() || 0;
    const tb = b.date instanceof Date ? b.date.getTime() : new Date(b.date as any).getTime() || 0;
    if (tb !== ta) return tb - ta;
    const ca = a.createdAt instanceof Date ? a.createdAt.getTime() : new Date(a.createdAt as any).getTime() || 0;
    const cb = b.createdAt instanceof Date ? b.createdAt.getTime() : new Date(b.createdAt as any).getTime() || 0;
    return cb - ca;
  });
}

export class KardexRepository {
  private getCollectionRef() {
    return collection(db, 'artifacts', getAppId(), 'public', 'data', 'inventory_kardex');
  }

  /**
   * Obtiene la última transacción de un producto en una sucursal específica sin requerir índice compuesto.
   */
  async getLastBalance(productId: string, branchId: string): Promise<KardexTransaction | null> {
    if (!productId) return null;
    const history = await this.getHistory(productId, branchId);
    return history[0] || null;
  }

  /**
   * Guarda una nueva transacción en el Kardex.
   */
  async save(transaction: Partial<KardexTransaction>): Promise<KardexTransaction> {
    const validatedData = KardexTransactionSchema.parse({
      ...transaction,
      id: transaction.id || crypto.randomUUID(),
      createdAt: new Date()
    });

    const docRef = doc(this.getCollectionRef(), validatedData.id);
    await setDoc(docRef, validatedData);

    return validatedData;
  }

  /**
   * Obtiene el historial completo de un producto (sin índice compuesto Firestore: filtra branchId y ordena en memoria).
   */
  async getHistory(productId: string, branchId: string = 'all'): Promise<KardexTransaction[]> {
    if (!productId) return this.getAllRecent(branchId);
    const q = query(
      this.getCollectionRef(),
      where('productId', '==', productId)
    );
    const snap = await getDocs(q);
    const rows = snap.docs
      .map(d => normalizeKardexEntry(d.data(), d.id) as KardexTransaction | null)
      .filter((r): r is KardexTransaction => Boolean(r) && matchesBranchFilter(r!.branchId, branchId));

    return sortDescByDate(rows);
  }

  /**
   * Obtiene todos los movimientos recientes del Kardex (para la vista inicial y auditoría global).
   */
  async getAllRecent(branchId: string = 'all', maxItems: number = 500): Promise<KardexTransaction[]> {
    const snap = await getDocs(this.getCollectionRef());
    const rows = snap.docs
      .map(d => normalizeKardexEntry(d.data(), d.id) as KardexTransaction | null)
      .filter((r): r is KardexTransaction => Boolean(r) && matchesBranchFilter(r!.branchId, branchId));

    return sortDescByDate(rows).slice(0, maxItems);
  }
}

export const kardexRepository = new KardexRepository();
