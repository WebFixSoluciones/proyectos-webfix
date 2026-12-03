import { mergeThemeProps } from '../ui/themeProps';
import { createThemedPortal } from '../ui/themePortal';
import { UiBox, UiHeading, UiText, UiLabel } from '../ui/layout';
import { UiButton, UiInput, UiSelect, UiTextarea } from '../ui/controls';
import React, { useState, useEffect } from 'react';
import { 
  Briefcase, DollarSign, Tag, Save, X, 
  Percent, AlertCircle, Image, Loader2,
  Globe, Clock, Sparkles, Layers, ShieldCheck
} from 'lucide-react';
import { Badge } from '../ui/badge';
import { productRepository } from '../../modules/inventory/repositories/ProductRepository';
import { categoryBrandRepository } from '../../modules/inventory/repositories/CategoryBrandRepository';
import { Category } from '../../modules/inventory/domain/schemas/category-brand.schema';
import { uploadCatalogImage } from '../../utils/imageUpload';

interface ServiceCreationFormProps {
  onClose: () => void;
  onSuccess: () => void;
  isInline?: boolean;
  serviceToEdit?: any;
  onOpenCategories?: () => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const SERVICE_KINDS = [
  { id: 'DIGITAL', label: 'Digital', icon: Globe },
  { id: 'CONSULTORIA', label: 'Consultoría', icon: Briefcase },
  { id: 'PRESENCIAL', label: 'Presencial', icon: Layers },
  { id: 'MANTENIMIENTO', label: 'Soporte', icon: ShieldCheck },
  { id: 'SUSCRIPCION', label: 'Suscripción', icon: Clock },
  { id: 'MANO_DE_OBRA', label: 'Mano de Obra', icon: Briefcase },
  { id: 'OTRO', label: 'Otro', icon: Tag },
];

export default function ServiceCreationForm({ 
  onClose, 
  onSuccess,
  isInline = false,
  serviceToEdit = null,
  onOpenCategories,
  showToast
}: ServiceCreationFormProps) {
  const [formData, setFormData] = useState({
    sku: serviceToEdit?.sku || '',
    name: serviceToEdit?.name || '',
    description: serviceToEdit?.description || '',
    imageUrl: serviceToEdit?.imageUrl && serviceToEdit.imageUrl !== '/product.svg' ? serviceToEdit.imageUrl : '',
    type: 'SERVICE',
    serviceKind: serviceToEdit?.serviceKind || 'DIGITAL',
    deliveryFormat: serviceToEdit?.deliveryFormat || '',
    estimatedDuration: serviceToEdit?.estimatedDuration || '',
    serviceTerms: serviceToEdit?.serviceTerms || '',
    billingCycle: serviceToEdit?.billingCycle || 'UNICO',
    isDigital: serviceToEdit?.isDigital ?? (serviceToEdit?.serviceKind === 'DIGITAL'),
    categoryId: serviceToEdit?.categoryId || '',
    baseCost: serviceToEdit?.baseCost || 0,
    marginPercentage: serviceToEdit?.marginPercentage || 50,
    taxRate: serviceToEdit?.taxRate ?? 15,
    priceA: serviceToEdit?.priceA ?? 0,
    priceB: serviceToEdit?.priceB ?? 0,
    priceC: serviceToEdit?.priceC ?? 0,
    priceASinImpuesto: serviceToEdit?.priceASinImpuesto ?? 0,
    priceBSinImpuesto: serviceToEdit?.priceBSinImpuesto ?? 0,
    priceCSinImpuesto: serviceToEdit?.priceCSinImpuesto ?? 0,
    tax_mode: serviceToEdit?.tax_mode || 'EXCLUIDO',
    unit: serviceToEdit?.unit || 'servicio',
    showInSales: serviceToEdit?.showInSales !== false,
  });

  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadCategories() {
      try {
        const cats = await categoryBrandRepository.getCategories();
        setCategories(cats.filter(c => c.status === 'ACTIVE'));
      } catch (err) {
        console.error("Error loading categories:", err);
      }
    }
    loadCategories();
  }, []);

  // Derived pricing calculations
  const calculatedSalePrice = Number(formData.priceASinImpuesto) > 0 
    ? Number(formData.priceASinImpuesto) 
    : formData.baseCost * (1 + formData.marginPercentage / 100);

  const finalPriceWithTax = formData.tax_mode === 'INCLUIDO' 
    ? calculatedSalePrice 
    : calculatedSalePrice * (1 + formData.taxRate / 100);

  const netPrice = formData.tax_mode === 'INCLUIDO' 
    ? calculatedSalePrice / (1 + formData.taxRate / 100) 
    : calculatedSalePrice;

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target;
    setFormData(prev => {
      const updated = {
        ...prev,
        [name]: type === 'number' ? parseFloat(value) || 0 : value
      };
      if (name === 'serviceKind') {
        updated.isDigital = value === 'DIGITAL';
      }
      return updated;
    });
  };

  const handleGenerateSku = () => {
    const randomCode = Math.floor(1000 + Math.random() * 9000);
    const prefix = formData.serviceKind === 'DIGITAL' ? 'SRV-DIG' : 'SRV';
    setFormData(prev => ({ ...prev, sku: `${prefix}-${randomCode}` }));
  };

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsUploadingImage(true);
    try {
      const result = await uploadCatalogImage(file, {
        folder: 'services',
        onPreview: (previewUrl: string) => {
          setFormData(prev => ({ ...prev, imageUrl: previewUrl }));
        }
      });
      setFormData(prev => ({ ...prev, imageUrl: result.url }));
      showToast?.(
        result.source === 'storage'
          ? 'Imagen del servicio subida correctamente.'
          : 'Imagen optimizada y cargada lista para guardar.',
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'No se pudo cargar la imagen. Prueba con JPG, PNG o WebP.';
      setError(msg);
      showToast?.(msg, 'error');
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const payload = {
      ...formData,
      imageUrl: formData.imageUrl || '/product.svg',
      type: 'SERVICE' as const,
      inventoryType: 'VIRTUAL' as const,
      isDigital: formData.serviceKind === 'DIGITAL',
      salePrice: Number(netPrice.toFixed(2)),
      precio_sin_iva: Number(netPrice.toFixed(4)),
      precio_con_iva: Number(finalPriceWithTax.toFixed(4)),
      priceA: Number(finalPriceWithTax.toFixed(2)),
      priceASinImpuesto: Number(netPrice.toFixed(2)),
      priceB: Number(formData.priceB) || 0,
      priceBSinImpuesto: Number(formData.priceBSinImpuesto) || 0,
      priceC: Number(formData.priceC) || 0,
      priceCSinImpuesto: Number(formData.priceCSinImpuesto) || 0,
      tax_mode: formData.tax_mode as 'EXCLUIDO' | 'INCLUIDO',
      taxRate: Number(formData.taxRate),
      tarifa_iva: Number(formData.taxRate) / 100,
      unit: formData.unit,
      showInSales: formData.showInSales,
    };

    try {
      if (serviceToEdit && serviceToEdit.id) {
        await productRepository.update(serviceToEdit.id, payload);
      } else {
        await productRepository.create(payload);
      }
      onSuccess();
    } catch (err: any) {
      console.error("Error saving service:", err);
      if (err.issues && err.issues[0]?.message) {
        setError(err.issues[0].message);
      } else {
        setError(err.message || 'Error al guardar el servicio');
      }
    } finally {
      setLoading(false);
    }
  };

  const formJSX = (
    <UiBox 
      {...(isInline 
        ? mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--color-panel-solid)","color":"var(--gray-12)"},"className":"w-full max-w-6xl mx-auto"}) 
        : mergeThemeProps({"style":{"borderRadius":"var(--radius-3)","border":"1px solid var(--gray-a6)","backgroundColor":"var(--color-panel-solid)"},"className":"relative w-full max-w-5xl max-h-[90vh] overflow-y-auto custom-scrollbar"}))}
    >
      {/* Header compacto */}
      <UiBox className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-[var(--gray-a6)] bg-[var(--color-panel-solid)] sticky top-0 z-20">
        <UiBox className="flex items-center gap-3">
          <UiBox style={{ borderRadius: "var(--radius-3)", backgroundColor: "var(--indigo-3)", color: "var(--indigo-11)" }} className="p-2 shrink-0 flex items-center justify-center">
            <Briefcase size={18} />
          </UiBox>
          <UiBox>
            <UiBox className="flex items-center gap-2">
              <UiHeading as="h2" size="2" weight="bold" color="gray" highContrast>
                {serviceToEdit?.id ? 'Editar Servicio' : 'Nuevo Servicio'}
              </UiHeading>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB]">
                Servicio
              </span>
            </UiBox>
            <UiText as="p" size="1" color="gray">
              {serviceToEdit?.id 
                ? 'Actualiza tarifas, modalidad y detalles del servicio' 
                : 'Registra un servicio digital, profesional o presencial para facturación'}
            </UiText>
          </UiBox>
        </UiBox>

        <UiBox className="flex items-center gap-2.5">
          <label className="flex items-center gap-2 px-2.5 py-1 rounded-md border border-[var(--gray-a6)] bg-[var(--gray-2)] hover:bg-[var(--gray-3)] cursor-pointer transition-colors select-none">
            <span className="text-[11px] font-medium text-[var(--gray-11)]">Mostrar en Ventas y POS</span>
            <input
              type="checkbox"
              name="showInSales"
              checked={formData.showInSales}
              onChange={e => setFormData(prev => ({ ...prev, showInSales: e.target.checked }))}
              className="w-3.5 h-3.5 rounded accent-[#0B996F] cursor-pointer"
            />
          </label>
          <UiButton 
            iconOnly
            type="button"
            onClick={onClose}
            variant="ghost"
            color="gray"
            size="2"
            title="Cerrar formulario"
          >
            <X size={16} />
          </UiButton>
        </UiBox>
      </UiBox>

      {/* Form Content en 2 columnas compactas */}
      <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
        {error && (
          <UiBox style={{ borderRadius: "var(--radius-3)", border: "1px solid var(--red-a6)", backgroundColor: "var(--red-3)", color: "var(--red-11)" }} className="flex items-center gap-3 p-3">
            <AlertCircle size={16} className="shrink-0 text-[var(--red-9)]" />
            <UiText as="p" size="1" weight="medium">{error}</UiText>
          </UiBox>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* ==================== COLUMNA IZQUIERDA (7 cols) ==================== */}
          <div className="lg:col-span-7 space-y-4">
            {/* Tarjeta 1: Modalidad de Servicio */}
            <div className="p-4 rounded-xl border border-[#E3E3E3] bg-white space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#0B996F]">
                Tipo o Modalidad de Servicio *
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
                {SERVICE_KINDS.map(kind => {
                  const isSelected = formData.serviceKind === kind.id;
                  const IconComp = kind.icon;
                  return (
                    <button
                      key={kind.id}
                      type="button"
                      onClick={() => setFormData(prev => ({ 
                        ...prev, 
                        serviceKind: kind.id, 
                        isDigital: kind.id === 'DIGITAL' 
                      }))}
                      className={`p-2 rounded-lg border flex flex-col items-center justify-center text-center gap-1 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                          : 'bg-[#FAFAFA] border-[#E3E3E3] text-[#474747] hover:bg-[#F4F4F5]'
                      }`}
                    >
                      <IconComp size={15} />
                      <span className="text-[10px] font-semibold leading-tight">{kind.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tarjeta 2: Identidad y Foto */}
            <div className="p-4 rounded-xl border border-[#E3E3E3] bg-white space-y-3.5">
              <div className="flex items-center gap-1.5 text-[#0B996F] font-bold text-[11px] uppercase tracking-wider">
                <Briefcase size={14} />
                <span>Información Principal y Foto</span>
              </div>

              <div className="flex flex-col sm:flex-row gap-3.5 items-start">
                {/* Cargador de imagen del servicio */}
                <div className="w-24 h-24 shrink-0 rounded-xl border border-dashed border-[#D0D5DD] bg-[#FAFAFA] flex flex-col items-center justify-center relative overflow-hidden group">
                  {isUploadingImage ? (
                    <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center bg-[#FAFAFA]">
                      <Loader2 size={18} className="animate-spin text-[#0B996F] mb-1" />
                      <span className="text-[10px] text-[#696969] font-semibold">Cargando…</span>
                    </div>
                  ) : formData.imageUrl ? (
                    <>
                      <img src={formData.imageUrl} className="w-full h-full object-cover" alt="Imagen del servicio" />
                      <div className="absolute inset-0 bg-black/60 text-white flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <label className="text-[11px] font-semibold hover:underline cursor-pointer">
                          Cambiar
                          <input type="file" accept="image/*" className="hidden" onChange={handleImageChange} />
                        </label>
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, imageUrl: '' }))}
                          className="text-[10px] text-rose-200 hover:text-white font-semibold cursor-pointer"
                        >
                          Quitar
                        </button>
                      </div>
                    </>
                  ) : (
                    <label className="w-full h-full flex flex-col items-center justify-center cursor-pointer p-2 text-center hover:bg-[#F0FDF4] transition-colors">
                      <Image size={18} className="text-[#696969] mb-1" />
                      <span className="text-[11px] font-semibold text-[#474747] leading-tight">Subir foto</span>
                      <span className="text-[9px] text-[#94A3B8] mt-0.5">JPG / PNG</span>
                      <input type="file" accept="image/*" className="hidden" onChange={handleImageChange} />
                    </label>
                  )}
                </div>

                {/* Nombre + SKU */}
                <div className="min-w-0 w-full flex-1 space-y-2.5">
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Nombre del Servicio *</UiLabel>
                    <UiInput
                      type="text"
                      name="name"
                      required
                      value={formData.name}
                      onChange={handleInputChange}
                      placeholder="Ej. Desarrollo Web / Soporte Técnico Mensual"
                      iconPrefix={<Briefcase size={13} className="text-[var(--gray-10)]" />}
                      size="2"
                      className="w-full text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <UiLabel size="1" weight="bold" color="gray">Código / SKU *</UiLabel>
                        <button
                          type="button"
                          onClick={handleGenerateSku}
                          className="text-[10px] font-bold text-[#0B996F] hover:underline flex items-center gap-0.5 cursor-pointer"
                        >
                          <Sparkles size={10} /> Auto SKU
                        </button>
                      </div>
                      <UiInput
                        type="text"
                        name="sku"
                        required
                        value={formData.sku}
                        onChange={handleInputChange}
                        placeholder="Ej. SERV-1024"
                        iconPrefix={<Tag size={13} className="text-[var(--gray-10)]" />}
                        size="2"
                        className="w-full font-mono uppercase text-xs"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <UiLabel size="1" weight="bold" color="gray">Categoría</UiLabel>
                        {onOpenCategories && (
                          <button
                            type="button"
                            onClick={onOpenCategories}
                            className="text-[10px] font-semibold text-[#696969] hover:text-[#0B996F] cursor-pointer"
                          >
                            + Gestionar
                          </button>
                        )}
                      </div>
                      <UiSelect
                        name="categoryId"
                        value={formData.categoryId}
                        onChange={handleInputChange}
                        size="2"
                        color="gray"
                        className="w-full cursor-pointer text-xs"
                      >
                        <option value="">Sin Categoría</option>
                        {categories.map(cat => (
                          <option key={cat.id} value={cat.id}>{cat.name}</option>
                        ))}
                      </UiSelect>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Tarjeta 3: Operación, Entrega y Alcance */}
            <div className="p-4 rounded-xl border border-[#E3E3E3] bg-white space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Unidad de Cobro</UiLabel>
                  <UiSelect 
                    name="unit" 
                    value={formData.unit} 
                    onChange={handleInputChange}
                    size="2"
                    color="gray"
                    className="w-full cursor-pointer text-xs"
                  >
                    <option value="servicio">Por Servicio</option>
                    <option value="hora">Por Hora</option>
                    <option value="proyecto">Por Proyecto</option>
                    <option value="mes">Por Mes / Mensualidad</option>
                    <option value="año">Por Año / Anualidad</option>
                    <option value="licencia">Por Licencia</option>
                    <option value="usuario">Por Usuario / Asiento</option>
                    <option value="visita">Por Visita Técnica</option>
                    <option value="paquete">Por Paquete / Combo</option>
                  </UiSelect>
                </div>

                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Tiempo Estimado / Plazo</UiLabel>
                  <UiInput
                    type="text"
                    name="estimatedDuration"
                    value={formData.estimatedDuration}
                    onChange={handleInputChange}
                    placeholder="Ej. Inmediato, 24-48h, 5 días"
                    iconPrefix={<Clock size={13} className="text-[var(--gray-10)]" />}
                    size="2"
                    className="w-full text-xs"
                  />
                </div>
              </div>

              <div>
                <UiLabel size="1" weight="bold" color="gray" className="block mb-1">
                  {formData.serviceKind === 'DIGITAL' 
                    ? 'Formato de entrega / Plataforma (Opcional)' 
                    : 'Lugar o modalidad de prestación (Opcional)'}
                </UiLabel>
                <UiInput
                  type="text"
                  name="deliveryFormat"
                  value={formData.deliveryFormat}
                  onChange={handleInputChange}
                  placeholder={formData.serviceKind === 'DIGITAL' 
                    ? "Ej. Credenciales por email, acceso a portal web, Google Meet" 
                    : "Ej. En instalaciones del cliente, Taller central, Remoto"}
                  size="2"
                  className="w-full text-xs"
                />
              </div>

              <div>
                <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Descripción y Alcance</UiLabel>
                <UiTextarea
                  name="description"
                  value={formData.description}
                  onChange={handleInputChange}
                  placeholder="Detalla qué incluye el servicio, garantías y condiciones..."
                  rows={2}
                  className="w-full text-xs resize-none"
                />
              </div>
            </div>
          </div>

          {/* ==================== COLUMNA DERECHA (5 cols) ==================== */}
          <div className="lg:col-span-5 space-y-4">
            {/* Tarjeta 4: Tarifas, Costos e IVA */}
            <div className="p-4 rounded-xl border border-[#E3E3E3] bg-white space-y-3.5">
              <div className="flex items-center gap-1.5 text-[#0B996F] font-bold text-[11px] uppercase tracking-wider">
                <DollarSign size={14} />
                <span>Tarifas, Costos e IVA (SRI)</span>
              </div>

              {/* Resumen PVP en vivo */}
              <div className="p-3 rounded-xl bg-[#F0FDF4] border border-[#B3F4CB] flex items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#004227] block">PVP al Público</span>
                  <div className="flex items-baseline gap-1.5 mt-0.5">
                    <span className="text-xl font-extrabold font-mono text-[#004227]">${finalPriceWithTax.toFixed(2)}</span>
                    <Badge variant="soft" color={formData.taxRate > 0 ? "green" : "gray"} size="1">
                      {formData.taxRate > 0 ? `IVA ${formData.taxRate}%` : 'IVA 0%'}
                    </Badge>
                  </div>
                </div>
                <div className="text-right text-[11px] space-y-0.5 text-[#474747]">
                  <div>Neto: <strong className="font-mono text-[#1B1B1B]">${netPrice.toFixed(2)}</strong></div>
                  <div>IVA: <strong className="font-mono text-[#1B1B1B]">${(finalPriceWithTax - netPrice).toFixed(2)}</strong></div>
                  <div className="text-[#0B996F] font-semibold">Utilidad: ${(netPrice - formData.baseCost).toFixed(2)}</div>
                </div>
              </div>

              {/* Grid 2x2 Costo / Margen / IVA / Modalidad */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Costo Base ($)</UiLabel>
                  <UiInput
                    type="number"
                    name="baseCost"
                    min="0"
                    step="0.01"
                    required
                    value={formData.baseCost}
                    onChange={handleInputChange}
                    iconPrefix={<DollarSign size={13} className="text-[var(--gray-10)]" />}
                    size="2"
                    className="w-full font-mono text-xs"
                  />
                </div>

                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Margen (%)</UiLabel>
                  <UiInput
                    type="number"
                    name="marginPercentage"
                    min="0"
                    step="1"
                    required
                    value={formData.marginPercentage}
                    onChange={handleInputChange}
                    iconPrefix={<Percent size={13} className="text-[var(--gray-10)]" />}
                    size="2"
                    className="w-full font-mono text-xs"
                  />
                </div>

                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Tarifa IVA SRI</UiLabel>
                  <UiSelect
                    name="taxRate"
                    value={formData.taxRate}
                    onChange={handleInputChange}
                    size="2"
                    color="gray"
                    className="w-full cursor-pointer text-xs"
                  >
                    <option value={15}>IVA 15% (General)</option>
                    <option value={5}>IVA 5%</option>
                    <option value={0}>IVA 0% (Exento)</option>
                  </UiSelect>
                </div>

                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1">Modalidad de Precio</UiLabel>
                  <UiSelect 
                    name="tax_mode" 
                    value={formData.tax_mode} 
                    onChange={handleInputChange}
                    size="2"
                    color="gray"
                    className="w-full cursor-pointer text-xs"
                  >
                    <option value="EXCLUIDO">Precios sin IVA</option>
                    <option value="INCLUIDO">Precios con IVA</option>
                  </UiSelect>
                </div>
              </div>
            </div>

            {/* Tarjeta 5: Precios A / B / C compactos */}
            <div className="p-4 rounded-xl border border-[#E3E3E3] bg-white space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[#474747] uppercase tracking-wider">
                  Tarifas A / B / C
                </span>
                <span className="text-[10px] text-[#696969]">
                  {formData.tax_mode === 'INCLUIDO' ? 'Valores con IVA incluido' : 'Valores sin IVA'}
                </span>
              </div>

              <div className="space-y-2">
                {[
                  { tier: 'A', label: 'Precio A (Principal)' },
                  { tier: 'B', label: 'Precio B (Especial)' },
                  { tier: 'C', label: 'Precio C (Corporativo)' }
                ].map(({ tier, label }) => (
                  <div key={tier} className="flex items-center justify-between gap-3">
                    <UiLabel size="1" weight="bold" color="gray" className="shrink-0">
                      {label}
                    </UiLabel>
                    <div className="w-32">
                      <UiInput 
                        type="number" 
                        min="0" 
                        step="0.01" 
                        name={`price${tier}SinImpuesto`} 
                        value={formData[`price${tier}SinImpuesto` as keyof typeof formData] || ''} 
                        onChange={handleInputChange} 
                        iconPrefix={<DollarSign size={12} className="text-[var(--gray-10)]" />}
                        size="2"
                        placeholder="0.00"
                        className="w-full font-mono text-xs" 
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <UiBox className="pt-3 flex items-center justify-end gap-2.5 border-t border-[var(--gray-a4)]">
          <UiButton
            type="button"
            onClick={onClose}
            disabled={loading}
            variant="soft"
            color="gray"
            size="2"
          >
            Cancelar
          </UiButton>
          <UiButton
            type="submit"
            disabled={loading}
            variant="solid"
            color="blue"
            size="2"
            className="flex items-center gap-2 cursor-pointer"
          >
            {loading ? (
              <>
                <UiBox className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                Guardando servicio...
              </>
            ) : (
              <>
                <Save size={14} />
                {serviceToEdit?.id ? 'Guardar Cambios' : 'Registrar Servicio'}
              </>
            )}
          </UiButton>
        </UiBox>
      </form>
    </UiBox>
  );

  if (isInline) {
    return formJSX;
  }

  return createThemedPortal(
    <UiBox className="erp-dialog-overlay fixed inset-0 z-[300] flex items-center justify-center p-3 sm:p-6">
      {formJSX}
    </UiBox>
  );
}
