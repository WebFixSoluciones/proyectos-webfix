import FiscalDocuments from './FiscalDocuments';
import { downloadFiscalXml, sriDocumentLinks } from '../../services/sriAuthorization';
import { mergeThemeProps } from '../ui/themeProps';
import { UiBox, UiHeading, UiText, UiLabel } from '../ui/layout';
import { UiButton, UiModalCloseButton, UiInput, UiSelect, UiTable, UiTableHeader, UiTableRow, UiTableHead, UiTableBody, UiTableCell, UiTextarea } from '../ui/controls';
import { UiIconBadge } from '../ui/UiIconBadge';
import { cancelInternalSale } from '../../services/cancelSale';
import { reserveSriEmission, saveSriResult } from '../../services/sriEmission';
import { consultarAutorizacionSRI, reintentarDocumentoSRI } from '../../services/sriService';
import { productRepository } from '../../modules/inventory/repositories/ProductRepository';
import { normalizeProduct, appendInvoiceLine } from '../../services/productModel';
import { registerInventoryOperations, CENTRAL_BRANCH } from '../../services/inventoryLedger';
import { invoiceDescription } from '../../services/invoiceLine';
import { settlePayments } from '../../services/paymentModel';
import { useState, useEffect, useRef } from 'react';
import { createThemedPortal as createPortal } from '../ui/themePortal';
import { 
  X, Calculator, FileText, CheckCircle2, AlertTriangle, Sparkles, 
  Terminal, ShieldAlert, Download, Plus, Trash2, RefreshCw, ArrowLeft, ArrowRight, 
  User, DollarSign, CreditCard, Layers, Search, Tag, Percent, ChevronDown, ShoppingCart,
  Package, Printer, Mail, Send, Check, Clock, Copy, FileDown, MessageCircle, Edit2
} from 'lucide-react';
import { doc, getDoc, setDoc, collection, query, where, getDocs, runTransaction } from '../../services/financeStore.js';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { validarIdentificacion, generarFacturaXML, simularTransmisionSRI, consultarRucSri, generarRetencionXML, generarNotaCreditoXML, generarNotaDebitoXML, generarLiquidacionXML, generarGuiaRemisionXML, getEcuadorDateString, getEcuadorTimeString, resolveContribuyenteRimpe } from '../../services/sriService';
import { firmarComprobanteXML } from '../../services/xadesSigner';
import { registerTransactionInventory } from '../../services/inventoryLedger';
import { validateCartStock, taxRateFor, isSellable } from '../../services/productModel';
import { calculateTransactionTotals, isDiscountScheduleActive, doesPromotionMatchProduct } from '../../services/discountCalcService';
import { sincronizarVenta, sincronizarCompra } from '../../services/integracionFinanzasService';
import { getCuentas } from '../../services/bancosService';
import RidePreviewModal from './RidePreviewModal';
import CreditSetupModal from './CreditSetupModal';
import SaleValidationDialog from './SaleValidationDialog';
import { getAdministrativeSaleIssues } from '../../services/saleValidation';
import { notifyAuthorizedInvoice } from '../../services/invoiceNotification';
import SriPreflightGuard from '../../modules/sri/ui/SriPreflightGuard';
import { ensureDispatchForSale } from '../../modules/warehouse/infrastructure/DispatchRepository';
import { hasPhysicalSaleItems } from '../../modules/warehouse/domain/dispatchModel';
import { useAuth } from '../../contexts/AuthContext';
import { getUserAssignedEmissionPoint, verifySupervisorPin } from '../../modules/rbac/application/rbacService';
import {
  normalizeEmissionPoints,
  normalizeEstablishments,
  resolveEmitterForEmission
} from '../../modules/sri/domain/emissionPoints';

const SRI_RENTA_CODES = [
  { code: '312', label: '312 - Transferencia de tecnología / asistencia técnica (10%)', rate: 10 },
  { code: '343', label: '343 - Servicios profesionales (10%)', rate: 10 },
  { code: '344', label: '344 - Servicios predominio mano de obra (2.75%)', rate: 2.75 },
  { code: '312A', label: '312A - Adquisición de bienes muebles (1.75%)', rate: 1.75 },
  { code: '332', label: '332 - Arrendamiento de inmuebles (8%)', rate: 8 },
  { code: '303', label: '303 - Honorarios y comisiones (10%)', rate: 10 },
  { code: '3440', label: '3440 - Rimpe Emprendedor (1%)', rate: 1 }
];

const SRI_IVA_CODES = [
  { code: '1', label: '1 - Retención de IVA 30% (Bienes)', rate: 30 },
  { code: '2', label: '2 - Retención de IVA 70% (Servicios)', rate: 70 },
  { code: '3', label: '3 - Retención de IVA 100% (Honorarios/Arrendamiento)', rate: 100 },
  { code: '7', label: '7 - Retención de IVA 10% (Entre Agentes - Bienes)', rate: 10 },
  { code: '8', label: '8 - Retención de IVA 20% (Entre Agentes - Servicios)', rate: 20 }
];

function sanitizeFirestoreData(obj) {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) {
    return obj.map(sanitizeFirestoreData);
  }
  if (typeof obj === 'object') {
    const clean = {};
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        const val = obj[key];
        if (val === undefined) {
          clean[key] = '';
        } else {
          clean[key] = sanitizeFirestoreData(val);
        }
      }
    }
    return clean;
  }
  return obj;
}

export default function TransactionForm({ tx, onClose, thirdParties, products = [], discounts = [], promotions = [], showToast, db, storage, appId, isInline = false, onSaved, usuario = null, tenantUsers = [] }) {
  const { userProfile: authUserProfile } = useAuth();
  const [sriConfig, setSriConfig] = useState({
    ruc: '',
    razonSocial: '',
    nombreComercial: '',
    direccionMatriz: '',
    ambiente: '1', // 1: Pruebas, 2: Producción
    establecimiento: '001',
    puntoEmision: '001',
    secuencialFactura: 1,
    secuencialRetencion: 1,
    secuencialNotaCredito: 1,
    secuencialLiquidacion: 1,
    secuencialGuiaRemision: 1,
    secuencialNotaVenta: 1,
    certificadoCargado: false,
    certificadoNombre: '',
    obligadoContabilidad: true,
    regimenRimpe: 'rimpe_emprendedor',
    agenteRetencion: false,
    resolucionAgente: ''
  });
  const operationRef = useRef(false);
  const stableIdRef = useRef(tx?.id || crypto.randomUUID());
  const [isSaving, setIsSaving] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);
  const [printTx, setPrintTx] = useState(null);
  const [printFormat, setPrintFormat] = useState('ride');
  const [autoPrintDirect, setAutoPrintDirect] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  const [emailDeliveryResult, setEmailDeliveryResult] = useState(null);
  const [customClientEmail, setCustomClientEmail] = useState('');
  const [hasCopiedClave, setHasCopiedClave] = useState(false);
  const [hasCopiedUrl, setHasCopiedUrl] = useState(false);
  const [hasSelectedDocType, setHasSelectedDocType] = useState(() => Boolean(tx?.documentType || tx?.claveAcceso));
  
  const [dbCategories, setDbCategories] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);

  useEffect(() => {
    async function fetchDbCategories() {
      try {
        const snap = await getDocs(collection(db, 'artifacts', appId, 'public', 'data', 'inventory_categories'));
        setDbCategories(snap.docs.map(doc => doc.data()));
      } catch (err) {
        console.error("Error fetching categories in TransactionForm:", err);
      }
    }
    async function fetchBankAccounts() {
      try {
        const list = await getCuentas(db, { estado: 'activo' });
        setBankAccounts(list || []);
      } catch (err) {
        console.error("Error fetching bank accounts in TransactionForm:", err);
      }
    }
    if (db && appId) {
      fetchDbCategories();
      fetchBankAccounts();
    }
  }, [db, appId]);
  
  const [formData, setFormData] = useState({
    id: '',
    type: 'ingreso',
    date: getEcuadorDateString(),
    documentType: 'factura',
    documentNumber: '',
    thirdPartyId: '',
    category: 'ventas', 
    currency: 'USD',
    baseImponible: 0,
    ivaPorcentaje: 15,
    ivaValor: 0,
    retencionFuente: 0,
    retencionIva: 0,
    total: 0,
    paymentMethod: 'efectivo', // Default POS standard
    paymentStatus: 'pendiente',
    sriStatus: 'pendiente',
    xmlUrl: '',
    pdfUrl: '',
    xmlPath: '',
    pdfPath: '',
    secuencial: '1',
    claveAcceso: '',
    items: [], // Filas de productos desglosadas
    retenciones: [],
    codDocModificado: '01',
    numDocModificado: '',
    fechaEmisionDocSustento: getEcuadorDateString(),
    motivo: 'Devolución de mercadería',
    referencia: '',
    description: '',
    // Campos específicos de Guía de Remisión (06)
    placa: '',
    dirPartida: '',
    dirDestino: '',
    motivoTraslado: 'Venta',
    ruta: '',
    fechaIniTransporte: getEcuadorDateString(),
    fechaFinTransporte: getEcuadorDateString(),
    rucTransportista: '',
    razonSocialTransportista: '',
    tipoIdentificacionTransportista: '04',
    codDocSustento: '01',
    numDocSustento: ''
  });

  const [payments, setPayments] = useState({
    efectivo: 0,
    transferencia: 0,
    tarjeta: 0,
    cruce_cuentas: 0,
    efectivoCajaId: '',
    transferenciaRef: '',
    transferenciaBankId: '',
    tarjetaRef: '',
    tarjetaBankId: '',
    cruceRef: ''
  });

  const [activePayments, setActivePayments] = useState({
    efectivo: false,
    transferencia: false,
    tarjeta: false,
    cruce_cuentas: false
  });

  const [isUploading, setIsUploading] = useState(false);
  const [isEmitting, setIsEmitting] = useState(false);
  const [sriLogs, setSriLogs] = useState([]);
  
  // Local states for Mini POS and Client Credit Limits
  const [productSearchTerm, setProductSearchTerm] = useState('');
  const [clientDebt, setClientDebt] = useState(0);
  // eslint-disable-next-line no-unused-vars
  const [loadingDebt, setLoadingDebt] = useState(false);
  const [creditDueDate, setCreditDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return getEcuadorDateString(d);
  });
  const [creditObservations, setCreditObservations] = useState('');
  const [isCreditModalOpen, setIsCreditModalOpen] = useState(false);
  const [isCreditSetupOpen, setIsCreditSetupOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState('cliente'); // 'cliente' | 'carrito' | 'pago'
  const [showAdditionalData, setShowAdditionalData] = useState(() => Boolean(tx?.referencia || tx?.description));

  // MiniPOS Discount
  // eslint-disable-next-line no-unused-vars
  const [generalDiscountType, setGeneralDiscountType] = useState('percent'); // 'percent' | 'fixed'
  // eslint-disable-next-line no-unused-vars
  const [generalDiscountValue, setGeneralDiscountValue] = useState(0);

  // Unified Discounts & Promotions state
  const [selectedGeneralDiscount, setSelectedGeneralDiscount] = useState(tx?.generalDiscount || null);
  const loadedTxIdRef = useRef(null);
  const [selectedLineItemForDiscount, setSelectedLineItemForDiscount] = useState(null);
  const [authDialog, setAuthDialog] = useState(null);
  const [supervisorPassword, setSupervisorPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [manualLineDiscType, setManualLineDiscType] = useState('PORCENTAJE'); // 'PORCENTAJE' | 'MONTO_FIJO'
  const [manualLineDiscValue, setManualLineDiscValue] = useState('');

  const getActiveDiscounts = (alcance) => {
    return (discounts || []).filter(d => {
      const matchAlcance = (alcance === 'VENTA')
        ? (d.alcance === 'VENTA' || d.alcance === 'GLOBAL')
        : (d.alcance === alcance);
      return matchAlcance && isDiscountScheduleActive(d);
    });
  };

  const getAvailableDiscountsForLineItem = (item) => {
    const prod = products.find(p => p.id === item.productId);

    const activeProductDiscounts = (discounts || []).filter(d => {
      return (d.alcance === 'PRODUCTO' || !d.alcance) && isDiscountScheduleActive(d);
    });

    const activeLinePromotions = (promotions || []).filter(p =>
      doesPromotionMatchProduct(p, prod, item)
    );

    const mappedPromos = activeLinePromotions.map(promo => {
      const disc = discounts.find(d => d.id === promo.id_descuento);
      if (!disc) return null;
      return {
        ...disc,
        id: disc.id,
        promotionId: promo.id,
        nombre: `Promo: ${promo.nombre} (${disc.nombre})`,
        tipo_valor: disc.tipo_valor,
        valor: disc.valor,
        requiere_autorizacion: disc.requiere_autorizacion
      };
    }).filter(Boolean);

    return [...activeProductDiscounts, ...mappedPromos];
  };

  const [confirmDialog, setConfirmDialog] = useState(null);
  const [validationIssues, setValidationIssues] = useState([]);
  // eslint-disable-next-line no-unused-vars
  const fileInputRef = useRef(null);

  // States for Quick Contact Creation Modal (SRI)
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isQueryingSri, setIsQueryingSri] = useState(false);
  const [quickAddFormData, setQuickAddFormData] = useState({
    name: '',
    ruc: '',
    email: '',
    tipoIdentificacion: 'ruc',
    direccion: '',
    ciudad: '',
    telefono: '',
    tipoContribuyente: 'general'
  });

  // Client search by indicio/letters
  const [clientSearchTerm, setClientSearchTerm] = useState('');

  // Advanced product search popup
  const [isAdvancedSearchOpen, setIsAdvancedSearchOpen] = useState(false);
  const [advSearchTerm, setAdvSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');

  // Quick product creation modal
  const [isQuickAddProductOpen, setIsQuickAddProductOpen] = useState(false);
  const [quickAddProductFormData, setQuickAddProductFormData] = useState({
    name: '',
    sku: '',
    codigoBarras: '',
    price: '',
    baseCost: '',
    ivaCategory: 15,
    stock: ''
  });

  const queryQuickAddSRI = async () => {
    const cleanInputRuc = String(quickAddFormData.ruc || '').replace(/\s+/g, '').trim();
    if (!cleanInputRuc) {
      showToast('Por favor, ingresa un número de RUC o Cédula', 'error');
      return;
    }
    setIsQueryingSri(true);
    try {
      const result = await consultarRucSri(cleanInputRuc);
      setQuickAddFormData(prev => ({
        ...prev,
        ruc: result.ruc || cleanInputRuc,
        name: result.name || prev.name,
        tipoIdentificacion: result.tipoIdentificacion || (cleanInputRuc.length === 10 ? 'cedula' : 'ruc'),
        direccion: result.direccion || prev.direccion,
        ciudad: result.ciudad || '',
        telefono: result.telefono || prev.telefono,
        email: result.email || prev.email,
        tipoContribuyente: result.tipoContribuyente || 'general'
      }));
      showToast('Datos fiscales cargados exitosamente desde el SRI', 'success');
    } catch (e) {
      console.error("Error al consultar RUC en TransactionForm:", e);
      showToast(e.message || 'Error al consultar datos en el SRI', 'error');
    } finally {
      setIsQueryingSri(false);
    }
  };

  const handleQuickAddSave = async (e) => {
    e.preventDefault();
    const cleanRuc = String(quickAddFormData.ruc || '').replace(/\s+/g, '').trim();
    if (!quickAddFormData.name || !cleanRuc) {
      showToast('Nombre y RUC/Identificación son obligatorios', 'error');
      return;
    }
    const isDuplicate = (thirdParties || []).some(tp => tp.ruc && String(tp.ruc).replace(/\s+/g, '').trim() === cleanRuc);
    if (isDuplicate) {
      showToast('Ya existe un contacto con este RUC/Identificación', 'error');
      return;
    }
    try {
      const docId = `tp_${new Date().getTime()}`;
      const relationType = formData.type === 'ingreso' ? 'cliente' : 'proveedor';
      const cleanTipo = cleanRuc.length === 10 ? 'cedula' : (cleanRuc.length === 13 ? 'ruc' : (quickAddFormData.tipoIdentificacion || 'ruc'));
      const contactPayload = sanitizeFirestoreData({
        id: docId,
        name: quickAddFormData.name.trim(),
        ruc: cleanRuc,
        email: quickAddFormData.email ? quickAddFormData.email.trim() : '',
        type: relationType,
        tipoIdentificacion: cleanTipo,
        direccion: quickAddFormData.direccion ? quickAddFormData.direccion.trim() : '',
        ciudad: quickAddFormData.ciudad ? quickAddFormData.ciudad.trim() : '',
        telefono: quickAddFormData.telefono ? quickAddFormData.telefono.trim() : '',
        tipoContribuyente: quickAddFormData.tipoContribuyente || 'general',
        isValidated: Boolean(quickAddFormData.sriVerified),
        validado: Boolean(quickAddFormData.sriVerified),
        updatedAt: new Date().toISOString()
      });
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', docId), contactPayload);
      showToast('Contacto guardado y seleccionado', 'success');
      setFormData(prev => ({
        ...prev,
        thirdPartyId: docId,
        thirdParty: { ...contactPayload, id: docId }
      }));
      setIsQuickAddOpen(false);
    } catch (err) {
      console.error(err);
      showToast('Error al guardar contacto', 'error');
    }
  };

  const handleQuickAddProductSave = async (e) => {
    e.preventDefault();
    if (!quickAddProductFormData.name || !quickAddProductFormData.price) {
      showToast('Nombre y Precio son obligatorios', 'error');
      return;
    }
    try {
      const saved = await productRepository.create({ type: 'STANDARD', name: quickAddProductFormData.name, sku: quickAddProductFormData.sku || 'PROD-' + crypto.randomUUID().slice(0,8), codigoBarras: quickAddProductFormData.codigoBarras || '', salePrice: Number(quickAddProductFormData.price), baseCost: Number(quickAddProductFormData.baseCost || 0), taxRate: Number(quickAddProductFormData.ivaCategory ?? 15), inventoryType: 'PHYSICAL' });
      const stock = Number(quickAddProductFormData.stock || 0);
      if (stock > 0) await registerInventoryOperations(db, appId, [{ productId: saved.id, branchId: CENTRAL_BRANCH, type: 'POSITIVE_ADJUSTMENT', referenceId: 'initial:' + saved.id, quantity: stock, unitCost: saved.baseCost }]);
      handleAddProductToCart(normalizeProduct({ ...saved, stock }));
      showToast('Producto creado y agregado al carrito', 'success');
      setIsQuickAddProductOpen(false);
    } catch (err) {
      console.error("Error creating product:", err);
      showToast('Error al guardar el producto', 'error');
    }
  };

  // Cargar configuraciones del Emisor SRI y transacciones previas
  useEffect(() => {
    if (!appId || !db) return;
    async function loadSriConfig() {
      try {
        const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config');
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const configData = snap.data();
          setSriConfig(configData);
          
          if (!tx || !tx.secuencial) {
            setFormData(prev => {
              if (prev.claveAcceso) return prev;
              // Si el RUC está inactivo y es un ingreso tipo factura, cambiar a nota_venta
              const activeDocType = (configData.rucActivo === false && !tx && prev.type === 'ingreso' && prev.documentType === 'factura')
                ? 'nota_venta'
                : prev.documentType;

              // Solo nota de venta (documento interno) maneja un secuencial orientativo local; los comprobantes SRI se asignan al emitir
              const nextSec = activeDocType === 'nota_venta' ? String(configData.secuencialNotaVenta || 1) : '';
              const assignedEp = getUserAssignedEmissionPoint(authUserProfile);
              const initEstab = prev.establecimiento || assignedEp?.estab || configData.establecimiento || '001';
              const initPto = prev.puntoEmision || assignedEp?.ptoEmi || configData.puntoEmision || '001';

              return {
                ...prev,
                documentType: activeDocType,
                secuencial: nextSec,
                establecimiento: String(initEstab).replace(/\D/g, '').padStart(3, '0').slice(-3),
                puntoEmision: String(initPto).replace(/\D/g, '').padStart(3, '0').slice(-3)
              };
            });
          }
        }
      } catch (err) {
        console.error("Error al cargar configuración SRI", err);
      }
    }
    loadSriConfig();
  }, [appId, db, tx]);

  useEffect(() => {
    if (tx && loadedTxIdRef.current !== (tx.id || tx.documentNumber || '__new__')) {
      loadedTxIdRef.current = tx.id || tx.documentNumber || '__new__';
      setFormData(prev => ({
        ...prev,
        items: [], // Valor por defecto
        ...tx
      }));

      // Inicializar desglose de pagos
      let breakdownEf;
      let breakdownTr;
      let breakdownTj;
      let breakdownCr;

      if (tx.paymentsBreakdown) {
        breakdownEf = tx.paymentsBreakdown.efectivo || 0;
        breakdownTr = tx.paymentsBreakdown.transferencia || 0;
        breakdownTj = tx.paymentsBreakdown.tarjeta || 0;
        breakdownCr = tx.paymentsBreakdown.cruce_cuentas || tx.paymentsBreakdown.credito || 0;

        // Hydrate the payment controls from the selected persisted document.
        setPayments({
          efectivo: breakdownEf,
          transferencia: breakdownTr,
          tarjeta: breakdownTj,
          cruce_cuentas: breakdownCr,
          transferenciaRef: tx.transferenciaRef || tx.paymentReferences?.transferenciaRef || '',
          transferenciaBankId: tx.transferenciaBankId || tx.cuentaBancariaId || '',
          tarjetaRef: tx.tarjetaRef || tx.paymentReferences?.tarjetaRef || '',
          cruceRef: tx.cruceRef || tx.paymentReferences?.cruceRef || ''
        });
      } else {
        const method = tx.paymentMethod || 'transferencia';
        breakdownEf = method === 'efectivo' ? tx.total || 0 : 0;
        breakdownTr = method === 'transferencia' ? tx.total || 0 : 0;
        breakdownTj = method === 'tarjeta' ? tx.total || 0 : 0;
        breakdownCr = method === 'cruce_cuentas' || method === 'credito' ? tx.total || 0 : 0;

        setPayments({
          efectivo: breakdownEf,
          transferencia: breakdownTr,
          tarjeta: breakdownTj,
          cruce_cuentas: breakdownCr,
          transferenciaRef: tx.transferenciaRef || tx.paymentReferences?.transferenciaRef || '',
          transferenciaBankId: tx.transferenciaBankId || tx.cuentaBancariaId || '',
          tarjetaRef: tx.tarjetaRef || tx.paymentReferences?.tarjetaRef || '',
          cruceRef: tx.cruceRef || tx.paymentReferences?.cruceRef || ''
        });
      }

      setActivePayments({
        efectivo: Number(breakdownEf) > 0 || tx.paymentMethod === 'efectivo',
        transferencia: Number(breakdownTr) > 0 || tx.paymentMethod === 'transferencia',
        tarjeta: Number(breakdownTj) > 0 || tx.paymentMethod === 'tarjeta',
        cruce_cuentas: Number(breakdownCr) > 0 || tx.paymentMethod === 'cruce_cuentas' || tx.paymentMethod === 'credito'
      });

      // Solo ir directo al paso 2 (resumen/detalle) si:
      // - El usuario explícitamente abrió para ver detalles (tx.viewDetails === true)
      // - O el comprobante ya está plenamente AUTORIZADO o ANULADO (estos no se editan en el paso 1)
      const isEmittedOrDetail = !tx.forceEdit && (
        tx.viewDetails === true ||
        tx.sriStatus === 'autorizado' || 
        tx.sriStatus === 'anulado'
      );

      if (isEmittedOrDetail) {
        setCurrentStep(2);
      } else {
        setCurrentStep(1);
      }
      if (tx.referencia || tx.description) {
        setShowAdditionalData(true);
      }


    }
  }, [tx]);

  // Cargar deuda del cliente de manera dinámica desde Firestore
  useEffect(() => {
    if (!formData.thirdPartyId || !db || !appId) {
      // Reset the displayed debt when no customer is selected.
      setClientDebt(0);
      return;
    }
    async function loadClientDebt() {
      setLoadingDebt(true);
      try {
        const txColRef = collection(db, 'artifacts', appId, 'public', 'data', 'finances_transactions');
        const q = query(txColRef, where('thirdPartyId', '==', formData.thirdPartyId));
        const snap = await getDocs(q);
        let debtSum = 0;
        snap.forEach(docSnap => {
          const t = docSnap.data();
          if (t.type === 'ingreso' && t.paymentStatus !== 'pagado') {
            const total = Number(t.total) || 0;
            const paid = Number(t.paidAmount) || 0;
            debtSum += (total - paid);
          }
        });
        setClientDebt(debtSum);
      } catch (err) {
        console.error("Error cargando deuda del cliente:", err);
      } finally {
        setLoadingDebt(false);
      }
    }
    loadClientDebt();
  }, [formData.thirdPartyId, db, appId]);

  // Cálculo automático del total y desglose de items/retenciones con Motor Unificado
  const normalizeCartItems = (items = []) => (items || []).map(item => {
    let disc = null;
    if (item.id_descuento_asociado) {
      disc = (discounts || []).find(d => d.id === item.id_descuento_asociado);
    }
    if (!disc && item.categoryId) {
      const cat = dbCategories.find(c => c.id === item.categoryId);
      if (cat && cat.id_descuento_asociado) {
        disc = (discounts || []).find(d => d.id === cat.id_descuento_asociado);
      }
    }
    let effectiveDisc;
    if (item.id_descuento_aplicado === 'manual') {
      effectiveDisc = {
        id: 'manual',
        manual: true,
        nombre: item.discount_type === 'SIN_IVA' ? 'Sin IVA' : 'Manual',
        tipo_valor: item.discount_type || 'PORCENTAJE',
        valor: Number(item.discount_value || 0),
        metodo: 'SIEMPRE',
        activo: true
      };
    } else if (item.id_descuento_aplicado) {
      effectiveDisc = (discounts || []).find(d => d.id === item.id_descuento_aplicado) || item.descuento_objeto || null;
    } else {
      effectiveDisc = disc;
    }
    return {
      ...item,
      price: Number(item.price) || 0,
      quantity: Number(item.quantity) || 1,
      tax_mode: item.tax_mode || 'EXCLUIDO',
      tarifa_iva: taxRateFor(item),
      id_descuento_aplicado: item.id_descuento_aplicado || '',
      id_promocion_aplicada: item.id_promocion_aplicada || '',
      discount_value: Number(item.discount_value) || Number(item.itemDiscount) || 0,
      discount_type: item.discount_type || 'PORCENTAJE',
      descuento_objeto: effectiveDisc
    };
  });

  useEffect(() => {
    if (formData.claveAcceso || ['autorizado', 'anulado'].includes(formData.sriStatus)) return;
    if (formData.documentType === 'retencion') {
      const rets = formData.retenciones || [];
      const sumRet = rets.reduce((sum, r) => sum + (parseFloat(r.valorRetenido) || 0), 0);
      const sumBase = rets.reduce((sum, r) => sum + (parseFloat(r.baseImponible) || 0), 0);
      // Keep the displayed retention totals consistent with the edited rows.
      setFormData(prev => {
        const next = { baseImponible: sumBase.toFixed(2), ivaValor: '0.00', total: sumRet.toFixed(2) };
        return prev.baseImponible === next.baseImponible && prev.ivaValor === next.ivaValor && prev.total === next.total ? prev : { ...prev, ...next };
      });
      return;
    }

    const hasItems = formData.items && formData.items.length > 0;
    
    if (hasItems) {
      const normalized = normalizeCartItems(formData.items);
      const totals = calculateTransactionTotals(normalized, selectedGeneralDiscount);
      
      const retFuente = Number(formData.retencionFuente) || 0;
      const retIva = Number(formData.retencionIva) || 0;
      const totalVal = totals.total - retFuente - retIva;

      setFormData(prev => {
        const next = { baseImponible: totals.baseImponible.toFixed(2), ivaValor: totals.ivaValor.toFixed(2), total: totalVal.toFixed(2) };
        return prev.baseImponible === next.baseImponible && prev.ivaValor === next.ivaValor && prev.total === next.total ? prev : { ...prev, ...next };
      });
    } else {
      // Flujo de cálculo manual
      const base = Number(formData.baseImponible) || 0;
      const ivaPerc = Number(formData.ivaPorcentaje) || 0;
      const ivaVal = Number((base * (ivaPerc / 100)).toFixed(2));
      
      const retFuente = Number(formData.retencionFuente) || 0;
      const retIva = Number(formData.retencionIva) || 0;
      
      const totalVal = base + ivaVal - retFuente - retIva;
      
      setFormData(prev => {
        const next = { ivaValor: ivaVal, total: totalVal.toFixed(2) };
        return String(prev.ivaValor) === String(next.ivaValor) && String(prev.total) === next.total ? prev : { ...prev, ...next };
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    formData.claveAcceso,
    formData.sriStatus,
    formData.baseImponible, 
    formData.ivaPorcentaje, 
    formData.retencionFuente, 
    formData.retencionIva, 
    formData.items,
    formData.retenciones,
    formData.documentType,
    selectedGeneralDiscount
  ]);

  const currentCartTotals = calculateTransactionTotals(normalizeCartItems(formData.items), selectedGeneralDiscount);
  const invoiceItems = () => currentCartTotals.items;

  // Métodos para el desglose de retenciones
  const handleAddRetencion = () => {
    setFormData(prev => ({
      ...prev,
      retenciones: [
        ...(prev.retenciones || []),
        { 
          codigo: '1', 
          codigoRetencion: '312', 
          baseImponible: 0, 
          porcentajeRetener: 10, 
          valorRetenido: 0, 
          codDocSustento: '01', 
          numDocSustento: '', 
          fechaEmisionDocSustento: getEcuadorDateString() 
        }
      ]
    }));
  };

  const handleRemoveRetencion = (index) => {
    setFormData(prev => ({
      ...prev,
      retenciones: (prev.retenciones || []).filter((_, i) => i !== index)
    }));
  };

  const handleRetencionChange = (index, field, value) => {
    const updatedRets = [...(formData.retenciones || [])];
    
    if (field === 'codigo') {
      const defaultCode = value === '1' ? '312' : '1';
      const list = value === '1' ? SRI_RENTA_CODES : SRI_IVA_CODES;
      const matched = list.find(c => c.code === defaultCode);
      updatedRets[index] = {
        ...updatedRets[index],
        codigo: value,
        codigoRetencion: defaultCode,
        porcentajeRetener: matched ? matched.rate : 0,
        valorRetenido: ((parseFloat(updatedRets[index].baseImponible) || 0) * (matched ? matched.rate : 0) / 100).toFixed(2)
      };
    } else if (field === 'codigoRetencion') {
      const list = updatedRets[index].codigo === '1' ? SRI_RENTA_CODES : SRI_IVA_CODES;
      const matched = list.find(c => c.code === value);
      updatedRets[index] = {
        ...updatedRets[index],
        codigoRetencion: value,
        porcentajeRetener: matched ? matched.rate : 0,
        valorRetenido: ((parseFloat(updatedRets[index].baseImponible) || 0) * (matched ? matched.rate : 0) / 100).toFixed(2)
      };
    } else if (field === 'baseImponible' || field === 'porcentajeRetener') {
      const base = field === 'baseImponible' ? parseFloat(value) || 0 : parseFloat(updatedRets[index].baseImponible) || 0;
      const rate = field === 'porcentajeRetener' ? parseFloat(value) || 0 : parseFloat(updatedRets[index].porcentajeRetener) || 0;
      updatedRets[index] = {
        ...updatedRets[index],
        [field]: value,
        valorRetenido: (base * rate / 100).toFixed(2)
      };
    } else {
      updatedRets[index] = {
        ...updatedRets[index],
        [field]: value
      };
    }

    setFormData(prev => ({ ...prev, retenciones: updatedRets }));
  };

  // Métodos para el desglose de productos
  // eslint-disable-next-line no-unused-vars
  const handleAddItem = () => {
    setFormData(prev => ({
      ...prev,
      items: [
        ...(prev.items || []),
        { 
          lineId: crypto.randomUUID(),
          productId: '', 
          name: '', 
          price: 0, 
          quantity: 1, 
          ivaCategory: 15, 
          tax_mode: 'EXCLUIDO',
          tarifa_iva: 0.15,
          id_descuento_aplicado: '',
          id_promocion_aplicada: '',
          discount_value: 0,
          discount_type: 'PORCENTAJE',
          itemDiscount: 0 
        }
      ]
    }));
  };

  const handleRemoveItem = (index) => {
    setFormData(prev => ({
      ...prev,
      items: (prev.items || []).filter((_, i) => i !== index)
    }));
  };

  const handleClearItems = () => {
    setFormData(prev => ({ ...prev, items: [], baseImponible: 0, ivaValor: 0, total: 0 }));
    setSelectedGeneralDiscount(null);
  };

  const handleItemChange = (index, field, value) => {
    const updatedItems = [...(formData.items || [])];
    
    if (field === 'productId') {
      const prod = products.find(p => p.id === value);
      if (prod) {
        const priceVal = prod.tax_mode === 'INCLUIDO' 
          ? (Number(prod.precio_con_iva) || Number(prod.price) || 0)
          : (Number(prod.precio_sin_iva) || Number(prod.price) || 0);
        updatedItems[index] = {
          ...updatedItems[index],
          productId: value,
          name: prod.name,
          invoiceDescription: prod.name,
          price: priceVal,
          ivaCategory: prod.ivaCategory ?? 15,
          tax_mode: prod.tax_mode || 'EXCLUIDO',
          tarifa_iva: prod.tarifa_iva !== undefined ? Number(prod.tarifa_iva) : 0.15,
          categoryId: prod.categoryId || '',
          id_descuento_asociado: prod.id_descuento_asociado || '',
          id_descuento_aplicado: '',
          id_promocion_aplicada: '',
          discount_value: 0,
          discount_type: 'PORCENTAJE',
          itemDiscount: 0
        };
      }
    } else {
      updatedItems[index] = { ...updatedItems[index], [field]: value };
    }

    setFormData(prev => ({ ...prev, items: updatedItems }));
  };

  const handleAddProductToCart = (product) => {
    // En venta administrativa cada selección es una línea independiente.
    // Esto permite facturar el mismo soporte con conceptos distintos (p. ej. encuestas y usuarios).
    const line = { ...appendInvoiceLine([], product)[0], sku: product.sku || '', codigoBarras: product.codigoBarras || '' };
    setFormData(prev => ({ ...prev, items: [...(prev.items || []), line] }));
    setProductSearchTerm('');
    showToast(`Añadido: ${product.name}`, 'success');
  };

  // eslint-disable-next-line no-unused-vars
  const handleQuickAddFirstMatch = () => {
    if (!productSearchTerm.trim()) {
      showToast('Escribe un término de búsqueda para agregar rápido', 'warning');
      return;
    }
    const filtered = products.filter(p => 
      p.name?.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
      p.sku?.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
      p.codigoBarras?.toLowerCase().includes(productSearchTerm.toLowerCase())
    );
    if (filtered.length > 0) {
      handleAddProductToCart(filtered[0]);
    } else {
      showToast('No se encontraron coincidencias para agregar rápido', 'error');
    }
  };

  // eslint-disable-next-line no-unused-vars
  const handlePaymentMethodSelect = (method) => {
    setFormData(prev => ({ ...prev, paymentMethod: method }));
    if (method === 'credito') {
      setIsCreditModalOpen(true);
    }
  };

  // eslint-disable-next-line no-unused-vars
  const handleFileUpload = async (e, fileType) => {
    const file = e.target.files[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const extension = file.name.split('.').pop();
      const path = `artifacts/${appId}/finances/${new Date().getTime()}_${fileType}.${extension}`;
      const storageRef = ref(storage, path);
      const uploadTask = uploadBytesResumable(storageRef, file);
      
      uploadTask.on('state_changed', 
        null, 
        () => {
          showToast(`Error al subir ${fileType}`, 'error');
          setIsUploading(false);
        }, 
        async () => {
          const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
          setFormData(prev => ({
            ...prev,
            [`${fileType}Url`]: downloadURL,
            [`${fileType}Path`]: path
          }));
          setIsUploading(false);
          showToast(`${fileType.toUpperCase()} subido`, 'success');
        }
      );
    } catch (err) {
      console.error(err);
      setIsUploading(false);
    }
  };

  const calculatePaymentStatus = () => {
    const total = Number(formData.total) || 0;
    const ef = Number(payments.efectivo) || 0;
    const tr = Number(payments.transferencia) || 0;
    const tj = Number(payments.tarjeta) || 0;
    const cr = Number(payments.cruce_cuentas) || 0;
    const sum = ef + tr + tj + cr;

    if (sum === 0 && total > 0) {
      return {
        isValid: false,
        vuelto: 0,
        error: 'Falta la forma de pago. Selecciona al menos un método de pago e ingresa el valor para cubrir el total.'
      };
    }

    if (sum < total - 0.01) {
      return {
        isValid: false,
        vuelto: 0,
        error: `El total cubierto ($${sum.toFixed(2)}) es menor al total de la venta ($${total.toFixed(2)}). Falta cubrir $${(total - sum).toFixed(2)}.`
      };
    }

    if (cr > 0) {
      const matchedTercero = formData.claveAcceso ? formData.thirdParty : thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
      const limit = Number(matchedTercero?.creditLimit ?? matchedTercero?.limiteCredito ?? matchedTercero?.cupoCredito ?? 0);
      const available = limit - clientDebt;
      if (!matchedTercero?.hasCredit && limit <= 0) {
        return {
          isValid: false,
          vuelto: 0,
          error: 'Este cliente no tiene una línea de crédito habilitada. Actívala antes de vender a crédito.'
        };
      }
      if (cr > available) {
        return {
          isValid: false,
          vuelto: 0,
          error: `El crédito asignado ($${cr.toFixed(2)}) supera el cupo disponible del cliente ($${available.toFixed(2)}).`
        };
      }
    }

    let vuelto = 0;
    if (sum > total) {
      vuelto = sum - total;
      if (vuelto > ef) {
        return {
          isValid: false,
          vuelto: 0,
          error: `El vuelto ($${vuelto.toFixed(2)}) no puede ser mayor que el efectivo recibido ($${ef.toFixed(2)}).`
        };
      }
    }

    return {
      isValid: true,
      vuelto: vuelto,
      error: null
    };
  };

  // eslint-disable-next-line no-unused-vars
  const getPrimaryPaymentMethod = () => {
    return formData.paymentMethod || 'efectivo';
  };

  // eslint-disable-next-line no-unused-vars
  const fillRemaining = (field) => {
    const total = Number(formData.total) || 0;
    setPayments(prev => ({
      ...prev,
      [field]: total.toFixed(2)
    }));
  };

  const showValidationIssues = (issues) => {
    setValidationIssues(issues);
    return false;
  };

  const navigateToValidationIssue = (target) => {
    setValidationIssues([]);
    setCurrentStep(1);
    const tab = target === 'client' || target === 'document' ? 'cliente' : target === 'items' ? 'carrito' : 'pago';
    setMobileTab(tab);
    const inputId = target === 'client' ? 'admin-client-search' : target === 'items' ? 'admin-product-search' : target === 'bank' ? 'admin-bank-account' : 'admin-payment-section';
    setTimeout(() => document.getElementById(inputId)?.focus(), 0);
  };

  const validateForm = (isDraftMode = false) => {
    let matchedTercero = formData.claveAcceso ? formData.thirdParty : thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
    if (matchedTercero) {
      const cleanRuc = String(matchedTercero.ruc || '').replace(/\s+/g, '').trim();
      const cleanTipo = cleanRuc.length === 10 ? 'cedula' : (cleanRuc.length === 13 ? 'ruc' : (matchedTercero.tipoIdentificacion || 'ruc'));
      matchedTercero = { ...matchedTercero, ruc: cleanRuc, tipoIdentificacion: cleanTipo };
    }
    const issues = getAdministrativeSaleIssues({
      clientId: formData.thirdPartyId, client: matchedTercero,
      identificationValid: matchedTercero ? validarIdentificacion(matchedTercero.ruc, matchedTercero.tipoIdentificacion, matchedTercero.isValidated || matchedTercero.validado) : false,
      items: formData.items || [], total: formData.total, documentType: formData.documentType,
      documentNumber: formData.documentNumber, paymentStatus: calculatePaymentStatus(), payments, isSale: formData.type === 'ingreso',
      isDraft: isDraftMode
    });
    if (issues.length) return showValidationIssues(issues);
    return true;
  };

  const completePendingSale = async () => {
    if (operationRef.current || formData.sriRecoveryOnly) return;
    operationRef.current = true; setIsSaving(true);
    try {
      await registerTransactionInventory(db, appId, formData);
      if (formData.type === 'ingreso' && ['factura', 'nota_venta'].includes(formData.documentType)) await sincronizarVenta(formData, db, usuario);
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', formData.id), { financialSyncStatus: 'complete' }, { merge: true });
      const completed = { ...formData, financialSyncStatus: 'complete', inventarioRegistrado: true };
      setFormData(completed); onSaved?.(completed); showToast('Inventario y finanzas sincronizados.', 'success');
    } catch (error) { showToast(error.message, 'error'); }
    finally { operationRef.current = false; setIsSaving(false); }
  };

  const registrarInventarioTransaccion = transaction => registerTransactionInventory(db, appId, transaction);

  const handleSave = (options = {}) => {
    // If called via form submit event, prevent default
    if (options && typeof options.preventDefault === 'function') {
      options.preventDefault();
      options = {};
    }

    const { isFinalizingNotaVenta = false, isDraft = false } = options;
    if (formData.type === 'egreso' && ['nota_credito', 'nota_debito', 'retencion'].includes(formData.documentType) &&
      !/^\d{3}-\d{3}-\d{9}$/.test(String(formData.documentNumber || '').trim())) {
      showToast('Ingresa el número del comprobante recibido.', 'warning');
      return;
    }
    const isDraftSale = Boolean(isDraft || (!isFinalizingNotaVenta && formData.type === 'ingreso' && formData.sriStatus !== 'autorizado'));

    // Validate first before showing confirmation dialog
    if (!validateForm(isDraftSale)) return;

    let title;
    let message;
    let type;

    if (isDraftSale) {
      title = "Guardar Borrador";
      message = "¿Deseas guardar este comprobante como BORRADOR? Podrás editarlo más tarde antes de emitirlo.";
      type = "info";
    } else if (isFinalizingNotaVenta) {
      title = "Confirmar Registro de Venta";
      message = "Se guardará el RECIBO de venta local para control interno. Esta acción no tiene validez tributaria ante el SRI.";
      type = "warning";
    } else if (formData.type !== 'ingreso') {
      title = "Confirmar Registro de Gasto/Compra";
      message = "Se guardará este comprobante de GASTO/COMPRA en el sistema.";
      type = "info";
    } else {
      title = "Confirmar Registro";
      message = "¿Deseas registrar este comprobante en el sistema?";
      type = "info";
    }

    setConfirmDialog({
      title,
      message,
      type,
      onConfirm: () => {
        setConfirmDialog(null);
        executeSave({ ...options, isDraft: isDraftSale });
      },
      onCancel: () => setConfirmDialog(null)
    });
  };

  const executeSave = async (options = {}) => {
    const { isFinalizingNotaVenta = false, isDraft = false } = options;
    const isDraftSale = Boolean(isDraft || (!isFinalizingNotaVenta && formData.type === 'ingreso' && formData.sriStatus !== 'autorizado'));

    if (operationRef.current || !validateForm(isDraftSale)) return;
    operationRef.current = true;
    setIsSaving(true);

    try {
      const docId = formData.id || stableIdRef.current;
      let updatedFormData = { ...formData, items: invoiceItems(), generalDiscount: selectedGeneralDiscount, financialSyncStatus: 'pending' };

      // Si es un borrador (factura o nota de venta o venta administrativa), no retener ni asignar secuencial fiscal oficial
      if (isDraftSale) {
        updatedFormData.sriStatus = 'borrador';
        updatedFormData.documentNumber = '';
        updatedFormData.secuencial = '';
      }

      // Lock system date & time automatically (non-modifiable)
      const now = new Date();
      const serverDate = getEcuadorDateString(now);
      const serverTime = getEcuadorTimeString(now);
      if (updatedFormData.type === 'ingreso') updatedFormData.date = serverDate;
      updatedFormData.time = serverTime;

      // Concurrency-safe sequential assignment for internal receipts (Nota de Venta) upon finalization
      const { isFinalizingNotaVenta = false } = options;
      if (formData.documentType === 'nota_venta' && isFinalizingNotaVenta && !formData.documentNumber) {
        const configRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config');
        await runTransaction(db, async transaction => {
          const receiptRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', docId);
          const receipt = await transaction.get(receiptRef);
          const configSnap = await transaction.get(configRef);
          if (!configSnap.exists()) throw new Error('Configura el emisor antes de registrar una venta.');
          const existing = receipt.data();
          if (existing?.documentNumber) {
            const publicRideToken = existing.publicRideToken || crypto.randomUUID();
            updatedFormData = { ...updatedFormData, documentNumber: existing.documentNumber, secuencial: existing.secuencial, sriStatus: 'autorizado', publicRideToken };
            if (!existing.publicRideToken) transaction.set(receiptRef, { publicRideToken }, { merge: true });
            return;
          }
          const config = configSnap.data();
          const assignedEp = getUserAssignedEmissionPoint(authUserProfile);
          const resolvedNv = resolveEmitterForEmission(config, {
            estab: assignedEp?.estab || formData.establecimiento || config.establecimiento || '001',
            ptoEmi: assignedEp?.ptoEmi || formData.puntoEmision || config.puntoEmision || '001'
          });
          const sec = Number(config.secuencialNotaVenta || 1);
          const number = `${resolvedNv.establecimiento}-${resolvedNv.puntoEmision}-${String(sec).padStart(9, '0')}`;
          const publicRideToken = crypto.randomUUID();
          updatedFormData = {
            ...updatedFormData,
            establecimiento: resolvedNv.establecimiento,
            puntoEmision: resolvedNv.puntoEmision,
            secuencial: String(sec),
            documentNumber: number,
            sriStatus: 'autorizado',
            publicRideToken
          };
          transaction.set(receiptRef, { id: docId, documentNumber: number, secuencial: String(sec), establecimiento: resolvedNv.establecimiento, puntoEmision: resolvedNv.puntoEmision, sriStatus: 'pendiente', publicRideToken }, { merge: true });
          transaction.update(configRef, { secuencialNotaVenta: sec + 1 });
        });
      }

      // Compute paidAmount and status based on multi-payment breakdown
      const totalNum = Number(updatedFormData.total) || 0;
      const efVal = Number(payments.efectivo) || 0;
      const trVal = Number(payments.transferencia) || 0;
      const tjVal = Number(payments.tarjeta) || 0;
      const crVal = Number(payments.cruce_cuentas) || 0;

      const paidAmount = efVal + trVal + tjVal; // Suma de todos los métodos liquidados de inmediato
      const paymentStatus = (paidAmount >= totalNum - 0.01) ? 'pagado' : 'pendiente';

      const payBreakdown = {
        efectivo: efVal,
        transferencia: trVal,
        tarjeta: tjVal,
        cruce_cuentas: crVal,
        credito: crVal // backward compatibility
      };

      // Determine main paymentMethod string for compatibility
      let primaryMethod = 'efectivo';
      let activeMethods = 0;
      if (efVal > 0) { primaryMethod = 'efectivo'; activeMethods++; }
      if (trVal > 0) { primaryMethod = 'transferencia'; activeMethods++; }
      if (tjVal > 0) { primaryMethod = 'tarjeta'; activeMethods++; }
      if (crVal > 0) { primaryMethod = 'credito'; activeMethods++; }

      if (activeMethods > 1) {
        primaryMethod = 'combinado';
      }

      const resolvedSnapshotEmitter = sriConfig?.ruc
        ? resolveEmitterForEmission(sriConfig, {
            estab: updatedFormData.establecimiento || sriConfig.establecimiento || '001',
            ptoEmi: updatedFormData.puntoEmision || sriConfig.puntoEmision || '001'
          })
        : null;
      const emisorSnapshotData = updatedFormData.emisorSnapshot || (resolvedSnapshotEmitter ? {
        ruc: resolvedSnapshotEmitter.ruc,
        razonSocial: resolvedSnapshotEmitter.razonSocial || '',
        nombreComercial: resolvedSnapshotEmitter.nombreComercial || '',
        direccionMatriz: resolvedSnapshotEmitter.direccionMatriz || resolvedSnapshotEmitter.direccion || '',
        dirMatriz: resolvedSnapshotEmitter.direccionMatriz || resolvedSnapshotEmitter.direccion || '',
        dirEstablecimiento: resolvedSnapshotEmitter.dirEstablecimiento || resolvedSnapshotEmitter.direccionMatriz || '',
        direccion: resolvedSnapshotEmitter.dirEstablecimiento || resolvedSnapshotEmitter.direccionMatriz || '',
        establecimiento: resolvedSnapshotEmitter.establecimiento || '001',
        puntoEmision: resolvedSnapshotEmitter.puntoEmision || '001',
        establishmentName: resolvedSnapshotEmitter.establishmentName || resolvedSnapshotEmitter.nombreComercial || '',
        obligadoContabilidad: resolvedSnapshotEmitter.obligadoContabilidad || false,
        contribuyenteEspecial: resolvedSnapshotEmitter.contribuyenteEspecial || false,
        especialResolucion: resolvedSnapshotEmitter.especialResolucion || '',
        agenteRetencion: resolvedSnapshotEmitter.agenteRetencion || false,
        agenteResolucion: resolvedSnapshotEmitter.agenteResolucion || '',
        contribuyenteRimpe: resolveContribuyenteRimpe(resolvedSnapshotEmitter),
        telefonoContacto: resolvedSnapshotEmitter.telefonoContacto || resolvedSnapshotEmitter.telefono || '',
        telefono: resolvedSnapshotEmitter.telefono || '',
        ciudad: resolvedSnapshotEmitter.ciudad || 'QUITO',
        sucursales: resolvedSnapshotEmitter.sucursales || [],
        logoUrl: resolvedSnapshotEmitter.logoUrl || resolvedSnapshotEmitter.logo || '',
        ambiente: String(resolvedSnapshotEmitter.ambiente || '1'),
      } : undefined);

      let finalTxData = {
        ...updatedFormData,
        id: docId,
        tenantId: appId,
        appId: appId,
        ...(emisorSnapshotData ? { emisorSnapshot: emisorSnapshotData } : {}),
        logoUrl: (!emisorSnapshotData?.logoUrl || !emisorSnapshotData.logoUrl.startsWith('data:') || emisorSnapshotData.logoUrl.length < 1000)
          ? (sriConfig?.logoUrl || sriConfig?.logo || updatedFormData.logoUrl || '')
          : '',
        paidAmount,
        paymentStatus,
        paymentMethod: primaryMethod,
        paymentsBreakdown: payBreakdown,
        transferenciaRef: payments.transferenciaRef || '',
        transferenciaBankId: payments.transferenciaBankId || '',
        tarjetaBankId: payments.tarjetaBankId || '',
        efectivoCajaId: payments.efectivoCajaId || '',
        cuentaBancariaId: payments.transferenciaBankId || payments.tarjetaBankId || payments.efectivoCajaId || '',
        tarjetaRef: payments.tarjetaRef || '',
        cruceRef: payments.cruceRef || '',
        creditDueDate: crVal > 0 ? creditDueDate : '',
        creditObservations: crVal > 0 ? creditObservations : '',
        updatedAt: now.toISOString(),
        updatedBy: 'Usuario ERP'
      };

      if (finalTxData.type === 'ingreso' && isFinalizingNotaVenta) Object.assign(finalTxData, settlePayments(finalTxData.total, payments));
      setFormData(prev => ({ ...prev, id: docId }));
      await runTransaction(db, async transaction => {
        const target = doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', docId);
        const previous = await transaction.get(target);
        if (previous.data()?.claveAcceso) throw new Error('Este comprobante ya tiene identidad fiscal. Consulte su autorización; no se puede sobrescribir como borrador.');
        transaction.set(target, sanitizeFirestoreData(finalTxData), { merge: true });
      });
      setFormData(finalTxData);

      // Si es un egreso (compra/gasto) o se está finalizando una Nota de Venta (ingreso), y NO es borrador
      if (!isDraftSale && (finalTxData.type !== 'ingreso' || isFinalizingNotaVenta)) {
        await registrarInventarioTransaccion(finalTxData);
        finalTxData = { ...finalTxData, inventarioRegistrado: true };
        // Si es venta con productos físicos, generar automáticamente su orden pendiente en Despacho de Bodega
        if (finalTxData.type === 'ingreso' && hasPhysicalSaleItems(finalTxData)) {
          try {
            const autoOrder = await ensureDispatchForSale(finalTxData, {
              firestore: db,
              tenantId: appId,
              branchId: finalTxData.branchId || 'sucursal-central-uuid',
              branchName: finalTxData.bodega || 'Bodega Central',
              createdBy: authUserProfile?.name || usuario?.email || 'Ventas'
            });
            finalTxData = { ...finalTxData, dispatchId: autoOrder.id, dispatchStatus: autoOrder.status };
          } catch (dispErr) {
            console.warn('No se pudo autogenerar orden de despacho:', dispErr);
          }
        }
      }

      try {
        if (!isDraftSale && finalTxData.type === 'ingreso' && (isFinalizingNotaVenta || finalTxData.sriStatus === 'autorizado')) {
          const ventaData = {
            id: docId,
            type: 'ingreso',
            documentType: finalTxData.documentType,
            documentNumber: finalTxData.documentNumber,
            claveAcceso: finalTxData.claveAcceso || '',
            ...finalTxData,
            total: Number(finalTxData.total) || 0,
            baseImponible: Number(finalTxData.baseImponible) || Number(finalTxData.subtotal) || 0,
            ivaValor: Number(finalTxData.ivaValor) || 0,
            clienteNombre: finalTxData.thirdPartyName || finalTxData.clienteNombre || '',
            clienteRuc: finalTxData.thirdPartyRuc || finalTxData.clienteRuc || '',
            thirdPartyId: finalTxData.thirdPartyId || '',
            date: finalTxData.date || new Date().toISOString(),
            fechaVencimiento: finalTxData.creditDueDate || null,
            paymentMethod: finalTxData.paymentMethod || 'efectivo',
            paymentStatus: finalTxData.paymentStatus || 'pagado',
            sriStatus: finalTxData.sriStatus || 'no_aplica',
            notas: finalTxData.notas || '',
            xmlUrl: finalTxData.xmlUrl || '',
            pdfUrl: finalTxData.pdfUrl || '',
            transactionRef: finalTxData.transferenciaRef || '',
            isPOS: !!finalTxData.isPOS,
            creadoPor: '',
          };
          await sincronizarVenta(ventaData, db, usuario || { uid: '', email: '' });
        } else if (!isDraftSale && finalTxData.type === 'egreso') {
          const compraData = {
            id: docId,
            type: 'egreso',
            documentType: finalTxData.documentType,
            documentNumber: finalTxData.documentNumber,
            claveAcceso: finalTxData.claveAcceso || '',
            total: Number(finalTxData.total) || 0,
            baseImponible: Number(finalTxData.baseImponible) || Number(finalTxData.subtotal) || 0,
            ivaValor: Number(finalTxData.ivaValor) || 0,
            retencionFuente: Number(finalTxData.retencionFuente) || 0,
            retencionIva: Number(finalTxData.retencionIva) || 0,
            proveedorNombre: finalTxData.thirdPartyName || finalTxData.proveedorNombre || '',
            proveedorRuc: finalTxData.thirdPartyRuc || finalTxData.proveedorRuc || '',
            thirdPartyId: finalTxData.thirdPartyId || '',
            date: finalTxData.date || new Date().toISOString(),
            fechaVencimiento: finalTxData.creditDueDate || null,
            paymentMethod: finalTxData.paymentMethod || 'transferencia',
            paymentStatus: finalTxData.paymentStatus || 'pagado',
            sriStatus: finalTxData.sriStatus || 'no_aplica',
            category: finalTxData.category || 'costos',
            notas: finalTxData.notas || '',
            xmlUrl: finalTxData.xmlUrl || '',
            pdfUrl: finalTxData.pdfUrl || '',
            creadoPor: '',
          };
          await sincronizarCompra(compraData, db, usuario || { uid: '', email: '' });
        }
      } catch (syncErr) {
        showToast('El documento está guardado, pero falta sincronizar finanzas. Vuelve a guardar para reintentar: ' + syncErr.message, 'warning');
        throw syncErr;
      }

      if (!isDraftSale && (finalTxData.sriStatus === 'autorizado' || finalTxData.type !== 'ingreso')) {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', docId), { financialSyncStatus: 'complete' }, { merge: true });
        finalTxData = { ...finalTxData, financialSyncStatus: 'complete' };
      }
      if (isDraftSale) {
        showToast('Borrador guardado con éxito. Podrás completarlo y emitirlo más tarde.', 'success');
      } else {
        showToast('Transacción guardada', 'success');
      }
      setFormData(finalTxData);
      onSaved?.(finalTxData);
      if (!isDraftSale) {
        setCurrentStep(2);
        if (formData.documentType === 'nota_venta' && isFinalizingNotaVenta) {
          const receiver = thirdParties.find(tp => tp.id === finalTxData.thirdPartyId) || finalTxData.thirdParty;
          enviarCorreoComprobante(finalTxData, receiver, sriConfig, null, true);
        }
      }
    } catch (err) {
      console.error(err);
      showToast('Error al guardar: ' + (err.message || ''), 'error');
    } finally { operationRef.current = false; setIsSaving(false); }
  };

  const handleEmitirSRI = () => {
    // Validate first before showing confirmation dialog
    if (!validateForm()) return;

    setConfirmDialog({
      title: "Confirmar Emisión SRI",
      message: "Se firmará digitalmente y se enviará la FACTURA ELECTRÓNICA al SRI de forma oficial. Esta acción no se puede deshacer y tiene validez tributaria.",
      type: "warning",
      onConfirm: () => {
        setConfirmDialog(null);
        executeEmitirSRI();
      },
      onCancel: () => setConfirmDialog(null)
    });
  };

  const handleDirectPrint = (format = 'ride') => {
    setPrintFormat(format);
    setAutoPrintDirect(true);
    setPrintTx(formData);
  };

  const enviarCorreoComprobante = async (txData, cliente, configSRI, overrideEmail = null, force = false) => {
    setEmailSending(true);
    try {
      const isNotaVenta = txData?.documentType === 'nota_venta';
      const docLabel = isNotaVenta ? 'Nota de Venta' : 'Factura';
      const effectiveClient = overrideEmail
        ? { ...(cliente || {}), email: overrideEmail, correo: overrideEmail }
        : cliente;

      // Garantizar que la configuración SMTP esté fresca desde la base de datos si falta en configSRI
      let effectiveConfig = configSRI;
      if (!effectiveConfig?.smtpHost || !effectiveConfig?.smtpUser) {
        try {
          const cfgSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'));
          if (cfgSnap.exists()) {
            effectiveConfig = cfgSnap.data();
            setSriConfig(effectiveConfig);
          }
        } catch (e) {
          console.warn('Error al recargar config SMTP:', e);
        }
      }

      const result = await notifyAuthorizedInvoice({
        db, appId, document: txData, customer: effectiveClient, config: effectiveConfig,
        api: { doc, getDoc, setDoc, runTransaction },
        force
      });
      setEmailDeliveryResult(result);
      if (result.delivery) {
        setFormData(prev => ({ ...prev, emailDelivery: result.delivery }));
      }
      if (result.status === 'sent') {
        const clientSent = result.delivery?.client?.status === 'sent';
        const clientSkipped = result.delivery?.client?.status === 'skipped';
        const emitterSent = result.delivery?.emitter?.status === 'sent';

        if (clientSent && emitterSent) {
          showToast(`${docLabel} enviada al cliente y copia de respaldo al emisor.`, 'success');
        } else if (clientSent) {
          showToast(`${docLabel} enviada al cliente exitosamente.`, 'success');
        } else if (clientSkipped && emitterSent) {
          showToast(`Copia de ${docLabel.toLowerCase()} enviada al emisor. Cliente sin correo.`, 'success');
        } else if (emitterSent) {
          showToast(`Copia de ${docLabel.toLowerCase()} enviada al emisor.`, 'success');
        }
      } else if (result.status === 'partial') {
        const clientSent = result.delivery?.client?.status === 'sent';
        const errMsg = result.error || (clientSent ? result.delivery?.emitter?.error : result.delivery?.client?.error);
        showToast(`${docLabel} enviada parcialmente (${clientSent ? 'Cliente recibido' : 'Copia emisor recibida'}). Falló: ${errMsg}`, 'warning');
      } else if (result.status === 'failed') {
        const errorDetail = result.error || result.delivery?.client?.error || result.delivery?.emitter?.error || 'Servidor SMTP no confirmó entrega.';
        showToast(`No se pudo enviar el correo: ${errorDetail}`, 'error');
      } else if (result.status === 'unconfigured') {
        showToast(`${docLabel} emitida. Configura el servidor SMTP en Ajustes para enviar correos.`, 'warning');
      } else if (result.status === 'disabled') {
        showToast(`${docLabel} emitida. El envío automático está desactivado en Ajustes.`, 'info');
      } else if (result.status === 'not_authorized') {
        showToast(`El comprobante aún está en proceso con el SRI. Se enviará por correo automáticamente al autorizarse.`, 'info');
      } else if (result.status === 'in_progress') {
        showToast(`Envío de correo en proceso. Espera unos momentos.`, 'info');
      } else if (result.status === 'already_sent') {
        showToast(`El comprobante ya fue entregado por correo anteriormente.`, 'info');
      }
      return result;
    } catch (error) {
      console.warn('Error al notificar comprobante por correo:', error);
      showToast('Problema al enviar correo: ' + (error.message || 'Error de red'), 'error');
      setEmailDeliveryResult({ status: 'failed', error: error.message });
    } finally {
      setEmailSending(false);
    }
  };

  const fiscalApi = { doc, runTransaction };

  const finishAuthorizedEmission = async (document) => {
    setFormData(document);
    setCurrentStep(2);
    if (document.sriRecoveryOnly) { showToast(document.recoveryNote, 'warning'); return; }
    if (document.financialSyncStatus === 'complete') { onSaved?.(document); return; }

    let inventoryOk = Boolean(document.inventarioRegistrado);
    let financeOk = false;
    const warnings = [];

    // 1. Inventario (independiente: un error de stock/producto nunca debe bloquear el registro financiero)
    try {
      await registrarInventarioTransaccion(document);
      inventoryOk = true;
    } catch (invErr) {
      warnings.push(`Inventario: ${invErr.message}`);
    }

    // 2. Finanzas (Movimientos, CxC y Banco)
    try {
      const isSaleIncome = (document.type === 'ingreso' || !document.type) && ['factura', 'nota_venta', 'nota_debito'].includes(document.documentType);
      if (isSaleIncome) {
        try {
          await sincronizarVenta(document, db, usuario || { uid: '', email: '' });
        } catch (bankErr) {
          // Si la cuenta bancaria fue desactivada/eliminada, asegurar al menos el movimiento y CxC
          await sincronizarVenta(document, db, usuario || { uid: '', email: '' }, undefined, { allowInactiveBankFallback: true });
          warnings.push(`Banco omitido (${bankErr.message})`);
        }
      }
      financeOk = true;
    } catch (finErr) {
      warnings.push(`Finanzas: ${finErr.message}`);
    }

    if (financeOk) {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', document.id), {
        financialSyncStatus: 'complete',
        ...(inventoryOk ? { inventarioRegistrado: true } : {}),
      }, { merge: true });
    }

    let autoDispatchPatch = {};
    if ((document.type === 'ingreso' || !document.type) && ['factura', 'nota_venta'].includes(document.documentType) && hasPhysicalSaleItems(document)) {
      try {
        const autoOrder = await ensureDispatchForSale(
          { ...document, inventarioRegistrado: inventoryOk },
          {
            firestore: db,
            tenantId: appId,
            branchId: document.branchId || 'sucursal-central-uuid',
            branchName: document.bodega || 'Bodega Central',
            createdBy: authUserProfile?.name || usuario?.email || 'Ventas'
          }
        );
        autoDispatchPatch = { dispatchId: autoOrder.id, dispatchStatus: autoOrder.status };
      } catch (dispErr) {
        console.warn('No se pudo autogenerar orden de despacho tras autorización SRI:', dispErr);
      }
    }

    const complete = { ...document, ...autoDispatchPatch, inventarioRegistrado: inventoryOk, financialSyncStatus: financeOk ? 'complete' : 'pending' };
    setFormData(complete);
    if (warnings.length === 0) {
      showToast('Autorización SRI confirmada y venta registrada en Finanzas.', 'success');
    } else {
      showToast(`Factura AUTORIZADA. Revisar: ${warnings.join(' · ')}`, 'warning');
    }
    onSaved?.(complete);
  };

  const recoverSriEmission = async (retry = false) => {
    if (operationRef.current || !formData.id) return;
    operationRef.current = true;
    setIsEmitting(true);
    try {
      const txDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', formData.id);
      const persisted = await getDoc(txDocRef);
      if (!persisted.exists()) throw new Error('No se encontró el comprobante en la base de datos.');
      
      // Sincronizar snapshot con datos persistidos y cualquier modificación local
      let snapshot = { ...persisted.data(), ...formData, id: formData.id };

      let currentConfig = sriConfig;
      if (!currentConfig?.certificadoBase64) {
        try {
          const configSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'));
          if (configSnap.exists()) currentConfig = configSnap.data();
        } catch { /* use currentConfig */ }
      }

      // SEGURIDAD SRI: Antes de regenerar una clave de acceso, consultar SIEMPRE al SRI si la clave previa ya fue autorizada
      if (retry === true && snapshot.claveAcceso && snapshot.sriStatus !== 'autorizado') {
        try {
          setSriLogs(prev => [...prev, { time: new Date().toLocaleTimeString(), message: 'Consultando estado previo en SRI antes de reemitir...', status: 'info' }]);
          const preCheck = await consultarAutorizacionSRI(snapshot.claveAcceso, snapshot.sriAmbiente || snapshot.claveAcceso[23]);
          if (preCheck?.status === 'autorizado') {
            const alreadyAuth = await saveSriResult({ db, appId, document: snapshot, result: preCheck, api: fiscalApi });
            setFormData(alreadyAuth);
            setCurrentStep(2);
            await finishAuthorizedEmission(alreadyAuth);
            await enviarCorreoComprobante(alreadyAuth, thirdParties.find(tp => tp.id === alreadyAuth.thirdPartyId) || alreadyAuth.thirdParty, currentConfig || sriConfig, null, true);
            showToast(`El comprobante ${alreadyAuth.documentNumber || ''} ya se encontraba AUTORIZADO en el SRI.`, 'success');
            return;
          }
        } catch {
          // Si no se puede consultar por red, continuar con cuidado solo si el comprobante está explícitamente devuelto/no_autorizado
        }
      }

      // Solo regenerar clave/XML cuando el comprobante está explícitamente devuelto o no_autorizado (nunca sobre pendiente_sri sin confirmación)
      if (retry === true && ['devuelto', 'no_autorizado', 'rechazado'].includes(snapshot.sriStatus) && currentConfig?.certificadoBase64 && currentConfig?.certificadoClave) {
        try {
          setSriLogs(prev => [...prev, { time: new Date().toLocaleTimeString(), message: 'Regenerando clave de acceso y re-firmando XML con datos limpios...', status: 'info' }]);
          let receiver = thirdParties.find(tp => tp.id === (formData.thirdPartyId || snapshot.thirdPartyId)) || formData.thirdParty || snapshot.thirdParty;
          if (receiver) {
            const cleanRuc = String(receiver.ruc || '').replace(/\s+/g, '').trim();
            const cleanTipo = cleanRuc.length === 10 ? 'cedula' : (cleanRuc.length === 13 ? 'ruc' : (receiver.tipoIdentificacion || 'ruc'));
            receiver = { ...receiver, ruc: cleanRuc, tipoIdentificacion: cleanTipo };
            if (receiver.id && receiver.ruc !== cleanRuc) {
              setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', receiver.id), { ruc: cleanRuc, tipoIdentificacion: cleanTipo }, { merge: true }).catch(() => {});
            }
          }

          const generators = { factura: generarFacturaXML, retencion: generarRetencionXML, nota_credito: generarNotaCreditoXML, nota_debito: generarNotaDebitoXML, liquidacion: generarLiquidacionXML, guia_remision: generarGuiaRemisionXML };
          const generate = generators[snapshot.documentType || 'factura'];
          if (generate) {
            const effectiveEmitter = resolveEmitterForEmission(
              {
                ...currentConfig,
                ambiente: snapshot.emisorSnapshot?.ambiente || snapshot.sriAmbiente || currentConfig.ambiente
              },
              {
                estab: formData.establecimiento || snapshot.emisorSnapshot?.establecimiento || currentConfig.establecimiento,
                ptoEmi: formData.puntoEmision || snapshot.emisorSnapshot?.puntoEmision || currentConfig.puntoEmision
              }
            );
            const newCodigoNumerico = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, '0');
            const itemsForInvoice = (formData.items && formData.items.length > 0) ? formData.items : (snapshot.items || []);
            const invoiceForGen = {
              ...snapshot,
              ...formData,
              establecimiento: effectiveEmitter.establecimiento,
              puntoEmision: effectiveEmitter.puntoEmision,
              codigoNumerico: newCodigoNumerico,
              claveAcceso: null
            };

            const { xml, claveAcceso } = generate(effectiveEmitter, invoiceForGen, receiver, itemsForInvoice);
            const signedXml = firmarComprobanteXML(xml, currentConfig.certificadoBase64, currentConfig.certificadoClave);
            const repairedEmisorSnapshot = {
              ...(snapshot.emisorSnapshot || {}),
              ruc: effectiveEmitter.ruc,
              razonSocial: effectiveEmitter.razonSocial || '',
              nombreComercial: effectiveEmitter.nombreComercial || '',
              direccionMatriz: effectiveEmitter.direccionMatriz || '',
              dirMatriz: effectiveEmitter.direccionMatriz || '',
              dirEstablecimiento: effectiveEmitter.dirEstablecimiento || effectiveEmitter.direccionMatriz || '',
              establecimiento: effectiveEmitter.establecimiento,
              puntoEmision: effectiveEmitter.puntoEmision,
              establishmentName: effectiveEmitter.establishmentName || effectiveEmitter.nombreComercial || '',
              contribuyenteRimpe: resolveContribuyenteRimpe(effectiveEmitter),
              telefonoContacto: effectiveEmitter.telefonoContacto || effectiveEmitter.telefono || '',
              ciudad: effectiveEmitter.ciudad || snapshot.emisorSnapshot?.ciudad || 'QUITO',
              ambiente: String(effectiveEmitter.ambiente || '1'),
            };
            const repairedDocNum = `${effectiveEmitter.establecimiento}-${effectiveEmitter.puntoEmision}-${String(invoiceForGen.secuencial || '1').replace(/\D/g, '').padStart(9, '0').slice(-9)}`;

            await setDoc(txDocRef, {
              xml: signedXml,
              claveAcceso,
              codigoNumerico: newCodigoNumerico,
              establecimiento: effectiveEmitter.establecimiento,
              puntoEmision: effectiveEmitter.puntoEmision,
              documentNumber: repairedDocNum,
              emisorSnapshot: repairedEmisorSnapshot,
              sriStatus: 'pendiente_sri',
              sriLastError: '',
              thirdParty: receiver,
              items: itemsForInvoice
            }, { merge: true });

            snapshot = {
              ...snapshot,
              xml: signedXml,
              claveAcceso,
              codigoNumerico: newCodigoNumerico,
              establecimiento: effectiveEmitter.establecimiento,
              puntoEmision: effectiveEmitter.puntoEmision,
              documentNumber: repairedDocNum,
              emisorSnapshot: repairedEmisorSnapshot,
              sriStatus: 'pendiente_sri',
              sriLastError: '',
              thirdParty: receiver,
              items: itemsForInvoice
            };
            setFormData(prev => ({ ...prev, ...snapshot }));
          }
        } catch (repairErr) {
          console.warn('Error al reparar y refirmar comprobante:', repairErr);
        }
      }

      // Si se hizo retry o el comprobante está pendiente/devuelto/no_autorizado, transmitir o consultar
      const result = retry === true && ['pendiente_sri', 'devuelto', 'no_autorizado'].includes(snapshot.sriStatus)
        ? await reintentarDocumentoSRI(snapshot, setSriLogs)
        : await consultarAutorizacionSRI(snapshot.claveAcceso, snapshot.sriAmbiente || snapshot.claveAcceso[23]);

      const updated = await saveSriResult({ db, appId, document: snapshot, result, api: fiscalApi });
      setFormData(updated);
      setCurrentStep(2);

      if (updated.sriStatus === 'autorizado') {
        await finishAuthorizedEmission(updated);
        await enviarCorreoComprobante(updated, thirdParties.find(tp => tp.id === updated.thirdPartyId) || updated.thirdParty, currentConfig || sriConfig, null, true);
        showToast(`¡Factura ${updated.documentNumber || ''} AUTORIZADA por el SRI con éxito!`, 'success');
      } else {
        showToast(result.message || 'El comprobante sigue en estado pendiente ante el SRI.', 'warning');
      }
    } catch (error) {
      setCurrentStep(2);
      showToast('No se pudo confirmar el estado: ' + error.message, 'warning');
    } finally {
      operationRef.current = false;
      setIsEmitting(false);
    }
  };

  // Verificación reactiva en segundo plano cuando se emite y queda pendiente en Step 2
  // Verificación reactiva en segundo plano con backoff exponencial cuando se emite y queda pendiente en Step 2
  useEffect(() => {
    if (currentStep !== 2 || formData.sriStatus !== 'pendiente_sri' || !formData.claveAcceso) return;
    let cancelled = false;
    let timeoutId = null;
    const delays = [3000, 6000, 10000, 15000];
    let attemptIndex = 0;

    const pollNext = async () => {
      if (cancelled || operationRef.current || attemptIndex >= delays.length) return;

      const currentDelay = delays[attemptIndex];
      attemptIndex++;

      timeoutId = setTimeout(async () => {
        if (cancelled || operationRef.current) return;

        try {
          const result = await consultarAutorizacionSRI(formData.claveAcceso, formData.sriAmbiente || formData.claveAcceso[23]);
          if (cancelled) return;

          if (result.status === 'autorizado') {
            const updated = await saveSriResult({ db, appId, document: formData, result, api: fiscalApi });
            setFormData(updated);
            await finishAuthorizedEmission(updated);
            const receiver = thirdParties.find(tp => tp.id === updated.thirdPartyId) || updated.thirdParty;
            let freshConfig = sriConfig;
            try {
              const cfgSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'));
              if (cfgSnap.exists()) freshConfig = cfgSnap.data();
            } catch (configError) {
              console.warn('No se pudo actualizar la configuración del emisor para el correo:', configError);
            }
            await enviarCorreoComprobante(updated, receiver, freshConfig, null, true);
            showToast(`¡Factura ${updated.documentNumber} AUTORIZADA por el SRI! Correo despachado.`, 'success');
            return; // Terminado con éxito
          }

          if (result.status === 'devuelto' || result.status === 'no_autorizado') {
            const updated = await saveSriResult({ db, appId, document: formData, result, api: fiscalApi });
            setFormData(updated);
            showToast(`El SRI devolvió: ${result.message || result.status}`, 'error');
            return; // Estado terminal, detener polling
          }
        } catch (err) {
          console.warn('Verificación en segundo plano SRI:', err.message);
        }

        // Si sigue pendiente y hay más intentos programados, continuar siguiente tick
        if (!cancelled && attemptIndex < delays.length) {
          pollNext();
        }
      }, currentDelay);
    };

    pollNext();

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  // The polling lifecycle is tied to the fiscal identity and status. Re-arming it
  // on every form change would duplicate SRI consultations for the same document.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, formData.sriStatus, formData.claveAcceso]);

  useEffect(() => {
    if (currentStep === 2) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [currentStep]);

  const executeEmitirSRI = async () => {
    if (formData.claveAcceso) { await recoverSriEmission(true); return; }
    if (operationRef.current || !validateForm()) return;
    const rawReceiver = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
    if (!rawReceiver) { showToast('Seleccione un cliente antes de emitir.', 'error'); return; }
    const cleanRuc = String(rawReceiver.ruc || '').replace(/\s+/g, '').trim();
    const cleanTipo = cleanRuc.length === 10 ? 'cedula' : (cleanRuc.length === 13 ? 'ruc' : (rawReceiver.tipoIdentificacion || 'ruc'));
    const receiver = { ...rawReceiver, ruc: cleanRuc, tipoIdentificacion: cleanTipo };
    if (rawReceiver.id && rawReceiver.ruc !== cleanRuc) {
      setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', rawReceiver.id), { ruc: cleanRuc, tipoIdentificacion: cleanTipo }, { merge: true }).catch(() => {});
    }
    operationRef.current = true;
    setIsEmitting(true);
    setSriLogs([]);
    let reservedDocument = null;
    try {
      if (formData.type === 'ingreso' && formData.documentType === 'factura' && !formData.inventarioRegistrado) validateCartStock(formData.items, products);
      if (!validarIdentificacion(receiver.ruc, receiver.tipoIdentificacion, receiver.isValidated || receiver.validado)) throw new Error('Identificación del receptor inválida.');
      const isConsFinal = receiver.ruc === '9999999999999' || receiver.tipoIdentificacion === 'consumidor_final' || !receiver.ruc;
      if (formData.documentType === 'factura' && isConsFinal && Number(formData.total) > 50) throw new Error('Para facturas superiores a $50 el SRI exige identificar al cliente con RUC o Cédula.');
      const generators = { factura: generarFacturaXML, retencion: generarRetencionXML, nota_credito: generarNotaCreditoXML, nota_debito: generarNotaDebitoXML, liquidacion: generarLiquidacionXML, guia_remision: generarGuiaRemisionXML };
      const sequences = { factura: 'secuencialFactura', retencion: 'secuencialRetencion', nota_credito: 'secuencialNotaCredito', nota_debito: 'secuencialNotaDebito', liquidacion: 'secuencialLiquidacion', guia_remision: 'secuencialGuiaRemision' };
      const generate = generators[formData.documentType];
      if (!generate) throw new Error('Tipo de comprobante electrónico no soportado.');
      const docId = formData.id || stableIdRef.current;
      const timestamp = new Date();
      const date = getEcuadorDateString(timestamp), time = getEcuadorTimeString(timestamp);
      const codigoNumerico = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, '0');
      const requiresPayment = !['retencion', 'nota_credito', 'guia_remision'].includes(formData.documentType);
      const paymentSnapshot = requiresPayment
        ? settlePayments(formData.total, payments)
        : { paymentMethod: 'efectivo', paymentsBreakdown: {}, paidAmount: 0, changeDue: 0, paymentStatus: 'pagado' };
      const assignedEP = getUserAssignedEmissionPoint(authUserProfile);
      const selectedEP = assignedEP || {
        estab: formData.establecimiento || sriConfig?.establecimiento || '001',
        ptoEmi: formData.puntoEmision || sriConfig?.puntoEmision || '001'
      };
      const reservation = await reserveSriEmission({
        db, appId, docId, secKey: sequences[formData.documentType], api: fiscalApi,
        emissionPointOverride: selectedEP,
        build: (config, secuencial) => {
          if (!/^\d{13}$/.test(String(config.ruc)) || !['1', '2'].includes(String(config.ambiente))) throw new Error('Configure RUC y ambiente del emisor.');
          if (!config.certificadoCargado || !config.certificadoBase64 || !config.certificadoClave) throw new Error('Se requiere certificado y contraseña válidos tanto en pruebas como en producción.');
          const invoice = { ...formData, ...paymentSnapshot, isPreventa: false, id: docId, establecimiento: config.establecimiento, puntoEmision: config.puntoEmision, thirdParty: receiver, items: invoiceItems(), generalDiscount: selectedGeneralDiscount, date, time, codigoNumerico, secuencial };
          const { xml, claveAcceso } = generate(config, invoice, receiver, invoice.items);
          const signedXml = firmarComprobanteXML(xml, config.certificadoBase64, config.certificadoClave);
          const emitter = {
            ruc: config.ruc,
            razonSocial: config.razonSocial || '',
            nombreComercial: config.nombreComercial || '',
            direccionMatriz: config.direccionMatriz || config.direccion || '',
            dirMatriz: config.direccionMatriz || config.direccion || '',
            dirEstablecimiento: config.dirEstablecimiento || config.direccionMatriz || config.direccion || '',
            direccion: config.dirEstablecimiento || config.direccion || config.direccionMatriz || '',
            establecimiento: config.establecimiento || '001',
            puntoEmision: config.puntoEmision || '001',
            establishmentName: config.establishmentName || config.nombreComercial || '',
            obligadoContabilidad: config.obligadoContabilidad || false,
            contribuyenteEspecial: config.contribuyenteEspecial || false,
            especialResolucion: config.especialResolucion || '',
            agenteRetencion: config.agenteRetencion || false,
            agenteResolucion: config.agenteResolucion || '',
            contribuyenteRimpe: resolveContribuyenteRimpe(config),
            telefonoContacto: config.telefonoContacto || config.telefono || '',
            telefono: config.telefono || '',
            ciudad: config.ciudad || 'QUITO',
            sucursales: config.sucursales || [],
            logoUrl: config.logoUrl || config.logo || '',
            ambiente: String(config.ambiente || '1'),
            ...Object.fromEntries(
              ['ruc', 'razonSocial', 'nombreComercial', 'direccion', 'direccionMatriz', 'dirMatriz', 'dirEstablecimiento', 'establecimiento', 'puntoEmision', 'establishmentName', 'obligadoContabilidad', 'contribuyenteEspecial', 'ambiente', 'logoUrl', 'logo', 'telefonoContacto', 'telefono', 'ciudad', 'especialResolucion', 'agenteRetencion', 'agenteResolucion', 'sucursales']
                .filter(key => config[key] !== undefined)
                .map(key => [key, config[key]])
            )
          };
          return sanitizeFirestoreData({
            ...invoice, documentNumber: `${config.establecimiento || '001'}-${config.puntoEmision || '001'}-${secuencial.padStart(9, '0')}`,
            claveAcceso, xml: signedXml, sriStatus: 'pendiente_sri', sriAmbiente: String(config.ambiente), emisorSnapshot: emitter,
            logoUrl: (!emitter.logoUrl || !emitter.logoUrl.startsWith('data:') || emitter.logoUrl.length < 1000) ? (emitter.logoUrl || '') : '',
            tenantId: appId,
            appId: appId,
            sriReservedAt: timestamp.toISOString(), financialSyncStatus: 'awaiting_authorization',
            transferenciaRef: payments.transferenciaRef || '', transferenciaBankId: payments.transferenciaBankId || '',
            tarjetaBankId: payments.tarjetaBankId || '', efectivoCajaId: payments.efectivoCajaId || '',
            cuentaBancariaId: payments.transferenciaBankId || payments.tarjetaBankId || payments.efectivoCajaId || '',
            tarjetaRef: payments.tarjetaRef || '', cruceRef: payments.cruceRef || '', creditDueDate, creditObservations,
          });
        }
      });
      reservedDocument = reservation.document;
      setFormData(reservedDocument);
      // Avanzar de inmediato a la pantalla de confirmación/impresión con el comprobante reservado
      setCurrentStep(2);
      let result;
      if (reservation.created) {
        setSriConfig(reservation.config);
        result = await simularTransmisionSRI({ ...reservedDocument, xml: reservedDocument.xml }, reservation.config, setSriLogs);
      } else {
        result = await consultarAutorizacionSRI(reservedDocument.claveAcceso, reservedDocument.sriAmbiente || reservedDocument.claveAcceso[23]);
      }
      const saved = await saveSriResult({ db, appId, document: reservedDocument, result, api: fiscalApi });
      setFormData(saved);
      setCurrentStep(2);
      if (saved.sriStatus === 'autorizado') {
        await finishAuthorizedEmission(saved);
        await enviarCorreoComprobante(saved, receiver, reservation.config, null, true);
      } else {
        showToast(result.message || 'Comprobante emitido con clave oficial. Verificando autorización en el SRI...', 'info');
      }
    } catch (error) {
      const message = error.error || error.message || 'Fallo al consultar el SRI.';
      if (reservedDocument) {
        // Preserve a confirmed authorization even if a later operation fails.
        try {
          const saved = await saveSriResult({ db, appId, document: reservedDocument, result: { status: 'pendiente_sri', message }, api: fiscalApi });
          setFormData(saved);
        } catch { /* The pre-send document remains durable for the next consultation. */ }
        setCurrentStep(2);
        showToast('Comprobante emitido y guardado con secuencial ' + (reservedDocument.documentNumber || '') + '. En proceso de verificación con SRI.', 'warning');
      } else showToast(message, 'error');
    } finally { operationRef.current = false; setIsEmitting(false); }
  };

  const handleAnular = () => {
    if (formData.documentType !== 'nota_venta') { showToast('Gestiona la anulación tributaria mediante el proceso correspondiente del SRI.', 'warning'); return; }
    const isNotaVenta = formData.documentType === 'nota_venta';
    setConfirmDialog({
      title: "Confirmar Anulación",
      message: isNotaVenta
        ? "¿Estás seguro de que deseas ANULAR esta Nota de Venta? Esta acción no se puede deshacer."
        : "¿Estás seguro de que deseas ANULAR este comprobante ante el SRI de forma definitiva?",
      type: "danger",
      onConfirm: () => {
        setConfirmDialog(null);
        executeAnular();
      },
      onCancel: () => setConfirmDialog(null)
    });
  };

  const executeAnular = async () => {
    try {
      const isNotaVenta = formData.documentType === 'nota_venta';

      await cancelInternalSale(db, appId, formData);

      setFormData(prev => ({ ...prev, sriStatus: 'anulado', inventarioRegistrado: false }));
      showToast(isNotaVenta ? "Nota de Venta anulada exitosamente" : "Comprobante anulado tributariamente", "success");
    } catch {
      showToast("Error al anular", "error");
    }
  };

  const downloadXMLFile = () => {
    const xml = formData.xmlAutorizado || formData.xml;
    if (!xml) { showToast('Consulte la autorización para recuperar el XML original del SRI.', 'warning'); return; }
    downloadFiscalXml(xml, `${formData.claveAcceso || formData.documentNumber || 'comprobante'}.xml`);
  };

  const handleCopyClave = () => {
    if (!formData.claveAcceso) return;
    navigator.clipboard.writeText(formData.claveAcceso);
    setHasCopiedClave(true);
    showToast('Clave de acceso copiada al portapapeles', 'success');
    setTimeout(() => setHasCopiedClave(false), 2000);
  };

  const currentRideUrl = sriDocumentLinks(formData, appId).ride;

  const handleCopyRideUrl = () => {
    navigator.clipboard.writeText(currentRideUrl);
    setHasCopiedUrl(true);
    showToast('Enlace para compartir RIDE copiado al portapapeles', 'success');
    setTimeout(() => setHasCopiedUrl(false), 2000);
  };

  const handleOpenRide = () => {
    if (formData.pdfUrl && !formData.pdfUrl.includes('srienlinea.sri.gob.ec')) {
      window.open(formData.pdfUrl, '_blank');
    } else {
      window.open(currentRideUrl, '_blank');
    }
  };

  const handleShareWhatsApp = () => {
    const party = formData.claveAcceso ? formData.thirdParty : ((thirdParties || []).find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty);
    const rawPhone = party?.telefono || party?.phone || party?.telefonoContacto || formData.telefono || '';
    let cleanPhone = String(rawPhone || '').replace(/\D/g, '');
    if (cleanPhone.startsWith('09') && cleanPhone.length === 10) {
      cleanPhone = '593' + cleanPhone.substring(1);
    } else if (cleanPhone.length === 9 && cleanPhone.startsWith('9')) {
      cleanPhone = '593' + cleanPhone;
    }
    
    const clientName = party?.name || formData.thirdPartyName || 'Estimado(a) Cliente';
    const docNum = formData.documentNumber || (formData.secuencial ? `001-001-${String(formData.secuencial).padStart(9, '0')}` : 'Comprobante');
    const totalStr = `$${Number(formData.total || 0).toFixed(2)}`;
    
    const text = `Hola ${clientName}, le compartimos el comprobante de venta N° ${docNum} por un valor de ${totalStr}.\n\nPuede consultar y descargar su comprobante oficial RIDE aquí:\n${currentRideUrl}\n\n¡Gracias por su preferencia!`;
    
    const waUrl = cleanPhone 
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    
    window.open(waUrl, '_blank');
  };

  const handleStartNewSale = () => {
    stableIdRef.current = crypto.randomUUID();
    setFormData({
      id: stableIdRef.current,
      type: 'ingreso',
      documentType: formData.documentType || 'factura',
      documentNumber: '',
      date: getEcuadorDateString(new Date()),
      time: getEcuadorTimeString(new Date()),
      items: [],
      subtotal: 0,
      baseImponible: 0,
      ivaPorcentaje: 15,
      ivaValor: 0,
      total: 0,
      thirdPartyId: '',
      thirdPartyName: '',
      thirdPartyRuc: '',
      paymentMethod: 'efectivo',
      paymentStatus: 'pagado',
      sriStatus: 'borrador',
      category: 'ventas',
      claveAcceso: '',
      xml: '',
      xmlAutorizado: '',
    });
    setPayments({
      efectivo: 0,
      transferencia: 0,
      tarjeta: 0,
      cruce_cuentas: 0,
      transferenciaRef: '',
      transferenciaBankId: '',
      tarjetaRef: '',
      cruceRef: ''
    });
    setActivePayments({ efectivo: true, transferencia: false, tarjeta: false, cruce_cuentas: false });
    setSelectedGeneralDiscount(null);
    setSriLogs([]);
    setCreditDueDate('');
    setClientSearchTerm('');
    setEmailDeliveryResult(null);
    setPrintTx(null);
    setCurrentStep(1);
  };

  const getDocTypeLabel = () => {
    switch (formData.documentType) {
      case 'nota_venta': return 'Nota de Venta';
      case 'factura': return 'Factura';
      case 'nota_credito': return 'Nota de Crédito';
      case 'nota_debito': return 'Nota de Débito';
      case 'guia_remision': return 'Guía de Remisión';
      case 'liquidacion': return 'Liquidación de Compra';
      case 'retencion': return 'Comprobante de Retención';
      default: return formData.documentType?.toUpperCase() || 'Factura';
    }
  };

  // Auto-emisión/Guardado directo para transacciones iniciadas desde el POS


  const matchedTercero = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
  const isAuthorized = formData.sriStatus === 'autorizado';
  const isAnulado = formData.sriStatus === 'anulado';
  const isNotaVenta = formData.documentType === 'nota_venta';
  const emailDeliveryData = emailDeliveryResult?.delivery || formData.emailDelivery || {};
  const clientSent = emailDeliveryData.client?.status === 'sent';
  const clientFailed = emailDeliveryData.client?.status === 'failed';
  const clientError = emailDeliveryData.client?.error || emailDeliveryResult?.error || '';
  const clientAddress = emailDeliveryData.client?.address || matchedTercero?.email || matchedTercero?.correo || '';

  const emitterSent = emailDeliveryData.emitter?.status === 'sent';
  const emitterFailed = emailDeliveryData.emitter?.status === 'failed';
  const emitterError = emailDeliveryData.emitter?.error || emailDeliveryResult?.error || '';
  const emitterAddress = emailDeliveryData.emitter?.address || sriConfig?.correoContacto || sriConfig?.email || sriConfig?.smtpUser || '';

  const isSmtpConfigured = Boolean(sriConfig?.smtpHost && sriConfig?.smtpUser && sriConfig?.smtpPass);




  const isEditable = !isAuthorized && !isAnulado && !isSaving && !isEmitting;
  // Documento finalizado en paso 2 — no se puede regresar ni editar desde aquí
  const isLockedInStep2 = (isAuthorized || isAnulado) && currentStep === 2;
  // eslint-disable-next-line no-unused-vars
  const hasItems = formData.items && formData.items.length > 0;

  const handleNextStep = () => {
    if (currentStep === 1) {
      if (formData.type === 'ingreso' && ['factura', 'nota_venta'].includes(formData.documentType)) {
        const client = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
        const issues = getAdministrativeSaleIssues({
          clientId: formData.thirdPartyId, client,
          identificationValid: client ? validarIdentificacion(client.ruc, client.tipoIdentificacion, client.isValidated || client.validado) : false,
          items: formData.items || [], total: formData.total, documentType: formData.documentType,
          documentNumber: formData.documentNumber, paymentStatus: null
        });
        if (issues.length) return showValidationIssues(issues);
        setCurrentStep(2);
        return;
      }
      if (!formData.thirdPartyId) {
        showToast('Selecciona un cliente antes de continuar', 'error');
        return;
      }
      const mt = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
      if (!mt) {
        showToast('El contacto seleccionado no es válido', 'error');
        return;
      }
      if (!validarIdentificacion(
        mt.ruc,
        mt.tipoIdentificacion,
        mt.isValidated || mt.validado
      )) {
        showToast(`El RUC/CI del contacto (${mt.ruc}) no es válido para Ecuador`, 'error');
        return;
      }

      // Validate products / retenciones (moved to Step 1!)
      if (formData.documentType !== 'retencion') {
        if (!formData.items || formData.items.length === 0) {
          showToast('Agrega al menos un producto o servicio antes de continuar', 'error');
          return;
        }
        const invalid = formData.items.some(item => !item.productId || Number(item.quantity) <= 0 || Number(item.price) < 0);
        if (invalid) {
          showToast('Asegúrate de que todos los ítems tengan cantidad y precio válidos', 'error');
          return;
        }
      } else {
        if (!formData.retenciones || formData.retenciones.length === 0) {
          showToast('Agrega al menos una fila de retención', 'error');
          return;
        }
        const invalid = formData.retenciones.some(ret => !ret.baseImponible || Number(ret.baseImponible) <= 0 || !ret.porcentajeRetener);
        if (invalid) {
          showToast('Asegúrate de que todas las retenciones tengan base imponible y porcentaje válidos', 'error');
          return;
        }
      }

      if (Number(formData.total) < 0) {
        showToast('El valor total del comprobante no puede ser menor a cero', 'error');
        return;
      }
    }

    if (currentStep === 2) {
      // Validate payment
      const pStatus = calculatePaymentStatus();
      if (!pStatus.isValid) {
        showValidationIssues([{ target: 'payment', label: 'pago', message: pStatus.error }]);
        return;
      }

      // Must be emitted or registered before printing in Step 3
      if (isEditable && !formData.documentNumber) {
        showValidationIssues([{ target: 'document', label: 'comprobante', message: 'Registra la venta o emite el comprobante antes de continuar.' }]);
        return;
      }
    }
    
    setCurrentStep(prev => Math.min(prev + 1, 2));
  };

  const handlePrevStep = () => {
    setCurrentStep(prev => Math.max(prev - 1, 1));
  };

  

  

  



  const filteredClients = (thirdParties || [])
    .filter(tp => formData.type === 'ingreso' ? tp.type !== 'proveedor' : tp.type === 'proveedor')
    .filter(tp =>
      !clientSearchTerm ||
      tp.name?.toLowerCase().includes(clientSearchTerm.toLowerCase()) ||
      tp.ruc?.toLowerCase().includes(clientSearchTerm.toLowerCase())
    );
  // eslint-disable-next-line no-unused-vars
  const paymentStatus = calculatePaymentStatus();
  const efVal = Number(payments.efectivo) || 0;
  const tjVal = Number(payments.tarjeta) || 0;
  const trVal = Number(payments.transferencia) || 0;
  const crVal = Number(payments.cruce_cuentas) || 0;
  // eslint-disable-next-line no-unused-vars
  const totalPaid = efVal + tjVal + trVal + crVal;

  const closeTransaction = () => {
    // A durable fiscal attempt must leave the POS cart as a saved document, even while authorization is pending.
    if (formData.claveAcceso && onSaved) onSaved(formData);
    onClose?.();
  };

  const formJSX = (
    <div className={`transaction-form-clean bg-white ${isInline ? 'w-full flex flex-col animate-in fade-in duration-300' : 'fixed inset-0 z-[100] w-screen h-screen overflow-y-auto flex flex-col bg-white'}`}>

      {/* MINIMAL TOP ACTION BAR (Solo en Paso 1) */}
      {currentStep === 1 && (
        <div className="flex items-center justify-between max-w-[1600px] w-full mx-auto px-1 py-1 mb-2">
          {formData.claveAcceso ? (
            <span className="text-[11px] font-mono text-slate-500">Clave SRI: {formData.claveAcceso}</span>
          ) : <div />}

          <UiModalCloseButton
            onClick={closeTransaction}
            disabled={isSaving || isEmitting}
            title="Cerrar / Cancelar"
            aria-label="Cerrar"
          />
        </div>
      )}

      {currentStep === 1 && formData.claveAcceso && (
        <div className="mb-4 p-5 bg-white border border-slate-200/90 rounded-2xl shadow-none space-y-3">
          <p className="font-bold text-slate-900 text-sm">
            {formData.documentNumber}: {isAuthorized ? 'Autorizado por el SRI' : 'Identidad fiscal reservada — autorización por verificar'}
          </p>
          <p className="text-xs text-slate-600">
            {formData.recoveryNote || formData.sriLastError || 'La clave y el secuencial se conservan aunque falle la conexión.'}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <UiButton
              type="button"
              variant="brand"
              size="md"
              disabled={isEmitting || isSaving}
              onClick={() => recoverSriEmission()}
            >
              {isEmitting ? 'Consultando…' : 'Consultar autorización SRI'}
            </UiButton>
            {formData.sriStatus === 'pendiente_sri' && formData.xml && (
              <UiButton
                type="button"
                variant="secondary"
                size="md"
                disabled={isEmitting || isSaving}
                onClick={() => recoverSriEmission(true)}
              >
                Reintentar envío del XML guardado
              </UiButton>
            )}
          </div>
          <FiscalDocuments transaction={formData} tenantId={appId} />
        </div>
      )}

      {currentStep === 1 && isAuthorized && formData.financialSyncStatus === 'pending' && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl">
          <p className="text-xs font-medium">El comprobante está registrado. Falta completar inventario o finanzas.</p>
          <button
            type="button"
            disabled={isSaving}
            onClick={completePendingSale}
            className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-1.5 text-xs font-semibold shadow-none cursor-pointer"
          >
            {isSaving ? 'Sincronizando…' : 'Reintentar sincronización'}
          </button>
        </div>
      )}

      {/* STATE BANNERS (Sri authorized / canceled) (Solo en Paso 1) */}
      {currentStep === 1 && isAuthorized && (
        <div className="mb-4 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center gap-3">
          <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
          <div>
            <p className="font-bold text-xs sm:text-sm text-emerald-950">
              {formData.documentType === 'nota_venta' ? 'Comprobante de Venta Guardado' : 'Comprobante Autorizado por el SRI'}
            </p>
            <p className="text-xs text-emerald-800 opacity-90 mt-0.5">
              {formData.documentType === 'nota_venta' 
                ? 'Este documento ha sido guardado para control interno y no puede ser editado ni eliminado. Para corregirlo, anule este comprobante.' 
                : 'Este documento tiene efectos fiscales y no puede ser editado ni eliminado. Para corregirlo, emita una Nota de Crédito.'}
            </p>
          </div>
        </div>
      )}

      {currentStep === 1 && isAnulado && (
        <div className="mb-4 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex items-center gap-3">
          <ShieldAlert size={18} className="shrink-0 text-rose-600" />
          <div>
            <p className="font-bold text-xs sm:text-sm text-rose-950">Comprobante Anulado</p>
            <p className="text-xs text-rose-800 opacity-90 mt-0.5">
              {formData.documentType === 'nota_venta'
                ? 'Este documento ha sido anulado de forma definitiva.'
                : 'Este documento ya no tiene validez tributaria ante el SRI.'}
            </p>
          </div>
        </div>
      )}

      {/* STEP CONTAINER BODY */}
      <div className="flex-1 p-2 sm:p-3 max-w-[1600px] w-full mx-auto">

        {/* ═══════════════════════════════════════════════════════ */}
        {/* PASO 1: CABECERA, PRODUCTOS & PAGO (MINI POS)           */}
        {/* ═══════════════════════════════════════════════════════ */}
        {currentStep === 1 && (
          <UiBox {...{"className":"space-y-[12px]"}}>
            {/* Mobile Navigation Tabs */}
            <div className="flex lg:hidden w-full p-1.5 gap-1.5 mb-3 bg-slate-100 rounded-2xl border border-slate-200/80">
              {[
                { 
                  id: 'cliente', 
                  label: 'Cliente', 
                  icon: User,
                  badge: formData.thirdPartyId ? (
                    <span className="text-[10px] font-bold text-emerald-800 bg-[#c0ffa5] px-2 py-0.5 rounded-full">Listo</span>
                  ) : (
                    <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">Pendiente</span>
                  )
                },
                { 
                  id: 'carrito', 
                  label: 'Carrito', 
                  icon: Layers,
                  badge: (
                    <span className="text-[10px] font-bold text-slate-700 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                      {formData.items?.length || 0}
                    </span>
                  )
                },
                { 
                  id: 'pago', 
                  label: 'Pago', 
                  icon: CreditCard,
                  badge: (
                    <span className="text-[10px] font-bold text-emerald-800 bg-[#c0ffa5] px-2 py-0.5 rounded-full">
                      ${Number(formData.total).toFixed(2)}
                    </span>
                  )
                }
              ].map(tab => {
                const isActive = mobileTab === tab.id;
                const IconComponent = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMobileTab(tab.id)}
                    className={`flex-1 flex flex-col items-center justify-center py-2 px-1 rounded-xl text-xs transition-all cursor-pointer border-none ${
                      isActive ? 'bg-white text-slate-900 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900 bg-transparent font-medium'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <IconComponent size={13} className="shrink-0" />
                      <span>{tab.label}</span>
                    </div>
                    {tab.badge}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-12 gap-4 animate-in fade-in slide-in-from-bottom duration-300">
              {/* Left Column: lg:col-span-8 */}
              <div className="col-span-12 lg:col-span-8 space-y-4">
                
                {/* Card 1: Client and location details */}
                <div className={`bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 shadow-none space-y-4 ${mobileTab === 'cliente' ? 'block' : 'hidden lg:block'}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <UiIconBadge level="kpi" tone="brand" icon={User} />
                      <h3 className="text-base font-bold text-slate-900 tracking-tight">
                        {formData.type === 'ingreso' ? 'Datos de Cliente' : 'Datos de Proveedor'}
                      </h3>
                    </div>
                  </div>
                
                {/* Client Search + Quick Add row */}
                <div className="flex gap-2 items-center">
                  <div className="flex-1 relative">
                    <UiInput
                      id="admin-client-search"
                      aria-invalid={validationIssues.some(issue => issue.target === 'client') && !formData.thirdPartyId}
                      disabled={!isEditable}
                      type="text"
                      value={clientSearchTerm}
                      onChange={e => setClientSearchTerm(e.target.value)}
                      placeholder={matchedTercero ? `${matchedTercero.name} — RUC/CI: ${matchedTercero.ruc}` : "Escribe para buscar cliente..."}
                      iconPrefix={<Search size={14} className="text-[var(--gray-10)]" />}
                      iconSuffix={clientSearchTerm ? (
                        <button type="button" onClick={() => setClientSearchTerm('')} className="text-[var(--gray-10)] hover:text-[var(--gray-12)] p-0.5 cursor-pointer">
                          <X size={12} />
                        </button>
                      ) : undefined}
                      size="2"
                      color="gray"
                      className="w-full"
                    />
                    
                    {clientSearchTerm.trim() !== '' && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100 bg-white border border-slate-200/90 rounded-2xl shadow-xl z-50">
                        {filteredClients.slice(0, 10).map(tp => (
                          <button
                            key={tp.id}
                            type="button"
                            onClick={() => {
                              setFormData(prev => ({ ...prev, thirdPartyId: tp.id }));
                              setClientSearchTerm('');
                            }}
                            className="w-full text-left px-4 py-2.5 hover:bg-slate-50 transition-colors flex flex-col gap-0.5 cursor-pointer bg-transparent border-none outline-none"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-xs text-slate-900 truncate">{tp.name}</span>
                              <span className="text-[10px] font-mono font-medium text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full shrink-0">
                                {tp.tipoIdentificacion ? tp.tipoIdentificacion.toUpperCase() : 'RUC/CI'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-2">
                              <span className="font-mono">ID: {tp.ruc}</span>
                              {tp.telefono && <span>• Tel: {tp.telefono}</span>}
                              {tp.email && <span className="truncate max-w-[200px]">• {tp.email}</span>}
                            </div>
                          </button>
                        ))}
                        {filteredClients.length === 0 && (
                          <div className="p-3 text-center text-xs text-slate-500">
                            No se encontraron clientes. Usa <strong className="text-blue-600">(+)</strong> para crear uno nuevo.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  
                  {isEditable && (
                    <UiButton
                      type="button"
                      iconOnly
                      variant="soft"
                      size="lg"
                      onClick={() => {
                        setQuickAddFormData({
                          name: '', ruc: '', email: '', tipoIdentificacion: 'ruc',
                          direccion: '', telefono: '', tipoContribuyente: 'general'
                        });
                        setIsQuickAddOpen(true);
                      }}
                      title="Crear Contacto Rápido"
                      aria-label="Crear Contacto Rápido"
                    >
                      <Plus size={16} strokeWidth={2.2} />
                    </UiButton>
                  )}
                </div>

                {/* Client detail card (compact, green diffused background with black text) */}
                {matchedTercero ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#e6f4ea] border border-[#ceead6] dark:bg-emerald-950/40 dark:border-emerald-800/60">
                    <div>
                      <span className="text-[11px] font-bold text-gray-600 dark:text-gray-300 block mb-0.5">Razón Social</span>
                      <span className="truncate text-black dark:text-white font-bold text-xs block">{matchedTercero.name}</span>
                    </div>
                    <div>
                      <span className="text-[11px] font-bold text-gray-600 dark:text-gray-300 block mb-0.5">RUC / CI</span>
                      <span className="text-black dark:text-white font-bold text-xs font-mono block">{matchedTercero.ruc}</span>
                    </div>
                    <div>
                      <span className="text-[11px] font-bold text-gray-600 dark:text-gray-300 block mb-0.5">Teléfono / Correo</span>
                      <span className="truncate text-black dark:text-white font-bold text-xs block">
                        {matchedTercero.telefono || 'S/N'} {matchedTercero.email ? `| ${matchedTercero.email}` : ''}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200/80 text-amber-900 flex items-center justify-center gap-2 text-xs font-medium">
                    <AlertTriangle size={14} className="shrink-0 text-amber-600" />
                    <span>{formData.type === 'ingreso' ? 'Selecciona un cliente para habilitar la facturación.' : 'Selecciona un proveedor para registrar el comprobante.'}</span>
                  </div>
                )}

                {/* Document Type, Establishment, Bodega, Reference in a compact grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">Tipo Documento</label>
                    <UiSelect
                      disabled={!isEditable} 
                      value={formData.documentType} 
                      variant={hasSelectedDocType ? "solid" : "surface"}
                      color="blue"
                      onClick={() => setHasSelectedDocType(true)}
                      onFocus={() => setHasSelectedDocType(true)}
                      onChange={e => {
                        setHasSelectedDocType(true);
                        const newDocType = e.target.value;
                        if (sriConfig?.rucActivo === false && newDocType === 'factura') {
                          showToast("El RUC de la empresa está inactivo. Solo puede emitir Notas de Venta.", "error");
                          return;
                        }
                        const nextSec = newDocType === 'nota_venta' ? String(sriConfig?.secuencialNotaVenta || 1) : '';
                        setFormData(prev => ({ ...prev, documentType: newDocType, secuencial: nextSec }));
                      }} 
                      style={hasSelectedDocType ? {
                        backgroundColor: '#E8FEDF',
                        color: '#004227',
                        borderColor: '#0B996F'
                      } : {
                        backgroundColor: '#F0FDF4',
                        color: '#004227',
                        borderColor: '#B3F4CB'
                      }}
                      className={hasSelectedDocType 
                        ? "w-full font-bold !text-[#004227] !bg-[#E8FEDF] border border-[#0B996F] cursor-pointer shadow-none rounded-[10px] text-xs h-9 transition-all"
                        : "w-full font-semibold !text-[#004227] !bg-[#F0FDF4] border border-[#B3F4CB] cursor-pointer hover:bg-[#E8FEDF] shadow-none rounded-[10px] text-xs h-9 transition-all"
                      }
                    >
                      {formData.documentType === 'nota_credito' ? (
                        <option value="nota_credito">NOTA DE CRÉDITO</option>
                      ) : formData.documentType === 'retencion' ? (
                        <option value="retencion">COMPROBANTE DE RETENCIÓN</option>
                      ) : formData.documentType === 'nota_debito' ? (
                        <option value="nota_debito">NOTA DE DÉBITO</option>
                      ) : formData.documentType === 'liquidacion' ? (
                        <option value="liquidacion">LIQUIDACIÓN DE COMPRA</option>
                      ) : formData.documentType === 'guia_remision' ? (
                        <option value="guia_remision">GUÍA DE REMISIÓN</option>
                      ) : (
                        <>
                          <option value="factura" disabled={sriConfig?.rucActivo === false}>
                            FACTURA ELECTRÓNICA
                          </option>
                          <option value="nota_venta">NOTA DE VENTA (RECIBO)</option>
                        </>
                      )}
                    </UiSelect>
                  </div>
                  
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">Fecha Emisión</label>
                    <UiInput
                      disabled={formData.type === 'ingreso' || !isEditable}
                      type={formData.type === 'ingreso' ? 'text' : 'date'}
                      value={formData.type === 'ingreso' ? (formData.date ? formData.date.split('-').reverse().join('/') : '') : (formData.date || '')}
                      onChange={e => setFormData(prev => ({ ...prev, date: e.target.value }))}
                      className="w-full text-center rounded-xl text-xs h-9 bg-slate-50 border-slate-200"
                    />
                  </div>

                  {formData.type === 'egreso' && (
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Número recibido</label>
                      <UiInput disabled={!isEditable} type="text" value={formData.documentNumber || ''}
                        onChange={e => setFormData(prev => ({ ...prev, documentNumber: e.target.value }))}
                        placeholder="001-001-000000123" className="w-full rounded-xl text-xs h-9 border-slate-200" />
                    </div>
                  )}

                  {(() => {
                    const assignedEp = getUserAssignedEmissionPoint(authUserProfile);
                    const allPoints = normalizeEmissionPoints(sriConfig || {}).filter(ep => ep.active !== false);
                    const establishmentsList = normalizeEstablishments(sriConfig || {});
                    const activeEstab = String(assignedEp?.estab || formData.establecimiento || sriConfig?.establecimiento || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
                    const activePto = String(assignedEp?.ptoEmi || formData.puntoEmision || sriConfig?.puntoEmision || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
                    const currentSeriesVal = `${activeEstab}-${activePto}`;
                    const hasCurrent = allPoints.some(ep => `${ep.estab}-${ep.ptoEmi}` === currentSeriesVal);
                    const currentBranch = establishmentsList.find(b => b.codigo === activeEstab);
                    const branchWarehouses = Array.isArray(currentBranch?.bodegas) && currentBranch.bodegas.length > 0
                      ? currentBranch.bodegas
                      : (Array.isArray(sriConfig?.bodegas) && sriConfig.bodegas.length > 0 ? sriConfig.bodegas : ['Bodega Central', 'Bodega de Exhibición']);
                    const warehouseOptions = Array.from(new Set([
                      ...branchWarehouses,
                      ...(Array.isArray(sriConfig?.bodegas) ? sriConfig.bodegas : []),
                      formData.bodega || 'Bodega Central'
                    ].filter(Boolean)));

                    return (
                      <>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1.5">Establecimiento / Emisión</label>
                          <UiSelect
                            disabled={!isEditable || Boolean(assignedEp)}
                            value={currentSeriesVal}
                            onChange={e => {
                              const [est, pto] = String(e.target.value || '001-001').split('-');
                              const chosenBranch = establishmentsList.find(b => b.codigo === est);
                              const defaultWh = Array.isArray(chosenBranch?.bodegas) && chosenBranch.bodegas.length > 0
                                ? chosenBranch.bodegas[0]
                                : formData.bodega;
                              setFormData(prev => ({
                                ...prev,
                                establecimiento: est || '001',
                                puntoEmision: pto || '001',
                                bodega: defaultWh || prev.bodega || 'Bodega Central'
                              }));
                            }}
                            className="w-full rounded-xl text-xs h-9 border-slate-200"
                          >
                            {!hasCurrent && (
                              <option value={currentSeriesVal}>
                                {currentSeriesVal} • {currentBranch?.nombreComercial || sriConfig?.nombreComercial || 'Establecimiento'}
                              </option>
                            )}
                            {allPoints.map(ep => (
                              <option key={ep.id} value={`${ep.estab}-${ep.ptoEmi}`}>
                                {ep.estab}-{ep.ptoEmi} • {ep.nombreComercial || ep.branchName} ({ep.label})
                              </option>
                            ))}
                          </UiSelect>
                        </div>

                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1.5">Bodega</label>
                          <UiSelect
                            disabled={!isEditable}
                            value={formData.bodega || warehouseOptions[0] || 'Bodega Central'}
                            onChange={e => setFormData({ ...formData, bodega: e.target.value })}
                            className="w-full rounded-xl text-xs h-9 border-slate-200"
                          >
                            {warehouseOptions.map(wh => (
                              <option key={wh} value={wh}>{wh}</option>
                            ))}
                          </UiSelect>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* Extra fields for Nota Credito and Guia Remision inside the same card */}
                {formData.documentType === 'nota_credito' && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-2 pt-3 border-t border-slate-100">
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Doc Modificado</label>
                      <UiSelect disabled={!isEditable} value={formData.codDocModificado || '01'} onChange={e => setFormData({...formData, codDocModificado: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200">
                        <option value="01">Factura</option>
                        <option value="03">Liquidación de Compra</option>
                      </UiSelect>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Nro. Doc Modificado</label>
                      <UiInput disabled={!isEditable} type="text" required value={formData.numDocModificado || ''} onChange={e => setFormData({...formData, numDocModificado: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="001-001-000000123" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Fecha Emisión Doc</label>
                      <UiInput disabled={!isEditable} type="date" required value={formData.fechaEmisionDocSustento || ''} onChange={e => setFormData({...formData, fechaEmisionDocSustento: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Motivo</label>
                      <UiInput disabled={!isEditable} type="text" required value={formData.motivo || ''} onChange={e => setFormData({...formData, motivo: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="Devolución" />
                    </div>
                  </div>
                )}

                {formData.documentType === 'guia_remision' && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-2 pt-3 border-t border-slate-100">
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Placa</label>
                      <UiInput disabled={!isEditable} type="text" required value={formData.placa || ''} onChange={e => setFormData({...formData, placa: e.target.value.toUpperCase()})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="PBA1234" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Motivo Traslado</label>
                      <UiInput disabled={!isEditable} type="text" required value={formData.motivoTraslado || ''} onChange={e => setFormData({...formData, motivoTraslado: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="Venta" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Partida</label>
                      <UiInput disabled={!isEditable} type="text" required value={formData.dirPartida || ''} onChange={e => setFormData({...formData, dirPartida: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="Origen" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Destino</label>
                      <UiInput disabled={!isEditable} type="text" value={formData.dirDestino || ''} onChange={e => setFormData({...formData, dirDestino: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="Destino" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Ruta</label>
                      <UiInput disabled={!isEditable} type="text" value={formData.ruta || ''} onChange={e => setFormData({...formData, ruta: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="Quito - Guayaquil" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Fecha Inicio</label>
                      <UiInput disabled={!isEditable} type="date" required value={formData.fechaIniTransporte || ''} onChange={e => setFormData({...formData, fechaIniTransporte: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Fecha Fin</label>
                      <UiInput disabled={!isEditable} type="date" required value={formData.fechaFinTransporte || ''} onChange={e => setFormData({...formData, fechaFinTransporte: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">RUC Transportista</label>
                      <UiInput disabled={!isEditable} type="text" value={formData.rucTransportista || ''} onChange={e => setFormData({...formData, rucTransportista: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="RUC" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">Nro. Doc Sustento</label>
                      <UiInput disabled={!isEditable} type="text" value={formData.numDocSustento || ''} onChange={e => setFormData({...formData, numDocSustento: e.target.value})} className="w-full rounded-xl text-xs h-9 border-slate-200" placeholder="001-001-000000123" />
                    </div>
                  </div>
                )}
                </div>

              {/* Card 2: Product selector + Cart table */}
              {formData.documentType === 'retencion' ? (
                /* Retenciones Desglose Table */
                <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)"},"className":"p-[12px]"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)","border":"1px solid var(--gray-a6)","color":"var(--gray-12)"}})}>
                  <UiBox {...{"className":"flex justify-between items-center mb-[10px]"}}>
                    <UiBox {...{"className":"flex items-center gap-[6px]"}}>
                      <UiBox {...{"style":{"color":"var(--gray-11)"}}}>
                        <Layers size={14} />
                      </UiBox>
                      <UiHeading as="h3"  {...{"size":"1","weight":"bold"}}>Desglose de Retenciones</UiHeading>
                    </UiBox>
                    {isEditable && (
                      <UiButton type="button" onClick={handleAddRetencion} {...{"variant":"surface","color":"blue","size":"2","className":"flex items-center gap-[4px]"}}>
                        <Plus size={12} /> Añadir Fila
                      </UiButton>
                    )}
                  </UiBox>
                  <UiBox {...{"className":"space-y-[8px] max-h-[50vh] overflow-y-auto pr-1"}}>
                    {(formData.retenciones || []).map((ret, index) => (
                      <UiBox key={index} {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--gray-2)"},"className":"p-[8px] space-y-[8px] relative"})}>
                        {isEditable && (
                          <UiButton iconOnly type="button" onClick={() => handleRemoveRetencion(index)} {...{"variant":"surface","color":"red","className":"absolute top-2 right-2"}}>
                            <Trash2 size={12} />
                          </UiButton>
                        )}
                        <UiBox {...{"className":"grid grid-cols-1 sm:grid-cols-3 gap-[8px]"}}>
                          <UiBox>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Impuesto</UiLabel>
                            <UiSelect disabled={!isEditable} value={ret.codigo} onChange={(e) => handleRetencionChange(index, 'codigo', e.target.value)} {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}>
                              <option value="1">Renta</option>
                              <option value="2">IVA</option>
                            </UiSelect>
                          </UiBox>
                          <UiBox {...{"className":"sm:col-span-2"}}>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Concepto / Código SRI</UiLabel>
                            <UiSelect disabled={!isEditable} value={ret.codigoRetencion} onChange={(e) => handleRetencionChange(index, 'codigoRetencion', e.target.value)} {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}>
                              {ret.codigo === '1' ? 
                                SRI_RENTA_CODES.map(c => <option key={c.code} value={c.code}>{c.label}</option>) :
                                SRI_IVA_CODES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)
                              }
                            </UiSelect>
                          </UiBox>
                        </UiBox>
                        <UiBox {...{"className":"grid grid-cols-3 gap-[8px]"}}>
                          <UiBox>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Base Imponible ($)</UiLabel>
                            <UiInput disabled={!isEditable} type="number" step="0.01" value={ret.baseImponible || ''} onChange={(e) => handleRetencionChange(index, 'baseImponible', e.target.value)} {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} placeholder="0.00" />
                          </UiBox>
                          <UiBox>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Porcentaje (%)</UiLabel>
                            <UiInput disabled={!isEditable} type="number" step="0.1" value={ret.porcentajeRetener || ''} onChange={(e) => handleRetencionChange(index, 'porcentajeRetener', e.target.value)} {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} placeholder="0.0" />
                          </UiBox>
                          <UiBox>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Valor Retenido</UiLabel>
                            <UiBox  {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--gray-2)"},"className":"px-[10px] py-[6px] text-center"})}>
                              ${Number(ret.valorRetenido || 0).toFixed(2)}
                            </UiBox>
                          </UiBox>
                        </UiBox>
                        <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"grid grid-cols-1 sm:grid-cols-3 gap-[8px] pt-[8px]"}}>
                          <UiBox>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Doc. Sustento</UiLabel>
                            <UiSelect disabled={!isEditable} value={ret.codDocSustento || '01'} onChange={(e) => handleRetencionChange(index, 'codDocSustento', e.target.value)} {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}>
                              <option value="01">Factura</option>
                              <option value="03">Liquidación de Compra</option>
                              <option value="05">Nota de Débito</option>
                            </UiSelect>
                          </UiBox>
                          <UiBox {...{"className":"sm:col-span-2"}}>
                            <UiLabel {...mergeThemeProps({"size":"2","weight":"medium","className":"block mb-1.5"}, {}, {"color":"gray","highContrast":true})}>Número de Factura Sustento</UiLabel>
                            <UiInput disabled={!isEditable} type="text" value={ret.numDocSustento || ''} onChange={(e) => handleRetencionChange(index, 'numDocSustento', e.target.value)} {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} placeholder="001-001-000000045" />
                          </UiBox>
                        </UiBox>
                      </UiBox>
                    ))}
                    {(!formData.retenciones || formData.retenciones.length === 0) && (
                      <UiBox  {...{"className":"py-10 text-center italic"}}>
                        No hay filas de retención. Haz clic en "Añadir Fila" para comenzar.
                      </UiBox>
                    )}
                  </UiBox>
                </UiBox>
              ) : (
                /* Products Table & Search card */
                <div className={`bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 shadow-none space-y-4 ${mobileTab === 'carrito' ? 'block' : 'hidden lg:block'}`}>
                  {/* Encabezado claro de la sección de productos */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <UiIconBadge level="kpi" tone="brand" icon={ShoppingCart} />
                      <h3 className="text-base font-bold text-slate-900 tracking-tight">
                        Productos y Servicios
                      </h3>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    {/* Search Field */}
                    <div className="relative flex-1 min-w-[200px]">
                      <UiInput
                        id="admin-product-search"
                        aria-invalid={validationIssues.some(issue => issue.target === 'items') && !(formData.items || []).length}
                        type="text" 
                        value={productSearchTerm}
                        onChange={e => setProductSearchTerm(e.target.value)}
                        placeholder="Buscar productos..."
                        iconPrefix={<Search size={14} className="text-[var(--gray-10)]" />}
                        iconSuffix={productSearchTerm ? (
                          <button type="button" onClick={() => setProductSearchTerm('')} className="text-[var(--gray-10)] hover:text-[var(--gray-12)] p-0.5 cursor-pointer">
                            <X size={12} />
                          </button>
                        ) : undefined}
                        size="2"
                        color="gray"
                        className="w-full"
                      />
                      
                      {/* Search Results dropdown */}
                      {productSearchTerm.trim() !== '' && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100 bg-white border border-slate-200/90 rounded-2xl shadow-xl z-50">
                          {products.filter(p => 
                            isSellable(p) && (
                              p.name?.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
                              p.sku?.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
                              p.codigoBarras?.toLowerCase().includes(productSearchTerm.toLowerCase())
                            )
                          ).slice(0, 10).map(p => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                handleAddProductToCart(p);
                                setProductSearchTerm('');
                              }}
                              className="w-full text-left px-4 py-2.5 hover:bg-slate-50 transition-colors flex items-center justify-between cursor-pointer bg-transparent border-none outline-none"
                            >
                              <div className="min-w-0 pr-3">
                                <div className="font-semibold text-xs text-slate-900 truncate">{p.name}</div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                                  {p.sku && <span className="font-mono">SKU: {p.sku}</span>}
                                  {p.codigoBarras && <span className="font-mono">• EAN: {p.codigoBarras}</span>}
                                  <span className="text-slate-400">• Stock: {Number(p.stock || 0)} u.</span>
                                </div>
                              </div>
                              <div className="font-mono font-bold text-xs text-blue-700 shrink-0">
                                ${Number(p.price).toFixed(2)}
                              </div>
                            </button>
                          ))}
                          {products.filter(p => 
                            isSellable(p) && (
                              p.name?.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
                              p.sku?.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
                              p.codigoBarras?.toLowerCase().includes(productSearchTerm.toLowerCase())
                            )
                          ).length === 0 && (
                            <div className="p-3 text-center text-xs text-slate-500">
                              No se encontraron productos o servicios activos.
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Search action buttons */}
                    {isEditable && (
                      <>
                        <UiButton
                          type="button"
                          variant="secondary"
                          size="md"
                          onClick={() => {
                            setAdvSearchTerm(productSearchTerm);
                            setIsAdvancedSearchOpen(true);
                          }}
                          title="Añadir Productos"
                        >
                          <Search size={14} />
                          <span>Añadir</span>
                        </UiButton>
                        
                        <UiButton
                          type="button"
                          variant="primary"
                          size="md"
                          onClick={() => {
                            setQuickAddProductFormData({
                              name: '', sku: '', codigoBarras: '', price: '', baseCost: '', ivaCategory: 15, stock: ''
                            });
                            setIsQuickAddProductOpen(true);
                          }}
                          title="Crear Producto"
                          aria-label="Crear Producto"
                        >
                          <Package size={14} />
                          <span>Crear</span>
                        </UiButton>
                      </>
                    )}
                  </div>

                  {/* Actions: discount, clear cart */}
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    {/* General Discount */}
                    <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200/80 bg-slate-50/70 flex-wrap min-w-[280px]">
                      <Tag size={13} className="text-slate-600 shrink-0" />
                      <span className="text-xs font-bold text-slate-700 shrink-0">Descuento General:</span>
                      <UiSelect
                        disabled={!isEditable}
                        value={(() => {
                          if (!selectedGeneralDiscount) return '';
                          if (selectedGeneralDiscount.id === 'manual' || selectedGeneralDiscount.manual) {
                            if (selectedGeneralDiscount.tipo_valor === 'PORCENTAJE') return 'manual_porcentaje';
                            if (selectedGeneralDiscount.tipo_valor === 'MONTO_FIJO') return 'manual_monto';
                            if (selectedGeneralDiscount.tipo_valor === 'SIN_IVA') return 'manual_sin_iva';
                            return 'manual_porcentaje';
                          }
                          return selectedGeneralDiscount.id || '';
                        })()}
                        onChange={e => {
                          const discId = e.target.value;
                          if (!discId) {
                            setSelectedGeneralDiscount(null);
                            return;
                          }
                          if (discId === 'manual_porcentaje') {
                            setSelectedGeneralDiscount({
                              id: 'manual',
                              manual: true,
                              nombre: 'Descuento Manual (%)',
                              tipo_valor: 'PORCENTAJE',
                              valor: selectedGeneralDiscount?.tipo_valor === 'PORCENTAJE' ? (selectedGeneralDiscount.valor ?? 5) : 5,
                              activo: true
                            });
                            return;
                          }
                          if (discId === 'manual_monto') {
                            setSelectedGeneralDiscount({
                              id: 'manual',
                              manual: true,
                              nombre: 'Descuento Manual ($)',
                              tipo_valor: 'MONTO_FIJO',
                              valor: selectedGeneralDiscount?.tipo_valor === 'MONTO_FIJO' ? (selectedGeneralDiscount.valor ?? 5) : 5,
                              activo: true
                            });
                            return;
                          }
                          if (discId === 'manual_sin_iva') {
                            setSelectedGeneralDiscount({
                              id: 'manual',
                              manual: true,
                              nombre: 'Descuento Sin IVA',
                              tipo_valor: 'SIN_IVA',
                              valor: 0,
                              activo: true
                            });
                            return;
                          }
                          const disc = discounts.find(d => d.id === discId);
                          if (disc) {
                            if (disc.requiere_autorizacion) {
                              setAuthDialog({
                                discount: disc,
                                onConfirm: () => {
                                  setSelectedGeneralDiscount(disc);
                                  showToast("Descuento autorizado y aplicado", "success");
                                },
                                onCancel: () => {
                                  setSelectedGeneralDiscount(null);
                                }
                              });
                            } else {
                              setSelectedGeneralDiscount(disc);
                            }
                          }
                        }}
                        {...{"size":"2","color":"gray","className":"cursor-pointer flex-1 min-w-[170px]"}}
                      >
                        <option value="">-- Sin Descuento --</option>
                        <option value="manual_porcentaje">Porcentaje (%)</option>
                        <option value="manual_monto">Monto Fijo ($)</option>
                        <option value="manual_sin_iva">Quitar IVA (Sin IVA)</option>
                        {getActiveDiscounts('VENTA').length > 0 && (
                          <optgroup label="Descuentos Predefinidos">
                            {getActiveDiscounts('VENTA').map(d => (
                              <option key={d.id} value={d.id}>
                                {d.nombre} ({d.tipo_valor === 'PORCENTAJE' ? `${d.valor}%` : (d.tipo_valor === 'SIN_IVA' ? 'Sin IVA' : `$${d.valor}`)})
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </UiSelect>

                      {(selectedGeneralDiscount?.id === 'manual' || selectedGeneralDiscount?.manual) && isEditable && (
                        <div className="flex items-center gap-1.5 shrink-0 animate-in fade-in">
                          {selectedGeneralDiscount.tipo_valor === 'PORCENTAJE' && (
                            <div className="flex items-center gap-1">
                              <UiInput
                                size="1"
                                color="gray"
                                type="number"
                                min="0"
                                max="100"
                                step="1"
                                value={selectedGeneralDiscount.valor ?? ''}
                                onChange={e => {
                                  const val = e.target.value === '' ? '' : (parseFloat(e.target.value) || 0);
                                  setSelectedGeneralDiscount(prev => ({ ...prev, valor: val }));
                                }}
                                className="w-16 text-right font-mono"
                              />
                              <UiText size="1" color="gray" weight="bold">%</UiText>
                            </div>
                          )}

                          {selectedGeneralDiscount.tipo_valor === 'MONTO_FIJO' && (
                            <div className="flex items-center gap-1">
                              <UiText size="1" color="gray" weight="bold">$</UiText>
                              <UiInput
                                size="1"
                                color="gray"
                                type="number"
                                min="0"
                                step="0.01"
                                value={selectedGeneralDiscount.valor ?? ''}
                                onChange={e => {
                                  const val = e.target.value === '' ? '' : (parseFloat(e.target.value) || 0);
                                  setSelectedGeneralDiscount(prev => ({ ...prev, valor: val }));
                                }}
                                className="w-20 text-right font-mono"
                              />
                            </div>
                          )}

                          {selectedGeneralDiscount.tipo_valor === 'SIN_IVA' && (
                            <UiText size="1" color="red" weight="bold" className="text-xs px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50">
                              -100% IVA
                            </UiText>
                          )}
                        </div>
                      )}

                      {selectedGeneralDiscount && isEditable && (
                        <button
                          type="button"
                          onClick={() => setSelectedGeneralDiscount(null)}
                          className="text-gray-400 hover:text-red-500 p-1 rounded cursor-pointer transition-colors"
                          title="Quitar descuento"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    
                    {/* Clear Cart */}
                    {isEditable && (formData.items || []).length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearItems}
                        className="rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1 shadow-none transition-all cursor-pointer"
                      >
                        <Trash2 size={12} />
                        <span>Limpiar</span>
                      </button>
                    )}
                  </div>

                  {/* Cart Table */}
                  <div className="overflow-x-auto border border-slate-200/80 rounded-2xl">
                    {(formData.items || []).length > 0 ? (
                      <UiTable className="w-full whitespace-nowrap">
                        <UiTableHeader style={{ backgroundColor: "var(--gray-2)", color: "var(--gray-12)" }}>
                          <UiTableRow>
                            <UiTableHead className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-left">Código & Producto / Detalle</UiTableHead>
                            <UiTableHead justify="center" className="px-2 py-2 text-center text-xs font-bold uppercase tracking-wider w-24">Cant.</UiTableHead>
                            <UiTableHead justify="end" className="px-2 py-2 text-right text-xs font-bold uppercase tracking-wider w-24">P. Unit.</UiTableHead>
                            {isEditable && <UiTableHead justify="center" className="px-2 py-2 text-center text-xs font-bold uppercase tracking-wider w-20 hidden sm:table-cell">Dto.</UiTableHead>}
                            <UiTableHead justify="end" className="px-3 py-2 text-right text-xs font-bold uppercase tracking-wider w-28">Subtotal</UiTableHead>
                            {isEditable && <UiTableHead justify="center" className="px-1 py-2 text-center w-10"></UiTableHead>}
                          </UiTableRow>
                        </UiTableHeader>
                        <UiTableBody>
                          {(formData.items || []).map((item, index) => {
                            const calcLine = currentCartTotals?.items?.[index] || item;
                            const lineBase = (parseFloat(item.price) || 0) * (parseInt(item.quantity) || 1);
                            const lineDiscount = calcLine.monto_descuento_linea || 0;

                            const subtotalLine = calcLine.subtotal_neto_linea ?? Math.max(0, lineBase - lineDiscount);
                            const hasDiscount = Boolean(
                              calcLine.id_descuento_aplicado || 
                              (calcLine.descuento_objeto && isDiscountScheduleActive(calcLine.descuento_objeto)) || 
                              lineDiscount > 0 || 
                              calcLine.discount_type === 'SIN_IVA'
                            );
                            return (
                              <UiTableRow key={index} className="hover:bg-[var(--gray-a2)] transition-colors">
                                {/* Producto: Código pequeño sin burbuja + Nombre del producto + Descripción editable al frente reducida */}
                                <UiTableCell className="px-3 py-1.5 text-left">
                                  {item.productId ? (
                                    <UiBox className="flex items-center gap-2 min-w-0">
                                      {/* Código de producto: números claros, font-sans */}
                                      <span 
                                        className="text-xs font-semibold text-[var(--gray-10)] shrink-0 select-none tracking-normal font-sans"
                                        title={item.sku ? `Código / SKU: ${item.sku}` : 'Sin SKU'}
                                      >
                                        {item.sku || 'S/C'}
                                      </span>

                                      {/* Nombre del producto */}
                                      <span 
                                        className="text-xs font-bold text-[var(--gray-12)] shrink-0 truncate max-w-[150px] font-sans" 
                                        title={item.name}
                                      >
                                        {item.name}
                                      </span>

                                      {/* Descripción editable reducida al frente */}
                                      {isEditable ? (
                                        <input
                                          aria-label={`Descripción en factura, línea ${index + 1}`}
                                          type="text"
                                          maxLength={300}
                                          value={item.invoiceDescription ?? ''}
                                          onChange={event => handleItemChange(index, 'invoiceDescription', event.target.value)}
                                          className="w-44 sm:w-56 max-w-[220px] h-7 text-xs px-2.5 rounded bg-[var(--gray-2)] hover:bg-[var(--gray-3)] focus:bg-[var(--color-panel-solid)] border border-transparent focus:border-[var(--blue-7)] text-[var(--gray-12)] font-sans outline-none transition-colors"
                                          title="Detalle o especificación para la factura (opcional)"
                                          placeholder="Detalle editable en factura..."
                                        />
                                      ) : (
                                        <span className="text-xs text-[var(--gray-11)] truncate block font-normal font-sans">
                                          {invoiceDescription(item)}
                                        </span>
                                      )}
                                    </UiBox>
                                  ) : (
                                    <UiSelect
                                      disabled={!isEditable}
                                      value={item.productId} 
                                      onChange={(e) => handleItemChange(index, 'productId', e.target.value)} 
                                      size="2"
                                      className="w-full"
                                    >
                                      <option value="" disabled>Seleccionar...</option>
                                      {products.filter(isSellable).map(p => (
                                        <option key={p.id} value={p.id}>{p.name} — ${Number(p.price).toFixed(2)}</option>
                                      ))}
                                    </UiSelect>
                                  )}
                                </UiTableCell>
                                
                                {/* Cantidad Stepper: Sin bordes, fondo sutil, fuente Inter semibold */}
                                <UiTableCell justify="center" className="px-2 py-1.5 text-center w-24">
                                  <div className="inline-flex items-center h-7 bg-[var(--gray-2)] rounded px-1">
                                    <button 
                                      type="button" 
                                      disabled={!isEditable} 
                                      onClick={() => {
                                        const q = parseInt(item.quantity) || 1;
                                        if (q > 1) handleItemChange(index, 'quantity', q - 1);
                                      }} 
                                      className="w-5 h-5 flex items-center justify-center rounded hover:bg-[var(--gray-4)] text-[var(--gray-11)] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 border-none bg-transparent"
                                      title="Disminuir"
                                    >
                                      -
                                    </button>
                                    <input 
                                      disabled={!isEditable} 
                                      type="number" 
                                      value={item.quantity} 
                                      min="1" 
                                      onChange={(e) => handleItemChange(index, 'quantity', Math.max(1, parseInt(e.target.value) || 1))} 
                                      className="w-8 text-center text-xs font-semibold text-[var(--gray-12)] bg-transparent border-none outline-none font-sans [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" 
                                    />
                                    <button 
                                      type="button" 
                                      disabled={!isEditable} 
                                      onClick={() => {
                                        handleItemChange(index, 'quantity', (parseInt(item.quantity) || 1) + 1);
                                      }} 
                                      className="w-5 h-5 flex items-center justify-center rounded hover:bg-[var(--gray-4)] text-[var(--gray-11)] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 border-none bg-transparent"
                                      title="Aumentar"
                                    >
                                      +
                                    </button>
                                  </div>
                                </UiTableCell>

                                {/* Precio Unitario: Sin bordes, fondo sutil, fuente Inter semibold */}
                                <UiTableCell justify="end" className="px-2 py-1.5 text-right w-24">
                                  <div className="relative inline-flex items-center justify-end h-7 bg-[var(--gray-2)] rounded px-2">
                                    <span className="text-xs font-semibold text-[var(--gray-9)] pointer-events-none mr-0.5">$</span>
                                    <input 
                                      disabled={!isEditable} 
                                      type="number" 
                                      step="0.01" 
                                      required 
                                      value={item.price} 
                                      onChange={(e) => handleItemChange(index, 'price', e.target.value)} 
                                      className="w-16 text-right font-sans font-semibold text-xs text-[var(--gray-12)] bg-transparent border-none outline-none" 
                                    />
                                  </div>
                                </UiTableCell>

                                {/* Descuento: Sin bordes, fondo sutil, fuente Inter semibold */}
                                {isEditable && (
                                  <UiTableCell justify="center" className="px-2 py-1.5 text-center w-20 hidden sm:table-cell">
                                    {hasDiscount ? (
                                      <button
                                        type="button"
                                        onClick={() => setSelectedLineItemForDiscount({ ...item, cartIndex: index })}
                                        className="inline-flex items-center justify-center gap-1 px-2 h-7 rounded text-xs font-semibold font-sans bg-[var(--red-3)] hover:bg-[var(--red-4)] text-[var(--red-11)] transition-colors cursor-pointer border-none"
                                        title="Modificar o quitar descuento"
                                      >
                                        <Percent size={11} />
                                        <span className="font-semibold font-sans">
                                          {calcLine.discount_type === 'SIN_IVA' || calcLine.descuento_objeto?.tipo_valor === 'SIN_IVA'
                                            ? `-IVA`
                                            : (calcLine.discount_type === 'PORCENTAJE' || calcLine.descuento_objeto?.tipo_valor === 'PORCENTAJE'
                                                ? `-${calcLine.discount_value || calcLine.descuento_objeto?.valor || 0}%`
                                                : `-$${lineDiscount.toFixed(2)}`)}
                                        </span>
                                      </button>
                                    ) : (
                                      <button 
                                        type="button" 
                                        onClick={() => setSelectedLineItemForDiscount({ ...item, cartIndex: index })}
                                        className="h-7 px-2.5 flex items-center justify-center rounded bg-[var(--gray-2)] hover:bg-[var(--gray-3)] text-[var(--gray-11)] hover:text-[var(--gray-12)] transition-colors cursor-pointer border-none text-xs font-semibold font-sans"
                                        title="Asignar descuento a este ítem"
                                      >
                                        <span>0%</span>
                                      </button>
                                    )}
                                  </UiTableCell>
                                )}

                                {/* Subtotal: Alineado, fuente Inter semibold */}
                                <UiTableCell 
                                  justify="end"
                                  className="px-3 py-1.5 text-right font-sans font-semibold text-xs text-[var(--gray-12)] w-28"
                                >
                                  ${subtotalLine.toFixed(2)}
                                </UiTableCell>

                                {/* Eliminar: estándar Brevo 30x30px */}
                                {isEditable && (
                                  <UiTableCell justify="center" className="px-1 py-1.5 text-center w-10">
                                    <UiButton
                                      type="button"
                                      iconOnly
                                      variant="danger"
                                      size="sm"
                                      onClick={() => handleRemoveItem(index)}
                                      className="mx-auto"
                                      title="Quitar este ítem de la factura"
                                      aria-label="Quitar ítem"
                                    >
                                      <Trash2 size={14} strokeWidth={2} />
                                    </UiButton>
                                  </UiTableCell>
                                )}
                              </UiTableRow>
                            );
                          })}
                        </UiTableBody>
                      </UiTable>
                    ) : (
                      <div className="py-12 text-center text-xs text-slate-500 bg-slate-50/50">
                        No hay productos en el carrito. Utiliza el buscador para añadir ítems.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Card 3: Datos Adicionales del Comprobante (Plegable sutil / Opcional) */}
              <div className={`bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-none ${mobileTab === 'cliente' ? 'block' : 'hidden lg:block'}`}>
                <button
                  type="button"
                  onClick={() => setShowAdditionalData(!showAdditionalData)}
                  className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-50 transition-colors cursor-pointer bg-transparent border-none"
                >
                  <div className="flex items-center gap-2.5">
                    <UiIconBadge level="kpi" tone="neutral" icon={FileText} />
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 tracking-tight">
                        Datos Adicionales del Comprobante (Opcional)
                      </h4>
                    </div>
                    {(formData.referencia || formData.description) && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB]">
                        Con información
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium">
                    <span>{showAdditionalData ? 'Ocultar' : 'Nro. Pedido, Notas'}</span>
                    <ChevronDown size={14} className={`transition-transform duration-200 ${showAdditionalData ? 'rotate-180' : ''}`} />
                  </div>
                </button>

                {showAdditionalData && (
                  <div className="p-5 pt-3 border-t border-slate-200/80 bg-slate-50/50 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs font-semibold text-slate-700 block mb-1">
                          Nro. Pedido / Ref. Externa (Opcional)
                        </label>
                        <UiInput
                          disabled={!isEditable} 
                          type="text" 
                          value={formData.referencia || ''} 
                          onChange={e => setFormData({...formData, referencia: e.target.value})} 
                          size="2"
                          className="w-full rounded-xl"
                          color="gray"
                          placeholder="Ej. OC-1024, Proforma #45 (Identificador comercial)" 
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          Número de orden de compra o pedido del cliente. No es para buscar productos.
                        </p>
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-slate-700 block mb-1">
                          Notas / Observaciones del Comprobante
                        </label>
                        <UiInput
                          disabled={!isEditable} 
                          type="text" 
                          value={formData.description || ''} 
                          onChange={e => setFormData({...formData, description: e.target.value})} 
                          size="2"
                          className="w-full rounded-xl"
                          color="gray"
                          placeholder="Notas o condiciones que se imprimirán en el documento..." 
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          Información adicional para el cliente en el RIDE o factura.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: lg:col-span-4 (Unified compact column) */}
            <UiBox {...mergeThemeProps({"className":"col-span-12 lg:col-span-4"}, {}, (mobileTab === 'pago' ? {"className":"block"} : {"className":"hidden lg:block"}))}>
              
              {/* Single Unified & Compact Card */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-none space-y-3.5 sticky top-4">
                
                {/* 1. Resumen de Totales e Impuestos */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                        <Calculator size={13} />
                      </div>
                      <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Resumen</h3>
                    </div>
                    <span className="text-[11px] text-slate-500 font-medium">
                      {formData.documentType === 'factura' ? 'Factura SRI' : formData.documentType === 'nota_venta' ? 'Nota de Venta' : formData.documentType === 'retencion' ? 'Retención' : 'Comprobante'}
                    </span>
                  </div>

                  <div className="bg-slate-50/80 border border-slate-200/70 rounded-xl p-3 space-y-1.5 text-xs">
                    <div className="flex justify-between items-center text-slate-600">
                      <span>Subtotal:</span>
                      <span className="font-semibold text-slate-900 font-mono">
                        ${formData.documentType === 'retencion' 
                          ? Number(formData.baseImponible).toFixed(2)
                          : (currentCartTotals?.subtotalBruto ?? (formData.items || []).reduce((a, it) => a + (parseFloat(it.price)||0)*(parseInt(it.quantity)||1), 0)).toFixed(2)
                        }
                      </span>
                    </div>

                    {formData.documentType !== 'retencion' && (
                      <>
                        {(currentCartTotals?.descuentosProducto > 0 || (currentCartTotals?.descuentosProductoPvp > 0)) && (
                          <div className="flex justify-between items-center text-rose-600">
                            <span>Dto. por ítem:</span>
                            <span className="font-semibold font-mono">-${(currentCartTotals.descuentosProductoPvp || currentCartTotals.descuentosProducto).toFixed(2)}</span>
                          </div>
                        )}
                        {currentCartTotals?.descuentoVenta > 0 && (
                          <div className="flex justify-between items-center text-rose-600">
                            <span>Dto. general:</span>
                            <span className="font-semibold font-mono">-${currentCartTotals.descuentoVenta.toFixed(2)}</span>
                          </div>
                        )}
                        
                        <div className="flex justify-between items-center text-slate-600 pt-1 border-t border-slate-200/60">
                          <span>Base imponible:</span>
                          <span className="font-semibold text-slate-900 font-mono">${Number(formData.baseImponible).toFixed(2)}</span>
                        </div>

                        <div className="flex justify-between items-center text-slate-600">
                          <span>IVA ({formData.ivaPorcentaje}%):</span>
                          <span className="font-semibold text-slate-900 font-mono">${Number(formData.ivaValor).toFixed(2)}</span>
                        </div>
                      </>
                    )}

                    {formData.documentType === 'retencion' && (
                      <div className="flex justify-between items-center text-amber-700">
                        <span>Total Retenido:</span>
                        <span className="font-semibold font-mono">${Number(formData.total).toFixed(2)}</span>
                      </div>
                    )}

                    <div className="border-t border-slate-200/80 pt-2 flex justify-between items-center">
                      <span className="text-xs font-extrabold text-slate-900 tracking-wide uppercase">TOTAL:</span>
                      <span className="text-xl sm:text-2xl font-extrabold text-[#1b1b1b] font-mono tracking-tight">${Number(formData.total).toFixed(2)}</span>
                    </div>
                  </div>
                </div>

                {/* 2. Medios de Pago (Omitted for retencion) */}
                {formData.documentType !== 'retencion' && (
                  <>
                    <div className="h-px bg-slate-200/80" />
                    
                    <div id="admin-payment-section" tabIndex={-1} className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                            <CreditCard size={13} />
                          </div>
                          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Forma de Pago</h3>
                        </div>
                        {(() => {
                          const totalNum = Number(formData.total) || 0;
                          const sum = (Number(payments.efectivo) || 0) + (Number(payments.transferencia) || 0) + (Number(payments.tarjeta) || 0) + (Number(payments.cruce_cuentas) || 0);
                          return (
                            <span className={`text-[11px] font-semibold font-mono ${sum >= totalNum - 0.01 && totalNum > 0 ? 'text-emerald-600' : 'text-slate-500'}`}>
                              ${sum.toFixed(2)} / ${totalNum.toFixed(2)}
                            </span>
                          );
                        })()}
                      </div>

                      <div className="grid grid-cols-4 gap-1.5">
                        {[
                          { id: 'efectivo', label: 'Efectivo', icon: DollarSign, key: 'efectivo' },
                          { id: 'transferencia', label: 'Transf.', icon: RefreshCw, key: 'transferencia' },
                          { id: 'tarjeta', label: 'Tarjeta', icon: CreditCard, key: 'tarjeta' },
                          { id: 'cruce_cuentas', label: 'Crédito', icon: User, key: 'cruce_cuentas' }
                        ].map(m => {
                          const isSelected = activePayments[m.key];
                          const isClientSelected = !!formData.thirdPartyId;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              disabled={!isClientSelected}
                              onClick={() => {
                                if (!isClientSelected) return;
                                setActivePayments(prev => {
                                  const updated = { ...prev, [m.key]: !prev[m.key] };
                                  if (!updated[m.key]) {
                                    setPayments(p => ({ ...p, [m.key]: 0 }));
                                  } else {
                                    const total = Number(formData.total) || 0;
                                    const ef = m.key === 'efectivo' ? 0 : Number(payments.efectivo) || 0;
                                    const tr = m.key === 'transferencia' ? 0 : Number(payments.transferencia) || 0;
                                    const tj = m.key === 'tarjeta' ? 0 : Number(payments.tarjeta) || 0;
                                    const cr = m.key === 'cruce_cuentas' ? 0 : Number(payments.cruce_cuentas) || 0;
                                    const remaining = Math.max(0, total - ef - tr - tj - cr);
                                    setPayments(p => ({ ...p, [m.key]: remaining > 0 ? remaining.toFixed(2) : '' }));
                                    if (m.key === 'cruce_cuentas') {
                                      const hasCred = matchedTercero?.hasCredit || (Number(matchedTercero?.creditLimit || matchedTercero?.limiteCredito || 0) > 0);
                                      if (!hasCred) {
                                        setIsCreditSetupOpen(true);
                                      } else {
                                        setIsCreditModalOpen(true);
                                      }
                                    }
                                  }
                                  return updated;
                                });
                              }}
                              className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl border transition-all cursor-pointer ${
                                !isClientSelected
                                  ? 'opacity-40 cursor-not-allowed bg-slate-50 border-slate-200 text-slate-400'
                                  : isSelected
                                  ? 'bg-[#c0ffa5] text-[#004227] border-[#a2f07f] font-bold'
                                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200/80 font-medium'
                              }`}
                            >
                              <div className={`w-7 h-7 rounded-lg flex items-center justify-center mb-1 transition-colors ${
                                !isClientSelected
                                  ? 'bg-slate-200/60 text-slate-400'
                                  : isSelected
                                  ? 'bg-[#004227] text-[#c0ffa5]'
                                  : 'bg-white text-slate-700 border border-slate-200/70'
                              }`}>
                                <m.icon size={14} />
                              </div>
                              <span className="font-semibold text-[11px] leading-none">{m.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Input Fields for Active Payments */}
                      <div className="space-y-2">
                        {activePayments.efectivo && (
                          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-2.5 space-y-1">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-800">Efectivo Recibido</span>
                              <span className="text-[11px] text-slate-500 font-medium font-mono">${(Number(payments.efectivo) || 0).toFixed(2)}</span>
                            </div>
                            <UiInput
                              disabled={!isEditable}
                              type="number"
                              step="0.01"
                              value={payments.efectivo || ''}
                              onChange={e => setPayments(prev => ({ ...prev, efectivo: e.target.value }))}
                              iconPrefix={<span className="text-slate-400 font-semibold text-xs">$</span>}
                              size="2"
                              className="w-full bg-white rounded-lg h-8"
                              placeholder="0.00"
                            />
                            {bankAccounts.length > 0 && (
                              <UiSelect
                                disabled={!isEditable}
                                value={payments.efectivoCajaId || ''}
                                onChange={e => setPayments(prev => ({ ...prev, efectivoCajaId: e.target.value }))}
                                className="w-full rounded-lg text-xs"
                              >
                                <option value="">-- Caja / Cuenta Destino (opcional) --</option>
                                {bankAccounts.map(b => (
                                  <option key={b.id} value={b.id}>
                                    {b.nombre}{b.banco ? ` (${b.banco})` : ''} — Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                                  </option>
                                ))}
                              </UiSelect>
                            )}
                          </div>
                        )}

                        {activePayments.transferencia && (
                          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-800">Transferencia</span>
                              <span className="text-[11px] text-slate-500 font-medium font-mono">${(Number(payments.transferencia) || 0).toFixed(2)}</span>
                            </div>
                            <UiInput
                              disabled={!isEditable}
                              type="number"
                              step="0.01"
                              value={payments.transferencia || ''}
                              onChange={e => setPayments(prev => ({ ...prev, transferencia: e.target.value }))}
                              iconPrefix={<span className="text-slate-400 font-semibold text-xs">$</span>}
                              size="2"
                              className="w-full bg-white rounded-lg h-8"
                              placeholder="0.00"
                            />
                            <UiSelect
                              id="admin-bank-account"
                              disabled={!isEditable}
                              value={payments.transferenciaBankId || ''}
                              onChange={e => {
                                const selBank = bankAccounts.find(b => b.id === e.target.value);
                                setPayments(prev => ({
                                  ...prev,
                                  transferenciaBankId: e.target.value,
                                  transferenciaRef: prev.transferenciaRef || (selBank ? `${selBank.banco || selBank.nombre} - ${selBank.numeroCuenta || ''}` : '')
                                }));
                              }}
                              className="w-full rounded-lg text-xs"
                            >
                              <option value="">{formData.type === 'ingreso' ? '-- Cuenta Bancaria Destino --' : '-- Cuenta Bancaria de Salida --'}</option>
                              {bankAccounts.map(b => (
                                <option key={b.id} value={b.id}>
                                  {b.banco || b.nombre} ({b.tipoCuenta || 'Cta'} {b.numeroCuenta || ''}) - Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                                </option>
                              ))}
                            </UiSelect>
                            <UiInput
                              disabled={!isEditable}
                              type="text"
                              value={payments.transferenciaRef || ''}
                              onChange={e => setPayments(prev => ({ ...prev, transferenciaRef: e.target.value }))}
                              className="w-full bg-white rounded-lg h-8 text-xs"
                              placeholder="Banco / Referencia de depósito"
                            />
                          </div>
                        )}

                        {activePayments.tarjeta && (
                          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-800">Tarjeta (Débito/Crédito)</span>
                              <span className="text-[11px] text-slate-500 font-medium font-mono">${(Number(payments.tarjeta) || 0).toFixed(2)}</span>
                            </div>
                            <UiInput
                              disabled={!isEditable}
                              type="number"
                              step="0.01"
                              value={payments.tarjeta || ''}
                              onChange={e => setPayments(prev => ({ ...prev, tarjeta: e.target.value }))}
                              iconPrefix={<span className="text-slate-400 font-semibold text-xs">$</span>}
                              size="2"
                              className="w-full bg-white rounded-lg h-8"
                              placeholder="0.00"
                            />
                            {bankAccounts.length > 0 && (
                              <UiSelect
                                disabled={!isEditable}
                                value={payments.tarjetaBankId || ''}
                                onChange={e => setPayments(prev => ({ ...prev, tarjetaBankId: e.target.value }))}
                                className="w-full rounded-lg text-xs"
                              >
                                <option value="">-- Banco donde se acredita (opcional) --</option>
                                {bankAccounts.map(b => (
                                  <option key={b.id} value={b.id}>
                                    {b.banco || b.nombre}{b.numeroCuenta ? ` (${b.numeroCuenta})` : ''} — Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                                  </option>
                                ))}
                              </UiSelect>
                            )}
                            <UiInput
                              disabled={!isEditable}
                              type="text"
                              value={payments.tarjetaRef || ''}
                              onChange={e => setPayments(prev => ({ ...prev, tarjetaRef: e.target.value }))}
                              className="w-full bg-white rounded-lg h-8 text-xs"
                              placeholder="Nro Lote / Autorización POS"
                            />
                          </div>
                        )}

                        {activePayments.cruce_cuentas && (
                          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-800">Crédito Directo (CxC)</span>
                              <span className="text-[11px] text-slate-500 font-medium font-mono">${(Number(payments.cruce_cuentas) || 0).toFixed(2)}</span>
                            </div>
                            <UiInput
                              disabled={!isEditable}
                              type="number"
                              step="0.01"
                              value={payments.cruce_cuentas || ''}
                              onChange={e => setPayments(prev => ({ ...prev, cruce_cuentas: e.target.value }))}
                              iconPrefix={<span className="text-slate-400 font-semibold text-xs">$</span>}
                              size="2"
                              className="w-full bg-white rounded-lg h-8"
                              placeholder="0.00"
                            />
                            <button
                              type="button"
                              onClick={() => setIsCreditModalOpen(true)}
                              className="w-full py-1.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-semibold text-[11px] transition-colors cursor-pointer"
                            >
                              Configurar Plazo de Crédito
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Vuelto and Cubierto metrics */}
                      {(() => {
                        const totalNum = Number(formData.total) || 0;
                        const sum = (Number(payments.efectivo) || 0) + (Number(payments.transferencia) || 0) + (Number(payments.tarjeta) || 0) + (Number(payments.cruce_cuentas) || 0);
                        const cambio = Math.max(0, sum - totalNum);
                        return (
                          <div className="grid grid-cols-2 gap-2 pt-0.5">
                            <div className={`p-2 rounded-xl border text-center ${
                              sum >= totalNum - 0.01
                                ? 'bg-[#e6fce5] border-[#ceead6] text-[#004227]'
                                : 'bg-rose-50 border-rose-200 text-rose-700'
                            }`}>
                              <span className="text-[10px] font-bold block uppercase tracking-wider">Cambio / Vuelto</span>
                              <span className="text-sm font-extrabold font-mono">${cambio.toFixed(2)}</span>
                            </div>
                            <div className="p-2 rounded-xl border border-slate-200/80 bg-slate-50/80 text-center flex flex-col justify-center">
                              <span className="text-[10px] font-bold block text-slate-500 uppercase tracking-wider">Cubierto</span>
                              <span className="text-sm font-extrabold font-mono text-slate-900">${sum.toFixed(2)}</span>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Payment Warning Banner */}
                      {(() => {
                        const totalNum = Number(formData.total) || 0;
                        const sum = (Number(payments.efectivo) || 0) + (Number(payments.transferencia) || 0) + (Number(payments.tarjeta) || 0) + (Number(payments.cruce_cuentas) || 0);
                        if (sum === 0 && totalNum > 0) {
                          return (
                            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-center gap-1.5">
                              <AlertTriangle size={13} className="text-rose-600 shrink-0" />
                              <span className="font-medium">Falta seleccionar forma de pago.</span>
                            </div>
                          );
                        }
                        if (sum < totalNum - 0.01) {
                          return (
                            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-center gap-1.5">
                              <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                              <span className="font-medium">Falta ${ (totalNum - sum).toFixed(2) } por cubrir.</span>
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>
                  </>
                )}

                {/* 3. Emisión y Acciones Finales */}
                <div className="h-px bg-slate-200/80" />

                <div className="space-y-2 pt-0.5">
                  {isEditable ? (
                    <>
                      {/* Panel Pre-Emisión SRI: Punto de emisión asegurado, cuadre al centavo y validaciones */}
                      {formData.documentType !== 'nota_venta' && (
                        <SriPreflightGuard
                          compact
                          documentType={formData.documentType}
                          emisorConfig={sriConfig || {}}
                          buyer={thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty || {}}
                          items={formData.items || []}
                          retenciones={formData.retenciones || []}
                          establecimiento={getUserAssignedEmissionPoint(authUserProfile)?.estab || formData.establecimiento || sriConfig?.establecimiento}
                          puntoEmision={getUserAssignedEmissionPoint(authUserProfile)?.ptoEmi || formData.puntoEmision || sriConfig?.puntoEmision}
                          assignedEmissionPoint={getUserAssignedEmissionPoint(authUserProfile)}
                        />
                      )}

                      {/* Emit SRI (Factura / NC / Retención / Liquidación / Guía) */}
                      {(formData.type === 'ingreso' || ['retencion', 'liquidacion', 'nota_credito', 'guia_remision'].includes(formData.documentType)) && formData.documentType !== 'nota_venta' && (
                        <>
                          <UiButton
                            type="button"
                            variant="brand"
                            size="lg"
                            onClick={handleEmitirSRI}
                            disabled={isUploading || isEmitting || isSaving}
                            className="w-full"
                          >
                            <Sparkles size={15} />
                            <span>
                              {formData.claveAcceso && !isAuthorized
                                ? 'Corregir y Reemitir Factura Electrónica (SRI)'
                                : 'Emitir Factura Electrónica (SRI)'}
                            </span>
                          </UiButton>
                          {formData.claveAcceso && !isAuthorized && (
                            <UiButton
                              type="button"
                              variant="soft-amber"
                              size="md"
                              onClick={() => recoverSriEmission(false)}
                              disabled={isUploading || isEmitting || isSaving}
                              className="w-full"
                            >
                              <RefreshCw size={14} className={isEmitting ? "animate-spin" : ""} />
                              <span>Consultar Autorización en SRI</span>
                            </UiButton>
                          )}
                        </>
                      )}

                      {/* Register Nota de Venta / Recibo */}
                      {formData.type === 'ingreso' && formData.documentType === 'nota_venta' && (
                        <UiButton
                          type="button"
                          variant="primary"
                          size="lg"
                          onClick={() => handleSave({ isFinalizingNotaVenta: true })}
                          disabled={isUploading || isEmitting || isSaving}
                          className="w-full"
                        >
                          <CheckCircle2 size={15} />
                          <span>Registrar Nota de Venta</span>
                        </UiButton>
                      )}

                      {/* Register Purchase / Gasto */}
                      {formData.type !== 'ingreso' && (
                        <UiButton
                          type="button"
                          variant="primary"
                          size="lg"
                          onClick={handleSave}
                          disabled={isUploading || isEmitting || isSaving}
                          className="w-full"
                        >
                          <CheckCircle2 size={15} />
                          <span>Registrar Compra / Gasto</span>
                        </UiButton>
                      )}

                      {/* Save Draft (Guardar Borrador) */}
                      <UiButton
                        type="button"
                        variant="secondary"
                        size="md"
                        onClick={() => handleSave({ isDraft: true })}
                        disabled={isUploading || isEmitting || isSaving}
                        className="w-full"
                      >
                        <CheckCircle2 size={14} />
                        <span>Guardar Borrador</span>
                      </UiButton>
                    </>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-center gap-2 font-medium">
                      <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                      <span>{isAuthorized ? 'Autorizado / registrado con éxito.' : isAnulado ? 'Documento anulado.' : 'Comprobante reservado. Consulte su estado en el SRI.'}</span>
                    </div>
                  )}
                </div>

                {/* SRI Live Console */}
                {(isEmitting || sriLogs.length > 0) && (
                  <div className="rounded-xl bg-[#0c1017] border border-slate-800 text-emerald-400 font-mono text-[10px] p-2.5 space-y-1 max-h-[120px] overflow-y-auto">
                    <div className="border-b border-slate-800 text-slate-400 flex items-center gap-1 pb-1 font-semibold text-[9px] uppercase tracking-wider">
                      <Terminal size={11} className="text-emerald-400" />
                      <span>Consola SRI (Ecuador)</span>
                    </div>
                    <div className="space-y-0.5 pt-0.5">
                      {sriLogs.map((log, i) => (
                        <div key={i} className="flex gap-1.5 items-start">
                          <span className="text-slate-500 shrink-0">{log.time}</span>
                          <span className={log.status === 'error' ? 'text-rose-400 font-bold' : log.status === 'success' ? 'text-emerald-400' : 'text-slate-300'}>{log.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </UiBox>
          </div>
          </UiBox>
        )}

        {/* ═══════════════════════════════════════════════════════ */}
        {/* PASO 2: PANTALLA COMPLETA DE DETALLE Y RESUMEN DE VENTA   */}
        {/* ══════════════════════════════════════════════════════════ */}
        {currentStep === 2 && (
          <div className="space-y-4 animate-in fade-in duration-300">
            {/* 1. TOP HEADER / ACTION BAR */}
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                {/* Left: Document type, code, clave de acceso, enlace RIDE */}
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-4 bg-[#0B996F] rounded-full inline-block" />
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                      Tipo de Documento: <strong className="text-[#004227]">{getDocTypeLabel()}</strong>
                    </span>
                  </div>
                  
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">CÓDIGO:</span>
                    <span className="text-lg sm:text-xl font-extrabold font-mono text-slate-900 tracking-tight">
                      {formData.documentNumber || (formData.secuencial ? `001-001-${String(formData.secuencial).padStart(9, '0')}` : 'En proceso')}
                    </span>
                  </div>

                  {/* CLAVE DE ACCESO (con botón para copiar) */}
                  {formData.claveAcceso && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px]">CLAVE DE ACCESO:</span>
                      <span className="font-mono text-slate-800 break-all bg-slate-50 border border-slate-200/80 px-2 py-0.5 rounded-lg select-all">
                        {formData.claveAcceso}
                      </span>
                      <UiButton
                        type="button"
                        iconOnly
                        variant="secondary"
                        size="sm"
                        onClick={handleCopyClave}
                        title="Copiar Clave de Acceso"
                        aria-label="Copiar Clave de Acceso"
                      >
                        {hasCopiedClave ? <Check size={14} className="text-[#0B996F]" /> : <Copy size={14} />}
                      </UiButton>
                    </div>
                  )}

                  {/* COMPARTIR ENLACE RIDE PÚBLICO (con botón para copiar) */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px]">Compartir:</span>
                    <a 
                      href={currentRideUrl} 
                      target="_blank" 
                      rel="noopener noreferrer" 
                      className="text-[#004227] hover:text-[#0B996F] underline truncate max-w-xs sm:max-w-md font-mono"
                    >
                      {currentRideUrl}
                    </a>
                    <UiButton
                      type="button"
                      iconOnly
                      variant="secondary"
                      size="sm"
                      onClick={handleCopyRideUrl}
                      title="Copiar enlace de comprobante"
                      aria-label="Copiar enlace de comprobante"
                    >
                      {hasCopiedUrl ? <Check size={14} className="text-[#0B996F]" /> : <Copy size={14} />}
                    </UiButton>
                  </div>

                  <p className="text-[11px] text-slate-400">
                    Emitido mediante WEBFIX ERP • {sriConfig.nombreComercial || sriConfig.razonSocial || 'Sistema de Facturación'}
                  </p>
                </div>

                {/* Right: Quick Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start lg:self-center">
                  {/* Descarga XML oficial */}
                  {(formData.claveAcceso || formData.xml || formData.xmlAutorizado) && (
                    <UiButton
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={downloadXMLFile}
                      title="Descargar archivo XML oficial"
                    >
                      <Download size={14} />
                      <span>XML</span>
                    </UiButton>
                  )}

                  {/* Ver / Descargar PDF RIDE */}
                  <UiButton
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={handleOpenRide}
                    title="Ver o descargar PDF / RIDE oficial"
                  >
                    <FileDown size={14} />
                    <span>PDF / RIDE</span>
                  </UiButton>

                  {/* Impresión Directa */}
                  <UiButton
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => handleDirectPrint(printFormat || 'ride')}
                    title="Impresión directa (Asistente del navegador / Windows)"
                  >
                    <Printer size={14} />
                    <span>Imprimir</span>
                  </UiButton>

                  {/* Enviar WhatsApp */}
                  <UiButton
                    type="button"
                    variant="soft"
                    size="md"
                    onClick={handleShareWhatsApp}
                    title="Compartir comprobante por WhatsApp"
                  >
                    <MessageCircle size={14} />
                    <span>WhatsApp</span>
                  </UiButton>

                  {/* Editar / Corregir si no está autorizado */}
                  {!isAuthorized && !isAnulado && (
                    <UiButton
                      type="button"
                      variant="soft-amber"
                      size="md"
                      onClick={() => setCurrentStep(1)}
                      title="Volver al formulario para editar cliente, productos o pagos"
                    >
                      <Edit2 size={14} />
                      <span>Editar y Corregir Factura</span>
                    </UiButton>
                  )}

                  {/* Nueva Venta */}
                  <UiButton
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={handleStartNewSale}
                    title="Registrar una nueva venta"
                  >
                    <Plus size={14} />
                    <span>Nueva Venta</span>
                  </UiButton>

                  {/* Volver al Historial */}
                  <UiButton
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={closeTransaction}
                    title="Volver al historial de comprobantes"
                  >
                    <ArrowLeft size={14} />
                    <span>Volver al Historial</span>
                  </UiButton>
                </div>
              </div>
            </div>

            {/* 2. MAIN INVOICE SUMMARY CARD */}
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-6">
              {/* Header Info: Client Data (Left) & Fiscal Status / Dates (Right) */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 pb-6 border-b border-slate-200/80">
                {/* Left Column: Cliente */}
                <div className="md:col-span-7 space-y-1.5 text-xs text-slate-700">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-bold text-slate-900">Cliente:</span>
                    <span className="font-bold text-slate-900 text-sm">{matchedTercero?.name || formData.thirdPartyName || 'CONSUMIDOR FINAL'}</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-bold text-slate-900">Identificación:</span>
                    <span className="font-mono text-slate-800">{matchedTercero?.ruc || formData.thirdPartyRuc || '9999999999999'}</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-bold text-slate-900">Correo:</span>
                    <span className="text-slate-600">{clientAddress || 'No registrado'}</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-bold text-slate-900">Teléfono:</span>
                    <span className="text-slate-600">{matchedTercero?.telefono || matchedTercero?.phone || matchedTercero?.telefonoContacto || formData.telefono || 'No registrado'}</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-bold text-slate-900">Dirección:</span>
                    <span className="text-slate-600">{matchedTercero?.direccion || matchedTercero?.address || formData.direccion || 'S/N'}</span>
                  </div>
                </div>

                {/* Right Column: Emission date & Status badges */}
                <div className="md:col-span-5 flex flex-col items-start md:items-end justify-start space-y-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">Fecha:</span>
                    <span className="text-slate-700">{formData.date} {formData.time || ''}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">Estado:</span>
                    {isNotaVenta ? (
                      <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold ${
                        formData.sriStatus === 'anulado'
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : 'bg-emerald-600 text-white'
                      }`}>
                        {formData.sriStatus === 'anulado' ? 'ANULADO' : 'REGISTRADO'}
                      </span>
                    ) : isAuthorized ? (
                      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-emerald-600 text-white">
                        AUTORIZADO
                      </span>
                    ) : isAnulado ? (
                      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-rose-600 text-white">
                        ANULADO
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-500 text-white">
                        PENDIENTE SRI
                      </span>
                    )}
                  </div>

                  {/* Fecha Autorizado (si es SRI autorizado) */}
                  {isAuthorized && (
                    <div className="flex items-center gap-2 text-[11px] text-slate-600">
                      <span className="font-bold text-slate-900">Fecha autorizado:</span>
                      <span>{formData.fechaAutorizacion || `${formData.date} ${formData.time || ''}`}</span>
                    </div>
                  )}

                  {/* Botón para consultar autorización o reemitir si está pendiente */}
                  {!isAuthorized && formData.claveAcceso && formData.documentType !== 'nota_venta' && (
                    <div className="flex flex-wrap items-center gap-2 mt-1.5">
                      <button
                        type="button"
                        disabled={isEmitting}
                        onClick={() => recoverSriEmission(true)}
                        className="py-1.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer shadow-none"
                        title="Desbloquear clave en SRI, firmar XML y retransmitir"
                      >
                        <RefreshCw size={12} className={isEmitting ? "animate-spin" : ""} />
                        <span>{isEmitting ? "Procesando..." : "Corregir y Reemitir al SRI"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurrentStep(1)}
                        className="py-1.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="Ir al formulario para editar cliente, productos o pagos"
                      >
                        <Edit2 size={12} />
                        <span>Editar en Formulario</span>
                      </button>
                    </div>
                  )}

                  {/* Botón para anular si está autorizado o registrado */}
                  {(isAuthorized || (isNotaVenta && !isAnulado)) && (
                    <button
                      type="button"
                      onClick={handleAnular}
                      className="text-[11px] text-rose-600 hover:text-rose-800 underline mt-1 cursor-pointer"
                    >
                      {isNotaVenta ? 'Anular Nota de Venta' : 'Anular Documento ante SRI'}
                    </button>
                  )}
                </div>
              </div>

              {/* Table of items */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-2.5 px-2 text-center w-12">#</th>
                      <th className="py-2.5 px-3">Producto / Servicio</th>
                      <th className="py-2.5 px-3 text-right">Cantidad</th>
                      <th className="py-2.5 px-3 text-right">Precio Unitario</th>
                      <th className="py-2.5 px-3 text-right">Descuento</th>
                      <th className="py-2.5 px-3 text-right">IVA</th>
                      <th className="py-2.5 px-3 text-right">SubTotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {(formData.items || []).map((item, idx) => {
                      const customDesc = invoiceDescription(item);
                      const hasDifferentDesc = customDesc && customDesc !== (item.name || item.sku);
                      const qty = Number(item.quantity || 1);
                      const price = Number(item.price || 0);
                      const disc = Number(item.discount || 0);
                      const lineSub = (qty * price) - disc;
                      const ivaRate = item.ivaPorcentaje !== undefined ? item.ivaPorcentaje : (formData.ivaPorcentaje || 15);
                      
                      return (
                        <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                          <td className="py-3 px-2 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-slate-900">{item.name || item.description || 'Producto'}</div>
                            {hasDifferentDesc && (
                              <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                ({customDesc})
                              </div>
                            )}
                            {item.sku && (
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                SKU: {item.sku}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-800">
                            {qty.toFixed(qty % 1 === 0 ? 1 : 2)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-800">
                            ${price.toFixed(2)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-600">
                            ${disc.toFixed(2)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-600">
                            {ivaRate}%
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900">
                            ${lineSub.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Lower Summary: Left (Payments & Email status) + Right (Totals) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-200/80">
                {/* Left Column: Formas de Pago & Notificaciones */}
                <div className="lg:col-span-7 space-y-4 text-xs">
                  {/* Formas de Pago */}
                  <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 space-y-2">
                    <span className="font-bold text-slate-900 block text-xs uppercase tracking-wider">
                      Formas de Pago Aplicadas:
                    </span>
                    <div className="space-y-1 text-slate-700">
                      {Number(payments.efectivo) > 0 && (
                        <div className="flex items-center justify-between">
                          <span>Efectivo:</span>
                          <strong className="font-mono">${Number(payments.efectivo).toFixed(2)}</strong>
                        </div>
                      )}
                      {Number(payments.transferencia) > 0 && (
                        <div className="flex items-center justify-between">
                          <span>Transferencia {payments.transferenciaRef ? `(Ref: ${payments.transferenciaRef})` : ''}:</span>
                          <strong className="font-mono">${Number(payments.transferencia).toFixed(2)}</strong>
                        </div>
                      )}
                      {Number(payments.tarjeta) > 0 && (
                        <div className="flex items-center justify-between">
                          <span>Tarjeta {payments.tarjetaRef ? `(Ref: ${payments.tarjetaRef})` : ''}:</span>
                          <strong className="font-mono">${Number(payments.tarjeta).toFixed(2)}</strong>
                        </div>
                      )}
                      {Number(payments.cruce_cuentas) > 0 && (
                        <div className="flex items-center justify-between">
                          <span>Crédito Directo (CxC):</span>
                          <strong className="font-mono">${Number(payments.cruce_cuentas).toFixed(2)}</strong>
                        </div>
                      )}
                      {!Number(payments.efectivo) && !Number(payments.transferencia) && !Number(payments.tarjeta) && !Number(payments.cruce_cuentas) && (
                        <div className="flex items-center justify-between">
                          <span className="capitalize">{formData.paymentMethod || 'Efectivo'}:</span>
                          <strong className="font-mono">${Number(formData.total || 0).toFixed(2)}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Observaciones adicionales si existen */}
                  {(formData.referencia || formData.description) && (
                    <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 space-y-1">
                      <span className="font-bold text-slate-900 block text-xs uppercase tracking-wider">
                        Observaciones / Referencia:
                      </span>
                      <p className="text-slate-600 text-[11.5px] leading-relaxed">
                        {formData.referencia || formData.description}
                      </p>
                    </div>
                  )}

                  {/* Estado de Notificación por Correo & Controles Rápidos */}
                  <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Mail size={15} className="text-slate-700" />
                        <span className="font-bold text-slate-900 text-xs">Notificación por Correo Electrónico</span>
                      </div>
                      {emailSending && (
                        <span className="text-[11px] text-blue-600 flex items-center gap-1 font-medium bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
                          <RefreshCw size={11} className="animate-spin" /> Enviando correo...
                        </span>
                      )}
                    </div>

                    {/* Aviso si la factura está pendiente de autorización SRI */}
                    {!isNotaVenta && formData.sriStatus === 'pendiente_sri' && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11.5px] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Clock size={13} className="shrink-0 text-amber-600 animate-pulse" />
                          <span>Verificando con el SRI. Al autorizarse se enviará automáticamente.</span>
                        </div>
                        <button
                          type="button"
                          disabled={isEmitting}
                          onClick={() => recoverSriEmission(false)}
                          className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] shrink-0 transition-colors cursor-pointer"
                        >
                          Verificar Ahora
                        </button>
                      </div>
                    )}

                    {/* Estado detallado Cliente y Emisor */}
                    <div className="text-[11.5px] text-slate-700 space-y-2">
                      {/* Fila Cliente */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-slate-900 w-14 shrink-0">Cliente:</span>
                          {clientSent ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium">
                              <CheckCircle2 size={11} className="text-emerald-600" /> Entregado a {clientAddress}
                            </span>
                          ) : clientFailed ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 font-medium" title={clientError}>
                              <AlertTriangle size={11} className="text-rose-600" /> Error: {clientError || 'Fallo de entrega'}
                            </span>
                          ) : clientAddress ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                              Registrado: {clientAddress}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Sin correo en ficha de cliente</span>
                          )}
                        </div>

                        {/* Botón de acción para el cliente */}
                        {clientAddress && (formData.sriStatus === 'autorizado' || isNotaVenta) && (
                          <button
                            type="button"
                            disabled={emailSending}
                            onClick={() => {
                              const receiver = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
                              enviarCorreoComprobante(formData, receiver, sriConfig, null, true);
                            }}
                            className="px-2 py-1 rounded bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer shadow-xs disabled:opacity-50"
                          >
                            <Send size={10} />
                            <span>{clientSent ? 'Reenviar' : 'Enviar Ahora'}</span>
                          </button>
                        )}
                      </div>

                      {/* Fila Emisor */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-slate-900 w-14 shrink-0">Emisor:</span>
                          {emitterSent ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium">
                              <CheckCircle2 size={11} className="text-emerald-600" /> Copia de respaldo enviada a {emitterAddress}
                            </span>
                          ) : emitterFailed ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 font-medium" title={emitterError}>
                              <AlertTriangle size={11} className="text-rose-600" /> Falló copia: {emitterError || 'Fallo SMTP'}
                            </span>
                          ) : !isSmtpConfigured ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                              <AlertTriangle size={11} className="text-amber-600" /> SMTP no configurado en Ajustes
                            </span>
                          ) : emitterAddress ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                              Copia configurada: {emitterAddress}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Sin correo emisor</span>
                          )}
                        </div>

                        {emitterFailed && (formData.sriStatus === 'autorizado' || isNotaVenta) && (
                          <button
                            type="button"
                            disabled={emailSending}
                            onClick={() => {
                              const receiver = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
                              enviarCorreoComprobante(formData, receiver, sriConfig, null, true);
                            }}
                            className="px-2 py-1 rounded bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer shadow-xs disabled:opacity-50"
                          >
                            <RefreshCw size={10} />
                            <span>Reintentar Copia</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Input para reenviar a correo alternativo */}
                    <div className="pt-2 border-t border-slate-200/80">
                      <div className="flex items-center gap-2">
                        <UiInput
                          type="email"
                          value={customClientEmail}
                          onChange={e => setCustomClientEmail(e.target.value)}
                          placeholder="Enviar copia a otro correo..."
                          className="flex-1 h-8 text-xs bg-white rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={emailSending || !customClientEmail || !customClientEmail.includes('@')}
                          onClick={() => {
                            const receiver = thirdParties.find(tp => tp.id === formData.thirdPartyId) || formData.thirdParty;
                            enviarCorreoComprobante(formData, receiver, sriConfig, customClientEmail, true);
                          }}
                          className="h-8 px-3 rounded-lg bg-[#1b1b1b] hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1 shrink-0 transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Send size={11} />
                          <span>Enviar</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Totales */}
                <div className="lg:col-span-5 flex flex-col justify-start">
                  <div className="space-y-2 text-xs text-slate-700 border-t lg:border-t-0 pt-3 lg:pt-0">
                    {Number(formData.ivaValor) > 0 && (
                      <div className="flex justify-between items-center py-1">
                        <span className="text-slate-500">Sub-total 15%:</span>
                        <span className="font-mono text-slate-800">${Number(formData.baseImponible || (Number(formData.total || 0) / 1.15)).toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-slate-500">Sub-total:</span>
                      <span className="font-mono text-slate-800">${Number(formData.subtotal || formData.baseImponible || 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center py-1">
                      <span className="text-slate-500">Descuento:</span>
                      <span className="font-mono text-slate-800">${Number(formData.totalDescuento || formData.totalDiscount || formData.discount || 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center py-1">
                      <span className="text-slate-500">IVA:</span>
                      <span className="font-mono text-slate-800">${Number(formData.ivaValor || 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center pt-2.5 mt-2 border-t border-slate-300">
                      <span className="text-sm font-bold text-slate-900">TOTAL:</span>
                      <span className="text-xl font-extrabold font-mono text-[#1b1b1b]">
                        ${Number(formData.total || 0).toFixed(2)}
                      </span>
                    </div>
                    {formData.type === 'ingreso' && (formData.items || []).some(i => i && i.type !== 'SERVICE' && i.inventoryType !== 'VIRTUAL') && (
                      <div className="pt-3">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const order = await ensureDispatchForSale(formData, {
                                firestore: db,
                                tenantId: appId,
                                branchName: formData.bodega || 'Bodega Central',
                                createdBy: authUserProfile?.name || usuario?.email || 'Ventas'
                              });
                              showToast(
                                order.alreadyExisted
                                  ? `Orden de despacho ya registrada (${order.status}).`
                                  : `Orden de despacho enviada a Bodega (${order.documentNumber}).`,
                                'success'
                              );
                            } catch (err) {
                              showToast(err.message || 'No se pudo generar el despacho de bodega.', 'error');
                            }
                          }}
                          className="w-full py-2 px-3 rounded-[10px] border border-[#B3F4CB] bg-[#E8FEDF] hover:bg-[#d7facc] text-[#004227] font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Package size={14} />
                          <span>Enviar a Despacho de Bodega</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* FOOTER WIZARD BAR */}
      {!isInline && (
        <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur-sm border-t border-slate-200/90 px-4 md:px-6 py-3 flex justify-between items-center">
          {/* Mobile Navigation Buttons (Step 1) */}
          {currentStep === 1 && (
            <div className="flex lg:hidden items-center justify-between w-full">
              {/* Atrás (Mobile) */}
              {mobileTab !== 'cliente' ? (
                <button
                  type="button"
                  onClick={() => setMobileTab(mobileTab === 'pago' ? 'carrito' : 'cliente')}
                  className="py-1.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft size={13} />
                  <span>Atrás</span>
                </button>
              ) : (
                <div className="w-[60px]" />
              )}

              <span className="text-xs font-bold text-slate-800">
                {mobileTab === 'cliente' ? '1. Cliente' : mobileTab === 'carrito' ? '2. Carrito' : '3. Pago'}
              </span>

              {/* Siguiente (Mobile) */}
              {mobileTab !== 'pago' ? (
                <button
                  type="button"
                  onClick={() => setMobileTab(mobileTab === 'cliente' ? 'carrito' : 'pago')}
                  className="py-1.5 px-4 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Siguiente</span>
                  <ArrowRight size={13} />
                </button>
              ) : (
                <div className="w-[75px]" />
              )}
            </div>
          )}

          {/* Desktop Navigation (original) */}
          <div className="hidden lg:flex justify-between items-center w-full">
            <button
              type="button"
              onClick={handlePrevStep}
              disabled={currentStep === 1 || isLockedInStep2}
              className={`py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-all ${
                currentStep === 1 || isLockedInStep2 ? 'opacity-0 pointer-events-none' : ''
              }`}
            >
              <ArrowLeft size={14} />
              <span>Atrás</span>
            </button>

            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Paso {currentStep} de 2
            </span>

            {currentStep < 2 ? (
              <button
                type="button"
                disabled={currentStep === 1 && isEditable && !formData.documentNumber}
                onClick={handleNextStep}
                className={`py-2 px-5 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shadow-none transition-all ${
                  currentStep === 1 && isEditable && !formData.documentNumber ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                <span>Siguiente</span>
                <ArrowRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                onClick={closeTransaction}
                className="py-2 px-5 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shadow-none transition-all"
              >
                <span>Terminar / Salir</span>
              </button>
            )}
          </div>

          {/* Mobile Navigation when in Step 2 */}
          {currentStep === 2 && (
            <div className="flex lg:hidden justify-between items-center w-full">
              <button
                type="button"
                onClick={handlePrevStep}
                disabled={isLockedInStep2}
                className={`py-1.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs flex items-center gap-1.5 cursor-pointer ${
                  isLockedInStep2 ? 'opacity-0 pointer-events-none' : ''
                }`}
              >
                <ArrowLeft size={13} />
                <span>Atrás</span>
              </button>
              
              <span className="text-xs font-bold text-slate-800">
                Paso 2 de 2
              </span>

              <button
                type="button"
                onClick={closeTransaction}
                className="py-1.5 px-4 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <span>Terminar</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* MODAL SEGUIMIENTO DE CRÉDITO / CXC */}
      {isCreditModalOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200/80">
              <div className="flex items-center gap-2.5">
                <UiIconBadge level="modal" tone="brand" icon={User} />
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Seguimiento de Cuenta por Cobrar
                </h3>
              </div>
              <UiModalCloseButton onClick={() => setIsCreditModalOpen(false)} />
            </div>

            <div className="space-y-3">
              <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3.5 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500 font-medium">Cliente:</span>
                  <span className="font-bold text-slate-900">{matchedTercero?.name || 'Cliente no seleccionado'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-500 font-medium">Cupo de Crédito:</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 font-mono">${(Number(matchedTercero?.creditLimit || matchedTercero?.limiteCredito) || 0).toFixed(2)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreditModalOpen(false);
                        setIsCreditSetupOpen(true);
                      }}
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 underline cursor-pointer"
                    >
                      Ajustar Cupo
                    </button>
                  </div>
                </div>
                <div className="flex justify-between text-rose-600">
                  <span className="font-medium">Deuda Pendiente Actual:</span>
                  <span className="font-bold font-mono">${clientDebt.toFixed(2)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200/80 pt-2 text-slate-600">
                  <span className="font-medium">Monto Venta Actual:</span>
                  <span className="font-bold text-slate-900 font-mono">${Number(formData.total).toFixed(2)}</span>
                </div>
                
                {(() => {
                  const limit = Number(matchedTercero?.creditLimit || matchedTercero?.limiteCredito) || 0;
                  const totalVenta = Number(formData.total) || 0;
                  const available = limit - clientDebt - totalVenta;
                  return (
                    <div className={`flex justify-between border-t border-slate-200/80 pt-2 font-bold ${
                      available < 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}>
                      <span>Cupo Disponible Resultante:</span>
                      <span className="font-mono">${available.toFixed(2)}</span>
                    </div>
                  );
                })()}
              </div>

              {(() => {
                const limit = Number(matchedTercero?.creditLimit || matchedTercero?.limiteCredito) || 0;
                const totalVenta = Number(formData.total) || 0;
                const available = limit - clientDebt - totalVenta;
                if (available < 0) {
                  return (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                      <AlertTriangle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">Límite de Crédito Superado</p>
                        <p className="text-[11.5px] text-rose-700 mt-0.5">La deuda actual más esta venta superan el cupo disponible del cliente en ${(Math.abs(available)).toFixed(2)}.</p>
                      </div>
                    </div>
                  );
                }
                return null;
              })()}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Fecha de Vencimiento de la Deuda</label>
                  <UiInput
                    type="date" 
                    value={creditDueDate} 
                    onChange={e => setCreditDueDate(e.target.value)} 
                    className="w-full rounded-xl bg-white" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Observaciones / Comentario de Crédito</label>
                  <UiTextarea
                    rows={3}
                    value={creditObservations} 
                    onChange={e => setCreditObservations(e.target.value)} 
                    className="resize-none w-full rounded-xl bg-white" 
                    placeholder="Ej. Crédito autorizado por gerencia..."
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80">
                <button
                  type="button" 
                  onClick={() => {
                    setIsCreditModalOpen(false);
                    setFormData(prev => ({ ...prev, paymentMethod: 'efectivo' }));
                  }} 
                  className="py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer transition-all"
                >
                  Cancelar
                </button>
                <button
                  type="button" 
                  onClick={() => setIsCreditModalOpen(false)}
                  className="py-2 px-5 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer shadow-none transition-all"
                >
                  Confirmar Crédito
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CONFIGURACION DE CREDITO EN CALIENTE */}
      {isCreditSetupOpen && matchedTercero && (
        <CreditSetupModal
          isOpen={isCreditSetupOpen}
          onClose={() => setIsCreditSetupOpen(false)}
          client={matchedTercero}
          showToast={showToast}
          onSave={async (creditData) => {
            if (db && appId && matchedTercero.id) {
              const clientRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', matchedTercero.id);
              await setDoc(clientRef, { ...creditData }, { merge: true });
              Object.assign(matchedTercero, creditData);
              const days = creditData.paymentDays || 30;
              const d = new Date();
              d.setDate(d.getDate() + days);
              setCreditDueDate(d.toISOString().split('T')[0]);
              if (creditData.creditObservations) {
                setCreditObservations(creditData.creditObservations);
              }
            }
            setIsCreditModalOpen(true);
          }}
        />
      )}

      {/* MODAL CREAR CONTACTO RAPIDO */}
      {isQuickAddOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200/80">
              <div className="flex items-center gap-2.5">
                <UiIconBadge level="modal" tone="brand" icon={User} />
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Nuevo {formData.type === 'ingreso' ? 'Cliente' : 'Proveedor'} (Rápido)
                </h3>
              </div>
              <UiModalCloseButton onClick={() => setIsQuickAddOpen(false)} />
            </div>
            
            <form onSubmit={handleQuickAddSave} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Identificación</label>
                  <UiSelect
                    value={quickAddFormData.tipoIdentificacion || 'ruc'} 
                    onChange={e => setQuickAddFormData({...quickAddFormData, tipoIdentificacion: e.target.value})} 
                    className="w-full rounded-xl"
                  >
                    <option value="ruc">RUC</option>
                    <option value="cedula">Cédula</option>
                    <option value="pasaporte">Pasaporte</option>
                  </UiSelect>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Número</label>
                  <div className="flex gap-1.5">
                    <UiInput
                      type="text" 
                      required 
                      value={quickAddFormData.ruc} 
                      onChange={e => setQuickAddFormData({...quickAddFormData, ruc: e.target.value.replace(/\s+/g, '')})} 
                      className="w-full rounded-xl bg-white" 
                      placeholder="1790000000001" 
                    />
                    <UiButton
                      type="button"
                      iconOnly
                      variant="soft"
                      size="lg"
                      disabled={isQueryingSri}
                      onClick={queryQuickAddSRI}
                      title="Consultar SRI"
                      aria-label="Consultar SRI"
                    >
                      {isQueryingSri ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />}
                    </UiButton>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Razón Social / Nombres</label>
                <UiInput
                  type="text" 
                  required 
                  value={quickAddFormData.name} 
                  onChange={e => setQuickAddFormData({...quickAddFormData, name: e.target.value})} 
                  className="w-full rounded-xl bg-white" 
                  placeholder="Ej. Juan Pérez" 
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Teléfono</label>
                <UiInput
                  type="text" 
                  value={quickAddFormData.telefono || ''} 
                  onChange={e => setQuickAddFormData({...quickAddFormData, telefono: e.target.value})} 
                  className="w-full rounded-xl bg-white" 
                  placeholder="0998765432" 
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Dirección</label>
                  <UiInput
                    type="text" 
                    value={quickAddFormData.direccion || ''} 
                    onChange={e => setQuickAddFormData({...quickAddFormData, direccion: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="Av. de los Shyris" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Ciudad</label>
                  <UiInput
                    type="text" 
                    value={quickAddFormData.ciudad || ''} 
                    onChange={e => setQuickAddFormData({...quickAddFormData, ciudad: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="Quito" 
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Correo Electrónico</label>
                <UiInput
                  type="email" 
                  value={quickAddFormData.email || ''} 
                  onChange={e => setQuickAddFormData({...quickAddFormData, email: e.target.value})} 
                  className="w-full rounded-xl bg-white" 
                  placeholder="correo@ejemplo.com" 
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80">
                <button
                  type="button" 
                  onClick={() => setIsQuickAddOpen(false)} 
                  className="py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer transition-all"
                >
                  Cancelar
                </button>
                <button
                  type="submit" 
                  className="py-2 px-5 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer shadow-none transition-all"
                >
                  Guardar y Seleccionar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CUSTOM CONFIRMATION DIALOG MODAL */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                confirmDialog.type === 'danger'
                  ? 'bg-rose-50 text-rose-600 border border-rose-200'
                  : confirmDialog.type === 'warning'
                  ? 'bg-amber-50 text-amber-600 border border-amber-200'
                  : 'bg-slate-100 text-slate-700'
              }`}>
                {confirmDialog.type === 'danger' ? (
                  <ShieldAlert size={18} />
                ) : confirmDialog.type === 'warning' ? (
                  <AlertTriangle size={18} />
                ) : (
                  <FileText size={18} />
                )}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  {confirmDialog.title}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  Acción de Seguridad Requerida
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 text-xs text-slate-700 leading-relaxed">
              {confirmDialog.message}
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              {!confirmDialog.isAlert && (
                <button
                  type="button"
                  onClick={confirmDialog.onCancel}
                  className="py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer transition-all"
                >
                  Cancelar
                </button>
              )}
              <button
                type="button"
                onClick={confirmDialog.onConfirm}
                className={`py-2 px-5 rounded-xl font-semibold text-xs cursor-pointer shadow-none transition-all ${
                  confirmDialog.type === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-[#1b1b1b] hover:bg-slate-800 text-white'
                }`}
              >
                {confirmDialog.confirmLabel || 'Aceptar / Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SaleValidationDialog
        issues={validationIssues}
        action={formData.type === 'ingreso' ? 'facturar o registrar la venta' : 'registrar el comprobante'}
        onClose={() => setValidationIssues([])}
        onNavigate={navigateToValidationIssue}
      />

      {/* POPUP BÚSQUEDA AVANZADA DE PRODUCTOS */}
      {isAdvancedSearchOpen && (
        <div className="fixed inset-0 z-[160] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl flex flex-col max-h-[85vh] space-y-4">
            {/* Header */}
            <div className="flex justify-between items-center pb-3 border-b border-slate-200/80">
              <div className="flex items-center gap-2.5">
                <UiIconBadge level="modal" tone="brand" icon={Search} />
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Búsqueda Avanzada de Productos
                </h3>
              </div>
              <UiModalCloseButton onClick={() => setIsAdvancedSearchOpen(false)} />
            </div>

            {/* Search and category filter row */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <UiInput
                  type="text" 
                  value={advSearchTerm} 
                  onChange={e => setAdvSearchTerm(e.target.value)} 
                  className="w-full rounded-xl bg-white"
                  placeholder="Buscar por nombre, SKU, barra..."
                />
                {advSearchTerm && (
                  <button 
                    type="button" 
                    onClick={() => setAdvSearchTerm('')} 
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              {(() => {
                const cats = ['all', ...new Set(products.filter(isSellable).map(p => p.categoria || p.category).filter(Boolean))];
                if (cats.length > 1) {
                  return (
                    <UiSelect
                      value={selectedCategory}
                      onChange={e => setSelectedCategory(e.target.value)}
                      className="w-auto rounded-xl"
                    >
                      <option value="all">Todas las Categorías</option>
                      {cats.filter(c => c !== 'all').map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </UiSelect>
                  );
                }
                return null;
              })()}
            </div>

            {/* Products scrollable list */}
            <div className="flex-1 overflow-y-auto space-y-2 min-h-[250px] max-h-[50vh] pr-1">
              {(() => {
                const filtered = products.filter(p => {
                  if (!isSellable(p)) return false;
                  const matchText = !advSearchTerm || 
                    p.name?.toLowerCase().includes(advSearchTerm.toLowerCase()) ||
                    p.sku?.toLowerCase().includes(advSearchTerm.toLowerCase()) ||
                    p.codigoBarras?.toLowerCase().includes(advSearchTerm.toLowerCase());
                  const matchCat = selectedCategory === 'all' || (p.categoria || p.category) === selectedCategory;
                  return matchText && matchCat;
                });

                if (filtered.length === 0) {
                  return (
                    <div className="py-12 text-center text-slate-400 text-xs italic rounded-xl border border-slate-200/80 bg-slate-50/50">
                      No se encontraron productos coincidentes.
                    </div>
                  );
                }

                return filtered.map(p => {
                  const isAlreadyInCart = (formData.items || []).some(it => it.productId === p.id);
                  const cartQty = (formData.items || []).find(it => it.productId === p.id)?.quantity || 0;

                  return (
                    <div 
                      key={p.id} 
                      className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 hover:bg-slate-100/70 transition-colors flex justify-between items-center"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-xs text-slate-900">{p.name}</p>
                          {p.category && (
                            <span className="text-[10px] font-semibold text-slate-600 bg-slate-200/80 rounded-md px-1.5 py-0.5">
                              {p.category}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {p.sku ? `SKU: ${p.sku}` : ''} {p.codigoBarras ? ` | Barra: ${p.codigoBarras}` : ''}
                          {p.stock !== undefined ? ` | Stock: ${p.stock}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-extrabold text-sm text-[#1b1b1b] font-mono">${Number(p.price).toFixed(2)}</span>
                        {isAlreadyInCart && (
                          <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 rounded-md px-2 py-0.5">
                            En Carrito ({cartQty})
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAddProductToCart(p)}
                          className="py-1.5 px-3 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer shadow-none transition-all"
                        >
                          + Añadir
                        </button>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>

            {/* Footer */}
            <div className="flex justify-end pt-3 border-t border-slate-200/80">
              <button
                type="button"
                onClick={() => setIsAdvancedSearchOpen(false)}
                className="py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer transition-all"
              >
                Volver a la Consola
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CREAR PRODUCTO RAPIDO */}
      {isQuickAddProductOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200/80">
              <div className="flex items-center gap-2.5">
                <UiIconBadge level="modal" tone="brand" icon={Package} />
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Crear Producto (Rápido)
                </h3>
              </div>
              <UiModalCloseButton onClick={() => setIsQuickAddProductOpen(false)} />
            </div>
            
            <form onSubmit={handleQuickAddProductSave} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Nombre del Producto / Servicio</label>
                <UiInput
                  type="text" 
                  required 
                  value={quickAddProductFormData.name} 
                  onChange={e => setQuickAddProductFormData({...quickAddProductFormData, name: e.target.value})} 
                  className="w-full rounded-xl bg-white" 
                  placeholder="Ej. Servicio de Mantenimiento PC" 
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">SKU / Código</label>
                  <UiInput
                    type="text" 
                    value={quickAddProductFormData.sku} 
                    onChange={e => setQuickAddProductFormData({...quickAddProductFormData, sku: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="SKU-100" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Código de Barras</label>
                  <UiInput
                    type="text" 
                    value={quickAddProductFormData.codigoBarras} 
                    onChange={e => setQuickAddProductFormData({...quickAddProductFormData, codigoBarras: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="7861000..." 
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">P. Venta ($)</label>
                  <UiInput
                    type="number" 
                    step="0.0001"
                    required 
                    value={quickAddProductFormData.price} 
                    onChange={e => setQuickAddProductFormData({...quickAddProductFormData, price: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="10.00" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Costo ($)</label>
                  <UiInput
                    type="number" 
                    step="0.0001" 
                    value={quickAddProductFormData.baseCost} 
                    onChange={e => setQuickAddProductFormData({...quickAddProductFormData, baseCost: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="6.50" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Stock Inicial</label>
                  <UiInput
                    type="number" 
                    value={quickAddProductFormData.stock} 
                    onChange={e => setQuickAddProductFormData({...quickAddProductFormData, stock: e.target.value})} 
                    className="w-full rounded-xl bg-white" 
                    placeholder="10" 
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Categoría IVA</label>
                <UiSelect
                  value={quickAddProductFormData.ivaCategory} 
                  onChange={e => setQuickAddProductFormData({...quickAddProductFormData, ivaCategory: Number(e.target.value)})} 
                  className="w-full rounded-xl"
                >
                  <option value={15}>15% IVA</option>
                  <option value={12}>12% IVA</option>
                  <option value={5}>5% IVA</option>
                  <option value={0}>0% IVA</option>
                </UiSelect>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80">
                <button
                  type="button" 
                  onClick={() => setIsQuickAddProductOpen(false)} 
                  className="py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer transition-all"
                >
                  Cancelar
                </button>
                <button
                  type="submit" 
                  className="py-2 px-5 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer shadow-none transition-all flex items-center gap-1.5"
                >
                  <Plus size={13} />
                  <span>Añadir</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printTx && (
        <RidePreviewModal 
          tx={printTx} 
          onClose={() => {
            setPrintTx(null);
            setAutoPrintDirect(false);
          }} 
          thirdParties={thirdParties} 
          db={db} 
          appId={appId}
          initialFormat={printFormat}
          autoPrint={autoPrintDirect}
        />
      )}

      {/* LINE ITEM DISCOUNT SELECTOR MODAL */}
      {selectedLineItemForDiscount && (() => {
        const available = getAvailableDiscountsForLineItem(selectedLineItemForDiscount);
        return (
          <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
            <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl flex flex-col animate-in zoom-in-95 duration-200 space-y-4">
              <div className="flex justify-between items-center pb-3 border-b border-slate-200/80">
                <div className="flex items-center gap-2.5">
                  <UiIconBadge level="modal" tone="brand" icon={Tag} />
                  <div>
                    <h3 className="text-base font-bold text-slate-900 tracking-tight">
                      Descuento / Promo de Ítem
                    </h3>
                    <p className="text-xs text-slate-500 font-medium truncate max-w-[240px]">
                      {selectedLineItemForDiscount.name}
                    </p>
                  </div>
                </div>
                <UiModalCloseButton onClick={() => setSelectedLineItemForDiscount(null)} />
              </div>

              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                {/* Descuento Manual Directo */}
                <div className="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/70 space-y-2.5">
                  <span className="text-xs font-bold text-slate-800 block">⚡ Descuento Manual Directo</span>
                  <div className="flex items-center gap-2">
                    <UiSelect
                      value={manualLineDiscType}
                      onChange={e => setManualLineDiscType(e.target.value)}
                      className="w-32 rounded-xl"
                    >
                      <option value="PORCENTAJE">% Porc.</option>
                      <option value="MONTO_FIJO">$ Monto</option>
                      <option value="SIN_IVA">Quitar IVA</option>
                    </UiSelect>
                    {manualLineDiscType !== 'SIN_IVA' ? (
                      <UiInput
                        type="number"
                        min="0"
                        step={manualLineDiscType === 'PORCENTAJE' ? '1' : '0.01'}
                        value={manualLineDiscValue}
                        onChange={e => setManualLineDiscValue(e.target.value)}
                        placeholder="0"
                        className="flex-1 font-mono rounded-xl bg-white"
                      />
                    ) : (
                      <div className="flex-1 px-2.5 py-1.5 bg-rose-50 border border-rose-200 rounded-xl text-center">
                        <span className="text-xs font-bold text-rose-700">
                          -100% IVA del ítem
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const isSinIva = manualLineDiscType === 'SIN_IVA';
                        const val = isSinIva ? 0 : (parseFloat(manualLineDiscValue) || 0);
                        if (!isSinIva && val <= 0) return;
                        const idx = selectedLineItemForDiscount.cartIndex;
                        const updated = [...(formData.items || [])];
                        updated[idx] = {
                          ...updated[idx],
                          id_descuento_aplicado: 'manual',
                          id_promocion_aplicada: '',
                          discount_value: val,
                          discount_type: manualLineDiscType,
                          itemDiscount: 0
                        };
                        setFormData(prev => ({ ...prev, items: updated }));
                        showToast(isSinIva ? "Descuento del IVA aplicado al ítem" : `Descuento manual de ${manualLineDiscType === 'PORCENTAJE' ? `${val}%` : `$${val}`} aplicado`, "success");
                        setSelectedLineItemForDiscount(null);
                        setManualLineDiscValue('');
                      }}
                      className="py-2 px-4 rounded-xl bg-[#1b1b1b] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer shadow-none transition-all shrink-0"
                    >
                      Aplicar
                    </button>
                  </div>
                </div>

                {/* Option 1: None */}
                <button
                  type="button"
                  onClick={() => {
                    const idx = selectedLineItemForDiscount.cartIndex;
                    const updated = [...(formData.items || [])];
                    updated[idx] = {
                      ...updated[idx],
                      id_descuento_aplicado: '',
                      id_promocion_aplicada: '',
                      discount_value: 0,
                      discount_type: 'PORCENTAJE',
                      itemDiscount: 0
                    };
                    setFormData(prev => ({ ...prev, items: updated }));
                    showToast("Descuento removido", "success");
                    setSelectedLineItemForDiscount(null);
                  }}
                  className={`w-full p-3 rounded-xl border text-left flex justify-between items-center cursor-pointer transition-all ${
                    !selectedLineItemForDiscount.id_descuento_aplicado
                      ? 'border-[#a2f07f] bg-[#c0ffa5]/30 text-[#004227]'
                      : 'border-slate-200/80 bg-white hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <span className="text-xs font-bold">Sin Descuento</span>
                  {!selectedLineItemForDiscount.id_descuento_aplicado && (
                    <CheckCircle2 size={15} className="text-emerald-700" />
                  )}
                </button>

                {/* Available Discounts/Promos */}
                {available.length === 0 ? (
                  <p className="text-xs text-slate-500 italic text-center py-4">No hay descuentos o promociones de producto vigentes hoy.</p>
                ) : (
                  available.map(d => {
                    const isSelected = selectedLineItemForDiscount.id_descuento_aplicado === d.id && 
                                       (d.promotionId ? selectedLineItemForDiscount.id_promocion_aplicada === d.promotionId : true);
                    return (
                      <button
                        key={d.promotionId ? `${d.id}_${d.promotionId}` : d.id}
                        type="button"
                        onClick={() => {
                          const apply = () => {
                            const idx = selectedLineItemForDiscount.cartIndex;
                            const updated = [...(formData.items || [])];
                            updated[idx] = {
                              ...updated[idx],
                              id_descuento_aplicado: d.id,
                              id_promocion_aplicada: d.promotionId || '',
                              discount_value: d.valor,
                              discount_type: d.tipo_valor,
                              descuento_objeto: d,
                              itemDiscount: d.tipo_valor === 'PORCENTAJE' ? 0 : d.valor
                            };
                            setFormData(prev => ({ ...prev, items: updated }));
                            showToast("Descuento aplicado al ítem", "success");
                            setSelectedLineItemForDiscount(null);
                          };
                          
                          if (d.requiere_autorizacion) {
                            setAuthDialog({
                              discount: d,
                              onConfirm: apply,
                              onCancel: () => {}
                            });
                          } else {
                            apply();
                          }
                        }}
                        className={`w-full p-3 rounded-xl border text-left flex justify-between items-center cursor-pointer transition-all ${
                          isSelected
                            ? 'border-[#a2f07f] bg-[#c0ffa5]/30 text-[#004227]'
                            : 'border-slate-200/80 bg-white hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="flex flex-col">
                          <span className="text-xs font-bold text-slate-900">{d.nombre}</span>
                          <span className="text-[11px] text-slate-500 mt-0.5 font-medium">
                            Valor: {d.tipo_valor === 'PORCENTAJE' ? `${d.valor}%` : `$${d.valor}`}
                            {d.requiere_autorizacion && ' • [Clave Supervisor]'}
                          </span>
                        </div>
                        {isSelected && (
                          <CheckCircle2 size={15} className="text-emerald-700" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* SUPERVISOR AUTHORIZATION MODAL */}
      {authDialog && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="w-full max-w-sm bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xl flex flex-col animate-in zoom-in-95 duration-200 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200/80">
              <div className="flex items-center gap-2.5">
                <UiIconBadge level="modal" tone="danger" icon={ShieldAlert} />
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Autorización Requerida
                </h3>
              </div>
              <UiModalCloseButton onClick={() => { authDialog.onCancel?.(); setAuthDialog(null); }} />
            </div>
            
            <p className="text-xs text-slate-600 leading-relaxed">
              El descuento <strong>{authDialog.discount.nombre}</strong> requiere clave de autorización de supervisor para ser aplicado.
            </p>
            
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">Clave de Supervisor</label>
              <UiInput
                type="password"
                required
                placeholder="Ingrese clave..."
                value={supervisorPassword}
                onChange={e => {
                  setSupervisorPassword(e.target.value);
                  setAuthError('');
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    const check = verifySupervisorPin({ pin: supervisorPassword, tenantUsers, fiscalConfig: sriConfig, currentUserProfile: authUserProfile });
                    if (check.ok) {
                      authDialog.onConfirm();
                      setAuthDialog(null);
                      setSupervisorPassword('');
                      setAuthError('');
                    } else {
                      setAuthError(check.error || 'PIN incorrecto. Solicite autorización a un supervisor.');
                    }
                  }
                }}
                className="w-full text-center rounded-xl bg-white"
                autoFocus
              />
              {authError && (
                <p className="text-xs font-bold text-rose-600 mt-1.5 animate-pulse">{authError}</p>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200/80 flex justify-end gap-2.5">
              <button
                type="button" 
                onClick={() => { authDialog.onCancel?.(); setAuthDialog(null); }} 
                className="py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs cursor-pointer transition-all"
              >
                Cancelar
              </button>
              <button
                type="button" 
                onClick={() => {
                  const check = verifySupervisorPin({ pin: supervisorPassword, tenantUsers, fiscalConfig: sriConfig, currentUserProfile: authUserProfile });
                  if (check.ok) {
                    authDialog.onConfirm();
                    setAuthDialog(null);
                    setSupervisorPassword('');
                    setAuthError('');
                  } else {
                    setAuthError(check.error || 'PIN incorrecto. Solicite autorización a un supervisor.');
                  }
                }} 
                className="py-2 px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs cursor-pointer shadow-none transition-all"
              >
                Autorizar
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );

  if (isInline) {
    return formJSX;
  }
  return createPortal(formJSX, document.body);
}
