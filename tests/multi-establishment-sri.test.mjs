import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeEstablishments,
  normalizeEmissionPoints,
  resolveEmitterForEmission,
  buildSequenceScope,
} from '../src/modules/sri/domain/emissionPoints.js';
import { generarFacturaXML } from '../src/services/sriService.js';
import { reserveSriEmission } from '../src/services/sriEmission.js';

const multiBranchCompany = {
  ruc: '1751218239001',
  razonSocial: 'VANDIK REPRESENTACIONES CIA. LTDA.',
  nombreComercial: 'VANDIK MATRIZ',
  direccionMatriz: 'Av. Matriz 100, Quito',
  telefonoContacto: '022000001',
  ciudad: 'Quito',
  ambiente: '2',
  establecimiento: '001',
  puntoEmision: '001',
  obligadoContabilidad: false,
  contribuyenteTipo: 'general',
  rucRegimen: 'Régimen General',
  secuencialFactura: 15,
  sucursales: [
    {
      codigo: '001',
      nombre: 'VANDIK MATRIZ',
      direccion: 'Av. Matriz 100, Quito',
      telefono: '022000001',
      ciudad: 'Quito',
      activa: true,
      bodegas: ['Bodega Matriz'],
    },
    {
      codigo: '002',
      nombre: 'VANDIK COMERCIAL 2',
      direccion: 'Av. Sur 456, Quito',
      telefono: '022000002',
      ciudad: 'Quito',
      activa: true,
      bodegas: ['Bodega Comercial 2'],
    },
    {
      codigo: '003',
      nombre: 'VANDIK GUAYAQUIL',
      direccion: 'Av. 9 de Octubre 789, Guayaquil',
      telefono: '042000003',
      ciudad: 'Guayaquil',
      activa: true,
      bodegas: ['Bodega Guayaquil'],
    },
  ],
};

test('normalizeEstablishments y normalizeEmissionPoints crean puntos por cada establecimiento activo', () => {
  const ests = normalizeEstablishments(multiBranchCompany);
  assert.equal(ests.length, 3);
  assert.deepEqual(ests.map((e) => e.codigo), ['001', '002', '003']);

  const points = normalizeEmissionPoints(multiBranchCompany);
  assert.deepEqual(
    points.map((p) => `${p.estab}-${p.ptoEmi}`),
    ['001-001', '002-001', '003-001']
  );

  const ep2 = points.find((p) => p.estab === '002');
  assert.equal(ep2.nombreComercial, 'VANDIK COMERCIAL 2');
  assert.equal(ep2.direccion, 'Av. Sur 456, Quito');
});

test('resolveEmitterForEmission y generarFacturaXML emiten con el nombre comercial y direccion del establecimiento 002', () => {
  const resolved = resolveEmitterForEmission(multiBranchCompany, { estab: '002', ptoEmi: '001' });
  assert.equal(resolved.establecimiento, '002');
  assert.equal(resolved.puntoEmision, '001');
  assert.equal(resolved.nombreComercial, 'VANDIK COMERCIAL 2');
  assert.equal(resolved.direccionMatriz, 'Av. Matriz 100, Quito');
  assert.equal(resolved.dirEstablecimiento, 'Av. Sur 456, Quito');
  assert.equal(resolved.telefonoContacto, '022000002');

  const { xml, claveAcceso } = generarFacturaXML(
    multiBranchCompany,
    { date: '2026-12-04', secuencial: '1', establecimiento: '002', puntoEmision: '001', paymentMethod: 'efectivo' },
    { name: 'CONSUMIDOR FINAL', ruc: '9999999999999', tipoIdentificacion: 'consumidor_final' },
    [{ code: 'P1', name: 'Case MSI', quantity: 1, price: 151.99, tarifa_iva: 0.15, tax_mode: 'INCLUIDO' }]
  );

  assert.equal(claveAcceso.length, 49);
  // Serie estab+ptoEmi ocupa posiciones 24..30 de la clave de acceso
  assert.equal(claveAcceso.slice(24, 30), '002001');
  assert.match(xml, /<estab>002<\/estab>/);
  assert.match(xml, /<ptoEmi>001<\/ptoEmi>/);
  assert.match(xml, /<razonSocial>VANDIK REPRESENTACIONES CIA\. LTDA\.<\/razonSocial>/);
  assert.match(xml, /<nombreComercial>VANDIK COMERCIAL 2<\/nombreComercial>/);
  assert.match(xml, /<dirMatriz>Av\. Matriz 100, Quito<\/dirMatriz>/);
  assert.match(xml, /<dirEstablecimiento>Av\. Sur 456, Quito<\/dirEstablecimiento>/);
});

test('reserveSriEmission mantiene secuenciales independientes y emisor propio por establecimiento (001-001 vs 002-001)', async () => {
  const store = new Map();
  const configPath = 'artifacts/vandik/public/data/finances_settings/config';
  store.set(configPath, structuredClone(multiBranchCompany));

  const api = {
    doc: (_db, ...segs) => ({ path: segs.join('/') }),
    runTransaction: async (_db, fn) => {
      const tx = {
        get: async (ref) => ({
          exists: () => store.has(ref.path),
          data: () => structuredClone(store.get(ref.path)),
        }),
        set: (ref, data) => store.set(ref.path, structuredClone(data)),
        update: (ref, patch) => store.set(ref.path, { ...(store.get(ref.path) || {}), ...patch }),
      };
      return fn(tx);
    },
  };

  // Emitir en Establecimiento 002-001 (debe empezar en secuencial 1 independiente del 15 de la Matriz 001-001)
  const res2 = await reserveSriEmission({
    db: {},
    appId: 'vandik',
    docId: 'tx_estab2_1',
    secKey: 'secuencialFactura',
    emissionPointOverride: { estab: '002', ptoEmi: '001' },
    api,
    build: (config, secuencial) => {
      const { xml, claveAcceso } = generarFacturaXML(
        config,
        { date: '2026-12-04', secuencial, paymentMethod: 'efectivo' },
        { name: 'CONSUMIDOR FINAL', ruc: '9999999999999' },
        [{ code: 'P1', name: 'Mouse', quantity: 1, price: 20, tarifa_iva: 0.15, tax_mode: 'EXCLUIDO' }]
      );
      return { id: 'tx_estab2_1', claveAcceso, xml, secuencial, configUsed: config };
    },
  });

  assert.equal(res2.created, true);
  assert.equal(res2.document.secuencial, '1');
  assert.equal(res2.config.nombreComercial, 'VANDIK COMERCIAL 2');
  assert.equal(res2.config.dirEstablecimiento, 'Av. Sur 456, Quito');
  assert.match(res2.document.xml, /<nombreComercial>VANDIK COMERCIAL 2<\/nombreComercial>/);
  assert.match(res2.document.xml, /<dirEstablecimiento>Av\. Sur 456, Quito<\/dirEstablecimiento>/);

  // El secuencial global de Matriz (15) NO se tocó, y el contador de 002-001 avanzó a 2
  assert.equal(store.get(configPath).secuencialFactura, 15);
  const scope2 = buildSequenceScope({
    ruc: multiBranchCompany.ruc,
    ambiente: '2',
    secKey: 'secuencialFactura',
    estab: '002',
    ptoEmi: '001',
  });
  assert.equal(store.get(`artifacts/vandik/public/data/sri_sequences/${scope2}`).next, 2);

  // Emitir ahora en Matriz 001-001 debe usar su propio secuencial 15 y nombre comercial VANDIK MATRIZ
  const res1 = await reserveSriEmission({
    db: {},
    appId: 'vandik',
    docId: 'tx_estab1_1',
    secKey: 'secuencialFactura',
    emissionPointOverride: { estab: '001', ptoEmi: '001' },
    api,
    build: (config, secuencial) => {
      const { xml, claveAcceso } = generarFacturaXML(
        config,
        { date: '2026-12-04', secuencial, paymentMethod: 'efectivo' },
        { name: 'CONSUMIDOR FINAL', ruc: '9999999999999' },
        [{ code: 'P1', name: 'Mouse', quantity: 1, price: 20, tarifa_iva: 0.15, tax_mode: 'EXCLUIDO' }]
      );
      return { id: 'tx_estab1_1', claveAcceso, xml, secuencial };
    },
  });

  assert.equal(res1.document.secuencial, '15');
  assert.match(res1.document.xml, /<nombreComercial>VANDIK MATRIZ<\/nombreComercial>/);
  assert.match(res1.document.xml, /<dirEstablecimiento>Av\. Matriz 100, Quito<\/dirEstablecimiento>/);
  assert.equal(store.get(configPath).secuencialFactura, 16);
});
