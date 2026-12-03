import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCashRegisterArqueo,
  computeDenominationTotal,
  filterPosProducts,
  isCountableCashSale,
  mergeCatalogProducts,
  normalizeCashMovement,
} from '../src/utils/posCashHelpers.js';

test('mergeCatalogProducts keeps newly created live products and gives priority to live updates', () => {
  const staleProps = [
    { id: 'old-inactive', sku: 'PROD-001', name: 'Camara Vieja', status: 'INACTIVE', showInSales: false, stock: 0 },
    { id: 'p-1', sku: 'SKU-1', name: 'Teclado', status: 'ACTIVE', showInSales: true, stock: 2, imageUrl: '/product.svg' },
  ];
  const liveDocs = [
    {
      id: 'p-1',
      sku: 'SKU-1',
      name: 'Teclado Mecánico',
      status: 'ACTIVE',
      showInSales: true,
      stock: 15,
      imageUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      updatedAt: '2026-12-03T02:00:00Z',
    },
    {
      id: 'p-new',
      sku: 'PROD-001',
      name: 'Cámara IP 4K',
      status: 'ACTIVE',
      showInSales: true,
      stock: 8,
      imageUrl: 'https://firebasestorage.googleapis.com/v0/b/demo/o/cam.jpg',
      updatedAt: '2026-12-03T02:10:00Z',
    },
  ];

  const merged = mergeCatalogProducts(staleProps, liveDocs);
  assert.equal(merged.length, 3);
  const updated = merged.find((p) => p.id === 'p-1');
  const created = merged.find((p) => p.id === 'p-new');
  assert.equal(updated.stock, 15);
  assert.equal(updated.imageUrl, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.ok(created, 'Newly created active product sharing SKU with an inactive record must not be dropped');
  assert.equal(created.name, 'Cámara IP 4K');
});

test('filterPosProducts supports accent-insensitive multi-word search, SKU, barcode and excludes unsellable items', () => {
  const catalog = [
    {
      id: '1',
      name: 'Cámara Térmica Industrial 16oz',
      sku: 'CAM-100',
      codigoBarras: '7861000001234',
      marca: 'Hikvision',
      categoria: 'Seguridad',
      bodega: 'Bodega Central',
      type: 'producto',
      stock: 5,
      status: 'ACTIVE',
      showInSales: true,
    },
    {
      id: '2',
      name: 'Producto Oculto',
      sku: 'HID-001',
      status: 'ACTIVE',
      showInSales: false,
      stock: 10,
    },
    {
      id: '3',
      name: 'Soporte Técnico Remoto',
      sku: 'SRV-01',
      type: 'servicio',
      stock: 0,
      status: 'ACTIVE',
      showInSales: true,
    },
  ];

  // Búsqueda sin tildes y multipalabra no contigua
  assert.equal(filterPosProducts(catalog, { searchTerm: '  camara 16oz  ' }).length, 1);
  // Búsqueda por marca + código de barras
  assert.equal(filterPosProducts(catalog, { searchTerm: '7861000001234' }).length, 1);
  assert.equal(filterPosProducts(catalog, { searchTerm: 'hikvision' }).length, 1);
  // Búsqueda por SKU en minúsculas
  assert.equal(filterPosProducts(catalog, { searchTerm: 'cam-100' }).length, 1);
  // Ocultos no aparecen nunca
  assert.equal(filterPosProducts(catalog, { searchTerm: 'Oculto' }).length, 0);
  // Servicios siguen disponibles con filtro instock
  assert.equal(filterPosProducts(catalog, { filterStock: 'instock' }).length, 2);
});

test('computeDenominationTotal accurately sums USD bills and coins', () => {
  const total = computeDenominationTotal({
    b100: 1,
    b20: 2,
    b5: 3,
    b1: 4,
    m50: 1,
    m25: 2,
    m10: 1,
    m05: 1,
    m01: 3,
  });
  // 100 + 40 + 15 + 4 + 0.50 + 0.50 + 0.10 + 0.05 + 0.03 = 160.18
  assert.equal(total, 160.18);
});

test('isCountableCashSale includes authorized invoices and issued notas de venta while excluding drafts, quotes and canceled sales', () => {
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'factura', sriStatus: 'autorizado' }), true);
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'nota_venta', sriStatus: 'no_aplica' }), true);
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'nota_venta', sriStatus: '' }), true);
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'factura', sriStatus: 'pendiente' }), false);
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'factura', sriStatus: 'anulado' }), false);
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'nota_venta', sriStatus: 'anulado' }), false);
  assert.equal(isCountableCashSale({ type: 'ingreso', documentType: 'cotizacion', sriStatus: 'autorizado' }), false);
  assert.equal(isCountableCashSale({ type: 'egreso', documentType: 'factura', sriStatus: 'autorizado' }), false);
});

test('computeCashRegisterArqueo integrates opening fund, mixed sales, notas de venta, cash-in/cash-out movements and differences', () => {
  const session = { id: 'sess_1', initialAmount: 100 };
  const transactions = [
    // Factura autorizada con pago mixto
    {
      id: 't1',
      type: 'ingreso',
      documentType: 'factura',
      sriStatus: 'autorizado',
      paymentsBreakdown: { efectivo: 45, tarjeta: 30, transferencia: 0, cruce_cuentas: 0 },
    },
    // Nota de venta en efectivo (sin autorización SRI)
    {
      id: 't2',
      type: 'ingreso',
      documentType: 'nota_venta',
      sriStatus: 'no_aplica',
      paymentMethod: 'efectivo',
      total: 25.5,
    },
    // Factura anulada (excluida)
    {
      id: 't3',
      type: 'ingreso',
      documentType: 'factura',
      sriStatus: 'anulado',
      paymentMethod: 'efectivo',
      total: 99,
    },
    // Transferencia autorizada
    {
      id: 't4',
      type: 'ingreso',
      documentType: 'factura',
      sriStatus: 'autorizado',
      paymentMethod: 'transferencia',
      total: 80,
    },
  ];
  const movements = [
    normalizeCashMovement({ type: 'ingreso', amount: 50, reason: 'Cambio de sueltos' }),
    normalizeCashMovement({ type: 'egreso', amount: 30.5, reason: 'Pago mensajero' }),
    normalizeCashMovement({ type: 'egreso', amount: 100, reason: 'Retiro anulado', status: 'anulado' }),
  ];

  // Efectivo esperado = 100 (fondo) + 45 + 25.50 (ventas ef.) + 50 (entrada) - 30.50 (salida) = 190.00
  const balanced = computeCashRegisterArqueo({
    session,
    transactions,
    movements,
    counted: { efectivoReal: 190, tarjetaReal: 30, transferenciaReal: 80, cruceReal: 0 },
  });

  assert.equal(balanced.validSalesCount, 3);
  assert.equal(balanced.cashMovements.entries, 50);
  assert.equal(balanced.cashMovements.withdrawals, 30.5);
  assert.equal(balanced.expectedTotals.efectivo, 190);
  assert.equal(balanced.expectedTotals.tarjeta, 30);
  assert.equal(balanced.expectedTotals.transferencia, 80);
  assert.equal(balanced.differences.total, 0);
  assert.equal(balanced.status, 'cuadrado');

  // Faltante de $5 en efectivo
  const shortage = computeCashRegisterArqueo({
    session,
    transactions,
    movements,
    counted: { efectivoReal: 185, tarjetaReal: 30, transferenciaReal: 80, cruceReal: 0 },
  });
  assert.equal(shortage.differences.efectivo, -5);
  assert.equal(shortage.differences.total, -5);
  assert.equal(shortage.status, 'faltante');

  // Sobrante de $2.25 en efectivo
  const surplus = computeCashRegisterArqueo({
    session,
    transactions,
    movements,
    counted: { efectivoReal: 192.25, tarjetaReal: 30, transferenciaReal: 80, cruceReal: 0 },
  });
  assert.equal(surplus.differences.efectivo, 2.25);
  assert.equal(surplus.status, 'sobrante');
});
