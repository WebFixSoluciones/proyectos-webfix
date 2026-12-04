import { cancelInternalSale } from '../../services/cancelSale';
import confirmAction from '../../services/confirmDialog';
import { resolveThemeProps } from '../ui/themeProps';
import { mergeThemeProps } from '../ui/themeProps';
import PosProductCard from './PosProductCard';
import { UiBox, UiCard, UiHeading, UiText, UiLabel } from '../ui/layout';
import { UiInput, UiSelect, UiTextarea, UiButton, UiModalCloseButton } from '../ui/controls';
import { UiIconBadge } from '../ui/UiIconBadge';
import { makeCartItem, validateCartStock, isSellable, productKind, normalizeProduct, getProductPricingDisplay } from '../../services/productModel';
import { settlePayments } from '../../services/paymentModel';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createThemedPortal as createPortal } from '../ui/themePortal';
import { Search, ShoppingCart, Plus, Minus, Trash2, User, Sparkles, CheckCircle2, DollarSign, CreditCard, X, ShieldAlert, Tag, Bookmark, RefreshCw, LogOut, ArrowLeft, ChevronRight, Settings, Barcode, Zap, Eye, Keyboard, History, Download, FileText, Unlock, UserPlus, ChevronDown, Box, LayoutGrid, List, Percent, Sliders, SlidersHorizontal, Wallet, Calculator } from 'lucide-react';
import { doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs, onSnapshot } from 'firebase/firestore';
import { getAppId } from '../../firebase';
import { consultarRucSri, getEcuadorDateString, validarIdentificacion } from '../../services/sriService';
import { calculateTransactionTotals, isDiscountScheduleActive, doesPromotionMatchProduct } from '../../services/discountCalcService';
import { getCuentas } from '../../services/bancosService';
import PosCreditAuthModal from './PosCreditAuthModal';
import SaleValidationDialog from './SaleValidationDialog';
import { PosOpeningScreen, PosCashMovementsModal, PosCashCloseModal } from './PosCashModals';
import { getPosSaleIssues } from '../../services/saleValidation';
import { sriDocumentLinks } from '../../services/sriAuthorization';
import { verifySupervisorPin, getUserAssignedEmissionPoint } from '../../modules/rbac/application/rbacService';
import { normalizeEmissionPoints } from '../../modules/sri/domain/emissionPoints';
import { useAuth } from '../../contexts/AuthContext';
import BarcodeScannerModal from '../../modules/warehouse/ui/BarcodeScannerModal';
import { resolveWarehouseId } from '../../modules/warehouse/domain/warehouseModel';
import { fetchUnifiedWarehouses } from '../../modules/warehouse/infrastructure/WarehouseRepository';
import {
  computeCashRegisterArqueo,
  filterPosProducts,
  mergeCatalogProducts,
  normalizeCashMovement,
} from '../../utils/posCashHelpers';
import { calculateQuoteSummary } from '../../utils/quoteHelpers';

function sanitizeData(obj) {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) {
    return obj.map(sanitizeData);
  }
  if (typeof obj === 'object') {
    const clean = {};
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        const val = obj[key];
        if (val === undefined) {
          clean[key] = '';
        } else {
          clean[key] = sanitizeData(val);
        }
      }
    }
    return clean;
  }
  return obj;
}

const createPosDraftId = () => `pos_draft_${crypto.randomUUID()}`;

const getProductImageUrl = (p) => {
  const url = p?.imageUrl || p?.image || '';
  if (!url || url.trim() === '' || url.includes('placehold.co') || url.includes('placehold.net')) {
    return '/product.svg';
  }
  return url;
};

const BarcodeScannerIcon = ({ className = "text-[#0B996F] shrink-0", size = 18 }) => (
  <svg 
    width={size} 
    height={size} 
    viewBox="0 0 24 24" 
    fill="none" 
    {...resolveThemeProps(className)}
  >
    {/* Corners */}
    <path 
      d="M 5,9 V 7 A 2,2 0 0,1 7,5 H 9" 
      stroke="currentColor" 
      strokeWidth="2.5" 
      strokeLinecap="round" 
    />
    <path 
      d="M 15,5 H 17 A 2,2 0 0,1 19,7 V 9" 
      stroke="currentColor" 
      strokeWidth="2.5" 
      strokeLinecap="round" 
    />
    <path 
      d="M 5,15 V 17 A 2,2 0 0,0 7,19 H 9" 
      stroke="currentColor" 
      strokeWidth="2.5" 
      strokeLinecap="round" 
    />
    <path 
      d="M 15,19 H 17 A 2,2 0 0,0 19,17 V 15" 
      stroke="currentColor" 
      strokeWidth="2.5" 
      strokeLinecap="round" 
    />
    {/* Bars */}
    <rect x="7.5" y="7" width="1.5" height="10" fill="currentColor" rx="0.3" />
    <rect x="10" y="7" width="0.8" height="10" fill="currentColor" rx="0.2" />
    <rect x="11.8" y="7" width="1.2" height="10" fill="currentColor" rx="0.3" />
    <rect x="14" y="7" width="0.8" height="10" fill="currentColor" rx="0.2" />
    <rect x="15.8" y="7" width="1.5" height="10" fill="currentColor" rx="0.3" />
  </svg>
);

export default function PosView({ products: propProducts = [], thirdParties, transactions = [], discounts = [], promotions = [], showToast, db, appId: propAppId, onCheckout, onClose, isPreventaOnly, usuario = null, tenantUsers = [] }) {
  const { userProfile: posUserProfile } = useAuth();
  const appId = propAppId || getAppId();
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
  const posAudioCtxRef = useRef(null);
  const openingSessionRef = useRef(false);
  const closingSessionRef = useRef(false);
  const [liveRawProducts, setLiveRawProducts] = useState([]);
  const [liveBrands, setLiveBrands] = useState([]);
  const [tenantWarehouses, setTenantWarehouses] = useState([]);
  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);
  const defaultCashierName = posUserProfile?.name || usuario?.displayName || usuario?.email || 'Cajero Principal';
  const getSharedAudioContext = () => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!posAudioCtxRef.current || posAudioCtxRef.current.state === 'closed') {
      posAudioCtxRef.current = new AudioCtx();
    }
    if (posAudioCtxRef.current.state === 'suspended') {
      posAudioCtxRef.current.resume().catch(() => {});
    }
    return posAudioCtxRef.current;
  };
  // Configuración de visualización del POS (persistente en localStorage)
  const [posConfig, setPosConfig] = useState(() => {
    const saved = localStorage.getItem(`pos_config_${appId}`);
    const def = {
      viewType: 'grid', // 'grid' | 'list'
      showCarousel: false, // true = carrusel horizontal de categorías, false = filtros dropdowns
      cartPosition: 'right', // 'right' | 'left'
      gridColumns: 4, // 2 | 3 | 4 | 5
      barcodeMode: false, // Lector de código de barras
      expressCheckout: false, // Checkout exprés (un solo paso)
      showStock: true, // true = mostrar stock, false = ocultar
    };
    try { return saved ? { ...def, ...JSON.parse(saved) } : def; } catch { return def; }
  });

  // Estados de Caja y sincronización en vivo de catálogo de inventario
  const [dbCategories, setDbCategories] = useState([]);

  useEffect(() => {
    if (!db || !appId) return;
    const unsubProd = onSnapshot(
      collection(db, 'artifacts', appId, 'public', 'data', 'inventory_products'),
      (snap) => {
        setLiveRawProducts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => {
        console.error('Error suscribiendo inventario en vivo en POS:', err);
      }
    );
    const unsubCat = onSnapshot(
      collection(db, 'artifacts', appId, 'public', 'data', 'inventory_categories'),
      (snap) => {
        setDbCategories(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => {
        console.error('Error suscribiendo categorías en POS:', err);
      }
    );
    const unsubBrand = onSnapshot(
      collection(db, 'artifacts', appId, 'public', 'data', 'inventory_brands'),
      (snap) => {
        setLiveBrands(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => {
        console.error('Error suscribiendo marcas en POS:', err);
      }
    );
    fetchUnifiedWarehouses({ firestore: db, tenantId: appId })
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setTenantWarehouses(list);
          setOpeningForm((prev) =>
            !prev.branch || prev.branch === 'Matriz Principal' || prev.branch === 'Matriz Quito'
              ? { ...prev, branch: list[0].name || prev.branch }
              : prev
          );
        }
      })
      .catch((err) => console.warn('No se pudieron cargar bodegas para POS:', err));

    return () => {
      unsubProd();
      unsubCat();
      unsubBrand();
    };
  }, [db, appId]);

  const products = useMemo(() => {
    const normalizedLive = liveRawProducts.map((raw) =>
      normalizeProduct(raw, dbCategories, liveBrands)
    );
    return mergeCatalogProducts(propProducts, normalizedLive);
  }, [propProducts, liveRawProducts, dbCategories, liveBrands]);

  const handleRefreshCatalog = useCallback(async () => {
    if (!db || !appId || isRefreshingCatalog) return;
    setIsRefreshingCatalog(true);
    try {
      const [prodSnap, catSnap, brandSnap] = await Promise.all([
        getDocs(collection(db, 'artifacts', appId, 'public', 'data', 'inventory_products')),
        getDocs(collection(db, 'artifacts', appId, 'public', 'data', 'inventory_categories')),
        getDocs(collection(db, 'artifacts', appId, 'public', 'data', 'inventory_brands')),
      ]);
      setLiveRawProducts(prodSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setDbCategories(catSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setLiveBrands(brandSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      showToast?.(`Inventario sincronizado (${prodSnap.size} productos)`, 'success');
    } catch (err) {
      console.error('Error sincronizando inventario en POS:', err);
      showToast?.('No se pudo sincronizar el catálogo de inventario.', 'error');
    } finally {
      setIsRefreshingCatalog(false);
    }
  }, [db, appId, isRefreshingCatalog, showToast]);

  const [activeSession, setActiveSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [isOpeningSession, setIsOpeningSession] = useState(false);
  const [openingError, setOpeningError] = useState('');
  const [openingForm, setOpeningForm] = useState({
    responsible: defaultCashierName,
    initialAmount: 100,
    branch: 'Matriz Principal',
    shift: 'Mañana',
    notes: ''
  });

  useEffect(() => {
    if (defaultCashierName && defaultCashierName !== 'Cajero Principal') {
      setOpeningForm((prev) =>
        !prev.responsible || prev.responsible === 'Cajero Principal'
          ? { ...prev, responsible: defaultCashierName }
          : prev
      );
    }
  }, [defaultCashierName]);

  const [isClosingOpen, setIsClosingOpen] = useState(false);
  const [isClosingSession, setIsClosingSession] = useState(false);
  const [isSavingPartialArqueo, setIsSavingPartialArqueo] = useState(false);
  const [isCashMovementsOpen, setIsCashMovementsOpen] = useState(false);
  const [cashMovements, setCashMovements] = useState([]);
  const [denominations, setDenominations] = useState({});
  const [sessionTxs, setSessionTxs] = useState([]);
  const [closingForm, setClosingForm] = useState({
    efectivoReal: 0,
    tarjetaReal: 0,
    transferenciaReal: 0,
    cruceReal: 0,
    notes: ''
  });

  const handleExitPos = useCallback(() => {
    if (onClose) {
      onClose();
    } else {
      window.history.back();
    }
  }, [onClose]);

  // Estados de Venta POS
  const [cart, setCart] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [validationIssues, setValidationIssues] = useState([]);
  const [posDocType, setPosDocType] = useState('factura'); // 'factura' o 'nota_venta'
  const [sriConfig, setSriConfig] = useState(null);
  
  // Estados de Filtros
  const [filterBrand, setFilterBrand] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterWarehouse, setFilterWarehouse] = useState('all');
  // eslint-disable-next-line no-unused-vars
  const [filterStock, setFilterStock] = useState('all'); // 'all', 'instock'
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);

  // Estados Locales para el Buscador Modal (Declarados al nivel superior del componente)
  const [modalSearch, setModalSearch] = useState('');
  const [modalCat, setModalCat] = useState('all');
  const [modalBrand, setModalBrand] = useState('all');
  const [modalWh, setModalWh] = useState('all');
  const [modalTab, setModalTab] = useState('all'); // 'all' | 'best_sellers'

  // Descuentos
  // eslint-disable-next-line no-unused-vars
  const [discountType, setDiscountType] = useState('percent'); // 'percent' o 'fixed'
  // eslint-disable-next-line no-unused-vars
  const [discountValue, setDiscountValue] = useState(0);
  const [isDiscountOpen, setIsDiscountOpen] = useState(false);

  // Unified Discounts & Promotions state
  const [selectedGeneralDiscount, setSelectedGeneralDiscount] = useState(null);
  const [selectedLineItemForDiscount, setSelectedLineItemForDiscount] = useState(null);
  const [authDialog, setAuthDialog] = useState(null);
  const [supervisorPassword, setSupervisorPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  // eslint-disable-next-line no-unused-vars
  const [isListening, setIsListening] = useState(false);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [clientSearchTerm, setClientSearchTerm] = useState('');
  const [isClientDropdownOpen, setIsClientDropdownOpen] = useState(false);

  // checkout wizard
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState(1); // 1: Cliente, 2: Pago Combinado, 3: Resumen y Emision
  const [payments, setPayments] = useState({
    efectivo: 0,
    transferencia: 0,
    tarjeta: 0,
    cruce_cuentas: 0,
    transferenciaRef: '',
    transferenciaBankId: '',
    tarjetaRef: '',
    cruceRef: ''
  });
  const [activePayments, setActivePayments] = useState({
    efectivo: true,
    transferencia: false,
    tarjeta: false,
    cruce_cuentas: false
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const processingRef = useRef(false);
  
  // Estados para el cobro directo en una sola pantalla
  const [posPaymentMethod, setPosPaymentMethod] = useState('efectivo'); 
  const [receivedAmount, setReceivedAmount] = useState('');
  const [paymentRefCode, setPaymentRefCode] = useState('');
  const [posTransferenciaBankId, setPosTransferenciaBankId] = useState('');
  const [posEfectivoCajaId, setPosEfectivoCajaId] = useState('');
  const [bankAccounts, setBankAccounts] = useState([]);
  const [isCreditAuthOpen, setIsCreditAuthOpen] = useState(false);
  const [creditAuthData, setCreditAuthData] = useState(null);
  const [resumedDraftId, setResumedDraftId] = useState(null);

  useEffect(() => {
    let isMounted = true;
    if (db) {
      getCuentas(db, { estado: 'activo' })
        .then(accs => {
          if (!isMounted) return;
          const list = accs || [];
          setBankAccounts(list);
          const defaultCaja = list.find(a => a.tipo === 'caja');
          if (defaultCaja) setPosEfectivoCajaId(prev => prev || defaultCaja.id);
        })
        .catch(err => console.error('Error cargando cuentas bancarias en POS:', err));
    }
    return () => { isMounted = false; };
  }, [db]);
  
  // Nuevos estados para flujo Inline Bsale y encabezado compacto
  const [showPaymentScreen, setShowPaymentScreen] = useState(false);
  const [mobilePosTab, setMobilePosTab] = useState('catalog'); // 'catalog' | 'cart' en smartphones (< lg)
  const [isDocTypeDropdownOpen, setIsDocTypeDropdownOpen] = useState(false);
  const [isOptionsDropdownOpen, setIsOptionsDropdownOpen] = useState(false);

  // Quick Client Creation Modal (inside POS Checkout)
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isQueryingSri, setIsQueryingSri] = useState(false);
  const lastAutoQueriedRucRef = useRef('');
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

  // Cómputo de Totales y Descuentos con Motor Unificado
  const cartWithDiscounts = cart.map(item => {
    let disc = null;
    if (item.id_descuento_aplicado === 'manual') {
      disc = {
        id: 'manual',
        nombre: 'Descuento Manual',
        tipo_valor: item.discount_type || 'PORCENTAJE',
        valor: Number(item.discount_value || 0)
      };
    } else if (item.id_descuento_asociado) {
      disc = (discounts || []).find(d => d.id === item.id_descuento_asociado);
    }
    if (!disc && item.categoryId) {
      const cat = dbCategories.find(c => c.id === item.categoryId);
      if (cat && cat.id_descuento_asociado) {
        disc = (discounts || []).find(d => d.id === cat.id_descuento_asociado);
      }
    }
    return {
      ...item,
      descuento_objeto: item.id_descuento_aplicado === 'manual'
        ? disc
        : (item.id_descuento_aplicado ? ((discounts || []).find(d => d.id === item.id_descuento_aplicado) || item.descuento_objeto || null) : disc)
    };
  });

  const totalsResult = calculateTransactionTotals(cartWithDiscounts, selectedGeneralDiscount);

  const getSubtotal = () => totalsResult.subtotalBruto;
  const getDiscountAmount = () => totalsResult.descuentoVenta; // general discount
  const getSubtotalWithDiscount = () => totalsResult.baseImponible;
  const getIva = () => totalsResult.ivaValor;
  const getTotal = () => totalsResult.total;
  
  // Para desgloses separados
  const productDiscountsTotal = totalsResult.descuentosProducto;

  const getActiveDiscounts = (alcance) => {
    return (discounts || []).filter(d => {
      const matchAlcance = (alcance === 'VENTA')
        ? (d.alcance === 'VENTA' || d.alcance === 'GLOBAL')
        : (d.alcance === alcance);
      return matchAlcance && isDiscountScheduleActive(d);
    });
  };

  const getAvailableDiscountsForLineItem = (cartItem) => {
    const prod = products.find(p => p.id === cartItem.productId);

    const activeProductDiscounts = (discounts || []).filter(d => {
      return (d.alcance === 'PRODUCTO' || !d.alcance) && isDiscountScheduleActive(d);
    });

    const activeLinePromotions = (promotions || []).filter(p =>
      doesPromotionMatchProduct(p, prod, cartItem)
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

  // Sincronizar reactivamente los pagos según el método seleccionado en el sidebar
  useEffect(() => {
    if (isCheckoutOpen) return;
    const total = getTotal();
    if (posPaymentMethod === 'efectivo') {
      const cashVal = Number(receivedAmount) || 0;
      setPayments({
        efectivo: cashVal,
        transferencia: 0,
        tarjeta: 0,
        cruce_cuentas: 0,
        transferenciaRef: '',
        tarjetaRef: '',
        cruceRef: ''
      });
    } else if (posPaymentMethod === 'transferencia') {
      setPayments({
        efectivo: 0,
        transferencia: total,
        tarjeta: 0,
        cruce_cuentas: 0,
        transferenciaRef: paymentRefCode,
        tarjetaRef: '',
        cruceRef: ''
      });
    } else if (posPaymentMethod === 'tarjeta') {
      setPayments({
        efectivo: 0,
        transferencia: 0,
        tarjeta: total,
        cruce_cuentas: 0,
        transferenciaRef: '',
        tarjetaRef: paymentRefCode,
        cruceRef: ''
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posPaymentMethod, receivedAmount, paymentRefCode, cart, isCheckoutOpen, selectedGeneralDiscount]);

  // checkout wizard calculations
  const totalToPay = Math.round((getTotal() + Number.EPSILON) * 100) / 100;
  const paidTotal = Number(payments.efectivo) + Number(payments.transferencia) + Number(payments.tarjeta) + Number(payments.cruce_cuentas);
  const changeDue = Math.max(0, paidTotal - totalToPay);
  const remainingDue = Math.max(0, totalToPay - paidTotal);

  const getSelectedClient = () => {
    if (selectedClientId) {
      const found = thirdParties.find(tp => tp.id === selectedClientId);
      if (found) {
        const cleanRuc = String(found.ruc || '').replace(/\s+/g, '').trim();
        const cleanTipo = cleanRuc.length === 10 ? 'cedula' : (cleanRuc.length === 13 ? 'ruc' : (found.tipoIdentificacion || 'ruc'));
        return { ...found, ruc: cleanRuc, tipoIdentificacion: cleanTipo };
      }
    }
    return {
      name: 'Consumidor Final',
      ruc: '9999999999999',
      type: 'cliente',
      email: 'consumidorfinal@sri.gob.ec',
      tipoIdentificacion: 'consumidor_final',
      direccion: 'Ecuador',
      telefono: '999999999',
      tipoContribuyente: 'general'
    };
  };

  const blockCheckout = (message, target = 'payment', label = 'pago') => {
    setValidationIssues([{ target, label, message }]);
    return false;
  };

  const navigateToIssue = (target) => {
    setValidationIssues([]);
    if (target === 'client') {
      if (isCheckoutOpen) setCheckoutStep(1);
      else setShowPaymentScreen(false);
      setTimeout(() => document.getElementById('pos-client-search')?.focus(), 0);
    } else if (target === 'items') {
      setIsCheckoutOpen(false);
      setShowPaymentScreen(false);
      setTimeout(() => document.getElementById('pos-search-input')?.focus(), 0);
    } else if (target === 'payment') {
      if (isCheckoutOpen) setCheckoutStep(2);
      else setShowPaymentScreen(true);
    }
  };

  const getReadinessIssues = () => {
    const client = getSelectedClient();
    const cajero = activeSession?.responsible || usuario?.email || usuario?.nombre || usuario?.displayName || 'Cajero Principal';
    return getPosSaleIssues({
      sessionReady: isPreventaOnly || (!!activeSession && !sessionLoading), cart, selectedClientId,
      clientExists: selectedClientId === 'consumidor_final' || thirdParties.some(tp => tp.id === selectedClientId),
      client, identityValid: validarIdentificacion(client.ruc, client.tipoIdentificacion, client.isValidated || client.validado),
      total: totalToPay, documentType: posDocType, cashier: cajero
    });
  };

  // La misma validación protege el botón, el atajo F12 y la emisión final.
  const validarCobro = () => {
    const issues = getReadinessIssues();
    if (issues.length) { setValidationIssues(issues); return false; }
    return true;
  };

  const playCashRegisterSound = () => {
    try {
      const audioCtx = getSharedAudioContext();
      if (!audioCtx) return;
      
      // Ring sound: first note (high pitch)
      const osc1 = audioCtx.createOscillator();
      const gain1 = audioCtx.createGain();
      osc1.connect(gain1);
      gain1.connect(audioCtx.destination);
      
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, audioCtx.currentTime); // A5
      gain1.gain.setValueAtTime(0.15, audioCtx.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
      
      osc1.start(audioCtx.currentTime);
      osc1.stop(audioCtx.currentTime + 0.35);

      // Clank sound: metallic clank (lower pitch white noise + triangle wave)
      setTimeout(() => {
        const osc2 = audioCtx.createOscillator();
        const gain2 = audioCtx.createGain();
        osc2.connect(gain2);
        gain2.connect(audioCtx.destination);
        
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(330, audioCtx.currentTime); // E4
        gain2.gain.setValueAtTime(0.12, audioCtx.currentTime);
        gain2.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.2);
        
        osc2.start(audioCtx.currentTime);
        osc2.stop(audioCtx.currentTime + 0.25);
      }, 80);
      
      showToast("🔑 Gaveta de efectivo abierta (Simulación)", "success");
    } catch (e) {
      console.error("AudioContext error: ", e);
      showToast("🔑 Gaveta de efectivo abierta", "success");
    }
  };

  useEffect(() => {
    if (appId) {
      localStorage.setItem(`pos_config_${appId}`, JSON.stringify(posConfig));
    }
  }, [posConfig, appId]);

  const getGridColsClass = () => {
    return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter') {
      const code = searchTerm.trim();
      if (!code) return;
      
      const matched = products.find(p => 
        isSellable(p) && (
          String(p.sku).toLowerCase() === code.toLowerCase() || 
          String(p.codigoBarras || '').toLowerCase() === code.toLowerCase()
        )
      );
      
      if (matched) {
        e.preventDefault();
        if (!addToCart(matched)) return;
        setSearchTerm('');
        showToast(`Agregado: ${matched.name}`, 'success');
        
        if (posConfig.barcodeMode) {
          try {
            const context = getSharedAudioContext();
            if (!context) return;
            const osc = context.createOscillator();
            const gain = context.createGain();
            osc.connect(gain);
            gain.connect(context.destination);
            osc.frequency.value = 1200;
            gain.gain.setValueAtTime(0.08, context.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, context.currentTime + 0.08);
            osc.start();
            osc.stop(context.currentTime + 0.08);
          } catch {
            // ignore
          }
        }
      }
    }
  };

  // eslint-disable-next-line no-unused-vars
  const startVoiceSearch = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast("La búsqueda por voz no es compatible con este navegador.", "error");
      return;
    }
    
    const recognition = new SpeechRecognition();
    recognition.lang = 'es-EC';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    
    recognition.onstart = () => {
      setIsListening(true);
      try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.type = 'sine';
        oscillator.frequency.value = 600;
        gainNode.gain.setValueAtTime(0.05, audioCtx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.1);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.1);
      } catch {
        // ignore
      }
    };
    
    recognition.onresult = (event) => {
      const speechToText = event.results[0][0].transcript;
      setSearchTerm(speechToText);
      showToast(`Buscando: "${speechToText}"`, "success");
    };
    
    recognition.onerror = (err) => {
      console.error(err);
      showToast("No se pudo reconocer la voz. Intente de nuevo.", "error");
      setIsListening(false);
    };
    
    recognition.onend = () => {
      setIsListening(false);
    };
    
    recognition.start();
  };

  // Auto focus en Modo Lector de Código de Barras
  useEffect(() => {
    if (posConfig.barcodeMode) {
      const interval = setInterval(() => {
        const active = document.activeElement;
        if (isCheckoutOpen || isQuickAddOpen || isClosingOpen || isCashMovementsOpen || showPaymentScreen || isSearchModalOpen || isConfigOpen || isHistoryOpen || authDialog?.isOpen) return;
        if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) && active.id !== 'pos-search-input') {
          return;
        }
        const searchInput = document.getElementById('pos-search-input');
        if (searchInput && document.activeElement !== searchInput) {
          searchInput.focus();
        }
      }, 1500);
      return () => clearInterval(interval);
    }
  }, [posConfig.barcodeMode, isCheckoutOpen, isQuickAddOpen, isClosingOpen]);

  // Auto close dropdowns when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (!e.target.closest('.doc-type-selector-container')) {
        setIsDocTypeDropdownOpen(false);
      }
      if (!e.target.closest('.options-gear-container')) {
        setIsOptionsDropdownOpen(false);
      }
      if (!e.target.closest('.client-search-container')) {
        setIsClientDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Atajos de teclado del POS
  useEffect(() => {
    const handleGlobalShortcuts = (e) => {
      if (processingRef.current) return;
      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      const isInputActive = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag);

      if (e.key === 'Escape') {
        e.preventDefault();
        if (!isPreventaOnly && !activeSession && !sessionLoading) {
          handleExitPos();
          return;
        }
        setShowPaymentScreen(false);
        setIsShortcutsOpen(false);
        setIsHistoryOpen(false);
        setIsCheckoutOpen(false);
        setIsQuickAddOpen(false);
        setIsClosingOpen(false);
        setIsCashMovementsOpen(false);
        setIsConfigOpen(false);
        setIsOptionsDropdownOpen(false);
        setIsDocTypeDropdownOpen(false);
      }

      if (e.key === 'F2') {
        e.preventDefault();
        const searchInput = document.getElementById('pos-search-input');
        if (searchInput) searchInput.focus();
      }

      if (e.key === 'F8') {
        e.preventDefault();
        // eslint-disable-next-line react-hooks/immutability
        suspendSale();
      }

      if (e.key === 'F9') {
        e.preventDefault();
        // eslint-disable-next-line react-hooks/immutability
        resumeSale();
      }

      if (e.key === 'F12' || (e.ctrlKey && e.key === 'Enter')) {
        e.preventDefault();
        if (!validarCobro()) return;
        if (!showPaymentScreen) {
          setReceivedAmount('');
          setPosPaymentMethod('efectivo');
          setPaymentRefCode('');
          setShowPaymentScreen(true);
        } else {
          if (posPaymentMethod === 'efectivo') {
            const cashVal = receivedAmount === '' ? totalToPay : Number(receivedAmount);
            if (isNaN(cashVal) || cashVal < totalToPay) {
              blockCheckout(`El efectivo recibido no cubre el total. Faltan $${(totalToPay - (cashVal || 0)).toFixed(2)}.`);
              return;
            }
          }
          // eslint-disable-next-line react-hooks/immutability
          handleFinalCheckout();
        }
        return;
      }

      if (isInputActive && e.key !== 'F2' && e.key !== 'F12' && e.key !== 'Escape') {
        return;
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, totalToPay, showPaymentScreen, posPaymentMethod, receivedAmount, selectedClientId, posDocType, paymentRefCode, activeSession, selectedGeneralDiscount, products]);

  // Auto consulta de SRI al rellenar cédula/RUC en agregar cliente
  useEffect(() => {
    if (!isQuickAddOpen) {
      lastAutoQueriedRucRef.current = '';
      return;
    }
    const rucVal = String(quickAddFormData.ruc || '').replace(/\s+/g, '').trim();
    const type = quickAddFormData.tipoIdentificacion;
    const shouldQuery = (type === 'cedula' && rucVal.length === 10) || 
                        (type === 'ruc' && rucVal.length === 13);
                        
    if (shouldQuery && !isQueryingSri && lastAutoQueriedRucRef.current !== rucVal) {
      lastAutoQueriedRucRef.current = rucVal;
      const autoQuery = async () => {
        setIsQueryingSri(true);
        try {
          const result = await consultarRucSri(rucVal);
          setQuickAddFormData(prev => ({
            ...prev,
            ruc: result.ruc || rucVal,
            name: result.name,
            tipoIdentificacion: result.tipoIdentificacion,
            direccion: result.direccion,
            telefono: result.telefono,
            email: result.email || prev.email,
            tipoContribuyente: result.tipoContribuyente || 'general'
          }));
          showToast("Datos cargados del SRI automáticamente", "success");
        } catch (e) {
          console.warn("Auto-consulta SRI falló (silencioso):", e.message);
          // No mostramos toast en auto-query para no molestar al usuario
        } finally {
          setIsQueryingSri(false);
        }
      };
      autoQuery();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAddFormData.ruc, quickAddFormData.tipoIdentificacion, isQuickAddOpen]);

  // Cargar configuración de SRI/Empresa
  useEffect(() => {
    if (!appId || !db) return;
    const fetchSriConfig = async () => {
      try {
        const snap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'));
        if (snap.exists()) {
          const config = snap.data();
          setSriConfig(config);
          const assignedEp = getUserAssignedEmissionPoint(posUserProfile);
          const points = normalizeEmissionPoints(config).filter((ep) => ep.active !== false);
          const defaultEp = assignedEp
            ? (points.find((ep) => ep.estab === assignedEp.estab && ep.ptoEmi === assignedEp.ptoEmi) || { estab: assignedEp.estab, ptoEmi: assignedEp.ptoEmi, nombreComercial: config.nombreComercial || '' })
            : (points.find((ep) => ep.isDefault) || points[0]);
          if (defaultEp) {
            setOpeningForm((prev) => ({
              ...prev,
              estab: prev.estab || defaultEp.estab,
              ptoEmi: prev.ptoEmi || defaultEp.ptoEmi,
              emissionLabel: prev.emissionLabel || `${defaultEp.estab}-${defaultEp.ptoEmi} • ${defaultEp.nombreComercial || defaultEp.branchName || ''}`.trim()
            }));
          }
          if (config.rucActivo === false) {
            setPosDocType('nota_venta');
          }
        }
      } catch (e) {
        console.error("Error cargando config SRI en POS:", e);
      }
    };
    fetchSriConfig();
  }, [appId, db]);

  // Suscribirse a sesiones de caja activa (con protección contra bucles infinitos de carga)
  useEffect(() => {
    if (isPreventaOnly) {
      setSessionLoading(false);
      return;
    }
    if (!appId || !db) {
      setActiveSession(null);
      setSessionLoading(false);
      return;
    }

    setSessionLoading(true);
    let settled = false;
    const safetyTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        setSessionLoading(false);
      }
    }, 6000);

    const colRef = collection(db, 'artifacts', appId, 'public', 'data', 'finances_cash_sessions');
    const q = query(colRef, where('status', '==', 'abierta'));

    const unsub = onSnapshot(q, (snap) => {
      settled = true;
      clearTimeout(safetyTimer);
      if (!snap.empty) {
        const docs = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => new Date(b.openedAt || 0) - new Date(a.openedAt || 0));
        setActiveSession(docs[0]);
      } else {
        setActiveSession(null);
      }
      setSessionLoading(false);
    }, (err) => {
      settled = true;
      clearTimeout(safetyTimer);
      console.error('Error subscribing to cash sessions:', err);
      setActiveSession(null);
      setSessionLoading(false);
    });

    return () => {
      clearTimeout(safetyTimer);
      unsub();
    };
  }, [appId, db, isPreventaOnly]);

  // Suscribirse a movimientos de efectivo (entradas/salidas) de la sesión activa
  useEffect(() => {
    if (!appId || !db || !activeSession?.id) {
      setCashMovements([]);
      return;
    }
    const movCol = collection(db, 'artifacts', appId, 'public', 'data', 'finances_cash_movements');
    const q = query(movCol, where('sessionId', '==', activeSession.id));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => normalizeCashMovement({ id: d.id, ...d.data() }))
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        setCashMovements(list);
      },
      (err) => {
        console.error('Error subscribing to cash movements:', err);
      }
    );
    return unsub;
  }, [appId, db, activeSession?.id]);

  // Transacciones de la sesión actual fusionadas en tiempo real (prop global + consulta directa al abrir arqueo)
  const liveSessionTxs = useMemo(() => {
    if (!activeSession?.id) return [];
    const byId = new Map();
    for (const tx of transactions || []) {
      if (tx?.cashSessionId === activeSession.id) {
        byId.set(tx.id || `${tx.date}_${tx.total}_${byId.size}`, tx);
      }
    }
    for (const tx of sessionTxs || []) {
      if (tx?.cashSessionId === activeSession.id) {
        byId.set(tx.id || `${tx.date}_${tx.total}_${byId.size}`, tx);
      }
    }
    return Array.from(byId.values());
  }, [activeSession?.id, transactions, sessionTxs]);

  const liveArqueo = useMemo(
    () =>
      computeCashRegisterArqueo({
        session: activeSession,
        transactions: liveSessionTxs,
        movements: cashMovements,
      }),
    [activeSession, liveSessionTxs, cashMovements]
  );

  // Manejar apertura de caja (protegido contra doble clic, errores claros y activación inmediata)
  const handleOpenSession = async (e) => {
    e.preventDefault();
    if (openingSessionRef.current || isOpeningSession) return;
    setOpeningError('');
    if (!db || !appId) {
      const msg = 'No se detectó la empresa activa. Vuelve al ERP e intenta nuevamente.';
      setOpeningError(msg);
      showToast(msg, 'error');
      return;
    }
    if (activeSession?.status === 'abierta') {
      showToast('Ya existe una sesión de caja abierta.', 'warning');
      return;
    }
    const parsedInitial = Number(openingForm.initialAmount);
    if (!Number.isFinite(parsedInitial) || parsedInitial < 0 || !openingForm.responsible.trim()) {
      const msg = 'Revisa el nombre del responsable y el fondo inicial (debe ser 0 o mayor).';
      setOpeningError(msg);
      showToast(msg, 'error');
      return;
    }
    openingSessionRef.current = true;
    setIsOpeningSession(true);
    try {
      const sessionId = `session_${Date.now()}`;
      const assignedEp = getUserAssignedEmissionPoint(posUserProfile);
      const activeEstab = assignedEp?.estab || openingForm.estab || sriConfig?.establecimiento || '001';
      const activePto = assignedEp?.ptoEmi || openingForm.ptoEmi || sriConfig?.puntoEmision || '001';
      const newSession = {
        id: sessionId,
        responsible: openingForm.responsible.trim(),
        initialAmount: Math.round(parsedInitial * 100) / 100,
        branch: (openingForm.branch || 'Matriz Principal').trim(),
        estab: String(activeEstab).replace(/\D/g, '').padStart(3, '0').slice(-3),
        ptoEmi: String(activePto).replace(/\D/g, '').padStart(3, '0').slice(-3),
        emissionLabel: openingForm.emissionLabel || `${activeEstab}-${activePto}`,
        shift: openingForm.shift || 'Mañana',
        notes: (openingForm.notes || '').trim(),
        status: 'abierta',
        openedAt: new Date().toISOString(),
        openedByUid: usuario?.uid || '',
        openedByEmail: usuario?.email || '',
      };
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_cash_sessions', sessionId),
        sanitizeData(newSession)
      );
      setActiveSession(newSession);
      setSessionLoading(false);
      showToast('Caja registradora abierta con éxito', 'success');
    } catch (err) {
      console.error('Error al abrir la caja:', err);
      const detail = err?.code === 'permission-denied'
        ? 'Permisos insuficientes para abrir caja. Verifica tu sesión o plan activo.'
        : (err?.message || 'Error al abrir la caja. Intenta de nuevo.');
      setOpeningError(detail);
      showToast(detail, 'error');
    } finally {
      openingSessionRef.current = false;
      setIsOpeningSession(false);
    }
  };

  // Registrar entrada o salida de efectivo durante la sesión activa
  const handleAddCashMovement = async ({ type, category, amount, reason, reference }) => {
    if (!activeSession?.id || !db || !appId) {
      throw new Error('No hay una sesión de caja activa.');
    }
    const movement = normalizeCashMovement({
      id: `cmov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionId: activeSession.id,
      type,
      category,
      amount,
      reason,
      reference,
      createdBy: defaultCashierName,
      createdAt: new Date().toISOString(),
      status: 'activo',
    });
    await setDoc(
      doc(db, 'artifacts', appId, 'public', 'data', 'finances_cash_movements', movement.id),
      sanitizeData(movement)
    );
    showToast(
      movement.type === 'ingreso'
        ? `Entrada de efectivo registrada (+$${movement.amount.toFixed(2)})`
        : `Salida de efectivo registrada (-$${movement.amount.toFixed(2)})`,
      'success'
    );
  };

  // Anular un movimiento manual de efectivo antes del cierre
  const handleVoidCashMovement = async (mov) => {
    if (!mov?.id || !db || !appId) return;
    const confirmed = await confirmAction(
      `¿Anular esta ${mov.type === 'ingreso' ? 'entrada' : 'salida'} de efectivo por $${Number(mov.amount || 0).toFixed(2)}?`
    );
    if (!confirmed) return;
    try {
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_cash_movements', mov.id),
        sanitizeData({
          status: 'anulado',
          voidedAt: new Date().toISOString(),
          voidedBy: defaultCashierName,
        }),
        { merge: true }
      );
      showToast('Movimiento de efectivo anulado', 'success');
    } catch (err) {
      console.error('Error anulando movimiento de caja:', err);
      showToast('No se pudo anular el movimiento', 'error');
    }
  };

  // Cargar arqueo antes de cerrar caja
  const handleOpenCloseModal = async () => {
    if (!activeSession) return;
    try {
      const colRef = collection(db, 'artifacts', appId, 'public', 'data', 'finances_transactions');
      const q = query(colRef, where('cashSessionId', '==', activeSession.id));
      const snap = await getDocs(q);
      const txs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setSessionTxs(txs);

      const snapshotArqueo = computeCashRegisterArqueo({
        session: activeSession,
        transactions: txs.length > 0 ? txs : liveSessionTxs,
        movements: cashMovements,
      });

      setDenominations({});
      setClosingForm({
        efectivoReal: snapshotArqueo.expectedTotals.efectivo.toFixed(2),
        tarjetaReal: snapshotArqueo.expectedTotals.tarjeta.toFixed(2),
        transferenciaReal: snapshotArqueo.expectedTotals.transferencia.toFixed(2),
        cruceReal: snapshotArqueo.expectedTotals.cruce_cuentas.toFixed(2),
        notes: ''
      });
      setIsClosingOpen(true);
    } catch (err) {
      console.error('Error al cargar arqueo:', err);
      showToast('Error al cargar arqueo de caja', 'error');
    }
  };

  // Guardar un arqueo parcial de auditoría sin cerrar la caja
  const handleSavePartialArqueo = async (arqueoData) => {
    if (!activeSession?.id || isSavingPartialArqueo) return;
    setIsSavingPartialArqueo(true);
    try {
      const entry = {
        id: `arq_${Date.now()}`,
        createdAt: new Date().toISOString(),
        createdBy: defaultCashierName,
        expectedTotals: arqueoData.expectedTotals,
        reconciliation: arqueoData.realTotals,
        differences: arqueoData.differences,
        cashMovements: arqueoData.cashMovements,
        denominations,
        status: arqueoData.status,
        notes: closingForm.notes || '',
      };
      const prevList = Array.isArray(activeSession.partialArqueos) ? activeSession.partialArqueos : [];
      const updatedList = [...prevList, entry];
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_cash_sessions', activeSession.id),
        sanitizeData({
          partialArqueos: updatedList,
          lastArqueoAt: entry.createdAt,
        }),
        { merge: true }
      );
      setActiveSession((prev) => (prev ? { ...prev, partialArqueos: updatedList, lastArqueoAt: entry.createdAt } : prev));
      showToast('Arqueo parcial registrado sin cerrar la caja', 'success');
    } catch (err) {
      console.error('Error guardando arqueo parcial:', err);
      showToast('No se pudo guardar el arqueo parcial', 'error');
    } finally {
      setIsSavingPartialArqueo(false);
    }
  };

  // Imprimir comprobante de Arqueo / Cierre de Caja
  const handlePrintCashReport = (arqueoData) => {
    if (!activeSession) return;
    const win = window.open('', '_blank', 'width=420,height=720');
    if (!win) {
      showToast('Permite las ventanas emergentes para imprimir el reporte.', 'warning');
      return;
    }
    const activeMovs = cashMovements.filter((m) => m.status !== 'anulado');
    const movRows = activeMovs
      .map(
        (m) =>
          `<tr><td>${m.type === 'ingreso' ? 'ENT' : 'SAL'} - ${String(m.reason || m.category).replace(/</g, '&lt;')}</td><td style="text-align:right;font-family:monospace">${m.type === 'ingreso' ? '+' : '-'}$${Number(m.amount).toFixed(2)}</td></tr>`
      )
      .join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Arqueo de Caja</title>
      <style>
        body{font-family:system-ui,-apple-system,sans-serif;font-size:12px;color:#111;padding:16px;max-width:340px;margin:0 auto;}
        h2{margin:0 0 4px;font-size:15px;text-align:center;}
        .muted{color:#555;font-size:11px;text-align:center;margin-bottom:10px;}
        hr{border:0;border-top:1px dashed #999;margin:10px 0;}
        table{width:100%;border-collapse:collapse;}
        td{padding:3px 0;vertical-align:top;}
        .r{text-align:right;font-family:monospace;}
        .b{font-weight:700;}
      </style></head><body>
      <h2>ARQUEO / CIERRE DE CAJA POS</h2>
      <div class="muted">${String(activeSession.branch || '').replace(/</g, '&lt;')} • Turno ${String(activeSession.shift || '').replace(/</g, '&lt;')}</div>
      <table>
        <tr><td>Cajero:</td><td class="r b">${String(activeSession.responsible || '').replace(/</g, '&lt;')}</td></tr>
        <tr><td>Apertura:</td><td class="r">${new Date(activeSession.openedAt).toLocaleString('es-EC')}</td></tr>
        <tr><td>Impreso:</td><td class="r">${new Date().toLocaleString('es-EC')}</td></tr>
        <tr><td>Ventas válidas:</td><td class="r">${arqueoData.validSalesCount}</td></tr>
      </table>
      <hr/>
      <table>
        <tr><td>Fondo inicial</td><td class="r">$${arqueoData.initialAmount.toFixed(2)}</td></tr>
        <tr><td>Ventas en efectivo</td><td class="r">$${arqueoData.salesByMethod.efectivo.toFixed(2)}</td></tr>
        <tr><td>+ Entradas efectivo</td><td class="r">+$${arqueoData.cashMovements.entries.toFixed(2)}</td></tr>
        <tr><td>- Salidas efectivo</td><td class="r">-$${arqueoData.cashMovements.withdrawals.toFixed(2)}</td></tr>
        <tr class="b"><td>Efectivo esperado</td><td class="r">$${arqueoData.expectedTotals.efectivo.toFixed(2)}</td></tr>
        <tr><td>Efectivo contado</td><td class="r">$${arqueoData.realTotals.efectivo.toFixed(2)}</td></tr>
        <tr><td>Tarjeta (esp / real)</td><td class="r">$${arqueoData.expectedTotals.tarjeta.toFixed(2)} / $${arqueoData.realTotals.tarjeta.toFixed(2)}</td></tr>
        <tr><td>Transferencia (esp / real)</td><td class="r">$${arqueoData.expectedTotals.transferencia.toFixed(2)} / $${arqueoData.realTotals.transferencia.toFixed(2)}</td></tr>
        <tr><td>Crédito / Cruce (esp / real)</td><td class="r">$${arqueoData.expectedTotals.cruce_cuentas.toFixed(2)} / $${arqueoData.realTotals.cruce_cuentas.toFixed(2)}</td></tr>
      </table>
      <hr/>
      <table>
        <tr class="b"><td>DIFERENCIA TOTAL (${arqueoData.status.toUpperCase()})</td><td class="r">${arqueoData.differences.total >= 0 ? '+' : ''}$${arqueoData.differences.total.toFixed(2)}</td></tr>
      </table>
      ${movRows ? `<hr/><div class="b" style="margin-bottom:4px">Movimientos de Efectivo (${activeMovs.length})</div><table>${movRows}</table>` : ''}
      ${closingForm.notes ? `<hr/><div><span class="b">Obs:</span> ${String(closingForm.notes).replace(/</g, '&lt;')}</div>` : ''}
      <script>window.onload=function(){window.print();}</script>
    </body></html>`;
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  // Cerrar caja definitivamente
  const handleCloseSession = async (e) => {
    e.preventDefault();
    if (closingSessionRef.current || isClosingSession || !activeSession?.id) return;
    closingSessionRef.current = true;
    setIsClosingSession(true);
    try {
      const finalArqueo = computeCashRegisterArqueo({
        session: activeSession,
        transactions: liveSessionTxs,
        movements: cashMovements,
        counted: closingForm,
      });

      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_cash_sessions', activeSession.id), sanitizeData({
        status: 'cerrada',
        closedAt: new Date().toISOString(),
        closedBy: defaultCashierName,
        validSalesCount: finalArqueo.validSalesCount,
        salesByMethod: finalArqueo.salesByMethod,
        cashMovementsSummary: finalArqueo.cashMovements,
        denominations,
        expectedTotals: finalArqueo.expectedTotals,
        reconciliation: finalArqueo.realTotals,
        differences: finalArqueo.differences,
        reconciliationStatus: finalArqueo.status,
        closingNotes: (closingForm.notes || '').trim(),
      }), { merge: true });

      showToast('Caja registradora cerrada y cuadre guardado con éxito', 'success');
      setIsClosingOpen(false);
      setIsCashMovementsOpen(false);
      setActiveSession(null);
      setCashMovements([]);
      setSessionTxs([]);
    } catch (err) {
      console.error('Error al cerrar caja:', err);
      showToast(err?.message || 'Error al cerrar caja', 'error');
    } finally {
      closingSessionRef.current = false;
      setIsClosingSession(false);
    }
  };

  // Dinamizar listas de filtros
  const brands = ['all', ...new Set(products.map(p => p.marca).filter(Boolean))];
  // eslint-disable-next-line no-unused-vars
  const categories = ['all', ...new Set(products.map(p => p.categoria).filter(Boolean))];
  const warehouses = ['all', ...new Set(products.map(p => p.bodega).filter(Boolean))];

  const addToCart = product => {
    if (isProcessing) return false;
    try {
      const existing = cart.find(item => item.productId === product.id);
      const next = existing ? cart.map(item => item.productId === product.id ? { ...item, quantity: Number(item.quantity) + 1 } : item) : [...cart, makeCartItem(product)];
      validateCartStock(next, products);
      setCart(next);
      return true;
    } catch (error) { showToast(error.message, 'error'); return false; }
  };
  const removeFromCart = productId => { if (!isProcessing) setCart(cart.filter(item => item.productId !== productId)); };
  const updateQuantity = (productId, change) => {
    if (isProcessing) return;
    const next = cart.map(item => item.productId === productId ? { ...item, quantity: Number(item.quantity) + change } : item).filter(item => item.quantity > 0);
    try { validateCartStock(next, products); setCart(next); } catch (error) { showToast(error.message, 'error'); }
  };

  // Guardar / Suspender ventas (Borrador)
  const suspendSale = async () => {
    if (processingRef.current) return;
    if (cart.length === 0) {
      showToast("El carrito está vacío para guardar borrador", "error");
      return;
    }

    try {
      const client = getSelectedClient();
      let clientDocId = selectedClientId;
      if (!clientDocId || clientDocId === 'consumidor_final') {
        const cf = thirdParties.find(tp => tp.ruc === '9999999999999');
        clientDocId = cf?.id || 'consumidor_final';
      }

      const draftDocId = resumedDraftId || createPosDraftId();
      const draftData = {
        id: draftDocId,
        type: 'ingreso',
        date: getEcuadorDateString(),
        documentType: posDocType || 'factura',
        documentNumber: '',
        secuencial: '',
        thirdPartyId: clientDocId,
        thirdParty: client,
        category: 'ventas',
        currency: 'USD',
        baseImponible: Number(getSubtotalWithDiscount().toFixed(2)),
        ivaPorcentaje: 15,
        ivaValor: Number(getIva().toFixed(2)),
        retencionFuente: 0,
        retencionIva: 0,
        total: Number(totalToPay.toFixed(2)),
        paymentMethod: posPaymentMethod || 'efectivo',
        paymentStatus: 'pendiente',
        sriStatus: 'borrador',
        items: totalsResult?.items || cart,
        generalDiscount: selectedGeneralDiscount,
        posCheckoutOrigin: true,
        isPOS: !isPreventaOnly,
        isPreventa: !!isPreventaOnly,
        bodega: activeSession?.branch || 'Bodega Central',
        branchId: resolveWarehouseId(activeSession?.branch || 'Bodega Central'),
        establecimiento: activeSession?.estab || sriConfig?.establecimiento || '001',
        puntoEmision: activeSession?.ptoEmi || sriConfig?.puntoEmision || '001',
        cashSessionId: isPreventaOnly ? '' : (activeSession?.id || ''),
        financialSyncStatus: 'pending',
        createdAt: new Date().toISOString()
      };

      if (db && appId) {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', draftDocId), sanitizeData(draftData));
      }

      const localData = { 
        cart, 
        selectedClientId, 
        selectedGeneralDiscount, 
        posDocType, 
        draftDocId 
      };
      localStorage.setItem(`suspended_pos_sale_${appId}`, JSON.stringify(localData));

      setCart([]);
      setSelectedClientId('');
      setResumedDraftId(null);
      setShowPaymentScreen(false);
      showToast("Venta guardada como borrador", "success");
    } catch (error) {
      console.error("Error al guardar borrador en POS:", error);
      showToast("Error al guardar el borrador", "error");
    }
  };

  const resumeSale = () => {
    if (processingRef.current) return;
    if (cart.length) { showToast('Suspende o completa la venta actual antes de recuperar otra.', 'warning'); return; }
    const dataStr = localStorage.getItem(`suspended_pos_sale_${appId}`);
    if (!dataStr) {
      showToast("No hay ninguna venta suspendida", "error");
      return;
    }
    let data;
    try { data = JSON.parse(dataStr); if (!Array.isArray(data.cart)) throw new Error(); } catch { showToast('No se pudo recuperar la venta suspendida.', 'error'); return; }
    setSelectedGeneralDiscount(data.selectedGeneralDiscount || null);
    setPosDocType(data.posDocType || 'factura');
    setCart(data.cart || []);
    setSelectedClientId(data.selectedClientId || '');
    if (data.draftDocId) {
      setResumedDraftId(data.draftDocId);
    }
    localStorage.removeItem(`suspended_pos_sale_${appId}`);
    showToast("Venta suspendida recuperada", "success");
  };

  const hasSuspendedSale = localStorage.getItem(`suspended_pos_sale_${appId}`) !== null;

  // Checkout Finalizado
  const handleFinalCheckout = async () => {
    if (posDocType === 'cotizacion') {
      await handleCreateQuote();
      return;
    }
    if (processingRef.current || !validarCobro()) return;
    try { validateCartStock(cart, products); } catch (error) { blockCheckout(error.message, 'items', 'productos'); return; }

    if (showPaymentScreen && posPaymentMethod === 'efectivo') {
      const cashVal = receivedAmount === '' ? totalToPay : Number(receivedAmount);
      if (isNaN(cashVal) || cashVal < totalToPay) {
        blockCheckout(`El efectivo recibido ($${(cashVal || 0).toFixed(2)}) no cubre el total ($${totalToPay.toFixed(2)}).`);
        return;
      }
    }

    if (isCheckoutOpen && remainingDue > 0.009) {
      blockCheckout(`Faltan $${remainingDue.toFixed(2)} para completar el pago.`);
      return;
    }

    processingRef.current = true;
    setIsProcessing(true);
    try {
      const settlement = settlePayments(totalToPay, isCheckoutOpen ? payments : { [posPaymentMethod]: posPaymentMethod === 'efectivo' ? (receivedAmount === '' ? totalToPay : receivedAmount) : totalToPay }, isCheckoutOpen ? activePayments : null);
      const client = getSelectedClient();
      let clientDocId = selectedClientId;
      if (selectedClientId === 'consumidor_final') {
        const cf = thirdParties.find(tp => tp.ruc === '9999999999999');
        if (cf) {
          clientDocId = cf.id;
        } else {
          clientDocId = 'consumidor_final';
          await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', clientDocId), sanitizeData({
            id: clientDocId,
            ...client,
            isValidated: true,
            validado: true,
            updatedAt: new Date().toISOString()
          }));
        }
      }

      // Determinar método de pago dominante
      let pMethod = posPaymentMethod || 'efectivo';
      if (isCheckoutOpen) {
        pMethod = 'transferencia';
        if (payments.efectivo >= payments.tarjeta && payments.efectivo >= payments.transferencia && payments.efectivo >= payments.cruce_cuentas) pMethod = 'efectivo';
        else if (payments.tarjeta >= payments.efectivo && payments.tarjeta >= payments.transferencia && payments.tarjeta >= payments.cruce_cuentas) pMethod = 'tarjeta';
        else if (payments.cruce_cuentas >= payments.efectivo && payments.cruce_cuentas >= payments.tarjeta && payments.cruce_cuentas >= payments.transferencia) pMethod = 'cruce_cuentas';
      }

      const invoiceData = {
        ...(resumedDraftId ? { id: resumedDraftId } : {}),
        type: 'ingreso',
        date: getEcuadorDateString(),
        documentType: posDocType,
        thirdPartyId: clientDocId,
        thirdParty: client,
        category: 'ventas',
        currency: 'USD',
        baseImponible: Number(getSubtotalWithDiscount().toFixed(2)),
        ivaPorcentaje: 15,
        ivaValor: Number(getIva().toFixed(2)),
        retencionFuente: 0,
        retencionIva: 0,
        total: Number(totalToPay.toFixed(2)),
        paymentMethod: pMethod,
        paymentStatus: isPreventaOnly ? 'pendiente' : 'pagado',
        sriStatus: 'pendiente',
        items: totalsResult.items,
        generalDiscount: selectedGeneralDiscount,
        posCheckoutOrigin: true,
        isPOS: !isPreventaOnly,
        isPreventa: !!isPreventaOnly,
        bodega: activeSession?.branch || 'Bodega Central',
        branchId: resolveWarehouseId(activeSession?.branch || 'Bodega Central'),
        establecimiento: activeSession?.estab || sriConfig?.establecimiento || '001',
        puntoEmision: activeSession?.ptoEmi || sriConfig?.puntoEmision || '001',
        cashSessionId: isPreventaOnly ? '' : (activeSession?.id || ''),
        paymentsBreakdown: isCheckoutOpen ? {
          efectivo: Number(payments.efectivo),
          transferencia: Number(payments.transferencia),
          tarjeta: Number(payments.tarjeta),
          cruce_cuentas: Number(payments.cruce_cuentas)
        } : {
          efectivo: pMethod === 'efectivo' ? Number(totalToPay.toFixed(2)) : 0,
          transferencia: pMethod === 'transferencia' ? Number(totalToPay.toFixed(2)) : 0,
          tarjeta: pMethod === 'tarjeta' ? Number(totalToPay.toFixed(2)) : 0,
          cruce_cuentas: pMethod === 'cruce_cuentas' ? Number(totalToPay.toFixed(2)) : 0
        },
        transferenciaBankId: isCheckoutOpen ? payments.transferenciaBankId : (pMethod === 'transferencia' ? posTransferenciaBankId : ''),
        tarjetaBankId: isCheckoutOpen ? (payments.tarjetaBankId || '') : (pMethod === 'tarjeta' ? posTransferenciaBankId : ''),
        efectivoCajaId: isCheckoutOpen ? (payments.efectivoCajaId || posEfectivoCajaId) : (pMethod === 'efectivo' ? posEfectivoCajaId : ''),
        cuentaBancariaId: isCheckoutOpen
          ? (payments.transferenciaBankId || payments.tarjetaBankId || payments.efectivoCajaId || posEfectivoCajaId || '')
          : (pMethod === 'efectivo' ? posEfectivoCajaId : (pMethod === 'transferencia' || pMethod === 'tarjeta' ? posTransferenciaBankId : '')),
        transferenciaRef: isCheckoutOpen ? payments.transferenciaRef : (pMethod === 'transferencia' ? paymentRefCode : ''),
        tarjetaRef: isCheckoutOpen ? payments.tarjetaRef : (pMethod === 'tarjeta' ? paymentRefCode : ''),
        creditAuthData: creditAuthData || null,
        paymentReferences: {
          transferenciaRef: isCheckoutOpen ? payments.transferenciaRef : (pMethod === 'transferencia' ? paymentRefCode : ''),
          transferenciaBankId: isCheckoutOpen ? payments.transferenciaBankId : (pMethod === 'transferencia' ? posTransferenciaBankId : ''),
          tarjetaBankId: isCheckoutOpen ? (payments.tarjetaBankId || '') : (pMethod === 'tarjeta' ? posTransferenciaBankId : ''),
          efectivoCajaId: isCheckoutOpen ? (payments.efectivoCajaId || posEfectivoCajaId) : (pMethod === 'efectivo' ? posEfectivoCajaId : ''),
          tarjetaRef: isCheckoutOpen ? payments.tarjetaRef : (pMethod === 'tarjeta' ? paymentRefCode : ''),
          cruceRef: isCheckoutOpen ? payments.cruceRef : (pMethod === 'cruce_cuentas' ? paymentRefCode : '')
        }
      };

      Object.assign(invoiceData, settlement);
      if (isPreventaOnly) { invoiceData.paymentStatus = 'pendiente'; invoiceData.paidAmount = 0; invoiceData.paymentsBreakdown = { efectivo: 0, transferencia: 0, tarjeta: 0, cruce_cuentas: totalToPay, credito: totalToPay }; }
      const saved = await onCheckout(sanitizeData(invoiceData));
      if (!saved) return;
      setSelectedGeneralDiscount(null);
      setCart([]);
      setResumedDraftId(null);
      setSelectedClientId('');
      setPosDocType(sriConfig?.rucActivo === false ? 'nota_venta' : 'factura');
      setPosPaymentMethod('efectivo');
      setReceivedAmount('');
      setPaymentRefCode('');
      setPosTransferenciaBankId('');
      setCreditAuthData(null);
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
      setActivePayments({
        efectivo: true,
        transferencia: false,
        tarjeta: false,
        cruce_cuentas: false
      });
      setIsCheckoutOpen(false);
      setCheckoutStep(1);
      setMobilePosTab('catalog');
      setShowPaymentScreen(false);
      
      setTimeout(() => {
        const searchInput = document.getElementById('pos-search-input');
        if (searchInput) searchInput.focus();
      }, 350);

      showToast(saved.claveAcceso && saved.sriStatus !== 'autorizado' ? 'Comprobante guardado. Consulta su autorización en Ventas; conserva su clave y secuencial.' : saved.financialSyncStatus === 'pending' ? 'Factura autorizada. Falta completar la sincronización en Ventas.' : saved.sriStatus === 'autorizado' ? 'Venta registrada correctamente.' : 'Borrador guardado. Pendiente de finalizar la venta.', saved.claveAcceso && saved.financialSyncStatus !== 'complete' ? 'warning' : 'success');
    } catch (err) {
      console.error(err);
      showToast(err.message || "Error al procesar la venta", "error");
    } finally {
      processingRef.current = false;
      setIsProcessing(false);
    }
  };

  // Quick Client Creation inside POS
  const queryQuickClientSRI = async () => {
    const cleanInputRuc = String(quickAddFormData.ruc || '').replace(/\s+/g, '').trim();
    if (!cleanInputRuc) {
      showToast("Ingresa un número RUC/CI", "error");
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
      showToast("Datos cargados exitosamente desde el SRI", "success");
    } catch (e) {
      console.error("Error al consultar RUC en POS:", e);
      showToast(e.message || "Error al consultar RUC en el SRI", "error");
    } finally {
      setIsQueryingSri(false);
    }
  };

  const handleQuickClientSave = async (e) => {
    e.preventDefault();
    const cleanRuc = String(quickAddFormData.ruc || '').replace(/\s+/g, '').trim();
    if (!quickAddFormData.name || !cleanRuc) {
      showToast("Nombre e identificación obligatorios", "error");
      return;
    }
    const isDuplicate = (thirdParties || []).some(tp => tp.ruc && String(tp.ruc).replace(/\s+/g, '').trim() === cleanRuc);
    if (isDuplicate) {
      showToast("Ya existe un cliente con este RUC/Identificación", "error");
      return;
    }
    try {
      const docId = `tp_${new Date().getTime()}`;
      const cleanTipo = cleanRuc.length === 10 ? 'cedula' : (cleanRuc.length === 13 ? 'ruc' : (quickAddFormData.tipoIdentificacion || 'ruc'));
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_third_parties', docId), sanitizeData({
        id: docId,
        name: quickAddFormData.name.trim(),
        ruc: cleanRuc,
        email: quickAddFormData.email ? quickAddFormData.email.trim() : '',
        type: 'cliente',
        tipoIdentificacion: cleanTipo,
        direccion: quickAddFormData.direccion ? quickAddFormData.direccion.trim() : '',
        ciudad: quickAddFormData.ciudad ? quickAddFormData.ciudad.trim() : '',
        telefono: quickAddFormData.telefono ? quickAddFormData.telefono.trim() : '',
        tipoContribuyente: quickAddFormData.tipoContribuyente || 'general',
        isValidated: Boolean(quickAddFormData.sriVerified),
        validado: Boolean(quickAddFormData.sriVerified),
        updatedAt: new Date().toISOString()
      }));
      setSelectedClientId(docId);
      setIsQuickAddOpen(false);
      showToast("Cliente agregado y seleccionado", "success");
    } catch {
      showToast("Error al registrar cliente", "error");
    }
  };

  const handleVoidTransaction = async (tx) => {
    if (tx.documentType !== 'nota_venta') { showToast('Gestiona la anulación del comprobante electrónico mediante el proceso SRI.', 'warning'); return; }
    if (!await confirmAction(`¿Estás seguro de que deseas ANULAR este comprobante (${tx.id})? Esto restaurará el stock de los productos.`)) {
      return;
    }
    try {
      await cancelInternalSale(db, appId, tx);
      showToast("Comprobante anulado y stock restaurado con éxito", "success");
    } catch (err) {
      console.error(err);
      showToast("Error al anular el comprobante", "error");
    }
  };

  const handleCreateQuote = async () => {
    if (cart.length === 0) {
      showToast("Agrega productos al carrito para realizar una cotización", "error");
      return;
    }

    setIsProcessing(true);
    try {
      const docId = `quote_${Date.now()}`;
      const validDate = new Date();
      validDate.setDate(validDate.getDate() + 15);
      const summary = calculateQuoteSummary(cart, products, selectedGeneralDiscount);

      const finalQuote = {
        id: docId,
        quoteNumber: `COT-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`,
        date: getEcuadorDateString(),
        validUntil: getEcuadorDateString(validDate),
        thirdPartyId: selectedClientId || '',
        items: summary.items,
        subtotal: summary.subtotalNeto,
        descuentoValor: summary.descuentosTotal,
        ivaValor: summary.ivaValor,
        total: summary.total,
        status: 'borrador',
        isPOS: true,
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_quotes', docId), sanitizeData(finalQuote));
      showToast("Cotización POS registrada con éxito", "success");
      setCart([]);
      setSelectedClientId('');
      setSelectedGeneralDiscount(null);
      setShowPaymentScreen(false);
      setIsCheckoutOpen(false);
    } catch (err) {
      console.error(err);
      showToast("Error al crear la cotización", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  // Categorías más usadas ordenadas por conteo
  const categoriesWithCount = useMemo(() => {
    const counts = {};
    products.forEach(p => {
      if (p.categoria) {
        counts[p.categoria] = (counts[p.categoria] || 0) + 1;
      }
    });
    return Object.keys(counts)
      .map(cat => ({ name: cat, count: counts[cat] }))
      .sort((a, b) => b.count - a.count);
  }, [products]);

  // Productos más vendidos basados en transacciones
  const bestSellers = useMemo(() => {
    const counts = {};
    transactions.forEach(t => {
      if (t.items && Array.isArray(t.items)) {
        t.items.forEach(item => {
          const id = item.productId || item.id;
          if (id) {
            counts[id] = (counts[id] || 0) + (item.quantity || 1);
          }
        });
      }
    });
    return products
      .map(p => ({ ...p, salesCount: counts[p.id] || 0 }))
      .sort((a, b) => b.salesCount - a.salesCount);
  }, [products, transactions]);

  // Filtrado de Productos (Izquierda) — búsqueda multipalabra sin tildes sobre nombre, SKU, código de barras, marca y categoría
  const filteredProducts = useMemo(
    () =>
      filterPosProducts(products, {
        searchTerm,
        filterBrand,
        filterCategory,
        filterWarehouse,
        filterStock,
      }),
    [products, searchTerm, filterBrand, filterCategory, filterWarehouse, filterStock]
  );

  // Si un filtro de categoría/marca/bodega oculta resultados durante la búsqueda de texto, calculamos coincidencias globales
  const globalSearchMatchesCount = useMemo(() => {
    if (!searchTerm.trim() || filteredProducts.length > 0) return 0;
    const hasExtraFilters =
      filterBrand !== 'all' || filterCategory !== 'all' || filterWarehouse !== 'all' || filterStock !== 'all';
    if (!hasExtraFilters) return 0;
    return filterPosProducts(products, { searchTerm }).length;
  }, [products, searchTerm, filteredProducts.length, filterBrand, filterCategory, filterWarehouse, filterStock]);

  if (!isPreventaOnly) {
    if (sessionLoading) {
      return createPortal(
        <UiBox
          style={{ backgroundColor: 'var(--color-panel-solid)', color: 'var(--gray-12)' }}
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 p-6"
        >
          <div className="w-10 h-10 rounded-full border-2 border-[#E3E3E3] border-t-[#0B996F] animate-spin" />
          <UiText size="2" weight="bold" color="gray" highContrast>
            Verificando estado de caja POS...
          </UiText>
          <UiButton
            type="button"
            variant="surface"
            color="gray"
            onClick={handleExitPos}
            className="inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft size={15} />
            Volver al ERP
          </UiButton>
        </UiBox>,
        document.body
      );
    }

    // PANTALLA 1: APERTURA DE CAJA (con botón Volver al ERP para no bloquear navegación)
    if (!activeSession) {
      const assignedEp = getUserAssignedEmissionPoint(posUserProfile);
      const activePoints = normalizeEmissionPoints(sriConfig || {}).filter((ep) => ep.active !== false);
      const allowedPoints = assignedEp
        ? activePoints.filter((ep) => ep.estab === assignedEp.estab && ep.ptoEmi === assignedEp.ptoEmi)
        : activePoints;
      return (
        <PosOpeningScreen
          openingForm={openingForm}
          setOpeningForm={setOpeningForm}
          warehouses={tenantWarehouses}
          emissionPoints={allowedPoints.length > 0 ? allowedPoints : activePoints}
          isOpening={isOpeningSession}
          openingError={openingError}
          onSubmit={handleOpenSession}
          onExit={handleExitPos}
        />
      );
    }
  }

  // PANTALLA 2: POS PRINCIPAL EN PANTALLA COMPLETA (Brevo UI Kit)
  return createPortal(
    <UiBox className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-[#F7F9F8] text-[#111827] animate-in fade-in duration-200">

      {/* TOP HEADER POS (Estilo Brevo limpio) */}
      <div className="h-auto md:h-16 py-2.5 md:py-0 px-3 sm:px-4 bg-white border-b border-[#E3E3E3] flex flex-col md:flex-row items-center justify-between shrink-0 gap-2.5 md:gap-4 relative z-30">

        {/* Left Area: buscador de productos y cliente */}
        <div className="flex-1 flex items-center gap-2 w-full min-w-0">
          {/* Buscar Producto, Código */}
          <div className="flex-[1.4] relative min-w-0">
            <div className="flex items-center gap-2 px-3 h-10 w-full rounded-xl bg-[#F7F9F8] border border-[#E3E3E3] focus-within:bg-white focus-within:border-[#0B996F] transition-colors">
              <BarcodeScannerIcon className="text-[#0B996F] shrink-0" size={18} />
              <input
                type="text"
                id="pos-search-input"
                placeholder="Buscar producto, nombre, SKU o código de barras..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                className="w-full bg-transparent text-sm text-[#111827] placeholder:text-[#9CA3AF] outline-none border-none"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="p-1 rounded-md text-[#6B7280] hover:text-[#111827] hover:bg-[#E5E7EB]/60 cursor-pointer bg-transparent border-none"
                  title="Limpiar búsqueda"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Cliente, Nombre, RUC */}
          <div className="flex-1 relative client-search-container min-w-0">
            {selectedClientId ? (
              <div className="flex items-center justify-between gap-2 px-3 h-10 rounded-xl bg-[#E8FEDF]/60 border border-[#B3F4CB] text-[#004227]">
                <div className="flex items-center gap-2 min-w-0">
                  <User size={15} className="text-[#0B996F] shrink-0" />
                  <span className="text-xs font-bold truncate max-w-[160px]">
                    {getSelectedClient().name}
                  </span>
                  <span className="text-[11px] font-mono text-[#004227]/75 hidden sm:inline shrink-0">
                    ({getSelectedClient().ruc})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientId('');
                    setClientSearchTerm('');
                  }}
                  className="p-1 rounded-md text-[#004227]/70 hover:text-[#004227] hover:bg-[#B3F4CB]/50 cursor-pointer bg-transparent border-none shrink-0"
                  title="Quitar Cliente"
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 px-3 h-10 rounded-xl bg-[#F7F9F8] border border-[#E3E3E3] focus-within:bg-white focus-within:border-[#0B996F] transition-colors">
                <Search size={15} className="text-[#0B996F] shrink-0" />
                <input
                  id="pos-client-search"
                  type="text"
                  placeholder="Cliente, nombre o RUC..."
                  value={clientSearchTerm}
                  onChange={e => {
                    setClientSearchTerm(e.target.value);
                    setIsClientDropdownOpen(true);
                  }}
                  onFocus={() => setIsClientDropdownOpen(true)}
                  className="w-full bg-transparent text-sm text-[#111827] placeholder:text-[#9CA3AF] outline-none border-none"
                />
                {clientSearchTerm && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientSearchTerm('');
                      setIsClientDropdownOpen(false);
                    }}
                    className="p-1 rounded-md text-[#6B7280] hover:text-[#111827] cursor-pointer bg-transparent border-none"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            )}

            {/* Dropdown de Clientes */}
            {isClientDropdownOpen && clientSearchTerm && (
              <div className="absolute left-0 right-0 top-11 max-h-60 overflow-y-auto z-50 rounded-xl border border-[#E3E3E3] bg-white shadow-lg custom-scrollbar divide-y divide-[#F3F4F6]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientId('consumidor_final');
                    setClientSearchTerm('');
                    setIsClientDropdownOpen(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#E8FEDF]/60 transition-colors flex items-center justify-between cursor-pointer bg-transparent border-none outline-none"
                >
                  <span className="font-semibold text-xs text-[#111827]">Consumidor Final</span>
                  <span className="text-[10px] font-mono font-semibold text-[#004227] bg-[#E8FEDF] px-1.5 py-0.5 rounded">9999999999999</span>
                </button>
                {thirdParties
                  .filter(tp => tp.type !== 'proveedor' &&
                    (tp.name.toLowerCase().includes(clientSearchTerm.toLowerCase()) ||
                     String(tp.ruc || '').includes(clientSearchTerm))
                  )
                  .map(tp => (
                    <button
                      key={tp.id}
                      type="button"
                      onClick={() => {
                        setSelectedClientId(tp.id);
                        setClientSearchTerm('');
                        setIsClientDropdownOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-[#E8FEDF]/60 transition-colors flex flex-col gap-0.5 cursor-pointer bg-transparent border-none outline-none"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-[#111827] truncate">{tp.name}</span>
                        <span className="text-[10px] font-mono font-semibold text-[#004227] bg-[#E8FEDF] px-1.5 py-0.5 rounded shrink-0">
                          {tp.tipoIdentificacion ? tp.tipoIdentificacion.toUpperCase() : 'CI/RUC'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6B7280] flex items-center gap-2">
                        <span className="font-mono">ID: {tp.ruc}</span>
                        {tp.telefono && <span>• Tel: {tp.telefono}</span>}
                      </div>
                    </button>
                  ))
                }
              </div>
            )}
          </div>

          {!selectedClientId && (
            <button
              type="button"
              className="hidden sm:inline-flex items-center px-3 h-10 rounded-xl border border-[#E3E3E3] bg-[#F7F9F8] hover:bg-[#E8FEDF] hover:border-[#B3F4CB] hover:text-[#004227] text-xs font-semibold text-[#374151] shrink-0 cursor-pointer transition-colors"
              onClick={() => { setSelectedClientId('consumidor_final'); setClientSearchTerm(''); setIsClientDropdownOpen(false); }}
            >
              Consumidor Final
            </button>
          )}

          {/* Botón Agregar Cliente */}
          <button
            type="button"
            onClick={() => {
              setQuickAddFormData({
                name: '', ruc: '', email: '', tipoIdentificacion: 'ruc', direccion: '', telefono: '', tipoContribuyente: 'general'
              });
              setIsQuickAddOpen(true);
            }}
            className="w-10 h-10 rounded-xl bg-[#0B996F] hover:bg-[#02835c] text-white flex items-center justify-center shrink-0 cursor-pointer border-none transition-colors"
            title="Crear Nuevo Cliente"
          >
            <UserPlus size={16} />
          </button>
        </div>

        {/* Right Area: matches checkout panel width */}
        <div className="w-full lg:w-[32rem] xl:w-[38rem] flex items-center justify-between shrink-0 gap-2">
          {/* Botón de Selección de Factura, Nota de Venta o Cotización */}
          <div className="relative doc-type-selector-container">
            <button
              type="button"
              onClick={() => setIsDocTypeDropdownOpen(!isDocTypeDropdownOpen)}
              className="h-10 px-3.5 rounded-xl bg-[#004227] hover:bg-[#0B996F] text-white text-xs font-bold flex items-center gap-2 shrink-0 select-none cursor-pointer border-none transition-colors"
            >
              <span>
                {posDocType === 'factura' ? 'Factura Electrónica' : posDocType === 'nota_venta' ? 'Nota de Venta' : 'Cotización'}
              </span>
              <ChevronDown size={14} />
            </button>

            {isDocTypeDropdownOpen && (
              <div className="absolute left-0 mt-1.5 w-48 z-50 py-1 rounded-xl border border-[#E3E3E3] bg-white shadow-lg">
                {[
                  { id: 'factura', label: 'Factura Electrónica' },
                  { id: 'nota_venta', label: 'Nota de Venta' },
                  { id: 'cotizacion', label: 'Cotización' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPosDocType(opt.id);
                      setIsDocTypeDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3.5 py-2 text-xs font-semibold cursor-pointer border-none transition-colors ${
                      posDocType === opt.id
                        ? 'bg-[#E8FEDF] text-[#004227]'
                        : 'bg-transparent text-[#374151] hover:bg-[#F7F9F8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* INFO LOCAL Y BOTONES DE CAJA / AJUSTE */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {!isPreventaOnly && activeSession && (
              <>
                <button
                  type="button"
                  onClick={() => setIsCashMovementsOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 h-10 rounded-xl border border-[#B3F4CB] bg-[#E8FEDF] hover:bg-[#D5F9C7] text-[#004227] text-xs font-bold cursor-pointer transition-colors shrink-0"
                  title="Registrar Entrada o Salida de Efectivo en Caja"
                >
                  <Wallet size={15} />
                  {activeSession.estab && activeSession.ptoEmi && (
                    <span className="hidden lg:inline font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/80 border border-[#B3F4CB] text-[#004227]">
                      {activeSession.estab}-{activeSession.ptoEmi}
                    </span>
                  )}
                  <span className="hidden xl:inline max-w-[110px] truncate">{activeSession.branch || 'Caja'}:</span>
                  <span className="font-mono">${liveArqueo.expectedTotals.efectivo.toFixed(2)}</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenCloseModal}
                  className="w-10 h-10 rounded-xl border border-[#E3E3E3] bg-white hover:bg-[#F7F9F8] hover:border-[#0B996F] text-[#374151] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  title="Arqueo y Cierre de Caja"
                >
                  <Calculator size={17} />
                </button>
              </>
            )}

            {/* Dropdown del Gear (Settings) */}
            <div className="relative options-gear-container">
              <button
                type="button"
                onClick={() => setIsOptionsDropdownOpen(!isOptionsDropdownOpen)}
                className={`w-10 h-10 rounded-xl border flex items-center justify-center cursor-pointer transition-colors ${
                  isOptionsDropdownOpen
                    ? 'border-[#0B996F] bg-[#E8FEDF] text-[#004227]'
                    : 'border-[#E3E3E3] bg-white hover:bg-[#F7F9F8] hover:border-[#0B996F] text-[#374151]'
                }`}
                title="Opciones de Caja y POS"
              >
                <Settings size={17} />
              </button>

              {isOptionsDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-56 z-50 py-1.5 rounded-xl border border-[#E3E3E3] bg-white shadow-lg">
                  {hasSuspendedSale && (
                    <button
                      type="button"
                      onClick={() => {
                        resumeSale();
                        setIsOptionsDropdownOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-semibold text-[#004227] hover:bg-[#E8FEDF] flex items-center gap-2 cursor-pointer bg-transparent border-none"
                    >
                      <ShoppingCart size={14} />
                      <span>Recuperar Venta</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsShortcutsOpen(true);
                      setIsOptionsDropdownOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#F7F9F8] flex items-center gap-2 cursor-pointer bg-transparent border-none"
                  >
                    <Keyboard size={14} />
                    <span>Atajos de Teclado (F2)</span>
                  </button>
                  {!isPreventaOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsHistoryOpen(true);
                        setIsOptionsDropdownOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#F7F9F8] flex items-center gap-2 cursor-pointer bg-transparent border-none"
                    >
                      <History size={14} />
                      <span>Historial de Ventas</span>
                    </button>
                  )}
                  {!isPreventaOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCashMovementsOpen(true);
                        setIsOptionsDropdownOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-semibold text-[#004227] hover:bg-[#E8FEDF] flex items-center gap-2 cursor-pointer bg-transparent border-none"
                    >
                      <Wallet size={14} />
                      <span>Entrada / Salida Efectivo</span>
                    </button>
                  )}
                  {!isPreventaOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        handleOpenCloseModal();
                        setIsOptionsDropdownOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#F7F9F8] flex items-center gap-2 cursor-pointer bg-transparent border-none"
                    >
                      <DollarSign size={14} />
                      <span>Arqueo / Cerrar Caja</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsConfigOpen(true);
                      setIsOptionsDropdownOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#F7F9F8] flex items-center gap-2 cursor-pointer bg-transparent border-none"
                  >
                    <Sliders size={14} />
                    <span>Personalización del POS</span>
                  </button>
                </div>
              )}
            </div>

            {/* Botón Salir */}
            <button
              type="button"
              onClick={handleExitPos}
              className="w-10 h-10 rounded-xl border border-[#E3E3E3] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-[#374151] flex items-center justify-center cursor-pointer transition-colors"
              title="Volver al ERP / Cerrar POS"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </div>

      {/* POS WORKSPACE CONTAINER */}
      <UiBox {...{"className":"flex-1 flex overflow-hidden min-h-0"}}>
        {showPaymentScreen ? (
          <UiBox {...{"style":{"backgroundColor":"var(--gray-2)"},"className":"flex-1 flex flex-col lg:flex-row min-h-0 animate-in fade-in duration-300"}}>
            {/* COLUMNA IZQUIERDA: RESUMEN DE COMPRA Y CLIENTE */}
            <UiBox {...{"style":{"borderRight":"1px solid var(--gray-a6)","backgroundColor":"var(--color-panel-solid)"},"className":"w-full lg:w-[28rem] xl:w-[32rem] flex flex-col shrink-0 p-6 justify-between overflow-y-auto custom-scrollbar"}}>
              <UiBox {...{"className":"space-y-6"}}>
                {/* Cabecera / Regresar */}
                <div className="flex items-center justify-between pb-4 border-b border-[#E3E3E3]">
                  <button
                    type="button"
                    onClick={() => setShowPaymentScreen(false)}
                    className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-[#E3E3E3] bg-white hover:bg-[#F7F9F8] hover:border-[#0B996F] text-xs font-bold text-[#111827] cursor-pointer transition-colors"
                  >
                    <ArrowLeft size={15} />
                    <span>Modificar Carrito</span>
                  </button>
                  <span className="px-2.5 py-1 rounded-full bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] text-[11px] font-bold">
                    Paso de Pago
                  </span>
                </div>

                {/* Tipo de Documento Seleccionado */}
                <UiBox className="p-4 rounded-[12px] border border-[#B3F4CB] bg-[#F0FDF4]">
                  <UiBox className="flex items-center gap-3">
                    <UiIconBadge level="header" tone="brand" icon={FileText} />
                    <UiBox>
                      <UiText size="1" weight="bold" color="gray">Documento a Emitir</UiText>
                      <UiHeading as="h3" size="2" weight="bold" color="gray" highContrast>
                        {posDocType === 'factura' ? 'Factura Electrónica' : posDocType === 'nota_venta' ? 'Nota de Venta' : 'Cotización / Proforma'}
                      </UiHeading>
                    </UiBox>
                  </UiBox>
                </UiBox>

                {/* Datos del Cliente */}
                <UiBox {...{"className":"space-y-3"}}>
                  <UiHeading as="h4" {...{"size":"1","weight":"bold","color":"gray"}}>Datos del Cliente</UiHeading>
                  {(() => {
                    const client = getSelectedClient();
                    return (
                      <UiBox {...{"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--gray-2)","color":"var(--gray-12)"},"className":"p-4 space-y-2"}}>
                        <UiBox>
                          <UiText {...{"weight":"bold","color":"gray","size":"1","className":"block"}}>Razón Social / Nombre</UiText>
                          <UiText {...{"weight":"bold","size":"2","color":"gray","highContrast":true}}>{client.name}</UiText>
                        </UiBox>
                        <UiBox {...{"className":"grid grid-cols-2 gap-3"}}>
                          <UiBox>
                            <UiText {...{"weight":"bold","color":"gray","size":"1","className":"block"}}>RUC / Cédula</UiText>
                            <UiText {...{"weight":"regular","color":"gray","highContrast":true}}>{client.ruc}</UiText>
                          </UiBox>
                          <UiBox>
                            <UiText {...{"weight":"bold","color":"gray","size":"1","className":"block"}}>Teléfono</UiText>
                            <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>{client.telefono || 'N/A'}</UiText>
                          </UiBox>
                        </UiBox>
                        <UiBox>
                          <UiText {...{"weight":"bold","color":"gray","size":"1","className":"block"}}>Correo Electrónico</UiText>
                          <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>{client.email || 'N/A'}</UiText>
                        </UiBox>
                        <UiBox>
                          <UiText {...{"weight":"bold","color":"gray","size":"1","className":"block"}}>Dirección</UiText>
                          <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>{client.direccion || 'N/A'}</UiText>
                        </UiBox>
                      </UiBox>
                    );
                  })()}
                </UiBox>

                {/* Resumen de Productos */}
                <UiBox {...{"className":"space-y-3"}}>
                  <UiBox {...{"className":"flex justify-between items-center"}}>
                    <UiHeading as="h4" {...{"size":"1","weight":"bold","color":"gray"}}>Productos en Venta</UiHeading>
                    <UiText {...{"size":"1","weight":"bold","color":"gray","className":"px-2 py-0.5"}}>
                      {cart.reduce((acc, it) => acc + it.quantity, 0)} Items
                    </UiText>
                  </UiBox>
                  <UiBox {...{"style":{"border":"1px solid var(--gray-a6)","borderRadius":"var(--radius-3)"},"className":"max-h-48 overflow-y-auto custom-scrollbar"}}>
                    {cart.map((item, idx) => {
                      const prod = products.find(p => p.id === item.productId);
                      const calcLine = totalsResult.items?.[idx] || item;
                      const unitPvp = prod
                        ? getProductPricingDisplay(prod).priceWithTax
                        : (item.tax_mode === 'INCLUIDO'
                            ? Number(item.price || 0)
                            : Number(item.price || 0) * (1 + Number(item.tarifa_iva || 0)));
                      const linePvpTotal = Number(calcLine.total_linea ?? (unitPvp * item.quantity));
                      return (
                        <UiBox key={idx} {...{"style":{"backgroundColor":"var(--color-panel-solid)"},"className":"p-3 flex justify-between items-center gap-3"}}>
                          <UiBox {...{"className":"min-w-0 flex-1"}}>
                            <UiText as="p" {...{"weight":"bold","color":"gray","highContrast":true,"className":"truncate"}}>{item.name}</UiText>
                            <UiText as="p" {...{"size":"1","color":"gray","className":"mt-0.5"}}>{item.quantity} x PVP ${unitPvp.toFixed(2)}</UiText>
                          </UiBox>
                          <UiText {...{"weight":"bold","color":"gray","highContrast":true}}>${linePvpTotal.toFixed(2)}</UiText>
                        </UiBox>
                      );
                    })}
                  </UiBox>
                </UiBox>
              </UiBox>

              {/* Totales y Botón Abandonar */}
              <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"mt-6 pt-6 space-y-4"}}>
                <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--gray-2)","color":"var(--gray-12)","border":"1px solid var(--gray-a6)"},"className":"p-4 space-y-2"}}>
                  <UiBox {...{"style":{"color":"var(--gray-11)"},"className":"flex justify-between"}}>
                    <UiText>Subtotal (sin IVA)</UiText>
                    <UiText>${getSubtotal().toFixed(2)}</UiText>
                  </UiBox>
                  {productDiscountsTotal > 0 && (
                    <UiBox {...{"style":{"color":"var(--red-11)"},"className":"flex justify-between"}}>
                      <UiText>Descuentos por Producto</UiText>
                      <UiText>-${productDiscountsTotal.toFixed(2)}</UiText>
                    </UiBox>
                  )}
                  {getDiscountAmount() > 0 && (
                    <UiBox {...{"style":{"color":"var(--red-11)"},"className":"flex justify-between"}}>
                      <UiText>Descuento General</UiText>
                      <UiText>-${getDiscountAmount().toFixed(2)}</UiText>
                    </UiBox>
                  )}
                  <UiBox {...{"style":{"color":"var(--gray-11)"},"className":"flex justify-between"}}>
                    <UiText>Impuestos (IVA)</UiText>
                    <UiText>${getIva().toFixed(2)}</UiText>
                  </UiBox>
                  <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"flex justify-between items-end pt-2"}}>
                    <UiText {...{"size":"1","weight":"bold","color":"gray"}}>Total a Pagar</UiText>
                    <UiText {...{"size":"6","weight":"regular"}}>${getTotal().toFixed(2)}</UiText>
                  </UiBox>
                </UiBox>

                <UiButton
                  type="button"
                  onClick={suspendSale}
                  {...{"variant":"outline","color":"blue","size":"2","className":"w-full flex items-center justify-center gap-1.5 mb-2 cursor-pointer"}}
                >
                  <Bookmark size={13} />
                  <UiText>Guardar como Borrador (F8)</UiText>
                </UiButton>

                <UiButton
                  type="button"
                  onClick={async () => {
                    if (await confirmAction("¿Seguro que deseas abandonar la venta actual? Se vaciará el carrito y se reiniciará el POS.")) {
                      if (resumedDraftId && db && appId) {
                        try {
                          await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_transactions', resumedDraftId));
                        } catch (err) {
                          console.error("Error al eliminar borrador abandonado:", err);
                        }
                      }
                      setCart([]);
                      setSelectedClientId('');
                      setPosDocType('factura');
                      setPosPaymentMethod('efectivo');
                      setReceivedAmount('');
                      setPaymentRefCode('');
                      setResumedDraftId(null);
                      setShowPaymentScreen(false);
                      showToast("Venta abandonada", "info");
                    }
                  }}
                  {...{"variant":"outline","color":"red","size":"2","className":"w-full flex items-center justify-center gap-1.5 cursor-pointer"}}
                >
                  <Trash2 size={13} />
                  <UiText>Abandonar Venta (Vaciar)</UiText>
                </UiButton>
              </UiBox>
            </UiBox>

            {/* COLUMNA DERECHA: MÉTODOS DE PAGO Y CONFIRMACIÓN */}
            <UiBox {...{"className":"flex-1 flex flex-col p-6 min-h-0 justify-between overflow-y-auto custom-scrollbar"}}>
              <UiBox {...{"className":"space-y-6 max-w-2xl mx-auto w-full"}}>
                <UiHeading as="h3" {...{"size":"2","weight":"bold","color":"gray","highContrast":true}}>Seleccionar Método de Pago</UiHeading>
                
                {/* Tabs de Métodos de Pago (Estilo Brevo) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { id: 'efectivo', label: 'Efectivo', icon: DollarSign },
                    { id: 'transferencia', label: 'Transferencia', icon: RefreshCw },
                    { id: 'tarjeta', label: 'Tarjeta', icon: CreditCard },
                  ].map((m) => {
                    const Icon = m.icon;
                    const active = posPaymentMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setPosPaymentMethod(m.id);
                          setReceivedAmount('');
                        }}
                        className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                          active
                            ? 'bg-[#0B996F] border-[#0B996F] text-white shadow-sm'
                            : 'bg-white border-[#E3E3E3] text-[#374151] hover:border-[#0B996F] hover:bg-[#F7F9F8]'
                        }`}
                      >
                        <Icon size={19} />
                        <span>{m.label}</span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      setShowPaymentScreen(false);
                      setIsCheckoutOpen(true);
                    }}
                    className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold cursor-pointer transition-colors"
                  >
                    <ShieldAlert size={19} />
                    <span>Combinado / Crédito</span>
                  </button>
                </div>

                {/* Panel de Método de Pago Seleccionado */}
                <UiCard {...{"style":{"backgroundColor":"var(--color-panel-solid)"},"className":"p-6 space-y-6"}}>
                  {posPaymentMethod === 'efectivo' ? (
                    <UiBox {...{"className":"space-y-6"}}>
                      <UiBox {...{"className":"flex flex-col gap-2"}}>
                        <UiLabel {...{"size":"1","weight":"bold","color":"gray"}}>Dinero Recibido</UiLabel>
                        <UiInput
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          placeholder="0.00"
                          value={receivedAmount}
                          onChange={e => setReceivedAmount(e.target.value)}
                          iconPrefix={<UiText size="3" weight="bold" color="gray">$</UiText>}
                          size="3"
                          color="gray"
                          className="w-full"
                        />
                      </UiBox>

                      {/* Billetes Rápidos */}
                      <UiBox {...{"className":"space-y-2"}}>
                        <UiText {...{"size":"1","weight":"bold","color":"gray"}}>Vuelto Rápido (Billetes)</UiText>
                        <UiBox {...{"className":"grid grid-cols-3 sm:grid-cols-4 gap-2"}}>
                          <UiButton
                            type="button"
                            onClick={() => setReceivedAmount(Number(getTotal().toFixed(2)))}
                            variant="soft"
                            color="green"
                            size="2"
                            className="min-h-[42px] cursor-pointer"
                          >
                            Exacto
                          </UiButton>
                          {[1, 5, 10, 20, 50, 100].map(bill => (
                            <UiButton
                              type="button"
                              key={bill}
                              onClick={() => setReceivedAmount(bill)}
                              variant="surface"
                              size="2"
                              color="gray"
                              className="min-h-[42px]"
                            >
                              ${bill}.00
                            </UiButton>
                          ))}
                        </UiBox>
                      </UiBox>

                      {/* Vuelto / Mensajes de Control */}
                      {Number(receivedAmount) > 0 && (
                        <UiBox {...{"className":"animate-in fade-in slide-in-from-top-1 duration-200"}}>
                          {changeDue > 0 ? (
                            <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--green-3)","border":"1px solid var(--gray-a6)","color":"var(--green-12)"},"className":"p-4 flex justify-between items-center"}}>
                              <UiText {...{"size":"1","weight":"bold"}}>Vuelto a Entregar:</UiText>
                              <UiText {...{"size":"6","weight":"regular","color":"green"}}>${changeDue.toFixed(2)}</UiText>
                            </UiBox>
                          ) : remainingDue > 0 ? (
                            <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--red-3)","border":"1px solid var(--gray-a6)","color":"var(--red-12)"},"className":"p-4 flex justify-between items-center"}}>
                              <UiText {...{"size":"1","weight":"bold"}}>Faltante por Pagar:</UiText>
                              <UiText {...{"size":"4","weight":"regular","color":"red"}}>${remainingDue.toFixed(2)}</UiText>
                            </UiBox>
                          ) : (
                            <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--gray-2)","border":"1px solid var(--gray-a6)","color":"var(--gray-12)"},"className":"p-4 flex justify-between items-center"}}>
                              <UiText {...{"size":"1","weight":"bold"}}>Monto Exacto Entregado</UiText>
                              <UiText {...{"size":"4","weight":"regular","color":"gray","highContrast":true}}>$0.00</UiText>
                            </UiBox>
                          )}
                        </UiBox>
                      )}
                      {bankAccounts.length > 0 && (
                        <UiBox className="flex flex-col gap-1.5 pt-2">
                          <UiLabel size="1" weight="bold" color="gray">Caja / Cuenta que recibe el efectivo</UiLabel>
                          <UiSelect
                            value={posEfectivoCajaId}
                            onChange={e => setPosEfectivoCajaId(e.target.value)}
                            size="2"
                            color="gray"
                            className="w-full"
                          >
                            <option value="">-- Sin asignar a cuenta de Finanzas --</option>
                            {bankAccounts.map(b => (
                              <option key={b.id} value={b.id}>
                                {b.nombre}{b.banco ? ` (${b.banco})` : ''} — Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                              </option>
                            ))}
                          </UiSelect>
                        </UiBox>
                      )}
                    </UiBox>
                  ) : (
                    /* Transferencia o Tarjeta */
                    <UiBox {...{"className":"space-y-4"}}>
                      {(posPaymentMethod === 'transferencia' || posPaymentMethod === 'tarjeta') && (
                        <UiBox {...{"className":"flex flex-col gap-2"}}>
                          <UiLabel {...{"size":"1","weight":"bold","color":"gray"}}>
                            {posPaymentMethod === 'tarjeta' ? 'Cuenta Bancaria donde se acredita la Tarjeta' : 'Cuenta Bancaria Destino'}
                          </UiLabel>
                          <UiSelect
                            value={posTransferenciaBankId}
                            onChange={e => {
                              setPosTransferenciaBankId(e.target.value);
                              const selBank = bankAccounts.find(b => b.id === e.target.value);
                              if (selBank && !paymentRefCode) {
                                setPaymentRefCode(`${selBank.banco || selBank.nombre}`);
                              }
                            }}
                            {...{"size":"2","color":"gray","className":"w-full"}}
                          >
                            <option value="">-- Seleccionar Cuenta Bancaria --</option>
                            {bankAccounts.map(b => (
                              <option key={b.id} value={b.id}>
                                {b.banco || b.nombre}{b.numeroCuenta ? ` (${b.numeroCuenta})` : ''} — Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                              </option>
                            ))}
                          </UiSelect>
                        </UiBox>
                      )}
                      <UiBox {...{"className":"flex flex-col gap-2"}}>
                        <UiLabel {...{"size":"1","weight":"bold","color":"gray"}}>Referencia de Transacción / Voucher</UiLabel>
                        <UiInput
                          type="text"
                          placeholder="Ej: 982138912"
                          value={paymentRefCode}
                          onChange={e => setPaymentRefCode(e.target.value)}
                          {...{"size":"2","color":"gray","className":"w-full"}}
                        />
                      </UiBox>
                      <UiText as="p" {...{"size":"1","color":"gray","className":"italic"}}>
                        Nota: Al registrar este pago, el total de ${getTotal().toFixed(2)} se asignará automáticamente a {posPaymentMethod === 'transferencia' ? 'Transferencia Bancaria' : 'Tarjeta de Crédito/Débito'}.
                      </UiText>
                    </UiBox>
                  )}
                </UiCard>
              </UiBox>

              {/* Botón Finalizar Checkout */}
              <div className="mt-6 sm:mt-8 max-w-2xl mx-auto w-full sticky bottom-0 pt-2 pb-safe bg-[#F7F9F8]">
                <button
                  type="button"
                  onClick={handleFinalCheckout}
                  disabled={isProcessing}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#0B996F] hover:bg-[#02835c] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 size={18} />
                  <span>
                    {isProcessing ? 'Procesando...' :
                      posDocType === 'factura' ? 'Emitir Factura (F12)' :
                      posDocType === 'nota_venta' ? 'Emitir Venta (F12)' :
                      'Guardar Cotización (F12)'
                    }
                  </span>
                </button>
              </div>
            </UiBox>
          </UiBox>
        ) : (
          /* POS MAIN AREA (PRODUCTS + CART) */
          <UiBox {...mergeThemeProps({"className":"flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0 relative"}, {}, (posConfig.cartPosition === 'left' ? {"className":"lg:flex-row-reverse"} : {}))}>
        
        {/* LADO IZQUIERDO: SELECCIÓN Y FILTRO DE PRODUCTOS (Estilo Brevo) */}
        <div className={`flex-1 flex-col pt-3 px-3 sm:px-4 lg:px-5 pb-24 lg:pb-4 min-w-0 min-h-0 overflow-hidden bg-[#F7F9F8] ${mobilePosTab === 'cart' ? 'hidden lg:flex' : 'flex'}`}>

          {/* BARRA DE FILTROS MINIMALISTA */}
          <div className="flex items-center justify-between gap-3 pb-3 mb-1 select-none shrink-0 border-b border-[#E3E3E3]/80">
            {/* Left: Filter Icon + Ver Todos + Total Count */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setFilterCategory('all');
                  setFilterBrand('all');
                  setFilterWarehouse('all');
                  setIsSearchModalOpen(true);
                }}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl bg-white border border-[#E3E3E3] hover:border-[#0B996F] text-xs font-bold text-[#111827] cursor-pointer transition-colors"
              >
                <SlidersHorizontal size={15} className="text-[#0B996F]" />
                <span>Ver Todos</span>
                <span className="px-1.5 py-0.5 rounded-md bg-[#E8FEDF] text-[#004227] text-[11px] font-bold tabular-nums">
                  {products.filter(isSellable).length}
                </span>
              </button>
              {filterCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => setFilterCategory('all')}
                  className="h-9 px-2.5 rounded-xl bg-[#004227] text-white text-xs font-semibold cursor-pointer border-none inline-flex items-center gap-1"
                  title="Quitar filtro de categoría"
                >
                  <span>Todas</span>
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Middle: Horizontal Category Pills */}
            <div className="flex-1 flex items-center gap-2 overflow-x-auto py-0.5 scrollbar-none custom-scrollbar select-none">
              {categoriesWithCount.map(cat => {
                const isSelected = filterCategory === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => setFilterCategory(isSelected ? 'all' : cat.name)}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                        : 'bg-white border-[#E3E3E3] text-[#4B5563] hover:border-[#0B996F] hover:text-[#004227]'
                    }`}
                  >
                    <span>{cat.name}</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums ${
                        isSelected
                          ? 'bg-[#0B996F] text-white'
                          : 'bg-[#F3F4F6] text-[#6B7280]'
                      }`}
                    >
                      {cat.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Right: Sync Inventory + Camera Barcode Scanner + Grid & List Switcher */}
            <div className="flex items-center gap-1.5 shrink-0 pl-2.5 border-l border-[#E3E3E3]">
              <button
                type="button"
                onClick={handleRefreshCatalog}
                disabled={isRefreshingCatalog}
                className="w-9 h-9 rounded-xl border border-[#E3E3E3] bg-white hover:border-[#0B996F] hover:text-[#004227] text-[#4B5563] flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                title="Sincronizar catálogo e inventario en tiempo real"
              >
                <RefreshCw size={15} className={isRefreshingCatalog ? 'animate-spin' : ''} />
              </button>
              <button
                type="button"
                onClick={() => setIsCameraScannerOpen(true)}
                className="w-9 h-9 rounded-xl border border-[#B3F4CB] bg-[#E8FEDF] hover:bg-[#D5F9C7] text-[#004227] flex items-center justify-center cursor-pointer transition-colors"
                title="Escanear Código de Barras (Cámara / USB)"
              >
                <Barcode size={17} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const newConfig = { ...posConfig, viewType: 'grid' };
                  setPosConfig(newConfig);
                  localStorage.setItem(`pos_config_${appId}`, JSON.stringify(newConfig));
                }}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer transition-colors ${
                  posConfig.viewType === 'grid'
                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                    : 'bg-white border-[#E3E3E3] text-[#6B7280] hover:border-[#0B996F]'
                }`}
                title="Vista Cuadrícula"
              >
                <LayoutGrid size={17} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const newConfig = { ...posConfig, viewType: 'list' };
                  setPosConfig(newConfig);
                  localStorage.setItem(`pos_config_${appId}`, JSON.stringify(newConfig));
                }}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer transition-colors ${
                  posConfig.viewType === 'list'
                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                    : 'bg-white border-[#E3E3E3] text-[#6B7280] hover:border-[#0B996F]'
                }`}
                title="Vista Lista"
              >
                <List size={17} />
              </button>
            </div>
          </div>

          {/* GRID O LISTA DE PRODUCTOS */}
          {posConfig.viewType === 'list' ? (
            /* LIST LAYOUT (Estilo Brevo limpio) */
            <div className="flex-1 overflow-y-auto flex flex-col gap-2 py-2.5 pr-1 custom-scrollbar">
              {filteredProducts.map(p => {
                const isOutOfStock = p.type === 'producto' && productKind(p) !== 'COMBO' && p.inventoryType !== 'VIRTUAL' && p.stock <= 0;
                const cartItem = cart.find(item => item.productId === p.id);
                const qtyInCart = cartItem ? cartItem.quantity : 0;
                const imgUrl = getProductImageUrl(p);
                const isPlaceholder = imgUrl === '/product.svg';
                return (
                  <div
                    key={p.id}
                    onClick={() => !isOutOfStock && addToCart(p)}
                    className={`p-2.5 rounded-xl bg-white border flex items-center justify-between gap-3 select-none transition-all ${
                      isOutOfStock
                        ? 'border-[#ECECEC] opacity-60 cursor-not-allowed'
                        : qtyInCart > 0
                          ? 'border-[#0B996F] ring-1 ring-[#0B996F]/20 cursor-pointer'
                          : 'border-[#E3E3E3] hover:border-[#0B996F] cursor-pointer'
                    }`}
                  >
                    <div className="flex-1 min-w-0 flex items-center gap-3">
                      <div className="w-11 h-11 rounded-lg border border-[#E3E3E3] bg-[#F4F7F5] overflow-hidden flex items-center justify-center shrink-0">
                        {isPlaceholder ? (
                          <Box size={22} strokeWidth={1.3} className="text-[#8FA0B5]" />
                        ) : (
                          <img
                            src={imgUrl}
                            className="w-full h-full object-cover"
                            alt={p.name}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className={`w-1.5 h-1.5 rounded-full ${isOutOfStock ? 'bg-[#E11D48]' : 'bg-[#16A34A]'}`} />
                          <span className="text-[11px] font-bold font-mono text-[#6B7280] uppercase">{p.sku || 'SIN SKU'}</span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#4B5563]">
                            {p.type === 'servicio' ? 'Servicio' : p.categoria || 'General'}
                          </span>
                        </div>
                        <h4 className={`text-sm font-semibold leading-snug truncate mt-0.5 ${isOutOfStock ? 'text-[#9CA3AF]' : 'text-[#111827]'}`}>
                          {p.name}
                        </h4>
                        <p className="text-[11px] text-[#6B7280] truncate">{p.marca || 'Sin Marca'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      {posConfig.showStock && p.type === 'producto' && (() => {
                        if (p.inventoryType === 'VIRTUAL') {
                          return <span className="text-xs text-[#6B7280] italic">Virtual</span>;
                        }
                        const minStk = p.minStock !== undefined ? Number(p.minStock) : 2;
                        const isCritical = p.stock <= minStk;
                        return (
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                            isOutOfStock
                              ? 'bg-red-50 text-red-600'
                              : isCritical
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-[#E8FEDF] text-[#004227]'
                          }`}>
                            {isOutOfStock ? 'SIN STOCK' : `Stock: ${p.stock}`}
                          </span>
                        );
                      })()}
                      {(() => {
                        const listPricing = getProductPricingDisplay(p);
                        return (
                          <div className="text-right">
                            <span className={`block text-base font-extrabold tabular-nums leading-tight ${isOutOfStock ? 'text-[#E15B64]' : 'text-[#0B996F]'}`}>
                              ${listPricing.priceWithTax.toFixed(2)}
                            </span>
                            {listPricing.taxRatePct > 0 && (
                              <span className="block text-[10px] text-[#6B7280] font-mono tabular-nums">
                                Base ${listPricing.priceWithoutTax.toFixed(2)} + IVA
                              </span>
                            )}
                          </div>
                        );
                      })()}
                      <button
                        type="button"
                        disabled={isOutOfStock}
                        onClick={(e) => {
                          e.stopPropagation();
                          addToCart(p);
                        }}
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-extrabold text-xs tabular-nums border-none transition-colors ${
                          isOutOfStock
                            ? 'bg-[#0B996F]/40 cursor-not-allowed'
                            : qtyInCart > 0
                              ? 'bg-[#004227] cursor-pointer'
                              : 'bg-[#0B996F] hover:bg-[#02835c] cursor-pointer'
                        }`}
                      >
                        {qtyInCart > 0 ? qtyInCart : <Plus size={15} strokeWidth={2.5} />}
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredProducts.length === 0 && (
                <div className="flex flex-col items-center justify-center py-20 gap-3 text-center text-[#6B7280]">
                  <ShoppingCart size={40} className="opacity-25" />
                  <p className="text-sm font-medium">No hay productos que coincidan con la búsqueda o filtros.</p>
                </div>
              )}
            </div>
          ) : (
            /* GRID LAYOUT (Padding amplio para que el badge circular flotante no se recorte) */
            <div className={`flex-1 overflow-y-auto grid gap-4 pt-3.5 px-2.5 pb-6 content-start custom-scrollbar ${getGridColsClass()}`}>
              {filteredProducts.map(p => {
                const isOutOfStock = p.type === 'producto' && productKind(p) !== 'COMBO' && p.inventoryType !== 'VIRTUAL' && p.stock <= 0;
                const minStk = p.minStock !== undefined ? Number(p.minStock) : 2;
                const isLowStock = p.type === 'producto' && productKind(p) !== 'COMBO' && p.inventoryType !== 'VIRTUAL' && p.stock <= minStk && p.stock > 0;

                const cartItem = cart.find(item => item.productId === p.id);
                const quantityInCart = cartItem ? cartItem.quantity : 0;

                return (
                  <PosProductCard
                    key={p.id}
                    product={p}
                    imageUrl={getProductImageUrl(p)}
                    quantity={quantityInCart}
                    outOfStock={isOutOfStock}
                    lowStock={isLowStock}
                    onAdd={() => addToCart(p)}
                  />
                );
              })}
              {filteredProducts.length === 0 && (
                <div className="col-span-full flex flex-col items-center justify-center py-20 gap-3 text-center text-[#6B7280]">
                  <ShoppingCart size={40} className="opacity-25" />
                  <p className="text-sm font-medium">No hay productos que coincidan con la búsqueda o filtros activos.</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {globalSearchMatchesCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterCategory('all');
                          setFilterBrand('all');
                          setFilterWarehouse('all');
                          setFilterStock('all');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#0B996F] hover:bg-[#02835c] text-white text-xs font-bold cursor-pointer border-none"
                      >
                        Mostrar {globalSearchMatchesCount} coincidencia(s) en todas las categorías
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleRefreshCatalog}
                      disabled={isRefreshingCatalog}
                      className="px-3.5 py-2 rounded-xl bg-white border border-[#E3E3E3] hover:border-[#0B996F] text-[#374151] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={14} className={isRefreshingCatalog ? 'animate-spin' : ''} />
                      Sincronizar Inventario
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* LEYENDA DE STOCK AL PIE DEL CATÁLOGO */}
          {posConfig.showStock && (
            <div className="mt-1 pt-2.5 border-t border-[#E3E3E3] hidden sm:flex items-center justify-between gap-4 shrink-0 text-[11px] text-[#6B7280]">
              <div className="flex items-center gap-4">
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#16A34A] inline-block" />
                  En Stock
                </span>
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#D97706] inline-block" />
                  Stock Bajo
                </span>
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#E11D48] inline-block" />
                  Sin Stock
                </span>
              </div>
              <span className="text-[11px] text-[#9CA3AF]">
                Mostrando {filteredProducts.length} de {products.filter(isSellable).length} productos
              </span>
            </div>
          )}
        </div>

        {/* BARRA FLOTANTE INFERIOR EN SMARTPHONES (< lg) PARA VER CARRITO Y COBRAR */}
        {mobilePosTab === 'catalog' && (
          <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#e3e3e3] px-3 pt-2.5 pb-safe flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCameraScannerOpen(true)}
              className="h-12 px-3.5 rounded-xl bg-[#e8fedf] text-[#004227] border border-[#b3f4cb] font-bold text-xs flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-transform"
              title="Escanear código de barras"
            >
              <Barcode size={18} />
              <span>Escanear</span>
            </button>
            <button
              type="button"
              onClick={() => setMobilePosTab('cart')}
              className="flex-1 h-12 px-4 rounded-xl bg-[#0b996f] hover:bg-[#02835c] text-white font-bold text-sm flex items-center justify-between cursor-pointer active:scale-[0.99] transition-all"
            >
              <span className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-white/20 text-xs font-bold tabular-nums">
                  {cart.reduce((acc, it) => acc + it.quantity, 0)}
                </span>
                <span>Ver Carrito</span>
              </span>
              <span className="font-mono font-bold tabular-nums">${getTotal().toFixed(2)} →</span>
            </button>
          </div>
        )}

        {/* LADO DERECHO: DETALLE DEL PEDIDO (Estilo Brevo limpio) */}
        <div className={`w-full lg:w-[32rem] xl:w-[38rem] flex-col shrink-0 h-full overflow-hidden bg-white border-l border-[#E3E3E3] ${mobilePosTab === 'catalog' ? 'hidden lg:flex' : 'flex'}`}>
          {/* Volver al catálogo en Smartphone (< lg) */}
          <div className="lg:hidden flex items-center justify-between px-3 py-2 border-b border-[#E3E3E3] bg-[#F7F9F8] shrink-0">
            <button
              type="button"
              onClick={() => setMobilePosTab('catalog')}
              className="flex items-center gap-1.5 text-xs font-bold text-[#004227] bg-[#E8FEDF] border border-[#B3F4CB] px-3 py-1.5 rounded-full cursor-pointer"
            >
              <ArrowLeft size={14} />
              <span>Seguir agregando</span>
            </button>
            <span className="text-xs font-bold text-[#111827] font-mono">
              Total: ${getTotal().toFixed(2)}
            </span>
          </div>

          {/* CABECERA DETALLE DEL PEDIDO */}
          <div className="px-4 py-2.5 border-b border-[#E3E3E3] bg-white flex justify-between items-center shrink-0 gap-2">
            {/* Left: Items + count */}
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#111827]">Detalle</span>
              <span className="px-2 py-0.5 rounded-full bg-[#E8FEDF] text-[#004227] text-xs font-extrabold tabular-nums select-none">
                {cart.reduce((acc, it) => acc + it.quantity, 0)}
              </span>
            </div>

            {/* Right: Descuento, Guardar Borrador, Vaciar */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsDiscountOpen(prev => !prev)}
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  isDiscountOpen || selectedGeneralDiscount
                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                    : 'bg-white border-[#E3E3E3] text-[#374151] hover:border-[#0B996F]'
                }`}
              >
                <Tag size={12} className="text-[#0B996F]" />
                <span>Descuento</span>
              </button>
              <button
                type="button"
                onClick={suspendSale}
                title="Guardar venta como borrador (F8)"
                className="h-8 px-2.5 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Bookmark size={12} className="text-[#0B996F]" />
                <span className="hidden sm:inline">Borrador (F8)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCart([]);
                  setResumedDraftId(null);
                }}
                className="h-8 px-2.5 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100 text-xs font-semibold text-red-700 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Trash2 size={12} />
                <span>Vaciar</span>
              </button>
            </div>
          </div>

          {/* LISTA CARRITO POS */}
          <div className="flex-1 overflow-y-auto px-4 divide-y divide-[#F1F5F4] custom-scrollbar bg-white">
            {cart.map((item, idx) => {
              const prod = products.find(p => p.id === item.productId);
              const imgUrl = getProductImageUrl(prod);
              const isPlaceholder = imgUrl === '/product.svg';
              return (
                <div key={idx} className="py-2.5 flex items-center justify-between gap-2.5">
                  {/* Imagen o placeholder */}
                  <div className="w-10 h-10 rounded-lg border border-[#E3E3E3] bg-[#F4F7F5] overflow-hidden flex items-center justify-center shrink-0">
                    {isPlaceholder ? (
                      <Box size={18} strokeWidth={1.3} className="text-[#8FA0B5]" />
                    ) : (
                      <img
                        src={imgUrl}
                        className="w-full h-full object-cover"
                        alt={item.name}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                  </div>

                  {/* Nombre, SKU y precio unitario (PVP con IVA) */}
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-[#111827] truncate" title={item.name}>{item.name}</h4>
                    <p className="text-[11px] text-[#6B7280] font-mono">
                      {prod?.sku || 'SKU'} • PVP ${(prod ? getProductPricingDisplay(prod).priceWithTax : (item.tax_mode === 'INCLUIDO' ? Number(item.price || 0) : Number(item.price || 0) * (1 + Number(item.tarifa_iva || 0)))).toFixed(2)} c/u
                    </p>
                    {item.discount_value > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-red-600 mt-0.5">
                        <Tag size={9} /> -{item.discount_type === 'PORCENTAJE' ? `${item.discount_value}%` : `$${item.discount_value}`}
                      </span>
                    )}
                  </div>

                  {/* Selector de Cantidad */}
                  <div className="flex items-center p-0.5 rounded-lg bg-[#F7F9F8] border border-[#E3E3E3] shrink-0">
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.productId, -1)}
                      className="w-6 h-7 rounded-md hover:bg-white text-[#374151] flex items-center justify-center cursor-pointer bg-transparent border-none"
                      title="Disminuir cantidad"
                    >
                      <Minus size={12} />
                    </button>

                    <input
                      type="number"
                      min="1"
                      value={item.quantity}
                      onChange={e => {
                        const val = parseInt(e.target.value) || 1;
                        if (prod && prod.type === 'producto' && prod.inventoryType !== 'VIRTUAL' && val > prod.stock) {
                          showToast("Excede stock disponible", "error");
                          return;
                        }
                        setCart(cart.map(i => i.productId === item.productId ? { ...i, quantity: val } : i));
                      }}
                      className="w-9 h-7 text-center text-xs font-bold font-mono text-[#111827] bg-transparent border-none outline-none"
                    />

                    <button
                      type="button"
                      onClick={() => updateQuantity(item.productId, 1)}
                      className="w-6 h-7 rounded-md bg-[#0B996F] hover:bg-[#02835c] text-white flex items-center justify-center cursor-pointer border-none"
                      title="Aumentar cantidad"
                    >
                      <Plus size={12} />
                    </button>
                  </div>

                  {/* Total línea (PVP con IVA), Botón Descuento e Ícono de Eliminar */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(() => {
                      const calcLine = totalsResult.items?.[idx] || item;
                      const lineDiscount = calcLine.monto_descuento_linea || 0;
                      const hasDiscount = lineDiscount > 0 || calcLine.discount_type === 'SIN_IVA' || calcLine.discount_value > 0;
                      const unitPvp = prod
                        ? getProductPricingDisplay(prod).priceWithTax
                        : (item.tax_mode === 'INCLUIDO'
                            ? Number(item.price || 0)
                            : Number(item.price || 0) * (1 + Number(item.tarifa_iva || 0)));
                      const originalPvpTotal = unitPvp * Number(item.quantity || 1);
                      const finalPvpTotal = Number(calcLine.total_linea ?? originalPvpTotal);
                      return (
                        <>
                          <div className="text-right min-w-[58px]">
                            {hasDiscount && (
                              <span className="block text-[10px] text-[#9CA3AF] line-through tabular-nums">
                                ${originalPvpTotal.toFixed(2)}
                              </span>
                            )}
                            <span
                              className="text-xs font-extrabold text-[#111827] tabular-nums"
                              title={`Base $${Number(calcLine.subtotal_neto_linea ?? 0).toFixed(2)} + IVA $${Number(calcLine.iva_linea ?? 0).toFixed(2)}`}
                            >
                              ${finalPvpTotal.toFixed(2)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedLineItemForDiscount(item)}
                            className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                              hasDiscount
                                ? 'bg-red-600 border-red-600 text-white'
                                : 'bg-white border-[#E3E3E3] text-[#6B7280] hover:border-[#0B996F] hover:text-[#004227]'
                            }`}
                            title={hasDiscount ? `Descuento aplicado: -$${(calcLine.monto_descuento_pvp || lineDiscount).toFixed(2)}` : "Descuento del ítem"}
                          >
                            <Percent size={11} />
                          </button>
                        </>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => removeFromCart(item.productId)}
                      className="w-7 h-7 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 border border-red-100 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      title="Eliminar del carrito"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
            {cart.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center py-16 text-[#9CA3AF]">
                <div className="w-14 h-14 rounded-2xl bg-[#F4F7F5] border border-[#E3E3E3] flex items-center justify-center mb-3">
                  <ShoppingCart size={26} className="text-[#0B996F]/45" />
                </div>
                <p className="text-sm font-semibold text-[#4B5563]">Carrito vacío</p>
                <p className="text-xs text-[#9CA3AF] mt-0.5">Selecciona productos o escanea un código para comenzar</p>
              </div>
            )}
          </div>

          {/* ACCIONES Y TOTALES (Estilo Brevo limpio) */}
          <div className="p-4 space-y-3.5 shrink-0 bg-[#F7F9F8] border-t border-[#E3E3E3]">
            {/* DESCUENTO CARD */}
            {isDiscountOpen && (
              <div className="p-3 rounded-xl bg-white border border-[#E3E3E3] space-y-2 animate-in slide-in-from-top-2 duration-150">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-[#111827]">Descuento General</span>
                  <button
                    type="button"
                    onClick={() => { setIsDiscountOpen(false); setSelectedGeneralDiscount(null); }}
                    className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer bg-transparent border-none"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="space-y-2">
                  <UiSelect
                    value={selectedGeneralDiscount?.id || ''}
                    onChange={e => {
                      const discId = e.target.value;
                      if (!discId) {
                        setSelectedGeneralDiscount(null);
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
                    size="2"
                    color="gray"
                    className="w-full cursor-pointer"
                  >
                    <option value="">-- Sin Descuento General --</option>
                    {getActiveDiscounts('VENTA').map(d => (
                      <option key={d.id} value={d.id}>
                        {d.nombre} ({d.tipo_valor === 'PORCENTAJE' ? `${d.valor}%` : (d.tipo_valor === 'SIN_IVA' ? 'Sin IVA' : `$${d.valor}`)})
                      </option>
                    ))}
                  </UiSelect>

                  {selectedGeneralDiscount && (
                    <div className="flex justify-between items-center p-2 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-xs text-[#004227]">
                      <span>Aplicado: <strong>{selectedGeneralDiscount.nombre}</strong></span>
                      <button
                        type="button"
                        onClick={() => setSelectedGeneralDiscount(null)}
                        className="text-xs font-bold text-red-600 hover:underline cursor-pointer bg-transparent border-none"
                      >
                        Quitar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-[#4B5563]">
                <span>Subtotal (sin IVA)</span>
                <span className="font-mono font-semibold text-[#111827]">${getSubtotal().toFixed(2)}</span>
              </div>
              {productDiscountsTotal > 0 && (
                <div className="flex justify-between text-red-600 font-medium">
                  <span>Descuentos por Producto</span>
                  <span className="font-mono">-${productDiscountsTotal.toFixed(2)}</span>
                </div>
              )}
              {getDiscountAmount() > 0 && (
                <div className="flex justify-between text-red-600 font-medium">
                  <span>Descuento General</span>
                  <span className="font-mono">-${getDiscountAmount().toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-[#4B5563]">
                <span>Impuestos (IVA)</span>
                <span className="font-mono font-semibold text-[#111827]">${getIva().toFixed(2)}</span>
              </div>
              <div className="flex justify-between items-baseline pt-2.5 mt-1 border-t border-[#E3E3E3]">
                <span className="text-xs font-extrabold tracking-wide text-[#111827]">TOTAL A PAGAR</span>
                <span className="text-2xl font-extrabold text-[#004227] tabular-nums font-mono">
                  ${getTotal().toFixed(2)}
                </span>
              </div>
            </div>

            <div className="flex gap-2 pt-0.5">
              <button
                type="button"
                onClick={playCashRegisterSound}
                className="flex-1 h-11 px-3 rounded-xl bg-white border border-[#E3E3E3] hover:border-[#0B996F] hover:text-[#004227] text-[#374151] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                title="Simular Apertura de Gaveta de Dinero"
              >
                <Unlock size={14} className="text-[#0B996F]" />
                <span>Gaveta</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!validarCobro()) return;
                  setReceivedAmount('');
                  setPosPaymentMethod('efectivo');
                  setPaymentRefCode('');
                  setShowPaymentScreen(true);
                }}
                className="flex-[2.2] h-11 px-4 rounded-xl bg-[#0B996F] hover:bg-[#02835c] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer border-none transition-colors active:scale-[0.99]"
              >
                <Sparkles size={15} />
                <span>Cobrar (F12)</span>
              </button>
            </div>
          </div>

        </div>

        </UiBox>
        )}
      </UiBox>

      {/* DRAWER DE CONFIGURACIÓN DEL POS */}
      {isConfigOpen && (
        <>
          {/* Backdrop */}
          <UiBox 
            {...{"style":{"backgroundColor":"var(--black-a7)"},"className":"fixed inset-0 z-[120] animate-in fade-in duration-200"}}
            onClick={() => setIsConfigOpen(false)}
          />
          {/* Drawer Panel */}
          <div className="fixed top-0 right-0 h-full w-80 z-[130] flex flex-col bg-white border-l border-[#E3E3E3] text-[#111827] animate-in slide-in-from-right duration-200">
            <div className="p-4 border-b border-[#E3E3E3] bg-[#F7F9F8] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Settings size={16} className="text-[#0B996F]" />
                <h3 className="text-sm font-bold text-[#111827]">Gestión del POS</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsConfigOpen(false)}
                className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] flex items-center justify-center cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            
            <UiBox {...{"className":"flex-1 overflow-y-auto p-5 space-y-6 custom-scrollbar"}}>
              <UiBox {...{"className":"space-y-2"}}>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block"}}>Diseño de Productos</UiLabel>
                <UiBox {...{"className":"grid grid-cols-2 gap-2.5"}}>
                  <UiButton
                    type="button"
                    onClick={() => setPosConfig(prev => ({ ...prev, viewType: 'grid' }))}
                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, (posConfig.viewType === 'grid' ? {"variant":"solid","color":"green"} : {"variant":"surface","color":"gray"}))}
                  >
                    Grid
                  </UiButton>
                  <UiButton
                    type="button"
                    onClick={() => setPosConfig(prev => ({ ...prev, viewType: 'list' }))}
                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, (posConfig.viewType === 'list' ? {"variant":"solid","color":"green"} : {"variant":"surface","color":"gray"}))}
                  >
                    Lista
                  </UiButton>
                </UiBox>
              </UiBox>
              
              <UiBox {...{"className":"space-y-2"}}>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block"}}>Filtros de Búsqueda</UiLabel>
                <UiBox {...{"className":"grid grid-cols-2 gap-2.5"}}>
                  <UiButton
                    type="button"
                    onClick={() => setPosConfig(prev => ({ ...prev, showCarousel: false }))}
                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, (!posConfig.showCarousel ? {"variant":"solid","color":"blue"} : {"variant":"surface","color":"gray"}))}
                  >
                    Normales
                  </UiButton>
                  <UiButton
                    type="button"
                    onClick={() => setPosConfig(prev => ({ ...prev, showCarousel: true }))}
                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, (posConfig.showCarousel ? {"variant":"solid","color":"blue"} : {"variant":"surface","color":"gray"}))}
                  >
                    Carrusel
                  </UiButton>
                </UiBox>
              </UiBox>
              
              <UiBox {...{"className":"space-y-2"}}>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block"}}>Posición Detalle</UiLabel>
                <UiBox {...{"className":"grid grid-cols-2 gap-2.5"}}>
                  <UiButton
                    type="button"
                    onClick={() => setPosConfig(prev => ({ ...prev, cartPosition: 'left' }))}
                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, (posConfig.cartPosition === 'left' ? {"variant":"solid","color":"blue"} : {"variant":"surface","color":"gray"}))}
                  >
                    Izquierda
                  </UiButton>
                  <UiButton
                    type="button"
                    onClick={() => setPosConfig(prev => ({ ...prev, cartPosition: 'right' }))}
                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, (posConfig.cartPosition === 'right' ? {"variant":"solid","color":"blue"} : {"variant":"surface","color":"gray"}))}
                  >
                    Derecha
                  </UiButton>
                </UiBox>
              </UiBox>
              
              <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"space-y-2 pt-2"}}>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block"}}>Buscador y Lector</UiLabel>
                <UiButton
                  type="button"
                  onClick={() => setPosConfig(prev => ({ ...prev, barcodeMode: !prev.barcodeMode }))}
                  {...mergeThemeProps({"size":"2","variant":"outline","className":"w-full flex items-center justify-between"}, {}, (posConfig.barcodeMode ? {"variant":"solid","color":"blue"} : {"variant":"soft","color":"gray"}))}
                >
                  <UiText {...{"className":"flex items-center gap-1.5"}}>
                    <Barcode size={14} /> Modo Lector
                  </UiText>
                  <UiText {...{"size":"1","weight":"bold"}}>{posConfig.barcodeMode ? 'ACTIVO' : 'INACTIVO'}</UiText>
                </UiButton>
              </UiBox>
              
              <UiBox {...{"className":"space-y-2"}}>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block"}}>Checkout Exprés</UiLabel>
                <UiButton
                  type="button"
                  onClick={() => setPosConfig(prev => ({ ...prev, expressCheckout: !prev.expressCheckout }))}
                  {...mergeThemeProps({"size":"2","variant":"outline","className":"w-full flex items-center justify-between"}, {}, (posConfig.expressCheckout ? {"variant":"solid","color":"green"} : {"variant":"soft","color":"gray"}))}
                >
                  <UiText {...{"className":"flex items-center gap-1.5"}}>
                    <Zap size={14} /> Checkout 1-Paso
                  </UiText>
                  <UiText {...{"size":"1","weight":"bold"}}>{posConfig.expressCheckout ? 'ACTIVO' : 'INACTIVO'}</UiText>
                </UiButton>
              </UiBox>
              
              <UiBox {...{"className":"space-y-2"}}>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block"}}>Privacidad Stock</UiLabel>
                <UiButton
                  type="button"
                  onClick={() => setPosConfig(prev => ({ ...prev, showStock: !prev.showStock }))}
                  {...mergeThemeProps({"size":"2","variant":"outline","className":"w-full flex items-center justify-between"}, {}, (posConfig.showStock ? {"variant":"solid","color":"green"} : {"variant":"soft","color":"gray"}))}
                >
                  <UiText {...{"className":"flex items-center gap-1.5"}}>
                    <Eye size={14} /> Mostrar Stock
                  </UiText>
                  <UiText {...{"size":"1","weight":"bold"}}>{posConfig.showStock ? 'ACTIVO' : 'INACTIVO'}</UiText>
                </UiButton>
              </UiBox>
            </UiBox>
          </div>
        </>
      )}

      {/* ENTRADAS Y SALIDAS DE EFECTIVO EN CAJA */}
      <PosCashMovementsModal
        isOpen={isCashMovementsOpen}
        onClose={() => setIsCashMovementsOpen(false)}
        activeSession={activeSession}
        arqueo={liveArqueo}
        movements={cashMovements}
        onAddMovement={handleAddCashMovement}
        onVoidMovement={handleVoidCashMovement}
      />

      {/* ARQUEO Y CIERRE DE CAJA DIALOG */}
      <PosCashCloseModal
        isOpen={isClosingOpen}
        onClose={() => setIsClosingOpen(false)}
        activeSession={activeSession}
        sessionTxs={liveSessionTxs}
        cashMovements={cashMovements}
        closingForm={closingForm}
        setClosingForm={setClosingForm}
        denominations={denominations}
        setDenominations={setDenominations}
        isClosing={isClosingSession}
        isSavingPartial={isSavingPartialArqueo}
        onSavePartialArqueo={handleSavePartialArqueo}
        onConfirmClose={handleCloseSession}
        onOpenMovements={() => {
          setIsClosingOpen(false);
          setIsCashMovementsOpen(true);
        }}
        onPrintReport={handlePrintCashReport}
      />

      {/* CHECKOUT WIZARD MODAL (FULLSCREEN PASOS) */}
      {isCheckoutOpen && (
        <UiBox {...mergeThemeProps({"className":"fixed inset-0 z-[110] flex flex-col overflow-hidden animate-in fade-in duration-200"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--gray-11)"}})}>
          <UiBox {...{"className":"flex-1 flex flex-col overflow-hidden max-h-screen duration-300"}}>
            
            {/* WIZARD PROGRESS HEADER */}
            <UiBox {...mergeThemeProps({"style":{"borderBottom":"1px solid var(--gray-a6)"},"className":"px-6 py-4.5 flex items-center justify-between shrink-0"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--gray-12)"}})}>
              <UiBox {...{"className":"max-w-4xl mx-auto w-full flex items-center justify-between"}}>
                <UiBox {...{"className":"flex items-center gap-2"}}>
                  <ShoppingCart size={16} {...{"style":{"color":"var(--blue-12)"}}} />
                  <UiHeading as="h3" {...{"size":"3","weight":"bold"}}>Checkout Comercial POS</UiHeading>
                </UiBox>
                {posConfig.expressCheckout ? (
                  <UiBox {...{"style":{"color":"var(--green-11)","backgroundColor":"var(--green-3)","border":"1px solid var(--gray-a6)","borderRadius":"var(--radius-3)"},"className":"flex items-center gap-1.5 px-2.5 py-1"}}>
                    ⚡ MODO EXPRÉS (PASO ÚNICO)
                  </UiBox>
                ) : (
                  <UiBox {...{"className":"flex items-center gap-1.5"}}>
                    <UiText {...(checkoutStep === 1 ? {"color":"blue"} : {"color":"gray"})}>1. Cliente</UiText>
                    <ChevronRight size={11} {...{"style":{"color":"var(--gray-11)"}}} />
                    <UiText {...(checkoutStep === 2 ? {"color":"blue"} : {"color":"gray"})}>2. Métodos de Pago</UiText>
                    <ChevronRight size={11} {...{"style":{"color":"var(--gray-11)"}}} />
                    <UiText {...(checkoutStep === 3 ? {"color":"blue"} : {"color":"gray"})}>3. Emisión</UiText>
                  </UiBox>
                )}
                <UiModalCloseButton onClick={() => setIsCheckoutOpen(false)} />
              </UiBox>
            </UiBox>

            {/* WIZARD CONTENT */}
            <UiBox {...{"className":"flex-1 overflow-y-auto p-6"}}>
              <UiBox {...{"className":"max-w-4xl mx-auto w-full space-y-6"}}>
              
              {posConfig.expressCheckout ? (
                <UiBox {...{"className":"grid grid-cols-1 md:grid-cols-2 gap-6"}}>
                  {/* COLUMNA IZQUIERDA: CLIENTE Y DETALLE */}
                  <UiBox {...{"className":"space-y-4"}}>
                    {/* CLIENTE */}
                    <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-3"})}>
                      <UiHeading as="h4" {...mergeThemeProps({"size":"2","weight":"bold","color":"gray","highContrast":true})}>Cliente de la Venta</UiHeading>
                      <UiBox {...{"className":"flex items-center gap-2"}}>
                        <UiBox {...{"className":"flex-1"}}>
                          <UiSelect
                            value={selectedClientId} 
                            onChange={e => setSelectedClientId(e.target.value)} 
                            {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}
                          >
                            <option value="" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Seleccionar cliente...</option>
                            <option value="consumidor_final" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Consumidor Final (9999999999999)</option>
                            {thirdParties.filter(tp => tp.type !== 'proveedor' && tp.type !== 'empleado').map(tp => (
                              <option key={tp.id} value={tp.id} {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>{tp.name} - RUC: {String(tp.ruc)}</option>
                            ))}
                          </UiSelect>
                        </UiBox>
                        <UiButton
                          type="button" 
                          onClick={() => {
                            setQuickAddFormData({
                              name: '', ruc: '', email: '', tipoIdentificacion: 'ruc', direccion: '', telefono: '', tipoContribuyente: 'general'
                            });
                            setIsQuickAddOpen(true);
                          }}
                          {...{"variant":"solid","color":"blue","className":"shrink-0"}}
                        >
                          Crear
                        </UiButton>
                      </UiBox>
                    </UiBox>

                    {/* DATOS CLIENTE */}
                    <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-4 space-y-2"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--gray-12)"}})}>
                      <UiText as="p" {...mergeThemeProps({"weight":"bold","color":"gray","highContrast":true})}>Datos Facturación del Receptor:</UiText>
                      <UiBox {...{"className":"grid grid-cols-2 gap-2 pt-1"}}>
                        <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Razón Social:</UiText> {getSelectedClient().name}</UiText>
                        <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Identificación:</UiText> {getSelectedClient().ruc}</UiText>
                        <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Teléfono:</UiText> {getSelectedClient().telefono || '-'}</UiText>
                        <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Email:</UiText> {getSelectedClient().email || '-'}</UiText>
                        <UiText as="p" {...{"className":"col-span-2"}}><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Dirección:</UiText> {getSelectedClient().direccion || '-'}</UiText>
                      </UiBox>
                    </UiBox>

                    {/* PREVISUALIZACION DETALLE */}
                    <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-4 space-y-3"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--gray-12)"}})}>
                      <UiHeading as="h4" {...mergeThemeProps({"size":"2","weight":"bold","color":"gray","highContrast":true})}>Ítems a Facturar</UiHeading>
                      <UiBox {...{"className":"max-h-[140px] overflow-y-auto space-y-1.5 pr-1 custom-scrollbar"}}>
                        {cart.map((item, idx) => {
                          const calcLine = totalsResult.items?.[idx] || item;
                          const lineTotal = Number(calcLine.total_linea ?? (item.price * item.quantity));
                          return (
                            <UiBox key={idx} {...{"className":"flex justify-between"}}>
                              <UiText {...{"className":"opacity-80"}}>{item.quantity}x {item.name}</UiText>
                              <UiText {...{"weight":"bold"}}>${lineTotal.toFixed(2)}</UiText>
                            </UiBox>
                          );
                        })}
                      </UiBox>
                      <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)","color":"var(--gray-12)"},"className":"pt-2.5 mt-2 flex justify-between"})}>
                        <UiText>Base: ${getSubtotal().toFixed(2)} • IVA: ${getIva().toFixed(2)}</UiText>
                        {getDiscountAmount() > 0 && <UiText {...{"color":"red","weight":"bold"}}>Desc: -${getDiscountAmount().toFixed(2)}</UiText>}
                        <UiText {...{"color":"blue"}}>TOTAL: ${totalToPay.toFixed(2)}</UiText>
                      </UiBox>
                    </UiBox>
                  </UiBox>

                  {/* COLUMNA DERECHA: METODOS DE PAGO Y VUELTO */}
                  <UiBox {...{"className":"space-y-4"}}>
                    <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-4 flex justify-between items-center"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--blue-12)"}})}>
                      <UiText {...{"size":"2","weight":"bold"}}>TOTAL A COBRAR:</UiText>
                      <UiText {...{"size":"6","weight":"bold"}}>${totalToPay.toFixed(2)}</UiText>
                    </UiBox>

                    <UiBox {...{"className":"space-y-3"}}>
                      <UiHeading as="h4" {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true})}>Medios de Pago (Admite Combinados)</UiHeading>
                      
                      <UiBox {...{"className":"grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3"}}>
                        {[
                          { id: 'efectivo', label: 'Efectivo', icon: DollarSign, key: 'efectivo' },
                          { id: 'transferencia', label: 'Transf.', icon: RefreshCw, key: 'transferencia' },
                          { id: 'tarjeta', label: 'Tarjeta', icon: CreditCard, key: 'tarjeta' },
                          { id: 'cruce_cuentas', label: 'Crédito', icon: User, key: 'cruce_cuentas' }
                        ].map(m => {
                          const isSelected = activePayments[m.key];
                          return (
                            <UiButton
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setActivePayments(prev => {
                                  const updated = { ...prev, [m.key]: !prev[m.key] };
                                  if (!updated[m.key]) {
                                    setPayments(p => ({ ...p, [m.key]: 0 }));
                                  } else {
                                    const ef = m.key === 'efectivo' ? 0 : Number(payments.efectivo) || 0;
                                    const tr = m.key === 'transferencia' ? 0 : Number(payments.transferencia) || 0;
                                    const tj = m.key === 'tarjeta' ? 0 : Number(payments.tarjeta) || 0;
                                    const cr = m.key === 'cruce_cuentas' ? 0 : Number(payments.cruce_cuentas) || 0;
                                    const remaining = Math.max(0, totalToPay - ef - tr - tj - cr);
                                    setPayments(p => ({ ...p, [m.key]: remaining > 0 ? remaining.toFixed(2) : '' }));
                                  }
                                  return updated;
                                });
                              }}
                              {...mergeThemeProps({"variant":"outline","className":"flex flex-col items-center justify-center gap-1 cursor-pointer"}, {}, (isSelected ? {"variant":"solid","color":"blue"} : {"variant":"surface","color":"gray"}))}
                            >
                              <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)"},"className":"w-7 h-7 flex items-center justify-center"}, {}, (isSelected ? {"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--blue-9)"}} : {"style":{"backgroundColor":"var(--gray-4)","color":"var(--gray-11)"}}))}>
                                <m.icon size={12} />
                              </UiBox>
                              <UiText {...{"size":"1","weight":"bold"}}>{m.label}</UiText>
                            </UiButton>
                          );
                        })}
                      </UiBox>

                      <UiBox {...{"className":"grid grid-cols-1 sm:grid-cols-2 gap-3"}}>
                        {/* Efectivo */}
                        {activePayments.efectivo && (
                          <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-3 space-y-1.5"})}>
                            <UiBox {...{"className":"flex justify-between items-center mb-0.5"}}>
                              <UiText {...{"size":"1","weight":"bold","className":"block"}}>Efectivo ($)</UiText>
                              <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>Monto Recibido</UiText>
                            </UiBox>
                            <UiInput type="number" step="0.01" value={payments.efectivo || ''} onChange={e => setPayments({...payments, efectivo: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                            <UiBox {...{"className":"flex gap-1.5 mt-1.5 flex-wrap"}}>
                              {[10, 20, 50].map(val => (
                                <UiButton
                                  key={val}
                                  type="button"
                                  onClick={() => {
                                    const current = Number(payments.efectivo) || 0;
                                    setPayments({ ...payments, efectivo: (current + val).toFixed(2) });
                                  }}
                                  {...mergeThemeProps({"size":"2","variant":"outline"}, {}, {"variant":"surface","color":"blue"})}
                                >
                                  +{val}
                                </UiButton>
                              ))}
                              <UiButton
                                type="button"
                                onClick={() => {
                                  const pending = Math.max(0, totalToPay - (Number(payments.tarjeta) || 0) - (Number(payments.transferencia) || 0) - (Number(payments.cruce_cuentas) || 0));
                                  setPayments({ ...payments, efectivo: pending.toFixed(2) });
                                }}
                                {...mergeThemeProps({"size":"2","variant":"outline"}, {}, {"variant":"soft","color":"blue"})}
                              >
                                Exacto
                              </UiButton>
                            </UiBox>
                          </UiBox>
                        )}

                        {/* Tarjeta */}
                        {activePayments.tarjeta && (
                          <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-3 space-y-1.5"})}>
                            <UiBox {...{"className":"flex justify-between items-center mb-0.5"}}>
                              <UiText {...{"size":"1","weight":"bold","className":"block"}}>Tarjeta ($)</UiText>
                              <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>Monto Tarjeta</UiText>
                            </UiBox>
                            <UiInput type="number" step="0.01" value={payments.tarjeta || ''} onChange={e => setPayments({...payments, tarjeta: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                            <UiInput type="text" value={payments.tarjetaRef} onChange={e => setPayments({...payments, tarjetaRef: e.target.value})} {...mergeThemeProps({"size":"2","className":"w-full"})} placeholder="Ref/Aut" />
                          </UiBox>
                        )}

                        {/* Transferencia */}
                        {activePayments.transferencia && (
                          <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-3 space-y-1.5"})}>
                            <UiBox {...{"className":"flex justify-between items-center mb-0.5"}}>
                              <UiText {...{"size":"1","weight":"bold","className":"block"}}>Transferencia ($)</UiText>
                              <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>Monto Transferido</UiText>
                            </UiBox>
                            <UiInput type="number" step="0.01" value={payments.transferencia || ''} onChange={e => setPayments({...payments, transferencia: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                            <UiSelect
                              value={payments.transferenciaBankId || ''}
                              onChange={e => {
                                const selBank = bankAccounts.find(b => b.id === e.target.value);
                                setPayments({
                                  ...payments,
                                  transferenciaBankId: e.target.value,
                                  transferenciaRef: payments.transferenciaRef || (selBank ? `${selBank.banco || selBank.nombre}` : '')
                                });
                              }}
                              {...mergeThemeProps({"size":"2","className":"w-full"})}
                            >
                              <option value="">-- Cuenta Bancaria Destino --</option>
                              {bankAccounts.map(b => (
                                <option key={b.id} value={b.id}>
                                  {b.banco || b.nombre} ({b.tipoCuenta || 'Cta'} {b.numeroCuenta || ''}) - Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                                </option>
                              ))}
                            </UiSelect>
                            <UiInput type="text" value={payments.transferenciaRef} onChange={e => setPayments({...payments, transferenciaRef: e.target.value})} {...mergeThemeProps({"size":"2","className":"w-full"})} placeholder="Nro Ref" />
                          </UiBox>
                        )}

                        {/* Cruce de Cuentas */}
                        {activePayments.cruce_cuentas && (() => {
                          const client = thirdParties.find(t => t.id === selectedClientId);
                          const hasCreditLine = client?.hasCredit || (Number(client?.creditLimit || client?.limiteCredito || 0) > 0);
                          const creditLimit = Number(client?.creditLimit || client?.limiteCredito || 0);
                          return (
                            <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-3 space-y-1.5"})}>
                              <UiBox {...{"className":"flex justify-between items-center mb-0.5"}}>
                                <UiText {...{"size":"1","weight":"bold","className":"block"}}>Crédito / CxC ($)</UiText>
                                <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>
                                  {hasCreditLine ? `Cupo: $${creditLimit.toFixed(2)}` : 'Sin Cupo'}
                                </UiText>
                              </UiBox>
                              <UiInput type="number" step="0.01" value={payments.cruce_cuentas || ''} onChange={e => setPayments({...payments, cruce_cuentas: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                              <UiInput type="text" value={payments.cruceRef} onChange={e => setPayments({...payments, cruceRef: e.target.value})} {...mergeThemeProps({"size":"2","className":"w-full"})} placeholder="Nro Doc / Pagaré" />
                              
                              {/* Supervisor Authorization Banner / Button */}
                              {creditAuthData ? (
                                <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-2)","backgroundColor":"var(--green-3)","border":"1px solid var(--green-6)"},"className":"p-2 flex items-center justify-between text-xs"})}>
                                  <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"green"})}>✓ Crédito autorizado ({creditAuthData.authorizedBy})</UiText>
                                  <UiButton type="button" onClick={() => setCreditAuthData(null)} {...mergeThemeProps({"size":"1","variant":"ghost","color":"gray"})}>Quitar</UiButton>
                                </UiBox>
                              ) : !hasCreditLine ? (
                                <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-2)","backgroundColor":"var(--amber-3)","border":"1px solid var(--amber-6)"},"className":"p-2 space-y-1"})}>
                                  <UiText {...mergeThemeProps({"size":"1","color":"amber","weight":"bold"})}>Cliente sin línea de crédito activa.</UiText>
                                  <UiButton
                                    type="button"
                                    onClick={() => setIsCreditAuthOpen(true)}
                                    {...mergeThemeProps({"size":"1","variant":"solid","color":"amber","className":"w-full font-bold"})}
                                  >
                                    Solicitar Autorización de Crédito
                                  </UiButton>
                                </UiBox>
                              ) : null}
                            </UiBox>
                          );
                        })()}
                      </UiBox>
                    </UiBox>

                    <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","fontFamily":"var(--code-font-family)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)","color":"var(--gray-12)"},"className":"p-4 space-y-1"})}>
                      <UiBox {...{"className":"flex justify-between"}}>
                        <UiText>Total Pagado:</UiText>
                        <UiText {...mergeThemeProps({"weight":"bold","color":"gray","highContrast":true})}>${paidTotal.toFixed(2)}</UiText>
                      </UiBox>
                      {remainingDue > 0 ? (
                        <UiBox {...{"style":{"color":"var(--amber-11)"},"className":"flex justify-between animate-pulse"}}>
                          <UiText>Falta Pagar:</UiText>
                          <UiText>${remainingDue.toFixed(2)}</UiText>
                        </UiBox>
                      ) : (
                        <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)","color":"var(--green-12)"},"className":"flex justify-between pt-1"})}>
                          <UiText>Cambio / Vuelto:</UiText>
                          <UiText>${changeDue.toFixed(2)}</UiText>
                        </UiBox>
                      )}
                    </UiBox>
                  </UiBox>
                </UiBox>
              ) : (
                <>
                  {/* PASO 1: CLIENTE */}
                  {checkoutStep === 1 && (
                    <UiBox {...{"className":"space-y-4 animate-in slide-in-from-right-4 duration-300"}}>
                      <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-3"})}>
                        <UiHeading as="h4" {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true})}>Cliente de la Venta</UiHeading>
                        <UiBox {...{"className":"flex items-center gap-2"}}>
                          <UiBox {...{"className":"flex-1"}}>
                            <UiSelect
                              value={selectedClientId} 
                              onChange={e => setSelectedClientId(e.target.value)} 
                              {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}
                            >
                              <option value="" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Seleccionar cliente...</option>
                              <option value="consumidor_final" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Consumidor Final (9999999999999)</option>
                              {thirdParties.filter(tp => tp.type !== 'proveedor' && tp.type !== 'empleado').map(tp => (
                                <option key={tp.id} value={tp.id} {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>{tp.name} - RUC: {String(tp.ruc)}</option>
                              ))}
                            </UiSelect>
                          </UiBox>
                          <UiButton
                            type="button" 
                            onClick={() => {
                              setQuickAddFormData({
                                name: '', ruc: '', email: '', tipoIdentificacion: 'ruc', direccion: '', telefono: '', tipoContribuyente: 'general'
                              });
                              setIsQuickAddOpen(true);
                            }}
                            {...{"variant":"solid","color":"blue","className":"shrink-0"}}
                          >
                            Crear Nuevo Cliente
                          </UiButton>
                        </UiBox>
                      </UiBox>

                      <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-3"})}>
                        <UiHeading as="h4" {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true})}>Tipo de Documento a Emitir</UiHeading>
                        {sriConfig?.rucActivo === false && (
                          <UiBox {...{"style":{"backgroundColor":"var(--amber-3)","border":"1px solid var(--gray-a6)","color":"var(--amber-11)","borderRadius":"var(--radius-3)"},"className":"p-3 flex items-center gap-2"}}>
                            <ShieldAlert size={16} {...{"className":"shrink-0"}} />
                            <UiText>Facturación electrónica deshabilitada (RUC inactivo). Solo se permiten Recibos.</UiText>
                          </UiBox>
                        )}
                        <UiSelect
                          value={posDocType} 
                          onChange={e => {
                            if (sriConfig?.rucActivo === false && e.target.value === 'factura') {
                              showToast("El RUC de la empresa está inactivo. Solo puede emitir Recibos.", "error");
                              return;
                            }
                            setPosDocType(e.target.value);
                          }} 
                          {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}
                        >
                          <option value="factura" disabled={sriConfig?.rucActivo === false} {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>
                            Factura Electrónica {sriConfig?.rucActivo === false ? '(Bloqueado - RUC Inactivo)' : ''}
                          </option>
                          <option value="nota_venta" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Recibo (Nota de Venta)</option>
                        </UiSelect>
                      </UiBox>

                      <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-4 space-y-2"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--gray-12)"}})}>
                        <UiText as="p" {...mergeThemeProps({"weight":"bold","color":"gray","highContrast":true})}>Datos Facturación del Receptor:</UiText>
                        <UiBox {...{"className":"grid grid-cols-2 gap-3 pt-1"}}>
                          <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Razón Social:</UiText> {getSelectedClient().name}</UiText>
                          <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Identificación:</UiText> {getSelectedClient().ruc}</UiText>
                          <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Teléfono:</UiText> {getSelectedClient().telefono || '-'}</UiText>
                          <UiText as="p"><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Email:</UiText> {getSelectedClient().email || '-'}</UiText>
                          <UiText as="p" {...{"className":"col-span-2"}}><UiText {...mergeThemeProps({"weight":"bold","color":"blue"})}>Dirección:</UiText> {getSelectedClient().direccion || '-'}</UiText>
                        </UiBox>
                      </UiBox>
                    </UiBox>
                  )}

                  {/* PASO 2: METODOS DE PAGO */}
                  {checkoutStep === 2 && (
                    <UiBox {...{"className":"space-y-4 animate-in slide-in-from-right-4 duration-300"}}>
                      <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-4.5 flex justify-between items-center"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--blue-12)"}})}>
                        <UiText {...{"size":"2","weight":"bold"}}>TOTAL A PAGAR:</UiText>
                        <UiText {...{"size":"5","weight":"bold"}}>${totalToPay.toFixed(2)}</UiText>
                      </UiBox>

                      <UiBox {...{"className":"space-y-3"}}>
                        <UiHeading as="h4" {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true})}>Medios de Pago (Admite combinados)</UiHeading>
                        
                        <UiBox {...{"className":"grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-5"}}>
                          {[
                            { id: 'efectivo', label: 'Efectivo', icon: DollarSign, key: 'efectivo' },
                            { id: 'transferencia', label: 'Transf.', icon: RefreshCw, key: 'transferencia' },
                            { id: 'tarjeta', label: 'Tarjeta', icon: CreditCard, key: 'tarjeta' },
                            { id: 'cruce_cuentas', label: 'Crédito', icon: User, key: 'cruce_cuentas' }
                          ].map(m => {
                            const isSelected = activePayments[m.key];
                            return (
                              <UiButton
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setActivePayments(prev => {
                                    const updated = { ...prev, [m.key]: !prev[m.key] };
                                    if (!updated[m.key]) {
                                      setPayments(p => ({ ...p, [m.key]: 0 }));
                                    } else {
                                      const ef = m.key === 'efectivo' ? 0 : Number(payments.efectivo) || 0;
                                      const tr = m.key === 'transferencia' ? 0 : Number(payments.transferencia) || 0;
                                      const tj = m.key === 'tarjeta' ? 0 : Number(payments.tarjeta) || 0;
                                      const cr = m.key === 'cruce_cuentas' ? 0 : Number(payments.cruce_cuentas) || 0;
                                      const remaining = Math.max(0, totalToPay - ef - tr - tj - cr);
                                      setPayments(p => ({ ...p, [m.key]: remaining > 0 ? remaining.toFixed(2) : '' }));
                                    }
                                    return updated;
                                  });
                                }}
                                {...mergeThemeProps({"variant":"outline","className":"flex flex-col items-center justify-center gap-1.5 cursor-pointer"}, {}, (isSelected ? {"variant":"solid","color":"blue"} : {"variant":"surface","color":"gray"}))}
                              >
                                <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)"},"className":"w-8 h-8 flex items-center justify-center"}, {}, (isSelected ? {"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--blue-9)"}} : {"style":{"backgroundColor":"var(--gray-4)","color":"var(--gray-11)"}}))}>
                                  <m.icon size={14} />
                                </UiBox>
                                <UiText {...{"size":"1","weight":"bold"}}>{m.label}</UiText>
                              </UiButton>
                            );
                          })}
                        </UiBox>

                        <UiBox {...{"className":"grid grid-cols-1 md:grid-cols-2 gap-4"}}>
                          {/* Efectivo */}
                          {activePayments.efectivo && (
                            <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-2"})}>
                              <UiBox {...{"className":"flex justify-between items-center mb-1"}}>
                                <UiBox {...{"className":"flex items-center gap-2"}}>
                                  <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--blue-9)","color":"var(--color-background)"},"className":"w-6 h-6 flex items-center justify-center"}}><DollarSign size={12} /></UiBox>
                                  <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block"})}>Efectivo ($)</UiText>
                                </UiBox>
                                <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>Monto Recibido</UiText>
                              </UiBox>
                              <UiInput type="number" step="0.01" value={payments.efectivo || ''} onChange={e => setPayments({...payments, efectivo: e.target.value})} {...{"size":"3","className":"w-full"}} placeholder="0.00" />
                              <UiBox {...{"className":"flex flex-wrap gap-1.5 mt-2"}}>
                                {[5, 10, 20, 50, 100].map(val => (
                                  <UiButton
                                    key={val}
                                    type="button"
                                    onClick={() => {
                                      const current = Number(payments.efectivo) || 0;
                                      setPayments({ ...payments, efectivo: (current + val).toFixed(2) });
                                    }}
                                    {...mergeThemeProps({"size":"2","variant":"outline"}, {}, {"variant":"surface","color":"blue"})}
                                  >
                                    +{val}
                                  </UiButton>
                                ))}
                                <UiButton
                                  type="button"
                                  onClick={() => {
                                    const pending = Math.max(0, totalToPay - (Number(payments.tarjeta) || 0) - (Number(payments.transferencia) || 0) - (Number(payments.cruce_cuentas) || 0));
                                    setPayments({ ...payments, efectivo: pending.toFixed(2) });
                                  }}
                                  {...mergeThemeProps({"size":"2","variant":"outline"}, {}, {"variant":"soft","color":"blue"})}
                                >
                                  Exacto
                                </UiButton>
                              </UiBox>
                            </UiBox>
                          )}
                          
                          {/* Tarjeta */}
                          {activePayments.tarjeta && (
                            <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-2"})}>
                              <UiBox {...{"className":"flex justify-between items-center mb-1"}}>
                                <UiBox {...{"className":"flex items-center gap-2"}}>
                                  <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--blue-9)","color":"var(--color-background)"},"className":"w-6 h-6 flex items-center justify-center"}}><CreditCard size={12} /></UiBox>
                                  <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block"})}>Tarjeta (Crédito/Débito) ($)</UiText>
                                </UiBox>
                                <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>Monto Tarjeta</UiText>
                              </UiBox>
                              <UiInput type="number" step="0.01" value={payments.tarjeta || ''} onChange={e => setPayments({...payments, tarjeta: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                              <UiInput type="text" value={payments.tarjetaRef} onChange={e => setPayments({...payments, tarjetaRef: e.target.value})} {...mergeThemeProps({"size":"2","className":"w-full mt-1.5"})} placeholder="Ref / Autorización" />
                            </UiBox>
                          )}

                          {/* Transferencia */}
                          {activePayments.transferencia && (
                            <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-2"})}>
                              <UiBox {...{"className":"flex justify-between items-center mb-1"}}>
                                <UiBox {...{"className":"flex items-center gap-2"}}>
                                  <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--blue-9)","color":"var(--color-background)"},"className":"w-6 h-6 flex items-center justify-center"}}><RefreshCw size={12} /></UiBox>
                                  <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block"})}>Transferencia Bancaria ($)</UiText>
                                </UiBox>
                                <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>Monto Transferido</UiText>
                              </UiBox>
                              <UiInput type="number" step="0.01" value={payments.transferencia || ''} onChange={e => setPayments({...payments, transferencia: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                              <UiSelect
                                value={payments.transferenciaBankId || ''}
                                onChange={e => {
                                  const selBank = bankAccounts.find(b => b.id === e.target.value);
                                  setPayments({
                                    ...payments,
                                    transferenciaBankId: e.target.value,
                                    transferenciaRef: payments.transferenciaRef || (selBank ? `${selBank.banco || selBank.nombre}` : '')
                                  });
                                }}
                                {...mergeThemeProps({"size":"2","className":"w-full mt-1.5"})}
                              >
                                <option value="">-- Cuenta Bancaria Destino --</option>
                                {bankAccounts.map(b => (
                                  <option key={b.id} value={b.id}>
                                    {b.banco || b.nombre} ({b.tipoCuenta || 'Cta'} {b.numeroCuenta || ''}) - Saldo: ${Number(b.saldoActual || 0).toFixed(2)}
                                  </option>
                                ))}
                              </UiSelect>
                              <UiInput type="text" value={payments.transferenciaRef} onChange={e => setPayments({...payments, transferenciaRef: e.target.value})} {...mergeThemeProps({"size":"2","className":"w-full mt-1.5"})} placeholder="Nro Referencia / Comprobante" />
                            </UiBox>
                          )}

                          {/* Cruce de Cuentas */}
                          {activePayments.cruce_cuentas && (() => {
                            const client = thirdParties.find(t => t.id === selectedClientId);
                            const hasCreditLine = client?.hasCredit || (Number(client?.creditLimit || client?.limiteCredito || 0) > 0);
                            const creditLimit = Number(client?.creditLimit || client?.limiteCredito || 0);
                            return (
                              <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 space-y-2"})}>
                                <UiBox {...{"className":"flex justify-between items-center mb-1"}}>
                                  <UiBox {...{"className":"flex items-center gap-2"}}>
                                    <UiBox {...{"style":{"borderRadius":"var(--radius-3)","backgroundColor":"var(--blue-9)","color":"var(--color-background)"},"className":"w-6 h-6 flex items-center justify-center"}}><User size={12} /></UiBox>
                                    <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block"})}>Cruce de Cuentas / Crédito ($)</UiText>
                                  </UiBox>
                                  <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"gray"})}>
                                    {hasCreditLine ? `Cupo: $${creditLimit.toFixed(2)}` : 'Sin Cupo'}
                                  </UiText>
                                </UiBox>
                                <UiInput type="number" step="0.01" value={payments.cruce_cuentas || ''} onChange={e => setPayments({...payments, cruce_cuentas: e.target.value})} {...{"size":"2","className":"w-full"}} placeholder="0.00" />
                                <UiInput type="text" value={payments.cruceRef} onChange={e => setPayments({...payments, cruceRef: e.target.value})} {...mergeThemeProps({"size":"2","className":"w-full mt-1.5"})} placeholder="Nro de Documento Relacionado / Pagaré" />

                                {/* Supervisor Authorization Banner / Button */}
                                {creditAuthData ? (
                                  <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-2)","backgroundColor":"var(--green-3)","border":"1px solid var(--green-6)"},"className":"p-2 flex items-center justify-between text-xs"})}>
                                    <UiText {...mergeThemeProps({"size":"1","weight":"bold","color":"green"})}>✓ Crédito autorizado ({creditAuthData.authorizedBy})</UiText>
                                    <UiButton type="button" onClick={() => setCreditAuthData(null)} {...mergeThemeProps({"size":"1","variant":"ghost","color":"gray"})}>Quitar</UiButton>
                                  </UiBox>
                                ) : !hasCreditLine ? (
                                  <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-2)","backgroundColor":"var(--amber-3)","border":"1px solid var(--amber-6)"},"className":"p-2 space-y-1.5"})}>
                                    <UiText {...mergeThemeProps({"size":"1","color":"amber","weight":"bold"})}>El cliente no tiene línea de crédito activa.</UiText>
                                    <UiButton
                                      type="button"
                                      onClick={() => setIsCreditAuthOpen(true)}
                                      {...mergeThemeProps({"size":"1","variant":"solid","color":"amber","className":"w-full font-bold"})}
                                    >
                                      Solicitar Autorización de Crédito a Administración
                                    </UiButton>
                                  </UiBox>
                                ) : null}
                              </UiBox>
                            );
                          })()}
                        </UiBox>
                      </UiBox>

                      <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","fontFamily":"var(--code-font-family)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)","color":"var(--gray-12)"},"className":"p-4 space-y-2.5"})}>
                        <UiBox {...{"className":"flex justify-between"}}>
                          <UiText>Total Pagado:</UiText>
                          <UiText {...mergeThemeProps({"weight":"bold","color":"gray","highContrast":true})}>${paidTotal.toFixed(2)}</UiText>
                        </UiBox>
                        {remainingDue > 0 ? (
                          <UiBox {...{"style":{"color":"var(--amber-11)"},"className":"flex justify-between"}}>
                            <UiText>Falta Pagar:</UiText>
                            <UiText>${remainingDue.toFixed(2)}</UiText>
                          </UiBox>
                        ) : (
                          <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)","color":"var(--green-12)"},"className":"flex justify-between pt-1"})}>
                            <UiText>Cambio / Vuelto en Efectivo:</UiText>
                            <UiText>${changeDue.toFixed(2)}</UiText>
                          </UiBox>
                        )}
                      </UiBox>
                    </UiBox>
                  )}

                  {/* PASO 3: CONFIRMACIÓN Y EMISION */}
                  {checkoutStep === 3 && (
                    <UiBox {...{"className":"space-y-4 animate-in slide-in-from-right-4 duration-300"}}>
                      <UiCard {...mergeThemeProps({"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--gray-12)"},"className":"p-5 space-y-3"})}>
                        <UiHeading as="h4" {...mergeThemeProps({"size":"2","weight":"bold","color":"gray","highContrast":true,"className":"text-center pb-2"})}>PREVISUALIZACIÓN DE FACTURA (RIDE)</UiHeading>
                        
                        <UiBox {...{"className":"grid grid-cols-2 gap-4 leading-normal"}}>
                          <UiBox>
                            <UiText as="p" {...mergeThemeProps({"weight":"bold","color":"blue"})}>RECEPTOR</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}><UiText {...{"weight":"bold"}}>Razon Social:</UiText> {getSelectedClient().name}</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}><UiText {...{"weight":"bold"}}>RUC/CI:</UiText> {getSelectedClient().ruc}</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}><UiText {...{"weight":"bold"}}>Correo:</UiText> {getSelectedClient().email}</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}><UiText {...{"weight":"bold"}}>Dirección:</UiText> {getSelectedClient().direccion}</UiText>
                          </UiBox>
                          <UiBox {...{"className":"text-right"}}>
                            <UiText as="p" {...mergeThemeProps({"weight":"bold","color":"blue"})}>COMPROBANTE</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}>Establecimiento: {activeSession.branch}</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}>Fecha: {getEcuadorDateString().split('-').reverse().join('/')}</UiText>
                            <UiText as="p" {...{"color":"gray","highContrast":true,"weight":"medium"}}>Ambiente SRI: PRUEBAS (Offline)</UiText>
                          </UiBox>
                        </UiBox>

                        <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"pt-3"})}>
                          <UiText as="p" {...mergeThemeProps({"weight":"bold","size":"1","color":"blue","className":"mb-1.5"})}>Ítems Detallados</UiText>
                          <UiBox {...{"className":"space-y-1"}}>
                            {cart.map((item, idx) => {
                              const calcLine = totalsResult.items?.[idx] || item;
                              const lineTotal = Number(calcLine.total_linea ?? (item.price * item.quantity));
                              return (
                                <UiBox key={idx} {...{"className":"flex justify-between"}}>
                                  <UiText {...{"color":"gray","highContrast":true,"weight":"bold"}}>{item.quantity}x {item.name}</UiText>
                                  <UiText {...mergeThemeProps({"weight":"bold","color":"gray","highContrast":true})}>${lineTotal.toFixed(2)}</UiText>
                                </UiBox>
                              );
                            })}
                          </UiBox>
                        </UiBox>

                        <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)","color":"var(--gray-12)"},"className":"pt-3 flex justify-between"})}>
                          <UiText>Total Neto Cobrado:</UiText>
                          <UiText {...{"color":"blue"}}>${totalToPay.toFixed(2)}</UiText>
                        </UiBox>

                        <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)","color":"var(--gray-12)"},"className":"pt-2"})}>
                          <UiText as="p">Métodos Registrados: Efectivo: ${Number(payments.efectivo).toFixed(2)} | Tarjeta: ${Number(payments.tarjeta).toFixed(2)} | Transf: ${Number(payments.transferencia).toFixed(2)} | Cruce: ${Number(payments.cruce_cuentas).toFixed(2)}</UiText>
                          <UiText as="p" {...{"className":"mt-0.5"}}>Vuelto entregado: ${changeDue.toFixed(2)}</UiText>
                        </UiBox>
                      </UiCard>
                    </UiBox>
                  )}
                </>
              )}

              </UiBox>
            </UiBox>

            {/* WIZARD ACTIONS BAR */}
            <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"px-6 py-4 shrink-0"}, {}, {"style":{"backgroundColor":"var(--blue-3)"}})}>
              <UiBox {...{"className":"max-w-4xl mx-auto w-full flex justify-between"}}>
              {posConfig.expressCheckout ? (
                <>
                  <UiButton
                    type="button" 
                    onClick={() => setIsCheckoutOpen(false)}
                    {...{"variant":"surface","color":"blue"}}
                  >
                    Cancelar
                  </UiButton>
                  <UiButton
                    type="button" 
                    onClick={handleFinalCheckout} 
                    disabled={isProcessing || remainingDue > 0}
                    {...{"variant":"solid","color":"blue"}}
                  >
                    {isProcessing ? <RefreshCw size={13} {...{"className":"animate-spin"}} /> : <Sparkles size={13} />} Emitir y Finalizar Venta
                  </UiButton>
                </>
              ) : (
                <>
                  <UiButton
                    type="button" 
                    disabled={checkoutStep === 1 || isProcessing}
                    onClick={() => setCheckoutStep(prev => prev - 1)}
                    {...{"variant":"surface","color":"blue"}}
                  >
                    Anterior
                  </UiButton>
                  
                  {checkoutStep < 3 ? (
                    <UiButton
                      type="button" 
                      onClick={() => {
                        if (checkoutStep === 1 && !selectedClientId) {
                          blockCheckout('Selecciona un cliente o elige explícitamente Consumidor Final.', 'client', 'cliente');
                          return;
                        }
                        if (checkoutStep === 2 && remainingDue > 0.009) {
                          blockCheckout(`Faltan $${remainingDue.toFixed(2)} para completar el pago.`);
                          return;
                        }
                        setCheckoutStep(prev => prev + 1);
                      }}
                      {...{"variant":"solid","color":"blue"}}
                    >
                      Siguiente
                    </UiButton>
                  ) : (
                    <UiButton
                      type="button" 
                      onClick={handleFinalCheckout} 
                      disabled={isProcessing}
                      {...{"variant":"solid","color":"blue"}}
                    >
                      {isProcessing ? <RefreshCw size={13} {...{"className":"animate-spin"}} /> : <Sparkles size={13} />} Finalizar Venta y Emitir SRI
                    </UiButton>
                  )}
                </>
              )}
              </UiBox>
            </UiBox>
          </UiBox>
        </UiBox>
      )}

      {/* QUICK CLIENT ADD MODAL IN POS */}
      {isQuickAddOpen && (
        <UiBox style={{ backgroundColor: 'var(--black-a7)' }} className="fixed inset-0 z-[150] flex items-center justify-center p-4 animate-in fade-in duration-200">
          <UiCard {...mergeThemeProps({"className":"w-full max-w-md max-h-[90dvh] overflow-y-auto p-6 duration-300"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--gray-12)"}})}>
            <UiBox style={{ borderBottom: '1px solid var(--gray-a6)' }} className="flex justify-between items-center mb-4 pb-2">
              <UiHeading as="h3" size="3" weight="bold" className="flex items-center gap-2">
                <UserPlus size={17} style={{ color: 'var(--blue-11)' }} />
                Registro Rápido de Cliente (SRI)
              </UiHeading>
              <UiButton iconOnly type="button" onClick={() => setIsQuickAddOpen(false)} color="gray" className="cursor-pointer">
                <X size={15} />
              </UiButton>
            </UiBox>
            
            <form onSubmit={handleQuickClientSave} {...{"className":"space-y-3.5"}}>
              <UiBox {...{"className":"grid grid-cols-2 gap-3"}}>
                <UiBox>
                  <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Identificación</UiLabel>
                  <UiSelect
                    value={quickAddFormData.tipoIdentificacion} 
                    onChange={e => setQuickAddFormData({...quickAddFormData, tipoIdentificacion: e.target.value})} 
                    {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}
                  >
                    <option value="ruc" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>RUC</option>
                    <option value="cedula" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Cédula</option>
                    <option value="pasaporte" {...{"style":{"color":"var(--gray-12)","backgroundColor":"var(--color-panel-solid)"}}}>Pasaporte</option>
                  </UiSelect>
                </UiBox>
                <UiBox>
                  <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Número</UiLabel>
                  <UiBox {...{"className":"flex gap-1.5"}}>
                    <UiInput
                      type="text" 
                      required 
                      value={quickAddFormData.ruc} 
                      onChange={e => setQuickAddFormData({...quickAddFormData, ruc: e.target.value.replace(/\s+/g, '')})} 
                      {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})}
                      placeholder="1790000000001" 
                    />
                    <UiButton
                      type="button"
                      disabled={isQueryingSri}
                      onClick={queryQuickClientSRI}
                      {...{"variant":"soft","color":"purple","className":"shrink-0 active:scale-95"}}
                    >
                      {isQueryingSri ? <RefreshCw size={13} {...{"className":"animate-spin"}} /> : <Sparkles size={13} />}
                    </UiButton>
                  </UiBox>
                </UiBox>
              </UiBox>

              <UiBox>
                <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Razón Social / Nombre Completo</UiLabel>
                <UiInput
                  type="text" 
                  required 
                  value={quickAddFormData.name} 
                  onChange={e => setQuickAddFormData({...quickAddFormData, name: e.target.value})} 
                  {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} 
                />
              </UiBox>

              <UiBox>
                <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Teléfono</UiLabel>
                <UiInput
                  type="text" 
                  value={quickAddFormData.telefono || ''} 
                  onChange={e => setQuickAddFormData({...quickAddFormData, telefono: e.target.value})} 
                  {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} 
                />
              </UiBox>

              <UiBox {...{"className":"grid grid-cols-3 gap-3"}}>
                <UiBox {...{"className":"col-span-2"}}>
                  <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Dirección Domicilio</UiLabel>
                  <UiInput
                    type="text" 
                    value={quickAddFormData.direccion || ''} 
                    onChange={e => setQuickAddFormData({...quickAddFormData, direccion: e.target.value})} 
                    {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} 
                  />
                </UiBox>
                <UiBox>
                  <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Ciudad</UiLabel>
                  <UiInput
                    type="text" 
                    value={quickAddFormData.ciudad || ''} 
                    onChange={e => setQuickAddFormData({...quickAddFormData, ciudad: e.target.value})} 
                    {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} 
                    placeholder="Ej. Quito"
                  />
                </UiBox>
              </UiBox>

              <UiBox>
                <UiLabel {...mergeThemeProps({"size":"1","weight":"bold","color":"gray","highContrast":true,"className":"block mb-1"})}>Correo Notificación</UiLabel>
                <UiInput
                  type="email" 
                  value={quickAddFormData.email || ''} 
                  onChange={e => setQuickAddFormData({...quickAddFormData, email: e.target.value})} 
                  {...mergeThemeProps({"size":"2","className":"w-full"}, {}, {"color":"gray"})} 
                />
              </UiBox>

              <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"flex justify-end gap-2.5 mt-6 pt-4"})}>
                <UiButton type="button" onClick={() => setIsQuickAddOpen(false)} {...{"variant":"surface","color":"blue"}}>Cancelar</UiButton>
                <UiButton type="submit" {...{"variant":"solid","color":"blue"}}>Guardar y Seleccionar</UiButton>
              </UiBox>
            </form>
          </UiCard>
        </UiBox>
      )}

      {/* MODAL DE ATAJOS DE TECLADO (GUIDE) */}
      {isShortcutsOpen && (
        <UiBox {...{"style":{"backgroundColor":"var(--black-a7)"},"className":"fixed inset-0 z-[160] flex items-center justify-center p-4 animate-in fade-in duration-250"}}>
          <UiCard {...mergeThemeProps({"className":"w-full max-w-md p-6 duration-300"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--gray-12)"}})}>
            <UiBox {...{"style":{"borderBottom":"1px solid var(--gray-a6)"},"className":"flex justify-between items-center mb-4 pb-2"}}>
              <UiHeading as="h3" {...{"size":"2","weight":"bold","className":"flex items-center gap-2"}}>
                <Keyboard size={16} {...{"style":{"color":"var(--blue-12)"}}} /> Guía de Atajos de Teclado
              </UiHeading>
              <UiModalCloseButton onClick={() => setIsShortcutsOpen(false)} />
            </UiBox>
            
            <UiBox {...{"className":"space-y-3.5"}}>
              <UiText as="p" {...{"size":"1","color":"gray"}}>Usa estos atajos rápidos para agilizar el proceso de facturación en caja:</UiText>
              
              <UiBox {...{"className":"space-y-2"}}>
                {[
                  { key: 'F2', desc: 'Enfocar la barra de búsqueda de productos' },
                  { key: 'F8', desc: 'Suspender venta actual (Borrar localmente)' },
                  { key: 'F9', desc: 'Recuperar última venta suspendida' },
                  { key: 'F12', desc: 'Proceder al cobro / Abrir pasarela de pago' },
                  { key: 'Ctrl + Enter', desc: 'Cobrar directamente desde el detalle de la venta' },
                  { key: 'Escape', desc: 'Cerrar cualquier ventana flotante o modal abierto' }
                ].map((item, idx) => (
                  <UiBox key={idx} {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)","color":"var(--gray-12)"},"className":"flex items-center justify-between p-2.5"})}>
                    <UiText {...{"size":"1","weight":"medium"}}>{item.desc}</UiText>
                    <kbd {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","fontFamily":"var(--code-font-family)","backgroundColor":"var(--color-panel-solid)","color":"var(--gray-12)","border":"1px solid var(--gray-a6)"},"className":"px-2 py-1"})}>
                      {item.key}
                    </kbd>
                  </UiBox>
                ))}
              </UiBox>
            </UiBox>

            <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"flex justify-end mt-6 pt-4"}}>
              <UiButton
                type="button" 
                onClick={() => setIsShortcutsOpen(false)} 
                {...{"variant":"solid","color":"blue"}}
              >
                Entendido
              </UiButton>
            </UiBox>
          </UiCard>
        </UiBox>
      )}

      {/* DRAWER DESLIZABLE: HISTORIAL DE VENTAS DE LA SESIÓN */}
      {isHistoryOpen && (
        <UiBox {...{"style":{"backgroundColor":"var(--black-a7)"},"className":"fixed inset-0 z-[140] flex justify-end animate-in fade-in duration-200"}}>
          <UiBox {...{"className":"absolute inset-0"}} onClick={() => setIsHistoryOpen(false)}></UiBox>
          
          <UiCard {...mergeThemeProps({"className":"relative w-full max-w-md h-full flex flex-col animate-in slide-in-from-right duration-350"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)","color":"var(--gray-12)"}})}>
            {/* Header */}
            <UiBox {...mergeThemeProps({"style":{"borderBottom":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 flex items-center justify-between shrink-0"})}>
              <UiBox {...{"className":"flex items-center gap-2"}}>
                <History size={16} {...{"style":{"color":"var(--blue-12)"}}} />
                <UiBox>
                  <UiHeading as="h3" {...{"size":"1","weight":"bold"}}>Historial de Ventas</UiHeading>
                  <UiText as="p" {...{"size":"1","color":"gray"}}>Sesión de caja activa</UiText>
                </UiBox>
              </UiBox>
              <UiModalCloseButton onClick={() => setIsHistoryOpen(false)} />
            </UiBox>

            {/* List */}
            <UiBox {...{"className":"flex-1 overflow-y-auto p-4 space-y-3.5 custom-scrollbar"}}>
              {(() => {
                const sessionTransactions = transactions.filter(t => t.cashSessionId === activeSession.id);
                if (sessionTransactions.length === 0) {
                  return (
                    <UiBox {...{"style":{"color":"var(--gray-11)"},"className":"flex flex-col items-center justify-center py-24 text-center"}}>
                      <History size={40} {...{"style":{"color":"var(--blue-12)"},"className":"opacity-20 mb-2.5"}} />
                      <UiText as="p" {...{"size":"1","weight":"medium","className":"italic"}}>No se han emitido ventas en esta sesión.</UiText>
                    </UiBox>
                  );
                }
                return sessionTransactions.map((tx) => {
                  const matchedClient = thirdParties.find(tp => tp.id === tx.thirdPartyId) || tx.thirdParty || { name: 'Consumidor Final', ruc: '9999999999999' };
                  const isAnulado = tx.sriStatus === 'anulado';
                  return (
                    <UiCard 
                      key={tx.id} 
                      {...mergeThemeProps({"className":"p-3.5 flex flex-col justify-between gap-3"}, {}, (isAnulado ? {"style":{"backgroundColor":"var(--red-3)"},"className":"opacity-65"} : {"style":{"backgroundColor":"var(--color-panel-solid)"}}))}
                    >
                      <UiBox {...{"className":"flex justify-between items-start"}}>
                        <UiBox {...{"className":"min-w-0 flex-1"}}>
                          <UiText as="p" {...{"weight":"regular","size":"1","color":"gray","className":"truncate"}}>{tx.id}</UiText>
                          <UiHeading as="h4" {...mergeThemeProps({"size":"2","weight":"bold","color":"gray","highContrast":true,"className":"truncate"})}>
                            {matchedClient.name}
                          </UiHeading>
                          <UiText as="p" {...{"size":"1","color":"gray"}}>RUC/CI: {matchedClient.ruc} | Fecha: {tx.date}</UiText>
                        </UiBox>
                        <UiBox {...{"className":"text-right shrink-0"}}>
                          <UiText {...mergeThemeProps({"size":"2","weight":"bold","className":"block"}, {}, (isAnulado ? {"color":"red","className":"line-through"} : {"color":"blue"}))}>
                            ${Number(tx.total || 0).toFixed(2)}
                          </UiText>
                          <UiText {...mergeThemeProps({"size":"1","weight":"bold","className":"inline-block px-1.5 py-0.5 mt-1"}, {}, (isAnulado ? {"color":"red"} : (tx.sriStatus === 'autorizado' ? {"color":"green"} : {"color":"amber"})))}>
                            {tx.documentType === 'nota_venta'
                              ? (isAnulado ? 'anulado' : 'registrado')
                              : (tx.sriStatus || 'pendiente')}
                          </UiText>
                        </UiBox>
                      </UiBox>

                      <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","fontFamily":"var(--code-font-family)","backgroundColor":"var(--blue-3)","color":"var(--gray-12)"},"className":"p-2 leading-relaxed"})}>
                        <UiBox {...{"className":"flex justify-between"}}>
                          <UiText>Pago: <UiText {...{"weight":"bold"}}>{tx.paymentMethod}</UiText></UiText>
                          <UiText>Base: ${Number(tx.baseImponible || 0).toFixed(2)}</UiText>
                        </UiBox>
                        {tx.items && tx.items.length > 0 && (
                          <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"mt-1 pt-1 max-h-16 overflow-y-auto custom-scrollbar"}}>
                            {tx.items.map((it, idx) => (
                              <UiBox key={idx} {...{"style":{"color":"var(--gray-11)"},"className":"flex justify-between"}}>
                                <UiText {...{"className":"truncate max-w-[150px]"}}>{it.quantity}x {it.name}</UiText>
                                <UiText>${Number(it.total_linea ?? (it.price * it.quantity)).toFixed(2)}</UiText>
                              </UiBox>
                            ))}
                          </UiBox>
                        )}
                      </UiBox>

                      <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"flex justify-between items-center pt-2"}}>
                        <UiBox {...{"className":"flex gap-1.5"}}>
                          {(() => {
                            const effectivePdf = (tx.pdfUrl && !tx.pdfUrl.includes('srienlinea.sri.gob.ec'))
                              ? tx.pdfUrl
                              : (tx.claveAcceso || (tx.documentType === 'nota_venta' && tx.publicRideToken)
                                  ? sriDocumentLinks(tx, appId).ride : null);

                            return effectivePdf ? (
                              <a 
                                href={effectivePdf} 
                                target="_blank" 
                                rel="noreferrer" 
                                {...mergeThemeProps({"variant":"surface","color":"blue"}, {}, {"style":{"backgroundColor":"var(--green-3)","color":"var(--green-12)","border":"1px solid var(--gray-a6)"}})} 
                                title="Ver / Descargar PDF RIDE"
                              >
                                <FileText size={12} />
                              </a>
                            ) : (
                              <UiText 
                                {...mergeThemeProps({"variant":"surface","color":"blue","className":"opacity-40 cursor-not-allowed flex items-center justify-center"}, {}, {"color":"gray"})}
                                title="PDF no disponible"
                              >
                                <FileText size={12} />
                              </UiText>
                            );
                          })()}

                          {tx.xmlUrl && (
                            <a 
                              href={tx.xmlUrl} 
                              target="_blank" 
                              rel="noreferrer" 
                              {...mergeThemeProps({"variant":"surface","color":"blue"}, {}, {"style":{"backgroundColor":"var(--blue-3)","color":"var(--blue-12)","border":"1px solid var(--gray-a6)"}})} 
                              title="Descargar XML SRI"
                            >
                              <Download size={12} />
                            </a>
                          )}
                        </UiBox>

                        {!isAnulado && (
                          <UiButton
                            type="button"
                            onClick={() => handleVoidTransaction(tx)}
                            {...{"variant":"soft","color":"red","size":"2","className":"flex items-center gap-1"}}
                          >
                            <ShieldAlert size={10} /> Anular Venta
                          </UiButton>
                        )}
                      </UiBox>
                    </UiCard>
                  );
                });
              })()}
            </UiBox>
            
            {/* Footer */}
            <UiBox {...mergeThemeProps({"style":{"borderTop":"1px solid var(--gray-a6)","backgroundColor":"var(--blue-3)"},"className":"p-4 flex justify-end shrink-0"})}>
              <UiButton
                type="button" 
                onClick={() => setIsHistoryOpen(false)}
                {...{"variant":"surface","color":"blue","className":"w-full"}}
              >
                Cerrar Panel
              </UiButton>
            </UiBox>
          </UiCard>
        </UiBox>
      )}

      {/* MODAL: BUSCADOR PROFESIONAL DE PRODUCTOS NAVEGABLE PARA PANTALLAS TÁCTILES */}
      {isSearchModalOpen && (() => {

        // Filtrar productos para el modal (búsqueda multipalabra sin tildes)
        const baseModalFiltered = filterPosProducts(products, {
          searchTerm: modalSearch,
          filterCategory: modalCat,
          filterBrand: modalBrand,
          filterWarehouse: modalWh,
        });
        const modalFilteredProducts = modalTab === 'best_sellers'
          ? baseModalFiltered.filter(p => {
              const bs = bestSellers.find(item => item.id === p.id);
              return bs && bs.salesCount > 0;
            })
          : baseModalFiltered;

        // Ordenar en caso de ser "más vendidos"
        const finalModalProducts = modalTab === 'best_sellers' 
          ? [...modalFilteredProducts].sort((a, b) => {
              const countA = bestSellers.find(x => x.id === a.id)?.salesCount || 0;
              const countB = bestSellers.find(x => x.id === b.id)?.salesCount || 0;
              return countB - countA;
            })
          : modalFilteredProducts;

        return (
          <UiBox style={{ backgroundColor: 'var(--black-a7)' }} className="fixed inset-0 z-[150] flex items-center justify-center select-none p-4 animate-in fade-in duration-200">
            <UiBox {...{"className":"absolute inset-0"}} onClick={() => {
              setIsSearchModalOpen(false);
              setModalSearch('');
              setModalCat('all');
              setModalBrand('all');
              setModalWh('all');
              setModalTab('all');
            }}></UiBox>
            
            <div className="relative w-full max-w-5xl h-[85vh] max-h-[680px] flex flex-col overflow-hidden rounded-2xl bg-white border border-[#E3E3E3] shadow-2xl animate-in zoom-in-95 duration-200">

              {/* HEADER DEL MODAL: Título y Buscador */}
              <div className="px-4 py-3 border-b border-[#E3E3E3] bg-[#F7F9F8] flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-2 shrink-0">
                  <SlidersHorizontal size={17} className="text-[#0B996F]" />
                  <span className="font-bold text-sm text-[#111827]">Catálogo Completo POS</span>
                </div>

                {/* Input Buscador */}
                <div className="flex-1 max-w-md relative">
                  <div className="flex items-center gap-2 px-3 h-10 rounded-xl bg-white border border-[#E3E3E3] focus-within:border-[#0B996F] transition-colors">
                    <Search size={15} className="text-[#0B996F] shrink-0" />
                    <input
                      type="text"
                      placeholder="Buscar por nombre, SKU, marca o código..."
                      value={modalSearch}
                      onChange={e => setModalSearch(e.target.value)}
                      className="w-full bg-transparent text-sm text-[#111827] placeholder:text-[#9CA3AF] outline-none border-none"
                      autoFocus
                    />
                    {modalSearch && (
                      <button
                        type="button"
                        onClick={() => setModalSearch('')}
                        className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer bg-transparent border-none"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Botón de Cerrar */}
                <button
                  type="button"
                  onClick={() => {
                    setIsSearchModalOpen(false);
                    setModalSearch('');
                    setModalCat('all');
                    setModalBrand('all');
                    setModalWh('all');
                    setModalTab('all');
                  }}
                  className="w-9 h-9 rounded-xl border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] flex items-center justify-center cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {/* CUERPO DEL MODAL: Sidebar Izquierda + Resultados Derecha */}
              <div className="flex flex-1 overflow-hidden min-h-0">

                {/* SIDEBAR DE FILTROS */}
                <div className="w-[210px] border-r border-[#E3E3E3] bg-[#F7F9F8] overflow-y-auto p-3 flex flex-col gap-4 custom-scrollbar shrink-0">

                  {/* Filtro Rápido */}
                  <div className="space-y-1">
                    <h4 className="px-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">Filtros Rápidos</h4>
                    <button
                      type="button"
                      onClick={() => { setModalTab('all'); }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer border-none transition-colors ${
                        modalTab === 'all' ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                      }`}
                    >
                      Todos los Productos
                    </button>
                    <button
                      type="button"
                      onClick={() => { setModalTab('best_sellers'); }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer border-none transition-colors ${
                        modalTab === 'best_sellers' ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                      }`}
                    >
                      Más Vendidos
                    </button>
                  </div>

                  {/* Categorías */}
                  <div className="space-y-1">
                    <h4 className="px-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">Categorías</h4>
                    <button
                      type="button"
                      onClick={() => setModalCat('all')}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer border-none transition-colors ${
                        modalCat === 'all' ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                      }`}
                    >
                      Todas ({products.filter(isSellable).length})
                    </button>
                    {categoriesWithCount.map(cat => (
                      <button
                        key={cat.name}
                        type="button"
                        onClick={() => setModalCat(cat.name)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-between cursor-pointer border-none transition-colors ${
                          modalCat === cat.name ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                        }`}
                      >
                        <span className="truncate pr-1">{cat.name}</span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-white/80 text-[#4B5563] shrink-0">{cat.count}</span>
                      </button>
                    ))}
                  </div>

                  {/* Marcas */}
                  <div className="space-y-1">
                    <h4 className="px-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">Marcas</h4>
                    <button
                      type="button"
                      onClick={() => setModalBrand('all')}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer border-none transition-colors ${
                        modalBrand === 'all' ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                      }`}
                    >
                      Todas
                    </button>
                    {brands.filter(b => b !== 'all').map(brand => (
                      <button
                        key={brand}
                        type="button"
                        onClick={() => setModalBrand(brand)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold truncate cursor-pointer border-none transition-colors ${
                          modalBrand === brand ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                        }`}
                      >
                        {brand}
                      </button>
                    ))}
                  </div>

                  {/* Bodegas */}
                  <div className="space-y-1">
                    <h4 className="px-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">Bodegas</h4>
                    <button
                      type="button"
                      onClick={() => setModalWh('all')}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer border-none transition-colors ${
                        modalWh === 'all' ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                      }`}
                    >
                      Todas
                    </button>
                    {warehouses.filter(w => w !== 'all').map(wh => (
                      <button
                        key={wh}
                        type="button"
                        onClick={() => setModalWh(wh)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold truncate cursor-pointer border-none transition-colors ${
                          modalWh === wh ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-transparent text-[#374151] hover:bg-white'
                        }`}
                      >
                        {wh}
                      </button>
                    ))}
                  </div>

                </div>

                {/* RESULTADOS DE BÚSQUEDA (Usa PosProductCard unificado) */}
                <div className="flex-1 p-4 bg-[#F7F9F8] overflow-y-auto custom-scrollbar select-none">
                  {finalModalProducts.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 text-[#6B7280]">
                      <Box size={40} className="opacity-30 mb-2" />
                      <p className="text-xs font-medium">No se encontraron productos.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 pt-2 pr-1">
                      {finalModalProducts.map(p => {
                        const isOutOfStock = p.type === 'producto' && productKind(p) !== 'COMBO' && p.inventoryType !== 'VIRTUAL' && p.stock <= 0;
                        const minStk = p.minStock !== undefined ? Number(p.minStock) : 2;
                        const isLowStock = p.type === 'producto' && productKind(p) !== 'COMBO' && p.inventoryType !== 'VIRTUAL' && p.stock <= minStk && p.stock > 0;
                        const cartItem = cart.find(item => item.productId === p.id);
                        const quantityInCart = cartItem ? cartItem.quantity : 0;

                        return (
                          <PosProductCard
                            key={p.id}
                            product={p}
                            imageUrl={getProductImageUrl(p)}
                            quantity={quantityInCart}
                            outOfStock={isOutOfStock}
                            lowStock={isLowStock}
                            onAdd={() => {
                              if (!isOutOfStock) {
                                addToCart(p);
                                if (navigator.vibrate) navigator.vibrate(10);
                              }
                            }}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

              </div>

            </div>
          </UiBox>
        );
      })()}

      {/* LINE ITEM DISCOUNT SELECTOR MODAL */}
      {selectedLineItemForDiscount && (() => {
        const available = getAvailableDiscountsForLineItem(selectedLineItemForDiscount);
        return (
          <UiBox style={{ backgroundColor: 'var(--black-a7)' }} className="fixed inset-0 z-[250] flex items-center justify-center p-4 animate-in fade-in duration-200">
            <UiBox style={{ backgroundColor: 'var(--color-panel-solid)', borderRadius: 'var(--radius-3)', border: '1px solid var(--gray-a6)', boxShadow: 'var(--shadow-4)' }} className="w-full max-w-md overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
              <UiBox style={{ borderBottom: '1px solid var(--gray-a6)', backgroundColor: 'var(--gray-2)' }} className="p-4 flex items-center justify-between">
                <UiBox>
                  <UiHeading as="h3" size="2" weight="bold" color="gray" highContrast className="flex items-center gap-2">
                    <Tag size={15} style={{ color: 'var(--blue-11)' }} />
                    Descuento / Promo de Ítem
                  </UiHeading>
                  <UiText as="p" size="1" color="gray" weight="bold" className="mt-0.5">{selectedLineItemForDiscount.name}</UiText>
                </UiBox>
                <UiButton iconOnly
                  onClick={() => setSelectedLineItemForDiscount(null)} 
                  color="gray"
                  className="cursor-pointer"
                >
                  <X size={16} />
                </UiButton>
              </UiBox>
              <UiBox className="p-4 space-y-3 max-h-[420px] overflow-y-auto custom-scrollbar">
                {/* Option 1: None */}
                <UiButton
                  type="button"
                  onClick={() => {
                    setCart(cart.map(i => i.productId === selectedLineItemForDiscount.productId ? {
                      ...i,
                      id_descuento_aplicado: '',
                      id_promocion_aplicada: '',
                      discount_value: 0,
                      discount_type: 'PORCENTAJE'
                    } : i));
                    showToast("Descuento removido", "success");
                    setSelectedLineItemForDiscount(null);
                  }}
                  {...mergeThemeProps({"variant":"outline","className":"w-full text-left flex justify-between items-center cursor-pointer"}, {}, (!selectedLineItemForDiscount.id_descuento_aplicado ? {"variant":"soft","color":"blue"} : {"variant":"surface","color":"gray"}))}
                >
                  <UiText {...{"size":"1","weight":"bold"}}>Sin Descuento</UiText>
                  <CheckCircle2 size={14} {...(!selectedLineItemForDiscount.id_descuento_aplicado ? {"className":"opacity-100"} : {"className":"opacity-0"})} />
                </UiButton>

                {/* Available Discounts/Promos */}
                {available.length === 0 ? (
                  <UiText as="p" {...{"size":"1","color":"gray","className":"italic text-center py-4"}}>No hay descuentos o promociones de producto vigentes hoy.</UiText>
                ) : (
                  available.map(d => {
                    const isSelected = selectedLineItemForDiscount.id_descuento_aplicado === d.id && 
                                       (d.promotionId ? selectedLineItemForDiscount.id_promocion_aplicada === d.promotionId : true);
                    return (
                      <UiButton
                        key={d.promotionId ? `${d.id}_${d.promotionId}` : d.id}
                        type="button"
                        onClick={() => {
                          const apply = () => {
                            setCart(cart.map(i => i.productId === selectedLineItemForDiscount.productId ? {
                              ...i,
                              id_descuento_aplicado: d.id,
                              id_promocion_aplicada: d.promotionId || '',
                              discount_value: d.valor,
                              discount_type: d.tipo_valor
                            } : i));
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
                        {...mergeThemeProps({"variant":"outline","className":"w-full text-left flex justify-between items-center cursor-pointer"}, {}, (isSelected ? {"variant":"soft","color":"blue"} : {"variant":"surface","color":"gray"}))}
                      >
                        <UiBox {...{"className":"flex flex-col"}}>
                          <UiText {...{"size":"1","weight":"bold"}}>{d.nombre}</UiText>
                          <UiText {...{"size":"1","color":"gray","className":"mt-0.5"}}>
                            Valor: {d.tipo_valor === 'PORCENTAJE' ? `${d.valor}%` : `$${d.valor}`}
                            {d.requiere_autorizacion && ' • [Clave Supervisor]'}
                          </UiText>
                        </UiBox>
                        <CheckCircle2 size={14} {...(isSelected ? {"className":"opacity-100"} : {"className":"opacity-0"})} />
                      </UiButton>
                    );
                  })
                )}
              </UiBox>
            </UiBox>
          </UiBox>
        );
      })()}

      {/* SUPERVISOR AUTHORIZATION MODAL */}
      {authDialog && (
        <UiBox style={{ backgroundColor: 'var(--black-a7)' }} className="fixed inset-0 z-[300] flex items-center justify-center p-4 animate-in fade-in duration-200">
          <UiBox style={{ backgroundColor: 'var(--color-panel-solid)', borderRadius: 'var(--radius-3)', border: '1px solid var(--gray-a6)', boxShadow: 'var(--shadow-4)' }} className="w-full max-w-sm overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <UiBox style={{ borderBottom: '1px solid var(--gray-a6)', backgroundColor: 'var(--gray-2)' }} className="p-4 flex items-center justify-between">
              <UiText size="1" weight="bold" color="red" highContrast className="flex items-center gap-1.5">
                <ShieldAlert size={15} /> Autorización Requerida
              </UiText>
              <UiButton iconOnly
                onClick={() => { authDialog.onCancel?.(); setAuthDialog(null); }} 
                color="gray"
                className="cursor-pointer"
              >
                <X size={16} />
              </UiButton>
            </UiBox>
            <UiBox {...{"style":{"color":"var(--gray-12)"},"className":"p-5 space-y-4"}}>
              <UiText as="p" {...{"color":"gray","className":"leading-relaxed"}}>
                El descuento <strong>{authDialog.discount.nombre}</strong> requiere clave de autorización de supervisor para ser aplicado.
              </UiText>
              
              <UiBox>
                <UiLabel {...{"size":"1","weight":"bold","color":"gray","className":"block mb-1.5"}}>Clave de Supervisor</UiLabel>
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
                      const check = verifySupervisorPin({ pin: supervisorPassword, tenantUsers, fiscalConfig: sriConfig, currentUserProfile: posUserProfile });
                      if (check.ok) {
                        authDialog.onConfirm();
                        setAuthDialog(null);
                        setSupervisorPassword('');
                        setAuthError('');
                      } else {
                        setAuthError(check.error || 'PIN incorrecto. Solicite al supervisor.');
                      }
                    }
                  }}
                  {...{"color":"gray","size":"2","className":"w-full text-center"}}
                  autoFocus
                />
                {authError && (
                  <UiText as="p" {...{"color":"red","weight":"bold","size":"1","className":"mt-1.5 animate-pulse"}}>{authError}</UiText>
                )}
              </UiBox>

              <UiBox {...{"style":{"borderTop":"1px solid var(--gray-a6)"},"className":"pt-3 flex justify-end gap-2"}}>
                <UiButton
                  type="button" 
                  onClick={() => { authDialog.onCancel?.(); setAuthDialog(null); }} 
                  {...{"variant":"surface","color":"blue","className":"cursor-pointer"}}
                >
                  Cancelar
                </UiButton>
                <UiButton
                  type="button" 
                  onClick={() => {
                    const check = verifySupervisorPin({ pin: supervisorPassword, tenantUsers, fiscalConfig: sriConfig, currentUserProfile: posUserProfile });
                    if (check.ok) {
                      authDialog.onConfirm();
                      setAuthDialog(null);
                      setSupervisorPassword('');
                      setAuthError('');
                    } else {
                      setAuthError(check.error || 'PIN incorrecto. Solicite al supervisor.');
                    }
                  }} 
                  {...{"variant":"solid","color":"red","className":"cursor-pointer"}}
                >
                  Autorizar
                </UiButton>
              </UiBox>
            </UiBox>
          </UiBox>
        </UiBox>
      )}

      {isCreditAuthOpen && (
        <PosCreditAuthModal
          isOpen={isCreditAuthOpen}
          onClose={() => setIsCreditAuthOpen(false)}
          client={thirdParties.find(t => t.id === selectedClientId) || { name: 'Cliente POS' }}
          totalAmount={Number(payments.cruce_cuentas || getTotal())}
          tenantUsers={tenantUsers}
          fiscalConfig={sriConfig}
          showToast={showToast}
          onApprove={(auth) => {
            setCreditAuthData(auth);
          }}
        />
      )}

      <BarcodeScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        continuous
        title="Escáner POS (Cámara o Lector USB)"
        subtitle="Escanea códigos de barras para agregarlos directamente al carrito."
        onScan={(code) => {
          const clean = String(code || '').trim().toLowerCase();
          const matched = products.find(p =>
            isSellable(p) && (
              String(p.codigoBarras || '').trim().toLowerCase() === clean ||
              String(p.sku || '').trim().toLowerCase() === clean
            )
          );
          if (matched) {
            if (addToCart(matched)) {
              showToast?.(`Agregado al carrito: ${matched.name}`, 'success');
            }
          } else {
            showToast?.(`Producto no encontrado para código "${code}".`, 'warning');
          }
        }}
      />

      <SaleValidationDialog
        issues={validationIssues}
        action={isPreventaOnly ? 'registrar la preventa' : posDocType === 'factura' ? 'facturar o cobrar' : 'cobrar'}
        onClose={() => setValidationIssues([])}
        onNavigate={navigateToIssue}
      />

    </UiBox>,
    document.body
  );
}
