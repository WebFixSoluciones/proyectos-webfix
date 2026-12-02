import { cleanXmlSource, matchesCompanyRuc } from './purchaseXml.js';

const nodeText = (parent, tag) => parent?.getElementsByTagName(tag)?.[0]?.textContent?.trim() || '';

function mismatch(message) {
  const error = new Error(message);
  error.code = 'PURCHASE_SRI_MISMATCH';
  throw error;
}

export function verifyPurchaseSriXml(signedXml, expected, Parser = DOMParser) {
  const cleaned = cleanXmlSource(signedXml);
  let xml = new Parser().parseFromString(cleaned, 'text/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('El XML autorizado no se pudo leer.');
  if (!xml.getElementsByTagName('infoTributaria').length) {
    const inner = cleanXmlSource(nodeText(xml, 'comprobante'));
    if (inner) xml = new Parser().parseFromString(inner, 'text/xml');
  }
  const tributaria = xml.getElementsByTagName('infoTributaria')[0];
  const factura = xml.getElementsByTagName('infoFactura')[0] || xml.getElementsByTagName('infoLiquidacionCompra')[0];
  if (!tributaria || !factura) throw new Error('El XML autorizado no corresponde a una factura.');

  const claveAcceso = nodeText(tributaria, 'claveAcceso').replace(/\D/g, '');
  const supplierRuc = nodeText(tributaria, 'ruc').replace(/\D/g, '');
  const receiverRuc = (nodeText(factura, 'identificacionComprador') || nodeText(factura, 'identificacionProveedor')).replace(/\D/g, '');
  const estab = nodeText(tributaria, 'estab').replace(/\D/g, '').padStart(3, '0');
  const ptoEmi = nodeText(tributaria, 'ptoEmi').replace(/\D/g, '').padStart(3, '0');
  const secuencial = nodeText(tributaria, 'secuencial').replace(/\D/g, '').padStart(9, '0');
  const documentNumber = `${estab}-${ptoEmi}-${secuencial}`;
  const total = Number(nodeText(factura, 'importeTotal'));

  if (claveAcceso !== String(expected.claveAcceso || '').replace(/\D/g, '')) mismatch('La clave del XML SRI no coincide con la compra.');
  if (!matchesCompanyRuc(receiverRuc, expected.companyRuc)) mismatch('El SRI no confirma a esta empresa como receptora de la factura.');
  if (expected.supplierRuc && supplierRuc !== String(expected.supplierRuc).replace(/\D/g, '')) mismatch('El RUC del proveedor no coincide con el SRI.');
  if (expected.documentNumber && documentNumber !== expected.documentNumber) mismatch('El número de factura no coincide con el SRI.');
  if (!Number.isFinite(total) || Math.abs(total - Number(expected.total)) > 0.01) mismatch('El total de la compra no coincide con el SRI.');

  return { claveAcceso, supplierRuc, receiverRuc, documentNumber, total };
}
