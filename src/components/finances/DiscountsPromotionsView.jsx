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
} from 'lucide-react';
import { collection, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { getAppId } from '../../firebase';
import { UiBox } from '../ui/layout';
import {
  UiButton,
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
import { DiscountEditorScreen, PromoEditorScreen } from './DiscountPromotionEditors';

const ALL_DAYS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'];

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

  // Vista pantalla completa inline para crear / editar Descuento Maestro
  if (isDiscountModalOpen) {
    return (
      <DiscountEditorScreen
        editingDiscount={editingDiscount}
        discountForm={discountForm}
        setDiscountForm={setDiscountForm}
        templates={DISCOUNT_TEMPLATES}
        mechanicOptions={MECHANIC_OPTIONS}
        liveSimulation={liveSimulation}
        simPrice={simPrice}
        setSimPrice={setSimPrice}
        simQty={simQty}
        setSimQty={setSimQty}
        simIva={simIva}
        setSimIva={setSimIva}
        isSaving={isSaving}
        onSave={handleSaveDiscount}
        onCancel={() => {
          setIsDiscountModalOpen(false);
          setEditingDiscount(null);
        }}
      />
    );
  }

  // Vista pantalla completa inline para crear / editar Regla de Promoción
  if (isPromoModalOpen) {
    return (
      <PromoEditorScreen
        editingPromo={editingPromo}
        promoForm={promoForm}
        setPromoForm={setPromoForm}
        discounts={discounts}
        products={products}
        categories={categories}
        brands={brands}
        promoProductQuery={promoProductQuery}
        setPromoProductQuery={setPromoProductQuery}
        promoProductSuggestions={promoProductSuggestions}
        renderPromoScopeLabel={renderPromoScopeLabel}
        isSaving={isSaving}
        onSave={handleSavePromo}
        onCancel={() => {
          setIsPromoModalOpen(false);
          setEditingPromo(null);
        }}
      />
    );
  }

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

    </UiBox>
  );
}
