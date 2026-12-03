import { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Edit2,
  Trash2,
  Calendar,
  ShieldAlert,
  ToggleLeft,
  ToggleRight,
  Search,
  Copy,
  Clock,
  Sparkles,
  Tag,
  Percent,
  CheckCircle2,
  X,
  Package,
  Calculator,
  Loader2,
  Zap,
} from 'lucide-react';
import { collection, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { getAppId } from '../../firebase';
import { createThemedPortal } from '../ui/themePortal';
import { UiBox, UiHeading, UiLabel } from '../ui/layout';
import {
  UiButton,
  UiModalCloseButton,
  UiTable,
  UiTableHeader,
  UiTableRow,
  UiTableHead,
  UiTableBody,
  UiTableCell,
  UiInput,
  UiSelect,
} from '../ui/controls';
import { UiSegmentedTabs } from '../ui/UiSegmentedTabs';
import { getEcuadorDateString } from '../../services/sriService';
import {
  calculateTransactionTotals,
  describeDiscountRule,
  getDiscountLiveStatus,
} from '../../services/discountCalcService';
import { matchProductsByQuery } from '../../utils/kardexHelpers';
import { isSellable } from '../../services/productModel';
import confirmAction from '../../services/confirmDialog';

const ALL_DAYS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'];
const WEEKDAYS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'];
const WEEKEND = ['SAB', 'DOM'];

const addDaysEcuador = (days) => getEcuadorDateString(new Date(Date.now() + days * 24 * 60 * 60 * 1000));

function sanitizePayload(obj) {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) return obj.map(sanitizePayload);
  if (typeof obj === 'object') {
    const clean = {};
    for (const key of Object.keys(obj)) {
      if (obj[key] !== undefined) clean[key] = sanitizePayload(obj[key]);
    }
    return clean;
  }
  return obj;
}

const DISCOUNT_TEMPLATES = [
  {
    id: 'directo_pct',
    label: 'Descuento directo (%)',
    badge: '10% OFF',
    build: () => ({
      nombre: 'Descuento 10% Directo',
      alcance: 'PRODUCTO',
      metodo: 'SIEMPRE',
      tipo_valor: 'PORCENTAJE',
      valor: 10,
      cantidad_volumen: 1,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
  {
    id: 'nxm_3x2',
    label: '3x2 (Lleva 3, Paga 2)',
    badge: '3x2',
    build: () => ({
      nombre: 'Promoción 3x2 (Lleva 3, Paga 2)',
      alcance: 'PRODUCTO',
      metodo: 'NXM',
      tipo_valor: 'PORCENTAJE',
      valor: 0,
      cantidad_volumen: 3,
      lleva_cantidad: 3,
      paga_cantidad: 2,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
  {
    id: 'nxm_2x1',
    label: '2x1 (Lleva 2, Paga 1)',
    badge: '2x1',
    build: () => ({
      nombre: 'Promoción 2x1',
      alcance: 'PRODUCTO',
      metodo: 'NXM',
      tipo_valor: 'PORCENTAJE',
      valor: 0,
      cantidad_volumen: 2,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
  {
    id: 'segunda_50',
    label: '2da unidad al 50%',
    badge: '2da -50%',
    build: () => ({
      nombre: '2da Unidad con 50% de Descuento',
      alcance: 'PRODUCTO',
      metodo: 'SEGUNDA_UNIDAD',
      tipo_valor: 'PORCENTAJE',
      valor: 50,
      cantidad_volumen: 2,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
  {
    id: 'mayorista',
    label: 'Mayorista (A partir de X)',
    badge: 'Desde 6 u.',
    build: () => ({
      nombre: 'Descuento Mayorista (Desde 6 u.)',
      alcance: 'PRODUCTO',
      metodo: 'A_PARTIR_DE',
      tipo_valor: 'PORCENTAJE',
      valor: 15,
      cantidad_volumen: 6,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
  {
    id: 'happy_hour',
    label: 'Happy Hour (Por horario)',
    badge: '16h–19h',
    build: () => ({
      nombre: 'Happy Hour 20% (16:00 a 19:00)',
      alcance: 'PRODUCTO',
      metodo: 'SIEMPRE',
      tipo_valor: 'PORCENTAJE',
      valor: 20,
      cantidad_volumen: 1,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: false,
      hora_inicio: '16:00',
      hora_fin: '19:00',
      dias_semana: ['JUE', 'VIE', 'SAB'],
    }),
  },
  {
    id: 'sin_iva',
    label: 'Día Sin IVA',
    badge: 'Sin IVA',
    build: () => ({
      nombre: 'Campaña Día Sin IVA',
      alcance: 'VENTA',
      metodo: 'SIEMPRE',
      tipo_valor: 'SIN_IVA',
      valor: 0,
      cantidad_volumen: 1,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 0,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
  {
    id: 'compra_minima',
    label: 'Venta desde $X',
    badge: '-$10 / $80+',
    build: () => ({
      nombre: '$10 de Descuento en Compras desde $80',
      alcance: 'VENTA',
      metodo: 'SIEMPRE',
      tipo_valor: 'MONTO_FIJO',
      valor: 10,
      cantidad_volumen: 1,
      lleva_cantidad: 2,
      paga_cantidad: 1,
      tope_descuento: 0,
      monto_minimo: 80,
      activo_24h: true,
      hora_inicio: '00:00',
      hora_fin: '23:59',
      dias_semana: [...ALL_DAYS],
    }),
  },
];

const MECHANIC_OPTIONS = [
  { id: 'SIEMPRE', title: 'Directo (Siempre)', hint: 'Aplica desde 1 unidad' },
  { id: 'A_PARTIR_DE', title: 'A partir de X u.', hint: 'Ej. desde 3 o 6 unidades' },
  { id: 'POR_CADA', title: 'Por cada X u.', hint: 'Escalonado por bloques' },
  { id: 'NXM', title: 'Lleva N, Paga M', hint: 'Ej. 2x1, 3x2, 4x3' },
  { id: 'SEGUNDA_UNIDAD', title: '2da / N-ésima u.', hint: 'Ej. 2da unidad al 50%' },
  { id: 'PRECIO_ESPECIAL', title: 'Precio especial', hint: 'Precio fijo por volumen' },
];

export default function DiscountsPromotionsView({
  db,
  appId: propAppId,
  showToast,
  products = [],
  discounts: propDiscounts,
  promotions: propPromotions,
  categories: propCategories,
}) {
  const appId = propAppId || getAppId();
  const [activeTab, setActiveTab] = useState('discounts'); // 'discounts' | 'promotions'
  const [discounts, setDiscounts] = useState(propDiscounts || []);
  const [promotions, setPromotions] = useState(propPromotions || []);
  const [categories, setCategories] = useState(propCategories || []);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'vigente' | 'programado' | 'vencido' | 'inactivo'
  const [isSaving, setIsSaving] = useState(false);

  // Simulador interactivo dentro del modal de descuento
  const [simPrice, setSimPrice] = useState(20);
  const [simQty, setSimQty] = useState(3);
  const [simIva, setSimIva] = useState(15);

  // Búsqueda predictiva de productos dentro del modal de promoción
  const [promoProductQuery, setPromoProductQuery] = useState('');

  useEffect(() => {
    if (propDiscounts !== undefined) setDiscounts(propDiscounts);
  }, [propDiscounts]);

  useEffect(() => {
    if (propPromotions !== undefined) setPromotions(propPromotions);
  }, [propPromotions]);

  useEffect(() => {
    if (propCategories !== undefined) setCategories(propCategories);
  }, [propCategories]);

  // Listen to Firestore ONLY if props are not provided
  useEffect(() => {
    if (propDiscounts !== undefined && propPromotions !== undefined && propCategories !== undefined) {
      return;
    }
    if (!db || !appId) return;

    let unsubDisc = () => {};
    let unsubPromo = () => {};
    let unsubCat = () => {};

    if (propDiscounts === undefined) {
      unsubDisc = onSnapshot(
        collection(db, 'artifacts', appId, 'public', 'data', 'finances_discounts'),
        (snap) => setDiscounts(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      );
    }
    if (propPromotions === undefined) {
      unsubPromo = onSnapshot(
        collection(db, 'artifacts', appId, 'public', 'data', 'finances_promotions'),
        (snap) => setPromotions(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      );
    }
    if (propCategories === undefined) {
      unsubCat = onSnapshot(
        collection(db, 'artifacts', appId, 'public', 'data', 'inventory_categories'),
        (snap) => setCategories(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      );
    }

    return () => {
      unsubDisc();
      unsubPromo();
      unsubCat();
    };
  }, [db, appId, propDiscounts, propPromotions, propCategories]);

  const brands = useMemo(
    () => Array.from(new Set((products || []).map((p) => p.marca).filter(Boolean))).sort(),
    [products]
  );
  const sellableProducts = useMemo(() => (products || []).filter(isSellable), [products]);

  const createEmptyDiscountForm = () => ({
    nombre: '',
    descripcion: '',
    tipo_valor: 'PORCENTAJE',
    valor: 10,
    alcance: 'PRODUCTO',
    metodo: 'SIEMPRE',
    cantidad_volumen: 1,
    lleva_cantidad: 3,
    paga_cantidad: 2,
    tope_descuento: 0,
    monto_minimo: 0,
    fecha_inicio: getEcuadorDateString(),
    fecha_fin: addDaysEcuador(30),
    activo_24h: true,
    hora_inicio: '00:00',
    hora_fin: '23:59',
    dias_semana: [...ALL_DAYS],
    requiere_autorizacion: false,
    activo: true,
  });

  const createEmptyPromoForm = () => ({
    nombre: '',
    descripcion: '',
    id_descuento: discounts[0]?.id || '',
    alcance_aplicacion: 'PRODUCTO_ESPECIFICO',
    target_id: '',
    target_ids: [],
    condicion: 'NINGUNA',
    valor_condicion: 0,
    fecha_inicio: getEcuadorDateString(),
    fecha_fin: addDaysEcuador(30),
    activo_24h: true,
    hora_inicio: '00:00',
    hora_fin: '23:59',
    dias_validos: [...ALL_DAYS],
    activo: true,
  });

  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState(null);
  const [discountForm, setDiscountForm] = useState(createEmptyDiscountForm);

  const [isPromoModalOpen, setIsPromoModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState(null);
  const [promoForm, setPromoForm] = useState(createEmptyPromoForm);

  // Simulación en tiempo real para el modal de Descuento Maestro
  const liveSimulation = useMemo(() => {
    const unitPrice = Math.max(0, Number(simPrice) || 0);
    const qty = Math.max(1, Number(simQty) || 1);
    const rate = Number(simIva) / 100;

    // Para el simulador evaluamos la regla como activa hoy para mostrar el efecto real
    const simDiscountObj = {
      ...discountForm,
      id: 'sim_preview',
      activo: true,
      fecha_inicio: '2000-01-01',
      fecha_fin: '2099-12-31',
      activo_24h: true,
      dias_semana: [...ALL_DAYS],
      valor: Number(discountForm.valor) || 0,
      cantidad_volumen: Number(discountForm.cantidad_volumen) || 1,
      lleva_cantidad: Number(discountForm.lleva_cantidad) || 2,
      paga_cantidad: Number(discountForm.paga_cantidad) || 1,
      tope_descuento: Number(discountForm.tope_descuento) || 0,
      monto_minimo: Number(discountForm.monto_minimo) || 0,
    };

    const baseLine = {
      productId: 'sim-1',
      name: 'Producto de Prueba',
      price: unitPrice,
      quantity: qty,
      tax_mode: 'EXCLUIDO',
      tarifa_iva: rate,
      ivaCategory: simIva,
    };

    const normalCalc = calculateTransactionTotals([baseLine], null);
    const withDiscountCalc =
      discountForm.alcance === 'VENTA'
        ? calculateTransactionTotals([baseLine], simDiscountObj)
        : calculateTransactionTotals([{ ...baseLine, descuento_objeto: simDiscountObj }], null);

    const savings = Math.max(0, Number((normalCalc.total - withDiscountCalc.total).toFixed(2)));
    const savingsPct = normalCalc.total > 0 ? Math.round((savings / normalCalc.total) * 100) : 0;

    return {
      normalTotal: normalCalc.total,
      finalTotal: withDiscountCalc.total,
      discountBase: discountForm.alcance === 'VENTA' ? withDiscountCalc.descuentoVenta : withDiscountCalc.descuentosProducto,
      savings,
      savingsPct,
      ivaFinal: withDiscountCalc.ivaValor,
    };
  }, [discountForm, simPrice, simQty, simIva]);

  // Acciones Descuentos
  const handleSaveDiscount = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    if (!discountForm.nombre.trim()) {
      showToast?.('Ingresa un nombre para el descuento.', 'error');
      return;
    }
    if (discountForm.metodo === 'NXM' && Number(discountForm.paga_cantidad) >= Number(discountForm.lleva_cantidad)) {
      showToast?.('En Lleva N / Paga M, la cantidad que paga debe ser menor a la que lleva.', 'error');
      return;
    }
    setIsSaving(true);
    const id = editingDiscount?.id || `disc_${Date.now()}`;
    const payload = sanitizePayload({
      id,
      ...discountForm,
      nombre: discountForm.nombre.trim(),
      descripcion: String(discountForm.descripcion || '').trim(),
      valor: discountForm.tipo_valor === 'SIN_IVA' || discountForm.metodo === 'NXM' ? 0 : (Number(discountForm.valor) || 0),
      cantidad_volumen: Math.max(1, Number(discountForm.cantidad_volumen) || 1),
      lleva_cantidad: Math.max(2, Number(discountForm.lleva_cantidad) || 2),
      paga_cantidad: Math.max(1, Number(discountForm.paga_cantidad) || 1),
      tope_descuento: Math.max(0, Number(discountForm.tope_descuento) || 0),
      monto_minimo: Math.max(0, Number(discountForm.monto_minimo) || 0),
      updatedAt: new Date().toISOString(),
    });
    try {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_discounts', id), payload, { merge: true });
      showToast?.(editingDiscount ? 'Descuento actualizado' : 'Descuento creado con éxito', 'success');
      setIsDiscountModalOpen(false);
      setEditingDiscount(null);
    } catch (err) {
      console.error(err);
      showToast?.('Error al guardar el descuento', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleDiscount = async (disc) => {
    try {
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_discounts', disc.id),
        { activo: !disc.activo, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      showToast?.(!disc.activo ? 'Descuento activado' : 'Descuento pausado', 'success');
    } catch {
      showToast?.('Error al actualizar estado', 'error');
    }
  };

  const handleDuplicateDiscount = (disc) => {
    setDiscountForm({
      ...createEmptyDiscountForm(),
      ...disc,
      nombre: `${disc.nombre} (Copia)`,
      fecha_inicio: getEcuadorDateString(),
      fecha_fin: addDaysEcuador(30),
    });
    setEditingDiscount(null);
    setIsDiscountModalOpen(true);
  };

  const handleDeleteDiscount = async (id) => {
    const usedByPromos = promotions.filter((p) => p.id_descuento === id);
    const msg = usedByPromos.length > 0
      ? `Este descuento está vinculado a ${usedByPromos.length} promoción(es). ¿Seguro que deseas eliminarlo?`
      : '¿Está seguro de eliminar este descuento?';
    if (!(await confirmAction(msg))) return;
    try {
      await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_discounts', id));
      showToast?.('Descuento eliminado', 'success');
    } catch {
      showToast?.('Error al eliminar', 'error');
    }
  };

  // Acciones Promociones
  const handleSavePromo = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    if (!promoForm.nombre.trim()) {
      showToast?.('Ingresa un nombre para la promoción.', 'error');
      return;
    }
    if (!promoForm.id_descuento) {
      showToast?.('Selecciona el descuento maestro que aplicará esta promoción.', 'error');
      return;
    }
    if (promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO' && !promoForm.target_id) {
      showToast?.('Selecciona el producto objetivo de la promoción.', 'error');
      return;
    }
    if (promoForm.alcance_aplicacion === 'PRODUCTOS_MULTIPLES' && (!promoForm.target_ids || promoForm.target_ids.length === 0)) {
      showToast?.('Agrega al menos un producto a la promoción.', 'error');
      return;
    }
    if (['CATEGORIA', 'MARCA'].includes(promoForm.alcance_aplicacion) && !promoForm.target_id) {
      showToast?.('Selecciona la categoría o marca objetivo.', 'error');
      return;
    }

    setIsSaving(true);
    const id = editingPromo?.id || `promo_${Date.now()}`;
    const payload = sanitizePayload({
      id,
      ...promoForm,
      nombre: promoForm.nombre.trim(),
      descripcion: String(promoForm.descripcion || '').trim(),
      valor_condicion: promoForm.condicion === 'NINGUNA' ? null : (Number(promoForm.valor_condicion) || 0),
      updatedAt: new Date().toISOString(),
    });
    try {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_promotions', id), payload, { merge: true });
      showToast?.(editingPromo ? 'Promoción actualizada' : 'Promoción creada con éxito', 'success');
      setIsPromoModalOpen(false);
      setEditingPromo(null);
    } catch (err) {
      console.error(err);
      showToast?.('Error al guardar la promoción', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePromo = async (promo) => {
    try {
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_promotions', promo.id),
        { activo: !promo.activo, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      showToast?.(!promo.activo ? 'Promoción activada' : 'Promoción pausada', 'success');
    } catch {
      showToast?.('Error al actualizar estado', 'error');
    }
  };

  const handleDuplicatePromo = (promo) => {
    setPromoForm({
      ...createEmptyPromoForm(),
      ...promo,
      nombre: `${promo.nombre} (Copia)`,
      fecha_inicio: getEcuadorDateString(),
      fecha_fin: addDaysEcuador(30),
    });
    setEditingPromo(null);
    setPromoProductQuery('');
    setIsPromoModalOpen(true);
  };

  const handleDeletePromo = async (id) => {
    if (!(await confirmAction('¿Está seguro de eliminar esta promoción?'))) return;
    try {
      await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_promotions', id));
      showToast?.('Promoción eliminada', 'success');
    } catch {
      showToast?.('Error al eliminar', 'error');
    }
  };

  const openNewDiscount = () => {
    setDiscountForm(createEmptyDiscountForm());
    setEditingDiscount(null);
    setSimPrice(20);
    setSimQty(3);
    setIsDiscountModalOpen(true);
  };

  const openEditDiscount = (disc) => {
    setDiscountForm({
      ...createEmptyDiscountForm(),
      ...disc,
      metodo: disc.metodo || 'SIEMPRE',
      cantidad_volumen: disc.cantidad_volumen !== undefined ? disc.cantidad_volumen : 1,
      lleva_cantidad: disc.lleva_cantidad !== undefined ? disc.lleva_cantidad : 3,
      paga_cantidad: disc.paga_cantidad !== undefined ? disc.paga_cantidad : 2,
      tope_descuento: disc.tope_descuento || 0,
      monto_minimo: disc.monto_minimo || 0,
      activo_24h: disc.activo_24h !== undefined ? disc.activo_24h : true,
      hora_inicio: disc.hora_inicio || '00:00',
      hora_fin: disc.hora_fin || '23:59',
      dias_semana: disc.dias_semana?.length ? disc.dias_semana : [...ALL_DAYS],
    });
    setEditingDiscount(disc);
    setSimQty(Math.max(1, Number(disc.lleva_cantidad || disc.cantidad_volumen || 2)));
    setIsDiscountModalOpen(true);
  };

  const openNewPromo = () => {
    setPromoForm(createEmptyPromoForm());
    setEditingPromo(null);
    setPromoProductQuery('');
    setIsPromoModalOpen(true);
  };

  const openEditPromo = (promo) => {
    setPromoForm({
      ...createEmptyPromoForm(),
      ...promo,
      target_id: promo.target_id || '',
      target_ids: Array.isArray(promo.target_ids) ? promo.target_ids : [],
      valor_condicion: promo.valor_condicion || 0,
      activo_24h: promo.activo_24h !== undefined ? promo.activo_24h : true,
      hora_inicio: promo.hora_inicio || '00:00',
      hora_fin: promo.hora_fin || '23:59',
      dias_validos: promo.dias_validos?.length ? promo.dias_validos : [...ALL_DAYS],
    });
    setEditingPromo(promo);
    setPromoProductQuery('');
    setIsPromoModalOpen(true);
  };

  const promoProductSuggestions = useMemo(
    () => matchProductsByQuery(sellableProducts, promoProductQuery, 10),
    [sellableProducts, promoProductQuery]
  );

  // Filtrado de tablas
  const filteredDiscounts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return (discounts || []).filter((d) => {
      const live = getDiscountLiveStatus(d);
      if (statusFilter !== 'all' && live.code !== statusFilter) return false;
      if (!q) return true;
      return (
        String(d.nombre || '').toLowerCase().includes(q) ||
        describeDiscountRule(d).toLowerCase().includes(q) ||
        String(d.alcance || '').toLowerCase().includes(q)
      );
    });
  }, [discounts, searchTerm, statusFilter]);

  const filteredPromotions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return (promotions || []).filter((p) => {
      const live = getDiscountLiveStatus(p);
      if (statusFilter !== 'all' && live.code !== statusFilter) return false;
      if (!q) return true;
      const linked = discounts.find((d) => d.id === p.id_descuento);
      return (
        String(p.nombre || '').toLowerCase().includes(q) ||
        String(linked?.nombre || '').toLowerCase().includes(q) ||
        String(p.alcance_aplicacion || '').toLowerCase().includes(q)
      );
    });
  }, [promotions, discounts, searchTerm, statusFilter]);

  const renderLiveStatusPill = (rule) => {
    const st = getDiscountLiveStatus(rule);
    const styles = {
      vigente: 'bg-[#E8FEDF] text-[#004227] border-[#B3F4CB]',
      programado: 'bg-sky-50 text-sky-700 border-sky-200',
      fuera_horario: 'bg-amber-50 text-amber-800 border-amber-200',
      vencido: 'bg-red-50 text-red-700 border-red-200',
      inactivo: 'bg-slate-100 text-slate-600 border-slate-200',
    };
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${styles[st.code] || styles.inactivo}`}>
        {st.label}
      </span>
    );
  };

  const renderPromoScopeLabel = (promo) => {
    const scope = promo.alcance_aplicacion;
    if (scope === 'PRODUCTO_ESPECIFICO') {
      const prod = products.find((p) => p.id === promo.target_id);
      return { tag: 'Producto', detail: prod ? `${prod.name} (${prod.sku || ''})` : 'Producto específico' };
    }
    if (scope === 'PRODUCTOS_MULTIPLES') {
      const count = Array.isArray(promo.target_ids) ? promo.target_ids.length : 0;
      return { tag: 'Varios productos', detail: `${count} producto(s) seleccionados` };
    }
    if (scope === 'CATEGORIA') {
      return { tag: 'Categoría', detail: promo.target_id || 'Sin categoría' };
    }
    if (scope === 'MARCA') {
      return { tag: 'Marca', detail: promo.target_id || 'Sin marca' };
    }
    if (scope === 'TODO_CATALOGO') {
      return { tag: 'Todo el catálogo', detail: 'Aplica a todos los productos' };
    }
    return { tag: 'Venta Total', detail: 'Aplica al total de la factura' };
  };

  const activeCount = activeTab === 'discounts' ? filteredDiscounts.length : filteredPromotions.length;
  const selectedLinkedDiscount = discounts.find((d) => d.id === promoForm.id_descuento) || null;

  return (
    <UiBox className="animate-in fade-in duration-300 space-y-4 pb-8">
      {/* Encabezado estándar con contador */}
      <div className="flex items-center gap-2.5 pb-1">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          Descuentos y Promociones
        </h1>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200/80">
          {activeCount}
        </span>
      </div>

      {/* Barra unificada estándar: Acción primaria negra + Pestañas + Filtros */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 p-3 bg-white border border-slate-200/90 rounded-2xl">
        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'discounts' ? (
            <UiButton type="button" variant="primary" size="md" onClick={openNewDiscount}>
              <Plus size={14} />
              <span>Nuevo Descuento</span>
            </UiButton>
          ) : (
            <UiButton
              type="button"
              variant="primary"
              size="md"
              onClick={openNewPromo}
              disabled={discounts.length === 0}
              title={discounts.length === 0 ? 'Crea primero al menos un Descuento Maestro' : 'Crear nueva regla de promoción'}
            >
              <Plus size={14} />
              <span>Nueva Promoción</span>
            </UiButton>
          )}

          <UiSegmentedTabs
            value={activeTab}
            onChange={(next) => {
              if (next) setActiveTab(next);
            }}
            items={[
              { id: 'discounts', label: 'Descuentos Maestros', count: discounts.length },
              { id: 'promotions', label: 'Reglas de Promociones', count: promotions.length },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <div className="w-full sm:w-56">
            <UiInput
              type="text"
              placeholder={activeTab === 'discounts' ? 'Buscar descuento...' : 'Buscar promoción...'}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              iconPrefix={<Search size={14} className="text-slate-400" />}
              size="2"
            />
          </div>
          <UiSelect
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            size="2"
            color="gray"
            className="cursor-pointer"
          >
            <option value="all">Estado: Todos</option>
            <option value="vigente">Vigentes ahora</option>
            <option value="programado">Programados</option>
            <option value="fuera_horario">Fuera de horario</option>
            <option value="vencido">Vencidos</option>
            <option value="inactivo">Pausados</option>
          </UiSelect>
        </div>
      </div>

      {/* PESTAÑA 1: DESCUENTOS MAESTROS */}
      {activeTab === 'discounts' && (
        <div className="rounded-2xl border border-[#E3E3E3] bg-white overflow-hidden">
          <div className="overflow-x-auto custom-scrollbar">
            <UiTable className="w-full text-left">
              <UiTableHeader style={{ backgroundColor: '#F7F9F8', color: '#374151' }}>
                <UiTableRow>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Descuento / Mecánica</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Alcance</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Vigencia y Horario</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Control</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Estado</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold text-center">Activo</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold text-right">Acciones</UiTableHead>
                </UiTableRow>
              </UiTableHeader>
              <UiTableBody>
                {filteredDiscounts.length === 0 ? (
                  <UiTableRow>
                    <UiTableCell colSpan={7} className="py-12 text-center text-xs text-[#6B7280]">
                      {discounts.length === 0
                        ? 'No hay descuentos creados todavía. Haz clic en "+ Nuevo Descuento" para usar una plantilla o crear tu propia regla.'
                        : 'Ningún descuento coincide con los filtros seleccionados.'}
                    </UiTableCell>
                  </UiTableRow>
                ) : (
                  filteredDiscounts.map((disc) => (
                    <UiTableRow key={disc.id} className="hover:bg-[#F7F9F8]/70 transition-colors">
                      <UiTableCell className="py-3 px-4 max-w-[300px]">
                        <div className="text-xs font-bold text-[#111827]">{disc.nombre}</div>
                        <div className="text-[11px] text-[#004227] font-medium mt-0.5">
                          {describeDiscountRule(disc)}
                        </div>
                      </UiTableCell>
                      <UiTableCell className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                            disc.alcance === 'VENTA'
                              ? 'bg-[#E8FEDF] text-[#004227] border-[#B3F4CB]'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {disc.alcance === 'VENTA' ? 'Total Venta' : 'Por Producto'}
                        </span>
                      </UiTableCell>
                      <UiTableCell className="py-3 px-4 text-xs text-[#4B5563]">
                        <div className="flex items-center gap-1">
                          <Calendar size={12} className="text-[#0B996F] shrink-0" />
                          <span>{disc.fecha_inicio || '—'} al {disc.fecha_fin || '—'}</span>
                        </div>
                        <div className="flex items-center gap-1 text-[10px] text-[#6B7280] mt-0.5">
                          <Clock size={11} className="shrink-0" />
                          <span>
                            {disc.activo_24h === false ? `${disc.hora_inicio || '00:00'}–${disc.hora_fin || '23:59'}` : '24 horas'}
                            {' · '}
                            {!disc.dias_semana || disc.dias_semana.length === 7
                              ? 'Todos los días'
                              : disc.dias_semana.join(', ')}
                          </span>
                        </div>
                      </UiTableCell>
                      <UiTableCell className="py-3 px-4">
                        {disc.requiere_autorizacion ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600">
                            <ShieldAlert size={12} /> PIN Supervisor
                          </span>
                        ) : (
                          <span className="text-xs text-[#6B7280]">Aplicación libre</span>
                        )}
                      </UiTableCell>
                      <UiTableCell className="py-3 px-4">{renderLiveStatusPill(disc)}</UiTableCell>
                      <UiTableCell className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleDiscount(disc)}
                          className="inline-flex items-center justify-center bg-transparent border-none cursor-pointer"
                          title={disc.activo ? 'Pausar descuento' : 'Activar descuento'}
                        >
                          {disc.activo ? (
                            <ToggleRight size={26} className="text-[#0B996F]" />
                          ) : (
                            <ToggleLeft size={26} className="text-slate-400" />
                          )}
                        </button>
                      </UiTableCell>
                      <UiTableCell className="py-3 px-4 text-right">
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDuplicateDiscount(disc)}
                            className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] inline-flex items-center justify-center cursor-pointer"
                            title="Duplicar descuento"
                          >
                            <Copy size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditDiscount(disc)}
                            className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] inline-flex items-center justify-center cursor-pointer"
                            title="Editar descuento"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDiscount(disc.id)}
                            className="w-8 h-8 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-600 inline-flex items-center justify-center cursor-pointer"
                            title="Eliminar descuento"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </UiTableCell>
                    </UiTableRow>
                  ))
                )}
              </UiTableBody>
            </UiTable>
          </div>
        </div>
      )}

      {/* PESTAÑA 2: REGLAS DE PROMOCIONES */}
      {activeTab === 'promotions' && (
        <div className="rounded-2xl border border-[#E3E3E3] bg-white overflow-hidden">
          {discounts.length === 0 && (
            <div className="p-4 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-3">
              <span>
                Para crear una <strong>Regla de Promoción</strong> (por producto, categoría, marca o campaña), primero crea al menos un <strong>Descuento Maestro</strong>.
              </span>
              <UiButton type="button" variant="primary" size="sm" onClick={() => { setActiveTab('discounts'); openNewDiscount(); }}>
                Crear Descuento
              </UiButton>
            </div>
          )}
          <div className="overflow-x-auto custom-scrollbar">
            <UiTable className="w-full text-left">
              <UiTableHeader style={{ backgroundColor: '#F7F9F8', color: '#374151' }}>
                <UiTableRow>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Campaña / Promoción</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Beneficio Aplicado</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Dónde Aplica</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Condición</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Vigencia y Días</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold">Estado</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold text-center">Activa</UiTableHead>
                  <UiTableHead className="py-3 px-4 text-xs font-bold text-right">Acciones</UiTableHead>
                </UiTableRow>
              </UiTableHeader>
              <UiTableBody>
                {filteredPromotions.length === 0 ? (
                  <UiTableRow>
                    <UiTableCell colSpan={8} className="py-12 text-center text-xs text-[#6B7280]">
                      {promotions.length === 0
                        ? 'No hay reglas de promociones configuradas todavía. Asigna tus descuentos a productos, categorías o marcas específicas.'
                        : 'Ninguna promoción coincide con los filtros seleccionados.'}
                    </UiTableCell>
                  </UiTableRow>
                ) : (
                  filteredPromotions.map((promo) => {
                    const linkedDisc = discounts.find((d) => d.id === promo.id_descuento);
                    const scopeInfo = renderPromoScopeLabel(promo);
                    return (
                      <UiTableRow key={promo.id} className="hover:bg-[#F7F9F8]/70 transition-colors">
                        <UiTableCell className="py-3 px-4">
                          <div className="text-xs font-bold text-[#111827]">{promo.nombre}</div>
                          {promo.descripcion && (
                            <div className="text-[11px] text-[#6B7280] truncate max-w-[200px]">{promo.descripcion}</div>
                          )}
                        </UiTableCell>
                        <UiTableCell className="py-3 px-4 max-w-[240px]">
                          <div className="text-xs font-bold text-[#004227]">
                            {linkedDisc?.nombre || 'Descuento eliminado'}
                          </div>
                          {linkedDisc && (
                            <div className="text-[11px] text-[#4B5563] truncate">
                              {describeDiscountRule(linkedDisc)}
                            </div>
                          )}
                        </UiTableCell>
                        <UiTableCell className="py-3 px-4">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB]">
                            {scopeInfo.tag}
                          </span>
                          <div className="text-[11px] text-[#4B5563] mt-0.5 truncate max-w-[160px]" title={scopeInfo.detail}>
                            {scopeInfo.detail}
                          </div>
                        </UiTableCell>
                        <UiTableCell className="py-3 px-4 text-xs">
                          {promo.condicion === 'NINGUNA' ? (
                            <span className="text-[#6B7280]">Sin mínimo</span>
                          ) : promo.condicion === 'MONTO_MINIMO' ? (
                            <span className="font-bold text-[#111827]">Compra mín. ${Number(promo.valor_condicion || 0).toFixed(2)}</span>
                          ) : (
                            <span className="font-bold text-[#111827]">Mín. {promo.valor_condicion || 0} und.</span>
                          )}
                        </UiTableCell>
                        <UiTableCell className="py-3 px-4 text-xs text-[#4B5563]">
                          <div className="flex items-center gap-1">
                            <Calendar size={12} className="text-[#0B996F] shrink-0" />
                            <span>{promo.fecha_inicio} al {promo.fecha_fin}</span>
                          </div>
                          <div className="text-[10px] text-[#6B7280] mt-0.5">
                            {promo.activo_24h === false ? `${promo.hora_inicio || '00:00'}–${promo.hora_fin || '23:59'} · ` : ''}
                            {!promo.dias_validos || promo.dias_validos.length === 7
                              ? 'Todos los días'
                              : promo.dias_validos.join(', ')}
                          </div>
                        </UiTableCell>
                        <UiTableCell className="py-3 px-4">{renderLiveStatusPill(promo)}</UiTableCell>
                        <UiTableCell className="py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleTogglePromo(promo)}
                            className="inline-flex items-center justify-center bg-transparent border-none cursor-pointer"
                            title={promo.activo ? 'Pausar promoción' : 'Activar promoción'}
                          >
                            {promo.activo ? (
                              <ToggleRight size={26} className="text-[#0B996F]" />
                            ) : (
                              <ToggleLeft size={26} className="text-slate-400" />
                            )}
                          </button>
                        </UiTableCell>
                        <UiTableCell className="py-3 px-4 text-right">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDuplicatePromo(promo)}
                              className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] inline-flex items-center justify-center cursor-pointer"
                              title="Duplicar promoción"
                            >
                              <Copy size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditPromo(promo)}
                              className="w-8 h-8 rounded-lg border border-[#E3E3E3] bg-white hover:border-[#0B996F] text-[#374151] inline-flex items-center justify-center cursor-pointer"
                              title="Editar promoción"
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePromo(promo.id)}
                              className="w-8 h-8 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-600 inline-flex items-center justify-center cursor-pointer"
                              title="Eliminar promoción"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </UiTableCell>
                      </UiTableRow>
                    );
                  })
                )}
              </UiTableBody>
            </UiTable>
          </div>
        </div>
      )}

      {/* MODAL AMPLIO 2 COLUMNAS: DESCUENTO MAESTRO + PLANTILLAS + SIMULADOR EN VIVO */}
      {isDiscountModalOpen &&
        createThemedPortal(
          <div className="erp-dialog-overlay fixed inset-0 z-[300] bg-black/60 flex items-center justify-center p-3 sm:p-4">
            <div className="w-full max-w-5xl max-h-[92dvh] rounded-2xl bg-white border border-[#E3E3E3] shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
              {/* Header */}
              <div className="px-6 py-4 border-b border-[#E3E3E3] bg-[#F7F9F8] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] flex items-center justify-center">
                    <Percent size={18} />
                  </div>
                  <div>
                    <UiHeading as="h3" size="3" weight="bold" color="gray" highContrast>
                      {editingDiscount ? 'Editar Descuento Maestro' : 'Constructor de Descuentos'}
                    </UiHeading>
                    <p className="text-[11px] text-[#6B7280]">
                      Combina porcentajes, montos fijos, 2x1 / 3x2, 2da unidad, precios mayoristas, Día Sin IVA, horarios y días.
                    </p>
                  </div>
                </div>
                <UiModalCloseButton onClick={() => setIsDiscountModalOpen(false)} />
              </div>

              <form onSubmit={handleSaveDiscount} className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
                {/* Plantillas rápidas de 1 clic */}
                {!editingDiscount && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                      <Zap size={13} className="text-[#0B996F]" />
                      <span>Plantillas rápidas (haz clic para autocompletar y luego personaliza)</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DISCOUNT_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            const built = tpl.build();
                            setDiscountForm((prev) => ({ ...prev, ...built }));
                            setSimQty(Math.max(2, Number(built.lleva_cantidad || built.cantidad_volumen || 2)));
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E3E3E3] bg-[#F7F9F8] hover:border-[#0B996F] hover:bg-[#E8FEDF]/60 text-xs font-semibold text-[#111827] cursor-pointer transition-colors"
                        >
                          <span>{tpl.label}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white border border-[#E3E3E3] text-[10px] font-mono font-bold text-[#004227]">
                            {tpl.badge}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Cuerpo 2 columnas */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* COLUMNA IZQUIERDA (7 cols): Configuración completa */}
                  <div className="lg:col-span-7 space-y-4">
                    {/* Nombre y alcance */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                          Nombre del Descuento *
                        </UiLabel>
                        <UiInput
                          type="text"
                          required
                          placeholder="Ej: 3x2 en Camisetas, Happy Hour 20%, VIP..."
                          value={discountForm.nombre}
                          onChange={(e) => setDiscountForm((prev) => ({ ...prev, nombre: e.target.value }))}
                          color="gray"
                          className="w-full"
                        />
                      </div>
                      <div>
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                          ¿Dónde se aplica?
                        </UiLabel>
                        <UiSelect
                          value={discountForm.alcance}
                          onChange={(e) => {
                            const nextAlcance = e.target.value;
                            setDiscountForm((prev) => ({
                              ...prev,
                              alcance: nextAlcance,
                              metodo: nextAlcance === 'VENTA' && !['SIEMPRE', 'A_PARTIR_DE'].includes(prev.metodo)
                                ? 'SIEMPRE'
                                : prev.metodo,
                            }));
                          }}
                          color="gray"
                          className="w-full cursor-pointer"
                        >
                          <option value="PRODUCTO">Por Producto (Ítem)</option>
                          <option value="VENTA">Total de la Venta</option>
                        </UiSelect>
                      </div>
                    </div>

                    {/* Mecánica / Combinación */}
                    <div className="space-y-2">
                      <UiLabel size="1" weight="bold" color="gray" highContrast className="block">
                        Tipo de Regla / Combinación
                      </UiLabel>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {MECHANIC_OPTIONS.filter((m) =>
                          discountForm.alcance === 'VENTA' ? ['SIEMPRE', 'A_PARTIR_DE'].includes(m.id) : true
                        ).map((opt) => {
                          const active = discountForm.metodo === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setDiscountForm((prev) => ({
                                  ...prev,
                                  metodo: opt.id,
                                  cantidad_volumen:
                                    opt.id === 'SEGUNDA_UNIDAD'
                                      ? Math.max(2, Number(prev.cantidad_volumen) || 2)
                                      : opt.id === 'A_PARTIR_DE' || opt.id === 'POR_CADA' || opt.id === 'PRECIO_ESPECIAL'
                                        ? Math.max(2, Number(prev.cantidad_volumen) || 2)
                                        : 1,
                                  tipo_valor: opt.id === 'PRECIO_ESPECIAL' ? 'MONTO_FIJO' : prev.tipo_valor,
                                }))
                              }
                              className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                                active
                                  ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                                  : 'bg-white border-[#E3E3E3] text-[#374151] hover:border-[#0B996F]'
                              }`}
                            >
                              <div className="text-xs font-bold leading-tight">{opt.title}</div>
                              <div className="text-[10px] opacity-75 mt-0.5">{opt.hint}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Parámetros dinámicos según mecánica */}
                    <div className="p-4 rounded-xl bg-[#F7F9F8] border border-[#E3E3E3] space-y-3">
                      {discountForm.metodo === 'NXM' ? (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                              Cliente lleva (N unidades) *
                            </UiLabel>
                            <UiInput
                              type="number"
                              min="2"
                              required
                              value={discountForm.lleva_cantidad}
                              onChange={(e) =>
                                setDiscountForm((prev) => ({
                                  ...prev,
                                  lleva_cantidad: Math.max(2, parseInt(e.target.value, 10) || 2),
                                  cantidad_volumen: Math.max(2, parseInt(e.target.value, 10) || 2),
                                }))
                              }
                              className="w-full font-mono font-bold"
                            />
                          </div>
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                              Cliente paga (M unidades) *
                            </UiLabel>
                            <UiInput
                              type="number"
                              min="1"
                              max={Math.max(1, Number(discountForm.lleva_cantidad) - 1)}
                              required
                              value={discountForm.paga_cantidad}
                              onChange={(e) =>
                                setDiscountForm((prev) => ({
                                  ...prev,
                                  paga_cantidad: Math.max(1, parseInt(e.target.value, 10) || 1),
                                }))
                              }
                              className="w-full font-mono font-bold"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {discountForm.metodo !== 'PRECIO_ESPECIAL' && (
                            <div>
                              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                                Tipo de Beneficio
                              </UiLabel>
                              <UiSelect
                                value={discountForm.tipo_valor}
                                onChange={(e) => {
                                  const t = e.target.value;
                                  setDiscountForm((prev) => ({
                                    ...prev,
                                    tipo_valor: t,
                                    valor: t === 'SIN_IVA' ? 0 : prev.valor,
                                  }));
                                }}
                                color="gray"
                                className="w-full cursor-pointer"
                              >
                                <option value="PORCENTAJE">Porcentaje (%)</option>
                                <option value="MONTO_FIJO">Monto Fijo ($)</option>
                                {discountForm.metodo !== 'SEGUNDA_UNIDAD' && (
                                  <option value="SIN_IVA">Quitar IVA (Sin IVA)</option>
                                )}
                              </UiSelect>
                            </div>
                          )}

                          <div>
                            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                              {discountForm.metodo === 'PRECIO_ESPECIAL'
                                ? 'Precio Especial ($ c/u) *'
                                : discountForm.tipo_valor === 'PORCENTAJE'
                                  ? 'Porcentaje (%) *'
                                  : discountForm.tipo_valor === 'SIN_IVA'
                                    ? 'Valor (Automático)'
                                    : 'Monto Fijo ($) *'}
                            </UiLabel>
                            <UiInput
                              type="number"
                              min="0"
                              step="0.01"
                              required={discountForm.tipo_valor !== 'SIN_IVA'}
                              disabled={discountForm.tipo_valor === 'SIN_IVA'}
                              value={discountForm.tipo_valor === 'SIN_IVA' ? '0' : (discountForm.valor ?? '')}
                              onChange={(e) => setDiscountForm((prev) => ({ ...prev, valor: parseFloat(e.target.value) || 0 }))}
                              className="w-full font-mono font-bold"
                            />
                          </div>

                          {discountForm.metodo !== 'SIEMPRE' && (
                            <div>
                              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                                {discountForm.metodo === 'POR_CADA'
                                  ? 'Cada cuántas u. *'
                                  : discountForm.metodo === 'SEGUNDA_UNIDAD'
                                    ? 'En cuál unidad (2 = 2da) *'
                                    : 'Cantidad mínima *'}
                              </UiLabel>
                              <UiInput
                                type="number"
                                min={discountForm.metodo === 'SEGUNDA_UNIDAD' ? '2' : '1'}
                                required
                                value={discountForm.cantidad_volumen || ''}
                                onChange={(e) =>
                                  setDiscountForm((prev) => ({
                                    ...prev,
                                    cantidad_volumen: Math.max(1, parseInt(e.target.value, 10) || 1),
                                  }))
                                }
                                className="w-full font-mono font-bold"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {/* Opciones de control de margen (Tope máximo + Monto mínimo) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E3E3E3]">
                        <div>
                          <UiLabel size="1" weight="bold" color="gray" className="block mb-1">
                            Tope máximo de descuento ($ opcional)
                          </UiLabel>
                          <UiInput
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0 = Sin tope"
                            value={discountForm.tope_descuento || ''}
                            onChange={(e) => setDiscountForm((prev) => ({ ...prev, tope_descuento: parseFloat(e.target.value) || 0 }))}
                            className="w-full font-mono"
                          />
                        </div>
                        {discountForm.alcance === 'VENTA' ? (
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" className="block mb-1">
                              Compra mínima requerida ($ opcional)
                            </UiLabel>
                            <UiInput
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0 = Sin mínimo"
                              value={discountForm.monto_minimo || ''}
                              onChange={(e) => setDiscountForm((prev) => ({ ...prev, monto_minimo: parseFloat(e.target.value) || 0 }))}
                              className="w-full font-mono"
                            />
                          </div>
                        ) : (
                          <div className="flex items-end pb-1.5">
                            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#111827] cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(discountForm.requiere_autorizacion)}
                                onChange={(e) => setDiscountForm((prev) => ({ ...prev, requiere_autorizacion: e.target.checked }))}
                                className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                              />
                              <span>Requiere PIN de supervisor</span>
                            </label>
                          </div>
                        )}
                      </div>

                      {discountForm.alcance === 'VENTA' && (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#111827] cursor-pointer select-none pt-1">
                          <input
                            type="checkbox"
                            checked={Boolean(discountForm.requiere_autorizacion)}
                            onChange={(e) => setDiscountForm((prev) => ({ ...prev, requiere_autorizacion: e.target.checked }))}
                            className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                          />
                          <span>Requiere PIN de supervisor para aplicar en caja</span>
                        </label>
                      )}
                    </div>

                    {/* Vigencia: Fechas, Días y Horarios */}
                    <div className="p-4 rounded-xl bg-white border border-[#E3E3E3] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
                          <Calendar size={14} className="text-[#0B996F]" />
                          Vigencia, Días y Franja Horaria
                        </span>
                        <div className="flex items-center gap-1">
                          {[
                            { label: 'Hoy', days: 0 },
                            { label: '7 días', days: 7 },
                            { label: '30 días', days: 30 },
                            { label: '1 año', days: 365 },
                          ].map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() =>
                                setDiscountForm((prev) => ({
                                  ...prev,
                                  fecha_inicio: getEcuadorDateString(),
                                  fecha_fin: addDaysEcuador(p.days),
                                }))
                              }
                              className="px-2 py-0.5 rounded-md border border-[#E3E3E3] bg-[#F7F9F8] hover:border-[#0B996F] text-[10px] font-bold text-[#374151] cursor-pointer"
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Fecha Inicio *</UiLabel>
                          <UiInput
                            type="date"
                            required
                            value={discountForm.fecha_inicio}
                            onChange={(e) => setDiscountForm((prev) => ({ ...prev, fecha_inicio: e.target.value }))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Fecha Fin *</UiLabel>
                          <UiInput
                            type="date"
                            required
                            value={discountForm.fecha_fin}
                            onChange={(e) => setDiscountForm((prev) => ({ ...prev, fecha_fin: e.target.value }))}
                            className="w-full"
                          />
                        </div>
                      </div>

                      {/* Horario 24h vs franja */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#111827] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={discountForm.activo_24h ?? true}
                            onChange={(e) => setDiscountForm((prev) => ({ ...prev, activo_24h: e.target.checked }))}
                            className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                          />
                          <span>Activo las 24 horas (desmarca para Happy Hour / horario específico)</span>
                        </label>
                      </div>

                      {!(discountForm.activo_24h ?? true) && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Hora Inicio</UiLabel>
                            <UiInput
                              type="time"
                              required
                              value={discountForm.hora_inicio || '08:00'}
                              onChange={(e) => setDiscountForm((prev) => ({ ...prev, hora_inicio: e.target.value }))}
                              className="w-full"
                            />
                          </div>
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Hora Fin</UiLabel>
                            <UiInput
                              type="time"
                              required
                              value={discountForm.hora_fin || '20:00'}
                              onChange={(e) => setDiscountForm((prev) => ({ ...prev, hora_fin: e.target.value }))}
                              className="w-full"
                            />
                          </div>
                        </div>
                      )}

                      {/* Días activos */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between">
                          <UiLabel size="1" weight="bold" color="gray">Días activos</UiLabel>
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <button
                              type="button"
                              onClick={() => setDiscountForm((prev) => ({ ...prev, dias_semana: [...ALL_DAYS] }))}
                              className="text-[#0B996F] font-bold hover:underline bg-transparent border-none cursor-pointer"
                            >
                              Todos
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              onClick={() => setDiscountForm((prev) => ({ ...prev, dias_semana: [...WEEKDAYS] }))}
                              className="text-[#0B996F] font-bold hover:underline bg-transparent border-none cursor-pointer"
                            >
                              Lun–Vie
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              onClick={() => setDiscountForm((prev) => ({ ...prev, dias_semana: [...WEEKEND] }))}
                              className="text-[#0B996F] font-bold hover:underline bg-transparent border-none cursor-pointer"
                            >
                              Fin de semana
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {ALL_DAYS.map((day) => {
                            const list = discountForm.dias_semana || ALL_DAYS;
                            const active = list.includes(day);
                            return (
                              <button
                                key={day}
                                type="button"
                                onClick={() => {
                                  const next = active ? list.filter((d) => d !== day) : [...list, day];
                                  setDiscountForm((prev) => ({ ...prev, dias_semana: next.length ? next : [day] }));
                                }}
                                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                                    : 'bg-white border-[#E3E3E3] text-[#6B7280] hover:border-[#0B996F]'
                                }`}
                              >
                                {day}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* COLUMNA DERECHA (5 cols): Resumen en español claro + Simulador en vivo */}
                  <div className="lg:col-span-5 space-y-4">
                    {/* Tarjeta de explicación en vivo */}
                    <div className="p-4 rounded-2xl bg-[#E8FEDF]/70 border border-[#B3F4CB] space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#004227]">
                        <Sparkles size={13} />
                        <span>Resumen de tu Regla</span>
                      </div>
                      <p className="text-sm font-extrabold text-[#004227] leading-snug">
                        {discountForm.nombre.trim() || 'Descuento sin nombre'}
                      </p>
                      <p className="text-xs text-[#004227]/90 leading-relaxed">
                        {describeDiscountRule(discountForm)}
                      </p>
                      <div className="text-[11px] text-[#004227]/80 pt-1 border-t border-[#B3F4CB]/70 flex flex-wrap gap-x-3 gap-y-1">
                        <span>• Alcance: <strong>{discountForm.alcance === 'VENTA' ? 'Total Venta' : 'Por Producto'}</strong></span>
                        <span>• Días: <strong>{(discountForm.dias_semana || ALL_DAYS).length === 7 ? 'Todos' : (discountForm.dias_semana || []).join(', ')}</strong></span>
                      </div>
                    </div>

                    {/* Simulador interactivo de precios */}
                    <div className="p-4 rounded-2xl bg-[#F7F9F8] border border-[#E3E3E3] space-y-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
                          <Calculator size={14} className="text-[#0B996F]" />
                          Simulador de Compra en Vivo
                        </span>
                        <span className="text-[10px] font-semibold text-[#6B7280]">Motor real POS/SRI</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">Precio Base ($)</label>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={simPrice}
                            onChange={(e) => setSimPrice(parseFloat(e.target.value) || 0)}
                            className="w-full h-9 px-2 rounded-lg bg-white border border-[#E3E3E3] text-xs font-mono font-bold text-[#111827]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">Cantidad</label>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={simQty}
                            onChange={(e) => setSimQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                            className="w-full h-9 px-2 rounded-lg bg-white border border-[#E3E3E3] text-xs font-mono font-bold text-[#111827]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-[#6B7280] mb-0.5">IVA</label>
                          <select
                            value={simIva}
                            onChange={(e) => setSimIva(Number(e.target.value))}
                            className="w-full h-9 px-2 rounded-lg bg-white border border-[#E3E3E3] text-xs font-bold text-[#111827]"
                          >
                            <option value={15}>15%</option>
                            <option value={0}>0%</option>
                          </select>
                        </div>
                      </div>

                      {/* Atajos rápidos de cantidad */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] text-[#6B7280] font-semibold">Probar con:</span>
                        {[1, 2, 3, 4, 6, 10].map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => setSimQty(q)}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold border cursor-pointer ${
                              simQty === q
                                ? 'bg-[#1B1B1B] text-white border-[#1B1B1B]'
                                : 'bg-white text-[#374151] border-[#E3E3E3] hover:border-[#0B996F]'
                            }`}
                          >
                            {q} u.
                          </button>
                        ))}
                      </div>

                      {/* Resultado */}
                      <div className="p-3 rounded-xl bg-white border border-[#E3E3E3] space-y-1.5 text-xs">
                        <div className="flex justify-between text-[#6B7280]">
                          <span>Total normal ({simQty} × ${Number(simPrice).toFixed(2)}{simIva ? ' + IVA' : ''})</span>
                          <span className="font-mono line-through">${liveSimulation.normalTotal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-[#004227] font-bold">
                          <span>Ahorro cliente</span>
                          <span className="font-mono">
                            -${liveSimulation.savings.toFixed(2)} ({liveSimulation.savingsPct}%)
                          </span>
                        </div>
                        <div className="flex justify-between items-baseline pt-2 border-t border-[#F1F5F4]">
                          <span className="font-bold text-[#111827]">Total final a pagar</span>
                          <span className="text-xl font-extrabold font-mono text-[#004227]">
                            ${liveSimulation.finalTotal.toFixed(2)}
                          </span>
                        </div>
                        {liveSimulation.savings === 0 && (
                          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1">
                            Con {simQty} u. (${(simQty * simPrice).toFixed(2)} base) aún no se activa el umbral de la regla. Prueba subir la cantidad o el precio.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Footer */}
                <div className="flex justify-end gap-2.5 pt-4 border-t border-[#E3E3E3]">
                  <UiButton type="button" variant="surface" color="gray" onClick={() => setIsDiscountModalOpen(false)}>
                    Cancelar
                  </UiButton>
                  <UiButton type="submit" variant="primary" size="md" disabled={isSaving} className="inline-flex items-center gap-2 cursor-pointer">
                    {isSaving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={15} />}
                    <span>{editingDiscount ? 'Guardar Cambios' : 'Guardar Descuento'}</span>
                  </UiButton>
                </div>
              </form>
            </div>
          </div>
        )}

      {/* MODAL AMPLIO 2 COLUMNAS: REGLA DE PROMOCIÓN */}
      {isPromoModalOpen &&
        createThemedPortal(
          <div className="erp-dialog-overlay fixed inset-0 z-[300] bg-black/60 flex items-center justify-center p-3 sm:p-4">
            <div className="w-full max-w-4xl max-h-[92dvh] rounded-2xl bg-white border border-[#E3E3E3] shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
              <div className="px-6 py-4 border-b border-[#E3E3E3] bg-[#F7F9F8] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] flex items-center justify-center">
                    <Tag size={18} />
                  </div>
                  <div>
                    <UiHeading as="h3" size="3" weight="bold" color="gray" highContrast>
                      {editingPromo ? 'Editar Regla de Promoción' : 'Nueva Regla de Promoción'}
                    </UiHeading>
                    <p className="text-[11px] text-[#6B7280]">
                      Define sobre qué productos, categorías, marcas o ventas se activa tu descuento y en qué horarios.
                    </p>
                  </div>
                </div>
                <UiModalCloseButton onClick={() => setIsPromoModalOpen(false)} />
              </div>

              <form onSubmit={handleSavePromo} className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Izquierda */}
                  <div className="lg:col-span-7 space-y-4">
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                        Nombre de la Campaña / Promoción *
                      </UiLabel>
                      <UiInput
                        type="text"
                        required
                        placeholder="Ej: Jueves de Calzado, Black Friday Electrónica..."
                        value={promoForm.nombre}
                        onChange={(e) => setPromoForm((prev) => ({ ...prev, nombre: e.target.value }))}
                        color="gray"
                        className="w-full"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                          Descuento Maestro a Aplicar *
                        </UiLabel>
                        <UiSelect
                          value={promoForm.id_descuento}
                          required
                          onChange={(e) => setPromoForm((prev) => ({ ...prev, id_descuento: e.target.value }))}
                          color="gray"
                          className="w-full cursor-pointer"
                        >
                          <option value="" disabled>-- Selecciona un descuento --</option>
                          {discounts.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.nombre}
                            </option>
                          ))}
                        </UiSelect>
                      </div>

                      <div>
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                          Alcance de Aplicación *
                        </UiLabel>
                        <UiSelect
                          value={promoForm.alcance_aplicacion}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              alcance_aplicacion: e.target.value,
                              target_id: '',
                              target_ids: [],
                            }))
                          }
                          color="gray"
                          className="w-full cursor-pointer"
                        >
                          <option value="PRODUCTO_ESPECIFICO">Producto Específico</option>
                          <option value="PRODUCTOS_MULTIPLES">Varios Productos (Selección múltiple)</option>
                          <option value="CATEGORIA">Categoría Completa</option>
                          <option value="MARCA">Marca Completa</option>
                          <option value="TODO_CATALOGO">Todo el Catálogo</option>
                          <option value="VENTA_TOTAL">Total de la Venta</option>
                        </UiSelect>
                      </div>
                    </div>

                    {/* Selector predictivo de 1 o varios productos */}
                    {(promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO' ||
                      promoForm.alcance_aplicacion === 'PRODUCTOS_MULTIPLES') && (
                      <div className="p-3.5 rounded-xl bg-[#F7F9F8] border border-[#E3E3E3] space-y-2.5">
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block">
                          {promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO'
                            ? 'Buscar y seleccionar producto *'
                            : 'Buscar y agregar productos a la promoción *'}
                        </UiLabel>

                        {/* Chips seleccionados */}
                        {promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO' && promoForm.target_id && (() => {
                          const sel = products.find((p) => p.id === promoForm.target_id);
                          return sel ? (
                            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-xs text-[#004227]">
                              <span className="font-bold truncate flex items-center gap-1.5">
                                <Package size={13} /> {sel.name} ({sel.sku || 'SIN SKU'})
                              </span>
                              <button
                                type="button"
                                onClick={() => setPromoForm((prev) => ({ ...prev, target_id: '' }))}
                                className="text-[#004227] bg-transparent border-none cursor-pointer"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ) : null;
                        })()}

                        {promoForm.alcance_aplicacion === 'PRODUCTOS_MULTIPLES' && (promoForm.target_ids || []).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {promoForm.target_ids.map((pid) => {
                              const p = products.find((x) => x.id === pid);
                              return (
                                <span
                                  key={pid}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-[11px] font-bold text-[#004227]"
                                >
                                  <span className="truncate max-w-[160px]">{p?.name || pid}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPromoForm((prev) => ({
                                        ...prev,
                                        target_ids: prev.target_ids.filter((id) => id !== pid),
                                      }))
                                    }
                                    className="bg-transparent border-none text-[#004227] cursor-pointer p-0"
                                  >
                                    <X size={12} />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        <UiInput
                          type="text"
                          placeholder="Escribe nombre, SKU o código de barras..."
                          value={promoProductQuery}
                          onChange={(e) => setPromoProductQuery(e.target.value)}
                          iconPrefix={<Search size={13} className="text-slate-400" />}
                          size="2"
                        />

                        <div className="max-h-36 overflow-y-auto rounded-lg border border-[#E3E3E3] bg-white divide-y divide-[#F3F4F6] custom-scrollbar">
                          {promoProductSuggestions.length === 0 ? (
                            <div className="py-3 text-center text-xs text-[#6B7280]">Sin resultados</div>
                          ) : (
                            promoProductSuggestions.map((p) => {
                              const alreadySelected =
                                promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO'
                                  ? promoForm.target_id === p.id
                                  : (promoForm.target_ids || []).includes(p.id);
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => {
                                    if (promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO') {
                                      setPromoForm((prev) => ({ ...prev, target_id: p.id }));
                                    } else if (!alreadySelected) {
                                      setPromoForm((prev) => ({
                                        ...prev,
                                        target_ids: [...(prev.target_ids || []), p.id],
                                      }));
                                    }
                                  }}
                                  className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer border-none ${
                                    alreadySelected ? 'bg-[#E8FEDF]/70 text-[#004227]' : 'bg-white hover:bg-[#F7F9F8] text-[#111827]'
                                  }`}
                                >
                                  <span className="truncate font-semibold">{p.name}</span>
                                  <span className="text-[10px] font-mono text-[#6B7280] shrink-0">
                                    {p.sku} · ${Number(p.price || 0).toFixed(2)}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {/* Selector Categoría o Marca */}
                    {(promoForm.alcance_aplicacion === 'CATEGORIA' || promoForm.alcance_aplicacion === 'MARCA') && (
                      <div>
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                          {promoForm.alcance_aplicacion === 'CATEGORIA' ? 'Seleccionar Categoría *' : 'Seleccionar Marca *'}
                        </UiLabel>
                        <UiSelect
                          value={promoForm.target_id}
                          required
                          onChange={(e) => setPromoForm((prev) => ({ ...prev, target_id: e.target.value }))}
                          color="gray"
                          className="w-full cursor-pointer"
                        >
                          <option value="">-- Seleccionar --</option>
                          {promoForm.alcance_aplicacion === 'CATEGORIA'
                            ? categories.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)
                            : brands.map((b) => <option key={b} value={b}>{b}</option>)}
                        </UiSelect>
                      </div>
                    )}

                    {/* Condición adicional */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E3E3E3]">
                      <div>
                        <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                          Condición de Activación
                        </UiLabel>
                        <UiSelect
                          value={promoForm.condicion}
                          onChange={(e) => setPromoForm((prev) => ({ ...prev, condicion: e.target.value, valor_condicion: 0 }))}
                          color="gray"
                          className="w-full cursor-pointer"
                        >
                          <option value="NINGUNA">Ninguna (Siempre activa)</option>
                          <option value="MONTO_MINIMO">Monto mínimo de compra ($)</option>
                          <option value="CANTIDAD_MINIMA">Cantidad mínima de ítems</option>
                        </UiSelect>
                      </div>
                      {promoForm.condicion !== 'NINGUNA' && (
                        <div>
                          <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                            {promoForm.condicion === 'MONTO_MINIMO' ? 'Monto mínimo ($) *' : 'Cantidad mínima *'}
                          </UiLabel>
                          <UiInput
                            type="number"
                            required
                            min="1"
                            step={promoForm.condicion === 'MONTO_MINIMO' ? '0.01' : '1'}
                            value={promoForm.valor_condicion || ''}
                            onChange={(e) => setPromoForm((prev) => ({ ...prev, valor_condicion: parseFloat(e.target.value) || 0 }))}
                            className="w-full font-mono font-bold"
                          />
                        </div>
                      )}
                    </div>

                    {/* Vigencia, días y horario */}
                    <div className="p-3.5 rounded-xl bg-[#F7F9F8] border border-[#E3E3E3] space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Fecha Inicio *</UiLabel>
                          <UiInput
                            type="date"
                            required
                            value={promoForm.fecha_inicio}
                            onChange={(e) => setPromoForm((prev) => ({ ...prev, fecha_inicio: e.target.value }))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Fecha Fin *</UiLabel>
                          <UiInput
                            type="date"
                            required
                            value={promoForm.fecha_fin}
                            onChange={(e) => setPromoForm((prev) => ({ ...prev, fecha_fin: e.target.value }))}
                            className="w-full"
                          />
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#111827] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={promoForm.activo_24h ?? true}
                          onChange={(e) => setPromoForm((prev) => ({ ...prev, activo_24h: e.target.checked }))}
                          className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                        />
                        <span>Válida las 24 horas (desmarca para horario específico)</span>
                      </label>

                      {!(promoForm.activo_24h ?? true) && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Hora Inicio</UiLabel>
                            <UiInput
                              type="time"
                              required
                              value={promoForm.hora_inicio || '08:00'}
                              onChange={(e) => setPromoForm((prev) => ({ ...prev, hora_inicio: e.target.value }))}
                              className="w-full"
                            />
                          </div>
                          <div>
                            <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Hora Fin</UiLabel>
                            <UiInput
                              type="time"
                              required
                              value={promoForm.hora_fin || '20:00'}
                              onChange={(e) => setPromoForm((prev) => ({ ...prev, hora_fin: e.target.value }))}
                              className="w-full"
                            />
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <UiLabel size="1" weight="bold" color="gray">Días válidos</UiLabel>
                        <div className="flex flex-wrap gap-1.5">
                          {ALL_DAYS.map((day) => {
                            const active = (promoForm.dias_validos || ALL_DAYS).includes(day);
                            return (
                              <button
                                key={day}
                                type="button"
                                onClick={() => {
                                  const curr = promoForm.dias_validos || ALL_DAYS;
                                  const next = active ? curr.filter((d) => d !== day) : [...curr, day];
                                  setPromoForm((prev) => ({ ...prev, dias_validos: next.length ? next : [day] }));
                                }}
                                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                                    : 'bg-white border-[#E3E3E3] text-[#6B7280]'
                                }`}
                              >
                                {day}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Derecha: Vista previa clara de la promoción */}
                  <div className="lg:col-span-5 space-y-4">
                    <div className="p-4 rounded-2xl bg-[#E8FEDF]/70 border border-[#B3F4CB] space-y-2.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#004227]">
                        <Sparkles size={13} />
                        <span>Resumen de la Promoción</span>
                      </div>
                      <p className="text-sm font-extrabold text-[#004227]">
                        {promoForm.nombre.trim() || 'Promoción sin nombre'}
                      </p>
                      <div className="text-xs text-[#004227]/90 space-y-1.5">
                        <div>
                          <strong>Beneficio:</strong>{' '}
                          {selectedLinkedDiscount
                            ? `${selectedLinkedDiscount.nombre} — ${describeDiscountRule(selectedLinkedDiscount)}`
                            : 'Selecciona un descuento maestro'}
                        </div>
                        <div>
                          <strong>Aplica a:</strong> {renderPromoScopeLabel(promoForm).tag} ({renderPromoScopeLabel(promoForm).detail})
                        </div>
                        <div>
                          <strong>Condición:</strong>{' '}
                          {promoForm.condicion === 'NINGUNA'
                            ? 'Sin mínimo'
                            : promoForm.condicion === 'MONTO_MINIMO'
                              ? `Compra mínima de $${Number(promoForm.valor_condicion || 0).toFixed(2)}`
                              : `Mínimo ${promoForm.valor_condicion || 0} unidades`}
                        </div>
                        <div>
                          <strong>Vigencia:</strong> {promoForm.fecha_inicio} al {promoForm.fecha_fin}
                          {promoForm.activo_24h === false ? ` (${promoForm.hora_inicio}–${promoForm.hora_fin})` : ' (24h)'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-4 border-t border-[#E3E3E3]">
                  <UiButton type="button" variant="surface" color="gray" onClick={() => setIsPromoModalOpen(false)}>
                    Cancelar
                  </UiButton>
                  <UiButton type="submit" variant="primary" size="md" disabled={isSaving} className="inline-flex items-center gap-2 cursor-pointer">
                    {isSaving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={15} />}
                    <span>{editingPromo ? 'Guardar Cambios' : 'Guardar Promoción'}</span>
                  </UiButton>
                </div>
              </form>
            </div>
          </div>
        )}
    </UiBox>
  );
}
