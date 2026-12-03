import { useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Package,
  Percent,
  Search,
  Sparkles,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { UiBox, UiLabel } from '../ui/layout';
import { UiButton, UiInput, UiSelect } from '../ui/controls';
import { getEcuadorDateString } from '../../services/sriService';
import { describeDiscountRule } from '../../services/discountCalcService';

const ALL_DAYS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'];
const WEEKDAYS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'];
const WEEKEND = ['SAB', 'DOM'];

const addDaysEcuador = (days) =>
  getEcuadorDateString(new Date(Date.now() + days * 24 * 60 * 60 * 1000));

function StepCard({ step, title, subtitle, action, children }) {
  return (
    <section className="rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <span className="w-7 h-7 rounded-lg bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
            {step}
          </span>
          <div>
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Pantalla completa inline para crear / editar Descuentos Maestros (sin pop-up).
 */
export function DiscountEditorScreen({
  editingDiscount,
  discountForm,
  setDiscountForm,
  templates,
  mechanicOptions,
  liveSimulation,
  simPrice,
  setSimPrice,
  simQty,
  setSimQty,
  simIva,
  setSimIva,
  isSaving,
  onSave,
  onCancel,
}) {
  const [showTemplates, setShowTemplates] = useState(!editingDiscount);

  return (
    <UiBox className="animate-in fade-in duration-200 space-y-5 pb-10">
      <form onSubmit={onSave} className="space-y-5">
        {/* Encabezado limpio estilo Brevo ERP */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="mt-1 w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
              title="Volver al listado"
            >
              <ArrowLeft size={16} />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  {editingDiscount ? 'Editar Descuento' : 'Nuevo Descuento'}
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] text-[11px] font-bold">
                  <Percent size={11} />
                  {discountForm.alcance === 'VENTA' ? 'Total Venta' : 'Por Producto'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Configura la regla paso a paso y valida el resultado exacto en el simulador en vivo.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <UiButton type="button" variant="surface" color="gray" onClick={onCancel}>
              Cancelar
            </UiButton>
            <UiButton
              type="submit"
              variant="primary"
              size="md"
              disabled={isSaving}
              className="inline-flex items-center gap-2 cursor-pointer"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={15} />}
              <span>{editingDiscount ? 'Guardar Cambios' : 'Guardar Descuento'}</span>
            </UiButton>
          </div>
        </div>

        {/* Plantillas rápidas ordenadas (colapsables para mantener limpieza visual) */}
        {!editingDiscount && (
          <div className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between bg-slate-50/70 hover:bg-slate-50 text-left cursor-pointer border-none"
            >
              <span className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <Zap size={14} className="text-[#0B996F]" />
                Plantillas rápidas por tipo de negocio
                <span className="text-[11px] font-normal text-slate-500 hidden sm:inline">
                  — elige una receta y personalízala abajo
                </span>
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                {showTemplates ? 'Ocultar' : 'Ver plantillas'}
                {showTemplates ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </span>
            </button>

            {showTemplates && (
              <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 border-t border-slate-100">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      const built = tpl.build();
                      setDiscountForm((prev) => ({ ...prev, ...built }));
                      setSimQty(Math.max(2, Number(built.lleva_cantidad || built.cantidad_volumen || 2)));
                    }}
                    className="p-3 rounded-xl border border-slate-200 bg-white hover:border-[#0B996F] hover:bg-[#E8FEDF]/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-all"
                  >
                    <span className="text-xs font-semibold text-slate-800 leading-snug">
                      {tpl.label}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-[#E8FEDF] text-[#004227] text-[10px] font-mono font-bold shrink-0">
                      {tpl.badge}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Workspace principal 2 columnas respirables */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* COLUMNA IZQUIERDA (8 cols): 3 tarjetas numeradas */}
          <div className="xl:col-span-8 space-y-5">
            {/* PASO 1: Identidad y Mecánica */}
            <StepCard
              step="1"
              title="Identidad y tipo de combinación"
              subtitle="Elige el nombre visible para caja y cómo se dispara el descuento."
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    Nombre del Descuento *
                  </UiLabel>
                  <UiInput
                    type="text"
                    required
                    placeholder="Ej: 3x2 en Camisetas, Happy Hour 20%, Clientes VIP..."
                    value={discountForm.nombre}
                    onChange={(e) => setDiscountForm((prev) => ({ ...prev, nombre: e.target.value }))}
                    color="gray"
                    className="w-full"
                  />
                </div>
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    ¿Dónde aplica?
                  </UiLabel>
                  <UiSelect
                    value={discountForm.alcance}
                    onChange={(e) => {
                      const nextAlcance = e.target.value;
                      setDiscountForm((prev) => ({
                        ...prev,
                        alcance: nextAlcance,
                        metodo:
                          nextAlcance === 'VENTA' && !['SIEMPRE', 'A_PARTIR_DE'].includes(prev.metodo)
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

              <div className="space-y-2.5">
                <UiLabel size="1" weight="bold" color="gray" highContrast className="block">
                  Mecánica de aplicación
                </UiLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {mechanicOptions
                    .filter((m) =>
                      discountForm.alcance === 'VENTA' ? ['SIEMPRE', 'A_PARTIR_DE'].includes(m.id) : true
                    )
                    .map((opt) => {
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
                                opt.id === 'SEGUNDA_UNIDAD' ||
                                opt.id === 'A_PARTIR_DE' ||
                                opt.id === 'POR_CADA' ||
                                opt.id === 'PRECIO_ESPECIAL'
                                  ? Math.max(2, Number(prev.cantidad_volumen) || 2)
                                  : 1,
                              tipo_valor: opt.id === 'PRECIO_ESPECIAL' ? 'MONTO_FIJO' : prev.tipo_valor,
                            }))
                          }
                          className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all ${
                            active
                              ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                              : 'bg-slate-50/50 border-slate-200 text-slate-700 hover:bg-white hover:border-[#0B996F]'
                          }`}
                        >
                          <div className="text-xs font-bold">{opt.title}</div>
                          <div className="text-[11px] opacity-75 mt-1 leading-snug">{opt.hint}</div>
                        </button>
                      );
                    })}
                </div>
              </div>
            </StepCard>

            {/* PASO 2: Beneficio y Controles de Margen */}
            <StepCard
              step="2"
              title="Beneficio y límites de control"
              subtitle="Define el porcentaje, monto o precio especial y opcionalmente fija un tope máximo."
            >
              {discountForm.metodo === 'NXM' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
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
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {discountForm.metodo !== 'PRECIO_ESPECIAL' && (
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                        Tipo de beneficio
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
                    <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                      {discountForm.metodo === 'PRECIO_ESPECIAL'
                        ? 'Precio especial ($ c/u) *'
                        : discountForm.tipo_valor === 'PORCENTAJE'
                          ? 'Porcentaje (%) *'
                          : discountForm.tipo_valor === 'SIN_IVA'
                            ? 'Valor (Automático)'
                            : 'Monto fijo ($) *'}
                    </UiLabel>
                    <UiInput
                      type="number"
                      min="0"
                      step="0.01"
                      required={discountForm.tipo_valor !== 'SIN_IVA'}
                      disabled={discountForm.tipo_valor === 'SIN_IVA'}
                      value={discountForm.tipo_valor === 'SIN_IVA' ? '0' : (discountForm.valor ?? '')}
                      onChange={(e) =>
                        setDiscountForm((prev) => ({ ...prev, valor: parseFloat(e.target.value) || 0 }))
                      }
                      className="w-full font-mono font-bold"
                    />
                  </div>

                  {discountForm.metodo !== 'SIEMPRE' && (
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                        {discountForm.metodo === 'POR_CADA'
                          ? 'Cada cuántas unidades *'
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" className="block mb-1.5">
                    Tope máximo de descuento ($ opcional)
                  </UiLabel>
                  <UiInput
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0 = Sin tope"
                    value={discountForm.tope_descuento || ''}
                    onChange={(e) =>
                      setDiscountForm((prev) => ({ ...prev, tope_descuento: parseFloat(e.target.value) || 0 }))
                    }
                    className="w-full font-mono"
                  />
                </div>

                {discountForm.alcance === 'VENTA' ? (
                  <div>
                    <UiLabel size="1" weight="bold" color="gray" className="block mb-1.5">
                      Compra mínima requerida ($ opcional)
                    </UiLabel>
                    <UiInput
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0 = Sin mínimo"
                      value={discountForm.monto_minimo || ''}
                      onChange={(e) =>
                        setDiscountForm((prev) => ({ ...prev, monto_minimo: parseFloat(e.target.value) || 0 }))
                      }
                      className="w-full font-mono"
                    />
                  </div>
                ) : (
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(discountForm.requiere_autorizacion)}
                        onChange={(e) =>
                          setDiscountForm((prev) => ({ ...prev, requiere_autorizacion: e.target.checked }))
                        }
                        className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                      />
                      <span>Requiere PIN de supervisor para aplicar en caja</span>
                    </label>
                  </div>
                )}
              </div>

              {discountForm.alcance === 'VENTA' && (
                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(discountForm.requiere_autorizacion)}
                    onChange={(e) =>
                      setDiscountForm((prev) => ({ ...prev, requiere_autorizacion: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                  />
                  <span>Requiere PIN de supervisor para aplicar en caja</span>
                </label>
              )}
            </StepCard>

            {/* PASO 3: Vigencia, Días y Franja Horaria */}
            <StepCard
              step="3"
              title="Vigencia, días y franja horaria"
              subtitle="Programa campañas por fechas, días específicos de la semana o Happy Hour."
              action={
                <div className="flex items-center gap-1.5">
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
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:border-[#0B996F] hover:bg-[#E8FEDF]/50 text-[11px] font-semibold text-slate-700 cursor-pointer transition-colors"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              }
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    Fecha Inicio *
                  </UiLabel>
                  <UiInput
                    type="date"
                    required
                    value={discountForm.fecha_inicio}
                    onChange={(e) => setDiscountForm((prev) => ({ ...prev, fecha_inicio: e.target.value }))}
                    className="w-full"
                  />
                </div>
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    Fecha Fin *
                  </UiLabel>
                  <UiInput
                    type="date"
                    required
                    value={discountForm.fecha_fin}
                    onChange={(e) => setDiscountForm((prev) => ({ ...prev, fecha_fin: e.target.value }))}
                    className="w-full"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={discountForm.activo_24h ?? true}
                    onChange={(e) => setDiscountForm((prev) => ({ ...prev, activo_24h: e.target.checked }))}
                    className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                  />
                  <span>Activo las 24 horas (desmarca para configurar Happy Hour / horario específico)</span>
                </label>

                {!(discountForm.activo_24h ?? true) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" className="block mb-1.5">Hora Inicio</UiLabel>
                      <UiInput
                        type="time"
                        required
                        value={discountForm.hora_inicio || '08:00'}
                        onChange={(e) => setDiscountForm((prev) => ({ ...prev, hora_inicio: e.target.value }))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" className="block mb-1.5">Hora Fin</UiLabel>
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
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <UiLabel size="1" weight="bold" color="gray" highContrast>Días activos de la semana</UiLabel>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setDiscountForm((prev) => ({ ...prev, dias_semana: [...ALL_DAYS] }))}
                      className="text-[#0B996F] font-semibold hover:underline bg-transparent border-none cursor-pointer"
                    >
                      Todos
                    </button>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => setDiscountForm((prev) => ({ ...prev, dias_semana: [...WEEKDAYS] }))}
                      className="text-[#0B996F] font-semibold hover:underline bg-transparent border-none cursor-pointer"
                    >
                      Lun–Vie
                    </button>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => setDiscountForm((prev) => ({ ...prev, dias_semana: [...WEEKEND] }))}
                      className="text-[#0B996F] font-semibold hover:underline bg-transparent border-none cursor-pointer"
                    >
                      Fin de semana
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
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
                        className={`min-w-[52px] py-2 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                            : 'bg-white border-slate-200 text-slate-500 hover:border-[#0B996F]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
            </StepCard>
          </div>

          {/* COLUMNA DERECHA (4 cols sticky): Resumen claro + Simulador en vivo */}
          <div className="xl:col-span-4 space-y-5 xl:sticky xl:top-4">
            {/* Resumen */}
            <div className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden">
              <div className="px-5 py-3.5 bg-[#E8FEDF] border-b border-[#B3F4CB] flex items-center gap-2 text-xs font-bold text-[#004227]">
                <Sparkles size={14} />
                <span>Resumen de la Regla</span>
              </div>
              <div className="p-5 space-y-3">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {discountForm.nombre.trim() || 'Descuento sin nombre'}
                  </div>
                  <p className="text-xs text-[#004227] font-medium mt-1 leading-relaxed">
                    {describeDiscountRule(discountForm)}
                  </p>
                </div>
                <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Alcance:</span>
                    <strong className="text-slate-900">
                      {discountForm.alcance === 'VENTA' ? 'Total de la Venta' : 'Por Producto'}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Vigencia:</span>
                    <strong className="text-slate-900 font-mono text-[11px]">
                      {discountForm.fecha_inicio} → {discountForm.fecha_fin}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Horario:</span>
                    <strong className="text-slate-900">
                      {discountForm.activo_24h === false
                        ? `${discountForm.hora_inicio} a ${discountForm.hora_fin}`
                        : '24 horas'}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Control:</span>
                    <strong className="text-slate-900">
                      {discountForm.requiere_autorizacion ? 'PIN Supervisor' : 'Aplicación libre'}
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Simulador en vivo */}
            <div className="rounded-2xl bg-white border border-slate-200/90 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <Calculator size={15} className="text-[#0B996F]" />
                  Simulador en Vivo
                </span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  Motor POS / SRI
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Precio ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={simPrice}
                    onChange={(e) => setSimPrice(parseFloat(e.target.value) || 0)}
                    className="w-full h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Cantidad</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={simQty}
                    onChange={(e) => setSimQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">IVA</label>
                  <select
                    value={simIva}
                    onChange={(e) => setSimIva(Number(e.target.value))}
                    className="w-full h-9 px-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900"
                  >
                    <option value={15}>15%</option>
                    <option value={0}>0%</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-slate-500">Probar:</span>
                {[1, 2, 3, 4, 6, 10].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setSimQty(q)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                      simQty === q
                        ? 'bg-[#1B1B1B] text-white border-[#1B1B1B]'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-[#0B996F]'
                    }`}
                  >
                    {q} u.
                  </button>
                ))}
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                <div className="flex justify-between text-slate-500">
                  <span>Precio normal ({simQty} u.)</span>
                  <span className="font-mono line-through">${liveSimulation.normalTotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-[#004227] font-bold">
                  <span>Ahorro cliente</span>
                  <span className="font-mono">
                    -${liveSimulation.savings.toFixed(2)} ({liveSimulation.savingsPct}%)
                  </span>
                </div>
                <div className="flex justify-between items-baseline pt-2.5 border-t border-slate-200">
                  <span className="font-bold text-slate-900">Total a pagar</span>
                  <span className="text-2xl font-extrabold font-mono text-[#004227]">
                    ${liveSimulation.finalTotal.toFixed(2)}
                  </span>
                </div>
                {liveSimulation.savings === 0 && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mt-2 leading-snug">
                    Con {simQty} u. (${(simQty * simPrice).toFixed(2)} base) aún no se alcanza el umbral mínimo de esta regla.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </form>
    </UiBox>
  );
}

/**
 * Pantalla completa inline para crear / editar Reglas de Promoción (sin pop-up).
 */
export function PromoEditorScreen({
  editingPromo,
  promoForm,
  setPromoForm,
  discounts,
  products,
  categories,
  brands,
  promoProductQuery,
  setPromoProductQuery,
  promoProductSuggestions,
  renderPromoScopeLabel,
  isSaving,
  onSave,
  onCancel,
}) {
  const selectedLinkedDiscount = discounts.find((d) => d.id === promoForm.id_descuento) || null;
  const scopePreview = renderPromoScopeLabel(promoForm);

  return (
    <UiBox className="animate-in fade-in duration-200 space-y-5 pb-10">
      <form onSubmit={onSave} className="space-y-5">
        {/* Header limpio */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="mt-1 w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
              title="Volver al listado"
            >
              <ArrowLeft size={16} />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  {editingPromo ? 'Editar Regla de Promoción' : 'Nueva Regla de Promoción'}
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] text-[11px] font-bold">
                  <Tag size={11} />
                  Campaña
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Conecta un descuento maestro con productos, categorías, marcas o todo tu catálogo en fechas y horarios definidos.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <UiButton type="button" variant="surface" color="gray" onClick={onCancel}>
              Cancelar
            </UiButton>
            <UiButton
              type="submit"
              variant="primary"
              size="md"
              disabled={isSaving}
              className="inline-flex items-center gap-2 cursor-pointer"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={15} />}
              <span>{editingPromo ? 'Guardar Cambios' : 'Guardar Promoción'}</span>
            </UiButton>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Izquierda (8 cols) */}
          <div className="xl:col-span-8 space-y-5">
            {/* PASO 1 */}
            <StepCard
              step="1"
              title="Campaña y descuento asociado"
              subtitle="Nombra la promoción y elige el descuento maestro que otorgará el beneficio."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    Nombre de la Promoción *
                  </UiLabel>
                  <UiInput
                    type="text"
                    required
                    placeholder="Ej: Jueves de Calzado, Black Friday Tecnología..."
                    value={promoForm.nombre}
                    onChange={(e) => setPromoForm((prev) => ({ ...prev, nombre: e.target.value }))}
                    color="gray"
                    className="w-full"
                  />
                </div>
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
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
              </div>

              {selectedLinkedDiscount && (
                <div className="px-3.5 py-2.5 rounded-xl bg-[#E8FEDF]/60 border border-[#B3F4CB] text-xs text-[#004227]">
                  <strong>Regla del descuento seleccionado:</strong> {describeDiscountRule(selectedLinkedDiscount)}
                </div>
              )}
            </StepCard>

            {/* PASO 2 */}
            <StepCard
              step="2"
              title="Alcance y condición de activación"
              subtitle="Elige qué productos, categorías o marcas participan y si requiere mínimo de compra."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    ¿Dónde aplica esta promoción? *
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

                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    Condición adicional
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
              </div>

              {promoForm.condicion !== 'NINGUNA' && (
                <div className="max-w-xs">
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
                    {promoForm.condicion === 'MONTO_MINIMO' ? 'Monto mínimo ($) *' : 'Cantidad mínima de ítems *'}
                  </UiLabel>
                  <UiInput
                    type="number"
                    required
                    min="1"
                    step={promoForm.condicion === 'MONTO_MINIMO' ? '0.01' : '1'}
                    value={promoForm.valor_condicion || ''}
                    onChange={(e) =>
                      setPromoForm((prev) => ({ ...prev, valor_condicion: parseFloat(e.target.value) || 0 }))
                    }
                    className="w-full font-mono font-bold"
                  />
                </div>
              )}

              {/* Buscador predictivo de 1 o varios productos */}
              {(promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO' ||
                promoForm.alcance_aplicacion === 'PRODUCTOS_MULTIPLES') && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/90 space-y-3">
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block">
                    {promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO'
                      ? 'Buscar y seleccionar el producto *'
                      : 'Buscar y agregar productos participantes *'}
                  </UiLabel>

                  {promoForm.alcance_aplicacion === 'PRODUCTO_ESPECIFICO' && promoForm.target_id && (() => {
                    const sel = products.find((p) => p.id === promoForm.target_id);
                    return sel ? (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-xs text-[#004227]">
                        <span className="font-bold truncate flex items-center gap-1.5">
                          <Package size={14} /> {sel.name} ({sel.sku || 'SIN SKU'})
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
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#E8FEDF] border border-[#B3F4CB] text-xs font-bold text-[#004227]"
                          >
                            <span className="truncate max-w-[180px]">{p?.name || pid}</span>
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
                              <X size={13} />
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
                    iconPrefix={<Search size={14} className="text-slate-400" />}
                    size="2"
                  />

                  <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 custom-scrollbar">
                    {promoProductSuggestions.length === 0 ? (
                      <div className="py-4 text-center text-xs text-slate-500">Sin coincidencias</div>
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
                            className={`w-full text-left px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 cursor-pointer border-none transition-colors ${
                              alreadySelected ? 'bg-[#E8FEDF]/70 text-[#004227]' : 'bg-white hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            <span className="truncate font-semibold">{p.name}</span>
                            <span className="text-[11px] font-mono text-slate-500 shrink-0">
                              {p.sku} · ${Number(p.price || 0).toFixed(2)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {(promoForm.alcance_aplicacion === 'CATEGORIA' || promoForm.alcance_aplicacion === 'MARCA') && (
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">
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
            </StepCard>

            {/* PASO 3 */}
            <StepCard
              step="3"
              title="Vigencia, días y franja horaria"
              subtitle="Define cuándo estará disponible automáticamente en POS y Ventas."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Fecha Inicio *</UiLabel>
                  <UiInput
                    type="date"
                    required
                    value={promoForm.fecha_inicio}
                    onChange={(e) => setPromoForm((prev) => ({ ...prev, fecha_inicio: e.target.value }))}
                    className="w-full"
                  />
                </div>
                <div>
                  <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5">Fecha Fin *</UiLabel>
                  <UiInput
                    type="date"
                    required
                    value={promoForm.fecha_fin}
                    onChange={(e) => setPromoForm((prev) => ({ ...prev, fecha_fin: e.target.value }))}
                    className="w-full"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={promoForm.activo_24h ?? true}
                    onChange={(e) => setPromoForm((prev) => ({ ...prev, activo_24h: e.target.checked }))}
                    className="w-4 h-4 accent-[#0B996F] cursor-pointer"
                  />
                  <span>Válida las 24 horas (desmarca para horario específico)</span>
                </label>

                {!(promoForm.activo_24h ?? true) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" className="block mb-1.5">Hora Inicio</UiLabel>
                      <UiInput
                        type="time"
                        required
                        value={promoForm.hora_inicio || '08:00'}
                        onChange={(e) => setPromoForm((prev) => ({ ...prev, hora_inicio: e.target.value }))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <UiLabel size="1" weight="bold" color="gray" className="block mb-1.5">Hora Fin</UiLabel>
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
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <UiLabel size="1" weight="bold" color="gray" highContrast>Días válidos de la semana</UiLabel>
                <div className="flex flex-wrap gap-2">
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
                        className={`min-w-[52px] py-2 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                            : 'bg-white border-slate-200 text-slate-500 hover:border-[#0B996F]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
            </StepCard>
          </div>

          {/* Derecha (4 cols sticky): Resumen de la campaña */}
          <div className="xl:col-span-4 xl:sticky xl:top-4">
            <div className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden">
              <div className="px-5 py-3.5 bg-[#E8FEDF] border-b border-[#B3F4CB] flex items-center gap-2 text-xs font-bold text-[#004227]">
                <Calendar size={14} />
                <span>Resumen de la Campaña</span>
              </div>
              <div className="p-5 space-y-3 text-xs">
                <div className="text-sm font-bold text-slate-900">
                  {promoForm.nombre.trim() || 'Promoción sin nombre'}
                </div>
                <div className="space-y-2 pt-2 border-t border-slate-100 text-slate-600">
                  <div>
                    <span className="block text-[11px] text-slate-400">Beneficio aplicado</span>
                    <strong className="text-[#004227]">
                      {selectedLinkedDiscount
                        ? `${selectedLinkedDiscount.nombre} — ${describeDiscountRule(selectedLinkedDiscount)}`
                        : 'Selecciona un descuento maestro'}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Alcance</span>
                    <strong className="text-slate-900">
                      {scopePreview.tag} · {scopePreview.detail}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Condición</span>
                    <strong className="text-slate-900">
                      {promoForm.condicion === 'NINGUNA'
                        ? 'Sin mínimo'
                        : promoForm.condicion === 'MONTO_MINIMO'
                          ? `Compra mínima de $${Number(promoForm.valor_condicion || 0).toFixed(2)}`
                          : `Mínimo ${promoForm.valor_condicion || 0} unidades`}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Vigencia y horario</span>
                    <strong className="text-slate-900">
                      {promoForm.fecha_inicio} al {promoForm.fecha_fin}
                      {promoForm.activo_24h === false
                        ? ` (${promoForm.hora_inicio}–${promoForm.hora_fin})`
                        : ' (24 horas)'}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </form>
    </UiBox>
  );
}
