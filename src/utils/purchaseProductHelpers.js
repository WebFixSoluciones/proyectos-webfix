/**
 * Helpers puros para dar de alta productos desde Compras (PDF / XML / Manual)
 * sin inventar precios de venta y respetando el cálculo exacto de IVA del ERP.
 */

const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const r4 = (v) => Math.round((Number(v) + Number.EPSILON) * 10000) / 10000;

export function normalizeNewProductSku(rawSku, existingSkus = [], fallbackSeed = Date.now()) {
  const taken = new Set(
    (existingSkus || [])
      .map(s => String(s || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const cleaned = String(rawSku || '').trim().toUpperCase();
  if (cleaned.length >= 3 && !taken.has(cleaned)) {
    return cleaned;
  }
  if (cleaned.length > 0 && cleaned.length < 3) {
    const padded = `SKU-${cleaned}`;
    if (padded.length >= 3 && !taken.has(padded)) return padded;
  }
  let suffix = String(fallbackSeed).slice(-6);
  let candidate = `SKU-${suffix}`;
  let counter = 1;
  while (taken.has(candidate)) {
    candidate = `SKU-${suffix}-${counter++}`;
  }
  return candidate;
}

/**
 * Construye el payload exacto para `productRepository.create` desde una compra.
 * - Nunca inventa un margen ni copia el costo como PVP.
 * - Si `salePriceInput` está vacío o es 0, crea el producto con `salePrice: 0` y `showInSales: false`
 *   para que el stock y el costo real ingresen al Kardex sin arriesgar ventas a $0 en el POS.
 * - Si el usuario ingresa un PVP > 0, calcula exactos `precio_sin_iva`, `precio_con_iva`,
 *   `ivaCalculated`, `tax_mode` y `marginPercentage`.
 */
export function buildPurchaseCreatedProductPayload({
  id,
  name,
  sku,
  existingSkus = [],
  baseCost = 0,
  salePriceInput = '',
  taxRate = 15,
  taxMode = 'INCLUIDO',
  unit = 'unidad',
  fallbackSeed = Date.now()
}) {
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) {
    throw new Error('Ingresa un nombre válido de al menos 2 caracteres para el producto.');
  }

  const finalSku = normalizeNewProductSku(sku, existingSkus, fallbackSeed);
  const cost = r4(Math.max(0, Number(baseCost) || 0));
  const ratePct = [0, 5, 8, 12, 13, 14, 15].includes(Number(taxRate)) ? Number(taxRate) : 15;
  const rateDec = r4(ratePct / 100);
  const mode = String(taxMode || 'INCLUIDO').toUpperCase() === 'EXCLUIDO' ? 'EXCLUIDO' : 'INCLUIDO';

  const hasSalePrice = salePriceInput !== '' && salePriceInput !== null && salePriceInput !== undefined && Number(salePriceInput) > 0;

  let precioSinIva = 0;
  let precioConIva = 0;
  let ivaCalculated = 0;
  let marginPercentage = 0;

  if (hasSalePrice) {
    const rawSale = Number(salePriceInput);
    if (!Number.isFinite(rawSale) || rawSale < 0) {
      throw new Error('El precio de venta ingresado no es válido.');
    }
    if (mode === 'INCLUIDO') {
      precioConIva = r2(rawSale);
      precioSinIva = rateDec > 0 ? r4(precioConIva / (1 + rateDec)) : precioConIva;
    } else {
      precioSinIva = r4(rawSale);
      precioConIva = r2(precioSinIva * (1 + rateDec));
    }
    ivaCalculated = r4(Math.max(0, precioConIva - precioSinIva));
    if (cost > 0 && precioSinIva > cost) {
      marginPercentage = r2(((precioSinIva - cost) / cost) * 100);
    }
  }

  return {
    id,
    type: 'STANDARD',
    inventoryType: 'PHYSICAL',
    status: 'ACTIVE',
    name: cleanName,
    sku: finalSku,
    unit: String(unit || 'unidad').trim() || 'unidad',
    baseCost: cost,
    salePrice: precioSinIva,
    precio_sin_iva: precioSinIva,
    precio_con_iva: precioConIva,
    priceWithoutTax: precioSinIva,
    priceA: precioConIva,
    priceASinImpuesto: precioSinIva,
    ivaCalculated,
    marginPercentage,
    taxRate: ratePct,
    tarifa_iva: rateDec,
    tax_mode: mode,
    showInSales: hasSalePrice
  };
}
