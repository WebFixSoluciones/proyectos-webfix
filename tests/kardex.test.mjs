import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeKardexDate,
  normalizeKardexEntry,
  formatKardexReference,
  matchesBranchFilter,
  matchProductsByQuery,
  filterKardexEntries,
  summarizeKardexEntries,
  toLocalDateKey
} from '../src/utils/kardexHelpers.js';
import { slugifyWarehouseId } from '../src/modules/warehouse/domain/warehouseModel.js';

test('normalizeKardexDate converts Firestore Timestamp objects, seconds payloads, Date and ISO strings safely', () => {
  const fromToDate = normalizeKardexDate({ toDate: () => new Date('2026-12-02T15:30:00Z') });
  assert.ok(fromToDate instanceof Date && !Number.isNaN(fromToDate.getTime()));

  const fromSeconds = normalizeKardexDate({ seconds: 1796225400, nanoseconds: 0 });
  assert.ok(fromSeconds instanceof Date && !Number.isNaN(fromSeconds.getTime()));

  const fromIso = normalizeKardexDate('2026-12-02T10:00:00-05:00');
  assert.equal(toLocalDateKey(fromIso), '2026-12-02');
  assert.equal(normalizeKardexDate('not-a-date'), null);
});

test('matchProductsByQuery supports predictive search by name, SKU, barcode and excludes services', () => {
  const catalog = [
    { id: 'p1', name: 'Cable HDMI 2m', sku: 'CAB-HDMI-2', codigoBarras: '7861000001', type: 'STANDARD' },
    { id: 'p2', name: 'Mouse Inalámbrico', sku: 'MSE-100', codigoBarras: '7861000002', type: 'STANDARD' },
    { id: 's1', name: 'Soporte HDMI Remoto', sku: 'SRV-HDMI', type: 'SERVICE' }
  ];

  const byHint = matchProductsByQuery(catalog, 'hdmi');
  assert.equal(byHint.length, 1);
  assert.equal(byHint[0].id, 'p1');

  const bySku = matchProductsByQuery(catalog, 'mse');
  assert.equal(bySku.length, 1);
  assert.equal(bySku[0].id, 'p2');

  const byBarcode = matchProductsByQuery(catalog, '7861000002');
  assert.equal(byBarcode[0].id, 'p2');
});

test('filterKardexEntries, summarizeKardexEntries and central warehouse alias reconciliation work for purchases', () => {
  assert.equal(slugifyWarehouseId('Bodega Central (Principal)'), 'sucursal-central-uuid');
  assert.equal(matchesBranchFilter('bodega-bodega-central-principal', 'sucursal-central-uuid'), true);
  assert.equal(formatKardexReference('compra_1790012345001%3A001-001-000000123'), 'Compra 1790012345001:001-001-000000123');

  const products = new Map([
    ['p1', { id: 'p1', name: 'Cable HDMI', sku: 'CAB-1', stock: 10, baseCost: 4.5 }],
    ['p2', { id: 'p2', name: 'Mouse Pro', sku: 'MSE-1', stock: 3, baseCost: 12 }]
  ]);

  const entries = [
    normalizeKardexEntry({
      id: 'k1',
      productId: 'p1',
      branchId: 'bodega-bodega-central-principal',
      type: 'PURCHASE_RECEIPT',
      referenceId: 'compra_001-001-000000999',
      date: { toDate: () => new Date('2026-12-02T14:00:00') },
      quantity: 12,
      unitCost: 4.5,
      totalCost: 54,
      balanceQuantity: 12,
      balanceAverageCost: 4.5
    }),
    normalizeKardexEntry({
      id: 'k2',
      productId: 'p1',
      branchId: 'sucursal-central-uuid',
      type: 'SALE',
      referenceId: 'FAC-001-001-000000100',
      date: { toDate: () => new Date('2026-12-02T16:00:00') },
      quantity: -2,
      unitCost: 4.5,
      totalCost: 9,
      balanceQuantity: 10,
      balanceAverageCost: 4.5
    }),
    normalizeKardexEntry({
      id: 'k3',
      productId: 'p2',
      branchId: 'sucursal-sur-uuid',
      type: 'PURCHASE_RECEIPT',
      referenceId: 'compra_002-001-000000010',
      date: { toDate: () => new Date('2026-11-20T10:00:00') },
      quantity: 3,
      unitCost: 12,
      totalCost: 36,
      balanceQuantity: 3,
      balanceAverageCost: 12
    })
  ];

  // Global initial view shows all 3 entries including today's purchase
  const all = filterKardexEntries(entries, { branchId: 'all' }, products);
  assert.equal(all.length, 3);

  // Filter today's purchases in Bodega Central (matches legacy alias too)
  const todayPurchases = filterKardexEntries(
    entries,
    { branchId: 'sucursal-central-uuid', type: 'PURCHASE_RECEIPT', dateFrom: '2026-12-02', dateTo: '2026-12-02' },
    products
  );
  assert.equal(todayPurchases.length, 1);
  assert.equal(todayPurchases[0].id, 'k1');

  // Filter by predictive query without explicit productId
  const byHint = filterKardexEntries(entries, { productQuery: 'mouse' }, products);
  assert.equal(byHint.length, 1);
  assert.equal(byHint[0].productId, 'p2');

  // Summary for all filtered entries
  const summary = summarizeKardexEntries(all, null);
  assert.equal(summary.totalMovements, 3);
  assert.equal(summary.entriesQty, 15);
  assert.equal(summary.exitsQty, 2);
  assert.equal(summary.entriesValue, 90);
  assert.equal(summary.exitsValue, 9);
  assert.equal(summary.distinctProductsCount, 2);
});
