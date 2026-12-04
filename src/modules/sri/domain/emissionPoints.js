/**
 * Capa de Dominio — Gestión Multi-Establecimiento, Puntos de Emisión y Secuenciales SRI.
 * Permite que cada establecimiento (001, 002, 003...) tenga su propio nombre comercial,
 * dirección de establecimiento, puntos de emisión y secuenciales independientes por documento.
 */
import { padThreeDigitCode, isValidEmissionCode } from './fiscalMath.js';

export const SRI_DOC_CODES = {
  factura: '01',
  liquidacion: '03',
  nota_credito: '04',
  nota_debito: '05',
  guia_remision: '06',
  retencion: '07',
  nota_venta: 'NV'
};

export const SRI_SEQUENCE_DOCS = [
  { key: 'secuencialFactura', docType: 'factura', code: '01', label: 'Factura (01)' },
  { key: 'secuencialRetencion', docType: 'retencion', code: '07', label: 'Retención (07)' },
  { key: 'secuencialNotaCredito', docType: 'nota_credito', code: '04', label: 'Nota de Crédito (04)' },
  { key: 'secuencialNotaDebito', docType: 'nota_debito', code: '05', label: 'Nota de Débito (05)' },
  { key: 'secuencialLiquidacion', docType: 'liquidacion', code: '03', label: 'Liquidación de Compra (03)' },
  { key: 'secuencialGuiaRemision', docType: 'guia_remision', code: '06', label: 'Guía de Remisión (06)' },
  { key: 'secuencialNotaVenta', docType: 'nota_venta', code: 'NV', label: 'Nota de Venta / Recibo' }
];

export function buildEmissionSeriesKey({ ambiente = '1', estab = '001', ptoEmi = '001', docType = 'factura' }) {
  const amb = String(ambiente || '1') === '2' ? '2' : '1';
  const e = padThreeDigitCode(estab, '001');
  const p = padThreeDigitCode(ptoEmi, '001');
  const code = SRI_DOC_CODES[docType] || docType;
  return `${amb}_${e}_${p}_${code}`;
}

/**
 * Construye el ID canónico del contador en Firestore (`sri_sequences/{scope}`).
 */
export function buildSequenceScope({ ruc = '', ambiente = '1', secKey = 'secuencialFactura', estab = '001', ptoEmi = '001' }) {
  const cleanRuc = String(ruc || '').replace(/\s+/g, '');
  const amb = String(ambiente || '1') === '2' ? '2' : '1';
  const e = padThreeDigitCode(estab, '001');
  const p = padThreeDigitCode(ptoEmi, '001');
  return `${cleanRuc}_${amb}_${secKey}_${e}_${p}`;
}

/**
 * Normaliza la lista de establecimientos (`sucursales`) de una empresa, garantizando códigos
 * de 3 dígitos (`001`, `002`, ...) y atributos propios de emisión (nombre comercial, dirección,
 * teléfono, ciudad, bodegas asignadas y estado).
 */
export function normalizeEstablishments(fiscalConfig = {}) {
  const fallbackName = String(fiscalConfig.nombreComercial || fiscalConfig.razonSocial || 'Casa Matriz').trim();
  const fallbackAddress = String(fiscalConfig.direccionMatriz || fiscalConfig.dirMatriz || fiscalConfig.direccion || 'Ecuador').trim();
  const fallbackPhone = String(fiscalConfig.telefonoContacto || fiscalConfig.telefono || '').trim();
  const fallbackCity = String(fiscalConfig.ciudad || '').trim();
  const rawList = Array.isArray(fiscalConfig.sucursales) ? fiscalConfig.sucursales : [];

  const seen = new Set();
  const list = [];

  rawList.forEach((branch) => {
    if (!branch) return;
    const codigo = padThreeDigitCode(branch.codigo || branch.estab || branch.numeroEstablecimiento, '');
    if (!codigo || seen.has(codigo)) return;
    seen.add(codigo);
    const nombre = String(branch.nombreComercial || branch.nombre || branch.nombreFantasiaComercial || fallbackName).trim();
    list.push({
      codigo,
      nombre,
      nombreComercial: nombre,
      direccion: String(branch.direccion || branch.direccionCompleta || fallbackAddress).trim(),
      telefono: String(branch.telefono || fallbackPhone).trim(),
      ciudad: String(branch.ciudad || fallbackCity).trim(),
      activa: branch.activa !== false,
      esMatriz: branch.esMatriz === true || codigo === '001',
      bodegas: Array.isArray(branch.bodegas) ? branch.bodegas.filter(Boolean) : []
    });
  });

  const defaultEstab = padThreeDigitCode(fiscalConfig.establecimiento, '001');
  if (!seen.has(defaultEstab)) {
    list.unshift({
      codigo: defaultEstab,
      nombre: fallbackName,
      nombreComercial: fallbackName,
      direccion: fallbackAddress,
      telefono: fallbackPhone,
      ciudad: fallbackCity,
      activa: true,
      esMatriz: defaultEstab === '001',
      bodegas: Array.isArray(fiscalConfig.bodegas) && fiscalConfig.bodegas.length > 0 ? [fiscalConfig.bodegas[0]] : ['Bodega Central']
    });
    seen.add(defaultEstab);
  }

  return list.sort((a, b) => a.codigo.localeCompare(b.codigo));
}

/**
 * Normaliza la lista de puntos de emisión de una empresa preservando la configuración
 * legacy (`establecimiento` y `puntoEmision` raíz en `finances_settings/config`) y
 * vinculando cada punto con los metadatos de su establecimiento (001, 002, ...).
 */
export function normalizeEmissionPoints(fiscalConfig = {}) {
  const defaultEstab = padThreeDigitCode(fiscalConfig.establecimiento, '001');
  const defaultPto = padThreeDigitCode(fiscalConfig.puntoEmision, '001');
  const establishments = normalizeEstablishments(fiscalConfig);
  const estByCode = new Map(establishments.map((e) => [e.codigo, e]));
  const existing = Array.isArray(fiscalConfig.puntosEmision) ? fiscalConfig.puntosEmision : [];

  const list = existing
    .filter((ep) => ep && (ep.estab || ep.establecimiento) && (ep.ptoEmi || ep.puntoEmision))
    .map((ep, idx) => {
      const estab = padThreeDigitCode(ep.estab || ep.establecimiento, defaultEstab);
      const ptoEmi = padThreeDigitCode(ep.ptoEmi || ep.puntoEmision, defaultPto);
      const branch = estByCode.get(estab);
      const commercialName = String(
        ep.nombreComercial || branch?.nombreComercial || branch?.nombre || fiscalConfig.nombreComercial || fiscalConfig.razonSocial || ''
      ).trim();
      const address = String(
        ep.direccion || branch?.direccion || fiscalConfig.direccionMatriz || fiscalConfig.dirMatriz || ''
      ).trim();
      return {
        id: ep.id || `ep_${estab}_${ptoEmi}_${idx}`,
        estab,
        ptoEmi,
        label: String(ep.label || ep.nombre || `Punto ${estab}-${ptoEmi}`).trim(),
        branchName: String(ep.branchName || ep.sucursal || commercialName || (estab === '001' ? 'Matriz' : `Establecimiento ${estab}`)).trim(),
        nombreComercial: commercialName,
        direccion: address,
        active: ep.active !== false && (branch ? branch.activa !== false : true),
        locked: ep.locked === true,
        assignedUserIds: Array.isArray(ep.assignedUserIds) ? ep.assignedUserIds : [],
        isDefault: Boolean(ep.isDefault)
      };
    });

  // Asegurar que exista el punto principal configurado en raíz
  const hasPrimary = list.some((ep) => ep.estab === defaultEstab && ep.ptoEmi === defaultPto);
  if (!hasPrimary) {
    const primaryBranch = estByCode.get(defaultEstab);
    const primaryCommercial = String(primaryBranch?.nombreComercial || primaryBranch?.nombre || fiscalConfig.nombreComercial || fiscalConfig.razonSocial || 'Matriz').trim();
    list.unshift({
      id: `ep_${defaultEstab}_${defaultPto}`,
      estab: defaultEstab,
      ptoEmi: defaultPto,
      label: `Principal ${defaultEstab}-${defaultPto}`,
      branchName: primaryCommercial,
      nombreComercial: primaryCommercial,
      direccion: String(primaryBranch?.direccion || fiscalConfig.direccionMatriz || '').trim(),
      active: true,
      locked: false,
      assignedUserIds: [],
      isDefault: true
    });
  } else if (!list.some((ep) => ep.isDefault)) {
    const primary = list.find((ep) => ep.estab === defaultEstab && ep.ptoEmi === defaultPto);
    if (primary) primary.isDefault = true;
  }

  // Asegurar que cada establecimiento activo tenga al menos un punto de emisión (estab-001) disponible
  establishments.forEach((branch) => {
    if (!branch.activa) return;
    const hasForEstab = list.some((ep) => ep.estab === branch.codigo);
    if (!hasForEstab) {
      list.push({
        id: `ep_${branch.codigo}_001`,
        estab: branch.codigo,
        ptoEmi: '001',
        label: `Caja Principal ${branch.codigo}-001`,
        branchName: branch.nombreComercial || branch.nombre,
        nombreComercial: branch.nombreComercial || branch.nombre,
        direccion: branch.direccion,
        active: true,
        locked: false,
        assignedUserIds: [],
        isDefault: false
      });
    }
  });

  return list.sort((a, b) => `${a.estab}-${a.ptoEmi}`.localeCompare(`${b.estab}-${b.ptoEmi}`));
}

/**
 * Resuelve la configuración efectiva del emisor para emitir un comprobante SRI desde
 * un establecimiento y punto de emisión específicos (ej. Estab. 002, Pto. 001).
 * - `<dirMatriz>` siempre conserva la dirección legal de la Matriz (`001` / global).
 * - `<nombreComercial>` y `<dirEstablecimiento>` toman los datos propios del establecimiento emisor.
 */
export function resolveEmitterForEmission(fiscalConfig = {}, override = null) {
  const defaultEstab = padThreeDigitCode(fiscalConfig.establecimiento, '001');
  const defaultPto = padThreeDigitCode(fiscalConfig.puntoEmision, '001');
  const effectiveEstab = override?.estab || override?.establecimiento
    ? padThreeDigitCode(override.estab || override.establecimiento, defaultEstab)
    : defaultEstab;
  const effectivePto = override?.ptoEmi || override?.puntoEmision
    ? padThreeDigitCode(override.ptoEmi || override.puntoEmision, defaultPto)
    : defaultPto;

  const establishments = normalizeEstablishments(fiscalConfig);
  const points = normalizeEmissionPoints(fiscalConfig);
  const matrizBranch = establishments.find((b) => b.codigo === '001' || b.esMatriz);
  const activeBranch = establishments.find((b) => b.codigo === effectiveEstab);
  const matchedPoint = points.find((ep) => ep.estab === effectiveEstab && ep.ptoEmi === effectivePto);

  const direccionMatriz = String(
    fiscalConfig.direccionMatriz || fiscalConfig.dirMatriz || matrizBranch?.direccion || fiscalConfig.direccion || 'Ecuador'
  ).trim();

  const dirEstablecimiento = String(
    override?.dirEstablecimiento ||
    override?.direccion ||
    matchedPoint?.direccion ||
    activeBranch?.direccion ||
    direccionMatriz
  ).trim();

  const nombreComercial = String(
    override?.nombreComercial ||
    activeBranch?.nombreComercial ||
    activeBranch?.nombre ||
    matchedPoint?.nombreComercial ||
    fiscalConfig.nombreComercial ||
    fiscalConfig.razonSocial ||
    ''
  ).trim();

  const telefonoContacto = String(
    activeBranch?.telefono || fiscalConfig.telefonoContacto || fiscalConfig.telefono || ''
  ).trim();

  const ciudad = String(
    activeBranch?.ciudad || fiscalConfig.ciudad || ''
  ).trim();

  return {
    ...fiscalConfig,
    establecimiento: effectiveEstab,
    puntoEmision: effectivePto,
    nombreComercial,
    direccionMatriz,
    dirMatriz: direccionMatriz,
    dirEstablecimiento,
    telefonoContacto,
    telefono: telefonoContacto || fiscalConfig.telefono || '',
    ciudad: ciudad || fiscalConfig.ciudad || '',
    establishmentCode: effectiveEstab,
    establishmentName: activeBranch?.nombre || nombreComercial,
    emissionPointLabel: matchedPoint?.label || `${effectiveEstab}-${effectivePto}`
  };
}

/**
 * Valida que no se retroceda un secuencial por debajo del último ya emitido/autorizado
 * en la misma serie `(ambiente, estab, ptoEmi, docType)`.
 */
export function validateSequentialChange({ currentFloor = 1, proposedNext = 1 }) {
  const floor = Math.max(1, Number.parseInt(currentFloor, 10) || 1);
  const next = Number.parseInt(proposedNext, 10);
  if (!Number.isInteger(next) || next < 1 || next > 999999999) {
    return { valid: false, message: 'El secuencial debe ser un número entero entre 1 y 999999999.' };
  }
  if (next < floor) {
    return {
      valid: false,
      message: `Bloqueado por seguridad SRI: no puedes retroceder el secuencial a ${String(next).padStart(9, '0')} porque ya existe un comprobante emitido hasta ${String(floor - 1).padStart(9, '0')} en esta serie.`
    };
  }
  if (next - floor > 50) {
    return {
      valid: true,
      warning: `Estás saltando ${next - floor} números en la secuencia (${String(floor).padStart(9, '0')} → ${String(next).padStart(9, '0')}). Confirma que sea intencional.`
    };
  }
  return { valid: true };
}

export function validateEmissionPointInput({ estab, ptoEmi, existingPoints = [], editingId = null }) {
  if (!isValidEmissionCode(estab)) {
    return { valid: false, message: 'El establecimiento debe tener 3 dígitos y ser distinto de 000 (ej. 001).' };
  }
  if (!isValidEmissionCode(ptoEmi)) {
    return { valid: false, message: 'El punto de emisión debe tener 3 dígitos y ser distinto de 000 (ej. 001).' };
  }
  const duplicate = existingPoints.some(
    (ep) => ep.estab === estab && ep.ptoEmi === ptoEmi && ep.id !== editingId
  );
  if (duplicate) {
    return { valid: false, message: `El punto de emisión ${estab}-${ptoEmi} ya está registrado.` };
  }
  return { valid: true };
}
