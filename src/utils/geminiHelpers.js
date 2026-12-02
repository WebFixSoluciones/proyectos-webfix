/**
 * Helpers puros para payload, MIME, parsing y normalización de facturas con Google Gemini.
 * Sin dependencias de Firebase ni Vite para pruebas unitarias directas en Node ESM.
 */

export const GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite'
];

export function buildModelChain(preferredModel = '') {
  const clean = String(preferredModel || '').trim();
  if (!clean) return [...GEMINI_MODELS];
  return [clean, ...GEMINI_MODELS.filter(m => m !== clean)];
}

const MIME_BY_EXTENSION = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif'
};

export function inferMimeType(file) {
  const rawType = String(file?.type || '').trim().toLowerCase();
  if (rawType && rawType !== 'application/octet-stream') {
    return rawType;
  }
  const name = String(file?.name || '').trim().toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return MIME_BY_EXTENSION[ext] || 'application/pdf';
}

export function buildFilePart(base64Data, mimeType) {
  return {
    inlineData: {
      data: String(base64Data || ''),
      mimeType: String(mimeType || 'application/pdf')
    }
  };
}

export function parseGeminiJsonResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('La IA devolvió una respuesta vacía.');
  }
  let cleaned = rawText.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('La respuesta de la IA no tiene el formato JSON esperado. Intenta subir el archivo nuevamente.');
  }
}

function normalizeSriDocumentNumber(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const parts = clean.match(/(\d{1,3})\D+(\d{1,3})\D+(\d{1,9})/);
  if (parts) {
    return `${parts[1].padStart(3, '0')}-${parts[2].padStart(3, '0')}-${parts[3].padStart(9, '0')}`;
  }
  return clean;
}

function normalizeIsoDate(rawDate) {
  const clean = String(rawDate || '').trim();
  if (!clean) return '';
  const ymd = clean.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  const dmy = clean.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return '';
}

export function normalizeExtractedInvoice(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const toNum = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const cleaned = String(v ?? '').replace(/[^0-9.,-]/g, '').replace(',', '.');
    const parsed = parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const cleanClave = String(raw.claveAcceso || '').replace(/\D/g, '');
  const claveAcceso = cleanClave.length === 49 ? cleanClave : '';

  const date = normalizeIsoDate(raw.date);

  let baseImponible = toNum(raw.baseImponible);
  let ivaValor = toNum(raw.ivaValor);
  let total = toNum(raw.total);

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = rawItems
    .filter(item => item && (item.name || item.descripcion || item.description))
    .map(item => {
      const qty = Math.max(0.01, toNum(item.quantity ?? item.cantidad ?? 1) || 1);
      const rawPrice = toNum(item.price ?? item.precioUnitario ?? item.unitPrice ?? 0);
      const discount = Math.max(0, toNum(item.discount ?? item.descuento ?? 0));
      const rawSub = toNum(item.subtotal ?? item.total);
      const subtotal = rawSub > 0
        ? Number(rawSub.toFixed(2))
        : Number(Math.max(0, qty * rawPrice - discount).toFixed(2));
      const price = rawPrice > 0 ? rawPrice : Number((subtotal / qty).toFixed(4));
      const rawRate = toNum(item.ivaRate ?? item.iva ?? item.ivaCategory ?? (ivaValor > 0 ? 15 : 0));
      const ivaRate = [0, 5, 8, 12, 13, 14, 15].includes(Math.round(rawRate)) ? Math.round(rawRate) : (ivaValor > 0 ? 15 : 0);
      return {
        code: String(item.code || item.codigo || item.sku || '').trim(),
        name: String(item.name || item.descripcion || item.description || '').trim(),
        quantity: qty,
        price,
        discount,
        subtotal,
        ivaRate,
        total: subtotal
      };
    });

  if (baseImponible <= 0 && items.length > 0) {
    baseImponible = Number(items.reduce((s, it) => s + (Number(it.subtotal) || 0), 0).toFixed(2));
  }
  if (total <= 0 && (baseImponible > 0 || ivaValor > 0)) {
    total = Number((baseImponible + ivaValor).toFixed(2));
  }
  if (baseImponible <= 0 && total > 0) {
    baseImponible = Number(Math.max(0, total - ivaValor).toFixed(2));
  }
  if (ivaValor <= 0 && total > baseImponible && baseImponible > 0) {
    ivaValor = Number((total - baseImponible).toFixed(2));
  }

  const validMethods = ['transferencia', 'efectivo', 'tarjeta', 'credito', 'cheque'];
  const rawMethod = String(raw.paymentMethod || 'transferencia').toLowerCase().trim();
  const paymentMethod = validMethods.includes(rawMethod) ? rawMethod : 'transferencia';

  const cleanRuc = String(raw.ruc || '').replace(/\D/g, '');
  const documentNumber = normalizeSriDocumentNumber(raw.documentNumber);

  return {
    ruc: cleanRuc,
    razonSocial: String(raw.razonSocial || '').trim(),
    documentNumber,
    claveAcceso,
    date,
    baseImponible,
    ivaValor,
    total,
    paymentMethod,
    category: String(raw.category || 'compras').trim(),
    description: String(raw.description || raw.concepto || '').trim(),
    email: String(raw.email || '').trim(),
    phone: String(raw.phone || '').trim(),
    items
  };
}

/**
 * Mapea los ítems extraídos por Gemini OCR al esquema uniforme de PurchaseForm
 * garantizando siempre `subtotal`, `discount`, `ivaCategory`, `productId`, `sku` y `unmatched`.
 */
export function mapGeminiItemsToPurchaseItems(extractedItems = [], products = []) {
  if (!Array.isArray(extractedItems) || extractedItems.length === 0) return [];
  const activeProducts = Array.isArray(products) ? products : [];

  return extractedItems
    .filter(it => it && (it.name || it.descripcion || it.description))
    .map(it => {
      const code = String(it.code || it.sku || it.codigo || '').trim();
      const rawName = String(it.name || it.descripcion || it.description || '').trim();
      const matched = activeProducts.find(p =>
        (code && String(p.sku || '').trim().toLowerCase() === code.toLowerCase()) ||
        (rawName && String(p.name || '').trim().toLowerCase() === rawName.toLowerCase())
      );
      const quantity = Math.max(0.01, Number(it.quantity) || 1);
      const price = Math.max(0, Number(it.price) || 0);
      const discount = Math.max(0, Number(it.discount) || 0);
      const computedSub = Number(Math.max(0, quantity * price - discount).toFixed(2));
      const subtotal = Number(it.subtotal ?? it.total) > 0
        ? Number(Number(it.subtotal ?? it.total).toFixed(2))
        : computedSub;
      const rateRaw = Number(it.ivaCategory ?? it.ivaRate ?? 15);
      const ivaCategory = [0, 5, 12, 15].includes(rateRaw) ? rateRaw : (rateRaw > 0 ? 15 : 0);

      return {
        productId: matched?.id || '',
        name: matched?.name || rawName,
        sku: matched?.sku || code,
        quantity,
        price,
        discount,
        subtotal,
        ivaCategory,
        total: subtotal,
        unmatched: !matched
      };
    });
}
