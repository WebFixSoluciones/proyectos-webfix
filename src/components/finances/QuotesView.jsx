import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Edit2,
  AlertCircle,
  AlertTriangle,
  ShoppingBag,
  Eye,
  Copy,
  FileText,
  Package,
  X,
  CheckCircle2,
  Receipt,
  Loader2,
} from 'lucide-react';
import { collection, onSnapshot, doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { getAppId } from '../../firebase';
import { createThemedPortal } from '../ui/themePortal';
import { UiText, UiBox, UiHeading, UiLabel } from '../ui/layout';
import { UiInput, UiSelect, UiTextarea, UiTable, UiTableHeader, UiTableRow, UiTableHead, UiTableBody, UiTableCell } from '../ui/controls';
import { getEcuadorDateString } from '../../services/sriService';
import { isSellable, normalizeProduct, tracksStock } from '../../services/productModel';
import { matchProductsByQuery } from '../../utils/kardexHelpers';
import {
  buildQuoteItemFromProduct,
  calculateQuoteSummary,
  hydrateQuoteItem,
  prepareQuoteForRidePreview,
  resolveEffectiveQuoteStatus,
  validateQuoteStockAvailability,
} from '../../utils/quoteHelpers';
import RidePreviewModal from './RidePreviewModal';
import confirmAction from '../../services/confirmDialog';

const fmtMoney = (n) => `$${Number(n || 0).toFixed(2)}`;

function sanitizeQuotePayload(obj) {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) return obj.map(sanitizeQuotePayload);
  if (typeof obj === 'object') {
    const clean = {};
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val !== undefined) {
        clean[key] = sanitizeQuotePayload(val);
      }
    }
    return clean;
  }
  return obj;
}

/**
 * Buscador predictivo por indicio (con portal) para elegir productos/servicios
 * del inventario en cada línea de cotización, mostrando precio, régimen IVA y stock en vivo.
 */
function QuoteProductPicker({ item, products = [], onSelectProduct, onClearProduct }) {
  const [queryText, setQueryText] = useState('');
  const [open, setOpen] = useState(false);
  const [dropdownRect, setDropdownRect] = useState(null);
  const inputRef = useRef(null);

  const sellableProducts = useMemo(() => (products || []).filter(isSellable), [products]);
  const selectedProduct = useMemo(
    () => (item?.productId ? products.find((p) => p.id === item.productId) || null : null),
    [item?.productId, products]
  );
  const suggestions = useMemo(
    () => matchProductsByQuery(sellableProducts, queryText, 12),
    [sellableProducts, queryText]
  );

  const updatePosition = () => {
    const el = inputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 240 && rect.top > 250;
    const width = Math.max(rect.width, 320);
    setDropdownRect({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      width,
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? window.innerHeight - rect.top + 4 : undefined,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  if (selectedProduct) {
    const norm = normalizeProduct(selectedProduct);
    const hasStockControl = tracksStock(norm);
    const qty = Number(item.quantity) || 1;
    const stockShort = hasStockControl && qty > Number(norm.stock || 0);

    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <Package size={13} className="text-[#0B996F] shrink-0" />
            <span className="font-bold text-[#004227] truncate" title={norm.name}>
              {norm.name}
            </span>
            {norm.sku && (
              <span className="text-[10px] font-mono text-[#004227]/80 shrink-0">· {norm.sku}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                !hasStockControl
                  ? 'bg-white/80 text-[#004227]'
                  : stockShort
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-white/80 text-[#004227]'
              }`}
            >
              {!hasStockControl
                ? norm.type === 'servicio'
                  ? 'Servicio'
                  : 'Virtual'
                : `Stock: ${norm.stock}`}
            </span>
            <button
              type="button"
              onClick={() => {
                onClearProduct();
                setQueryText('');
                setTimeout(() => {
                  setOpen(true);
                  inputRef.current?.focus();
                }, 20);
              }}
              className="text-[#004227]/70 hover:text-[#004227] cursor-pointer bg-transparent border-none p-0.5"
              title="Cambiar producto"
            >
              <X size={13} />
            </button>
          </div>
        </div>
        {stockShort && (
          <p className="text-[10px] text-amber-700 font-medium flex items-center gap-1 pl-1">
            <AlertTriangle size={11} />
            Solicitas {qty} u. y hay {norm.stock} en inventario (puedes cotizar, pero revisa stock antes de facturar).
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-1.5 px-2.5 h-9 rounded-lg bg-white border border-[#E3E3E3] focus-within:border-[#0B996F] transition-colors">
        <Search size={13} className="text-[#0B996F] shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={queryText}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onChange={(e) => {
            setQueryText(e.target.value);
            if (!open) setOpen(true);
          }}
          placeholder="Buscar producto o servicio por nombre, SKU o código..."
          className="w-full text-xs bg-transparent text-[#111827] placeholder:text-[#9CA3AF] outline-none border-none"
        />
        {queryText && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setQueryText('')}
            className="text-[#9CA3AF] hover:text-[#111827] cursor-pointer bg-transparent border-none p-0.5"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {open &&
        dropdownRect &&
        createThemedPortal(
          <div
            style={{
              position: 'fixed',
              left: `${dropdownRect.left}px`,
              width: `${dropdownRect.width}px`,
              top: dropdownRect.top !== undefined ? `${dropdownRect.top}px` : undefined,
              bottom: dropdownRect.bottom !== undefined ? `${dropdownRect.bottom}px` : undefined,
              zIndex: 9999,
            }}
            className="max-h-64 overflow-y-auto rounded-xl border border-[#E3E3E3] bg-white shadow-xl divide-y divide-[#F3F4F6] custom-scrollbar"
          >
            {suggestions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#6B7280]">
                Sin coincidencias en el catálogo.
              </div>
            ) : (
              suggestions.map((raw) => {
                const p = normalizeProduct(raw);
                const hasStock = tracksStock(p);
                const isInc = p.tax_mode === 'INCLUIDO' && p.ivaCategory > 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectProduct(p);
                      setQueryText('');
                      setOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-[#E8FEDF]/60 transition-colors flex items-center justify-between gap-2 cursor-pointer bg-transparent border-none"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#111827] truncate">{p.name}</div>
                      <div className="text-[10px] text-[#6B7280] flex items-center gap-1.5 flex-wrap mt-0.5">
                        <span className="font-mono">{p.sku || 'SIN SKU'}</span>
                        <span>•</span>
                        <span
                          className={
                            !hasStock
                              ? 'text-[#004227]'
                              : Number(p.stock || 0) <= 0
                                ? 'text-red-600 font-semibold'
                                : 'text-[#0B996F] font-semibold'
                          }
                        >
                          {!hasStock
                            ? p.type === 'servicio'
                              ? 'Servicio'
                              : 'Virtual'
                            : `Stock: ${p.stock}`}
                        </span>
                        <span>•</span>
                        <span className="px-1 py-0.2 rounded bg-[#F3F4F6] text-[#374151] font-medium">
                          {p.ivaCategory === 0
                            ? 'IVA 0%'
                            : isInc
                              ? `IVA ${p.ivaCategory}% Inc.`
                              : `+ IVA ${p.ivaCategory}%`}
                        </span>
                      </div>
                    </div>
                    <span className="text-xs font-extrabold font-mono text-[#0B996F] shrink-0">
                      {fmtMoney(p.price)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
    </div>
  );
}

export default function QuotesView({ products = [], thirdParties = [], showToast, db, appId: propAppId, onPromoteToInvoice }) {
  const appId = propAppId || getAppId();
  const [quotes, setQuotes] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [companyConfig, setCompanyConfig] = useState(null);
  const [selectedQuoteTx, setSelectedQuoteTx] = useState(null);
  const [filterStatus, setFilterStatus] = useState('all');

  const todayStr = getEcuadorDateString();

  // Cargar configuración de empresa (solo bloquea si falta RUC o Razón Social; logo faltante solo avisa)
  useEffect(() => {
    if (!appId || !db) return;
    let active = true;
    async function loadCompanyConfig() {
      try {
        const snap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'));
        if (!active) return;
        setCompanyConfig(snap.exists() ? snap.data() : null);
      } catch (err) {
        console.error('Error cargando config empresa en cotizaciones:', err);
      }
    }
    loadCompanyConfig();
    return () => { active = false; };
  }, [appId, db]);

  const missingFiscalIdentity = companyConfig !== null && (!companyConfig?.ruc || !companyConfig?.razonSocial);
  const missingLogoOnly = companyConfig !== null && !missingFiscalIdentity && !companyConfig?.logoUrl;

  const [formData, setFormData] = useState({
    id: '',
    quoteNumber: '',
    date: todayStr,
    validUntil: getEcuadorDateString(new Date(Date.now() + 15 * 24 * 60 * 60 * 1000)),
    thirdPartyId: '',
    items: [],
    notes: '',
    status: 'borrador',
  });

  // Suscripción en vivo a cotizaciones
  useEffect(() => {
    if (!appId || !db) {
      setLoading(false);
      return;
    }
    const colRef = collection(db, 'artifacts', appId, 'public', 'data', 'finances_quotes');
    const unsub = onSnapshot(
      colRef,
      (snap) => {
        const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        data.sort((a, b) => {
          const da = new Date(a.updatedAt || a.date || 0).getTime();
          const dbTime = new Date(b.updatedAt || b.date || 0).getTime();
          return dbTime - da;
        });
        setQuotes(data);
        setLoading(false);
      },
      (err) => {
        console.error('Error cargando cotizaciones:', err);
        setLoading(false);
      }
    );
    return unsub;
  }, [appId, db]);

  const getNextQuoteNumber = () => {
    const maxExisting = quotes.reduce((max, q) => {
      const match = String(q.quoteNumber || '').match(/(\d+)$/);
      const n = match ? Number.parseInt(match[1], 10) : 0;
      return Number.isFinite(n) && n > max ? n : max;
    }, 0);
    return `COT-${String(maxExisting + 1).padStart(6, '0')}`;
  };

  // Clientes elegibles (excluye proveedores y empleados puros)
  const clientOptions = useMemo(
    () => (thirdParties || []).filter((tp) => tp.type !== 'proveedor' && tp.type !== 'empleado'),
    [thirdParties]
  );

  // Cálculo unificado del formulario (respeta tax_mode INCLUIDO sin doble IVA)
  const formSummary = useMemo(
    () => calculateQuoteSummary(formData.items, products),
    [formData.items, products]
  );

  // Validación informativa de stock de inventario (no bloquea cotizar)
  const stockCheck = useMemo(
    () => validateQuoteStockAvailability(formData.items, products),
    [formData.items, products]
  );

  const resetForm = () => {
    setFormData({
      id: '',
      quoteNumber: getNextQuoteNumber(),
      date: getEcuadorDateString(),
      validUntil: getEcuadorDateString(new Date(Date.now() + 15 * 24 * 60 * 60 * 1000)),
      thirdPartyId: '',
      items: [],
      notes: '',
      status: 'borrador',
    });
  };

  const handleOpenNew = () => {
    if (missingFiscalIdentity) {
      showToast('Configura primero la Razón Social y el RUC de tu empresa en Ajustes.', 'error');
      return;
    }
    resetForm();
    setIsModalOpen(true);
  };

  const handleOpenEdit = (quote) => {
    const hydratedItems = (quote.items || []).map((it) => hydrateQuoteItem(it, products));
    setFormData({
      id: quote.id || '',
      quoteNumber: quote.quoteNumber || '',
      date: quote.date || todayStr,
      validUntil: quote.validUntil || getEcuadorDateString(new Date(Date.now() + 15 * 24 * 60 * 60 * 1000)),
      thirdPartyId: quote.thirdPartyId || '',
      items: hydratedItems,
      notes: quote.notes || '',
      status: quote.status || 'borrador',
    });
    setIsModalOpen(true);
  };

  const handleDuplicate = (quote) => {
    const hydratedItems = (quote.items || []).map((it) => ({
      ...hydrateQuoteItem(it, products),
      lineId: crypto.randomUUID(),
    }));
    setFormData({
      id: '',
      quoteNumber: getNextQuoteNumber(),
      date: getEcuadorDateString(),
      validUntil: getEcuadorDateString(new Date(Date.now() + 15 * 24 * 60 * 60 * 1000)),
      thirdPartyId: quote.thirdPartyId || '',
      items: hydratedItems,
      notes: quote.notes || '',
      status: 'borrador',
    });
    setIsModalOpen(true);
    showToast(`Duplicando ${quote.quoteNumber}. Revisa y guarda la nueva cotización.`, 'info');
  };

  const handleAddItem = () => {
    setFormData((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          lineId: crypto.randomUUID(),
          productId: '',
          sku: '',
          name: '',
          invoiceDescription: '',
          price: 0,
          quantity: 1,
          tax_mode: 'EXCLUIDO',
          ivaCategory: 15,
          tarifa_iva: 0.15,
          discount_value: 0,
          discount_type: 'PORCENTAJE',
        },
      ],
    }));
  };

  const handleRemoveItem = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const handleSelectProduct = (index, prod) => {
    const built = buildQuoteItemFromProduct(prod, {
      quantity: formData.items[index]?.quantity || 1,
    });
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((it, idx) => (idx === index ? built : it)),
    }));
  };

  const handleClearProduct = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((it, idx) =>
        idx === index
          ? { ...it, productId: '', sku: '', name: '', invoiceDescription: '', price: 0 }
          : it
      ),
    }));
  };

  const handleItemFieldChange = (index, field, value) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((it, idx) => {
        if (idx !== index) return it;
        if (field === 'ivaCategory') {
          const rate = value === 'no_objeto' || value === 'exento' ? 0 : (Number(value) || 0) / 100;
          return { ...it, ivaCategory: value === 'no_objeto' || value === 'exento' ? value : Number(value), tarifa_iva: rate };
        }
        if (field === 'name') {
          return { ...it, name: value, invoiceDescription: value };
        }
        return { ...it, [field]: value };
      }),
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    if (!formData.thirdPartyId) {
      showToast('Selecciona un cliente para la cotización.', 'error');
      return;
    }
    if (formData.items.length === 0) {
      showToast('Agrega al menos un producto o servicio a la cotización.', 'error');
      return;
    }
    const invalidLine = formData.items.find((it) => !String(it.name || '').trim() || Number(it.quantity) <= 0);
    if (invalidLine) {
      showToast('Todas las líneas deben tener descripción y cantidad mayor a cero.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const docId = formData.id || `quote_${Date.now()}`;
      const summary = calculateQuoteSummary(formData.items, products);
      const finalQuote = sanitizeQuotePayload({
        id: docId,
        quoteNumber: formData.quoteNumber || getNextQuoteNumber(),
        date: formData.date || todayStr,
        validUntil: formData.validUntil || '',
        thirdPartyId: formData.thirdPartyId,
        items: summary.items,
        subtotalBruto: summary.subtotalBruto,
        descuentoValor: summary.descuentosTotal,
        subtotal: summary.subtotalNeto,
        ivaValor: summary.ivaValor,
        total: summary.total,
        notes: String(formData.notes || '').trim(),
        status: formData.status || 'borrador',
        updatedAt: new Date().toISOString(),
      });

      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_quotes', docId), finalQuote, { merge: true });
      showToast('Cotización guardada con éxito', 'success');
      setIsModalOpen(false);
    } catch (err) {
      console.error('Error guardando cotización:', err);
      showToast('Error al guardar la cotización', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickStatusChange = async (quote, nextStatus) => {
    try {
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_quotes', quote.id),
        { status: nextStatus, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      showToast(`Estado actualizado a "${nextStatus}"`, 'success');
    } catch (err) {
      console.error(err);
      showToast('No se pudo actualizar el estado', 'error');
    }
  };

  const handleDelete = async (id) => {
    if (await confirmAction('¿Seguro que deseas eliminar esta cotización?')) {
      try {
        await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_quotes', id));
        showToast('Cotización eliminada', 'success');
      } catch {
        showToast('Error al eliminar la cotización', 'error');
      }
    }
  };

  const handlePromote = async (quote, targetDocType = 'factura') => {
    try {
      const check = validateQuoteStockAvailability(quote.items || [], products);
      if (!check.ok) {
        const details = check.warnings
          .map((w) =>
            w.reason === 'inactive'
              ? `• ${w.name}: producto inactivo`
              : `• ${w.name}: solicitado ${w.requested}, disponible ${w.available}`
          )
          .join('\n');
        const proceed = await confirmAction(
          `Alerta de inventario al convertir ${quote.quoteNumber}:\n${details}\n\n¿Deseas continuar hacia el formulario de venta para revisar/ajustar antes de emitir?`
        );
        if (!proceed) return;
      }
      onPromoteToInvoice?.({ ...quote, sourceQuoteId: quote.id }, targetDocType);
    } catch (err) {
      console.error(err);
      showToast('Error al promover cotización', 'error');
    }
  };

  // Estadísticas comerciales
  const stats = useMemo(() => {
    let pending = 0;
    let invoiced = 0;
    let totalAmount = 0;
    for (const q of quotes) {
      const eff = resolveEffectiveQuoteStatus(q, todayStr);
      const calcTotal = calculateQuoteSummary(q.items || [], products).total || Number(q.total || 0);
      totalAmount += calcTotal;
      if (eff === 'facturado') invoiced += 1;
      else if (eff !== 'vencido' && eff !== 'rechazado') pending += 1;
    }
    const conversion = quotes.length > 0 ? Math.round((invoiced / quotes.length) * 100) : 0;
    return { total: quotes.length, pending, invoiced, conversion, totalAmount };
  }, [quotes, todayStr, products]);

  const filtered = useMemo(() => {
    const qLower = searchTerm.trim().toLowerCase();
    return quotes.filter((q) => {
      const effStatus = resolveEffectiveQuoteStatus(q, todayStr);
      const tp = thirdParties.find((t) => t.id === q.thirdPartyId);
      const tpName = q.thirdPartyId === 'consumidor_final' ? 'Consumidor Final' : (tp?.name || '');
      const tpRuc = q.thirdPartyId === 'consumidor_final' ? '9999999999999' : String(tp?.ruc || '');
      const matchesSearch =
        !qLower ||
        String(q.quoteNumber || '').toLowerCase().includes(qLower) ||
        tpName.toLowerCase().includes(qLower) ||
        tpRuc.includes(qLower);
      const matchesStatus = filterStatus === 'all' || effStatus === filterStatus;
      return matchesSearch && matchesStatus;
    });
  }, [quotes, thirdParties, searchTerm, filterStatus, todayStr]);

  const renderStatusPill = (status) => {
    const map = {
      facturado: { cls: 'bg-[#E8FEDF] text-[#004227] border-[#B3F4CB]', label: 'Facturado' },
      aprobado: { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Aprobado' },
      enviado: { cls: 'bg-sky-50 text-sky-700 border-sky-200', label: 'Enviado' },
      vencido: { cls: 'bg-red-50 text-red-700 border-red-200', label: 'Vencido' },
      rechazado: { cls: 'bg-gray-100 text-gray-600 border-gray-200', label: 'Rechazado' },
      borrador: { cls: 'bg-[#F7F9F8] text-[#4B5563] border-[#E3E3E3]', label: 'Borrador' },
    };
    const cfg = map[status] || map.borrador;
    return (
      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${cfg.cls}`}>
        {cfg.label}
      </span>
    );
  };

  return (
    <UiBox className="space-y-5">
      {/* Alertas de configuración fiscal */}
      {missingFiscalIdentity && (
        <div className="p-4 rounded-2xl border border-red-200 bg-red-50 text-red-800 flex items-start gap-3">
          <AlertCircle size={18} className="shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold">Configura los datos fiscales de tu empresa</p>
            <p className="mt-0.5 opacity-90">
              Para emitir cotizaciones y proformas debes registrar tu Razón Social y RUC en Ajustes → Configuración Fiscal.
            </p>
          </div>
        </div>
      )}

      {missingLogoOnly && (
        <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50/80 text-amber-900 flex items-center gap-2.5 text-xs">
          <AlertTriangle size={16} className="shrink-0 text-amber-600" />
          <span>
            <strong>Sugerencia:</strong> aún no has subido el logo corporativo de tu empresa. Puedes cotizar normalmente y agregarlo en Ajustes para personalizar tus proformas PDF.
          </span>
        </div>
      )}

      {/* KPIs Brevo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
          <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">Cotizaciones</div>
          <div className="text-2xl font-extrabold text-[#111827] mt-1 tabular-nums">{stats.total}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
          <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">Vigentes / En Gestión</div>
          <div className="text-2xl font-extrabold text-[#0B996F] mt-1 tabular-nums">{stats.pending}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
          <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">Convertidas a Venta</div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-extrabold text-[#004227] tabular-nums">{stats.invoiced}</span>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[#E8FEDF] text-[#004227]">
              {stats.conversion}%
            </span>
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
          <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">Volumen Cotizado</div>
          <div className="text-2xl font-extrabold text-[#111827] mt-1 font-mono tabular-nums">
            {fmtMoney(stats.totalAmount)}
          </div>
        </div>
      </div>

      {/* Barra de acciones, búsqueda y filtros */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleOpenNew}
          disabled={missingFiscalIdentity}
          className="h-10 px-4 rounded-xl bg-[#0B996F] hover:bg-[#02835c] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer border-none transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Plus size={15} />
          Nueva Cotización
        </button>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="flex items-center gap-2 px-3 h-10 rounded-xl bg-white border border-[#E3E3E3] focus-within:border-[#0B996F] w-full sm:w-72">
            <Search size={14} className="text-[#0B996F] shrink-0" />
            <input
              type="text"
              placeholder="Buscar por número, cliente o RUC..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full text-xs bg-transparent text-[#111827] placeholder:text-[#9CA3AF] outline-none border-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="text-[#9CA3AF] hover:text-[#111827] cursor-pointer bg-transparent border-none p-0.5"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <UiSelect
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            size="2"
            color="gray"
            className="cursor-pointer"
          >
            <option value="all">Todos los estados</option>
            <option value="borrador">Borrador</option>
            <option value="enviado">Enviado</option>
            <option value="aprobado">Aprobado</option>
            <option value="facturado">Facturado</option>
            <option value="vencido">Vencido</option>
          </UiSelect>
        </div>
      </div>

      {/* Tabla de Cotizaciones */}
      <div className="rounded-2xl border border-[#E3E3E3] bg-white overflow-hidden">
        {loading ? (
          <div className="flex justify-center items-center py-12">
            <Loader2 size={24} className="animate-spin text-[#0B996F]" />
          </div>
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <UiTable className="w-full text-left whitespace-nowrap">
              <UiTableHeader style={{ backgroundColor: '#F7F9F8', color: '#374151' }}>
                <UiTableRow>
                  <UiTableHead className="px-4 py-3 text-xs font-bold">Cotización</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold">Emisión / Validez</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold">Cliente</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold text-center">Ítems / Stock</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold text-right">Subtotal</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold text-right">IVA</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold text-right">Total</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold">Estado</UiTableHead>
                  <UiTableHead className="px-4 py-3 text-xs font-bold text-right">Acciones</UiTableHead>
                </UiTableRow>
              </UiTableHeader>
              <UiTableBody>
                {filtered.map((q) => {
                  const client =
                    q.thirdPartyId === 'consumidor_final'
                      ? { name: 'Consumidor Final', ruc: '9999999999999' }
                      : thirdParties.find((tp) => tp.id === q.thirdPartyId);
                  const effStatus = resolveEffectiveQuoteStatus(q, todayStr);
                  const quoteCalc = calculateQuoteSummary(q.items || [], products);
                  const quoteStock = validateQuoteStockAvailability(q.items || [], products);
                  const hasItems = (q.items || []).length > 0;
                  const displaySub = hasItems ? quoteCalc.subtotalNeto : Number(q.subtotal || 0);
                  const displayIva = hasItems ? quoteCalc.ivaValor : Number(q.ivaValor || 0);
                  const displayTotal = hasItems ? quoteCalc.total : Number(q.total || 0);

                  return (
                    <UiTableRow key={q.id} className="hover:bg-[#F7F9F8]/70 transition-colors">
                      <UiTableCell className="px-4 py-3">
                        <div className="font-mono text-xs font-bold text-[#111827]">{q.quoteNumber}</div>
                        {q.convertedDocumentNumber && (
                          <div className="text-[10px] text-[#004227] font-mono">
                            → {q.convertedDocumentNumber}
                          </div>
                        )}
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 text-xs text-[#4B5563]">
                        <div>{q.date}</div>
                        <div className={`text-[10px] ${effStatus === 'vencido' ? 'text-red-600 font-semibold' : 'text-[#9CA3AF]'}`}>
                          Válida: {q.validUntil || '-'}
                        </div>
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 max-w-[200px]">
                        <div className="text-xs font-semibold text-[#111827] truncate" title={client?.name}>
                          {client?.name || 'Cliente no asignado'}
                        </div>
                        {client?.ruc && (
                          <div className="text-[10px] font-mono text-[#6B7280]">{client.ruc}</div>
                        )}
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-xs font-bold text-[#111827]">{q.items?.length || 0}</span>
                          {!quoteStock.ok && effStatus !== 'facturado' && (
                            <span
                              title={quoteStock.warnings.map((w) => `${w.name}: req ${w.requested} / disp ${w.available}`).join('\n')}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800"
                            >
                              <AlertTriangle size={10} /> Stock
                            </span>
                          )}
                        </div>
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 text-right font-mono text-xs text-[#4B5563]">
                        {fmtMoney(displaySub)}
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 text-right font-mono text-xs text-[#4B5563]">
                        {fmtMoney(displayIva)}
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 text-right font-mono text-xs font-extrabold text-[#004227]">
                        {fmtMoney(displayTotal)}
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3">
                        {effStatus === 'facturado' ? (
                          renderStatusPill('facturado')
                        ) : (
                          <div className="flex items-center gap-1.5">
                            {renderStatusPill(effStatus)}
                            <select
                              aria-label="Cambiar estado"
                              value={q.status || 'borrador'}
                              onChange={(e) => handleQuickStatusChange(q, e.target.value)}
                              className="text-[10px] border border-[#E3E3E3] rounded-md px-1 py-0.5 bg-white text-[#4B5563] cursor-pointer"
                            >
                              <option value="borrador">Borrador</option>
                              <option value="enviado">Enviado</option>
                              <option value="aprobado">Aprobado</option>
                              <option value="rechazado">Rechazado</option>
                            </select>
                          </div>
                        )}
                      </UiTableCell>
                      <UiTableCell className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {effStatus !== 'facturado' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handlePromote(q, 'factura')}
                                className="h-8 px-2.5 rounded-lg bg-[#0B996F] hover:bg-[#02835c] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer border-none transition-colors"
                                title="Convertir a Factura Electrónica SRI"
                              >
                                <ShoppingBag size={12} />
                                Facturar
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePromote(q, 'nota_venta')}
                                className="h-8 px-2 rounded-lg border border-[#B3F4CB] bg-[#E8FEDF] hover:bg-[#D5F9C7] text-[#004227] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                title="Convertir a Nota de Venta"
                              >
                                <Receipt size={12} />
                                NV
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedQuoteTx(prepareQuoteForRidePreview(q, products))}
                            className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] hover:text-[#004227] text-[#374151] inline-flex items-center justify-center cursor-pointer transition-colors"
                            title="Ver Proforma / Imprimir RIDE"
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicate(q)}
                            className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] hover:text-[#004227] text-[#374151] inline-flex items-center justify-center cursor-pointer transition-colors"
                            title="Duplicar Cotización"
                          >
                            <Copy size={13} />
                          </button>
                          {effStatus !== 'facturado' && (
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(q)}
                              className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] hover:text-[#004227] text-[#374151] inline-flex items-center justify-center cursor-pointer transition-colors"
                              title="Editar Cotización"
                            >
                              <Edit2 size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDelete(q.id)}
                            className="w-8 h-8 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-600 inline-flex items-center justify-center cursor-pointer transition-colors"
                            title="Eliminar Cotización"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </UiTableCell>
                    </UiTableRow>
                  );
                })}
                {filtered.length === 0 && (
                  <UiTableRow>
                    <UiTableCell colSpan="9" className="px-6 py-12 text-center text-xs text-[#6B7280]">
                      No se encontraron cotizaciones registradas.
                    </UiTableCell>
                  </UiTableRow>
                )}
              </UiTableBody>
            </UiTable>
          </div>
        )}
      </div>

      {/* MODAL CREAR / EDITAR COTIZACIÓN (Estilo Brevo limpio) */}
      {isModalOpen &&
        createThemedPortal(
          <div className="erp-dialog-overlay fixed inset-0 z-[300] bg-black/60 flex items-center justify-center p-3 sm:p-4">
            <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white border border-[#E3E3E3] shadow-2xl flex flex-col overflow-hidden">
              {/* Header */}
              <div className="px-6 py-4 border-b border-[#E3E3E3] bg-[#F7F9F8] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] flex items-center justify-center">
                    <FileText size={18} />
                  </div>
                  <div>
                    <UiHeading as="h2" size="3" weight="bold" color="gray" highContrast>
                      {formData.id ? `Editar Cotización ${formData.quoteNumber}` : 'Nueva Cotización / Proforma'}
                    </UiHeading>
                    <p className="text-[11px] text-[#6B7280]">
                      Los precios con IVA incluido desglosan automáticamente la base sin volver a sumar IVA.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="w-9 h-9 rounded-xl border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] flex items-center justify-center cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
                {/* Datos generales */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                      Número
                    </UiLabel>
                    <UiInput type="text" readOnly value={formData.quoteNumber} size="2" color="gray" className="w-full font-mono opacity-80" />
                  </div>
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                      Fecha Emisión *
                    </UiLabel>
                    <UiInput
                      type="date"
                      required
                      value={formData.date}
                      onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                      size="2"
                      color="gray"
                      className="w-full"
                    />
                  </div>
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                      Válida Hasta *
                    </UiLabel>
                    <UiInput
                      type="date"
                      required
                      value={formData.validUntil}
                      onChange={(e) => setFormData({ ...formData, validUntil: e.target.value })}
                      size="2"
                      color="gray"
                      className="w-full"
                    />
                  </div>
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                      Estado
                    </UiLabel>
                    <UiSelect
                      value={formData.status}
                      onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                      size="2"
                      color="gray"
                      className="w-full cursor-pointer"
                    >
                      <option value="borrador">Borrador</option>
                      <option value="enviado">Enviado</option>
                      <option value="aprobado">Aprobado</option>
                      <option value="rechazado">Rechazado</option>
                    </UiSelect>
                  </div>

                  <div className="sm:col-span-2 lg:col-span-4">
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                      Cliente *
                    </UiLabel>
                    <UiSelect
                      required
                      value={formData.thirdPartyId}
                      onChange={(e) => setFormData({ ...formData, thirdPartyId: e.target.value })}
                      size="2"
                      color="gray"
                      className="w-full"
                    >
                      <option value="" disabled>
                        Selecciona un cliente...
                      </option>
                      <option value="consumidor_final">Consumidor Final (9999999999999)</option>
                      {clientOptions.map((tp) => (
                        <option key={tp.id} value={tp.id}>
                          {tp.name} — {tp.ruc || 'Sin RUC'}
                        </option>
                      ))}
                    </UiSelect>
                  </div>
                </div>

                {/* Aviso no bloqueante de inventario */}
                {!stockCheck.ok && (
                  <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-start gap-2">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
                    <div>
                      <span className="font-bold">Disponibilidad de inventario:</span> algunos productos superan el stock actual (la cotización no descuenta inventario, pero deberás reponer existencias antes de facturar).
                    </div>
                  </div>
                )}

                {/* Detalle de Productos / Servicios */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-[#E3E3E3]">
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#374151]">
                        Detalle de Productos y Servicios ({formData.items.length})
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="h-8 px-3 rounded-lg bg-[#E8FEDF] hover:bg-[#D5F9C7] text-[#004227] border border-[#B3F4CB] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus size={13} />
                      Agregar Ítem
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {formData.items.map((item, index) => {
                      const calcLine = formSummary.items[index] || {};
                      const isIncluded = String(item.tax_mode || '').toUpperCase() === 'INCLUIDO';
                      const lineTotal = Number(calcLine.total_linea ?? 0);
                      const lineBase = Number(calcLine.subtotal_neto_linea_final ?? calcLine.subtotal_neto_linea ?? 0);
                      const lineIva = Number(calcLine.iva_linea ?? 0);

                      return (
                        <div
                          key={item.lineId || index}
                          className="p-3 rounded-xl bg-[#F7F9F8] border border-[#E3E3E3] space-y-2.5"
                        >
                          {/* Fila 1: Buscador de producto + Descripción libre si no eligió producto + Eliminar */}
                          <div className="flex items-start gap-2">
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <QuoteProductPicker
                                item={item}
                                products={products}
                                onSelectProduct={(prod) => handleSelectProduct(index, prod)}
                                onClearProduct={() => handleClearProduct(index)}
                              />
                              {!item.productId && (
                                <input
                                  type="text"
                                  value={item.name}
                                  onChange={(e) => handleItemFieldChange(index, 'name', e.target.value)}
                                  placeholder="O escribe una descripción personalizada / servicio..."
                                  className="w-full h-8 px-2.5 rounded-lg bg-white border border-[#E3E3E3] focus:border-[#0B996F] text-xs text-[#111827] outline-none"
                                />
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleRemoveItem(index)}
                              className="w-9 h-9 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 flex items-center justify-center shrink-0 cursor-pointer"
                              title="Quitar línea"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>

                          {/* Fila 2: Cantidad, Precio, Régimen IVA, Tarifa IVA, Descuento, Total línea */}
                          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
                            <div className="sm:col-span-2">
                              <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">Cant.</label>
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                required
                                value={item.quantity}
                                onChange={(e) => handleItemFieldChange(index, 'quantity', e.target.value)}
                                className="w-full h-9 px-2.5 rounded-lg bg-white border border-[#E3E3E3] text-xs font-mono font-semibold text-[#111827]"
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">
                                {isIncluded ? 'PVP (IVA Inc.)' : 'Precio Base'}
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                required
                                value={item.price}
                                onChange={(e) => handleItemFieldChange(index, 'price', e.target.value)}
                                className="w-full h-9 px-2.5 rounded-lg bg-white border border-[#E3E3E3] text-xs font-mono font-semibold text-[#111827]"
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">Régimen Precio</label>
                              <button
                                type="button"
                                onClick={() =>
                                  handleItemFieldChange(index, 'tax_mode', isIncluded ? 'EXCLUIDO' : 'INCLUIDO')
                                }
                                className={`w-full h-9 px-2 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                                  isIncluded
                                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                                    : 'bg-white border-[#E3E3E3] text-[#374151] hover:border-[#0B996F]'
                                }`}
                                title="Alterna si el precio digitado ya incluye IVA o es precio base sin IVA"
                              >
                                {isIncluded ? 'IVA Incluido' : '+ Más IVA'}
                              </button>
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">Tarifa IVA</label>
                              <select
                                value={item.ivaCategory ?? 15}
                                onChange={(e) => handleItemFieldChange(index, 'ivaCategory', e.target.value)}
                                className="w-full h-9 px-2 rounded-lg bg-white border border-[#E3E3E3] text-xs font-semibold text-[#111827] cursor-pointer"
                              >
                                <option value={15}>IVA 15%</option>
                                <option value={5}>IVA 5%</option>
                                <option value={0}>IVA 0%</option>
                                <option value="no_objeto">No objeto</option>
                                <option value="exento">Exento</option>
                              </select>
                            </div>

                            <div className="sm:col-span-2">
                              <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">Desc. (%)</label>
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.5"
                                value={item.discount_value || ''}
                                onChange={(e) => {
                                  handleItemFieldChange(index, 'discount_type', 'PORCENTAJE');
                                  handleItemFieldChange(index, 'discount_value', e.target.value);
                                }}
                                placeholder="0"
                                className="w-full h-9 px-2.5 rounded-lg bg-white border border-[#E3E3E3] text-xs font-mono text-[#111827]"
                              />
                            </div>

                            <div className="col-span-2 text-right">
                              <div className="text-[10px] text-[#6B7280] font-mono">
                                Base {fmtMoney(lineBase)} · IVA {fmtMoney(lineIva)}
                              </div>
                              <div className="text-sm font-extrabold font-mono text-[#004227] mt-0.5">
                                {fmtMoney(lineTotal)}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {formData.items.length === 0 && (
                      <div className="py-8 rounded-xl border border-dashed border-[#D1D5DB] text-center text-xs text-[#6B7280]">
                        No has agregado ningún ítem. Haz clic en <strong>Agregar Ítem</strong> para buscar productos o servicios del inventario.
                      </div>
                    )}
                  </div>
                </div>

                {/* Condiciones comerciales / Observaciones */}
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                    Observaciones / Condiciones Comerciales
                  </UiLabel>
                  <UiTextarea
                    rows={2}
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    placeholder="Ej: Precios válidos por 15 días. Forma de pago: 50% anticipo, 50% contra entrega."
                    className="w-full resize-none"
                  />
                </div>

                {/* Resumen de Totales desglosado (Estilo Brevo) */}
                <div className="p-4 rounded-2xl bg-[#F7F9F8] border border-[#E3E3E3] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-1 text-xs">
                    <div>
                      <span className="text-[#6B7280] block text-[10px] uppercase font-semibold">Base 15%</span>
                      <span className="font-mono font-bold text-[#111827]">{fmtMoney(formSummary.ivaBreakdown.base15)}</span>
                    </div>
                    {formSummary.ivaBreakdown.base5 > 0 && (
                      <div>
                        <span className="text-[#6B7280] block text-[10px] uppercase font-semibold">Base 5%</span>
                        <span className="font-mono font-bold text-[#111827]">{fmtMoney(formSummary.ivaBreakdown.base5)}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-[#6B7280] block text-[10px] uppercase font-semibold">Base 0%</span>
                      <span className="font-mono font-bold text-[#111827]">{fmtMoney(formSummary.ivaBreakdown.base0)}</span>
                    </div>
                    {formSummary.descuentosTotal > 0 && (
                      <div>
                        <span className="text-red-600 block text-[10px] uppercase font-semibold">Descuentos</span>
                        <span className="font-mono font-bold text-red-600">-{fmtMoney(formSummary.descuentosTotal)}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-[#6B7280] block text-[10px] uppercase font-semibold">IVA Total</span>
                      <span className="font-mono font-bold text-[#111827]">{fmtMoney(formSummary.ivaValor)}</span>
                    </div>
                  </div>

                  <div className="sm:text-right border-t sm:border-t-0 pt-3 sm:pt-0 border-[#E3E3E3]">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] block">
                      Total Cotización
                    </span>
                    <span className="text-2xl font-extrabold font-mono text-[#004227] tabular-nums">
                      {fmtMoney(formSummary.total)}
                    </span>
                  </div>
                </div>

                {/* Footer acciones */}
                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E3E3E3]">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    disabled={isSaving}
                    className="h-10 px-4 rounded-xl border border-[#E3E3E3] bg-white hover:bg-[#F7F9F8] text-xs font-bold text-[#374151] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="h-10 px-5 rounded-xl bg-[#0B996F] hover:bg-[#02835c] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer border-none transition-colors disabled:opacity-50"
                  >
                    {isSaving ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Guardando...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={15} />
                        Guardar Cotización
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

      {selectedQuoteTx && (
        <RidePreviewModal
          tx={selectedQuoteTx}
          onClose={() => setSelectedQuoteTx(null)}
          thirdParties={thirdParties}
          db={db}
          appId={appId}
        />
      )}
    </UiBox>
  );
}
