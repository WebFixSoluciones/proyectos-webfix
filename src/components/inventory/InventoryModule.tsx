import { mergeThemeProps } from '../ui/themeProps';
import { createThemedPortal } from '../ui/themePortal';
import { UiBox, UiCard, UiText, UiHeading, UiLabel } from '../ui/layout';
import { UiButton, UiInput, UiSelect, UiTable, UiTableHeader, UiTableRow, UiTableHead, UiTableBody, UiTableCell } from '../ui/controls';
import { useState, useEffect, useMemo } from 'react';
import { 
  Package, Plus, Search, Tag, BarChart3, 
  ArrowRightLeft, Settings, RefreshCw, 
  Trash2, Briefcase, PlusCircle, CheckCircle, ShieldAlert,
  SlidersHorizontal, Layers, Award, Edit2, X, Box, ArrowRight, ScanBarcode,
  Download, Calendar, ArrowUpRight, ArrowDownRight, Filter
} from 'lucide-react';
import { Badge } from '../ui/badge';
import ProductCreationForm from './ProductCreationForm';
import ServiceCreationForm from './ServiceCreationForm';
import ServicesView from './ServicesView';
import confirmAction from '../../services/confirmDialog';
import CategoryBrandModal from './CategoryBrandModal';
import TransferModal from './TransferModal';
import AdjustmentModal from './AdjustmentModal';
import BarcodeScannerModal from '../../modules/warehouse/ui/BarcodeScannerModal';
import LabelDesignerView from '../../modules/warehouse/ui/LabelDesignerView';
import WarehouseDispatchView from '../../modules/warehouse/ui/WarehouseDispatchView';
import WarehousesView from '../../modules/warehouse/ui/WarehousesView';
import { fetchUnifiedWarehouses } from '../../modules/warehouse/infrastructure/WarehouseRepository';

import { productRepository } from '../../modules/inventory/repositories/ProductRepository';
import { categoryBrandRepository } from '../../modules/inventory/repositories/CategoryBrandRepository';
import { kardexRepository } from '../../modules/inventory/repositories/KardexRepository';
import {
  KARDEX_TYPE_META,
  filterKardexEntries,
  formatKardexReference,
  matchProductsByQuery,
  summarizeKardexEntries,
  toLocalDateKey
} from '../../utils/kardexHelpers';
import { Product } from '../../modules/inventory/domain/schemas/product.schema';
import { Category, Brand } from '../../modules/inventory/domain/schemas/category-brand.schema';
import { KardexTransaction } from '../../modules/inventory/domain/schemas/kardex-transfer.schema';
import { getProductPricingDisplay } from '../../services/productModel';

import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db, appId } from '../../firebase';

interface InventoryModuleProps {
  initialSubTab?: string;
  onSubTabChange?: (tab: string) => void;
  transactions?: any[];
  companyProfile?: any;
  showToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const DEFAULT_BRANCHES = [
  { id: 'sucursal-central-uuid', name: 'Bodega Central (Principal)', isDefault: true },
  { id: 'sucursal-sur-uuid', name: 'Sucursal Sur', isDefault: false },
  { id: 'sucursal-norte-uuid', name: 'Sucursal Norte', isDefault: false }
];

export default function InventoryModule({ initialSubTab, transactions = [], companyProfile = null, showToast }: InventoryModuleProps) {
  const [activeTab, setActiveTab] = useState('productos');
  const [warehouses, setWarehouses] = useState<any[]>(DEFAULT_BRANCHES);
  const [isBarcodeScannerOpen, setIsBarcodeScannerOpen] = useState(false);
  const BRANCHES = warehouses.length > 0 ? warehouses : DEFAULT_BRANCHES;
  
  // Data lists
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [stocks, setStocks] = useState<Record<string, number>>({});
  
  // Modals / Inline forms open states
  const [inlineFormMode, setInlineFormMode] = useState<'create_product' | 'create_service' | 'edit_product' | 'edit_service' | null>(null);
  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [showProductTypeSelector, setShowProductTypeSelector] = useState(false);
  const [isCatBrandOpen, setIsCatBrandOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [isAdjustmentOpen, setIsAdjustmentOpen] = useState(false);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedType, setSelectedType] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');

  // Kardex tab states (vista inicial global + buscador predictivo con indicio + filtros completos)
  const [kardexProductId, setKardexProductId] = useState('');
  const [kardexProductQuery, setKardexProductQuery] = useState('');
  const [showKardexSuggestions, setShowKardexSuggestions] = useState(false);
  const [kardexBranchId, setKardexBranchId] = useState('all');
  const [kardexTypeFilter, setKardexTypeFilter] = useState('all');
  const [kardexDirection, setKardexDirection] = useState<'all' | 'entries' | 'exits'>('all');
  const [kardexDateFrom, setKardexDateFrom] = useState('');
  const [kardexDateTo, setKardexDateTo] = useState('');
  const [kardexRefSearch, setKardexRefSearch] = useState('');
  const [kardexHistory, setKardexHistory] = useState<KardexTransaction[]>([]);
  const [kardexLoading, setKardexLoading] = useState(false);
  const [kardexError, setKardexError] = useState('');
  
  // History tab lists
  const [transfers, setTransfers] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  
  const [loading, setLoading] = useState(false);

  // Helper to scroll the inner scrollable container to the top, avoiding window scroll side effects
  const scrollToForm = () => {
    setTimeout(() => {
      const container = document.getElementById('inline-form-container');
      if (container) {
        let parent = container.parentElement;
        while (parent) {
          const style = window.getComputedStyle(parent);
          if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
            parent.scrollTo({ top: 0, behavior: 'smooth' });
            break;
          }
          parent = parent.parentElement;
        }
      }
    }, 100);
  };

  useEffect(() => {
    if (initialSubTab) {
      if (typeof initialSubTab === 'string' && initialSubTab.startsWith('create_product')) {
        setActiveTab('productos');
        setInlineFormMode(null);
        setShowProductTypeSelector(true);
      } else if (typeof initialSubTab === 'string' && initialSubTab.startsWith('create_service')) {
        setActiveTab('servicios');
        setShowProductTypeSelector(false);
        setInlineFormMode('create_service');
        setEditingProduct(null);
        scrollToForm();
      } else if (initialSubTab === 'servicios') {
        setActiveTab('servicios');
        setShowProductTypeSelector(false);
        setInlineFormMode(null);
        setEditingProduct(null);
      } else {
        setActiveTab(initialSubTab);
        setInlineFormMode(null);
      }
    }
  }, [initialSubTab]);

  // Load basic catalog data
  useEffect(() => {
    loadCatalogData();
  }, []);

  async function loadCatalogData() {
    setLoading(true);
    try {
      const [allProducts, allCats, allBrands] = await Promise.all([
        productRepository.findAll(),
        categoryBrandRepository.getCategories(),
        categoryBrandRepository.getBrands()
      ]);
      fetchUnifiedWarehouses({ firestore: db, tenantId: appId, products: allProducts as any[] })
        .then((list) => { if (list.length > 0) setWarehouses(list); })
        .catch(() => {});
      
      // El ID identifica cada registro. Los SKU duplicados heredados deben seguir visibles
      // para que el administrador pueda corregirlos o desactivarlos.
      const uniqueMap = new Map<string, Product>();
      for (const prod of allProducts) {
        if (prod?.id) uniqueMap.set(prod.id, prod);
      }
      const uniqueProducts = Array.from(uniqueMap.values());

      setProducts(uniqueProducts);
      setCategories(allCats);
      setBrands(allBrands);

      // Carga instantánea de stock inicial desde prod.stock sin bloquear la UI
      const stockMap: Record<string, number> = {};
      for (const prod of uniqueProducts) {
        stockMap[prod.id || ''] = prod.type === 'SERVICE' ? 0 : Number(prod.stock || 0);
      }
      setStocks(stockMap);

      // Actualización en segundo plano desde Kardex en paralelo
      Promise.all(
        uniqueProducts.map(async (prod) => {
          if (prod.type === 'SERVICE' || !prod.id) return null;
          try {
            const bal = await kardexRepository.getLastBalance(prod.id, BRANCHES[0].id);
            return bal ? { id: prod.id, balance: bal.balanceQuantity } : null;
          } catch {
            return null;
          }
        })
      ).then((results) => {
        const bgStockMap: Record<string, number> = {};
        for (const res of results) {
          if (res && res.id) {
            bgStockMap[res.id] = res.balance;
          }
        }
        if (Object.keys(bgStockMap).length > 0) {
          setStocks(prev => ({ ...prev, ...bgStockMap }));
        }
      }).catch(() => {});

    } catch (err) {
      console.error("Error loading inventory catalog:", err);
    } finally {
      setLoading(false);
    }
  }

  // Reload stocks specifically de forma paralela y no bloqueante
  async function reloadStocks() {
    try {
      const results = await Promise.all(
        products.map(async (prod) => {
          if (prod.type === 'SERVICE' || !prod.id) return null;
          try {
            const bal = await kardexRepository.getLastBalance(prod.id, BRANCHES[0].id);
            return bal ? { id: prod.id, balance: bal.balanceQuantity } : { id: prod.id, balance: prod.stock || 0 };
          } catch {
            return { id: prod.id, balance: prod.stock || 0 };
          }
        })
      );
      const stockMap: Record<string, number> = {};
      for (const res of results) {
        if (res && res.id) {
          stockMap[res.id] = res.balance;
        }
      }
      setStocks(prev => ({ ...prev, ...stockMap }));
    } catch (e) {
      console.error("Error reloading stocks:", e);
    }
  }

  // Load Kardex history automatically when entering Kardex tab or switching product
  useEffect(() => {
    if (activeTab === 'kardex') {
      loadKardexHistory();
    }
  }, [kardexProductId, activeTab]);

  async function loadKardexHistory(refreshCatalog = false) {
    setKardexLoading(true);
    setKardexError('');
    try {
      const [history, refreshedProducts] = await Promise.all([
        kardexProductId
          ? kardexRepository.getHistory(kardexProductId, 'all')
          : kardexRepository.getAllRecent('all', 500),
        refreshCatalog || products.length === 0
          ? productRepository.findAll().catch(() => null)
          : Promise.resolve(null)
      ]);
      if (Array.isArray(refreshedProducts) && refreshedProducts.length > 0) {
        const uniqueMap = new Map<string, Product>();
        for (const prod of refreshedProducts) {
          if (prod?.id) uniqueMap.set(prod.id, prod);
        }
        setProducts(Array.from(uniqueMap.values()));
      }
      setKardexHistory(history);
    } catch (err: any) {
      console.error('Error cargando Kardex:', err);
      setKardexError(err?.message || 'No se pudieron cargar los movimientos del Kardex.');
    } finally {
      setKardexLoading(false);
    }
  }

  const productByIdMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p?.id) map.set(p.id, p);
    }
    return map;
  }, [products]);

  const branchNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of BRANCHES) {
      if (b?.id) map.set(b.id, b.name);
    }
    map.set('sucursal-central-uuid', map.get('sucursal-central-uuid') || 'Bodega Central');
    map.set('bodega-bodega-central-principal', 'Bodega Central');
    return map;
  }, [BRANCHES]);

  const selectedKardexProduct = useMemo(
    () => (kardexProductId ? productByIdMap.get(kardexProductId) || null : null),
    [kardexProductId, productByIdMap]
  );

  const kardexProductSuggestions = useMemo(
    () => matchProductsByQuery(products, kardexProductQuery, 12),
    [products, kardexProductQuery]
  );

  const filteredKardexHistory = useMemo(
    () =>
      filterKardexEntries(
        kardexHistory,
        {
          productId: kardexProductId,
          productQuery: kardexProductId ? '' : kardexProductQuery,
          branchId: kardexBranchId,
          type: kardexTypeFilter,
          direction: kardexDirection,
          dateFrom: kardexDateFrom,
          dateTo: kardexDateTo,
          referenceQuery: kardexRefSearch
        },
        productByIdMap
      ),
    [
      kardexHistory,
      kardexProductId,
      kardexProductQuery,
      kardexBranchId,
      kardexTypeFilter,
      kardexDirection,
      kardexDateFrom,
      kardexDateTo,
      kardexRefSearch,
      productByIdMap
    ]
  );

  const kardexSummary = useMemo(
    () => summarizeKardexEntries(filteredKardexHistory, selectedKardexProduct),
    [filteredKardexHistory, selectedKardexProduct]
  );

  const applyKardexDatePreset = (preset: 'today' | '7d' | 'month' | 'all') => {
    const now = new Date();
    const todayKey = toLocalDateKey(now);
    if (preset === 'today') {
      setKardexDateFrom(todayKey);
      setKardexDateTo(todayKey);
    } else if (preset === '7d') {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      setKardexDateFrom(toLocalDateKey(past));
      setKardexDateTo(todayKey);
    } else if (preset === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setKardexDateFrom(toLocalDateKey(start));
      setKardexDateTo(todayKey);
    } else {
      setKardexDateFrom('');
      setKardexDateTo('');
    }
  };

  const resetKardexFilters = () => {
    setKardexProductId('');
    setKardexProductQuery('');
    setKardexBranchId('all');
    setKardexTypeFilter('all');
    setKardexDirection('all');
    setKardexDateFrom('');
    setKardexDateTo('');
    setKardexRefSearch('');
  };

  const handleExportKardexCsv = () => {
    if (!filteredKardexHistory.length) {
      showToast?.('No hay movimientos para exportar con los filtros actuales.', 'info');
      return;
    }
    const headers = ['Fecha', 'Producto', 'SKU', 'Bodega', 'Operacion', 'Referencia', 'Cantidad', 'CostoUnitario', 'Total', 'SaldoCantidad', 'SaldoCostoPromedio'];
    const escapeCsv = (val: any) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = filteredKardexHistory.map((tx: any) => {
      const prod = productByIdMap.get(tx.productId);
      const meta = (KARDEX_TYPE_META as any)[tx.type];
      return [
        tx.date instanceof Date ? tx.date.toLocaleString('es-EC') : '',
        prod?.name || tx.productId,
        prod?.sku || '',
        branchNameById.get(tx.branchId) || tx.branchId,
        meta?.label || tx.type,
        formatKardexReference(tx.referenceId),
        tx.quantity,
        Number(tx.unitCost || 0).toFixed(4),
        Number(tx.totalCost || 0).toFixed(2),
        tx.balanceQuantity ?? 0,
        Number(tx.balanceAverageCost || 0).toFixed(4)
      ].map(escapeCsv).join(',');
    });
    const csv = ['\uFEFF' + headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kardex_${selectedKardexProduct?.sku || 'general'}_${toLocalDateKey(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast?.(`Kardex exportado (${filteredKardexHistory.length} movimientos).`, 'success');
  };

  // Load Transfers history
  useEffect(() => {
    if (activeTab === 'transferencias') {
      loadTransfers();
    }
  }, [activeTab]);

  async function loadTransfers() {
    try {
      const q = query(
        collection(db, 'artifacts', appId, 'public', 'data', 'inventory_transfers'),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(doc => {
        const d = doc.data();
        return {
          ...d,
          createdAt: d.createdAt?.toDate ? d.createdAt.toDate() : d.createdAt
        };
      });
      setTransfers(list);
    } catch (err) {
      console.error(err);
    }
  }

  // Load Adjustments history
  useEffect(() => {
    if (activeTab === 'ajustes') {
      loadAdjustments();
    }
  }, [activeTab]);

  async function loadAdjustments() {
    try {
      const q = query(
        collection(db, 'artifacts', appId, 'public', 'data', 'inventory_adjustments'),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(doc => {
        const d = doc.data();
        return {
          ...d,
          createdAt: d.createdAt?.toDate ? d.createdAt.toDate() : d.createdAt
        };
      });
      setAdjustments(list);
    } catch (err) {
      console.error(err);
    }
  }

  const handleDeleteProduct = async (id: string) => {
    const p = products.find(prod => prod.id === id);
    const stockQty = Number(p?.stock ?? stocks[id] ?? 0);
    const hasHistory = stockQty > 0;
    
    // Preguntar modo de eliminación
    const confirmMsg = hasHistory
      ? `¿Desactivar "${p?.name || 'este ítem'}"?\n\nAl tener existencias o historial, se marcará como INACTIVO y dejará de mostrarse en ventas.`
      : `¿Cómo deseas proceder con "${p?.name || 'este ítem'}"?\n\n• ACEPTAR: Continuar con el proceso de retiro.\n• CANCELAR: Volver sin hacer cambios.`;

    if (!await confirmAction(confirmMsg)) return;

    let permanent = false;
    if (!hasHistory) {
      permanent = await confirmAction(
        `¿Deseas ELIMINAR DEFINITIVAMENTE "${p?.name}" de la base de datos?\n\n` +
        `• Aceptar = Eliminar por completo de la base de datos (borrado físico).\n` +
        `• Cancelar = Solo desactivar (conservar registro inactivo).`
      );
    }

    try {
      await productRepository.delete(id, permanent);
      await loadCatalogData();
      showToast?.(permanent ? 'Producto eliminado definitivamente.' : 'Producto desactivado y oculto de ventas.', 'success');
    } catch (err) {
      console.error(err);
      showToast?.(err instanceof Error ? err.message : 'Error al procesar la eliminación del producto.', 'error');
    }
  };

  const handleReactivateProduct = async (id: string) => {
    try {
      await productRepository.update(id, { status: 'ACTIVE', showInSales: true });
      await loadCatalogData();
      showToast?.('Producto reactivado y disponible para ventas.', 'success');
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : 'No se pudo reactivar el producto.', 'error');
    }
  };

  const filteredProducts = useMemo(() => {
    const seenIds = new Set<string>();
    return products.filter(p => {
      if (!p || !p.id) return false;
      if (p.type === 'SERVICE') return false; // Segregación total: los servicios van en su propio submódulo
      if (seenIds.has(p.id)) return false;
      seenIds.add(p.id);

      const pStatus = p.status || 'ACTIVE';
      if (statusFilter === 'ACTIVE' && pStatus === 'INACTIVE') return false;
      if (statusFilter === 'INACTIVE' && pStatus !== 'INACTIVE') return false;

      const q = searchQuery.trim().toLowerCase();
      const matchesSearch = !q ||
                            (p.name || '').toLowerCase().includes(q) || 
                            (p.sku || '').toLowerCase().includes(q) ||
                            ((p as any).codigoBarras || '').toLowerCase().includes(q);
      const matchesCategory = selectedCategory ? p.categoryId === selectedCategory : true;
      const matchesType = selectedType ? p.type === selectedType : true;
      return matchesSearch && matchesCategory && matchesType;
    });
  }, [products, searchQuery, selectedCategory, selectedType, statusFilter]);

  const servicesList = useMemo(() => {
    return products.filter(p => p && p.type === 'SERVICE');
  }, [products]);

  const getCategoryName = (id?: string) => {
    return categories.find(c => c.id === id)?.name || 'Sin Categoría';
  };

  const getBrandName = (id?: string) => {
    return brands.find(b => b.id === id)?.name || 'Sin Marca';
  };

  const TABS = [
    { id: 'productos', label: 'Catálogo de Productos', icon: Package },
    { id: 'servicios', label: 'Servicios', icon: Briefcase },
    { id: 'categorias', label: 'Categorías y Marcas', icon: Tag },
    { id: 'kardex', label: 'Kardex (Movimientos)', icon: BarChart3 },
    { id: 'transferencias', label: 'Transferencias', icon: ArrowRightLeft },
    { id: 'ajustes', label: 'Ajustes de Inventario', icon: Settings },
  ];

  return (
    <UiBox {...{"className":"erp-workspace flex flex-col h-full w-full overflow-hidden"}}>
      


      <UiBox {...{"className":"flex-1 overflow-y-auto py-4 custom-scrollbar"}}>
        
        {/* --- TAB: PRODUCTOS & SERVICIOS --- */}
        {activeTab === 'productos' && (
          <UiBox {...{"className":"w-full h-full flex flex-col space-y-6 animate-in fade-in duration-300"}}>
            {!inlineFormMode ? (
              <>
                {/* Header sin slash con contador */}
                <div className="flex items-center gap-2.5 pb-1">
                  <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                    Catálogo de Productos
                  </h1>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200/80">
                    {filteredProducts.length}
                  </span>
                </div>

                {/* Toolbar: Botón de acción a la IZQ y Filtros a la DERECHA en la misma fila */}
                <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 bg-white border border-slate-200/90 rounded-2xl">
                  {/* IZQUIERDA: Botones de acción */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowProductTypeSelector(true)}
                      className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1b1b1b] hover:bg-slate-800 rounded-xl transition-colors cursor-pointer shadow-none"
                    >
                      <Plus size={14} /> 
                      <span>Nuevo Producto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCatBrandOpen(true)}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200/90 rounded-xl transition-colors cursor-pointer"
                    >
                      <Tag size={14} /> 
                      <span>Categorías y Marcas</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsBarcodeScannerOpen(true)}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors cursor-pointer"
                      title="Escanear código de barras (USB o Cámara)"
                    >
                      <ScanBarcode size={14} />
                      <span className="hidden sm:inline">Escanear Código</span>
                    </button>
                  </div>

                  {/* DERECHA: Búsqueda y Filtros */}
                  <div className="flex flex-wrap items-center gap-2 md:justify-end flex-1">
                    <div className="w-full sm:w-60">
                      <UiInput
                        type="text"
                        placeholder="Buscar por SKU o nombre..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        iconPrefix={<Search size={14} className="text-slate-400" />}
                        size="2"
                        className="w-full"
                      />
                    </div>

                    <UiSelect
                      value={selectedCategory}
                      onChange={(e) => setSelectedCategory(e.target.value)}
                      size="2"
                      color="gray"
                      className="cursor-pointer"
                    >
                      <option value="">Todas las Categorías</option>
                      {categories.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </UiSelect>

                    <UiSelect
                      value={selectedType}
                      onChange={(e) => setSelectedType(e.target.value)}
                      size="2"
                      color="gray"
                      className="cursor-pointer"
                    >
                      <option value="">Todos los Tipos</option>
                      <option value="STANDARD">Estándar</option>
                      <option value="COMBO">Combo</option>
                      <option value="SUBPRODUCT">Subproducto</option>
                    </UiSelect>

                    <UiSelect
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | 'ALL')}
                      size="2"
                      color="gray"
                      className="cursor-pointer font-medium"
                    >
                      <option value="ACTIVE">Estado: Solo Activos</option>
                      <option value="INACTIVE">Estado: Solo Inactivos</option>
                      <option value="ALL">Estado: Todos</option>
                    </UiSelect>
                  </div>
                </div>
                
                {/* Products Table */}
                <div className="border border-slate-200/90 rounded-2xl bg-white overflow-hidden">
                  <UiBox className="overflow-x-auto custom-scrollbar">
                    <UiTable className="w-full text-left whitespace-nowrap">
                      <UiTableHeader style={{ backgroundColor: "var(--gray-2)", color: "var(--gray-12)" }}>
                        <UiTableRow>
                          <UiTableHead className="px-5 py-3.5">SKU</UiTableHead>
                          <UiTableHead className="px-5 py-3.5">Nombre</UiTableHead>
                          <UiTableHead className="px-4 py-3.5">Tipo</UiTableHead>
                          <UiTableHead className="px-4 py-3.5">Categoría</UiTableHead>
                          <UiTableHead className="px-4 py-3.5 text-right">Costo Base</UiTableHead>
                          <UiTableHead className="px-4 py-3.5 text-right">Precio sin IVA</UiTableHead>
                          <UiTableHead className="px-4 py-3.5 text-center">IVA</UiTableHead>
                          <UiTableHead className="px-4 py-3.5 text-right">PVP Final (con IVA)</UiTableHead>
                          <UiTableHead className="px-4 py-3.5">Stock Actual</UiTableHead>
                          <UiTableHead className="px-4 py-3.5 text-center">Acciones</UiTableHead>
                        </UiTableRow>
                      </UiTableHeader>
                      <UiTableBody>
                        {loading ? (
                          <UiTableRow>
                            <UiTableCell colSpan={10} style={{ color: "var(--gray-11)" }} className="px-6 py-8 text-center">Cargando catálogo...</UiTableCell>
                          </UiTableRow>
                        ) : filteredProducts.length === 0 ? (
                          <UiTableRow>
                            <UiTableCell colSpan={10} style={{ color: "var(--gray-11)" }} className="px-6 py-8 text-center">No se encontraron productos en el catálogo.</UiTableCell>
                          </UiTableRow>
                        ) : (
                          filteredProducts.map(p => {
                            const stock = Number(p.stock ?? stocks[p.id || ''] ?? 0);
                            const isService = p.type === 'SERVICE';
                            const pricing = getProductPricingDisplay(p);
                            
                            return (
                              <UiTableRow key={p.id}>
                                <UiTableCell style={{ fontFamily: "var(--code-font-family)", color: "var(--gray-12)" }} className="px-5 py-3.5">{p.sku}</UiTableCell>
                                <UiTableCell className="px-5 py-2.5">
                                  <UiBox className="flex items-center gap-3">
                                    <img 
                                      src={p.imageUrl && !p.imageUrl.includes('placehold.co') && !p.imageUrl.includes('placehold.net') ? p.imageUrl : '/product.svg'} 
                                      style={{ borderRadius: "var(--radius-2)", border: "1px solid var(--gray-a5)" }}
                                      className="w-8 h-8 object-cover"
                                      alt={p.name}
                                      onError={(e) => {
                                        e.currentTarget.src = '/product.svg';
                                      }}
                                    />
                                    <UiBox className="min-w-0">
                                      <UiText weight="bold" color="gray" highContrast className="block truncate max-w-[220px]">{p.name}</UiText>
                                      {p.description && <UiText as="p" size="1" color="gray" className="truncate max-w-[220px] mt-0.5">{p.description}</UiText>}
                                    </UiBox>
                                  </UiBox>
                                </UiTableCell>
                                <UiTableCell className="px-4 py-3.5">
                                  <UiBox className="flex items-center gap-1.5 flex-wrap">
                                    {p.status === 'INACTIVE' ? (
                                      <Badge variant="soft" color="red" size="1">Inactivo</Badge>
                                    ) : (
                                      <Badge variant="soft" color="green" size="1">Activo</Badge>
                                    )}
                                    {p.type === 'STANDARD' && <Badge variant="soft" color="blue" size="1">Estándar</Badge>}
                                    {p.type === 'COMBO' && <Badge variant="soft" color="purple" size="1">Combo</Badge>}
                                    {p.type === 'SUBPRODUCT' && <Badge variant="soft" color="indigo" size="1">Subproducto</Badge>}
                                    {p.type === 'SERVICE' && <Badge variant="soft" color="pink" size="1">Servicio</Badge>}
                                  </UiBox>
                                </UiTableCell>
                                <UiTableCell style={{ color: "var(--gray-11)" }} className="px-4 py-3.5">{getCategoryName(p.categoryId)}</UiTableCell>
                                <UiTableCell style={{ fontFamily: "var(--code-font-family)", color: "var(--gray-11)" }} className="px-4 py-3.5 text-right tabular-nums">
                                  ${pricing.baseCost.toFixed(2)}
                                </UiTableCell>
                                <UiTableCell style={{ fontFamily: "var(--code-font-family)", color: "var(--gray-12)" }} className="px-4 py-3.5 text-right tabular-nums">
                                  ${pricing.priceWithoutTax.toFixed(2)}
                                </UiTableCell>
                                <UiTableCell className="px-4 py-3.5 text-center">
                                  <div className="inline-flex items-center justify-center gap-1">
                                    <span className="text-xs font-medium text-slate-600 tabular-nums">{pricing.taxRatePct}%</span>
                                    {pricing.taxRatePct > 0 && (
                                      <span
                                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                                          pricing.taxMode === 'INCLUIDO'
                                            ? 'bg-[#E8FEDF] text-[#004227]'
                                            : 'bg-slate-100 text-slate-600'
                                        }`}
                                        title={pricing.taxMode === 'INCLUIDO' ? 'El precio asignado ya incluye IVA' : 'Al precio base se suma IVA'}
                                      >
                                        {pricing.taxMode === 'INCLUIDO' ? 'Inc.' : '+ IVA'}
                                      </span>
                                    )}
                                  </div>
                                </UiTableCell>
                                <UiTableCell className="px-4 py-3.5 text-right">
                                  <span
                                    style={{ fontFamily: "var(--code-font-family)" }}
                                    className="font-extrabold text-[#004227] tabular-nums"
                                    title={`Base $${pricing.priceWithoutTax.toFixed(2)} + IVA $${pricing.taxAmount.toFixed(2)}`}
                                  >
                                    ${pricing.priceWithTax.toFixed(2)}
                                  </span>
                                </UiTableCell>
                                <UiTableCell className="px-4 py-3.5">
                                  {isService || p.inventoryType === 'VIRTUAL' ? (
                                    <Badge variant="soft" color="gray" size="1">Virtual (N/A)</Badge>
                                  ) : stock > 0 ? (
                                    <Badge variant="soft" color="green" size="1">{stock} u.</Badge>
                                  ) : (
                                    <Badge variant="soft" color="red" size="1">Agotado</Badge>
                                  )}
                                </UiTableCell>
                                <UiTableCell className="px-6 py-3.5 text-center">
                                  <UiBox className="flex items-center justify-center gap-2">
                                    <UiButton
                                      iconOnly
                                      onClick={() => {
                                        if (p.id) {
                                          if (p.type === 'SERVICE') {
                                            setInlineFormMode('edit_service');
                                          } else {
                                            setInlineFormMode('edit_product');
                                          }
                                          setEditingProduct(p);
                                          scrollToForm();
                                        }
                                      }}
                                      variant="soft"
                                      color="blue"
                                      size="1"
                                      title="Editar"
                                    >
                                      <Edit2 size={13} />
                                    </UiButton>
                                    {p.status === 'INACTIVE' ? (
                                      <UiButton iconOnly variant="soft" color="green" size="1" onClick={() => p.id && handleReactivateProduct(p.id)} title="Reactivar">
                                        <RefreshCw size={13} />
                                      </UiButton>
                                    ) : (
                                      <UiButton iconOnly variant="soft" color="red" size="1" onClick={() => p.id && handleDeleteProduct(p.id)} title="Desactivar">
                                        <Trash2 size={13} />
                                      </UiButton>
                                    )}
                                  </UiBox>
                                </UiTableCell>
                              </UiTableRow>
                            );
                          })
                        )}
                      </UiTableBody>
                    </UiTable>
                  </UiBox>
                </div>
              </>
            ) : (
              /* Formulario Inline */
              <UiBox id="inline-form-container" className="animate-in slide-in-from-bottom duration-300">
                <ProductCreationForm
                  key={editingProduct?.id || editingProduct?.type || 'new-product'}
                  isInline={true}
                  productToEdit={editingProduct}
                  showToast={showToast}
                  onClose={() => {
                    setInlineFormMode(null);
                    setEditingProduct(null);
                  }}
                  onSuccess={() => {
                    setInlineFormMode(null);
                    setEditingProduct(null);
                    loadCatalogData();
                  }}
                />
              </UiBox>
            )}
          </UiBox>
        )}

        {/* --- TAB: SERVICIOS (SUBMÓDULO DEDICADO) --- */}
        {activeTab === 'servicios' && (
          <UiBox className="w-full h-full flex flex-col space-y-6 animate-in fade-in duration-300">
            {!inlineFormMode ? (
              <ServicesView
                services={servicesList}
                categories={categories}
                loading={loading}
                onNewService={() => {
                  setInlineFormMode('create_service');
                  setEditingProduct(null);
                  scrollToForm();
                }}
                onEditService={(service) => {
                  setInlineFormMode('edit_service');
                  setEditingProduct(service);
                  scrollToForm();
                }}
                onDeleteService={handleDeleteProduct}
                onReactivateService={handleReactivateProduct}
                onOpenCategories={() => setIsCatBrandOpen(true)}
              />
            ) : (
              <UiBox id="inline-form-container" className="animate-in slide-in-from-bottom duration-300">
                <ServiceCreationForm
                  key={editingProduct?.id || 'new-service'}
                  isInline={true}
                  serviceToEdit={editingProduct}
                  showToast={showToast}
                  onClose={() => {
                    setInlineFormMode(null);
                    setEditingProduct(null);
                  }}
                  onSuccess={() => {
                    setInlineFormMode(null);
                    setEditingProduct(null);
                    loadCatalogData();
                    showToast?.(editingProduct?.id ? 'Servicio actualizado con éxito.' : 'Servicio registrado con éxito.', 'success');
                  }}
                  onOpenCategories={() => setIsCatBrandOpen(true)}
                />
              </UiBox>
            )}
          </UiBox>
        )}

        {/* --- TAB: CATEGORÍAS Y MARCAS --- */}
        {activeTab === 'categorias' && (
          <UiBox {...{"className":"w-full h-full flex flex-col space-y-6 animate-in fade-in duration-300"}}>
            <UiBox {...{"className":"flex justify-end items-center mb-6"}}>
              <UiButton
                onClick={() => setIsCatBrandOpen(true)}
                {...{"size":"2","variant":"solid","color":"blue","className":"flex items-center gap-1.5"}}
              >
                <SlidersHorizontal size={14} /> Configurar Categorías/Marcas
              </UiButton>
            </UiBox>

            <UiBox {...{"className":"grid grid-cols-1 md:grid-cols-2 gap-8"}}>
              {/* Categorías Column */}
              <UiCard {...mergeThemeProps({"className":"p-6"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)"}})}>
                <UiHeading as="h3" {...mergeThemeProps({"size":"2","weight":"bold","className":"flex items-center gap-2 mb-4"}, {}, {"color":"blue"})}>
                  <Layers size={16} /> Categorías ({categories.length})
                </UiHeading>
                <UiBox {...{"className":"space-y-3"}}>
                  {categories.map(cat => (
                    <UiBox key={cat.id} {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-3 flex items-center justify-between"}, {}, {"style":{"backgroundColor":"var(--gray-2)"}})}>
                      <UiBox>
                        <UiText {...mergeThemeProps({"weight":"bold"}, {}, {"color":"gray","highContrast":true})}>{cat.name}</UiText>
                        {cat.description && <UiText as="p" {...{"size":"1","color":"gray"}}>{cat.description}</UiText>}
                      </UiBox>
                    </UiBox>
                  ))}
                </UiBox>
              </UiCard>

              {/* Marcas Column */}
              <UiCard {...mergeThemeProps({"className":"p-6"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)"}})}>
                <UiHeading as="h3" {...mergeThemeProps({"size":"2","weight":"bold","className":"flex items-center gap-2 mb-4"}, {}, {"color":"purple"})}>
                  <Award size={16} /> Marcas ({brands.length})
                </UiHeading>
                <UiBox {...{"className":"space-y-3"}}>
                  {brands.map(b => (
                    <UiBox key={b.id} {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"p-3 flex items-center justify-between"}, {}, {"style":{"backgroundColor":"var(--gray-2)"}})}>
                      <UiBox>
                        <UiText {...mergeThemeProps({"weight":"bold"}, {}, {"color":"gray","highContrast":true})}>{b.name}</UiText>
                        {b.manufacturer && <UiText as="p" {...{"size":"1","color":"gray"}}>{b.manufacturer}</UiText>}
                      </UiBox>
                    </UiBox>
                  ))}
                </UiBox>
              </UiCard>
            </UiBox>
          </UiBox>
        )}

        {/* --- TAB: KARDEX --- */}
        {activeTab === 'kardex' && (
          <div className="w-full h-full flex flex-col space-y-5 animate-in fade-in duration-300">
            {/* Barra de búsqueda predictiva (con indicio) + filtros de consulta */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-[#E3E3E3] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#EFEFEF]">
                <div className="flex items-center gap-2">
                  <Filter size={15} className="text-[#0B996F]" />
                  <h3 className="text-sm font-bold text-[#1B1B1B]">
                    {selectedKardexProduct
                      ? `Kardex de ${selectedKardexProduct.name}`
                      : 'Kardex General de Movimientos'}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#F4F4F5] text-[#474747] border border-[#E3E3E3]">
                    {filteredKardexHistory.length} mov.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <UiButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={kardexLoading}
                    onClick={() => loadKardexHistory(true)}
                  >
                    <RefreshCw size={13} className={kardexLoading ? 'animate-spin' : ''} />
                    <span>Actualizar</span>
                  </UiButton>
                  <UiButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleExportKardexCsv}
                  >
                    <Download size={13} />
                    <span>Exportar CSV</span>
                  </UiButton>
                </div>
              </div>

              {/* Fila 1: Buscador predictivo con indicio (sin select gigante) + Bodega + Tipo */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-5 relative">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#696969] mb-1">
                    Producto (búsqueda predictiva)
                  </label>
                  <div className="relative">
                    <UiInput
                      value={kardexProductQuery}
                      onChange={(e) => {
                        const val = e.target.value;
                        setKardexProductQuery(val);
                        if (kardexProductId) setKardexProductId('');
                        setShowKardexSuggestions(true);
                      }}
                      onFocus={() => setShowKardexSuggestions(true)}
                      onBlur={() => setTimeout(() => setShowKardexSuggestions(false), 180)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && kardexProductSuggestions.length > 0 && !kardexProductId) {
                          e.preventDefault();
                          const first = kardexProductSuggestions[0];
                          setKardexProductId(first.id || '');
                          setKardexProductQuery(`${first.name} (${first.sku || ''})`);
                          setShowKardexSuggestions(false);
                        } else if (e.key === 'Escape') {
                          setShowKardexSuggestions(false);
                        }
                      }}
                      placeholder="Escribe nombre, SKU o código de barras…"
                      iconPrefix={<Search size={14} className="text-[#696969]" />}
                      size="2"
                      color="gray"
                      className="w-full"
                    />
                    {(kardexProductId || kardexProductQuery) && (
                      <button
                        type="button"
                        onClick={() => {
                          setKardexProductId('');
                          setKardexProductQuery('');
                          setShowKardexSuggestions(false);
                        }}
                        title="Ver todos los productos"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#696969] hover:text-[#1B1B1B] cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    )}

                    {/* Dropdown predictivo con indicio */}
                    {showKardexSuggestions && !kardexProductId && (
                      <div className="absolute z-30 left-0 right-0 top-full mt-1 max-h-64 overflow-y-auto bg-white border border-[#E3E3E3] rounded-xl shadow-lg divide-y divide-[#EFEFEF]">
                        {kardexProductSuggestions.length === 0 ? (
                          <div className="px-3.5 py-3 text-xs text-[#696969]">
                            No se encontraron productos físicos con "{kardexProductQuery}".
                          </div>
                        ) : (
                          kardexProductSuggestions.map((p: any) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={() => {
                                setKardexProductId(p.id);
                                setKardexProductQuery(`${p.name} (${p.sku || p.id})`);
                                setShowKardexSuggestions(false);
                              }}
                              className="w-full text-left px-3.5 py-2.5 hover:bg-[#F0FDF4] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#1B1B1B] truncate">{p.name}</div>
                                <div className="text-[11px] font-mono text-[#696969] truncate">
                                  SKU: {p.sku || 'S/N'}{p.codigoBarras ? ` · Barras: ${p.codigoBarras}` : ''}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="text-xs font-mono font-bold text-[#004227]">
                                  {Number(stocks[p.id] ?? p.stock ?? 0)} u.
                                </div>
                                <div className="text-[10px] font-mono text-[#696969]">
                                  Costo ${Number(p.baseCost ?? p.cost ?? 0).toFixed(2)}
                                </div>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="md:col-span-3">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#696969] mb-1">
                    Sucursal / Bodega
                  </label>
                  <UiSelect
                    value={kardexBranchId}
                    onChange={(e) => setKardexBranchId(e.target.value)}
                    size="2"
                    color="gray"
                    className="w-full cursor-pointer"
                  >
                    <option value="all">Todas las bodegas</option>
                    {BRANCHES.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </UiSelect>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#696969] mb-1">
                    Tipo de operación
                  </label>
                  <UiSelect
                    value={kardexTypeFilter}
                    onChange={(e) => setKardexTypeFilter(e.target.value)}
                    size="2"
                    color="gray"
                    className="w-full cursor-pointer"
                  >
                    <option value="all">Todas las operaciones</option>
                    <option value="PURCHASE_RECEIPT">Compras / Ingresos</option>
                    <option value="SALE">Ventas / Egresos</option>
                    <option value="TRANSFERS">Traslados (Entrada/Salida)</option>
                    <option value="ADJUSTMENTS">Ajustes y Mermas</option>
                    <option value="CUSTOMER_RETURN">Devoluciones Cliente</option>
                  </UiSelect>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#696969] mb-1">
                    Documento / Referencia
                  </label>
                  <UiInput
                    value={kardexRefSearch}
                    onChange={(e) => setKardexRefSearch(e.target.value)}
                    placeholder="Factura, compra…"
                    size="2"
                    color="gray"
                    className="w-full"
                  />
                </div>
              </div>

              {/* Fila 2: Dirección + Fechas Desde/Hasta + Presets rápidos */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-[#EFEFEF]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: 'Todos' },
                    { id: 'entries', label: 'Entradas (+)' },
                    { id: 'exits', label: 'Salidas (-)' }
                  ].map(dir => (
                    <button
                      key={dir.id}
                      type="button"
                      onClick={() => setKardexDirection(dir.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        kardexDirection === dir.id
                          ? 'bg-[#E8FEDF] text-[#004227] border-[#B3F4CB]'
                          : 'bg-white text-[#474747] border-[#E3E3E3] hover:bg-[#FAFAFA]'
                      }`}
                    >
                      {dir.label}
                    </button>
                  ))}

                  {selectedKardexProduct && (
                    <span className="inline-flex items-center gap-1.5 ml-1 px-2.5 py-1 rounded-full text-xs font-bold bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB]">
                      <Package size={12} />
                      <span>{selectedKardexProduct.name}</span>
                      <button
                        type="button"
                        onClick={() => { setKardexProductId(''); setKardexProductQuery(''); }}
                        className="hover:text-[#1B1B1B] cursor-pointer"
                        title="Quitar filtro de producto"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <Calendar size={13} className="text-[#696969]" />
                    <input
                      type="date"
                      value={kardexDateFrom}
                      onChange={(e) => setKardexDateFrom(e.target.value)}
                      aria-label="Fecha desde"
                      className="h-8 px-2 rounded-lg border border-[#E3E3E3] bg-white text-xs text-[#1B1B1B]"
                    />
                    <span className="text-[#696969]">a</span>
                    <input
                      type="date"
                      value={kardexDateTo}
                      onChange={(e) => setKardexDateTo(e.target.value)}
                      aria-label="Fecha hasta"
                      className="h-8 px-2 rounded-lg border border-[#E3E3E3] bg-white text-xs text-[#1B1B1B]"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => applyKardexDatePreset('today')} className="px-2 py-1 rounded-lg border border-[#E3E3E3] bg-[#FAFAFA] hover:bg-[#E8FEDF] hover:border-[#B3F4CB] text-[11px] font-semibold text-[#1B1B1B] cursor-pointer">Hoy</button>
                    <button type="button" onClick={() => applyKardexDatePreset('7d')} className="px-2 py-1 rounded-lg border border-[#E3E3E3] bg-[#FAFAFA] hover:bg-[#E8FEDF] hover:border-[#B3F4CB] text-[11px] font-semibold text-[#1B1B1B] cursor-pointer">7 días</button>
                    <button type="button" onClick={() => applyKardexDatePreset('month')} className="px-2 py-1 rounded-lg border border-[#E3E3E3] bg-[#FAFAFA] hover:bg-[#E8FEDF] hover:border-[#B3F4CB] text-[11px] font-semibold text-[#1B1B1B] cursor-pointer">Mes</button>
                    <button type="button" onClick={() => applyKardexDatePreset('all')} className="px-2 py-1 rounded-lg border border-[#E3E3E3] bg-[#FAFAFA] hover:bg-[#E8FEDF] hover:border-[#B3F4CB] text-[11px] font-semibold text-[#1B1B1B] cursor-pointer">Todo</button>
                    {(kardexProductId || kardexProductQuery || kardexBranchId !== 'all' || kardexTypeFilter !== 'all' || kardexDirection !== 'all' || kardexDateFrom || kardexDateTo || kardexRefSearch) && (
                      <button type="button" onClick={resetKardexFilters} className="px-2 py-1 rounded-lg text-[11px] font-semibold text-[#851B40] hover:underline cursor-pointer">
                        Limpiar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {kardexError && (
              <div className="p-3.5 rounded-xl bg-[#FFF0F5] border border-[#FBC6D9] text-xs font-semibold text-[#851B40]">
                {kardexError}
              </div>
            )}

            {/* Tarjetas KPI */}
            {selectedKardexProduct ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#B3F4CB]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#004227]">Saldo Actual</div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-2xl font-extrabold font-mono text-[#1B1B1B]">{kardexSummary.currentBalanceQty}</span>
                    <span className="text-xs font-semibold text-[#696969]">unidades</span>
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#696969]">Costo Promedio</div>
                  <div className="mt-1 text-2xl font-extrabold font-mono text-[#1B1B1B]">
                    ${kardexSummary.currentAvgCost.toFixed(2)}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#696969]">Valorización Total</div>
                  <div className="mt-1 text-2xl font-extrabold font-mono text-[#004227]">
                    ${kardexSummary.currentValuation.toFixed(2)}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#696969]">Flujo del Período</div>
                  <div className="mt-1.5 flex items-center gap-3 text-xs font-mono font-bold">
                    <span className="inline-flex items-center gap-0.5 text-[#0B996F]">
                      <ArrowUpRight size={14} /> +{kardexSummary.entriesQty}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[#D9306B]">
                      <ArrowDownRight size={14} /> -{kardexSummary.exitsQty}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#696969]">Movimientos</div>
                  <div className="mt-1 text-2xl font-extrabold font-mono text-[#1B1B1B]">{kardexSummary.totalMovements}</div>
                </div>
                <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#B3F4CB]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#004227]">Entradas (Compras/Ingresos)</div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-extrabold font-mono text-[#004227]">+{kardexSummary.entriesQty} u.</span>
                    <span className="text-xs font-mono font-bold text-[#0B996F]">${kardexSummary.entriesValue.toFixed(2)}</span>
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[#FFF0F5] border border-[#FBC6D9]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#851B40]">Salidas (Ventas/Egresos)</div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-extrabold font-mono text-[#851B40]">-{kardexSummary.exitsQty} u.</span>
                    <span className="text-xs font-mono font-bold text-[#D9306B]">${kardexSummary.exitsValue.toFixed(2)}</span>
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-[#E3E3E3]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#696969]">Productos con Movimiento</div>
                  <div className="mt-1 text-2xl font-extrabold font-mono text-[#1B1B1B]">{kardexSummary.distinctProductsCount}</div>
                </div>
              </div>
            )}

            {/* Tabla de Movimientos de Kardex */}
            <div className="bg-white border border-[#E3E3E3] rounded-2xl overflow-hidden">
              <div className="overflow-x-auto custom-scrollbar">
                <UiTable className="w-full text-left whitespace-nowrap text-xs">
                  <UiTableHeader className="bg-[#FAFAFA] border-b border-[#E3E3E3] text-[#696969] uppercase text-[11px] font-bold">
                    <UiTableRow>
                      <UiTableHead className="px-4 py-3">Fecha y Hora</UiTableHead>
                      {!selectedKardexProduct && <UiTableHead className="px-4 py-3">Producto</UiTableHead>}
                      <UiTableHead className="px-4 py-3">Bodega</UiTableHead>
                      <UiTableHead className="px-4 py-3">Operación</UiTableHead>
                      <UiTableHead className="px-4 py-3">Referencia</UiTableHead>
                      <UiTableHead className="px-4 py-3 text-right">Movimiento</UiTableHead>
                      <UiTableHead className="px-4 py-3 text-right">Costo U.</UiTableHead>
                      <UiTableHead className="px-4 py-3 text-right">Total</UiTableHead>
                      <UiTableHead className="px-4 py-3 text-right">Saldo Cant.</UiTableHead>
                      <UiTableHead className="px-4 py-3 text-right">Saldo C. Prom.</UiTableHead>
                    </UiTableRow>
                  </UiTableHeader>
                  <UiTableBody className="divide-y divide-[#EFEFEF]">
                    {kardexLoading ? (
                      <UiTableRow>
                        <UiTableCell colSpan={selectedKardexProduct ? 9 : 10} className="px-6 py-10 text-center text-[#696969]">
                          Cargando movimientos del Kardex…
                        </UiTableCell>
                      </UiTableRow>
                    ) : filteredKardexHistory.length === 0 ? (
                      <UiTableRow>
                        <UiTableCell colSpan={selectedKardexProduct ? 9 : 10} className="px-6 py-10 text-center text-[#696969]">
                          No hay movimientos de Kardex que coincidan con los filtros seleccionados.
                        </UiTableCell>
                      </UiTableRow>
                    ) : (
                      filteredKardexHistory.map((tx: any) => {
                        const isEntry = Number(tx.quantity) > 0;
                        const prod = productByIdMap.get(tx.productId);
                        const meta = (KARDEX_TYPE_META as any)[tx.type] || { label: tx.type, tone: 'gray' };
                        const badgeStyle =
                          meta.tone === 'green' || meta.tone === 'teal'
                            ? 'bg-[#E8FEDF] text-[#004227] border-[#B3F4CB]'
                            : meta.tone === 'red'
                              ? 'bg-[#FFF0F5] text-[#851B40] border-[#FBC6D9]'
                              : meta.tone === 'amber' || meta.tone === 'orange'
                                ? 'bg-[#FCFBE7] text-[#866308] border-[#F0DF8A]'
                                : 'bg-[#F4F4F5] text-[#474747] border-[#E3E3E3]';
                        return (
                          <UiTableRow key={tx.id} className="hover:bg-[#FAFAFA]">
                            <UiTableCell className="px-4 py-3 font-mono text-[11px] text-[#474747]">
                              {tx.date instanceof Date && !Number.isNaN(tx.date.getTime())
                                ? tx.date.toLocaleString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                                : '—'}
                            </UiTableCell>
                            {!selectedKardexProduct && (
                              <UiTableCell className="px-4 py-3 max-w-[220px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setKardexProductId(tx.productId);
                                    setKardexProductQuery(prod ? `${prod.name} (${prod.sku || prod.id})` : tx.productId);
                                  }}
                                  className="text-left group cursor-pointer max-w-full"
                                  title="Ver Kardex detallado de este producto"
                                >
                                  <div className="font-bold text-[#1B1B1B] group-hover:text-[#0B996F] truncate">
                                    {prod?.name || tx.productId}
                                  </div>
                                  {prod?.sku && <div className="text-[10px] font-mono text-[#696969]">{prod.sku}</div>}
                                </button>
                              </UiTableCell>
                            )}
                            <UiTableCell className="px-4 py-3 text-[#474747]">
                              {branchNameById.get(tx.branchId) || tx.branchId}
                            </UiTableCell>
                            <UiTableCell className="px-4 py-3">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${badgeStyle}`}>
                                {meta.label}
                              </span>
                            </UiTableCell>
                            <UiTableCell className="px-4 py-3 font-mono text-[11px] text-[#474747] max-w-[200px] truncate" title={formatKardexReference(tx.referenceId)}>
                              {formatKardexReference(tx.referenceId)}
                            </UiTableCell>
                            <UiTableCell className={`px-4 py-3 text-right font-mono font-bold ${isEntry ? 'text-[#0B996F]' : 'text-[#D9306B]'}`}>
                              {isEntry ? `+${tx.quantity}` : tx.quantity}
                            </UiTableCell>
                            <UiTableCell className="px-4 py-3 text-right font-mono text-[#1B1B1B]">
                              ${Number(tx.unitCost ?? 0).toFixed(2)}
                            </UiTableCell>
                            <UiTableCell className="px-4 py-3 text-right font-mono text-[#1B1B1B]">
                              ${Number(tx.totalCost ?? 0).toFixed(2)}
                            </UiTableCell>
                            <UiTableCell className="px-4 py-3 text-right font-mono font-bold text-[#1B1B1B]">
                              {tx.balanceQuantity ?? 0}
                            </UiTableCell>
                            <UiTableCell className="px-4 py-3 text-right font-mono font-semibold text-[#004227]">
                              ${Number(tx.balanceAverageCost ?? 0).toFixed(2)}
                            </UiTableCell>
                          </UiTableRow>
                        );
                      })
                    )}
                  </UiTableBody>
                </UiTable>
              </div>
            </div>
          </div>
        )}

        {/* --- TAB: TRANSFERENCIAS --- */}
        {activeTab === 'transferencias' && (
          <UiBox {...{"className":"w-full h-full flex flex-col space-y-6 animate-in fade-in duration-300"}}>
            {/* FILTROS Y ACCIONES */}
            <UiBox {...{"className":"flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 mb-6"}}>
              <UiBox>
                <UiButton
                  onClick={() => setIsTransferOpen(true)}
                  {...mergeThemeProps({"size":"2","variant":"solid","color":"purple","className":"w-full sm:w-auto flex items-center justify-center gap-1.5"})}
                >
                  <PlusCircle size={15} /> Nueva Transferencia
                </UiButton>
              </UiBox>
            </UiBox>

            <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"overflow-hidden"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)"}})}>
              <UiBox {...{"className":"overflow-x-auto custom-scrollbar"}}>
                <UiTable {...{"className":"w-full text-left whitespace-nowrap"}}>
                  <UiTableHeader {...mergeThemeProps({}, {}, {"style":{"backgroundColor":"var(--gray-2)","color":"var(--gray-12)"}})}>
                    <UiTableRow>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Fecha</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Tipo</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Origen</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Destino</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Cant. Productos</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Costo Envío</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Responsable</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5 text-center"}}>Estado</UiTableHead>
                    </UiTableRow>
                  </UiTableHeader>
                  <UiTableBody {...mergeThemeProps({}, {}, {})}>
                    {transfers.length === 0 ? (
                      <UiTableRow>
                        <UiTableCell colSpan={8} {...{"style":{"color":"var(--gray-11)"},"className":"px-6 py-8 text-center"}}>No hay transferencias registradas.</UiTableCell>
                      </UiTableRow>
                    ) : (
                      transfers.map(tr => {
                        const fromName = BRANCHES.find(b => b.id === tr.sourceBranchId)?.name || 'Desconocida';
                        const toName = BRANCHES.find(b => b.id === tr.targetBranchId)?.name || 'Desconocida';
                        return (
                          <UiTableRow key={tr.id} {...mergeThemeProps({}, {}, {})}>
                            <UiTableCell {...{"style":{"color":"var(--gray-11)"},"className":"px-6 py-3.5"}}>{new Date(tr.createdAt).toLocaleString('es-ES')}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>
                              {tr.type === 'INTERNAL' ? (
                                <UiText {...{"size":"1","weight":"bold","color":"blue","className":"px-2 py-0.5"}}>Interna</UiText>
                              ) : (
                                <UiText {...{"size":"1","weight":"bold","color":"orange","className":"px-2 py-0.5"}}>Externa</UiText>
                              )}
                            </UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>{fromName}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>{toName}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>{tr.items?.length ?? 0} ítems</UiTableCell>
                            <UiTableCell {...{"style":{"fontFamily":"var(--code-font-family)"},"className":"px-6 py-3.5"}}>${(tr.transferCost ?? 0).toFixed(2)}</UiTableCell>
                            <UiTableCell {...{"style":{"color":"var(--gray-11)"},"className":"px-6 py-3.5"}}>{tr.createdBy}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5 text-center"}}>
                              <UiText {...{"size":"1","weight":"bold","color":"green","className":"px-2 py-0.5 flex items-center justify-center gap-1 w-24 mx-auto"}}>
                                <CheckCircle size={10} /> Completado
                              </UiText>
                            </UiTableCell>
                          </UiTableRow>
                        );
                      })
                    )}
                  </UiTableBody>
                </UiTable>
              </UiBox>
            </UiBox>
          </UiBox>
        )}

        {/* --- TAB: AJUSTES --- */}
        {activeTab === 'ajustes' && (
          <UiBox {...{"className":"w-full h-full flex flex-col space-y-6 animate-in fade-in duration-300"}}>
            <UiBox {...{"className":"flex justify-end items-center mb-6"}}>
              <UiButton
                onClick={() => setIsAdjustmentOpen(true)}
                {...mergeThemeProps({"size":"2","variant":"solid","color":"red","className":"w-full sm:w-auto flex items-center justify-center gap-1.5"})}
              >
                <RefreshCw size={15} /> Nuevo Ajuste
              </UiButton>
            </UiBox>

            <UiBox {...mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)"},"className":"overflow-hidden"}, {}, {"style":{"backgroundColor":"var(--color-panel-solid)"}})}>
              <UiBox {...{"className":"overflow-x-auto custom-scrollbar"}}>
                <UiTable {...{"className":"w-full text-left whitespace-nowrap"}}>
                  <UiTableHeader {...mergeThemeProps({}, {}, {"style":{"backgroundColor":"var(--gray-2)","color":"var(--gray-12)"}})}>
                    <UiTableRow>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Fecha</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Tipo Ajuste</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Sucursal</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Justificación / Motivo</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Cant. Ítems</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5"}}>Autorizado Por</UiTableHead>
                      <UiTableHead {...{"className":"px-6 py-3.5 text-center"}}>Estado</UiTableHead>
                    </UiTableRow>
                  </UiTableHeader>
                  <UiTableBody {...mergeThemeProps({}, {}, {})}>
                    {adjustments.length === 0 ? (
                      <UiTableRow>
                        <UiTableCell colSpan={7} {...{"style":{"color":"var(--gray-11)"},"className":"px-6 py-8 text-center"}}>No se han registrado ajustes.</UiTableCell>
                      </UiTableRow>
                    ) : (
                      adjustments.map(ad => {
                        const branchName = BRANCHES.find(b => b.id === ad.branchId)?.name || 'Desconocida';
                        const isZero = ad.type === 'ZERO_INVENTORY';
                        return (
                          <UiTableRow key={ad.id} {...mergeThemeProps({}, {}, {})}>
                            <UiTableCell {...{"style":{"color":"var(--gray-11)"},"className":"px-6 py-3.5"}}>{new Date(ad.createdAt).toLocaleString('es-ES')}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>
                              {isZero ? (
                                <UiText {...{"size":"1","weight":"bold","color":"red","className":"px-2 py-0.5 flex items-center gap-1"}}>
                                  <ShieldAlert size={10} /> Cero Inventario
                                </UiText>
                              ) : (
                                <UiText {...{"size":"1","weight":"bold","color":"blue","className":"px-2 py-0.5"}}>Manual</UiText>
                              )}
                            </UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>{branchName}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5 max-w-xs truncate"}} title={ad.reason}>{ad.reason}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5"}}>{ad.items?.length ?? 0} items</UiTableCell>
                            <UiTableCell {...{"style":{"color":"var(--gray-11)"},"className":"px-6 py-3.5"}}>{ad.confirmedBy}</UiTableCell>
                            <UiTableCell {...{"className":"px-6 py-3.5 text-center"}}>
                              <UiText {...{"size":"1","weight":"bold","color":"green","className":"px-2 py-0.5 flex items-center justify-center gap-1 w-24 mx-auto"}}>
                                <CheckCircle size={10} /> Aplicado
                              </UiText>
                            </UiTableCell>
                          </UiTableRow>
                        );
                      })
                    )}
                  </UiTableBody>
                </UiTable>
              </UiBox>
            </UiBox>
          </UiBox>
        )}
      </UiBox>

      {/* --- MODAL DIALOGS --- */}
      {/* --- MODAL DIALOGS: SELECCIONAR TIPO DE PRODUCTO --- */}
      {showProductTypeSelector && createThemedPortal(
        <div
          style={{ backgroundColor: 'var(--black-a7)' }}
          className="erp-dialog-overlay fixed inset-0 z-[300] flex items-center justify-center p-3 sm:p-4"
          onClick={() => setShowProductTypeSelector(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ backgroundColor: 'var(--color-panel-solid)', color: 'var(--gray-12)' }}
            className="w-full max-w-lg p-6 rounded-2xl border border-slate-200 shadow-2xl space-y-4"
          >
            {/* Header */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center shrink-0">
                  <Package size={20} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 leading-tight">
                    Seleccionar Tipo de Producto
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    ¿Qué tipo de artículo deseas registrar en tu catálogo?
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowProductTypeSelector(false)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors"
                title="Cerrar"
              >
                <X size={16} />
              </button>
            </div>

            {/* Options List - Clean Cards without fixed heights */}
            <div className="space-y-3 pt-1">
              {/* 1. Producto Estándar */}
              <button
                type="button"
                onClick={() => {
                  setInlineFormMode('create_product');
                  setEditingProduct({ type: 'STANDARD' });
                  setShowProductTypeSelector(false);
                  scrollToForm();
                }}
                className="w-full p-4 rounded-xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50/40 bg-white transition-all text-left flex items-start gap-3.5 cursor-pointer group shadow-none"
              >
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 border border-blue-200/80 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform mt-0.5">
                  <Package size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                      Producto Estándar
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200/80">
                      Recomendado
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Artículos individuales con control de stock y precio propio, sin variantes ni agrupaciones.
                  </p>
                </div>
                <ArrowRight size={16} className="text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all self-center shrink-0" />
              </button>

              {/* 2. Subproducto / Variante */}
              <button
                type="button"
                onClick={() => {
                  setInlineFormMode('create_product');
                  setEditingProduct({ type: 'SUBPRODUCT' });
                  setShowProductTypeSelector(false);
                  scrollToForm();
                }}
                className="w-full p-4 rounded-xl border border-slate-200 hover:border-indigo-500 hover:bg-indigo-50/40 bg-white transition-all text-left flex items-start gap-3.5 cursor-pointer group shadow-none"
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/80 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform mt-0.5">
                  <Layers size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 group-hover:text-indigo-700 transition-colors">
                      Subproducto / Variante
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200/80">
                      Con Atributos
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Mismo artículo con variaciones derivadas (talla, color o dimensiones) asociado a un producto padre.
                  </p>
                </div>
                <ArrowRight size={16} className="text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition-all self-center shrink-0" />
              </button>

              {/* 3. Combo / Kit */}
              <button
                type="button"
                onClick={() => {
                  setInlineFormMode('create_product');
                  setEditingProduct({ type: 'COMBO' });
                  setShowProductTypeSelector(false);
                  scrollToForm();
                }}
                className="w-full p-4 rounded-xl border border-slate-200 hover:border-purple-500 hover:bg-purple-50/40 bg-white transition-all text-left flex items-start gap-3.5 cursor-pointer group shadow-none"
              >
                <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 border border-purple-200/80 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform mt-0.5">
                  <Box size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 group-hover:text-purple-700 transition-colors">
                      Combo / Kit Promocional
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200/80">
                      Paquete
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Paquete o kit que agrupa múltiples productos estándar o servicios con descuento o precio conjunto.
                  </p>
                </div>
                <ArrowRight size={16} className="text-slate-400 group-hover:text-purple-600 group-hover:translate-x-0.5 transition-all self-center shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isCatBrandOpen && (
        <CategoryBrandModal 
          onClose={() => setIsCatBrandOpen(false)} 
          onChanged={loadCatalogData}
        />
      )}

      {isTransferOpen && (
        <TransferModal 
          onClose={() => setIsTransferOpen(false)} 
          onSuccess={() => {
            setIsTransferOpen(false);
            loadCatalogData();
          }}
        />
      )}

      {isAdjustmentOpen && (
        <AdjustmentModal 
          onClose={() => setIsAdjustmentOpen(false)} 
          onSuccess={() => {
            setIsAdjustmentOpen(false);
            loadCatalogData();
          }}
        />
      )}

      {/* --- TAB: CONTROL DE BODEGAS --- */}
      {activeTab === 'bodegas' && (
        <div className="py-2">
          <WarehousesView
            warehouses={warehouses}
            products={products as any[]}
            onRefreshWarehouses={async () => {
              const refreshed = await fetchUnifiedWarehouses({ firestore: db, tenantId: appId, products: products as any[] });
              setWarehouses(refreshed);
            }}
            showToast={showToast}
          />
        </div>
      )}

      {/* --- TAB: DISEÑO DE ETIQUETAS Y CÓDIGOS DE BARRA --- */}
      {activeTab === 'etiquetas' && (
        <div className="py-2">
          <LabelDesignerView
            products={products as any[]}
            companyName={companyProfile?.nombreComercial || companyProfile?.razonSocial || ''}
            showToast={showToast}
            onOpenScanner={() => setIsBarcodeScannerOpen(true)}
          />
        </div>
      )}

      {/* --- TAB: DESPACHOS POSTERIORES DE BODEGA --- */}
      {activeTab === 'despachos' && (
        <div className="py-2">
          <WarehouseDispatchView
            transactions={transactions}
            warehouses={warehouses}
            companyName={companyProfile?.nombreComercial || companyProfile?.razonSocial || ''}
            showToast={showToast}
          />
        </div>
      )}

      <BarcodeScannerModal
        isOpen={isBarcodeScannerOpen}
        onClose={() => setIsBarcodeScannerOpen(false)}
        onScan={(code) => {
          const clean = String(code || '').trim().toLowerCase();
          const found = (products as any[]).find(
            (p) =>
              String(p.codigoBarras || '').trim().toLowerCase() === clean ||
              String(p.sku || '').trim().toLowerCase() === clean
          );
          setSearchQuery(code);
          if (found) {
            showToast?.(`Producto localizado: ${found.name} (SKU: ${found.sku || '—'})`, 'success');
          } else {
            showToast?.(`Código escaneado: ${code}. Filtrado en catálogo.`, 'info');
          }
        }}
      />
    </UiBox>
  );
}
