import { roundMoney } from './paymentModel.js';
import { taxRateFor } from './productModel.js';
/**
 * Motor de cálculo unificado para POS, Ventas Administrativas y Simulador de Promociones.
 *
 * Implementa los 9 pasos del motor de cálculo considerando tax_mode,
 * prorrateo proporcional de descuentos generales y cálculo correcto de IVA.
 * Soporta combinaciones avanzadas para cualquier tipo de negocio:
 * - SIEMPRE (directo %, monto fijo $, quitar IVA)
 * - A_PARTIR_DE (volumen mínimo: desde X unidades)
 * - POR_CADA (escalonado por bloques de X unidades)
 * - NXM (lleva N, paga M — ej. 2x1, 3x2, 4x3)
 * - SEGUNDA_UNIDAD (N-ésima unidad con X% de descuento — ej. 2da al 50%)
 * - PRECIO_ESPECIAL (precio unitario fijo especial a partir de X unidades)
 * - Tope máximo de descuento (tope_descuento) y monto mínimo en venta (monto_minimo)
 * - Vigencia por fechas, días de la semana y franja horaria (Happy Hour / 24h)
 */

const DAY_MAP = {
  LUN: 'LUN', MAR: 'MAR', MIE: 'MIE', JUE: 'JUE', VIE: 'VIE', SAB: 'SAB', DOM: 'DOM',
  LU: 'LUN', MA: 'MAR', MI: 'MIE', JU: 'JUE', VI: 'VIE', SA: 'SAB', DO: 'DOM',
  LUNES: 'LUN', MARTES: 'MAR', MIERCOLES: 'MIE', JUEVES: 'JUE', VIERNES: 'VIE', SABADO: 'SAB', DOMINGO: 'DOM',
};

export function getEcuadorNowContext(now = new Date()) {
  const ecDateStr = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil' }).format(now);
  const formatterDay = new Intl.DateTimeFormat('es-EC', { weekday: 'short', timeZone: 'America/Guayaquil' });
  let rawDay = formatterDay.format(now).toUpperCase();
  rawDay = rawDay.replace(/\./g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const dayOfWeek = DAY_MAP[rawDay] || rawDay;
  const ecTimeStr = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return { ecDateStr, dayOfWeek, ecTimeStr };
}

export function isDiscountScheduleActive(discount, now = new Date()) {
  if (!discount || discount.activo === false) return false;
  if (discount.id === 'manual' || discount.manual === true) return true;

  const { ecDateStr, dayOfWeek, ecTimeStr } = getEcuadorNowContext(now);

  // 1. Fechas de vigencia (Formato YYYY-MM-DD en Ecuador UTC-5)
  const fInicio = typeof discount.fecha_inicio === 'string' ? discount.fecha_inicio.substring(0, 10) : discount.fecha_inicio;
  const fFin = typeof discount.fecha_fin === 'string' ? discount.fecha_fin.substring(0, 10) : discount.fecha_fin;
  if (fInicio && ecDateStr < fInicio) return false;
  if (fFin && ecDateStr > fFin) return false;

  // 2. Días de la semana (soporta dias_semana o dias_validos de promociones)
  const activeDays = Array.isArray(discount.dias_semana) && discount.dias_semana.length > 0
    ? discount.dias_semana
    : (Array.isArray(discount.dias_validos) && discount.dias_validos.length > 0 ? discount.dias_validos : null);
  if (activeDays && !activeDays.includes(dayOfWeek)) {
    return false;
  }

  // 3. Horarios específicos (Formato HH:MM de 24 horas; soporta franja nocturna ej. 20:00 a 02:00)
  if (discount.activo_24h === false) {
    if (!discount.hora_inicio || !discount.hora_fin) return false;
    if (discount.hora_inicio <= discount.hora_fin) {
      if (ecTimeStr < discount.hora_inicio || ecTimeStr > discount.hora_fin) return false;
    } else {
      // Franja que cruza medianoche
      if (ecTimeStr < discount.hora_inicio && ecTimeStr > discount.hora_fin) return false;
    }
  }

  return true;
}

/**
 * Clasifica el estado actual de un descuento o promoción para mostrarlo claramente en la tabla.
 */
export function getDiscountLiveStatus(rule, now = new Date()) {
  if (!rule || rule.activo === false) return { code: 'inactivo', label: 'Pausado' };
  const { ecDateStr } = getEcuadorNowContext(now);
  const fInicio = typeof rule.fecha_inicio === 'string' ? rule.fecha_inicio.substring(0, 10) : '';
  const fFin = typeof rule.fecha_fin === 'string' ? rule.fecha_fin.substring(0, 10) : '';
  if (fFin && ecDateStr > fFin) return { code: 'vencido', label: 'Vencido' };
  if (fInicio && ecDateStr < fInicio) return { code: 'programado', label: 'Programado' };
  if (!isDiscountScheduleActive(rule, now)) return { code: 'fuera_horario', label: 'Fuera de horario' };
  return { code: 'vigente', label: 'Vigente ahora' };
}

/**
 * Genera una descripción clara en español natural de cualquier combinación de descuento.
 */
export function describeDiscountRule(rule = {}) {
  const metodo = String(rule.metodo || 'SIEMPRE').toUpperCase();
  const tipo = String(rule.tipo_valor || 'PORCENTAJE').toUpperCase();
  const val = Number(rule.valor || 0);
  const cantVol = Math.max(1, Number(rule.cantidad_volumen) || 1);
  const lleva = Math.max(2, Number(rule.lleva_cantidad) || cantVol || 2);
  const paga = Math.max(1, Math.min(lleva - 1, Number(rule.paga_cantidad) || 1));
  const cap = Number(rule.tope_descuento || 0);
  const minSale = Number(rule.monto_minimo || 0);

  let core = '';
  if (metodo === 'NXM') {
    core = `Lleva ${lleva} y paga ${paga} (${lleva}x${paga})`;
  } else if (metodo === 'SEGUNDA_UNIDAD') {
    const nth = Math.max(2, cantVol);
    const ordinal = nth === 2 ? '2da unidad' : `cada ${nth}ta unidad`;
    core = tipo === 'MONTO_FIJO'
      ? `$${val.toFixed(2)} menos en la ${ordinal}`
      : `${val}% de descuento en la ${ordinal}`;
  } else if (metodo === 'PRECIO_ESPECIAL') {
    core = `Precio especial $${val.toFixed(2)} c/u${cantVol > 1 ? ` desde ${cantVol} u.` : ''}`;
  } else {
    const benefit = tipo === 'SIN_IVA'
      ? 'Sin IVA (descuenta el IVA)'
      : tipo === 'MONTO_FIJO'
        ? `$${val.toFixed(2)} fijo`
        : `${val}% de descuento`;
    if (metodo === 'A_PARTIR_DE') {
      core = `${benefit} a partir de ${cantVol} u.`;
    } else if (metodo === 'POR_CADA') {
      core = `${benefit} por cada ${cantVol} u.`;
    } else {
      core = `${benefit} directo`;
    }
  }

  const extras = [];
  if (minSale > 0 && rule.alcance === 'VENTA') extras.push(`en compras desde $${minSale.toFixed(2)}`);
  if (cap > 0) extras.push(`tope máx. $${cap.toFixed(2)}`);
  if (rule.activo_24h === false && rule.hora_inicio && rule.hora_fin) {
    extras.push(`de ${rule.hora_inicio} a ${rule.hora_fin}`);
  }
  return extras.length ? `${core} · ${extras.join(' · ')}` : core;
}

/**
 * Evalúa si una promoción aplica a un producto/línea específica en POS o Ventas.
 */
export function doesPromotionMatchProduct(promo, product, item, now = new Date()) {
  if (!promo || !isDiscountScheduleActive(promo, now)) return false;
  const scope = String(promo.alcance_aplicacion || '').toUpperCase();
  const productId = item?.productId || product?.id || '';

  if (scope === 'PRODUCTO_ESPECIFICO') {
    return Boolean(productId && promo.target_id === productId);
  }
  if (scope === 'PRODUCTOS_MULTIPLES') {
    const ids = Array.isArray(promo.target_ids) ? promo.target_ids : [];
    return Boolean(productId && ids.includes(productId));
  }
  if (scope === 'CATEGORIA') {
    const prodCat = String(product?.categoria || '').trim().toLowerCase();
    const target = String(promo.target_id || '').trim().toLowerCase();
    return Boolean(target && prodCat && prodCat === target);
  }
  if (scope === 'MARCA') {
    const prodBrand = String(product?.marca || '').trim().toLowerCase();
    const target = String(promo.target_id || '').trim().toLowerCase();
    return Boolean(target && prodBrand && prodBrand === target);
  }
  if (scope === 'TODO_CATALOGO') {
    return true;
  }
  return false;
}

export function calculateTransactionTotals(items = [], generalDiscount = null, now = new Date()) {
  // Paso 1 a 4 por cada item:
  const processedItems = items.map(item => {
    const precioDigitado = Number(item.price) || 0;
    const cantidad = Number(item.quantity) || 0;

    // Normalizar tarifa IVA (ej: 15 o 0.15)
    const tarifaIva = taxRateFor(item);
    const taxMode = item.tax_mode || 'EXCLUIDO';

    // Paso 1 - Extraer base sin impuesto
    let precioBaseUnitario = precioDigitado;
    if (taxMode === 'INCLUIDO') {
      precioBaseUnitario = precioDigitado / (1 + tarifaIva);
    }

    // Paso 2 - Subtotal bruto (conservamos la base exacta sin redondeo prematuro para respetar PVP con IVA)
    const subtotalBrutoExact = cantidad * precioBaseUnitario;
    const subtotalBruto = roundMoney(subtotalBrutoExact);

    // Paso 3 - Aplicar descuento de PRODUCTO condicionado por volumen, mecánica y vigencia
    let descuentoLinea = 0;
    let appliedDiscountId = item.id_descuento_aplicado || '';
    let appliedDiscountValue = Number(item.discount_value) || 0;
    let appliedDiscountType = item.discount_type || 'PORCENTAJE';

    const discount = item.descuento_objeto;
    if (discount && isDiscountScheduleActive(discount, now)) {
      const metodo = String(discount.metodo || 'SIEMPRE').toUpperCase();
      const cantVol = Math.max(1, Number(discount.cantidad_volumen) || 1);
      const discVal = Number(discount.valor) || 0;
      const typeVal = String(discount.tipo_valor || 'PORCENTAJE').toUpperCase();
      const cap = Number(discount.tope_descuento) || 0;

      appliedDiscountId = discount.id;
      appliedDiscountValue = discVal;
      appliedDiscountType = typeVal;

      if (metodo === 'SIEMPRE') {
        if (typeVal === 'PORCENTAJE') {
          descuentoLinea = subtotalBruto * (discVal / 100);
        } else if (typeVal === 'MONTO_FIJO') {
          descuentoLinea = cantidad * discVal;
        } else if (typeVal === 'SIN_IVA') {
          descuentoLinea = subtotalBruto * (tarifaIva / (1 + tarifaIva));
        }
      } else if (metodo === 'POR_CADA') {
        const grupos = Math.floor(cantidad / cantVol);
        if (grupos > 0) {
          const cantDescontada = grupos * cantVol;
          if (typeVal === 'PORCENTAJE') {
            descuentoLinea = (cantDescontada * precioBaseUnitario) * (discVal / 100);
          } else if (typeVal === 'MONTO_FIJO') {
            descuentoLinea = grupos * discVal;
          } else if (typeVal === 'SIN_IVA') {
            descuentoLinea = (cantDescontada * precioBaseUnitario) * (tarifaIva / (1 + tarifaIva));
          }
        }
      } else if (metodo === 'A_PARTIR_DE') {
        if (cantidad >= cantVol) {
          if (typeVal === 'PORCENTAJE') {
            descuentoLinea = subtotalBruto * (discVal / 100);
          } else if (typeVal === 'MONTO_FIJO') {
            descuentoLinea = discVal; // Descuento único en la línea
          } else if (typeVal === 'SIN_IVA') {
            descuentoLinea = subtotalBruto * (tarifaIva / (1 + tarifaIva));
          }
        }
      } else if (metodo === 'NXM') {
        // Lleva N y Paga M (ej. 2x1, 3x2, 4x3)
        const lleva = Math.max(2, Math.floor(Number(discount.lleva_cantidad) || cantVol || 2));
        const paga = Math.max(1, Math.min(lleva - 1, Math.floor(Number(discount.paga_cantidad) || 1)));
        const grupos = Math.floor(cantidad / lleva);
        if (grupos > 0) {
          const gratis = grupos * (lleva - paga);
          descuentoLinea = gratis * precioBaseUnitario;
        }
      } else if (metodo === 'SEGUNDA_UNIDAD') {
        // N-ésima unidad con descuento (ej. 2da unidad al 50% de descuento)
        const nth = Math.max(2, Math.floor(cantVol));
        const unidadesConDesc = Math.floor(cantidad / nth);
        if (unidadesConDesc > 0) {
          if (typeVal === 'MONTO_FIJO') {
            descuentoLinea = unidadesConDesc * discVal;
          } else {
            descuentoLinea = unidadesConDesc * precioBaseUnitario * (discVal / 100);
          }
        }
      } else if (metodo === 'PRECIO_ESPECIAL') {
        // Precio unitario especial a partir de X unidades
        if (cantidad >= cantVol && discVal >= 0) {
          const targetBase = taxMode === 'INCLUIDO' ? (discVal / (1 + tarifaIva)) : discVal;
          if (targetBase < precioBaseUnitario) {
            descuentoLinea = (precioBaseUnitario - targetBase) * cantidad;
          }
        }
      }

      if (cap > 0 && descuentoLinea > cap) {
        descuentoLinea = cap;
      }
    } else if (!discount && (item.id_descuento_aplicado || item.id_promocion_aplicada || item.itemDiscount || item.discount || item.discount_value)) {
      // Soporte para descuentos directos legacy o manuales pasados por propiedades básicas
      const discVal = Number(item.discount_value) || Number(item.itemDiscount) || Number(item.discount) || 0;
      appliedDiscountValue = discVal;
      appliedDiscountType = item.discount_type || 'MONTO_FIJO';
      if (appliedDiscountType === 'PORCENTAJE') {
        descuentoLinea = subtotalBruto * (discVal / 100);
      } else if (appliedDiscountType === 'MONTO_FIJO') {
        descuentoLinea = discVal;
      } else if (appliedDiscountType === 'SIN_IVA') {
        descuentoLinea = subtotalBruto * (tarifaIva / (1 + tarifaIva));
      }
    }

    descuentoLinea = roundMoney(Math.max(0, Math.min(subtotalBruto, descuentoLinea)));

    // Monto de descuento equivalente en PVP comercial (ej. IVA completo $30.00)
    let descuentoPvp = descuentoLinea;
    if (appliedDiscountType === 'SIN_IVA') {
      descuentoPvp = roundMoney(cantidad * precioBaseUnitario * tarifaIva);
    } else if (appliedDiscountType === 'PORCENTAJE' || (discount && ['NXM', 'SEGUNDA_UNIDAD', 'PRECIO_ESPECIAL'].includes(String(discount.metodo || '').toUpperCase()))) {
      descuentoPvp = roundMoney(descuentoLinea * (1 + tarifaIva));
    }

    // Paso 4 - Subtotal neto de línea
    const subtotalNetoLinea = roundMoney(subtotalBruto - descuentoLinea);

    return {
      ...item,
      id_descuento_aplicado: appliedDiscountId,
      discount_value: appliedDiscountValue,
      discount_type: appliedDiscountType,
      precio_base_unitario: precioBaseUnitario,
      subtotal_bruto: subtotalBruto,
      _subtotal_bruto_exact: subtotalBrutoExact,
      _precio_digitado: precioDigitado,
      _tax_mode: taxMode,
      monto_descuento_linea: descuentoLinea,
      monto_descuento_pvp: descuentoPvp,
      subtotal_neto_linea: subtotalNetoLinea,
      tarifa_iva: tarifaIva
    };
  });

  // Paso 5 - subtotal_general_neto = suma(subtotal_neto_linea de todas las líneas)
  const subtotalGeneralNeto = processedItems.reduce((acc, item) => acc + item.subtotal_neto_linea, 0);
  const totalQuantity = processedItems.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);

  // Paso 6 - descuento_venta = calcular sobre subtotal_general_neto
  let montoDescuentoVenta = 0;
  const generalTypeVal = generalDiscount
    ? String(generalDiscount.tipo_valor || generalDiscount.type || 'PORCENTAJE').toUpperCase()
    : '';
  const generalMinAmount = Number(generalDiscount?.monto_minimo || 0);
  const generalMinQty = String(generalDiscount?.metodo || '').toUpperCase() === 'A_PARTIR_DE'
    ? Math.max(1, Number(generalDiscount?.cantidad_volumen) || 1)
    : 0;
  const generalCap = Number(generalDiscount?.tope_descuento || 0);

  const meetsGeneralConditions = Boolean(
    generalDiscount &&
    isDiscountScheduleActive(generalDiscount, now) &&
    (generalMinAmount <= 0 || subtotalGeneralNeto >= generalMinAmount - 0.0001) &&
    (generalMinQty <= 0 || totalQuantity >= generalMinQty)
  );
  const isSinIvaGeneral = Boolean(meetsGeneralConditions && generalTypeVal === 'SIN_IVA');

  if (meetsGeneralConditions) {
    const val = Number(generalDiscount.valor !== undefined ? generalDiscount.valor : generalDiscount.value) || 0;
    if (generalTypeVal === 'PORCENTAJE' || generalTypeVal === 'PERCENT') {
      montoDescuentoVenta = subtotalGeneralNeto * (val / 100);
    } else if (generalTypeVal === 'MONTO_FIJO' || generalTypeVal === 'FIXED') {
      montoDescuentoVenta = val;
    } else if (generalTypeVal === 'SIN_IVA') {
      montoDescuentoVenta = processedItems.reduce((acc, item) => {
        return acc + item.subtotal_neto_linea * (item.tarifa_iva / (1 + item.tarifa_iva));
      }, 0);
    }
    if (generalCap > 0 && montoDescuentoVenta > generalCap) {
      montoDescuentoVenta = generalCap;
    }
    montoDescuentoVenta = roundMoney(Math.max(0, Math.min(subtotalGeneralNeto, montoDescuentoVenta)));
  }

  // Paso 7 & 8 & 9 - Prorratear, calcular IVA y totales por línea
  const prorationDenominator = isSinIvaGeneral
    ? processedItems.reduce((acc, item) => acc + (item.tarifa_iva > 0 ? item.subtotal_neto_linea : 0), 0)
    : subtotalGeneralNeto;

  let totalIva = 0;
  let totalNetoFinal = 0;

  let allocatedDiscount = 0;
  let cumulativeBase = 0;
  const finalItems = processedItems.map(item => {
    let descuentoProrrateado = 0;
    const eligibleForProration = !isSinIvaGeneral || item.tarifa_iva > 0;
    if (prorationDenominator > 0 && eligibleForProration) {
      cumulativeBase += item.subtotal_neto_linea;
      const cumulativeDiscount = roundMoney(montoDescuentoVenta * cumulativeBase / prorationDenominator);
      descuentoProrrateado = roundMoney(cumulativeDiscount - allocatedDiscount);
      allocatedDiscount = cumulativeDiscount;
    }

    const subtotalNetoLineaFinal = roundMoney(Math.max(0, item.subtotal_neto_linea - descuentoProrrateado));

    // Paso 8 - IVA por línea:
    // Cuando el precio se configuró como IVA INCLUIDO, respetamos el PVP exacto sin +$0.01 por doble redondeo
    // (ej: $151.99 con 15% IVA => base $132.17 + IVA $19.82 = $151.99 exactos, dentro de la tolerancia SRI).
    let ivaLinea;
    if (item._tax_mode === 'INCLUIDO' && item.tarifa_iva > 0) {
      const noDiscounts = item.monto_descuento_linea === 0 && descuentoProrrateado === 0;
      const targetGross = noDiscounts
        ? roundMoney((Number(item.quantity) || 0) * (Number(item._precio_digitado) || 0))
        : roundMoney(Math.max(0, item._subtotal_bruto_exact - item.monto_descuento_linea - descuentoProrrateado) * (1 + item.tarifa_iva));
      ivaLinea = roundMoney(Math.max(0, targetGross - subtotalNetoLineaFinal));
    } else {
      ivaLinea = roundMoney(subtotalNetoLineaFinal * item.tarifa_iva);
    }

    // Paso 9 - Totales
    const totalLinea = roundMoney(subtotalNetoLineaFinal + ivaLinea);

    totalIva = roundMoney(totalIva + ivaLinea);
    totalNetoFinal = roundMoney(totalNetoFinal + subtotalNetoLineaFinal);

    const { _subtotal_bruto_exact: _sb, _precio_digitado: _pd, _tax_mode: _tm, ...publicItem } = item;
    return {
      ...publicItem,
      descuento_prorrateado: descuentoProrrateado,
      subtotal_neto_linea_final: subtotalNetoLineaFinal,
      iva_linea: ivaLinea,
      total_linea: totalLinea
    };
  });

  const totalVenta = roundMoney(totalNetoFinal + totalIva);

  return {
    items: finalItems,
    subtotalBruto: processedItems.reduce((acc, item) => acc + item.subtotal_bruto, 0),
    descuentosProducto: processedItems.reduce((acc, item) => acc + item.monto_descuento_linea, 0),
    descuentosProductoPvp: processedItems.reduce((acc, item) => acc + (item.monto_descuento_pvp || item.monto_descuento_linea), 0),
    subtotalGeneralNeto: subtotalGeneralNeto,
    descuentoVenta: montoDescuentoVenta,
    baseImponible: totalNetoFinal,
    ivaValor: totalIva,
    total: totalVenta
  };
}
