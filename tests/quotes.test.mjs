import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuoteItemFromProduct,
  buildSaleFromQuote,
  calculateQuoteSummary,
  prepareQuoteForRidePreview,
  resolveEffectiveQuoteStatus,
  validateQuoteStockAvailability,
} from '../src/utils/quoteHelpers.js';

const catalog = [
  {
    id: 'p-incl',
    sku: 'CAM-01',
    name: 'Cámara IP 4K',
    type: 'STANDARD',
    inventoryType: 'PHYSICAL',
    stock: 4,
    status: 'ACTIVE',
    showInSales: true,
    tax_mode: 'INCLUIDO',
    tarifa_iva: 0.15,
    taxRate: 15,
    precio_sin_iva: 100,
    precio_con_iva: 115,
    price: 115,
  },
  {
    id: 'p-excl',
    sku: 'CAB-02',
    name: 'Cable UTP Cat6',
    type: 'STANDARD',
    inventoryType: 'PHYSICAL',
    stock: 10,
    status: 'ACTIVE',
    showInSales: true,
    tax_mode: 'EXCLUIDO',
    tarifa_iva: 0.15,
    taxRate: 15,
    precio_sin_iva: 20,
    precio_con_iva: 23,
    price: 20,
  },
  {
    id: 'p-zero',
    sku: 'SRV-00',
    name: 'Asesoría Exenta',
    type: 'SERVICE',
    inventoryType: 'VIRTUAL',
    stock: 0,
    status: 'ACTIVE',
    showInSales: true,
    tax_mode: 'EXCLUIDO',
    tarifa_iva: 0,
    taxRate: 0,
    precio_sin_iva: 50,
    precio_con_iva: 50,
    price: 50,
  },
];

test('tax-inclusive product in quote extracts base without double-charging VAT', () => {
  const item = buildQuoteItemFromProduct(catalog[0], { quantity: 2 });
  assert.equal(item.tax_mode, 'INCLUIDO');
  assert.equal(item.price, 115);

  const summary = calculateQuoteSummary([item], catalog);
  // 2 x $115 IVA incluido = Base $200.00 + IVA $30.00 = Total $230.00 (NEVER $264.50)
  assert.equal(summary.subtotalNeto, 200);
  assert.equal(summary.ivaValor, 30);
  assert.equal(summary.total, 230);
  assert.equal(summary.ivaBreakdown.base15, 200);
});

test('legacy quote items saved without tax_mode hydrate from catalog and avoid double VAT on edit & RIDE preview', () => {
  const legacyQuote = {
    id: 'quote_legacy_1',
    quoteNumber: 'COT-000010',
    date: '2026-12-01',
    thirdPartyId: 'cli_1',
    // Legacy item lacked tax_mode & tarifa_iva, stored price=115 from tax-inclusive product
    items: [{ productId: 'p-incl', name: 'Cámara IP 4K', price: 115, quantity: 1, ivaCategory: 15 }],
  };

  const summary = calculateQuoteSummary(legacyQuote.items, catalog);
  assert.equal(summary.subtotalNeto, 100);
  assert.equal(summary.ivaValor, 15);
  assert.equal(summary.total, 115);

  const preview = prepareQuoteForRidePreview(legacyQuote, catalog);
  assert.equal(preview.documentType, 'cotizacion');
  assert.equal(preview.baseImponible, 100);
  assert.equal(preview.ivaValor, 15);
  assert.equal(preview.total, 115);
  assert.equal(preview.items[0].tax_mode, 'INCLUIDO');
});

test('mixed quote with INCLUIDO, EXCLUIDO, 0% VAT and line discount computes exact totals and converts cleanly to invoice', () => {
  const items = [
    buildQuoteItemFromProduct(catalog[0], { quantity: 1, discount_value: 10, discount_type: 'PORCENTAJE' }), // base 100 - 10 = 90 + 13.50 = 103.50
    buildQuoteItemFromProduct(catalog[1], { quantity: 2 }), // base 40 + 6 = 46.00
    buildQuoteItemFromProduct(catalog[2], { quantity: 1 }), // base 50 + 0 = 50.00
  ];

  const summary = calculateQuoteSummary(items, catalog);
  assert.equal(summary.descuentosTotal, 10);
  assert.equal(summary.subtotalNeto, 180);
  assert.equal(summary.ivaValor, 19.5);
  assert.equal(summary.total, 199.5);
  assert.equal(summary.ivaBreakdown.base15, 130);
  assert.equal(summary.ivaBreakdown.base0, 50);

  const sale = buildSaleFromQuote(
    {
      id: 'q_99',
      quoteNumber: 'COT-000099',
      thirdPartyId: 'cli_1',
      items: summary.items,
      notes: 'Entrega inmediata',
    },
    catalog,
    { documentType: 'factura', date: '2026-12-03' }
  );

  assert.equal(sale.sourceQuoteId, 'q_99');
  assert.equal(sale.isPromotedFromQuote, true);
  assert.equal(sale.baseImponible, 180);
  assert.equal(sale.ivaValor, 19.5);
  assert.equal(sale.total, 199.5);
  assert.equal(sale.items[0].tax_mode, 'INCLUIDO');
  assert.equal(sale.items[1].tax_mode, 'EXCLUIDO');
});

test('validateQuoteStockAvailability flags physical shortages across repeated lines and ignores services', () => {
  const check = validateQuoteStockAvailability(
    [
      { productId: 'p-incl', quantity: 3 },
      { productId: 'p-incl', quantity: 2 }, // total 5 > stock 4
      { productId: 'p-zero', quantity: 100 }, // service: no stock limit
    ],
    catalog
  );

  assert.equal(check.ok, false);
  assert.equal(check.warnings.length, 1);
  assert.equal(check.warnings[0].productId, 'p-incl');
  assert.equal(check.warnings[0].requested, 5);
  assert.equal(check.warnings[0].available, 4);
  assert.equal(check.warnings[0].reason, 'insufficient_stock');
});

test('resolveEffectiveQuoteStatus marks expired quotes automatically unless already invoiced', () => {
  assert.equal(resolveEffectiveQuoteStatus({ status: 'enviado', validUntil: '2026-11-30' }, '2026-12-03'), 'vencido');
  assert.equal(resolveEffectiveQuoteStatus({ status: 'facturado', validUntil: '2026-11-30' }, '2026-12-03'), 'facturado');
  assert.equal(resolveEffectiveQuoteStatus({ status: 'aprobado', validUntil: '2026-12-15' }, '2026-12-03'), 'aprobado');
});
