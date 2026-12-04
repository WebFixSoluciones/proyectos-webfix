import { parseSriAuthorization } from './sriAuthorization.js';
import { invoiceDescription } from './invoiceLine.js';
import { calculateTransactionTotals } from './discountCalcService.js';
import { resolveEmitterForEmission } from '../modules/sri/domain/emissionPoints.js';
/**
 * Servicio del Core SRI (Ecuador)
 * Maneja validaciones tributarias, generación de clave de acceso, estructura XML y estados del SRI.
 */

// Helpers para obtener la fecha y hora oficial de Ecuador (GMT-5, America/Guayaquil)
// Ecuador NO tiene horario de verano (DST), siempre UTC-5.
// Se usa desplazamiento manual en lugar de Intl.DateTimeFormat para garantizar
// el resultado correcto incluso cuando el servidor/navegador corre en UTC u otro huso.

export function getEcuadorDateString(d = new Date()) {
  const dateObj = d instanceof Date ? d : new Date(d);
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(dateObj);
}

export function getEcuadorTimeString(d = new Date()) {
  const dateObj = d instanceof Date ? d : new Date(d);
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  return formatter.format(dateObj);
}

export function getEcuadorDateTimeString(d = new Date()) {
  const dateStr = getEcuadorDateString(d).split('-').reverse().join('/');
  const timeStr = getEcuadorTimeString(d);
  return `${dateStr} ${timeStr}`;
}

// Sanitizador estricto de número de identificación (RUC, Cédula, Pasaporte)
// Elimina espacios en blanco iniciales, finales e intermedios, saltos de línea y tabulaciones
export function limpiarIdentificacion(identificacion) {
  if (!identificacion) return '';
  return String(identificacion).replace(/\s+/g, '').trim();
}

// Validador de RUC / CI Ecuatoriano
export function validarIdentificacion(identificacion, tipoIdentificacion = '', isValidated = false) {
  if (!identificacion) return false;
  const clean = limpiarIdentificacion(identificacion);
  if (clean === '9999999999999') return true; // Consumidor Final es válido de inmediato

  // Omitir validación local si es pasaporte o extranjero
  const cleanTipo = String(tipoIdentificacion || '').toLowerCase().trim();
  if (
    cleanTipo === 'pasaporte' || 
    cleanTipo === '06' || 
    cleanTipo === 'exterior' || 
    cleanTipo === '08'
  ) {
    return clean.length >= 3;
  }

  // Para Cédula (10 dígitos) o RUC (13 dígitos), todos los caracteres deben ser numéricos
  if (!/^\d+$/.test(clean)) return false;

  const len = clean.length;
  // Cédula debe tener 10 dígitos y RUC 13 dígitos
  if (len !== 10 && len !== 13) return false;

  // Para RUC de 13 dígitos, los últimos 3 dígitos son el establecimiento (001..999, nunca 000)
  const establecimiento = len === 13 ? clean.substring(10, 13) : '';
  if (len === 13 && establecimiento === '000') {
    return false;
  }

  // Si fue validado externamente (ej: consulta autoritativa SRI), comprobar estructura básica
  if (isValidated === true || isValidated === 'true') {
    return true;
  }

  // Tomar los primeros 10 dígitos (que corresponden a la cédula o base del RUC)
  const cedula = clean.substring(0, 10);
  const provincia = parseInt(cedula.substring(0, 2), 10);
  // Provincias 01..24 y 30 (ecuatorianos / entidades registradas en el exterior según SRI)
  if ((provincia < 1 || provincia > 24) && provincia !== 30) return false;

  const tercerDigito = parseInt(cedula.substring(2, 3), 10);

  // RUC para sociedades privadas, S.A.S. y extranjeros sin cédula (tercer dígito = 9)
  // Nota SRI Ecuador: desde la masificación de S.A.S. y nuevas secuencias (ej. 1793..., 0993...),
  // el SRI emite RUCs válidos y activos cuyo décimo dígito ya no cumple el antiguo Módulo 11.
  // Por ello se valida estructura oficial SRI (13 dígitos, provincia válida, establecimiento != 000).
  if (tercerDigito === 9) {
    return len === 13;
  }

  // RUC para entidades públicas (tercer dígito = 6, 13 dígitos) o cédulas nuevas con tercer dígito 6
  if (tercerDigito === 6) {
    if (len === 13) return true;
    // Si tiene 10 dígitos (cédula persona natural con tercer dígito 6), validar con Módulo 10
    const coeficientes = [2, 1, 2, 1, 2, 1, 2, 1, 2];
    const verificador = parseInt(cedula.substring(9, 10), 10);
    let suma = 0;
    for (let i = 0; i < 9; i++) {
      let valor = parseInt(cedula[i], 10) * coeficientes[i];
      if (valor >= 10) valor -= 9;
      suma += valor;
    }
    const residuo = suma % 10;
    const digitoCalculado = residuo === 0 ? 0 : 10 - residuo;
    return digitoCalculado === verificador;
  }

  // Cédula / RUC de persona natural (tercer dígito 0..5)
  if (tercerDigito < 6) {
    const coeficientes = [2, 1, 2, 1, 2, 1, 2, 1, 2];
    const verificador = parseInt(cedula.substring(9, 10), 10);
    let suma = 0;
    for (let i = 0; i < 9; i++) {
      let valor = parseInt(cedula[i], 10) * coeficientes[i];
      if (valor >= 10) valor -= 9;
      suma += valor;
    }
    const residuo = suma % 10;
    const digitoCalculado = residuo === 0 ? 0 : 10 - residuo;
    return digitoCalculado === verificador;
  }

  return false;
}

// Calcular dígito verificador módulo 11
export function calcularModulo11(clave) {
  let factor = 2;
  let suma = 0;
  for (let i = clave.length - 1; i >= 0; i--) {
    suma += parseInt(clave[i], 10) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const residuo = suma % 11;
  let verificador = 11 - residuo;
  if (verificador === 11) verificador = 0;
  if (verificador === 10) verificador = 1;
  return verificador;
}

// Mapeador de tipo de identificación tributaria para el SRI
export function obtenerTipoIdentificacionSRI(terceroData) {
  if (!terceroData) return '07'; // Por defecto Consumidor Final si no hay datos
  const ruc = limpiarIdentificacion(terceroData.ruc);
  if (ruc === '9999999999999' || !ruc) {
    return '07'; // Consumidor Final
  }

  const tipo = String(terceroData.tipoIdentificacion || '').toLowerCase().trim();
  if (tipo === 'consumidor_final' || tipo === '07') {
    return '07';
  }
  if (tipo === 'pasaporte' || tipo === '06') {
    return '06';
  }
  if (tipo === 'exterior' || tipo === '08') {
    return '08';
  }
  if (tipo === 'cedula' || tipo === '05' || ruc.length === 10) {
    return '05';
  }
  return '04'; // RUC (13 dígitos)
}

// Generar clave de acceso de 49 dígitos
export function generarClaveAcceso({
  fechaEmision, // Formato YYYY-MM-DD
  tipoComprobante, // '01' factura, '03' liquidacion, '07' retencion, etc.
  ruc,
  ambiente, // '1' Pruebas, '2' Producción
  establecimiento, // '001'
  puntoEmision, // '001'
  secuencial, // '000000001'
  codigoNumerico = '12345678',
  tipoEmision = '1' // 1 = Normal
}) {
  // Convertir fecha YYYY-MM-DD a DDMMYYYY
  const partes = fechaEmision.split('-');
  const fechaFormateada = `${partes[2]}${partes[1]}${partes[0]}`;

  // Rellenar secuencial con 9 ceros y establecimiento/puntoEmision con 3 dígitos estrictos
  const secFormateado = String(secuencial).replace(/\D/g, '').padStart(9, '0').slice(-9);
  const estabFormateado = String(establecimiento || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
  const ptoEmiFormateado = String(puntoEmision || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
  
  // Limpiar RUC
  const rucLimpio = limpiarIdentificacion(ruc);

  // Armar clave de 48 dígitos (sin verificador)
  // DDMMYYYY + TipoComprobante(2) + RucEmisor(13) + Ambiente(1) + Serie(6) + Secuencial(9) + CodigoNumerico(8) + TipoEmision(1)
  const clave48 = `${fechaFormateada}${tipoComprobante}${rucLimpio}${ambiente}${estabFormateado}${ptoEmiFormateado}${secFormateado}${codigoNumerico}${tipoEmision}`;
  
  const verificador = calcularModulo11(clave48);
  
  return `${clave48}${verificador}`;
}

// Escapa caracteres reservados de XML en valores de texto (evita XML mal formado
// cuando nombres/direcciones contienen &, <, >, comillas, etc.)
export function escaparXml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Sanitiza texto para cumplir el XSD del SRI (pattern [^\n]* y maxLength estricto)
export function sanitizarTextoXml(valor, maxLen = 300, fallback = '') {
  const cleaned = String(valor ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const finalVal = (cleaned || fallback).slice(0, maxLen).trim();
  return escaparXml(finalVal);
}

export const SRI_RIMPE_EMPRENDEDOR = 'CONTRIBUYENTE RÉGIMEN RIMPE';
export const SRI_RIMPE_POPULAR = 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';

// Resuelve el valor exacto permitido por el XSD v1.1.0 del SRI para <contribuyenteRimpe>.
// Para Régimen General (o valores internos legacy como 'regimen_general' / 'general') devuelve ''
// para que la etiqueta se omita completamente del XML.
export function resolveContribuyenteRimpe(emisorConfig = {}) {
  const rawRimpe = String(emisorConfig?.contribuyenteRimpe || '').trim();
  const rawTipo = String(emisorConfig?.contribuyenteTipo || '').trim();
  const rawRegimen = String(emisorConfig?.rucRegimen || '').trim();

  // Si ya trae un literal exacto del XSD y el régimen explícito no lo contradice como general
  const tipoLower = rawTipo.toLowerCase();
  const regLower = rawRegimen.toLowerCase();
  const explicitlyGeneral =
    (tipoLower === 'general' || tipoLower === 'regimen_general' || tipoLower === 'microempresas') &&
    !regLower.includes('rimpe');

  if (!explicitlyGeneral) {
    if (rawRimpe === SRI_RIMPE_POPULAR) return SRI_RIMPE_POPULAR;
    if (rawRimpe === SRI_RIMPE_EMPRENDEDOR) return SRI_RIMPE_EMPRENDEDOR;
  }

  const candidate = [rawTipo, rawRegimen, rawRimpe]
    .filter(Boolean)
    .map(s => s.toLowerCase())
    .find(s => s.includes('rimpe') && !s.includes('no rimpe'));

  if (!candidate) return '';
  if (candidate.includes('popular')) return SRI_RIMPE_POPULAR;
  return SRI_RIMPE_EMPRENDEDOR;
}

// Resuelve <agenteRetencion> (solo 1..8 dígitos; nunca booleanos ni 'NO')
export function resolveAgenteRetencion(emisorConfig = {}) {
  const rawFlag = emisorConfig?.agenteRetencion;
  if (rawFlag === false || String(rawFlag ?? '').trim().toUpperCase() === 'NO') return '';
  const source = emisorConfig?.agenteResolucion || (typeof rawFlag === 'boolean' ? '' : rawFlag);
  const digits = String(source || '').replace(/\D/g, '').slice(0, 8);
  return digits;
}

// Resuelve <contribuyenteEspecial> (XSD SRI exige [A-Za-z0-9]{3,13}; nunca booleanos ni 'NO')
export function resolveContribuyenteEspecial(emisorConfig = {}) {
  const rawFlag = emisorConfig?.contribuyenteEspecial;
  if (!rawFlag || String(rawFlag).trim().toUpperCase() === 'NO') return '';
  const source = emisorConfig?.especialResolucion || (typeof rawFlag === 'boolean' ? '' : rawFlag);
  const clean = String(source || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 13);
  return clean.length >= 3 ? clean : '';
}

// Normaliza <obligadoContabilidad> a 'SI' o 'NO' soportando booleanos y strings
export function resolveObligadoContabilidad(value) {
  if (value === true) return 'SI';
  if (value === false || value == null) return 'NO';
  const norm = String(value).trim().toUpperCase();
  return (norm === 'SI' || norm === 'SÍ' || norm === 'TRUE' || norm === '1') ? 'SI' : 'NO';
}

// Mapea la tarifa de IVA (%) al codigoPorcentaje oficial del SRI (corrige float 14% y soporta No Objeto/Exento)
export function codigoPorcentajeIva(tarifa, ivaCategory = '') {
  const cat = String(ivaCategory || '').toLowerCase().trim();
  if (cat === 'no_objeto' || cat === 'no objeto') return '6';
  if (cat === 'exento') return '7';
  const pct = Math.round(Number(tarifa));
  switch (pct) {
    case 0: return '0';   // 0%
    case 5: return '5';   // 5%
    case 8: return '8';   // 8% (feriado turístico)
    case 12: return '2';  // 12%
    case 13: return '10'; // 13%
    case 14: return '3';  // 14%
    case 15: return '4';  // 15%
    default: return '4';
  }
}

// Redondeo bancario a 2 decimales para mantener consistencia aritmética con el SRI
function round2(v) {
  return Math.round((Number(v) + Number.EPSILON) * 100) / 100;
}

// Normaliza una fecha a DD/MM/YYYY (formato exigido por el SRI). Acepta
// YYYY-MM-DD (la convierte) o una fecha ya en DD/MM/YYYY (la deja igual).
export function fechaSRI(f) {
  if (!f) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(f)) return f.split('-').reverse().join('/');
  return f;
}

// Mapea la forma de pago interna al código oficial del SRI (Tabla 24: Formas de Pago SRI)
export function mapearFormaPagoSRI(method) {
  const m = String(method || '').toLowerCase().trim();
  if (m === 'tarjeta_credito' || m === 'tarjeta') return '19'; // Tarjeta de crédito
  if (m === 'tarjeta_debito' || m === 'debito') return '16';   // Tarjeta de débito
  if (m === 'transferencia' || m === 'banco' || m === 'deposito' || m === 'cheque') return '20'; // Otros con utilización del sistema financiero
  if (m === 'cruce_cuentas' || m === 'compensacion') return '15'; // Compensación de deudas
  if (m === 'endoso') return '21'; // Endoso de títulos
  if (m === 'dinero_electronico') return '17'; // Dinero electrónico
  if (m === 'tarjeta_prepago') return '18'; // Tarjeta prepago
  if (m === 'credito' || m === 'credito_directo') return '20'; // Otros con utilización del sistema financiero (crédito comercial)
  return '01'; // Sin utilización del sistema financiero (Efectivo)
}

// Normalizar desglose de formas de pago para evitar duplicaciones (por ejemplo cruce_cuentas y credito son alias)
// y asegurar que la suma de pagos coincida exactamente con importeTotal según la ficha técnica del SRI (Error 52).
export function normalizarPagosFactura(facturaData, importeTotal) {
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const total = round2(importeTotal);

  if (facturaData && facturaData.paymentsBreakdown) {
    const raw = facturaData.paymentsBreakdown;
    const items = [];

    // Efectivo
    if (Number(raw.efectivo) > 0) {
      items.push({ metodo: 'efectivo', monto: round2(raw.efectivo) });
    }
    // Transferencia
    if (Number(raw.transferencia) > 0) {
      items.push({ metodo: 'transferencia', monto: round2(raw.transferencia) });
    }
    // Tarjeta
    if (Number(raw.tarjeta) > 0) {
      items.push({ metodo: 'tarjeta', monto: round2(raw.tarjeta) });
    }
    // Crédito / Cruce de Cuentas (se toma una sola vez ya que credito y cruce_cuentas son sinónimos internos)
    const creditVal = Number(raw.credito ?? raw.cruce_cuentas ?? 0);
    if (creditVal > 0) {
      items.push({ metodo: 'credito', monto: round2(creditVal) });
    }
    // Otros métodos no estándar
    for (const [key, val] of Object.entries(raw)) {
      if (!['efectivo', 'transferencia', 'tarjeta', 'cruce_cuentas', 'credito'].includes(key) && Number(val) > 0) {
        items.push({ metodo: key, monto: round2(val) });
      }
    }

    if (items.length > 0) {
      if (items.length === 1) {
        items[0].monto = total;
      } else {
        const suma = round2(items.reduce((acc, p) => acc + p.monto, 0));
        const diff = round2(total - suma);
        if (total > 0 && Math.abs(diff) > 0 && Math.abs(diff) <= 0.05) {
          items[items.length - 1].monto = round2(items[items.length - 1].monto + diff);
        } else if (total > 0 && Math.abs(diff) > 0.05) {
          const adjusted = round2(items[items.length - 1].monto + diff);
          if (adjusted > 0) {
            items[items.length - 1].monto = adjusted;
          }
        }
      }
      return items;
    }
  }

  // Fallback al método principal
  return [{ metodo: facturaData?.paymentMethod || 'efectivo', monto: total }];
}

// Generar estructura XML para Factura
export function generarFacturaXML(emisorConfig, facturaData, terceroData, items = []) {
  const codigoNumerico = facturaData.codigoNumerico ||
    (facturaData.claveAcceso && facturaData.claveAcceso.length === 49 ? facturaData.claveAcceso.substring(39, 47) : null) ||
    '12345678';

  const claveAcceso = generarClaveAcceso({
    fechaEmision: facturaData.date,
    tipoComprobante: '01',
    ruc: emisorConfig.ruc,
    ambiente: emisorConfig.ambiente,
    establecimiento: facturaData.establecimiento || emisorConfig.establecimiento,
    puntoEmision: facturaData.puntoEmision || emisorConfig.puntoEmision,
    secuencial: facturaData.secuencial || '000000001',
    codigoNumerico
  });

  // El generador es la ÚNICA fuente de verdad de los totales: todo se calcula
  // desde los ítems y se agrupa el IVA por tarifa, garantizando que la suma de
  // los detalles cuadre exactamente con los totales (el SRI rechaza descuadres).
  const activeItems = items.length > 0 ? items : (facturaData.items || []);
  const gruposIva = {}; // codigoPorcentaje -> { base, valor }
  let totalSinImpuestos = 0;
  let totalDescuento = 0;
  let detallesXml = '';

  const calculatedItems = calculateTransactionTotals(activeItems, facturaData.generalDiscount).items;
  calculatedItems.forEach((item, idx) => {
    const cantidad = Number(item.quantity);
    const precio = item.precio_base_unitario;
    const tarifa = Math.round(item.tarifa_iva * 100);
    const codPorc = codigoPorcentajeIva(tarifa, item.ivaCategory || item.iva_category);
    const lineGross = round2(precio * cantidad);
    const lineDiscount = round2(
      Math.min(lineGross, Math.max(0, item.monto_descuento_linea + item.descuento_prorrateado))
    );
    const lineSub = round2(Math.max(0, lineGross - lineDiscount));
    const lineIva = Number.isFinite(Number(item.iva_linea))
      ? round2(item.iva_linea)
      : round2(lineSub * (tarifa / 100));

    totalSinImpuestos = round2(totalSinImpuestos + lineSub);
    totalDescuento = round2(totalDescuento + lineDiscount);

    if (!gruposIva[codPorc]) gruposIva[codPorc] = { base: 0, tarifa, valor: 0, hasIncluded: false };
    gruposIva[codPorc].base = round2(gruposIva[codPorc].base + lineSub);
    gruposIva[codPorc].valor = round2(gruposIva[codPorc].valor + lineIva);
    if (String(item.tax_mode || '').toUpperCase() === 'INCLUIDO') {
      gruposIva[codPorc].hasIncluded = true;
    }

    detallesXml += `
    <detalle>
      <codigoPrincipal>${sanitizarTextoXml(item.code || `P${idx + 1}`, 25, `P${idx + 1}`)}</codigoPrincipal>
      <descripcion>${sanitizarTextoXml(invoiceDescription(item), 300, 'Producto o servicio')}</descripcion>
      <cantidad>${cantidad.toFixed(2)}</cantidad>
      <precioUnitario>${precio.toFixed(6)}</precioUnitario>
      <descuento>${lineDiscount.toFixed(2)}</descuento>
      <precioTotalSinImpuesto>${lineSub.toFixed(2)}</precioTotalSinImpuesto>
      <impuestos>
        <impuesto>
          <codigo>2</codigo>
          <codigoPorcentaje>${codPorc}</codigoPorcentaje>
          <tarifa>${tarifa}</tarifa>
          <baseImponible>${lineSub.toFixed(2)}</baseImponible>
          <valor>${lineIva.toFixed(2)}</valor>
        </impuesto>
      </impuestos>
    </detalle>`;
  });

  // Asegurar coherencia exacta de IVA por grupo:
  // - Para productos con IVA INCLUIDO preserva el PVP exacto si está dentro de tolerancia SRI (±$0.01).
  // - Para productos con IVA EXCLUIDO calcula el IVA sobre la base agrupada según regla estándar SRI.
  Object.values(gruposIva).forEach((g) => {
    const computedFromBase = round2(g.base * (g.tarifa / 100));
    if (!g.hasIncluded || Math.abs(g.valor - computedFromBase) > 0.015) {
      g.valor = computedFromBase;
    }
  });

  const totalIva = round2(Object.values(gruposIva).reduce((s, g) => s + g.valor, 0));
  const importeTotal = round2(totalSinImpuestos + totalIva);

  let totalImpuestosXml = '';
  Object.entries(gruposIva).forEach(([codPorc, g]) => {
    totalImpuestosXml += `
      <totalImpuesto>
        <codigo>2</codigo>
        <codigoPorcentaje>${codPorc}</codigoPorcentaje>
        <baseImponible>${g.base.toFixed(2)}</baseImponible>
        <valor>${g.valor.toFixed(2)}</valor>
      </totalImpuesto>`;
  });

  const emisor = resolveEmitterForEmission(emisorConfig, {
    estab: facturaData?.establecimiento || emisorConfig?.establecimiento,
    ptoEmi: facturaData?.puntoEmision || emisorConfig?.puntoEmision
  });
  const estabPadded = emisor.establecimiento;
  const ptoEmiPadded = emisor.puntoEmision;
  const buyerRucClean = limpiarIdentificacion(terceroData.ruc) || '9999999999999';
  const buyerTipoId = obtenerTipoIdentificacionSRI({ ...terceroData, ruc: buyerRucClean });
  const rimpeVal = resolveContribuyenteRimpe(emisor);
  const agenteVal = resolveAgenteRetencion(emisor);
  const especialVal = resolveContribuyenteEspecial(emisor);
  const agenteRetencionTag = agenteVal
    ? `\n    <agenteRetencion>${escaparXml(agenteVal)}</agenteRetencion>`
    : '';
  const contribuyenteRimpeTag = rimpeVal
    ? `\n    <contribuyenteRimpe>${escaparXml(rimpeVal)}</contribuyenteRimpe>`
    : '';
  const contribuyenteEspecialTag = especialVal
    ? `\n    <contribuyenteEspecial>${escaparXml(especialVal)}</contribuyenteEspecial>`
    : '';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<factura id="comprobante" version="1.1.0">
  <infoTributaria>
    <ambiente>${emisor.ambiente}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${sanitizarTextoXml(emisor.razonSocial, 300, 'EMISOR')}</razonSocial>
    <nombreComercial>${sanitizarTextoXml(emisor.nombreComercial || emisor.razonSocial, 300, 'EMISOR')}</nombreComercial>
    <ruc>${escaparXml(limpiarIdentificacion(emisor.ruc))}</ruc>
    <claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>01</codDoc>
    <estab>${estabPadded}</estab>
    <ptoEmi>${ptoEmiPadded}</ptoEmi>
    <secuencial>${String(facturaData.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}</secuencial>
    <dirMatriz>${sanitizarTextoXml(emisor.direccionMatriz || emisor.dirMatriz, 300, 'Ecuador')}</dirMatriz>${agenteRetencionTag}${contribuyenteRimpeTag}
  </infoTributaria>
  <infoFactura>
    <fechaEmision>${fechaSRI(facturaData.date)}</fechaEmision>
    <dirEstablecimiento>${sanitizarTextoXml(emisor.dirEstablecimiento || emisor.direccionMatriz || emisor.dirMatriz, 300, 'Ecuador')}</dirEstablecimiento>${contribuyenteEspecialTag}
    <obligadoContabilidad>${resolveObligadoContabilidad(emisor.obligadoContabilidad)}</obligadoContabilidad>
    <tipoIdentificacionComprador>${buyerTipoId}</tipoIdentificacionComprador>
    <razonSocialComprador>${sanitizarTextoXml(terceroData.name || terceroData.razonSocial, 300, 'CONSUMIDOR FINAL')}</razonSocialComprador>
    <identificacionComprador>${escaparXml(buyerRucClean.slice(0, 20))}</identificacionComprador>
    <totalSinImpuestos>${totalSinImpuestos.toFixed(2)}</totalSinImpuestos>
    <totalDescuento>${totalDescuento.toFixed(2)}</totalDescuento>
    <totalConImpuestos>${totalImpuestosXml}
    </totalConImpuestos>
    <propina>0.00</propina>
    <importeTotal>${importeTotal.toFixed(2)}</importeTotal>
    <moneda>DOLAR</moneda>
    <pagos>${(() => {
      const pagos = normalizarPagosFactura(facturaData, importeTotal);
      return pagos.map(p => `
      <pago>
        <formaPago>${mapearFormaPagoSRI(p.metodo)}</formaPago>
        <total>${round2(p.monto).toFixed(2)}</total>
      </pago>`).join('');
    })()}
    </pagos>
  </infoFactura>
  <detalles>${detallesXml}
  </detalles>
</factura>`;

  return { xml, claveAcceso };
}

// Generar estructura XML para Retención (07)
export function generarRetencionXML(emisorConfig, retencionData, terceroData) {
  const codigoNumerico = retencionData.codigoNumerico || 
    (retencionData.claveAcceso && retencionData.claveAcceso.length === 49 ? retencionData.claveAcceso.substring(39, 47) : null) || 
    '12345678';

  const claveAcceso = generarClaveAcceso({
    fechaEmision: retencionData.date,
    tipoComprobante: '07',
    ruc: emisorConfig.ruc,
    ambiente: emisorConfig.ambiente,
    establecimiento: retencionData.establecimiento || emisorConfig.establecimiento,
    puntoEmision: retencionData.puntoEmision || emisorConfig.puntoEmision,
    secuencial: retencionData.secuencial || '000000001',
    codigoNumerico
  });

  const period = retencionData.date.split('-');
  const periodoFiscal = `${period[1]}/${period[0]}`;

  const retenciones = retencionData.retenciones || [];
  let impuestosXml = '';
  retenciones.forEach(ret => {
    // numDocSustento debe ser 15 dígitos exactos (estab+ptoEmi+secuencial), sin guiones
    const numDoc = String(ret.numDocSustento || '').replace(/\D/g, '').padStart(15, '0').slice(-15);
    impuestosXml += `
    <impuesto>
      <codigo>${ret.codigo}</codigo>
      <codigoRetencion>${ret.codigoRetencion}</codigoRetencion>
      <baseImponible>${Number(ret.baseImponible).toFixed(2)}</baseImponible>
      <porcentajeRetener>${Number(ret.porcentajeRetener).toFixed(2)}</porcentajeRetener>
      <valorRetenido>${Number(ret.valorRetenido).toFixed(2)}</valorRetenido>
      <codDocSustento>${ret.codDocSustento || '01'}</codDocSustento>
      <numDocSustento>${numDoc}</numDocSustento>
      <fechaEmisionDocSustento>${fechaSRI(ret.fechaEmisionDocSustento || retencionData.date)}</fechaEmisionDocSustento>
    </impuesto>`;
  });

  const emisorRet = resolveEmitterForEmission(emisorConfig, {
    estab: retencionData?.establecimiento || emisorConfig?.establecimiento,
    ptoEmi: retencionData?.puntoEmision || emisorConfig?.puntoEmision
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<comprobanteRetencion id="comprobante" version="1.0.0">
  <infoTributaria>
    <ambiente>${emisorRet.ambiente}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${sanitizarTextoXml(emisorRet.razonSocial, 300, 'EMISOR')}</razonSocial>
    <nombreComercial>${sanitizarTextoXml(emisorRet.nombreComercial || emisorRet.razonSocial, 300, 'EMISOR')}</nombreComercial>
    <ruc>${escaparXml(limpiarIdentificacion(emisorRet.ruc))}</ruc>
    <claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>07</codDoc>
    <estab>${emisorRet.establecimiento}</estab>
    <ptoEmi>${emisorRet.puntoEmision}</ptoEmi>
    <secuencial>${String(retencionData.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}</secuencial>
    <dirMatriz>${sanitizarTextoXml(emisorRet.direccionMatriz, 300, 'Ecuador')}</dirMatriz>
  </infoTributaria>
  <infoCompRetencion>
    <fechaEmision>${retencionData.date.split('-').reverse().join('/')}</fechaEmision>
    <dirEstablecimiento>${sanitizarTextoXml(emisorRet.dirEstablecimiento || emisorRet.direccionMatriz, 300, 'Ecuador')}</dirEstablecimiento>
    <obligadoContabilidad>${resolveObligadoContabilidad(emisorRet.obligadoContabilidad)}</obligadoContabilidad>
    <tipoIdentificacionSujetoRetenido>${obtenerTipoIdentificacionSRI({ ...terceroData, ruc: limpiarIdentificacion(terceroData.ruc) })}</tipoIdentificacionSujetoRetenido>
    <razonSocialSujetoRetenido>${escaparXml(terceroData.name || terceroData.razonSocial || '')}</razonSocialSujetoRetenido>
    <identificacionSujetoRetenido>${escaparXml(limpiarIdentificacion(terceroData.ruc))}</identificacionSujetoRetenido>
    <periodoFiscal>${periodoFiscal}</periodoFiscal>
  </infoCompRetencion>
  <impuestos>${impuestosXml}
  </impuestos>
</comprobanteRetencion>`;

  return { xml, claveAcceso };
}

// Generar estructura XML para Nota de Crédito (04)
export function generarNotaCreditoXML(emisorConfig, ncData, terceroData, items = []) {
  const codigoNumerico = ncData.codigoNumerico || 
    (ncData.claveAcceso && ncData.claveAcceso.length === 49 ? ncData.claveAcceso.substring(39, 47) : null) || 
    '12345678';

  const claveAcceso = generarClaveAcceso({
    fechaEmision: ncData.date,
    tipoComprobante: '04',
    ruc: emisorConfig.ruc,
    ambiente: emisorConfig.ambiente,
    establecimiento: ncData.establecimiento || emisorConfig.establecimiento,
    puntoEmision: ncData.puntoEmision || emisorConfig.puntoEmision,
    secuencial: ncData.secuencial || '000000001',
    codigoNumerico
  });

  const activeItems = items.length > 0 ? items : (ncData.items || []);
  const calculatedItems = calculateTransactionTotals(activeItems, ncData.generalDiscount).items;
  const gruposIva = {};
  let totalSinImpuestos = 0;
  let detallesXml = '';

  calculatedItems.forEach((item, idx) => {
    const cantidad = Number(item.quantity) || 1;
    const precio = item.precio_base_unitario;
    const tarifa = Math.round(item.tarifa_iva * 100);
    const codPorc = codigoPorcentajeIva(tarifa, item.ivaCategory || item.iva_category);
    const lineGross = round2(precio * cantidad);
    const lineDiscount = round2(Math.min(lineGross, Math.max(0, item.monto_descuento_linea + item.descuento_prorrateado)));
    const lineSub = round2(Math.max(0, lineGross - lineDiscount));
    const lineIva = round2(lineSub * (tarifa / 100));

    totalSinImpuestos = round2(totalSinImpuestos + lineSub);
    if (!gruposIva[codPorc]) gruposIva[codPorc] = { base: 0, tarifa, valor: 0 };
    gruposIva[codPorc].base = round2(gruposIva[codPorc].base + lineSub);

    detallesXml += `
    <detalle>
      <codigoInterno>${escaparXml(item.code || `P${idx + 1}`)}</codigoInterno>
      <descripcion>${escaparXml(invoiceDescription(item))}</descripcion>
      <cantidad>${cantidad.toFixed(2)}</cantidad>
      <precioUnitario>${precio.toFixed(6)}</precioUnitario>
      <descuento>${lineDiscount.toFixed(2)}</descuento>
      <precioTotalSinImpuesto>${lineSub.toFixed(2)}</precioTotalSinImpuesto>
      <impuestos>
        <impuesto>
          <codigo>2</codigo>
          <codigoPorcentaje>${codPorc}</codigoPorcentaje>
          <tarifa>${tarifa}</tarifa>
          <baseImponible>${lineSub.toFixed(2)}</baseImponible>
          <valor>${lineIva.toFixed(2)}</valor>
        </impuesto>
      </impuestos>
    </detalle>`;
  });

  Object.values(gruposIva).forEach((g) => {
    g.valor = round2(g.base * (g.tarifa / 100));
  });
  const totalIva = round2(Object.values(gruposIva).reduce((s, g) => s + g.valor, 0));
  const valorModificacion = round2(totalSinImpuestos + totalIva);
  const totalImpuestosXml = Object.entries(gruposIva).map(([codPorc, g]) => `
      <totalImpuesto>
        <codigo>2</codigo>
        <codigoPorcentaje>${codPorc}</codigoPorcentaje>
        <baseImponible>${g.base.toFixed(2)}</baseImponible>
        <valor>${g.valor.toFixed(2)}</valor>
      </totalImpuesto>`).join('');

  const emisorNc = resolveEmitterForEmission(emisorConfig, {
    estab: ncData?.establecimiento || emisorConfig?.establecimiento,
    ptoEmi: ncData?.puntoEmision || emisorConfig?.puntoEmision
  });
  const estabPadded = emisorNc.establecimiento;
  const ptoEmiPadded = emisorNc.puntoEmision;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<notaCredito id="comprobante" version="1.1.0">
  <infoTributaria>
    <ambiente>${emisorNc.ambiente}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${sanitizarTextoXml(emisorNc.razonSocial, 300, 'EMISOR')}</razonSocial>
    <nombreComercial>${sanitizarTextoXml(emisorNc.nombreComercial || emisorNc.razonSocial, 300, 'EMISOR')}</nombreComercial>
    <ruc>${escaparXml(limpiarIdentificacion(emisorNc.ruc))}</ruc>
    <claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>04</codDoc>
    <estab>${estabPadded}</estab>
    <ptoEmi>${ptoEmiPadded}</ptoEmi>
    <secuencial>${String(ncData.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}</secuencial>
    <dirMatriz>${sanitizarTextoXml(emisorNc.direccionMatriz, 300, 'Ecuador')}</dirMatriz>
  </infoTributaria>
  <infoNotaCredito>
    <fechaEmision>${fechaSRI(ncData.date)}</fechaEmision>
    <dirEstablecimiento>${sanitizarTextoXml(emisorNc.dirEstablecimiento || emisorNc.direccionMatriz, 300, 'Ecuador')}</dirEstablecimiento>
    <tipoIdentificacionComprador>${obtenerTipoIdentificacionSRI({ ...terceroData, ruc: limpiarIdentificacion(terceroData.ruc) })}</tipoIdentificacionComprador>
    <razonSocialComprador>${sanitizarTextoXml(terceroData.name || terceroData.razonSocial, 300, 'CONSUMIDOR FINAL')}</razonSocialComprador>
    <identificacionComprador>${escaparXml(limpiarIdentificacion(terceroData.ruc))}</identificacionComprador>
    <obligadoContabilidad>${resolveObligadoContabilidad(emisorNc.obligadoContabilidad)}</obligadoContabilidad>
    <codDocModificado>${ncData.codDocModificado || '01'}</codDocModificado>
    <numDocModificado>${ncData.numDocModificado || '001-001-000000000'}</numDocModificado>
    <fechaEmisionDocSustento>${fechaSRI(ncData.fechaEmisionDocSustento || ncData.date)}</fechaEmisionDocSustento>
    <totalSinImpuestos>${totalSinImpuestos.toFixed(2)}</totalSinImpuestos>
    <valorModificacion>${valorModificacion.toFixed(2)}</valorModificacion>
    <moneda>DOLAR</moneda>
    <totalConImpuestos>${totalImpuestosXml}
    </totalConImpuestos>
    <motivo>${escaparXml(ncData.motivo || 'Devolución de mercadería')}</motivo>
  </infoNotaCredito>
  <detalles>${detallesXml}
  </detalles>
</notaCredito>`;

  return { xml, claveAcceso };
}

// Generar estructura XML para Liquidación de Compra (03)
export function generarLiquidacionXML(emisorConfig, liqData, terceroData, items = []) {
  const codigoNumerico = liqData.codigoNumerico || 
    (liqData.claveAcceso && liqData.claveAcceso.length === 49 ? liqData.claveAcceso.substring(39, 47) : null) || 
    '12345678';

  const claveAcceso = generarClaveAcceso({
    fechaEmision: liqData.date,
    tipoComprobante: '03',
    ruc: emisorConfig.ruc,
    ambiente: emisorConfig.ambiente,
    establecimiento: liqData.establecimiento || emisorConfig.establecimiento,
    puntoEmision: liqData.puntoEmision || emisorConfig.puntoEmision,
    secuencial: liqData.secuencial || '000000001',
    codigoNumerico
  });

  const activeItems = items.length > 0 ? items : (liqData.items || []);
  const calculatedItems = calculateTransactionTotals(activeItems, liqData.generalDiscount).items;
  const gruposIva = {};
  let totalSinImpuestos = 0;
  let totalDescuento = 0;
  let detallesXml = '';

  calculatedItems.forEach((item, idx) => {
    const cantidad = Number(item.quantity) || 1;
    const precio = item.precio_base_unitario;
    const tarifa = Math.round(item.tarifa_iva * 100);
    const codPorc = codigoPorcentajeIva(tarifa, item.ivaCategory || item.iva_category);
    const lineGross = round2(precio * cantidad);
    const lineDiscount = round2(Math.min(lineGross, Math.max(0, item.monto_descuento_linea + item.descuento_prorrateado)));
    const lineSub = round2(Math.max(0, lineGross - lineDiscount));
    const lineIva = round2(lineSub * (tarifa / 100));

    totalSinImpuestos = round2(totalSinImpuestos + lineSub);
    totalDescuento = round2(totalDescuento + lineDiscount);
    if (!gruposIva[codPorc]) gruposIva[codPorc] = { base: 0, tarifa, valor: 0 };
    gruposIva[codPorc].base = round2(gruposIva[codPorc].base + lineSub);

    detallesXml += `
    <detalle>
      <codigoPrincipal>${sanitizarTextoXml(item.code || `P${idx + 1}`, 25, `P${idx + 1}`)}</codigoPrincipal>
      <descripcion>${sanitizarTextoXml(invoiceDescription(item), 300, 'Producto o servicio')}</descripcion>
      <cantidad>${cantidad.toFixed(2)}</cantidad>
      <precioUnitario>${precio.toFixed(6)}</precioUnitario>
      <descuento>${lineDiscount.toFixed(2)}</descuento>
      <precioTotalSinImpuesto>${lineSub.toFixed(2)}</precioTotalSinImpuesto>
      <impuestos>
        <impuesto>
          <codigo>2</codigo>
          <codigoPorcentaje>${codPorc}</codigoPorcentaje>
          <tarifa>${tarifa}</tarifa>
          <baseImponible>${lineSub.toFixed(2)}</baseImponible>
          <valor>${lineIva.toFixed(2)}</valor>
        </impuesto>
      </impuestos>
    </detalle>`;
  });

  Object.values(gruposIva).forEach((g) => {
    g.valor = round2(g.base * (g.tarifa / 100));
  });
  const totalIva = round2(Object.values(gruposIva).reduce((s, g) => s + g.valor, 0));
  const importeTotal = round2(totalSinImpuestos + totalIva);
  const totalImpuestosXml = Object.entries(gruposIva).map(([codPorc, g]) => `
      <totalImpuesto>
        <codigo>2</codigo>
        <codigoPorcentaje>${codPorc}</codigoPorcentaje>
        <baseImponible>${g.base.toFixed(2)}</baseImponible>
        <valor>${g.valor.toFixed(2)}</valor>
      </totalImpuesto>`).join('');

  const emisorLiq = resolveEmitterForEmission(emisorConfig, {
    estab: liqData?.establecimiento || emisorConfig?.establecimiento,
    ptoEmi: liqData?.puntoEmision || emisorConfig?.puntoEmision
  });
  const estabPadded = emisorLiq.establecimiento;
  const ptoEmiPadded = emisorLiq.puntoEmision;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<liquidacionCompra id="comprobante" version="1.1.0">
  <infoTributaria>
    <ambiente>${emisorLiq.ambiente}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${sanitizarTextoXml(emisorLiq.razonSocial, 300, 'EMISOR')}</razonSocial>
    <nombreComercial>${sanitizarTextoXml(emisorLiq.nombreComercial || emisorLiq.razonSocial, 300, 'EMISOR')}</nombreComercial>
    <ruc>${escaparXml(limpiarIdentificacion(emisorLiq.ruc))}</ruc>
    <claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>03</codDoc>
    <estab>${estabPadded}</estab>
    <ptoEmi>${ptoEmiPadded}</ptoEmi>
    <secuencial>${String(liqData.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}</secuencial>
    <dirMatriz>${sanitizarTextoXml(emisorLiq.direccionMatriz, 300, 'Ecuador')}</dirMatriz>
  </infoTributaria>
  <infoLiquidacionCompra>
    <fechaEmision>${fechaSRI(liqData.date)}</fechaEmision>
    <dirEstablecimiento>${sanitizarTextoXml(emisorLiq.dirEstablecimiento || emisorLiq.direccionMatriz, 300, 'Ecuador')}</dirEstablecimiento>
    <obligadoContabilidad>${resolveObligadoContabilidad(emisorLiq.obligadoContabilidad)}</obligadoContabilidad>
    <tipoIdentificacionProveedor>${obtenerTipoIdentificacionSRI({ ...terceroData, ruc: limpiarIdentificacion(terceroData.ruc) })}</tipoIdentificacionProveedor>
    <razonSocialProveedor>${escaparXml(terceroData.name || terceroData.razonSocial || '')}</razonSocialProveedor>
    <identificacionProveedor>${escaparXml(limpiarIdentificacion(terceroData.ruc))}</identificacionProveedor>
    <totalSinImpuestos>${totalSinImpuestos.toFixed(2)}</totalSinImpuestos>
    <totalDescuento>${totalDescuento.toFixed(2)}</totalDescuento>
    <totalConImpuestos>${totalImpuestosXml}
    </totalConImpuestos>
    <importeTotal>${importeTotal.toFixed(2)}</importeTotal>
    <moneda>DOLAR</moneda>
    <pagos>
      <pago>
        <formaPago>${mapearFormaPagoSRI(liqData.paymentMethod)}</formaPago>
        <total>${importeTotal.toFixed(2)}</total>
      </pago>
    </pagos>
  </infoLiquidacionCompra>
  <detalles>${detallesXml}
  </detalles>
</liquidacionCompra>`;

  return { xml, claveAcceso };
}

// Generar estructura XML para Nota de Débito (05)
export function generarNotaDebitoXML(emisorConfig, ndData, terceroData, items = []) {
  const codigoNumerico = ndData.codigoNumerico ||
    (ndData.claveAcceso && ndData.claveAcceso.length === 49 ? ndData.claveAcceso.substring(39, 47) : null) ||
    '12345678';

  const claveAcceso = generarClaveAcceso({
    fechaEmision: ndData.date,
    tipoComprobante: '05',
    ruc: emisorConfig.ruc,
    ambiente: emisorConfig.ambiente,
    establecimiento: ndData.establecimiento || emisorConfig.establecimiento,
    puntoEmision: ndData.puntoEmision || emisorConfig.puntoEmision,
    secuencial: ndData.secuencial || '000000001',
    codigoNumerico
  });

  const activeItems = items.length > 0 ? items : (ndData.items || []);
  const calculatedItems = calculateTransactionTotals(activeItems, ndData.generalDiscount).items;
  const gruposIva = {};
  let totalSinImpuestos = 0;
  let motivosXml = '';

  calculatedItems.forEach((item) => {
    const cantidad = Number(item.quantity) || 1;
    const precio = item.precio_base_unitario;
    const tarifa = Math.round(item.tarifa_iva * 100);
    const codPorc = codigoPorcentajeIva(tarifa, item.ivaCategory || item.iva_category);
    const lineGross = round2(precio * cantidad);
    const lineDiscount = round2(Math.min(lineGross, Math.max(0, item.monto_descuento_linea + item.descuento_prorrateado)));
    const lineSub = round2(Math.max(0, lineGross - lineDiscount));

    totalSinImpuestos = round2(totalSinImpuestos + lineSub);
    if (!gruposIva[codPorc]) gruposIva[codPorc] = { base: 0, tarifa, valor: 0 };
    gruposIva[codPorc].base = round2(gruposIva[codPorc].base + lineSub);

    motivosXml += `
    <motivo>
      <razon>${escaparXml(invoiceDescription(item) || ndData.motivo || 'Cargo adicional')}</razon>
      <valor>${lineSub.toFixed(2)}</valor>
    </motivo>`;
  });

  Object.values(gruposIva).forEach((g) => {
    g.valor = round2(g.base * (g.tarifa / 100));
  });
  const totalIva = round2(Object.values(gruposIva).reduce((s, g) => s + g.valor, 0));
  const valorTotal = round2(totalSinImpuestos + totalIva);

  const impuestosXml = Object.entries(gruposIva).map(([codPorc, g]) => `
      <impuesto>
        <codigo>2</codigo>
        <codigoPorcentaje>${codPorc}</codigoPorcentaje>
        <tarifa>${g.tarifa}</tarifa>
        <baseImponible>${g.base.toFixed(2)}</baseImponible>
        <valor>${g.valor.toFixed(2)}</valor>
      </impuesto>`).join('');

  const emisorNd = resolveEmitterForEmission(emisorConfig, {
    estab: ndData?.establecimiento || emisorConfig?.establecimiento,
    ptoEmi: ndData?.puntoEmision || emisorConfig?.puntoEmision
  });
  const estabPadded = emisorNd.establecimiento;
  const ptoEmiPadded = emisorNd.puntoEmision;
  const buyerRucClean = limpiarIdentificacion(terceroData.ruc) || '9999999999999';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<notaDebito id="comprobante" version="1.0.0">
  <infoTributaria>
    <ambiente>${emisorNd.ambiente}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${sanitizarTextoXml(emisorNd.razonSocial, 300, 'EMISOR')}</razonSocial>
    <nombreComercial>${sanitizarTextoXml(emisorNd.nombreComercial || emisorNd.razonSocial, 300, 'EMISOR')}</nombreComercial>
    <ruc>${escaparXml(limpiarIdentificacion(emisorNd.ruc))}</ruc>
    <claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>05</codDoc>
    <estab>${estabPadded}</estab>
    <ptoEmi>${ptoEmiPadded}</ptoEmi>
    <secuencial>${String(ndData.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}</secuencial>
    <dirMatriz>${sanitizarTextoXml(emisorNd.direccionMatriz, 300, 'Ecuador')}</dirMatriz>
  </infoTributaria>
  <infoNotaDebito>
    <fechaEmision>${fechaSRI(ndData.date)}</fechaEmision>
    <dirEstablecimiento>${sanitizarTextoXml(emisorNd.dirEstablecimiento || emisorNd.direccionMatriz, 300, 'Ecuador')}</dirEstablecimiento>
    <tipoIdentificacionComprador>${obtenerTipoIdentificacionSRI({ ...terceroData, ruc: buyerRucClean })}</tipoIdentificacionComprador>
    <razonSocialComprador>${sanitizarTextoXml(terceroData.name || terceroData.razonSocial, 300, 'Cliente')}</razonSocialComprador>
    <identificacionComprador>${escaparXml(buyerRucClean)}</identificacionComprador>
    <obligadoContabilidad>${resolveObligadoContabilidad(emisorNd.obligadoContabilidad)}</obligadoContabilidad>
    <codDocModificado>${ndData.codDocModificado || '01'}</codDocModificado>
    <numDocModificado>${ndData.numDocModificado || '001-001-000000000'}</numDocModificado>
    <fechaEmisionDocSustento>${fechaSRI(ndData.fechaEmisionDocSustento || ndData.date)}</fechaEmisionDocSustento>
    <totalSinImpuestos>${totalSinImpuestos.toFixed(2)}</totalSinImpuestos>
    <impuestos>${impuestosXml}
    </impuestos>
    <valorTotal>${valorTotal.toFixed(2)}</valorTotal>
    <pagos>${(() => {
      const pagos = normalizarPagosFactura(ndData, valorTotal);
      return pagos.map(p => `
      <pago>
        <formaPago>${mapearFormaPagoSRI(p.metodo)}</formaPago>
        <total>${round2(p.monto).toFixed(2)}</total>
      </pago>`).join('');
    })()}
    </pagos>
  </infoNotaDebito>
  <motivos>${motivosXml}
  </motivos>
</notaDebito>`;

  return { xml, claveAcceso };
}

// Generar estructura XML para Guía de Remisión (06)
export function generarGuiaRemisionXML(emisorConfig, guiaData, destinatarioData, items = []) {
  const codigoNumerico = guiaData.codigoNumerico ||
    (guiaData.claveAcceso && guiaData.claveAcceso.length === 49 ? guiaData.claveAcceso.substring(39, 47) : null) ||
    '12345678';

  const claveAcceso = generarClaveAcceso({
    fechaEmision: guiaData.date,
    tipoComprobante: '06',
    ruc: emisorConfig.ruc,
    ambiente: emisorConfig.ambiente,
    establecimiento: guiaData.establecimiento || emisorConfig.establecimiento,
    puntoEmision: guiaData.puntoEmision || emisorConfig.puntoEmision,
    secuencial: guiaData.secuencial || '000000001',
    codigoNumerico
  });

  const fechaDDMMYYYY = (f) => f.split('-').reverse().join('/');
  const fechaIni = guiaData.fechaIniTransporte || guiaData.date;
  const fechaFin = guiaData.fechaFinTransporte || guiaData.date;

  const activeItems = items.length > 0 ? items : (guiaData.items || []);
  let detallesXml = '';
  activeItems.forEach((item, idx) => {
    const cantidad = parseFloat(item.quantity) || 1;
    detallesXml += `
      <detalle>
        <codigoInterno>${escaparXml(item.code || `P${idx + 1}`)}</codigoInterno>
        <descripcion>${escaparXml(invoiceDescription(item))}</descripcion>
        <cantidad>${cantidad.toFixed(2)}</cantidad>
      </detalle>`;
  });

  const emisorGuia = resolveEmitterForEmission(emisorConfig, {
    estab: guiaData?.establecimiento || emisorConfig?.establecimiento,
    ptoEmi: guiaData?.puntoEmision || emisorConfig?.puntoEmision
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<guiaRemision id="comprobante" version="1.1.0">
  <infoTributaria>
    <ambiente>${emisorGuia.ambiente}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${sanitizarTextoXml(emisorGuia.razonSocial, 300, 'EMISOR')}</razonSocial>
    <nombreComercial>${sanitizarTextoXml(emisorGuia.nombreComercial || emisorGuia.razonSocial, 300, 'EMISOR')}</nombreComercial>
    <ruc>${escaparXml(limpiarIdentificacion(emisorGuia.ruc))}</ruc>
    <claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>06</codDoc>
    <estab>${emisorGuia.establecimiento}</estab>
    <ptoEmi>${emisorGuia.puntoEmision}</ptoEmi>
    <secuencial>${String(guiaData.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}</secuencial>
    <dirMatriz>${sanitizarTextoXml(emisorGuia.direccionMatriz, 300, 'Ecuador')}</dirMatriz>
  </infoTributaria>
  <infoGuiaRemision>
    <dirEstablecimiento>${sanitizarTextoXml(emisorGuia.dirEstablecimiento || emisorGuia.direccionMatriz, 300, 'Ecuador')}</dirEstablecimiento>
    <dirPartida>${sanitizarTextoXml(guiaData.dirPartida || emisorGuia.dirEstablecimiento || emisorGuia.direccionMatriz, 300, 'Ecuador')}</dirPartida>
    <razonSocialTransportista>${sanitizarTextoXml(guiaData.razonSocialTransportista || emisorGuia.razonSocial, 300, 'TRANSPORTISTA')}</razonSocialTransportista>
    <tipoIdentificacionTransportista>${guiaData.tipoIdentificacionTransportista || '04'}</tipoIdentificacionTransportista>
    <rucTransportista>${escaparXml(limpiarIdentificacion(guiaData.rucTransportista || emisorGuia.ruc))}</rucTransportista>
    <obligadoContabilidad>${resolveObligadoContabilidad(emisorGuia.obligadoContabilidad)}</obligadoContabilidad>
    <fechaIniTransporte>${fechaDDMMYYYY(fechaIni)}</fechaIniTransporte>
    <fechaFinTransporte>${fechaDDMMYYYY(fechaFin)}</fechaFinTransporte>
    <placa>${escaparXml(guiaData.placa || 'AAA0001')}</placa>
  </infoGuiaRemision>
  <destinatarios>
    <destinatario>
      <identificacionDestinatario>${escaparXml(limpiarIdentificacion(destinatarioData.ruc))}</identificacionDestinatario>
      <razonSocialDestinatario>${escaparXml(destinatarioData.name)}</razonSocialDestinatario>
      <dirDestinatario>${escaparXml(destinatarioData.address || guiaData.dirDestino || 'Ecuador')}</dirDestinatario>
      <motivoTraslado>${escaparXml(guiaData.motivoTraslado || 'Venta')}</motivoTraslado>
      <ruta>${escaparXml(guiaData.ruta || 'Ruta de entrega')}</ruta>
      <codDocSustento>${guiaData.codDocSustento || '01'}</codDocSustento>
      <numDocSustento>${guiaData.numDocSustento || `${emisorConfig.establecimiento}-${emisorConfig.puntoEmision}-${String(guiaData.secuencialSustento || guiaData.secuencial || '1').padStart(9, '0')}`}</numDocSustento>
      <fechaEmisionDocSustento>${fechaDDMMYYYY(guiaData.fechaEmisionDocSustento || guiaData.date)}</fechaEmisionDocSustento>
      <detalles>${detallesXml}
      </detalles>
    </destinatario>
  </destinatarios>
</guiaRemision>`;

  return { xml, claveAcceso };
}


/**
 * Realiza una petición SOAP HTTP POST al SRI a través del proxy server-side
 * (función serverless en Vercel / proxy de Vite en desarrollo).
 */
async function enviarPeticionSoap(wsPath, soapBody, ambiente) {
  const isProd = ambiente === '2';
  // Proxy server-side mismo origen: en producción lo resuelve la función serverless
  // de Vercel (api/sri-ws-*/[...path].js); en desarrollo lo resuelve el proxy de Vite
  // (vite.config.js). Ambos reenvían el SOAP al SRI sin problemas de CORS.
  const proxyUrl = isProd
    ? `/api/sri-ws-prod/comprobantes-electronicos-ws/${wsPath}`
    : `/api/sri-ws-pruebas/comprobantes-electronicos-ws/${wsPath}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000); // el SRI puede tardar

  try {
    const response = await fetch(proxyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml;charset=utf-8',
        'SOAPAction': ''
      },
      body: soapBody,
      signal: controller.signal
    });
    const text = await response.text();
    clearTimeout(timeoutId);
    if (!response.ok) {
      throw new Error(`El servidor del SRI respondió HTTP ${response.status}. Detalle: ${text.slice(0, 200)}`);
    }
    return { text, via: 'Proxy Servidor' };
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado (25s) conectando con el SRI. Verifique su conexión e intente de nuevo.', { cause: err });
    }
    throw err;
  }
}

export async function consultarAutorizacionSRI(claveAcceso, ambiente = claveAcceso?.[23]) {
  if (!/^\d{49}$/.test(claveAcceso) || !['1', '2'].includes(String(ambiente)) || claveAcceso[23] !== String(ambiente)) throw new Error('Clave o ambiente de consulta inválidos.');
  const soap = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion"><soapenv:Body><ec:autorizacionComprobante><claveAccesoComprobante>${claveAcceso}</claveAccesoComprobante></ec:autorizacionComprobante></soapenv:Body></soapenv:Envelope>`;
  const response = await enviarPeticionSoap('AutorizacionComprobantesOffline', soap, String(ambiente));
  return parseSriAuthorization(response.text, claveAcceso);
}

// Historical export name retained for callers; fiscal emission never simulates authorization.
export async function simularTransmisionSRI(documentoData, configSRI, onLogUpdate) {
  const logs = [];
  const log = (message, status = 'info') => { logs.push({ time: new Date().toLocaleTimeString(), message, status }); onLogUpdate?.([...logs]); };
  if (!documentoData.xml?.includes('Signature') || !/^\d{49}$/.test(documentoData.claveAcceso) || documentoData.claveAcceso[23] !== String(configSRI.ambiente)) throw new Error('Se requiere XML firmado con clave y ambiente válidos para emitir en pruebas o producción.');
  const xmlBase64 = btoa(unescape(encodeURIComponent(documentoData.xml)));
  const soap = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion"><soapenv:Body><ec:validarComprobante><xml>${xmlBase64}</xml></ec:validarComprobante></soapenv:Body></soapenv:Envelope>`;
  let receptionError;
  try {
    log('Enviando el XML firmado previamente guardado.');
    const response = await enviarPeticionSoap('RecepcionComprobantesOffline', soap, String(configSRI.ambiente));
    const xml = new DOMParser().parseFromString(response.text, 'text/xml');
    const elements = name => [...xml.getElementsByTagName('*')].filter(n => n.localName === name);
    const state = elements('estado')[0]?.textContent?.trim();
    const codes = elements('identificador').map(n => n.textContent.trim());
    if (['DEVUELTA', 'DEVUELTO'].includes(state) && !codes.some(c => ['43', '70'].includes(c))) {
      const detailedMessages = elements('mensaje')
        .filter(n => Array.from(n.childNodes).some(child => child.nodeType === 1))
        .map(n => {
          const childText = (name) =>
            [...n.getElementsByTagName('*')].find(el => el.localName === name && !Array.from(el.childNodes).some(c => c.nodeType === 1))?.textContent?.trim() || '';
          const id = childText('identificador');
          const msg = childText('mensaje');
          const info = childText('informacionAdicional');
          const parts = [id ? `[${id}]` : '', msg, info ? `— ${info}` : ''].filter(Boolean);
          return parts.join(' ');
        })
        .filter(Boolean);
      const fallbackMessages = elements('mensaje')
        .filter(n => !Array.from(n.childNodes).some(child => child.nodeType === 1))
        .map(n => n.textContent.trim())
        .filter(Boolean);
      return {
        status: 'devuelto',
        claveAcceso: documentoData.claveAcceso,
        message: (detailedMessages.length ? detailedMessages : fallbackMessages).join(' | ') || 'Comprobante devuelto por el SRI.'
      };
    }
    if (!['RECIBIDA', 'RECIBIDO', 'DEVUELTA', 'DEVUELTO'].includes(state)) throw new Error('Respuesta de recepción incompleta.');
    log(codes.includes('70') ? 'Clave en procesamiento: se consultará la misma clave.' : 'Consultando la autorización del comprobante.');
  } catch (error) {
    receptionError = error;
    log('No se confirmó la recepción; consultando autorización antes de decidir cualquier reenvío.', 'warning');
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await consultarAutorizacionSRI(documentoData.claveAcceso, String(configSRI.ambiente));
      if (result.status !== 'pendiente_sri') {
        log(result.status === 'autorizado' ? 'Autorización del SRI confirmada.' : result.message, result.status === 'autorizado' ? 'success' : 'warning');
        return result;
      }
    } catch (queryErr) {
      log(`Consulta de autorización (${attempt + 1}/3): ${queryErr.message || 'consultando al SRI...'}`, 'info');
    }
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 2000));
  }
  return { status: 'pendiente_sri', claveAcceso: documentoData.claveAcceso, message: receptionError?.message || 'Enviado; autorización pendiente. No se reutilizará el secuencial.' };
}

// Explicit retry always consults first and sends exactly the persisted signature.
export async function reintentarDocumentoSRI(document, onLogUpdate) {
  const ambiente = document.claveAcceso?.[23];
  const result = await consultarAutorizacionSRI(document.claveAcceso, ambiente);
  if (result.status === 'autorizado') return result;
  return simularTransmisionSRI(document, { ambiente }, onLogUpdate);
}

// ═══════════════════════════════════════════════════════════
// UTILIDADES PARA FETCH ROBUSTO CON BYPASS DE CORS
// ═══════════════════════════════════════════════════════════

// URLs base que se adaptan según el entorno
function getCipherByteUrl(ruc, useRelative = false) {
  if (useRelative) {
    return `/api/cipherbyte/company/${ruc}`;
  }
  return `https://aggregator.cipherbyte.ec/company/${ruc}`;
}

function getSriUrl(ruc, useRelative = false) {
  if (useRelative) {
    return `/api/sri/sri-catastro-sujeto-servicio-internet/rest/ConsolidadoContribuyente/existePorNumeroRuc?numeroRuc=${ruc}`;
  }
  return `https://srienlinea.sri.gob.ec/sri-catastro-sujeto-servicio-internet/rest/ConsolidadoContribuyente/existePorNumeroRuc?numeroRuc=${ruc}`;
}

// Lista de proxies CORS públicos (solo se usan en producción como fallback)
const CORS_PROXIES = [
  (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
  (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
];

/**
 * Realiza un fetch con reintentos automáticos a través de proxies CORS.
 * @param {string} url - URL objetivo absoluta
 * @param {number} timeoutMs - Timeout en milisegundos
 * @returns {Promise<{response: Response, via: string}>} - Response exitosa
 * @throws {Error} - Si todos los intentos fallan
 */
async function fetchConProxy(url, timeoutMs = 12000) {
  // En producción: intentar directo + múltiples proxies CORS
  const intentos = [
    { label: 'Directo', url: url },
    ...CORS_PROXIES.map((proxyFn, i) => ({
      label: `Proxy ${i === 0 ? 'AllOrigins' : i === 1 ? 'CodeTabs' : 'CorsProxy'}`,
      url: proxyFn(url)
    }))
  ];

  let ultimoError = null;

  for (const intento of intentos) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      // Eliminamos custom headers como Accept para maximizar compatibilidad con proxies
      const res = await fetch(intento.url, {
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        return { response: res, via: intento.label };
      }

      // Si es 404, la API respondió pero no encontró el RUC — no seguir con proxies
      if (res.status === 404) {
        throw new Error(`RUC no encontrado (HTTP 404 via ${intento.label})`);
      }

      ultimoError = new Error(`HTTP ${res.status} via ${intento.label}`);
    } catch (err) {
      if (err.message?.includes('RUC no encontrado')) {
        throw err; // Propagar 404 directamente
      }
      if (err.name === 'AbortError') {
        ultimoError = new Error(`Timeout via ${intento.label}`);
      } else {
        ultimoError = err;
      }
      // Continuar con el siguiente proxy
      continue;
    }
  }

  throw ultimoError || new Error('Todos los intentos de conexión fallaron');
}

// ═══════════════════════════════════════════════════════════
// CONSULTA REAL DE RUC — Función principal
// ═══════════════════════════════════════════════════════════

const rucMemoryCache = new Map();

function getCachedRuc(id) {
  if (!id) return null;
  if (rucMemoryCache.has(id)) return rucMemoryCache.get(id);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const stored = window.sessionStorage.getItem(`sri_ruc_${id}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        rucMemoryCache.set(id, parsed);
        return parsed;
      }
    }
  } catch {
    // Session storage is optional; the in-memory cache remains available.
  }
  return null;
}

function saveCachedRuc(clean, ruc13, data) {
  if (!data) return;
  if (clean) rucMemoryCache.set(clean, data);
  if (ruc13) rucMemoryCache.set(ruc13, data);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (clean) window.sessionStorage.setItem(`sri_ruc_${clean}`, JSON.stringify(data));
      if (ruc13 && ruc13 !== clean) window.sessionStorage.setItem(`sri_ruc_${ruc13}`, JSON.stringify(data));
    }
  } catch {
    // Session storage is optional; the in-memory cache remains available.
  }
}

// Consulta REAL de RUC / CI desde APIs del SRI de Ecuador
// Usa la API de CipherByte como fuente principal con proxy CORS automático.
// NUNCA genera datos falsos — si la consulta falla, lanza un error transparente.
export async function consultarRucSri(rucOrCi) {
  const clean = limpiarIdentificacion(rucOrCi);
  if (clean.length !== 10 && clean.length !== 13) {
    throw new Error("La identificación debe tener 10 (Cédula) o 13 (RUC) dígitos.");
  }

  // Si es cédula de 10 dígitos, convertir a RUC de 13 para la consulta
  const rucParaConsulta = clean.length === 10 ? clean + '001' : clean;

  // Verificar caché en memoria / sesión antes de cualquier llamada a red
  const cached = getCachedRuc(clean) || getCachedRuc(rucParaConsulta);
  if (cached) {
    console.info(`⚡ RUC ${clean} obtenido desde caché local`);
    return cached;
  }

  // Validación estructural básica antes de consultar al SRI.
  // NO se aplica el check-digit local aquí porque el SRI es la fuente autoritativa.
  // Algunos RUCs emitidos directamente por el SRI tienen un dígito verificador
  // que no coincide con el algoritmo estándar (ej: entidades anteriores a 2000).
  const soloDigitos = /^\d+$/.test(clean);
  if (!soloDigitos) {
    throw new Error(`La identificación ${clean} solo puede contener dígitos numéricos.`);
  }
  const provincia = parseInt(clean.substring(0, 2), 10);
  if (provincia < 1 || provincia > 24) {
    throw new Error(`La identificación ${clean} tiene un código de provincia inválido (${clean.substring(0, 2)}). Debe estar entre 01 y 24.`);
  }
  if (clean.length === 13 && !clean.endsWith('001')) {
    throw new Error(`El RUC de 13 dígitos ${clean} debe terminar en 001.`);
  }

  const errores = [];

  // ═══════════════════════════════════════════════════════════
  // INTENTO 1: Usar proxy local o del servidor (Vite proxy / Vercel rewrites)
  // Nativamente libre de CORS y ad-blockers, excelente rendimiento
  // ═══════════════════════════════════════════════════════════
  try {
    const relativeUrl = getCipherByteUrl(rucParaConsulta, true);
    console.info(`Intentando consulta de RUC vía proxy de servidor/Vite: ${relativeUrl}`);
    const res = await fetch(relativeUrl);
    if (res.ok) {
      const text = await res.text();
      let apiData = JSON.parse(text);
      if (apiData && (apiData.razonSocial || apiData.numeroRuc)) {
        console.info(`✅ RUC ${rucParaConsulta} consultado con éxito vía Proxy Servidor`);
        const mapped = mapearRespuestaCipherByte(apiData, clean, rucParaConsulta);
        saveCachedRuc(clean, rucParaConsulta, mapped);
        return mapped;
      }
    } else if (res.status === 404) {
      throw new Error(`RUC no encontrado (HTTP 404)`);
    } else {
      console.warn(`Proxy de servidor respondió con estado no exitoso: ${res.status}`);
      errores.push(`Proxy Servidor: Estado ${res.status}`);
    }
  } catch (err) {
    if (err.message?.includes('RUC no encontrado')) {
      throw err; // Propagar 404 directamente
    }
    console.warn("Proxy de servidor no disponible o falló, recurriendo a proxies CORS externos...", err.message);
    errores.push(`Proxy Servidor: ${err.message}`);
  }

  // Si el proxy de servidor falló, recurrimos a los proxies CORS externos con la URL absoluta de CipherByte.
  try {
    const targetUrl = getCipherByteUrl(rucParaConsulta, false);
    console.info(`Intentando consulta de RUC vía proxies CORS externos: ${targetUrl}`);
    const { response, via } = await fetchConProxy(targetUrl, 15000);
    
    const text = await response.text();
    let apiData;
    try {
      apiData = JSON.parse(text);
    } catch {
      errores.push(`CipherByte (${via}): Respuesta no es JSON válido.`);
      apiData = null;
    }

    if (apiData && (apiData.razonSocial || apiData.numeroRuc)) {
      console.info(`✅ RUC ${rucParaConsulta} consultado exitosamente via ${via}`);
      const mapped = mapearRespuestaCipherByte(apiData, clean, rucParaConsulta);
      saveCachedRuc(clean, rucParaConsulta, mapped);
      return mapped;
    } else {
      errores.push(`CipherByte (${via}): Sin datos válidos en la respuesta.`);
    }
  } catch (err) {
    if (err.message?.includes('RUC no encontrado')) {
      throw err;
    }
    errores.push(`CipherByte CORS: ${err.message || 'Error'}`);
  }

  // ═══════════════════════════════════════════════════════════
  // FUENTE 2: SRI directo (Bajo demanda si falla CipherByte)
  // Primero intentamos vía Proxy Servidor
  // ═══════════════════════════════════════════════════════════
  try {
    const relativeSriUrl = getSriUrl(rucParaConsulta, true);
    const resSri = await fetch(relativeSriUrl);
    if (resSri.ok) {
      const text = await resSri.text();
      let sriData = JSON.parse(text);
      if (sriData && (sriData.razonSocial || sriData.nombreComercial)) {
        console.info(`✅ RUC ${rucParaConsulta} consultado con éxito en SRI vía Proxy Servidor`);
        const mapped = mapearRespuestaSRI(sriData, clean, rucParaConsulta);
        saveCachedRuc(clean, rucParaConsulta, mapped);
        return mapped;
      }
    }
  } catch (sriErr) {
    console.warn("Consulta SRI vía Proxy Servidor falló, intentando vía CORS proxies...", sriErr.message);
  }

  // Si falla, intentamos SRI vía CORS proxies
  try {
    const sriUrl = getSriUrl(rucParaConsulta, false);
    const { response: sriRes, via: sriVia } = await fetchConProxy(sriUrl, 12000);

    const sriText = await sriRes.text();
    let sriData;
    try {
      sriData = JSON.parse(sriText);
    } catch {
      sriData = null;
    }

    if (sriData && (sriData.razonSocial || sriData.nombreComercial)) {
      console.info(`✅ RUC ${rucParaConsulta} consultado desde SRI via ${sriVia}`);
      const mapped = mapearRespuestaSRI(sriData, clean, rucParaConsulta);
      saveCachedRuc(clean, rucParaConsulta, mapped);
      return mapped;
    }
  } catch (err2) {
    errores.push(`SRI CORS: ${err2.message || 'Error'}`);
  }

  // ═══════════════════════════════════════════════════════════
  // TODAS LAS FUENTES FALLARON — Error transparente al usuario
  // ═══════════════════════════════════════════════════════════
  console.error("Todas las fuentes de consulta de RUC fallaron:", errores);
  throw new Error(
    `No se pudieron obtener los datos reales del SRI para el RUC/CI ${rucParaConsulta}. ` +
    `Verifique el número e intente de nuevo. (Detalles: ${errores.join(' | ')})`
  );
}

// ═══════════════════════════════════════════════════════════
// MAPEADORES de respuesta de APIs a formato interno
// ═══════════════════════════════════════════════════════════

function mapearRespuestaCipherByte(apiData, originalInput, rucConsultado) {
  const razonSocial = apiData.razonSocial || '';
  const mainEst = apiData.establecimientos?.find(e => e.matriz === 'SI') || 
                  apiData.establecimientos?.[0] || 
                  null;
  
  const nombreComercial = mainEst?.nombreFantasiaComercial || razonSocial;
  const direccionMatriz = mainEst?.direccionCompleta || 'Ecuador';
  
  // Determinar tipo de contribuyente desde el régimen
  let typeContribuyente = 'general';
  const reg = String(apiData.regimen || '').toUpperCase();
  if (reg.includes('POPULAR')) typeContribuyente = 'rimpe_popular';
  else if (reg.includes('EMPRENDEDOR')) typeContribuyente = 'rimpe_emprendedor';
  else if (reg.includes('MICROEMPRESA')) typeContribuyente = 'microempresas';

  // Mapear establecimientos/sucursales
  const sucursalesMapped = (apiData.establecimientos || []).map(est => ({
    codigo: est.numeroEstablecimiento || '001',
    nombre: est.nombreFantasiaComercial || nombreComercial,
    direccion: est.direccionCompleta || direccionMatriz,
    activa: est.estado === 'ABIERTO',
    bodegas: ['Bodega Central']
  }));

  // Determinar estado de obligaciones
  const obligadoRaw = String(apiData.obligadoLlevarContabilidad || '').toUpperCase();
  const agenteRaw = String(apiData.agenteRetencion || '').toUpperCase();
  const especialRaw = String(apiData.contribuyenteEspecial || '').toUpperCase();

  return {
    ruc: apiData.numeroRuc || rucConsultado,
    name: razonSocial,
    razonSocial: razonSocial,
    nombreComercial: nombreComercial,
    direccion: direccionMatriz,
    tipoIdentificacion: originalInput.length === 13 ? 'ruc' : 'cedula',
    telefono: '',
    email: '',
    tipoContribuyente: typeContribuyente,
    rucActivo: apiData.estadoContribuyenteRuc === 'ACTIVO',
    rucEstado: apiData.estadoContribuyenteRuc || 'DESCONOCIDO',
    obligadoContabilidad: obligadoRaw === 'SI' || obligadoRaw === 'SÍ',
    agenteRetencion: agenteRaw !== 'NO' && agenteRaw !== '' && agenteRaw !== 'undefined',
    agenteResolucion: (agenteRaw !== 'NO' && agenteRaw !== '' && agenteRaw !== 'undefined') ? apiData.agenteRetencion : '',
    contribuyenteEspecial: especialRaw !== 'NO' && especialRaw !== '' && especialRaw !== 'undefined',
    especialResolucion: (especialRaw !== 'NO' && especialRaw !== '' && especialRaw !== 'undefined') ? apiData.contribuyenteEspecial : '',
    actividadEconomica: apiData.actividadEconomicaPrincipal || '',
    establecimientos: sucursalesMapped.length > 0 ? sucursalesMapped : [
      {
        codigo: '001',
        nombre: nombreComercial,
        direccion: direccionMatriz,
        activa: true,
        bodegas: ['Bodega Central']
      }
    ]
  };
}

function mapearRespuestaSRI(sriData, originalInput, rucConsultado) {
  const razonSocial = sriData.razonSocial || sriData.nombreComercial || '';
  const nombreComercial = sriData.nombreComercial || razonSocial;
  const direccion = sriData.direccionMatriz || sriData.direccion || 'Ecuador';

  let typeContribuyente = 'general';
  const clase = String(sriData.clase || sriData.tipoContribuyente || '').toUpperCase();
  if (clase.includes('POPULAR')) typeContribuyente = 'rimpe_popular';
  else if (clase.includes('EMPRENDEDOR')) typeContribuyente = 'rimpe_emprendedor';
  else if (clase.includes('MICROEMPRESA')) typeContribuyente = 'microempresas';

  const obligadoRaw = String(sriData.obligadoLlevarContabilidad || '').toUpperCase();

  return {
    ruc: sriData.numeroRuc || rucConsultado,
    name: razonSocial,
    razonSocial: razonSocial,
    nombreComercial: nombreComercial,
    direccion: direccion,
    tipoIdentificacion: originalInput.length === 13 ? 'ruc' : 'cedula',
    telefono: '',
    email: '',
    tipoContribuyente: typeContribuyente,
    rucActivo: sriData.estadoContribuyenteRuc === 'ACTIVO' || sriData.estado === 'ACTIVO',
    rucEstado: sriData.estadoContribuyenteRuc || sriData.estado || 'DESCONOCIDO',
    obligadoContabilidad: obligadoRaw === 'SI' || obligadoRaw === 'SÍ',
    agenteRetencion: false,
    agenteResolucion: '',
    contribuyenteEspecial: false,
    especialResolucion: '',
    actividadEconomica: sriData.actividadEconomicaPrincipal || '',
    establecimientos: [
      {
        codigo: '001',
        nombre: nombreComercial,
        direccion: direccion,
        activa: true,
        bodegas: ['Bodega Central']
      }
    ]
  };
}
