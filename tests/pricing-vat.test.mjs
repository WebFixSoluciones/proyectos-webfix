import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeProduct,
  getProductPricingDisplay,
  makeCartItem,
} from '../src/services/productModel.js';
import { calculateTransactionTotals } from '../src/services/discountCalcService.js';
import { generarFacturaXML } from '../src/services/sriService.js';

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

test('getProductPricingDisplay devuelve desglose transparente para producto INCLUIDO ($151.99)', () => {
  const msiCase = {
    id: 'p_msi',
    sku: 'CS000MSI45',
    name: 'MSI Case MAG PANO 110R PZ',
    type: 'STANDARD',
    baseCost: 98.46,
    salePrice: 132.17,
    precio_sin_iva: 132.1652,
    precio_con_iva: 151.99,
    priceA: 151.99,
    taxRate: 15,
    tarifa_iva: 0.15,
    tax_mode: 'INCLUIDO',
    stock: 1,
  };

  const pricing = getProductPricingDisplay(msiCase);
  assert.equal(pricing.baseCost, 98.46);
  assert.equal(pricing.priceWithoutTax, 132.17);
  assert.equal(pricing.priceWithTax, 151.99);
  assert.equal(pricing.taxAmount, 19.82);
  assert.equal(pricing.taxRatePct, 15);
  assert.equal(pricing.taxMode, 'INCLUIDO');
});

test('getProductPricingDisplay calcula correctamente EXCLUIDO, 0% IVA y productos legacy con precio_con_iva=0', () => {
  const excluded = getProductPricingDisplay({
    id: 'p_excl',
    name: 'Teclado',
    baseCost: 60,
    salePrice: 100,
    taxRate: 15,
    tax_mode: 'EXCLUIDO',
  });
  assert.equal(excluded.priceWithoutTax, 100);
  assert.equal(excluded.priceWithTax, 115);
  assert.equal(excluded.taxAmount, 15);
  assert.equal(excluded.taxMode, 'EXCLUIDO');

  const zeroIva = getProductPricingDisplay({
    id: 'p_zero',
    name: 'Servicio Transporte',
    baseCost: 0,
    salePrice: 5,
    taxRate: 0,
    tarifa_iva: 0,
    tax_mode: 'EXCLUIDO',
  });
  assert.equal(zeroIva.priceWithoutTax, 5);
  assert.equal(zeroIva.priceWithTax, 5);
  assert.equal(zeroIva.taxAmount, 0);
  assert.equal(zeroIva.taxRatePct, 0);

  const legacyZeroGross = getProductPricingDisplay({
    id: 'p_legacy',
    name: 'Producto Legacy',
    baseCost: 10,
    salePrice: 20,
    precio_con_iva: 0,
    taxRate: 15,
    tax_mode: 'EXCLUIDO',
  });
  assert.equal(legacyZeroGross.priceWithoutTax, 20);
  assert.equal(legacyZeroGross.priceWithTax, 23);
  assert.equal(legacyZeroGross.taxAmount, 3);
});

test('POS calcula $151.99 y $36.99 con IVA INCLUIDO sin inflar +$0.01 por doble redondeo', () => {
  const msiCase = normalizeProduct({
    id: 'p_msi',
    name: 'MSI Case MAG PANO 110R PZ',
    salePrice: 132.17,
    precio_sin_iva: 132.1652,
    precio_con_iva: 151.99,
    priceA: 151.99,
    tarifa_iva: 0.15,
    tax_mode: 'INCLUIDO',
  });

  const item1 = makeCartItem(msiCase);
  const res1 = calculateTransactionTotals([item1], null);

  assert.equal(res1.subtotalBruto, 132.17);
  assert.equal(res1.baseImponible, 132.17);
  assert.equal(res1.ivaValor, 19.82);
  assert.equal(res1.total, 151.99);
  assert.equal(res1.items[0].total_linea, 151.99);
  assert.equal(res1.items[0].subtotal_neto_linea, 132.17);
  assert.equal(res1.items[0].iva_linea, 19.82);
  assert.equal('_subtotal_bruto_exact' in res1.items[0], false);
  assert.equal('_precio_digitado' in res1.items[0], false);

  // 2 unidades de $151.99 = $303.98 exactos
  const res2 = calculateTransactionTotals([{ ...item1, quantity: 2 }], null);
  assert.equal(res2.total, 303.98);
  assert.equal(round2(res2.baseImponible + res2.ivaValor), 303.98);

  // $36.99 con IVA 15% incluido (Razer Mouse) -> 32.17 + 4.82 = 36.99 exactos
  const mouse = normalizeProduct({
    id: 'p_razer',
    name: 'Razer Mouse DeathAdder',
    precio_con_iva: 36.99,
    tarifa_iva: 0.15,
    tax_mode: 'INCLUIDO',
  });
  const resMouse = calculateTransactionTotals([makeCartItem(mouse)], null);
  assert.equal(resMouse.baseImponible, 32.17);
  assert.equal(resMouse.ivaValor, 4.82);
  assert.equal(resMouse.total, 36.99);
  assert.equal(resMouse.items[0].total_linea, 36.99);
});

test('Carrito mixto (INCLUIDO 15% + INCLUIDO 15% + 0%) suma PVP exacto sin desvios de centavos', () => {
  const msi = makeCartItem(normalizeProduct({
    id: 'p1', name: 'MSI Case', precio_con_iva: 151.99, tarifa_iva: 0.15, tax_mode: 'INCLUIDO',
  }));
  const razer = makeCartItem(normalizeProduct({
    id: 'p2', name: 'Razer Mouse', precio_con_iva: 36.99, tarifa_iva: 0.15, tax_mode: 'INCLUIDO',
  }));
  const shipping = makeCartItem(normalizeProduct({
    id: 'p3', name: 'Transporte', salePrice: 5.00, tarifa_iva: 0, tax_mode: 'EXCLUIDO',
  }));

  const res = calculateTransactionTotals([msi, razer, shipping], null);
  assert.equal(res.total, 193.98);
  assert.equal(round2(res.baseImponible + res.ivaValor), 193.98);
});

test('generarFacturaXML preserva el PVP exacto $151.99 y cuadra totalSinImpuestos + IVA = importeTotal', () => {
  const msiCase = normalizeProduct({
    id: 'p_msi',
    sku: 'CS000MSI45',
    name: 'MSI Case MAG PANO 110R PZ',
    precio_con_iva: 151.99,
    tarifa_iva: 0.15,
    tax_mode: 'INCLUIDO',
  });
  const calc = calculateTransactionTotals([makeCartItem(msiCase)], null);

  const tx = {
    date: '2026-12-03',
    secuencial: '000000042',
    paymentMethod: 'efectivo',
    baseImponible: calc.baseImponible,
    ivaValor: calc.ivaValor,
    total: calc.total,
    items: calc.items,
  };
  const company = {
    ruc: '1799999999001',
    razonSocial: 'VANDIK COMERCIAL',
    nombreComercial: 'VANDIK',
    direccionMatriz: 'Quito',
    establecimiento: '001',
    puntoEmision: '001',
    ambiente: '1',
    obligadoContabilidad: 'NO',
  };
  const client = {
    name: 'CONSUMIDOR FINAL',
    ruc: '9999999999999',
    tipoIdentificacion: 'consumidor_final',
    direccion: 'Quito',
  };

  const { xml } = generarFacturaXML(company, tx, client, calc.items);
  assert.match(xml, /<totalSinImpuestos>132\.17<\/totalSinImpuestos>/);
  assert.match(xml, /<baseImponible>132\.17<\/baseImponible>/);
  assert.match(xml, /<valor>19\.82<\/valor>/);
  assert.match(xml, /<importeTotal>151\.99<\/importeTotal>/);
  assert.match(xml, /<total>151\.99<\/total>/);
});
