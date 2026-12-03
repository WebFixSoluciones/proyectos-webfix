import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateTransactionTotals,
  describeDiscountRule,
  doesPromotionMatchProduct,
  getDiscountLiveStatus,
} from '../src/services/discountCalcService.js';

const fixedNow = new Date('2026-12-03T17:30:00-05:00'); // Jueves 17:30 Ecuador

test('NXM promotion (3x2 and 2x1) discounts exact free units per complete block', () => {
  const promo3x2 = {
    id: 'nxm_3x2',
    activo: true,
    metodo: 'NXM',
    lleva_cantidad: 3,
    paga_cantidad: 2,
    tipo_valor: 'PORCENTAJE',
    valor: 0,
  };

  // 2 unidades: no completa bloque de 3 -> sin descuento ($20)
  const r2 = calculateTransactionTotals([{ price: 10, quantity: 2, taxRate: 0, descuento_objeto: promo3x2 }], null, fixedNow);
  assert.equal(r2.descuentosProducto, 0);
  assert.equal(r2.total, 20);

  // 3 unidades: lleva 3, paga 2 -> descuento $10, total $20
  const r3 = calculateTransactionTotals([{ price: 10, quantity: 3, taxRate: 0, descuento_objeto: promo3x2 }], null, fixedNow);
  assert.equal(r3.descuentosProducto, 10);
  assert.equal(r3.total, 20);

  // 6 unidades: 2 bloques -> 2 gratis ($20 desc), paga 4 ($40)
  const r6 = calculateTransactionTotals([{ price: 10, quantity: 6, taxRate: 0, descuento_objeto: promo3x2 }], null, fixedNow);
  assert.equal(r6.descuentosProducto, 20);
  assert.equal(r6.total, 40);
});

test('SEGUNDA_UNIDAD (2nd unit 50% off) discounts only every 2nd unit', () => {
  const promo2da = {
    id: 'seg_50',
    activo: true,
    metodo: 'SEGUNDA_UNIDAD',
    cantidad_volumen: 2,
    tipo_valor: 'PORCENTAJE',
    valor: 50,
  };

  // 1 unidad: sin descuento ($20)
  const r1 = calculateTransactionTotals([{ price: 20, quantity: 1, taxRate: 0, descuento_objeto: promo2da }], null, fixedNow);
  assert.equal(r1.total, 20);

  // 2 unidades: 20 + 10 = $30 ($10 descuento)
  const r2 = calculateTransactionTotals([{ price: 20, quantity: 2, taxRate: 0, descuento_objeto: promo2da }], null, fixedNow);
  assert.equal(r2.descuentosProducto, 10);
  assert.equal(r2.total, 30);

  // 4 unidades: 2 pares -> $20 de descuento, total $60
  const r4 = calculateTransactionTotals([{ price: 20, quantity: 4, taxRate: 0, descuento_objeto: promo2da }], null, fixedNow);
  assert.equal(r4.descuentosProducto, 20);
  assert.equal(r4.total, 60);
});

test('PRECIO_ESPECIAL applies special unit price from volume threshold and respects cap', () => {
  const wholesale = {
    id: 'special_6',
    activo: true,
    metodo: 'PRECIO_ESPECIAL',
    cantidad_volumen: 6,
    tipo_valor: 'MONTO_FIJO',
    valor: 8,
  };

  // 5 unidades: precio regular $10 -> $50
  const r5 = calculateTransactionTotals([{ price: 10, quantity: 5, taxRate: 0, descuento_objeto: wholesale }], null, fixedNow);
  assert.equal(r5.total, 50);

  // 6 unidades: precio especial $8 c/u -> $48 ($12 descuento)
  const r6 = calculateTransactionTotals([{ price: 10, quantity: 6, taxRate: 0, descuento_objeto: wholesale }], null, fixedNow);
  assert.equal(r6.descuentosProducto, 12);
  assert.equal(r6.total, 48);

  // Tope máximo de descuento en porcentaje (50% sobre $100 = $50, pero tope = $15)
  const capped = {
    id: 'capped_50',
    activo: true,
    metodo: 'SIEMPRE',
    tipo_valor: 'PORCENTAJE',
    valor: 50,
    tope_descuento: 15,
  };
  const rCap = calculateTransactionTotals([{ price: 100, quantity: 1, taxRate: 0, descuento_objeto: capped }], null, fixedNow);
  assert.equal(rCap.descuentosProducto, 15);
  assert.equal(rCap.total, 85);
});

test('sale-level discount enforces monto_minimo and tope_descuento', () => {
  const saleRule = {
    id: 'sale_min_80',
    activo: true,
    alcance: 'VENTA',
    metodo: 'SIEMPRE',
    tipo_valor: 'PORCENTAJE',
    valor: 20,
    monto_minimo: 80,
    tope_descuento: 25,
  };

  // $50 < $80 -> no se activa
  const under = calculateTransactionTotals([{ price: 50, quantity: 1, taxRate: 0 }], saleRule, fixedNow);
  assert.equal(under.descuentoVenta, 0);
  assert.equal(under.total, 50);

  // $200 >= $80 -> 20% sería $40, tope $25 -> total $175
  const over = calculateTransactionTotals([{ price: 200, quantity: 1, taxRate: 0 }], saleRule, fixedNow);
  assert.equal(over.descuentoVenta, 25);
  assert.equal(over.total, 175);
});

test('doesPromotionMatchProduct supports multiple products, brand, category, full catalog and Happy Hour schedule', () => {
  const product = { id: 'p1', categoria: 'Calzado', marca: 'Nike' };
  const happyHourBrand = {
    activo: true,
    alcance_aplicacion: 'MARCA',
    target_id: 'Nike',
    fecha_inicio: '2026-12-01',
    fecha_fin: '2026-12-31',
    dias_validos: ['JUE', 'VIE'],
    activo_24h: false,
    hora_inicio: '16:00',
    hora_fin: '19:00',
  };

  // Jueves 17:30 -> activo
  assert.equal(doesPromotionMatchProduct(happyHourBrand, product, { productId: 'p1' }, fixedNow), true);
  // Jueves 14:00 -> fuera de horario
  assert.equal(
    doesPromotionMatchProduct(happyHourBrand, product, { productId: 'p1' }, new Date('2026-12-03T14:00:00-05:00')),
    false
  );

  // Selección múltiple
  const multi = {
    activo: true,
    alcance_aplicacion: 'PRODUCTOS_MULTIPLES',
    target_ids: ['p1', 'p2'],
    fecha_inicio: '2026-12-01',
    fecha_fin: '2026-12-31',
  };
  assert.equal(doesPromotionMatchProduct(multi, product, { productId: 'p1' }, fixedNow), true);
  assert.equal(doesPromotionMatchProduct(multi, { id: 'p9' }, { productId: 'p9' }, fixedNow), false);

  // Descripciones y estados en vivo
  assert.match(describeDiscountRule({ metodo: 'NXM', lleva_cantidad: 3, paga_cantidad: 2 }), /3x2/);
  assert.equal(getDiscountLiveStatus({ activo: false }, fixedNow).code, 'inactivo');
  assert.equal(getDiscountLiveStatus({ activo: true, fecha_inicio: '2026-12-10', fecha_fin: '2026-12-20' }, fixedNow).code, 'programado');
  assert.equal(getDiscountLiveStatus({ activo: true, fecha_inicio: '2026-11-01', fecha_fin: '2026-11-30' }, fixedNow).code, 'vencido');
  assert.equal(getDiscountLiveStatus({ activo: true, fecha_inicio: '2026-12-01', fecha_fin: '2026-12-31' }, fixedNow).code, 'vigente');
});
