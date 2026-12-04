import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generarFacturaXML,
  resolveContribuyenteRimpe,
  resolveAgenteRetencion,
  resolveContribuyenteEspecial,
  resolveObligadoContabilidad,
  SRI_RIMPE_EMPRENDEDOR,
  SRI_RIMPE_POPULAR,
} from '../src/services/sriService.js';

const baseClient = {
  name: 'CONSUMIDOR FINAL',
  ruc: '9999999999999',
  tipoIdentificacion: 'consumidor_final',
};

const baseInvoice = {
  date: '2026-12-04',
  secuencial: '000000001',
  paymentMethod: 'efectivo',
};

const baseItems = [
  { code: 'SKU-001', name: 'Producto Prueba', quantity: 1, price: 10, ivaPorcentaje: 15, tax_mode: 'EXCLUIDO' },
];

test('VANDIK regression: contribuyenteRimpe="regimen_general" nunca emite <contribuyenteRimpe> invalido en XML', () => {
  const emisorGeneral = {
    ruc: '1751218239001',
    razonSocial: 'VANDIK COMERCIAL',
    nombreComercial: 'VANDIK COMERCIAL',
    direccionMatriz: 'Quito',
    ambiente: '2',
    establecimiento: '001',
    puntoEmision: '002',
    obligadoContabilidad: false,
    agenteRetencion: false,
    contribuyenteEspecial: '',
    contribuyenteTipo: 'general',
    rucRegimen: 'Régimen General',
    contribuyenteRimpe: 'regimen_general',
  };

  assert.equal(resolveContribuyenteRimpe(emisorGeneral), '');
  const { xml } = generarFacturaXML(emisorGeneral, baseInvoice, baseClient, baseItems);
  assert.doesNotMatch(xml, /<contribuyenteRimpe>/);
  assert.doesNotMatch(xml, /regimen_general/);
});

test('Emisor RIMPE con contribuyenteRimpe legacy="regimen_general" emite el literal XSD oficial del SRI', () => {
  const emisorRimpe = {
    ruc: '1751218239001',
    razonSocial: 'VANDIK COMERCIAL',
    direccionMatriz: 'Quito',
    ambiente: '2',
    establecimiento: '001',
    puntoEmision: '002',
    rucRegimen: 'RIMPE Emprendedor',
    contribuyenteTipo: 'rimpe_emprendedor',
    contribuyenteRimpe: 'regimen_general',
  };

  assert.equal(resolveContribuyenteRimpe(emisorRimpe), SRI_RIMPE_EMPRENDEDOR);
  const { xml } = generarFacturaXML(emisorRimpe, baseInvoice, baseClient, baseItems);
  assert.match(xml, new RegExp(`<contribuyenteRimpe>${SRI_RIMPE_EMPRENDEDOR}</contribuyenteRimpe>`));

  const emisorPopular = {
    ...emisorRimpe,
    rucRegimen: 'RIMPE Negocio Popular',
    contribuyenteTipo: 'rimpe_popular',
  };
  assert.equal(resolveContribuyenteRimpe(emisorPopular), SRI_RIMPE_POPULAR);
  const { xml: xmlPop } = generarFacturaXML(emisorPopular, baseInvoice, baseClient, baseItems);
  assert.match(xmlPop, new RegExp(`<contribuyenteRimpe>${SRI_RIMPE_POPULAR}</contribuyenteRimpe>`));
});

test('Booleanos y valores no validos en agenteRetencion, contribuyenteEspecial y obligadoContabilidad respetan XSD SRI', () => {
  // contribuyenteEspecial=true sin resolucion no debe emitir <contribuyenteEspecial>true</contribuyenteEspecial>
  assert.equal(resolveContribuyenteEspecial({ contribuyenteEspecial: true, especialResolucion: '' }), '');
  assert.equal(resolveContribuyenteEspecial({ contribuyenteEspecial: 'NO' }), '');
  assert.equal(resolveContribuyenteEspecial({ contribuyenteEspecial: '12' }), ''); // < 3 chars
  assert.equal(resolveContribuyenteEspecial({ contribuyenteEspecial: true, especialResolucion: '005368' }), '005368');

  // agenteRetencion=true con agenteResolucion='1' emite '1'; false omite
  assert.equal(resolveAgenteRetencion({ agenteRetencion: false, agenteResolucion: '1' }), '');
  assert.equal(resolveAgenteRetencion({ agenteRetencion: true, agenteResolucion: '' }), '');
  assert.equal(resolveAgenteRetencion({ agenteRetencion: true, agenteResolucion: 'NAC-0001' }), '0001');
  assert.equal(resolveAgenteRetencion({ agenteRetencion: '1' }), '1');

  // obligadoContabilidad maneja strings 'NO' y booleanos sin confundir truthy
  assert.equal(resolveObligadoContabilidad('NO'), 'NO');
  assert.equal(resolveObligadoContabilidad(false), 'NO');
  assert.equal(resolveObligadoContabilidad('SI'), 'SI');
  assert.equal(resolveObligadoContabilidad(true), 'SI');

  const { xml } = generarFacturaXML(
    {
      ruc: '1751218239001',
      razonSocial: 'VANDIK\nCOMERCIAL',
      direccionMatriz: 'Av. Principal\nPiso 2\tQuito',
      ambiente: '2',
      establecimiento: '001',
      puntoEmision: '002',
      obligadoContabilidad: 'NO',
      agenteRetencion: true,
      agenteResolucion: '1',
      contribuyenteEspecial: true,
      especialResolucion: '',
    },
    baseInvoice,
    baseClient,
    [
      {
        code: 'SKU-DEMASIADO-LARGO-1234567890-EXTRA',
        name: 'Producto con\nsalto de linea',
        quantity: 1,
        price: 10,
        ivaPorcentaje: 15,
        tax_mode: 'EXCLUIDO',
      },
    ]
  );

  assert.match(xml, /<razonSocial>VANDIK COMERCIAL<\/razonSocial>/);
  assert.match(xml, /<dirMatriz>Av\. Principal Piso 2 Quito<\/dirMatriz>/);
  assert.match(xml, /<obligadoContabilidad>NO<\/obligadoContabilidad>/);
  assert.match(xml, /<agenteRetencion>1<\/agenteRetencion>/);
  assert.doesNotMatch(xml, /<contribuyenteEspecial>/);
  assert.match(xml, /<codigoPrincipal>SKU-DEMASIADO-LARGO-12345<\/codigoPrincipal>/);
  assert.match(xml, /<descripcion>Producto con salto de linea<\/descripcion>/);
});
