import { mergeThemeProps } from '../ui/themeProps';
import { createThemedPortal } from '../ui/themePortal';
import { UiBox, UiHeading, UiText, UiLabel, UiCard } from '../ui/layout';
import { UiButton, UiModalCloseButton, UiInput, UiSelect, UiTable, UiTableHeader, UiTableRow, UiTableHead, UiTableBody, UiTableCell, UiTextarea } from '../ui/controls';
import { UiIconBadge } from '../ui/UiIconBadge';
import { useState, useEffect, useRef, Fragment } from 'react';
import { 
  X, Plus, Search, Upload, Package, FileText,
  ShoppingBag, ChevronRight, ChevronLeft,
  CheckCircle2, UserPlus, KeyRound, Scan, Loader2
} from 'lucide-react';
import { doc, setDoc, getDoc, getDocs, collection, query, where, runTransaction } from '../../services/financeStore.js';
import { registerTransactionInventory } from '../../services/inventoryLedger';
import { productRepository } from '../../modules/inventory/repositories/ProductRepository';
import { normalizeProduct, tracksStock } from '../../services/productModel';
import { getEcuadorDateString, consultarAutorizacionSRI, consultarRucSri, validarIdentificacion } from '../../services/sriService';
import { verifyPurchaseSriXml } from '../../services/purchaseSriVerification';
import { parsePurchaseInvoiceXml, matchesCompanyRuc } from '../../services/purchaseXml';
import { analizarComprobanteConGemini, mapGeminiItemsToPurchaseItems } from '../../services/geminiService';
import { buildPurchaseCreatedProductPayload } from '../../utils/purchaseProductHelpers';
import { sincronizarCompra } from '../../services/integracionFinanzasService';
import { getCuentas } from '../../services/bancosService';
import { auth } from '../../firebase';

import { fetchUnifiedWarehouses } from '../../modules/warehouse/infrastructure/WarehouseRepository';

export default function PurchaseForm({ tx, onClose, thirdParties = [], products = [], showToast, db, appId, purchaseMethod }) {
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [importBusy, setImportBusy] = useState(''); // '' | 'xml' | 'ocr' | 'sri' | 'ruc'
  const [branches, setBranches] = useState([{ id: 'sucursal-central-uuid', name: 'Bodega Central' }]);
  const [bankAccounts, setBankAccounts] = useState([]);

  // Form data (inicializado desde tx cuando se edita o revisa una compra existente)
  const [form, setForm] = useState(() => {
    const rawItems = Array.isArray(tx?.items) ? tx.items : [];
    const normalizedItems = rawItems.map(it => {
      const qty = Math.max(0.01, Number(it?.quantity) || 1);
      const price = Math.max(0, Number(it?.price) || 0);
      const discount = Math.max(0, Number(it?.discount) || 0);
      const rawSub = Number(it?.subtotal ?? it?.total);
      const subtotal = Number.isFinite(rawSub) && rawSub > 0
        ? Number(rawSub.toFixed(2))
        : Number(Math.max(0, qty * price - discount).toFixed(2));
      return {
        ...it,
        productId: it?.productId || '',
        name: it?.name || it?.descripcion || '',
        sku: it?.sku || it?.code || '',
        quantity: qty,
        price,
        discount,
        subtotal,
        ivaCategory: Number(it?.ivaCategory ?? it?.ivaRate ?? 15)
      };
    });
    return {
      type: 'egreso',
      documentType: 'factura', documentNumber: '', claveAcceso: '',
      date: getEcuadorDateString(), bodega: 'Bodega Central',
      baseImponible: 0, ivaValor: 0, descuento: 0, retencionFuente: 0, retencionIva: 0, total: 0,
      paymentMethod: 'transferencia',
      cuentaBancariaId: '', fechaVencimiento: '',
      category: 'compras', description: '', reference: '',
      ...tx,
      purchaseType: tx?.purchaseType || tx?.purchaseMethod || purchaseMethod || 'con_inventario',
      supplierId: tx?.supplierId || tx?.thirdPartyId || '',
      supplierName: tx?.supplierName || tx?.thirdPartyName || '',
      supplierRuc: String(tx?.supplierRuc || tx?.thirdPartyRuc || '').replace(/\D/g, ''),
      claveAcceso: String(tx?.claveAcceso || '').replace(/\D/g, ''),
      items: normalizedItems,
      baseImponible: Number(tx?.baseImponible) || 0,
      ivaValor: Number(tx?.ivaValor) || 0,
      total: Number(tx?.total) || 0,
      retencionFuente: Number(tx?.retencionFuente || 0),
      retencionIva: Number(tx?.retencionIva || 0),
      reference: tx?.reference || tx?.transactionRef || '',
      paymentStatus: tx?.paymentStatus || 'pendiente'
    };
  });
  const maxStep = form.purchaseType === 'sin_inventario' ? 2 : 3;

  // Supplier search
  const [supplierSearch, setSupplierSearch] = useState('');
  const [showSupplierResults, setShowSupplierResults] = useState(false);
  const [quickAddSupplier, setQuickAddSupplier] = useState(false);
  const [newSupplier, setNewSupplier] = useState({ ruc: '', name: '', email: '', phone: '', type: 'proveedor' });

  // Product search
  const [productSearch, setProductSearch] = useState('');
  const [showProductResults, setShowProductResults] = useState(false);
  const [showCreateProduct, setShowCreateProduct] = useState(false);
  const [creatingForItemIdx, setCreatingForItemIdx] = useState(null);
  const [bulkCreatingProducts, setBulkCreatingProducts] = useState(false);
  const [localCreatedProducts, setLocalCreatedProducts] = useState([]);
  const [newProduct, setNewProduct] = useState({ name: '', sku: '', cost: '', price: '', taxMode: 'INCLUIDO', category: '', iva: 15, unit: 'unidad' });

  const allProducts = [
    ...products,
    ...localCreatedProducts.filter(lp => !products.some(p => p.id === lp.id))
  ];

  // Cost impact calculation
  const [costImpacts, setCostImpacts] = useState({}); // productId -> { currentCost, newAvg, delta }

  // Load unified warehouses (preservando bodegas existentes de config y stockByBranch)
  useEffect(() => {
    if (!db || !appId) return;
    fetchUnifiedWarehouses({ firestore: db, tenantId: appId, products })
      .then((list) => { if (list.length > 0) setBranches(list); })
      .catch(() => {});
  }, [db, appId, products]);

  // Load bank accounts
  useEffect(() => {
    let isMounted = true;
    if (db) {
      getCuentas(db, { estado: 'activo' })
        .then(accs => { if (isMounted) setBankAccounts(accs || []); })
        .catch(err => console.error('Error cargando cuentas bancarias en PurchaseForm:', err));
    }
    return () => { isMounted = false; };
  }, [db]);

  // Recalculate totals with per-product IVA (redondeo exacto a 2 decimales, preservando otros impuestos)
  const recalcTotals = (items, otrosImpuestos = 0) => {
    const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
    let iva5 = 0, iva12 = 0, iva15 = 0;
    const base = r2(items.reduce((s, i) => {
      const subtotal = r2(Math.max(0, Number(i.quantity) * Number(i.price) - Number(i.discount || 0)));
      const ivaRate = Number(i.ivaCategory ?? 15);
      if (ivaRate === 5) iva5 = r2(iva5 + subtotal * 0.05);
      else if (ivaRate === 12) iva12 = r2(iva12 + subtotal * 0.12);
      else if (ivaRate === 15 || ivaRate !== 0) iva15 = r2(iva15 + subtotal * 0.15);
      return s + subtotal;
    }, 0));
    const ivaValor = r2(iva5 + iva12 + iva15);
    const otros = r2(Number(otrosImpuestos) || 0);
    return { baseImponible: base, ivaValor, iva5, iva12, iva15, otrosImpuestos: otros, total: r2(base + ivaValor + otros) };
  };

  // Calculate cost impact for a product (leer inventory_products con respaldo finances_products)
  const calcCostImpact = async (productId, newCost, newQty) => {
    if (!db || !appId || !productId) return;
    try {
      let snap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'inventory_products', productId));
      if (!snap.exists()) {
        snap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_products', productId));
      }
      if (!snap.exists()) return;
      const prod = snap.data();
      const currentStock = Number(prod.stock) || 0;
      const currentCost = Number(prod.cost || prod.baseCost) || 0;
      if (currentStock === 0 && currentCost === 0) {
        setCostImpacts(prev => ({ ...prev, [productId]: { currentCost: 0, newAvg: newCost, delta: 0, isNew: true } }));
        return;
      }
      const newAvg = (currentStock * currentCost + Number(newQty) * Number(newCost)) / (currentStock + Number(newQty));
      const delta = ((newAvg - currentCost) / currentCost * 100) || 0;
      setCostImpacts(prev => ({ ...prev, [productId]: { currentCost, newAvg, delta, isNew: false } }));
    } catch { /* ignore */ }
  };

  // Add product to list
  const handleAddProduct = (prod) => {
    const item = { productId: prod.id, name: prod.name, sku: prod.sku || '', quantity: 1, price: Number(prod.cost || prod.baseCost) || 0, discount: 0, subtotal: Number(prod.cost || prod.baseCost) || 0, ivaCategory: Number(prod.ivaPorcentaje ?? prod.taxRate ?? prod.ivaCategory ?? 15) };
    const items = [...form.items, item];
    setForm(prev => ({ ...prev, items, ...recalcTotals(items) }));
    setShowProductResults(false);
    setProductSearch('');
    calcCostImpact(prod.id, item.price, 1);
  };

  // Update item field (vincular productId o marcar skipInventory NO recalcula ni altera los totales fiscales del XML/PDF)
  const handleItemChange = (idx, field, value) => {
    const items = [...form.items];
    if (field === 'productId') {
      if (value === '__SKIP_INVENTORY__') {
        items[idx] = { ...items[idx], productId: '', skipInventory: true, unmatched: false };
      } else {
        items[idx] = { ...items[idx], productId: value, skipInventory: false, unmatched: !value };
      }
      setForm(prev => ({ ...prev, items }));
      if (value && value !== '__SKIP_INVENTORY__') {
        calcCostImpact(value, Number(items[idx].price), Number(items[idx].quantity));
      }
      return;
    }
    items[idx] = { ...items[idx], [field]: value };
    if (field === 'quantity' || field === 'price' || field === 'discount') {
      const qty = Number(items[idx].quantity) || 0;
      const price = Number(items[idx].price) || 0;
      items[idx].subtotal = Math.round(((qty * price) - Number(items[idx].discount || 0)) * 100) / 100;
    }
    setForm(prev => ({ ...prev, items, ...recalcTotals(items, prev.otrosImpuestos) }));
    if (field === 'price' || field === 'quantity') {
      calcCostImpact(items[idx].productId, Number(items[idx].price), Number(items[idx].quantity));
    }
  };

  // Remove item
  const handleRemoveItem = (idx) => {
    const items = form.items.filter((_, i) => i !== idx);
    setForm(prev => ({ ...prev, items, ...recalcTotals(items, prev.otrosImpuestos) }));
  };

  // Open inline product creation prefilled with exact invoice cost (nunca inventa PVP)
  const openCreateProductForItem = (idx) => {
    const item = form.items[idx];
    if (!item) return;
    setNewProduct({
      name: item.name || '',
      sku: item.sku || '',
      cost: item.price !== undefined && item.price !== null ? String(item.price) : '',
      price: '',
      taxMode: 'INCLUIDO',
      category: 'general',
      iva: Number(item.ivaCategory ?? 15),
      unit: 'unidad'
    });
    setCreatingForItemIdx(idx);
    setShowCreateProduct(true);
  };

  // Mark all unassigned lines as non-inventory expense (permite facturas mixtas sin inventar productos falsos)
  const handleMarkUnassignedAsExpense = () => {
    setForm(prev => ({
      ...prev,
      items: prev.items.map(item => (!item.productId && !item.skipInventory
        ? { ...item, skipInventory: true, unmatched: false }
        : item))
    }));
    showToast?.('Líneas faltantes marcadas como gasto sin movimiento de stock. Los totales de la factura se mantienen intactos.', 'info');
  };

  // Auto-create all unassigned lines in inventory with exact invoice cost and PVP pending ($0, hidden in POS until priced)
  const handleBulkCreateUnassignedProducts = async () => {
    if (bulkCreatingProducts) return;
    const pendingIndices = form.items
      .map((item, idx) => (!item.productId && !item.skipInventory ? idx : -1))
      .filter(idx => idx >= 0);
    if (!pendingIndices.length) return;

    setBulkCreatingProducts(true);
    try {
      const updatedItems = [...form.items];
      const createdBatch = [];
      const takenSkus = allProducts.map(p => p.sku);

      for (let stepIdx = 0; stepIdx < pendingIndices.length; stepIdx++) {
        const idx = pendingIndices[stepIdx];
        const item = updatedItems[idx];
        const prodId = `prod_${Date.now()}_${stepIdx}`;
        const createPayload = buildPurchaseCreatedProductPayload({
          id: prodId,
          name: item.name || `Producto ${idx + 1}`,
          sku: item.sku || '',
          existingSkus: takenSkus,
          baseCost: Number(item.price) || 0,
          salePriceInput: '',
          taxRate: Number(item.ivaCategory ?? 15),
          taxMode: 'INCLUIDO',
          unit: 'unidad',
          fallbackSeed: `${Date.now()}${stepIdx}`
        });
        const saved = await productRepository.create(createPayload);
        takenSkus.push(createPayload.sku);
        const normalized = { ...createPayload, ...normalizeProduct(saved), id: saved.id || prodId };
        createdBatch.push(normalized);
        updatedItems[idx] = {
          ...item,
          productId: normalized.id,
          sku: normalized.sku,
          skipInventory: false,
          unmatched: false
        };
      }

      setLocalCreatedProducts(prev => [...prev, ...createdBatch]);
      setForm(prev => ({ ...prev, items: updatedItems }));
      showToast?.(
        `${createdBatch.length} producto(s) creados con su costo exacto de factura y PVP pendiente (ocultos en POS hasta que definas su precio en Inventario).`,
        'success'
      );
    } catch (err) {
      showToast?.(err?.message || 'Error al crear los productos faltantes.', 'error');
    } finally {
      setBulkCreatingProducts(false);
    }
  };

  // Create new product on the fly (costo exacto, PVP real opcional sin márgenes inventados)
  const handleCreateProduct = async () => {
    const prodId = `prod_${Date.now()}`;
    let createPayload;
    try {
      createPayload = buildPurchaseCreatedProductPayload({
        id: prodId,
        name: newProduct.name,
        sku: newProduct.sku,
        existingSkus: allProducts.map(p => p.sku),
        baseCost: Number(newProduct.cost) || 0,
        salePriceInput: newProduct.price,
        taxRate: Number(newProduct.iva ?? 15),
        taxMode: newProduct.taxMode || 'INCLUIDO',
        unit: newProduct.unit || 'unidad'
      });
    } catch (validationErr) {
      showToast?.(validationErr.message || 'Revisa los datos del producto.', 'warning');
      return;
    }

    try {
      const saved = await productRepository.create(createPayload);
      const normalized = {
        ...createPayload,
        ...normalizeProduct(saved),
        id: saved.id || prodId,
        cost: createPayload.baseCost,
        baseCost: createPayload.baseCost
      };
      setLocalCreatedProducts(prev => [...prev, normalized]);
      if (creatingForItemIdx !== null && form.items[creatingForItemIdx]) {
        const items = [...form.items];
        items[creatingForItemIdx] = {
          ...items[creatingForItemIdx],
          productId: normalized.id,
          sku: normalized.sku,
          skipInventory: false,
          unmatched: false
        };
        setForm(prev => ({ ...prev, items }));
        calcCostImpact(normalized.id, Number(items[creatingForItemIdx].price), Number(items[creatingForItemIdx].quantity));
        showToast?.(
          createPayload.showInSales
            ? `Producto "${normalized.name}" creado (PVP $${createPayload.precio_con_iva.toFixed(2)} inc. IVA) y vinculado.`
            : `Producto "${normalized.name}" creado con costo exacto $${createPayload.baseCost.toFixed(2)} (PVP pendiente en Inventario) y vinculado.`,
          'success'
        );
      } else {
        handleAddProduct(normalized);
        showToast?.(
          createPayload.showInSales
            ? `Producto creado y agregado a la compra (PVP $${createPayload.precio_con_iva.toFixed(2)} inc. IVA).`
            : 'Producto creado con costo exacto (PVP pendiente en Inventario) y agregado.',
          'success'
        );
      }
      setShowCreateProduct(false);
      setCreatingForItemIdx(null);
      setNewProduct({ name: '', sku: '', cost: '', price: '', taxMode: 'INCLUIDO', category: '', iva: 15, unit: 'unidad' });
    } catch (err) {
      showToast?.(err?.message || 'Error al crear producto', 'error');
    }
  };

  // Quick add supplier
  const handleQuickAddSupplier = async () => {
    const cleanRuc = String(newSupplier.ruc || '').replace(/\s+/g, '').trim();
    if (!newSupplier.name || !cleanRuc) { showToast?.('Nombre y RUC son requeridos', 'warning'); return; }
    const supId = `sup_${Date.now()}`;
    const cleanTipo = cleanRuc.length === 10 ? 'cedula' : 'ruc';
    if (!validarIdentificacion(cleanRuc, cleanTipo)) { showToast?.('Ingresa una identificación válida del proveedor.', 'warning'); return; }
    const sup = { id: supId, name: newSupplier.name.trim(), ruc: cleanRuc, tipoIdentificacion: cleanTipo, email: (newSupplier.email || '').trim(), phone: (newSupplier.phone || '').trim(), type: 'proveedor', isValidated: false, validado: false };
    try {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', supId), sup);
      setForm(prev => ({ ...prev, supplierId: supId, supplierName: sup.name, supplierRuc: sup.ruc }));
      setQuickAddSupplier(false);
      showToast?.('Proveedor creado', 'success');
    } catch { showToast?.('Error al crear proveedor', 'error'); }
  };

  // XML Import (soporta XML directo y XML envuelto en <autorizacion><comprobante><![CDATA[...]]></comprobante></autorizacion>)
  const handleXmlUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportBusy('xml');
    try {
      const parsed = parsePurchaseInvoiceXml(await file.text(), allProducts);
      const existing = thirdParties.find(t => String(t.ruc || '').replace(/\D/g, '') === String(parsed.supplierRuc || '').replace(/\D/g, '') && t.type !== 'cliente');
      const autoDesc = (parsed.items || []).map(i => i.name).filter(Boolean).slice(0, 3).join(', ');
      setForm(prev => ({
        ...prev,
        ...parsed,
        supplierId: existing?.id || prev.supplierId || '',
        description: prev.description || autoDesc || `Compra ${parsed.documentNumber || ''}`.trim(),
      }));
      const unmatchedCount = (parsed.items || []).filter(i => !i.productId).length;
      showToast?.(
        unmatchedCount > 0 && form.purchaseType === 'con_inventario'
          ? `XML cargado (${parsed.items.length} ítems). Vincula o crea ${unmatchedCount} producto(s) en el Paso 2.`
          : 'XML cargado correctamente. Revisa proveedor, montos y pago.',
        'success'
      );
    } catch (error) { showToast?.(error.message || 'Error al procesar XML.', 'error'); }
    finally { setImportBusy(''); }
    e.target.value = '';
  };

  // PDF / Imagen OCR con IA (Gemini)
  const handleOcrUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportBusy('ocr');
    try {
      const extracted = await analizarComprobanteConGemini(file);
      if (!extracted) throw new Error('No se pudieron extraer datos del archivo.');
      const cleanRuc = String(extracted.ruc || '').replace(/\D/g, '');
      const existing = cleanRuc
        ? thirdParties.find(t => String(t.ruc || '').replace(/\D/g, '') === cleanRuc && t.type !== 'cliente')
        : null;
      const mappedItems = mapGeminiItemsToPurchaseItems(extracted.items, allProducts);

      setForm(prev => ({
        ...prev,
        documentNumber: extracted.documentNumber || prev.documentNumber,
        claveAcceso: String(extracted.claveAcceso || '').replace(/\D/g, '') || prev.claveAcceso,
        date: extracted.date || prev.date,
        supplierId: existing?.id || prev.supplierId,
        supplierName: extracted.razonSocial || existing?.name || prev.supplierName,
        supplierRuc: cleanRuc || existing?.ruc || prev.supplierRuc,
        baseImponible: Number(extracted.baseImponible) || prev.baseImponible,
        ivaValor: Number(extracted.ivaValor) || prev.ivaValor,
        total: Number(extracted.total) || prev.total,
        category: extracted.category || prev.category,
        description: extracted.description || extracted.concepto || prev.description,
        paymentMethod: extracted.paymentMethod || prev.paymentMethod,
        xmlContent: '',
        ...(mappedItems.length > 0 ? { items: mappedItems } : {})
      }));
      const unmatchedCount = mappedItems.filter(i => !i.productId).length;
      showToast?.(
        mappedItems.length > 0
          ? (unmatchedCount > 0 && form.purchaseType === 'con_inventario'
              ? `PDF analizado con IA (${mappedItems.length} ítems). Vincula o crea ${unmatchedCount} producto(s) en el Paso 2.`
              : `PDF analizado con IA (${mappedItems.length} ítems detectados). Revisa proveedor y montos.`)
          : 'Archivo analizado con IA. Verifica proveedor y montos.',
        'success'
      );
    } catch (error) { showToast?.(error.message || 'Error al analizar comprobante con IA.', 'error'); }
    finally { setImportBusy(''); }
    e.target.value = '';
  };

  // Consultar factura directo en el SRI por Clave de Acceso (49 dígitos)
  const handleConsultSriKey = async () => {
    const cleanKey = String(form.claveAcceso || '').replace(/\D/g, '').trim();
    if (!/^\d{49}$/.test(cleanKey)) {
      showToast?.('Ingresa los 49 dígitos de la Clave de Acceso SRI para consultar.', 'warning');
      return;
    }
    setImportBusy('sri');
    try {
      const sriResult = await consultarAutorizacionSRI(cleanKey, cleanKey[23]);
      if (sriResult?.status !== 'autorizado' || !sriResult.signedXml) {
        throw new Error(sriResult?.message || 'El comprobante aún no figura autorizado en el SRI.');
      }
      const parsed = parsePurchaseInvoiceXml(sriResult.signedXml, allProducts);
      const existing = thirdParties.find(t => String(t.ruc || '').replace(/\D/g, '') === String(parsed.supplierRuc || '').replace(/\D/g, '') && t.type !== 'cliente');
      const autoDesc = (parsed.items || []).map(i => i.name).filter(Boolean).slice(0, 3).join(', ');
      setForm(prev => ({
        ...prev,
        ...parsed,
        sriStatus: 'autorizado',
        xmlAutorizado: sriResult.xmlAutorizado || '',
        supplierId: existing?.id || prev.supplierId || '',
        description: prev.description || autoDesc || `Compra ${parsed.documentNumber || ''}`.trim(),
      }));
      showToast?.('Factura descargada desde el SRI y autocompletada.', 'success');
    } catch (error) {
      showToast?.(error.message || 'No se pudo descargar el comprobante del SRI.', 'error');
    } finally {
      setImportBusy('');
    }
  };

  // Consultar RUC del proveedor en el SRI
  const handleConsultSupplierRuc = async () => {
    const cleanRuc = String(form.supplierRuc || '').replace(/\s+/g, '').trim();
    if (!cleanRuc || (cleanRuc.length !== 10 && cleanRuc.length !== 13)) {
      showToast?.('Ingresa un RUC (13 dígitos) o Cédula (10 dígitos) para consultar.', 'warning');
      return;
    }
    setImportBusy('ruc');
    try {
      const existing = thirdParties.find(t => String(t.ruc || '').trim() === cleanRuc && t.type !== 'cliente');
      if (existing) {
        setForm(prev => ({ ...prev, supplierId: existing.id, supplierName: existing.name, supplierRuc: existing.ruc }));
        showToast?.(`Proveedor encontrado en tu directorio: ${existing.name}`, 'success');
        return;
      }
      const info = await consultarRucSri(cleanRuc);
      if (info?.razonSocial || info?.nombreComercial) {
        setForm(prev => ({
          ...prev,
          supplierRuc: cleanRuc,
          supplierName: info.razonSocial || info.nombreComercial || prev.supplierName,
        }));
        showToast?.(`Datos obtenidos del SRI: ${info.razonSocial || info.nombreComercial}`, 'success');
      } else {
        showToast?.('No se encontró razón social en el SRI. Puedes ingresarla manualmente.', 'info');
      }
    } catch (error) {
      showToast?.(error.message || 'No se pudo consultar el RUC en el SRI.', 'warning');
    } finally {
      setImportBusy('');
    }
  };

  const resolveCompanyRuc = async () => {
    try {
      const configSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'));
      const rucFromConfig = String(configSnap.data()?.ruc || '').replace(/\D/g, '');
      if (rucFromConfig) return rucFromConfig;
      const metaSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'meta', 'info'));
      const rucFromMeta = String(metaSnap.data()?.companyProfile?.ruc || metaSnap.data()?.ruc || '').replace(/\D/g, '');
      return rucFromMeta;
    } catch {
      return '';
    }
  };

  // Save
  const stableId = useRef(tx?.id || crypto.randomUUID());
  const persistedId = useRef(tx?.id || null);
  const saveLock = useRef(false);
  const handleSave = async () => {
    if (saveLock.current) return;
    const cleanSupplierRuc = String(form.supplierRuc || '').replace(/\D/g, '');
    const cleanClaveAcceso = String(form.claveAcceso || '').replace(/\D/g, '');
    const cleanDocNumber = String(form.documentNumber || '').trim();

    if (!String(form.supplierName || '').trim() || !cleanSupplierRuc) {
      setStep(1);
      showToast?.('Completa la razón social y el RUC/Cédula del proveedor.', 'warning');
      return;
    }
    if ((form.documentType === 'factura' && cleanSupplierRuc.length !== 13) || !validarIdentificacion(cleanSupplierRuc, form.documentType === 'factura' ? 'ruc' : '')) {
      setStep(1);
      showToast?.('Revisa el RUC/Cédula del proveedor (una factura SRI requiere RUC válido de 13 dígitos).', 'warning');
      return;
    }
    if (!cleanDocNumber) {
      setStep(1);
      showToast?.('Ingresa el número del comprobante (ej. 001-001-000000123).', 'warning');
      return;
    }
    if (cleanClaveAcceso && !/^\d{49}$/.test(cleanClaveAcceso)) {
      setStep(1);
      showToast?.('La clave de acceso SRI debe tener exactamente 49 dígitos (o déjala vacía).', 'error');
      return;
    }
    if (form.purchaseType === 'con_inventario') {
      if (!form.items.length) {
        setStep(2);
        showToast?.('Agrega al menos un producto a la compra con inventario.', 'warning');
        return;
      }
      const missingItem = form.items.find(item => !item.productId && !item.skipInventory);
      if (missingItem) {
        setStep(2);
        showToast?.(`Para "${missingItem.name || 'una línea'}": vincúlala a un producto, créala con "+ Crear" o márcala como "Sin inventario (solo gasto)".`, 'warning');
        return;
      }
    }
    if (!Number.isFinite(Number(form.total)) || Number(form.total) <= 0 || form.items.some(item => Number(item.quantity) <= 0 || Number(item.price) < 0)) {
      showToast?.('Revisa los importes y cantidades de la compra (el total debe ser mayor a $0.00).', 'error');
      return;
    }
    if (form.paymentMethod === 'transferencia' && form.paymentStatus === 'pagado' && !form.cuentaBancariaId) {
      showToast?.('Selecciona la cuenta bancaria de salida para el pago por transferencia.', 'warning');
      return;
    }
    saveLock.current = true;
    setSaving(true);
    const docId = persistedId.current || (cleanDocNumber
      ? `compra_${encodeURIComponent(cleanClaveAcceso || `${cleanSupplierRuc}:${cleanDocNumber}`)}`
      : stableId.current);
    const operator = { uid: auth.currentUser?.uid || '', email: auth.currentUser?.email || '' };
    let sriStatus = cleanClaveAcceso ? 'pendiente_verificacion' : 'sin_clave';
    const resolvedCategory = form.category || 'compras';
    
    const payload = {
      id: docId, type: 'egreso', category: resolvedCategory,
      documentType: form.documentType, documentNumber: cleanDocNumber || `COMPRA-${Date.now()}`,
      claveAcceso: cleanClaveAcceso, date: form.date,
      thirdPartyId: form.supplierId, thirdPartyName: String(form.supplierName || '').trim(), thirdPartyRuc: cleanSupplierRuc,
      baseImponible: Number(form.baseImponible) || 0, ivaPorcentaje: 15, ivaValor: Number(form.ivaValor) || 0,
      otrosImpuestos: Number(form.otrosImpuestos) || 0, total: Number(form.total) || 0,
      iva5: Number(form.iva5) || 0, iva12: Number(form.iva12) || 0, iva15: Number(form.iva15) || 0,
      retencionFuente: Number(form.retencionFuente) || 0,
      retencionIva: Number(form.retencionIva) || 0,
      descuento: Number(form.descuento) || 0, paymentMethod: form.paymentMethod, paymentStatus: form.paymentMethod === 'credito' ? 'pendiente' : form.paymentStatus,
      cuentaBancariaId: form.cuentaBancariaId || '',
      fechaVencimiento: form.fechaVencimiento || null,
      sriStatus,
      description: form.description, reference: form.reference,
      items: form.items, bodega: form.bodega, purchaseType: form.purchaseType,
      xmlContent: form.xmlContent || '',
      xmlUrl: form.xmlUrl || '',
      pdfUrl: form.pdfUrl || '',
      financialSyncStatus: 'pending', inventarioRegistrado: !!tx?.inventarioRegistrado
    };

    try {
      const stockLinkedItems = form.purchaseType === 'con_inventario'
        ? form.items.filter(item => item.productId && !item.skipInventory)
        : [];
      if (stockLinkedItems.length > 0) {
        for (const productId of new Set(stockLinkedItems.map(item => item.productId))) {
          const productSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'inventory_products', productId));
          if (!productSnap.exists() || !tracksStock(productSnap.data())) throw new Error('Una línea no corresponde a un producto físico activo en inventario.');
        }
      }
      const companyRuc = (form.xmlContent || (cleanClaveAcceso && form.documentType === 'factura'))
        ? await resolveCompanyRuc()
        : '';

      if (form.xmlContent) {
        if (!companyRuc) {
          throw new Error('Configura el RUC de tu empresa en Ajustes → Perfil de Empresa para validar comprobantes XML.');
        }
        const parsed = parsePurchaseInvoiceXml(form.xmlContent, allProducts);
        if (parsed.receiverRuc && !matchesCompanyRuc(parsed.receiverRuc, companyRuc)) {
          throw new Error(`Este XML fue emitido al RUC/CI ${parsed.receiverRuc}, pero tu empresa tiene configurado el RUC ${companyRuc}.`);
        }
        if (parsed.supplierRuc !== cleanSupplierRuc || parsed.documentNumber !== cleanDocNumber || (parsed.claveAcceso && cleanClaveAcceso && parsed.claveAcceso !== cleanClaveAcceso)) {
          throw new Error('Los datos fiscales (RUC proveedor, Nro. documento o clave SRI) ya no coinciden con el XML adjunto.');
        }
        if (Math.abs(parsed.total - Number(form.total)) > 0.02) {
          throw new Error(`El total ingresado ($${Number(form.total).toFixed(2)}) no coincide con el total del XML ($${parsed.total.toFixed(2)}).`);
        }
        if (form.purchaseType === 'con_inventario') {
          const linesMatch = parsed.items.length === form.items.length && parsed.items.every((line, index) => {
            const current = form.items[index];
            return Math.abs(line.quantity - Number(current.quantity)) < 0.01 &&
              Math.abs(line.price - Number(current.price)) < 0.01 &&
              Math.abs(line.discount - Number(current.discount || 0)) < 0.02;
          });
          if (!linesMatch) {
            throw new Error('Las cantidades o precios de los productos fueron modificados y ya no coinciden con el XML.');
          }
        }
      }
      if (cleanClaveAcceso || cleanDocNumber) {
        const txCollection = collection(db, 'artifacts', appId, 'public', 'data', 'finances_transactions');
        const matches = await getDocs(query(txCollection, where(cleanClaveAcceso ? 'claveAcceso' : 'documentNumber', '==', cleanClaveAcceso || cleanDocNumber)));
        if (matches.docs.some(row => row.id !== docId && row.data().type === 'egreso' &&
          (cleanClaveAcceso || String(row.data().thirdPartyRuc || '').replace(/\D/g, '') === cleanSupplierRuc))) {
          throw new Error('Esta factura del proveedor ya está registrada en el historial.');
        }
      }
      if (cleanClaveAcceso && form.documentType === 'factura') {
        try {
          const sriResult = await consultarAutorizacionSRI(cleanClaveAcceso, cleanClaveAcceso[23]);
          if (sriResult.status === 'autorizado') {
            if (companyRuc) {
              verifyPurchaseSriXml(sriResult.signedXml, {
                claveAcceso: cleanClaveAcceso,
                companyRuc,
                supplierRuc: cleanSupplierRuc,
                documentNumber: cleanDocNumber,
                total: form.total
              });
              sriStatus = 'autorizado';
              payload.xmlAutorizado = sriResult.xmlAutorizado;
            }
          }
        } catch (verificationError) {
          if (verificationError.code === 'PURCHASE_SRI_MISMATCH') throw verificationError;
          console.warn('La autorización SRI de la compra quedó pendiente:', verificationError);
        }
      }
      payload.sriStatus = sriStatus;
      // 1. Save transaction
      const txRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', docId);
      await runTransaction(db, async transaction => {
        const previous = await transaction.get(txRef);
        const saved = previous.data();
        const signature = value => JSON.stringify([
          value.thirdPartyRuc, value.documentNumber, Number(value.total),
          (value.items || []).map(item => [item.productId, Number(item.quantity), Number(item.price)])
        ]);
        if (saved && !tx?.id && (saved.financialSyncStatus === 'complete' || signature(saved) !== signature(payload))) {
          throw new Error('Esta compra ya está registrada. Abre el documento desde el historial.');
        }
        if (saved?.inventarioRegistrado) {
          payload.inventarioRegistrado = true;
          if (payload.purchaseType !== 'con_inventario') throw new Error('La compra ya afectó inventario. Registra un ajuste para cambiar su modalidad.');
          const inventorySignature = items => JSON.stringify((items || []).map(item => [item.productId, Number(item.quantity), Number(item.price)]));
          if (inventorySignature(saved.items) !== inventorySignature(payload.items)) throw new Error('La compra ya afectó inventario. Registra un ajuste para corregirla.');
        }
        if (saved?.financialSyncStatus === 'complete' && saved.purchaseType && saved.purchaseType !== payload.purchaseType) {
          throw new Error('La modalidad de una compra sincronizada no se puede cambiar.');
        }
        if (saved?.sriStatus === 'autorizado' && payload.sriStatus !== 'autorizado') {
          payload.sriStatus = 'autorizado';
          payload.xmlAutorizado = saved.xmlAutorizado || '';
        }
        transaction.set(txRef, payload, { merge: true });
      });
      persistedId.current = docId;
      sriStatus = payload.sriStatus;

      if (form.purchaseType === 'con_inventario' && stockLinkedItems.length > 0) await registerTransactionInventory(db, appId, payload);

      {
        const compraData = {
          ...payload,
          id: docId,
          type: 'egreso',
          documentType: form.documentType,
          documentNumber: form.documentNumber || `COMPRA-${Date.now()}`,
          claveAcceso: form.claveAcceso || '',
          total: Number(form.total) || 0,
          baseImponible: Number(form.baseImponible) || 0,
          ivaValor: Number(form.ivaValor) || 0,
          retencionFuente: Number(form.retencionFuente) || 0,
          retencionIva: Number(form.retencionIva) || 0,
          proveedorNombre: form.supplierName || '',
          proveedorRuc: form.supplierRuc || '',
          thirdPartyId: form.supplierId || '',
          date: form.date || new Date().toISOString(),
          fechaVencimiento: form.fechaVencimiento || null,
          cuentaBancariaId: form.cuentaBancariaId || '',
          transactionRef: form.reference || '',
          paymentMethod: form.paymentMethod || 'transferencia',
          paymentStatus: form.paymentMethod === 'credito' ? 'pendiente' : (form.paymentStatus || 'pagado'),
          sriStatus,
          category: resolvedCategory,
          descripcion: form.description || '',
          notas: form.notas || '',
          xmlUrl: form.xmlUrl || '',
          pdfUrl: form.pdfUrl || '',
          creadoPor: operator.uid,
        };
        await sincronizarCompra(compraData, db, operator);
      }

      await setDoc(txRef, { financialSyncStatus: 'complete' }, { merge: true });
      showToast?.(form.claveAcceso && sriStatus !== 'autorizado' ? 'Compra registrada. Autorización SRI pendiente de verificar.' : 'Compra e inventario registrados correctamente.', form.claveAcceso && sriStatus !== 'autorizado' ? 'warning' : 'success');
      onClose?.();
    } catch (err) { 
      console.error(err); 
      showToast?.(err.message || 'Error al guardar la compra. Puedes reintentar sin duplicarla.', 'error');
    }
    finally { saveLock.current = false; setSaving(false); }
  };

  // Helpers
  
  
  // eslint-disable-next-line no-unused-vars
  const btnBase = "flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all";

  const filteredSuppliers = thirdParties.filter(t =>
    t.type !== 'cliente' && (supplierSearch ? (t.name?.toLowerCase().includes(supplierSearch.toLowerCase()) || t.ruc?.includes(supplierSearch)) : true)
  ).slice(0, 6);

  const filteredProducts = allProducts.filter(p =>
    tracksStock(p) && (!productSearch || p.name?.toLowerCase().includes(productSearch.toLowerCase()) || p.sku?.toLowerCase().includes(productSearch.toLowerCase()))
  ).slice(0, 8);

  return createThemedPortal(
    <UiBox className="erp-dialog-overlay fixed inset-0 z-[300] flex items-center justify-center p-2 sm:p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[95vh] bg-white border border-[#e3e3e3] rounded-2xl flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        
        {/* Header + Stepper Brevo */}
        <div className="shrink-0 px-5 py-3.5 border-b border-[#efefef] space-y-3 bg-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <UiIconBadge level="modal" tone="brand" icon={ShoppingBag} />
              <div>
                <h2 className="text-base font-bold text-[#1b1b1b] leading-tight">
                  {tx?.id ? 'Editar Compra' : 'Nueva Compra'}
                </h2>
                <p className="text-[11px] text-[#666666]">
                  {form.purchaseType === 'con_inventario' ? 'Con movimiento de inventario y kardex' : 'Registro contable (gastos / servicios)'}
                </p>
              </div>
            </div>
            <UiModalCloseButton onClick={onClose} />
          </div>
          {/* Stepper dots */}
          <div className="flex items-center gap-2">
            {[1, 2, 3].filter(s => s <= maxStep).map(s => (
              <Fragment key={s}>
                <div className={`flex items-center gap-1.5 text-xs font-semibold ${step >= s ? 'text-[#004227]' : 'text-[#999999]'}`}>
                  <div className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold ${
                    step > s ? 'bg-[#0b996f] text-white' : step === s ? 'bg-[#e8fedf] text-[#004227] border border-[#0b996f]' : 'bg-[#f4f4f5] text-[#666666]'
                  }`}>
                    {step > s ? <CheckCircle2 size={13} /> : s}
                  </div>
                  <span className="hidden sm:inline">
                    {s === 1 ? 'Datos y Carga' : s === 2 && form.purchaseType === 'con_inventario' ? 'Productos' : 'Pago y Confirmar'}
                  </span>
                </div>
                {s < maxStep && <div className={`flex-1 h-0.5 rounded-full ${step > s ? 'bg-[#0b996f]' : 'bg-[#e3e3e3]'}`} />}
              </Fragment>
            ))}
          </div>
        </div>

        {/* Body - scrollable */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          
          {/* ===== STEP 1: DATOS GENERALES ===== */}
          {step === 1 && (
            <div className="space-y-4">
              {/* Purchase type (Brevo cards sin clipping) */}
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#666666] block mb-1.5">Tipo de compra</span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setForm(prev => ({ ...prev, purchaseType: 'con_inventario' }))}
                    className={`text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-start gap-2.5 ${
                      form.purchaseType === 'con_inventario'
                        ? 'bg-[#e8fedf] border-[#0b996f] text-[#004227]'
                        : 'bg-white border-[#e3e3e3] text-[#1b1b1b] hover:bg-[#fafafa]'
                    }`}
                  >
                    <Package size={17} className="shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold">Con Inventario</div>
                      <div className="text-[11px] opacity-80">Controla stock y costos</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(prev => ({ ...prev, purchaseType: 'sin_inventario' }))}
                    className={`text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-start gap-2.5 ${
                      form.purchaseType === 'sin_inventario'
                        ? 'bg-[#e8fedf] border-[#0b996f] text-[#004227]'
                        : 'bg-white border-[#e3e3e3] text-[#1b1b1b] hover:bg-[#fafafa]'
                    }`}
                  >
                    <FileText size={17} className="shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold">Sin Inventario</div>
                      <div className="text-[11px] opacity-80">Solo registro contable</div>
                    </div>
                  </button>
                </div>
              </div>

              {/* Document type */}
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#666666] block mb-1.5">Tipo de documento</span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'factura', label: 'Factura SRI' },
                    { id: 'nota_venta', label: 'Recibo / Nota Venta' },
                    { id: 'liquidacion', label: 'Liq. Compras' }
                  ].map(dt => (
                    <button
                      key={dt.id}
                      type="button"
                      onClick={() => setForm(prev => ({ ...prev, documentType: dt.id }))}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        form.documentType === dt.id
                          ? 'bg-[#1b1b1b] text-white border-[#1b1b1b]'
                          : 'bg-white text-[#444444] border-[#e3e3e3] hover:bg-[#fafafa]'
                      }`}
                    >
                      {dt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Carga rápida de comprobante (XML + PDF/Imagen IA) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className={`flex items-center gap-3 p-3 rounded-xl border border-[#e3e3e3] bg-[#fafafa] hover:border-[#0b996f] hover:bg-[#f0fdf4]/50 transition-colors cursor-pointer ${importBusy ? 'opacity-60 pointer-events-none' : ''}`}>
                  <div className="w-9 h-9 rounded-xl bg-[#e8fedf] text-[#004227] border border-[#b3f4cb] flex items-center justify-center shrink-0">
                    {importBusy === 'xml' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#1b1b1b]">Importar XML del SRI</div>
                    <div className="text-[11px] text-[#666666] truncate">Autocompleta proveedor, ítems e IVA</div>
                  </div>
                  <input type="file" accept=".xml,text/xml,application/xml" onChange={handleXmlUpload} className="hidden" />
                </label>

                <label className={`flex items-center gap-3 p-3 rounded-xl border border-[#e3e3e3] bg-[#fafafa] hover:border-[#0b996f] hover:bg-[#fcfbe7]/60 transition-colors cursor-pointer ${importBusy ? 'opacity-60 pointer-events-none' : ''}`}>
                  <div className="w-9 h-9 rounded-xl bg-[#fcfbe7] text-[#866308] border border-[#f0df8a] flex items-center justify-center shrink-0">
                    {importBusy === 'ocr' ? <Loader2 size={16} className="animate-spin" /> : <Scan size={16} />}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#1b1b1b]">Subir PDF o Foto (IA)</div>
                    <div className="text-[11px] text-[#666666] truncate">Escanea factura o recibo con OCR</div>
                  </div>
                  <input type="file" accept=".pdf,image/*" onChange={handleOcrUpload} className="hidden" />
                </label>
              </div>

              {/* Proveedor + RUC con consulta SRI */}
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <div className="sm:col-span-3">
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Proveedor *</UiLabel>
                  <div className="relative">
                    <UiInput
                      value={form.supplierName || supplierSearch}
                      onChange={e => { setSupplierSearch(e.target.value); setForm(prev => ({ ...prev, supplierName: e.target.value })); setShowSupplierResults(true); }}
                      onFocus={() => setShowSupplierResults(true)}
                      onBlur={() => setTimeout(() => setShowSupplierResults(false), 200)}
                      placeholder="Buscar o escribir razón social..."
                      iconPrefix={<Search size={14} className="text-[var(--gray-10)]" />}
                      size="2"
                      color="gray"
                      className="w-full"
                    />
                    {showSupplierResults && filteredSuppliers.length > 0 && (
                      <div className="absolute z-20 top-full left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-white border border-[#e3e3e3] rounded-xl divide-y divide-[#efefef]">
                        {filteredSuppliers.map(t => (
                          <button
                            key={t.id}
                            type="button"
                            onMouseDown={() => { setForm(prev => ({ ...prev, supplierId: t.id, supplierName: t.name, supplierRuc: t.ruc || '' })); setShowSupplierResults(false); setSupplierSearch(''); }}
                            className="w-full text-left px-3 py-2 hover:bg-[#f0fdf4] transition-colors cursor-pointer"
                          >
                            <div className="text-xs font-bold text-[#1b1b1b] truncate">{t.name}</div>
                            {t.ruc && <div className="text-[11px] font-mono text-[#666666]">{t.ruc}</div>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">RUC / Cédula *</UiLabel>
                  <div className="flex gap-1.5">
                    <UiInput
                      value={form.supplierRuc || ''}
                      onChange={e => setForm(prev => ({ ...prev, supplierRuc: e.target.value.replace(/\s+/g, '') }))}
                      placeholder="1790000000001"
                      size="2"
                      color="gray"
                      className="w-full font-mono"
                    />
                    <button
                      type="button"
                      disabled={Boolean(importBusy)}
                      onClick={handleConsultSupplierRuc}
                      title="Consultar RUC en el SRI"
                      className="px-2.5 rounded-lg border border-[#e3e3e3] bg-[#fafafa] hover:bg-[#e8fedf] hover:border-[#0b996f] text-[#004227] text-xs font-semibold flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {importBusy === 'ruc' ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setQuickAddSupplier(!quickAddSupplier)}
                  className="text-xs font-semibold text-[#0b996f] hover:text-[#004227] inline-flex items-center gap-1 cursor-pointer"
                >
                  <UserPlus size={13} /> {quickAddSupplier ? 'Cancelar registro rápido' : 'Guardar nuevo proveedor en directorio'}
                </button>
                {quickAddSupplier && (
                  <div className="mt-2 p-3.5 rounded-xl border border-[#e3e3e3] bg-[#fafafa] space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <UiInput value={newSupplier.ruc} onChange={e => setNewSupplier(prev => ({ ...prev, ruc: e.target.value }))} placeholder="RUC *" size="2" color="gray" className="w-full" />
                      <UiInput value={newSupplier.name} onChange={e => setNewSupplier(prev => ({ ...prev, name: e.target.value }))} placeholder="Razón Social *" size="2" color="gray" className="w-full" />
                      <UiInput value={newSupplier.email} onChange={e => setNewSupplier(prev => ({ ...prev, email: e.target.value }))} placeholder="Email" size="2" color="gray" className="w-full" />
                      <UiInput value={newSupplier.phone} onChange={e => setNewSupplier(prev => ({ ...prev, phone: e.target.value }))} placeholder="Teléfono" size="2" color="gray" className="w-full" />
                    </div>
                    <UiButton type="button" onClick={handleQuickAddSupplier} variant="solid" color="green" size="2">Crear Proveedor</UiButton>
                  </div>
                )}
              </div>

              {/* Doc details + Clave SRI con consulta directa */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Nro Documento *</UiLabel>
                  <UiInput value={form.documentNumber} onChange={e => setForm(prev => ({ ...prev, documentNumber: e.target.value }))} placeholder="001-001-000000123" size="2" color="gray" className="w-full font-mono" />
                </div>
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Fecha *</UiLabel>
                  <UiInput type="date" value={form.date} onChange={e => setForm(prev => ({ ...prev, date: e.target.value }))} size="2" color="gray" className="w-full" />
                </div>
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Bodega</UiLabel>
                  <UiSelect value={form.bodega} onChange={e => setForm(prev => ({ ...prev, bodega: e.target.value }))} size="2" color="gray" className="w-full">
                    {branches.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                  </UiSelect>
                </div>
              </div>

              <div>
                <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                  Clave de Acceso SRI (49 dígitos — opcional, permite descargar la factura directo del SRI)
                </UiLabel>
                <div className="flex flex-col sm:flex-row gap-2">
                  <UiInput
                    value={form.claveAcceso}
                    onChange={e => setForm(prev => ({ ...prev, claveAcceso: e.target.value.replace(/\D/g, '').slice(0, 49) }))}
                    placeholder="Pega los 49 dígitos y haz clic en Consultar SRI"
                    size="2"
                    color="gray"
                    className="w-full font-mono"
                  />
                  <button
                    type="button"
                    disabled={Boolean(importBusy) || String(form.claveAcceso || '').replace(/\D/g, '').length !== 49}
                    onClick={handleConsultSriKey}
                    className="px-3.5 py-1.5 rounded-xl bg-[#0b996f] hover:bg-[#004227] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    {importBusy === 'sri' ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                    Consultar SRI
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ===== STEP 2: PRODUCTOS (only con_inventario) ===== */}
          {step === 2 && form.purchaseType === 'con_inventario' && (
            <UiBox {...{"className":"space-y-4"}}>
              {/* Product search */}
              <UiBox className="relative">
                <UiInput
                  value={productSearch}
                  onChange={e => { setProductSearch(e.target.value); setShowProductResults(true); }}
                  onFocus={() => setShowProductResults(true)}
                  onBlur={() => setTimeout(() => setShowProductResults(false), 200)}
                  placeholder="Buscar producto por nombre o SKU..."
                  iconPrefix={<Search size={14} className="text-[var(--gray-10)]" />}
                  size="2"
                  color="gray"
                  className="w-full"
                />
                {showProductResults && filteredProducts.length > 0 && (
                  <UiBox {...{"style":{"backgroundColor":"var(--color-panel-solid)","border":"1px solid var(--gray-a6)","borderRadius":"var(--radius-3)"},"className":"absolute z-20 top-full left-0 right-0 mt-1 max-h-52 overflow-y-auto"}}>
                    {filteredProducts.map(p => (
                      <UiButton key={p.id} type="button" onMouseDown={() => handleAddProduct(p)}
                        {...{"size":"2","color":"gray","className":"w-full text-left flex justify-between items-center"}}>
                        <UiBox><UiText {...{"weight":"medium"}}>{p.name}</UiText><UiText {...{"size":"1","color":"gray","highContrast":true,"className":"ml-2"}}>{p.sku}</UiText></UiBox>
                        <UiText {...{"size":"1","weight":"regular","color":"gray","highContrast":true}}>${(p.cost || p.baseCost || 0).toFixed(2)}</UiText>
                      </UiButton>
                    ))}
                  </UiBox>
                )}
              </UiBox>
              <UiButton
                type="button"
                onClick={() => {
                  setCreatingForItemIdx(null);
                  setNewProduct({ name: '', sku: '', cost: '', price: '', taxMode: 'INCLUIDO', category: 'general', iva: 15, unit: 'unidad' });
                  setShowCreateProduct(true);
                }}
                {...{"size":"2","className":"flex items-center gap-1"}}
              >
                <Plus size={12} /> El producto no existe? Crear nuevo
              </UiButton>

              {/* Banner inteligente para líneas del PDF/XML aún no registradas en inventario */}
              {(() => {
                const unassignedCount = form.items.filter(it => !it.productId && !it.skipInventory).length;
                if (unassignedCount === 0) return null;
                return (
                  <div className="p-3.5 rounded-xl bg-[#FCFBE7] border border-[#F0DF8A] space-y-2.5 text-xs">
                    <div className="text-[#866308] font-bold">
                      {unassignedCount} ítem(s) de la factura no están registrados en tu inventario.
                    </div>
                    <p className="text-[11px] text-[#696969] leading-relaxed">
                      Puedes vincular cada línea a un producto existente, crearla con su <strong>costo exacto</strong> (sin inventar PVP), o marcarla como <strong>gasto sin stock</strong> si no es mercadería inventariable.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={bulkCreatingProducts}
                        onClick={handleBulkCreateUnassignedProducts}
                        className="px-3 py-1.5 rounded-lg bg-[#0b996f] hover:bg-[#004227] text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {bulkCreatingProducts ? 'Creando productos…' : `Crear ${unassignedCount} faltante(s) (PVP por definir)`}
                      </button>
                      <button
                        type="button"
                        disabled={bulkCreatingProducts}
                        onClick={handleMarkUnassignedAsExpense}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#fafafa] text-[#1b1b1b] border border-[#e3e3e3] text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Marcar faltantes como gasto (sin stock)
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Create product panel (etiquetas claras, costo exacto y PVP opcional sin márgenes inventados) */}
              {showCreateProduct && (() => {
                const previewRate = (Number(newProduct.iva ?? 15) || 0) / 100;
                const hasPvp = newProduct.price !== '' && Number(newProduct.price) > 0;
                const rawPvp = Number(newProduct.price) || 0;
                const previewSinIva = hasPvp
                  ? (newProduct.taxMode === 'INCLUIDO' && previewRate > 0 ? rawPvp / (1 + previewRate) : rawPvp)
                  : 0;
                const previewConIva = hasPvp
                  ? (newProduct.taxMode === 'INCLUIDO' ? rawPvp : rawPvp * (1 + previewRate))
                  : 0;
                const previewIvaVal = Math.max(0, previewConIva - previewSinIva);

                return (
                  <div className="p-4 rounded-xl border border-[#b3f4cb] bg-[#f8fff9] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[#004227]">
                        {creatingForItemIdx !== null
                          ? `Crear y vincular producto para línea #${creatingForItemIdx + 1}`
                          : 'Crear nuevo producto en inventario'}
                      </div>
                      <button
                        type="button"
                        onClick={() => { setShowCreateProduct(false); setCreatingForItemIdx(null); }}
                        className="text-[11px] font-semibold text-[#696969] hover:text-[#1b1b1b] cursor-pointer"
                      >
                        Cerrar
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div>
                        <label className="block text-[11px] font-semibold text-[#474747] mb-1">Nombre del producto *</label>
                        <UiInput value={newProduct.name} onChange={e => setNewProduct(p => ({ ...p, name: e.target.value }))} placeholder="Ej: Mouse inalámbrico" size="2" color="gray" className="w-full" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#474747] mb-1">SKU / Código (opcional)</label>
                        <UiInput value={newProduct.sku} onChange={e => setNewProduct(p => ({ ...p, sku: e.target.value }))} placeholder="Se genera automático si queda vacío" size="2" color="gray" className="w-full font-mono" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#474747] mb-1">Costo unitario de compra ($) *</label>
                        <UiInput type="number" step="0.0001" min="0" value={newProduct.cost} onChange={e => setNewProduct(p => ({ ...p, cost: e.target.value }))} placeholder="0.00" size="2" color="gray" className="w-full font-mono" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#474747] mb-1">Tarifa IVA (%)</label>
                        <UiSelect value={String(newProduct.iva ?? 15)} onChange={e => setNewProduct(p => ({ ...p, iva: Number(e.target.value) }))} size="2" color="gray" className="w-full">
                          <option value="15">IVA 15%</option>
                          <option value="12">IVA 12%</option>
                          <option value="5">IVA 5%</option>
                          <option value="0">IVA 0% (Exento / No objeto)</option>
                        </UiSelect>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#474747] mb-1">PVP de venta ($ — dejar vacío si definirás luego)</label>
                        <UiInput type="number" step="0.01" min="0" value={newProduct.price} onChange={e => setNewProduct(p => ({ ...p, price: e.target.value }))} placeholder="Opcional (definir luego en Inventario)" size="2" color="gray" className="w-full font-mono" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#474747] mb-1">El PVP ingresado es…</label>
                        <UiSelect value={newProduct.taxMode || 'INCLUIDO'} onChange={e => setNewProduct(p => ({ ...p, taxMode: e.target.value }))} size="2" color="gray" className="w-full">
                          <option value="INCLUIDO">Precio final (IVA incluido)</option>
                          <option value="EXCLUIDO">Precio base (más IVA)</option>
                        </UiSelect>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-white border border-[#e3e3e3] text-[11px] text-[#474747]">
                      {hasPvp ? (
                        <span>
                          Costo exacto: <strong>${(Number(newProduct.cost) || 0).toFixed(2)}</strong> · PVP sin IVA: <strong>${previewSinIva.toFixed(2)}</strong> · IVA ({newProduct.iva}%): <strong>${previewIvaVal.toFixed(2)}</strong> · Precio al público: <strong className="text-[#004227]">${previewConIva.toFixed(2)}</strong>
                        </span>
                      ) : (
                        <span>
                          Se guardará con costo exacto <strong>${(Number(newProduct.cost) || 0).toFixed(2)}</strong> y <strong>PVP pendiente ($0.00)</strong>. Quedará oculto en el POS hasta que definas su precio de venta en Inventario.
                        </span>
                      )}
                    </div>

                    <div className="flex gap-2">
                      <UiButton type="button" onClick={() => { setShowCreateProduct(false); setCreatingForItemIdx(null); }} variant="surface" color="gray" size="2" className="flex-1">Cancelar</UiButton>
                      <UiButton type="button" onClick={handleCreateProduct} variant="solid" color="green" size="2" className="flex-1">
                        {creatingForItemIdx !== null ? 'Crear y Vincular Línea' : 'Crear y Agregar'}
                      </UiButton>
                    </div>
                  </div>
                );
              })()}

              {/* Items table */}
              {form.items.length > 0 && (
                <UiBox {...{"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"overflow-x-auto"}}>
                  <UiTable {...{"className":"w-full text-left"}}>
                    <UiTableHeader>
                      <UiTableRow>
                        <UiTableHead {...{"style":{"color":"var(--gray-12)"},"className":"px-3 py-2"}}>Producto</UiTableHead>
                        <UiTableHead {...{"style":{"color":"var(--gray-12)"},"className":"px-1 py-2 w-14 text-center"}}>Cant</UiTableHead>
                        <UiTableHead {...{"style":{"color":"var(--gray-12)"},"className":"px-1 py-2 w-20 text-right"}}>Costo U.</UiTableHead>
                        <UiTableHead {...{"style":{"color":"var(--gray-12)"},"className":"px-1 py-2 w-16 text-right"}}>Desc</UiTableHead>
                        <UiTableHead {...{"style":{"color":"var(--gray-12)"},"className":"px-1 py-2 w-20 text-right"}}>Subtotal</UiTableHead>
                        <UiTableHead {...{"style":{"color":"var(--gray-12)"},"className":"px-1 py-2 w-8"}}></UiTableHead>
                      </UiTableRow>
                    </UiTableHeader>
                    <UiTableBody>
                      {form.items.map((item, idx) => (
                        <UiTableRow key={idx} {...{}}>
                          <UiTableCell {...{"className":"px-3 py-1.5"}}>
                            <UiBox {...{"style":{"color":"var(--gray-12)"}}}>{item.name}</UiBox>
                            {item.sku && <UiBox {...{"style":{"color":"var(--gray-11)"}}} className="text-[11px] font-mono">{item.sku}</UiBox>}
                            {form.purchaseType === 'con_inventario' && (
                              <div className="flex items-center gap-1.5 mt-1">
                                <UiSelect
                                  value={item.skipInventory ? '__SKIP_INVENTORY__' : (item.productId || '')}
                                  onChange={e => handleItemChange(idx, 'productId', e.target.value)}
                                  aria-label={`Producto de inventario para ${item.name}`}
                                  {...{"size":"2","color":"gray","className":"flex-1 min-w-0"}}
                                >
                                  <option value="">Asignar producto de inventario…</option>
                                  <option value="__SKIP_INVENTORY__">— Sin inventario (solo gasto / no suma stock) —</option>
                                  {allProducts.filter(tracksStock).map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku || p.id}</option>)}
                                </UiSelect>
                                {!item.productId && !item.skipInventory && (
                                  <button
                                    type="button"
                                    onClick={() => openCreateProductForItem(idx)}
                                    title="Crear este producto en inventario con su costo exacto y vincularlo"
                                    className="px-2 py-1 rounded-lg border border-[#b3f4cb] bg-[#e8fedf] hover:bg-[#d1fae5] text-[#004227] text-[11px] font-bold shrink-0 cursor-pointer"
                                  >
                                    + Crear
                                  </button>
                                )}
                              </div>
                            )}
                            {item.skipInventory && (
                              <div className="mt-1 text-[11px] font-medium text-[#696969]">
                                Se registrará solo en contabilidad (sin modificar stock).
                              </div>
                            )}
                            {costImpacts[item.productId] && !costImpacts[item.productId].isNew && (
                              <UiBox {...mergeThemeProps({"className":"mt-0.5"}, {}, (costImpacts[item.productId].delta > 0 ? {"style":{"color":"var(--gray-11)"}} : {"style":{"color":"var(--gray-11)"}}))}>
                                Costo actual: ${costImpacts[item.productId].currentCost.toFixed(2)} → Promedio: ${costImpacts[item.productId].newAvg.toFixed(2)} ({costImpacts[item.productId].delta > 0 ? '+' : ''}{costImpacts[item.productId].delta.toFixed(1)}%)
                              </UiBox>
                            )}
                            {costImpacts[item.productId]?.isNew && (
                              <UiBox {...{"style":{"color":"var(--gray-11)"},"className":"mt-0.5"}}>Nuevo producto - costo inicial: ${costImpacts[item.productId].newAvg.toFixed(2)}</UiBox>
                            )}
                          </UiTableCell>
                          <UiTableCell {...{"className":"px-1 py-1.5"}}>
                            <UiInput type="number" min="1" value={item.quantity} onChange={e => handleItemChange(idx, 'quantity', e.target.value)}
                              {...{"size":"2","color":"gray","className":"w-14 text-center"}} />
                          </UiTableCell>
                          <UiTableCell {...{"className":"px-1 py-1.5"}}>
                            <UiInput type="number" min="0" step="0.01" value={item.price} onChange={e => handleItemChange(idx, 'price', e.target.value)}
                              {...{"size":"2","color":"gray","className":"w-18 text-right"}} />
                          </UiTableCell>
                          <UiTableCell {...{"className":"px-1 py-1.5"}}>
                            <UiInput type="number" min="0" step="0.01" value={item.discount} onChange={e => handleItemChange(idx, 'discount', e.target.value)}
                              {...{"size":"2","color":"gray","className":"w-14 text-right"}} />
                          </UiTableCell>
                          <UiTableCell {...{"style":{"fontFamily":"var(--code-font-family)","color":"var(--gray-12)"},"className":"px-1 py-1.5 text-right"}}>${(item.subtotal || 0).toFixed(2)}</UiTableCell>
                          <UiTableCell {...{"className":"px-1 py-1.5 text-center"}}>
                            <UiButton iconOnly type="button" onClick={() => handleRemoveItem(idx)} {...{"variant":"surface","color":"red"}}><X size={12} /></UiButton>
                          </UiTableCell>
                        </UiTableRow>
                      ))}
                    </UiTableBody>
                  </UiTable>
                </UiBox>
              )}

              {/* Summary */}
              {form.items.length > 0 && (
                <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"flex justify-end gap-4 pt-2 flex-wrap"}}>
                  <UiBox>Base: <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${form.baseImponible.toFixed(2)}</UiText></UiBox>
                  {form.iva5 > 0 && <UiBox>IVA 5%: <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${form.iva5.toFixed(2)}</UiText></UiBox>}
                  {form.iva12 > 0 && <UiBox>IVA 12%: <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${form.iva12.toFixed(2)}</UiText></UiBox>}
                  {form.iva15 > 0 && <UiBox>IVA 15%: <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${form.iva15.toFixed(2)}</UiText></UiBox>}
                  {!form.iva5 && !form.iva12 && !form.iva15 && form.ivaValor > 0 && <UiBox>IVA: <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${form.ivaValor.toFixed(2)}</UiText></UiBox>}
                  <UiBox>Total: <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${form.total.toFixed(2)}</UiText></UiBox>
                </UiBox>
              )}
            </UiBox>
          )}

          {/* ===== STEP 2/3: CONFIRMACION ===== */}
          {(step === maxStep) && (
            <UiBox {...{"className":"space-y-4"}}>
              <UiCard {...{"style":{"backgroundColor":"var(--color-panel-solid)"},"className":"p-4 space-y-2"}}>
                <UiHeading as="h3" {...{"weight":"bold","color":"gray","highContrast":true,"size":"3","className":"mb-2"}}>Resumen de la compra</UiHeading>
                
                <UiBox {...{"className":"grid grid-cols-2 gap-1"}}>
                  <UiBox {...{"style":{"color":"var(--gray-12)"}}}>Tipo:</UiBox>
                  <UiBox {...{"style":{"color":"var(--gray-12)"}}}>{form.purchaseType === 'con_inventario' ? 'Con movimiento de inventario' : 'Sin movimiento de inventario'}</UiBox>
                  <UiBox {...{"style":{"color":"var(--gray-12)"}}}>Documento:</UiBox>
                  <UiBox {...{"style":{"color":"var(--gray-12)"}}}>{form.documentType === 'factura' ? 'Factura SRI' : form.documentType === 'nota_venta' ? 'Recibo / Nota Venta' : 'Liq. Compras'}</UiBox>
                  {form.supplierName && <><UiBox {...{"style":{"color":"var(--gray-12)"}}}>Proveedor:</UiBox><UiBox {...{"style":{"color":"var(--gray-12)"}}}>{form.supplierName} {form.supplierRuc && `(${form.supplierRuc})`}</UiBox></>}
                  {form.documentNumber && <><UiBox {...{"style":{"color":"var(--gray-12)"}}}>Nro Doc:</UiBox><UiBox {...{"style":{"color":"var(--gray-12)"}}}>{form.documentNumber}</UiBox></>}
                  <UiBox {...{"style":{"color":"var(--gray-12)"}}}>Fecha:</UiBox><UiBox {...{"style":{"color":"var(--gray-12)"}}}>{form.date}</UiBox>
                  <UiBox {...{"style":{"color":"var(--gray-12)"}}}>Bodega:</UiBox><UiBox {...{"style":{"color":"var(--gray-12)"}}}>{form.bodega}</UiBox>
                </UiBox>

                {form.purchaseType === 'con_inventario' && form.items.length > 0 && (
                  <>
                    <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"pt-2 mt-2"}}>
                      <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"mb-1"}}>Productos ({form.items.length})</UiBox>
                      {form.items.map((item, i) => (
                        <UiBox key={i} {...{"className":"flex justify-between"}}>
                          <UiText>{item.quantity}x {item.name}</UiText>
                          <UiText {...{"weight":"regular"}}>${(item.subtotal || 0).toFixed(2)}</UiText>
                        </UiBox>
                      ))}
                    </UiBox>
                    <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"pt-2 space-y-0.5"}}>
                      <UiBox {...{"className":"flex justify-between"}}><UiText>Base imponible:</UiText><UiText {...{"weight":"bold"}}>${form.baseImponible.toFixed(2)}</UiText></UiBox>
                      {form.iva5 > 0 && <UiBox {...{"className":"flex justify-between"}}><UiText>IVA 5%:</UiText><UiText {...{"weight":"bold","color":"gray"}}>${form.iva5.toFixed(2)}</UiText></UiBox>}
                      {form.iva12 > 0 && <UiBox {...{"className":"flex justify-between"}}><UiText>IVA 12%:</UiText><UiText {...{"weight":"bold","color":"gray"}}>${form.iva12.toFixed(2)}</UiText></UiBox>}
                      {form.iva15 > 0 && <UiBox {...{"className":"flex justify-between"}}><UiText>IVA 15%:</UiText><UiText {...{"weight":"bold"}}>${form.iva15.toFixed(2)}</UiText></UiBox>}
                      {!form.iva5 && !form.iva12 && !form.iva15 && form.ivaValor > 0 && <UiBox {...{"className":"flex justify-between"}}><UiText>IVA:</UiText><UiText {...{"weight":"bold"}}>${form.ivaValor.toFixed(2)}</UiText></UiBox>}
                      {Number(form.otrosImpuestos) > 0 && <UiBox {...{"className":"flex justify-between"}}><UiText>Otros impuestos:</UiText><UiText {...{"weight":"bold"}}>${Number(form.otrosImpuestos).toFixed(2)}</UiText></UiBox>}
                      <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"flex justify-between pt-1"}}><UiText {...{"weight":"bold"}}>TOTAL:</UiText><UiText {...{"weight":"bold"}}>${form.total.toFixed(2)}</UiText></UiBox>
                    </UiBox>
                  </>
                )}

                {form.purchaseType === 'sin_inventario' && (
                  <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"pt-2"}}>
                    <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"block mb-1.5"}}>Descripcion / Concepto del gasto</UiBox>
                    <UiTextarea value={form.description} onChange={e => setForm(prev => ({ ...prev, description: e.target.value }))} rows={2}
                      {...{"size":"2","color":"gray","className":"w-full"}} placeholder="Ej: Pago de servicio de internet, compra de suministros..." />
                    <UiBox {...{"className":"grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3"}}>
                      <UiBox>
                        <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"block mb-1.5 text-xs font-medium"}}>Base imponible $</UiBox>
                        <UiInput
                          type="number"
                          step="0.01"
                          min="0"
                          value={form.baseImponible || ''}
                          onChange={e => {
                            const base = Number(e.target.value) || 0;
                            setForm(prev => ({
                              ...prev,
                              baseImponible: base,
                              total: Math.round((base + (Number(prev.ivaValor) || 0)) * 100) / 100
                            }));
                          }}
                          size="2"
                          color="gray"
                          className="w-full"
                        />
                      </UiBox>
                      <UiBox>
                        <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"block mb-1.5 text-xs font-medium"}}>IVA $</UiBox>
                        <UiInput
                          type="number"
                          step="0.01"
                          min="0"
                          value={form.ivaValor || ''}
                          onChange={e => {
                            const iva = Number(e.target.value) || 0;
                            setForm(prev => ({
                              ...prev,
                              ivaValor: iva,
                              iva15: iva,
                              total: Math.round(((Number(prev.baseImponible) || 0) + iva) * 100) / 100
                            }));
                          }}
                          size="2"
                          color="gray"
                          className="w-full"
                        />
                      </UiBox>
                      <UiBox>
                        <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"block mb-1.5 text-xs font-medium"}}>Monto total $</UiBox>
                        <UiInput
                          type="number"
                          step="0.01"
                          min="0"
                          value={form.total || ''}
                          onChange={e => {
                            const tot = Number(e.target.value) || 0;
                            setForm(prev => ({
                              ...prev,
                              total: tot,
                              baseImponible: Number(prev.ivaValor) > 0
                                ? Math.max(0, Math.round((tot - Number(prev.ivaValor)) * 100) / 100)
                                : tot
                            }));
                          }}
                          size="2"
                          color="gray"
                          className="w-full"
                        />
                      </UiBox>
                      <UiBox>
                        <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"block mb-1.5 text-xs font-medium"}}>Categoria</UiBox>
                        <UiSelect value={form.category} onChange={e => setForm(prev => ({ ...prev, category: e.target.value }))} {...{"size":"2","color":"gray","className":"w-full"}}>
                          <option value="compras">Compras</option><option value="gastos_administrativos">Gastos Admin</option>
                          <option value="servicios_basicos">Servicios Basicos</option><option value="arriendos">Arriendos</option>
                          <option value="transporte">Transporte</option><option value="honorarios">Honorarios</option>
                        </UiSelect>
                      </UiBox>
                    </UiBox>
                  </UiBox>
                )}
              </UiCard>

              {/* Retenciones SRI (opcional) */}
              <UiBox className="grid grid-cols-2 gap-3">
                <UiBox>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Retención en la Fuente ($)</UiLabel>
                  <UiInput
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.retencionFuente || ''}
                    onChange={e => setForm(prev => ({ ...prev, retencionFuente: Number(e.target.value) || 0 }))}
                    placeholder="0.00"
                    size="2"
                    color="gray"
                    className="w-full"
                  />
                </UiBox>
                <UiBox>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Retención de IVA ($)</UiLabel>
                  <UiInput
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.retencionIva || ''}
                    onChange={e => setForm(prev => ({ ...prev, retencionIva: Number(e.target.value) || 0 }))}
                    placeholder="0.00"
                    size="2"
                    color="gray"
                    className="w-full"
                  />
                </UiBox>
              </UiBox>

              {/* Payment */}
              <UiBox {...{"className":"space-y-3"}}>
                <UiBox {...{"className":"grid grid-cols-2 gap-3"}}>
                  <UiBox>
                    <UiLabel {...{"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1.5"}}>Método de pago</UiLabel>
                    <UiSelect
                      value={form.paymentMethod}
                      onChange={e => {
                        const method = e.target.value;
                        setForm(prev => ({
                          ...prev,
                          paymentMethod: method,
                          paymentStatus: method === 'credito' ? 'pendiente' : prev.paymentStatus
                        }));
                      }}
                      {...{"size":"2","color":"gray","className":"w-full"}}
                    >
                      <option value="transferencia">Transferencia</option>
                      <option value="efectivo">Efectivo</option>
                      <option value="tarjeta">Tarjeta</option>
                      <option value="credito">Crédito</option>
                    </UiSelect>
                  </UiBox>
                  <UiBox>
                    <UiLabel {...{"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1.5"}}>Estado del pago</UiLabel>
                    <UiSelect
                      value={form.paymentMethod === 'credito' ? 'pendiente' : form.paymentStatus}
                      disabled={form.paymentMethod === 'credito'}
                      onChange={e => setForm(prev => ({ ...prev, paymentStatus: e.target.value }))}
                      {...{"size":"2","color":"gray","className":"w-full"}}
                    >
                      <option value="pagado">Pagado</option>
                      <option value="pendiente">Pendiente</option>
                    </UiSelect>
                  </UiBox>
                </UiBox>

                {/* Cuenta Bancaria / Caja Origen si el pago es inmediato */}
                {form.paymentStatus === 'pagado' && (
                  <UiBox>
                    <UiLabel {...{"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1.5"}}>
                      {form.paymentMethod === 'efectivo' ? 'Caja / Cuenta de Origen' : 'Cuenta Bancaria de Salida'}
                    </UiLabel>
                    <UiSelect
                      value={form.cuentaBancariaId || ''}
                      onChange={e => setForm(prev => ({ ...prev, cuentaBancariaId: e.target.value }))}
                      {...{"size":"2","color":"gray","className":"w-full"}}
                    >
                      <option value="">-- Seleccionar Cuenta de Salida --</option>
                      {bankAccounts.map(b => (
                        <option key={b.id} value={b.id}>
                          {b.banco || b.nombre} ({b.tipoCuenta || 'Cta'} {b.numeroCuenta || ''}) - Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                        </option>
                      ))}
                    </UiSelect>
                  </UiBox>
                )}

                {/* Fecha de vencimiento si es crédito */}
                {form.paymentMethod === 'credito' && (
                  <UiBox>
                    <UiLabel {...{"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1.5"}}>Fecha de Vencimiento de Pago (CxP)</UiLabel>
                    <UiInput
                      type="date"
                      value={form.fechaVencimiento || ''}
                      onChange={e => setForm(prev => ({ ...prev, fechaVencimiento: e.target.value }))}
                      {...{"size":"2","color":"gray","className":"w-full"}}
                    />
                  </UiBox>
                )}

                {/* Referencia o Nro de Comprobante */}
                <UiBox>
                  <UiLabel {...{"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1.5"}}>N° Comprobante / Referencia de Pago</UiLabel>
                  <UiInput
                    type="text"
                    value={form.reference || ''}
                    onChange={e => setForm(prev => ({ ...prev, reference: e.target.value }))}
                    placeholder="Ej: Depósito #49102 o Cheque #004"
                    {...{"size":"2","color":"gray","className":"w-full"}}
                  />
                </UiBox>
              </UiBox>
            </UiBox>
          )}

        </div>

        {/* Footer buttons */}
        <div className="shrink-0 px-5 py-3.5 border-t border-[#efefef] bg-[#fafafa] flex items-center justify-between gap-2">
          <div>
            {step > 1 && (
              <UiButton type="button" onClick={() => setStep(step - 1)} variant="outline" color="gray">
                <ChevronLeft size={14} /> Anterior
              </UiButton>
            )}
          </div>
          <div className="flex items-center gap-2">
            <UiButton type="button" onClick={onClose} variant="outline" color="gray">Cancelar</UiButton>
            {step < maxStep ? (
              <UiButton type="button" onClick={() => setStep(step + 1)} variant="solid" color="green">
                {form.purchaseType === 'sin_inventario' && step === 1 ? 'Continuar al Pago' : 'Siguiente'} <ChevronRight size={14} />
              </UiButton>
            ) : (
              <UiButton type="button" onClick={handleSave} disabled={saving} variant="solid" color="green">
                <CheckCircle2 size={14} /> {saving ? 'Guardando...' : 'Guardar Compra'}
              </UiButton>
            )}
          </div>
        </div>
      </div>
    </UiBox>
  );
}
