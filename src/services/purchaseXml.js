import { tracksStock } from './productModel.js';

const text = (parent, tag) => parent?.getElementsByTagName(tag)?.[0]?.textContent?.trim() || '';

const SRI_IVA_BY_CODE = {
  '0': 0,
  '2': 12,
  '3': 14,
  '4': 15,
  '5': 5,
  '6': 0,
  '7': 0,
  '8': 8,
  '10': 13
};

const SRI_PAYMENT_METHOD_BY_CODE = {
  '01': 'efectivo',
  '15': 'transferencia',
  '16': 'tarjeta',
  '17': 'transferencia',
  '18': 'tarjeta',
  '19': 'tarjeta',
  '20': 'transferencia',
  '21': 'credito'
};

export function cleanXmlSource(raw) {
  let s = String(raw || '').replace(/^\uFEFF/, '').trim();
  const firstTag = s.indexOf('<');
  if (firstTag > 0) s = s.slice(firstTag);
  return s;
}

export function matchesCompanyRuc(receiverId, companyRuc) {
  const rec = String(receiverId || '').replace(/\D/g, '');
  const comp = String(companyRuc || '').replace(/\D/g, '');
  if (!rec || !comp) return false;
  if (rec === comp) return true;
  // Persona natural en Ecuador: factura emitida a cédula (10 dígitos) cuando la empresa tiene RUC (13 dígitos = cédula + 001), o viceversa
  if (rec.length === 10 && comp.length === 13 && comp.startsWith(rec) && comp.endsWith('001')) return true;
  if (comp.length === 10 && rec.length === 13 && rec.startsWith(comp) && rec.endsWith('001')) return true;
  return false;
}

function parseNum(value) {
  const clean = String(value ?? '').trim().replace(',', '.');
  const num = Number(clean);
  return Number.isFinite(num) ? num : NaN;
}

function resolveIvaRate(taxes) {
  for (const tax of taxes) {
    const tarifaRaw = text(tax, 'tarifa');
    if (tarifaRaw !== '') {
      const tarifaNum = Math.round(parseNum(tarifaRaw));
      if (Number.isFinite(tarifaNum) && [0, 5, 8, 12, 13, 14, 15].includes(tarifaNum)) {
        return tarifaNum;
      }
    }
    const codePct = text(tax, 'codigoPorcentaje');
    if (codePct && Object.prototype.hasOwnProperty.call(SRI_IVA_BY_CODE, codePct)) {
      return SRI_IVA_BY_CODE[codePct];
    }
  }
  const taxBase = taxes.reduce((sum, tax) => sum + (parseNum(text(tax, 'baseImponible')) || 0), 0);
  const taxValue = taxes.reduce((sum, tax) => sum + (parseNum(text(tax, 'valor')) || 0), 0);
  if (taxBase > 0 && taxValue > 0) {
    const rawRate = (taxValue / taxBase) * 100;
    const candidates = [0, 5, 8, 12, 13, 14, 15];
    const nearest = candidates.reduce((best, c) => (Math.abs(c - rawRate) < Math.abs(best - rawRate) ? c : best), 0);
    if (Math.abs(nearest - rawRate) <= 1.5) return nearest;
  }
  return 0;
}

export function parsePurchaseInvoiceXml(source, products = [], Parser = DOMParser) {
  const cleanedSource = cleanXmlSource(source);
  if (!cleanedSource) throw new Error('El archivo XML está vacío.');
  let xml = new Parser().parseFromString(cleanedSource, 'text/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('El archivo XML no se pudo leer. Verifica que no esté corrupto.');
  if (!xml.getElementsByTagName('infoTributaria').length) {
    const inner = cleanXmlSource(text(xml, 'comprobante'));
    if (inner) {
      xml = new Parser().parseFromString(inner, 'text/xml');
      if (xml.getElementsByTagName('parsererror').length) {
        throw new Error('El comprobante interno dentro de la autorización XML no se pudo leer.');
      }
    }
  }
  const tributaria = xml.getElementsByTagName('infoTributaria')[0];
  const factura = xml.getElementsByTagName('infoFactura')[0];
  const liquidacion = !factura ? xml.getElementsByTagName('infoLiquidacionCompra')[0] : null;
  const infoDoc = factura || liquidacion;
  if (!tributaria || !infoDoc) throw new Error('Selecciona un XML de factura o liquidación de compra del SRI.');

  const supplierRuc = text(tributaria, 'ruc').replace(/\D/g, '');
  const estabRaw = text(tributaria, 'estab').replace(/\D/g, '');
  const ptoEmiRaw = text(tributaria, 'ptoEmi').replace(/\D/g, '');
  const secRaw = text(tributaria, 'secuencial').replace(/\D/g, '');
  const estab = estabRaw ? estabRaw.padStart(3, '0') : '';
  const ptoEmi = ptoEmiRaw ? ptoEmiRaw.padStart(3, '0') : '';
  const secuencial = secRaw ? secRaw.padStart(9, '0') : '';
  const documentNumber = [estab, ptoEmi, secuencial].join('-');
  const claveAcceso = text(tributaria, 'claveAcceso').replace(/\D/g, '');

  const rawDate = text(infoDoc, 'fechaEmision');
  let date = rawDate;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) {
    date = `${rawDate.slice(6)}-${rawDate.slice(3, 5)}-${rawDate.slice(0, 2)}`;
  } else if (/^\d{2}-\d{2}-\d{4}$/.test(rawDate)) {
    date = `${rawDate.slice(6)}-${rawDate.slice(3, 5)}-${rawDate.slice(0, 2)}`;
  }

  const total = parseNum(text(infoDoc, 'importeTotal'));
  const baseImponible = parseNum(text(infoDoc, 'totalSinImpuestos'));
  const descuento = parseNum(text(infoDoc, 'totalDescuento')) || 0;
  if (!supplierRuc || !/^\d{3}-\d{3}-\d{9}$/.test(documentNumber) ||
      !Number.isFinite(total) || total <= 0 || !Number.isFinite(baseImponible) || baseImponible < 0) {
    throw new Error('El XML no contiene una factura válida (revisa RUC, secuencial y total).');
  }

  const bySku = new Map(
    products
      .filter(product => product.sku && tracksStock(product))
      .map(product => [String(product.sku).trim().toUpperCase(), product])
  );
  const items = [...xml.getElementsByTagName('detalle')].map(detail => {
    const code = text(detail, 'codigoPrincipal') || text(detail, 'codigoAuxiliar');
    const matched = bySku.get(code.toUpperCase());
    const quantity = parseNum(text(detail, 'cantidad'));
    const price = parseNum(text(detail, 'precioUnitario'));
    const discount = parseNum(text(detail, 'descuento') || '0');
    const subtotalRaw = parseNum(text(detail, 'precioTotalSinImpuesto'));
    const subtotal = Number.isFinite(subtotalRaw)
      ? subtotalRaw
      : Number(Math.max(0, quantity * price - discount).toFixed(2));
    const taxes = [...detail.getElementsByTagName('impuesto')].filter(tax => !text(tax, 'codigo') || text(tax, 'codigo') === '2');
    const ivaCategory = resolveIvaRate(taxes);
    if (![quantity, price, discount, subtotal].every(Number.isFinite) || quantity <= 0 || price < 0 || subtotal < 0) {
      throw new Error('El XML contiene una línea con cantidad o costo inválido.');
    }
    return {
      productId: matched?.id || '',
      name: text(detail, 'descripcion') || matched?.name || code || 'Ítem sin descripción',
      sku: matched?.sku || code,
      quantity,
      price,
      discount,
      subtotal,
      ivaCategory,
      unmatched: !matched
    };
  });

  const summaryTaxes = [...infoDoc.getElementsByTagName('totalImpuesto')];
  const detailTaxes = [...xml.getElementsByTagName('detalle')].flatMap(detail => [...detail.getElementsByTagName('impuesto')]);
  const sourceTaxes = summaryTaxes.length ? summaryTaxes : detailTaxes;
  const vatTaxes = sourceTaxes.filter(tax => !text(tax, 'codigo') || text(tax, 'codigo') === '2');

  let iva5 = 0;
  let iva12 = 0;
  let iva15 = 0;
  let ivaValor = 0;

  if (sourceTaxes.length) {
    for (const tax of vatTaxes) {
      const val = parseNum(text(tax, 'valor')) || 0;
      ivaValor += val;
      const rate = resolveIvaRate([tax]);
      if (rate === 5) iva5 += val;
      else if (rate === 12) iva12 += val;
      else if (rate === 15) iva15 += val;
    }
  } else {
    ivaValor = Math.max(0, total - baseImponible);
  }

  ivaValor = Number(ivaValor.toFixed(2));
  iva5 = Number(iva5.toFixed(2));
  iva12 = Number(iva12.toFixed(2));
  iva15 = Number(iva15.toFixed(2));

  const pagoEl = infoDoc.getElementsByTagName('pago')?.[0];
  const formaPagoCode = pagoEl ? text(pagoEl, 'formaPago') : '';
  const paymentMethod = SRI_PAYMENT_METHOD_BY_CODE[formaPagoCode] || 'transferencia';

  const receiverRuc = (
    text(infoDoc, 'identificacionComprador') ||
    text(infoDoc, 'identificacionProveedor') ||
    ''
  ).replace(/\D/g, '');

  return {
    documentType: liquidacion ? 'liquidacion' : 'factura',
    documentNumber,
    claveAcceso,
    date,
    supplierRuc,
    supplierName: text(tributaria, 'razonSocial') || text(tributaria, 'nombreComercial'),
    receiverRuc,
    items,
    baseImponible,
    descuento: Number(descuento.toFixed(2)),
    ivaValor,
    iva5,
    iva12,
    iva15,
    otrosImpuestos: Number(Math.max(0, total - baseImponible - ivaValor).toFixed(2)),
    total,
    paymentMethod,
    xmlContent: cleanedSource
  };
}
