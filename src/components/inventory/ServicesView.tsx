import { useState, useMemo } from 'react';
import { 
  Briefcase, Plus, Search, Tag, Clock, ShieldCheck, 
  Layers, Edit2, Trash2, RefreshCw, AlertCircle,
  DollarSign, Sparkles, SlidersHorizontal
} from 'lucide-react';
import { UiBox, UiText } from '../ui/layout';
import { UiButton, UiInput, UiSelect, UiTable, UiTableHeader, UiTableRow, UiTableHead, UiTableBody, UiTableCell } from '../ui/controls';
import { Badge } from '../ui/badge';
import { Product } from '../../modules/inventory/domain/schemas/product.schema';
import { Category } from '../../modules/inventory/domain/schemas/category-brand.schema';
import { getProductPricingDisplay } from '../../services/productModel';

interface ServicesViewProps {
  services: Product[];
  categories: Category[];
  loading: boolean;
  onNewService: () => void;
  onEditService: (service: Product) => void;
  onDeleteService: (id: string) => void;
  onReactivateService: (id: string) => void;
  onOpenCategories: () => void;
}

export default function ServicesView({
  services,
  categories,
  loading,
  onNewService,
  onEditService,
  onDeleteService,
  onReactivateService,
  onOpenCategories
}: ServicesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedKind, setSelectedKind] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');


  // Filtered services
  const filteredServices = useMemo(() => {
    const seenIds = new Set<string>();
    return services.filter(s => {
      if (!s || !s.id) return false;
      if (seenIds.has(s.id)) return false;
      seenIds.add(s.id);

      const sStatus = s.status || 'ACTIVE';
      if (statusFilter === 'ACTIVE' && sStatus === 'INACTIVE') return false;
      if (statusFilter === 'INACTIVE' && sStatus !== 'INACTIVE') return false;

      const q = searchQuery.toLowerCase().trim();
      const matchesSearch = !q || 
        (s.name || '').toLowerCase().includes(q) || 
        (s.sku || '').toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q);

      const matchesCategory = !selectedCategory || s.categoryId === selectedCategory;
      const matchesKind = !selectedKind || 
        (selectedKind === 'DIGITAL' && (s.isDigital || s.serviceKind === 'DIGITAL')) ||
        s.serviceKind === selectedKind;

      return matchesSearch && matchesCategory && matchesKind;
    });
  }, [services, searchQuery, selectedCategory, selectedKind, statusFilter]);

  const getCategoryName = (id?: string) => {
    return categories.find(c => c.id === id)?.name || 'Sin Categoría';
  };

  const renderServiceBadge = (service: Product) => {
    const kind = service.serviceKind || (service.isDigital ? 'DIGITAL' : 'PRESENCIAL');
    switch (kind) {
      case 'DIGITAL':
        return <Badge variant="soft" color="blue" size="1">Digital / Online</Badge>;
      case 'CONSULTORIA':
        return <Badge variant="soft" color="purple" size="1">Consultoría</Badge>;
      case 'PRESENCIAL':
        return <Badge variant="soft" color="green" size="1">Presencial</Badge>;
      case 'MANTENIMIENTO':
        return <Badge variant="soft" color="amber" size="1">Mantenimiento</Badge>;
      case 'SUSCRIPCION':
        return <Badge variant="soft" color="indigo" size="1">Suscripción</Badge>;
      case 'MANO_DE_OBRA':
        return <Badge variant="soft" color="cyan" size="1">Mano de Obra</Badge>;
      default:
        return <Badge variant="soft" color="gray" size="1">Servicio</Badge>;
    }
  };

  return (
    <UiBox className="w-full h-full flex flex-col space-y-4 animate-in fade-in duration-300 pb-8">
      {/* Header sin slash con contador */}
      <div className="flex items-center gap-2.5 pb-1">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          Servicios
        </h1>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200/80">
          {filteredServices.length}
        </span>
      </div>
      
      {/* Toolbar: Botón de acción a la IZQ y Filtros a la DERECHA en la misma fila */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 bg-white border border-slate-200/90 rounded-2xl">
        {/* IZQUIERDA: Botones de acción */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onNewService}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1b1b1b] hover:bg-slate-800 rounded-xl transition-colors cursor-pointer shadow-none"
          >
            <Plus size={14} /> 
            <span>Nuevo Servicio</span>
          </button>
          <button
            type="button"
            onClick={onOpenCategories}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200/90 rounded-xl transition-colors cursor-pointer"
          >
            <Tag size={14} /> 
            <span>Categorías</span>
          </button>
        </div>

        {/* DERECHA: Búsqueda y Filtros */}
        <div className="flex flex-wrap items-center gap-2 md:justify-end flex-1">
          <div className="w-full sm:w-60">
            <UiInput
              type="text"
              placeholder="Buscar por código o nombre..."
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
            value={selectedKind}
            onChange={(e) => setSelectedKind(e.target.value)}
            size="2"
            color="gray"
            className="cursor-pointer"
          >
            <option value="">Todas las Modalidades</option>
            <option value="DIGITAL">Digital / Software</option>
            <option value="CONSULTORIA">Consultoría / Asesoría</option>
            <option value="PRESENCIAL">Presencial / En Sitio</option>
            <option value="MANTENIMIENTO">Mantenimiento / Soporte</option>
            <option value="SUSCRIPCION">Suscripción</option>
            <option value="MANO_DE_OBRA">Mano de Obra</option>
          </UiSelect>

          <UiSelect
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | 'ALL')}
            size="2"
            color="gray"
            className="cursor-pointer font-medium"
          >
            <option value="ACTIVE">Solo Activos</option>
            <option value="INACTIVE">Solo Inactivos</option>
            <option value="ALL">Todos los Estados</option>
          </UiSelect>
        </div>
      </div>

      {/* Services Table */}
      <div className="border border-slate-200/90 rounded-2xl bg-white overflow-hidden">
        <UiBox className="overflow-x-auto custom-scrollbar">
          <UiTable className="w-full text-left whitespace-nowrap">
            <UiTableHeader style={{ backgroundColor: "var(--gray-2)", color: "var(--gray-12)" }}>
              <UiTableRow>
                <UiTableHead className="px-5 py-3 text-xs font-semibold">Código SKU</UiTableHead>
                <UiTableHead className="px-5 py-3 text-xs font-semibold">Servicio</UiTableHead>
                <UiTableHead className="px-5 py-3 text-xs font-semibold">Modalidad</UiTableHead>
                <UiTableHead className="px-5 py-3 text-xs font-semibold">Categoría</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold text-right">Costo Base</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold text-right">Precio sin IVA</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold text-center">IVA SRI</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold text-right">PVP Final (con IVA)</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold">Unidad</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold">Estado</UiTableHead>
                <UiTableHead className="px-4 py-3 text-xs font-semibold text-center">Acciones</UiTableHead>
              </UiTableRow>
            </UiTableHeader>
            <UiTableBody>
              {loading ? (
                <UiTableRow>
                  <UiTableCell colSpan={11} style={{ color: "var(--gray-11)" }} className="px-6 py-8 text-center">
                    Cargando catálogo de servicios...
                  </UiTableCell>
                </UiTableRow>
              ) : filteredServices.length === 0 ? (
                <UiTableRow>
                  <UiTableCell colSpan={11} style={{ color: "var(--gray-11)" }} className="px-6 py-10 text-center">
                    <UiBox className="flex flex-col items-center justify-center gap-2">
                      <Briefcase size={28} className="text-[var(--gray-9)]" />
                      <UiText size="2" weight="medium" color="gray">No se encontraron servicios registrados</UiText>
                      <UiText size="1" color="gray">Haz clic en "Nuevo Servicio" para agregar servicios digitales o presenciales.</UiText>
                    </UiBox>
                  </UiTableCell>
                </UiTableRow>
              ) : (
                filteredServices.map(s => {
                  const pricing = getProductPricingDisplay(s);
                  const isInactive = s.status === 'INACTIVE';

                  return (
                    <UiTableRow key={s.id} className="hover:bg-[var(--gray-a2)] transition-colors">
                      {/* SKU */}
                      <UiTableCell style={{ fontFamily: "var(--code-font-family)", color: "var(--gray-12)" }} className="px-5 py-3 font-semibold text-xs">
                        {s.sku}
                      </UiTableCell>

                      {/* Nombre y descripción */}
                      <UiTableCell className="px-5 py-2.5">
                        <UiBox className="min-w-0 max-w-[260px]">
                          <UiText weight="bold" color="gray" highContrast className="block truncate text-[13px]">
                            {s.name}
                          </UiText>
                          {s.description && (
                            <UiText as="p" size="1" color="gray" className="truncate text-xs text-[var(--gray-10)] mt-0.5">
                              {s.description}
                            </UiText>
                          )}
                          {s.deliveryFormat && (
                            <UiText as="p" size="1" color="blue" className="truncate text-[11px] mt-0.5">
                              {s.deliveryFormat}
                            </UiText>
                          )}
                        </UiBox>
                      </UiTableCell>

                      {/* Modalidad Badge */}
                      <UiTableCell className="px-5 py-3">
                        {renderServiceBadge(s)}
                      </UiTableCell>

                      {/* Categoría */}
                      <UiTableCell style={{ color: "var(--gray-11)" }} className="px-5 py-3 text-xs font-medium">
                        {getCategoryName(s.categoryId)}
                      </UiTableCell>

                      {/* Costo Base */}
                      <UiTableCell style={{ fontFamily: "var(--code-font-family)", color: "var(--gray-11)" }} className="px-4 py-3 text-xs text-right tabular-nums">
                        ${pricing.baseCost.toFixed(2)}
                      </UiTableCell>

                      {/* Precio sin IVA */}
                      <UiTableCell style={{ fontFamily: "var(--code-font-family)", color: "var(--gray-12)" }} className="px-4 py-3 text-xs text-right tabular-nums">
                        ${pricing.priceWithoutTax.toFixed(2)}
                      </UiTableCell>

                      {/* IVA SRI */}
                      <UiTableCell className="px-4 py-3 text-xs text-center">
                        <div className="inline-flex items-center justify-center gap-1">
                          <span className="text-slate-600 tabular-nums">{pricing.taxRatePct}%</span>
                          {pricing.taxRatePct > 0 && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                                pricing.taxMode === 'INCLUIDO'
                                  ? 'bg-[#E8FEDF] text-[#004227]'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {pricing.taxMode === 'INCLUIDO' ? 'Inc.' : '+ IVA'}
                            </span>
                          )}
                        </div>
                      </UiTableCell>

                      {/* PVP Final (con IVA) */}
                      <UiTableCell className="px-4 py-3 text-right">
                        <span
                          style={{ fontFamily: "var(--code-font-family)" }}
                          className="font-extrabold text-xs text-[#004227] tabular-nums"
                          title={`Base $${pricing.priceWithoutTax.toFixed(2)} + IVA $${pricing.taxAmount.toFixed(2)}`}
                        >
                          ${pricing.priceWithTax.toFixed(2)}
                        </span>
                      </UiTableCell>

                      {/* Unidad */}
                      <UiTableCell style={{ color: "var(--gray-11)" }} className="px-4 py-3 text-xs capitalize">
                        {s.unit || 'servicio'}
                      </UiTableCell>

                      {/* Estado */}
                      <UiTableCell className="px-5 py-3">
                        {isInactive ? (
                          <Badge variant="soft" color="red" size="1">Inactivo</Badge>
                        ) : (
                          <Badge variant="soft" color="green" size="1">Activo</Badge>
                        )}
                      </UiTableCell>

                      {/* Acciones */}
                      <UiTableCell className="px-5 py-3 text-center">
                        <UiBox className="flex items-center justify-center gap-1.5">
                          <UiButton
                            iconOnly
                            onClick={() => onEditService(s)}
                            variant="soft"
                            color="blue"
                            size="1"
                            title="Editar Servicio"
                          >
                            <Edit2 size={13} />
                          </UiButton>

                          {isInactive ? (
                            <UiButton
                              iconOnly
                              variant="soft"
                              color="green"
                              size="1"
                              onClick={() => s.id && onReactivateService(s.id)}
                              title="Reactivar Servicio"
                            >
                              <RefreshCw size={13} />
                            </UiButton>
                          ) : (
                            <UiButton
                              iconOnly
                              variant="soft"
                              color="red"
                              size="1"
                              onClick={() => s.id && onDeleteService(s.id)}
                              title="Desactivar o Eliminar Servicio"
                            >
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
    </UiBox>
  );
}
