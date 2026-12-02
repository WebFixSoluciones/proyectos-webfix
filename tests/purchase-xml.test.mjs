import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { parsePurchaseInvoiceXml, matchesCompanyRuc } from '../src/services/purchaseXml.js';
import { buildPurchaseCreatedProductPayload, normalizeNewProductSku } from '../src/utils/purchaseProductHelpers.js';
import { collectZeroInventoryItems } from '../src/services/inventoryZero.js';
import { branchBalanceFor } from '../src/services/inventoryBalance.js';

const invoice = `<factura><infoTributaria><ruc>1790012345001</ruc><razonSocial>Proveedor</razonSocial><estab>001</estab><ptoEmi>002</ptoEmi><secuencial>000000123</secuencial><claveAcceso>${'1'.repeat(49)}</claveAcceso></infoTributaria><infoFactura><fechaEmision>13/11/2026</fechaEmision><identificacionComprador>1754376901001</identificacionComprador><totalSinImpuestos>20.00</totalSinImpuestos><importeTotal>23.00</importeTotal></infoFactura><detalles><detalle><codigoPrincipal>SKU-1</codigoPrincipal><descripcion>Encuestas</descripcion><cantidad>2</cantidad><precioUnitario>10.00</precioUnitario><descuento>0.00</descuento><precioTotalSinImpuesto>20.00</precioTotalSinImpuesto><impuestos><impuesto><baseImponible>20.00</baseImponible><valor>3.00</valor></impuesto></impuestos></detalle></detalles></factura>`;

test('purchase XML keeps fiscal totals and matches inventory only by exact SKU', () => {
  const parsed = parsePurchaseInvoiceXml(invoice, [{ id: 'p1', name: 'Otro nombre', sku: 'SKU-1' }], DOMParser);
  assert.equal(parsed.documentNumber, '001-002-000000123');
  assert.equal(parsed.date, '2026-11-13');
  assert.equal(parsed.total, 23);
  assert.equal(parsed.items[0].productId, 'p1');
  assert.equal(parsed.items[0].name, 'Encuestas');
  assert.equal(parsed.items[0].ivaCategory, 15);
  const unmatched = parsePurchaseInvoiceXml(invoice, [{ id: 'p2', name: 'Encuestas', sku: 'OTHER' }], DOMParser);
  assert.equal(unmatched.items[0].productId, '');
});

test('purchase XML reads SRI authorization wrapper and rejects non-invoices', () => {
  const wrapped = `<autorizacion><comprobante><![CDATA[${invoice}]]></comprobante></autorizacion>`;
  assert.equal(parsePurchaseInvoiceXml(wrapped, [], DOMParser).supplierRuc, '1790012345001');
  assert.throws(() => parsePurchaseInvoiceXml('<notaCredito/>', [], DOMParser), /factura/);
});

test('purchase XML does not classify ICE as VAT', () => {
  const withIce = invoice
    .replace('<importeTotal>23.00</importeTotal>', '<importeTotal>24.00</importeTotal><totalConImpuestos><totalImpuesto><codigo>2</codigo><valor>3.00</valor></totalImpuesto><totalImpuesto><codigo>3</codigo><valor>1.00</valor></totalImpuesto></totalConImpuestos>')
    .replace('<baseImponible>20.00</baseImponible><valor>3.00</valor>', '<codigo>2</codigo><baseImponible>20.00</baseImponible><valor>3.00</valor>');
  const parsed = parsePurchaseInvoiceXml(withIce, [], DOMParser);
  assert.equal(parsed.ivaValor, 3);
  assert.equal(parsed.otrosImpuestos, 1);
  assert.equal(parsed.total, 24);
});

test('zero inventory includes legacy products without Kardex and only the selected branch', () => {
  const items = collectZeroInventoryItems([
    { id: 'legacy', type: 'STANDARD', stock: 3 },
    { id: 'split', type: 'STANDARD', stockByBranch: { 'sucursal-central-uuid': { quantity: 2 }, other: { quantity: 5 } } },
    { id: 'service', type: 'SERVICE', stock: 4 },
    { id: 'combo', type: 'COMBO', stock: 2, comboItems: [{ productId: 'legacy', quantity: 1 }] }
  ], 'sucursal-central-uuid');
  assert.deepEqual(items, [
    { productId: 'legacy', quantity: 3, operation: 'OUT' },
    { productId: 'split', quantity: 2, operation: 'OUT' }
  ]);
});

test('transfer and adjustment read authoritative branch stock, including legacy central stock', () => {
  assert.equal(branchBalanceFor({ type: 'STANDARD', stock: 5, baseCost: 2 }, 'sucursal-central-uuid').quantity, 5);
  assert.equal(branchBalanceFor({ type: 'STANDARD', stock: 5, baseCost: 2 }, 'sucursal-sur-uuid').quantity, 0);
  assert.deepEqual(branchBalanceFor({ type: 'STANDARD', stockByBranch: { sur: { quantity: 3, averageCost: 4 } } }, 'sur'), { quantity: 3, averageCost: 4 });
  assert.equal(branchBalanceFor({ type: 'SERVICE', stock: 10 }, 'sucursal-central-uuid').quantity, 0);
});

test('purchase XML handles UTF-8 BOM, whitespace before <?xml, small-item tarifa, and liquidacionCompra', () => {
  const bomWrapped = `\uFEFF\n  <?xml version="1.0" encoding="UTF-8"?>\n  <autorizacion><comprobante><![CDATA[\n  <?xml version="1.0" encoding="UTF-8"?>\n  <factura><infoTributaria><ruc>1790012345001</ruc><razonSocial>Proveedor BOM</razonSocial><estab>1</estab><ptoEmi>2</ptoEmi><secuencial>123</secuencial><claveAcceso>${'2'.repeat(49)}</claveAcceso></infoTributaria><infoFactura><fechaEmision>02-12-2026</fechaEmision><identificacionComprador>1754376901</identificacionComprador><totalSinImpuestos>0.05</totalSinImpuestos><totalDescuento>0.00</totalDescuento><totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><baseImponible>0.05</baseImponible><valor>0.01</valor></totalImpuesto></totalConImpuestos><importeTotal>0.06</importeTotal><pagos><pago><formaPago>01</formaPago><total>0.06</total></pago></pagos></infoFactura><detalles><detalle><codigoPrincipal>TINY-1</codigoPrincipal><descripcion>Tornillo</descripcion><cantidad>1</cantidad><precioUnitario>0.05</precioUnitario><descuento>0</descuento><precioTotalSinImpuesto>0.05</precioTotalSinImpuesto><impuestos><impuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><tarifa>15</tarifa><baseImponible>0.05</baseImponible><valor>0.01</valor></impuesto></impuestos></detalle></detalles></factura>]]></comprobante></autorizacion>`;

  const parsed = parsePurchaseInvoiceXml(bomWrapped, [], DOMParser);
  assert.equal(parsed.documentNumber, '001-002-000000123');
  assert.equal(parsed.date, '2026-12-02');
  assert.equal(parsed.items[0].ivaCategory, 15);
  assert.equal(parsed.iva15, 0.01);
  assert.equal(parsed.paymentMethod, 'efectivo');
  assert.equal(matchesCompanyRuc(parsed.receiverRuc, '1754376901001'), true);
  assert.equal(matchesCompanyRuc('0999999999001', '1754376901001'), false);

  const liqXml = `<liquidacionCompra><infoTributaria><ruc>1790012345001</ruc><razonSocial>Emisor Liq</razonSocial><estab>001</estab><ptoEmi>001</ptoEmi><secuencial>000000010</secuencial><claveAcceso>${'3'.repeat(49)}</claveAcceso></infoTributaria><infoLiquidacionCompra><fechaEmision>02/12/2026</fechaEmision><identificacionProveedor>1754376901001</identificacionProveedor><totalSinImpuestos>50.00</totalSinImpuestos><importeTotal>57.50</importeTotal></infoLiquidacionCompra><detalles><detalle><codigoPrincipal>SERV-1</codigoPrincipal><descripcion>Servicio</descripcion><cantidad>1</cantidad><precioUnitario>50</precioUnitario><descuento>0</descuento><precioTotalSinImpuesto>50</precioTotalSinImpuesto><impuestos><impuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><tarifa>15</tarifa><baseImponible>50</baseImponible><valor>7.50</valor></impuesto></impuestos></detalle></detalles></liquidacionCompra>`;
  const parsedLiq = parsePurchaseInvoiceXml(liqXml, [], DOMParser);
  assert.equal(parsedLiq.documentType, 'liquidacion');
  assert.equal(parsedLiq.total, 57.5);
});

test('buildPurchaseCreatedProductPayload preserves exact invoice cost, never invents PVP, and handles INCLUIDO/EXCLUIDO IVA accurately', () => {
  // Sin PVP ingresado: costo exacto, PVP $0 y oculto en POS (no inventa márgenes ni copia el costo)
  const pending = buildPurchaseCreatedProductPayload({
    id: 'prod_1',
    name: 'Cable HDMI 2m',
    sku: 'A1',
    existingSkus: ['SKU-A1'],
    baseCost: 3.45,
    salePriceInput: '',
    taxRate: 15,
    taxMode: 'INCLUIDO',
    fallbackSeed: 123456
  });
  assert.equal(pending.baseCost, 3.45);
  assert.equal(pending.salePrice, 0);
  assert.equal(pending.precio_sin_iva, 0);
  assert.equal(pending.precio_con_iva, 0);
  assert.equal(pending.showInSales, false);
  assert.ok(pending.sku.length >= 3);
  assert.notEqual(pending.sku, 'SKU-A1');

  // Con PVP final $11.50 IVA 15% incluido -> precio_sin_iva = $10.00 exacto
  const incl = buildPurchaseCreatedProductPayload({
    id: 'prod_2',
    name: 'Mouse Pro',
    sku: 'MSE-01',
    baseCost: 6,
    salePriceInput: '11.50',
    taxRate: 15,
    taxMode: 'INCLUIDO'
  });
  assert.equal(incl.baseCost, 6);
  assert.equal(incl.precio_con_iva, 11.5);
  assert.equal(incl.precio_sin_iva, 10);
  assert.equal(incl.salePrice, 10);
  assert.equal(incl.tax_mode, 'INCLUIDO');
  assert.equal(incl.showInSales, true);

  // Con PVP base $10.00 más IVA 15% -> precio_con_iva = $11.50 exacto
  const excl = buildPurchaseCreatedProductPayload({
    id: 'prod_3',
    name: 'Teclado Pro',
    sku: 'TEC-01',
    baseCost: 6,
    salePriceInput: '10',
    taxRate: 15,
    taxMode: 'EXCLUIDO'
  });
  assert.equal(excl.precio_sin_iva, 10);
  assert.equal(excl.precio_con_iva, 11.5);
  assert.equal(excl.tax_mode, 'EXCLUIDO');
  assert.equal(normalizeNewProductSku('X', []), 'SKU-X');
});
