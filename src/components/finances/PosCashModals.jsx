import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  DollarSign,
  Loader2,
  Printer,
  ShieldAlert,
  Trash2,
  Wallet,
  X,
  AlertTriangle,
  ClipboardCheck,
} from 'lucide-react';
import { createThemedPortal as createPortal } from '../ui/themePortal';
import { UiBox, UiCard, UiHeading, UiLabel, UiText } from '../ui/layout';
import { UiButton, UiInput, UiSelect, UiTextarea } from '../ui/controls';
import {
  CASH_MOVEMENT_CATEGORIES,
  USD_DENOMINATIONS,
  computeCashRegisterArqueo,
  computeDenominationTotal,
  normalizeCashMovement,
} from '../../utils/posCashHelpers';

const fmtMoney = (n) => `$${Number(n || 0).toFixed(2)}`;
const fmtTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
};

/**
 * Pantalla de Apertura de Caja POS.
 * Incluye siempre botón de salida ("Volver al ERP") para evitar bloquear la navegación del sistema.
 */
export function PosOpeningScreen({
  openingForm,
  setOpeningForm,
  warehouses = [],
  emissionPoints = [],
  isOpening = false,
  openingError = '',
  onSubmit,
  onExit,
}) {
  const branchOptions = useMemo(() => {
    const names = (warehouses || [])
      .map((w) => (typeof w === 'string' ? w : w?.name || w?.label || ''))
      .map((s) => s.trim())
      .filter(Boolean);
    const unique = Array.from(new Set(names));
    if (openingForm.branch && !unique.includes(openingForm.branch)) {
      unique.unshift(openingForm.branch);
    }
    return unique.length > 0 ? unique : ['Matriz Principal'];
  }, [warehouses, openingForm.branch]);

  return createPortal(
    <UiBox
      style={{ backgroundColor: 'var(--color-panel-solid)', color: 'var(--gray-11)' }}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center p-4 overflow-y-auto"
    >
      {/* Barra superior con salida garantizada al ERP */}
      <div className="fixed top-4 left-4 right-4 flex items-center justify-between pointer-events-none z-10">
        <button
          type="button"
          onClick={onExit}
          className="pointer-events-auto inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#E3E3E3] bg-white hover:bg-[#F7F9F8] text-[#111827] text-xs font-semibold cursor-pointer transition-colors"
        >
          <ArrowLeft size={15} />
          Volver al ERP
        </button>
      </div>

      <UiCard
        style={{ backgroundColor: 'var(--color-panel-solid)', color: 'var(--gray-11)' }}
        className="w-full max-w-md p-6 sm:p-8 space-y-5 border border-[#E3E3E3] rounded-2xl my-auto"
      >
        <UiBox className="text-center space-y-2">
          <UiBox
            style={{
              borderRadius: 'var(--radius-3)',
              border: '1px solid #B3F4CB',
              backgroundColor: '#E8FEDF',
              color: '#004227',
            }}
            className="mx-auto w-13 h-13 flex items-center justify-center"
          >
            <DollarSign size={24} />
          </UiBox>
          <UiHeading as="h2" size="5" weight="bold" color="gray" highContrast>
            Apertura de Caja POS
          </UiHeading>
          <UiText as="p" size="2" color="gray">
            Ingresa el fondo inicial para habilitar la caja registradora y comenzar a vender.
          </UiText>
        </UiBox>

        {openingError && (
          <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs flex items-start gap-2">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            <span>{openingError}</span>
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          <UiBox>
            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5 ml-0.5">
              Responsable / Cajero *
            </UiLabel>
            <UiInput
              type="text"
              required
              value={openingForm.responsible}
              onChange={(e) => setOpeningForm({ ...openingForm, responsible: e.target.value })}
              size="2"
              className="w-full"
              placeholder="Nombre del cajero"
            />
          </UiBox>

          {emissionPoints.length > 0 && (
            <UiBox>
              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5 ml-0.5">
                Establecimiento / Punto de Emisión SRI *
              </UiLabel>
              <UiSelect
                value={`${openingForm.estab || emissionPoints[0].estab}-${openingForm.ptoEmi || emissionPoints[0].ptoEmi}`}
                onChange={(e) => {
                  const [est, pto] = String(e.target.value || '').split('-');
                  const matched = emissionPoints.find((ep) => ep.estab === est && ep.ptoEmi === pto);
                  setOpeningForm({
                    ...openingForm,
                    estab: est || '001',
                    ptoEmi: pto || '001',
                    emissionLabel: matched ? `${matched.estab}-${matched.ptoEmi} • ${matched.nombreComercial || matched.branchName}` : `${est}-${pto}`,
                  });
                }}
                size="2"
                className="w-full cursor-pointer"
              >
                {emissionPoints.map((ep) => (
                  <option key={ep.id} value={`${ep.estab}-${ep.ptoEmi}`}>
                    {ep.estab}-{ep.ptoEmi} • {ep.nombreComercial || ep.branchName} ({ep.label})
                  </option>
                ))}
              </UiSelect>
            </UiBox>
          )}

          <UiBox className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <UiBox>
              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5 ml-0.5">
                Sucursal / Bodega *
              </UiLabel>
              <UiSelect
                value={openingForm.branch}
                onChange={(e) => setOpeningForm({ ...openingForm, branch: e.target.value })}
                size="2"
                className="w-full cursor-pointer"
              >
                {branchOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </UiSelect>
            </UiBox>

            <UiBox>
              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5 ml-0.5">
                Turno
              </UiLabel>
              <UiSelect
                value={openingForm.shift}
                onChange={(e) => setOpeningForm({ ...openingForm, shift: e.target.value })}
                size="2"
                className="w-full cursor-pointer"
              >
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
                <option value="Noche">Noche</option>
                <option value="Jornada Completa">Jornada Completa</option>
              </UiSelect>
            </UiBox>
          </UiBox>

          <UiBox>
            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5 ml-0.5">
              Fondo Inicial en Efectivo ($ USD) *
            </UiLabel>
            <UiInput
              type="number"
              required
              min="0"
              step="0.01"
              value={openingForm.initialAmount}
              onChange={(e) => setOpeningForm({ ...openingForm, initialAmount: e.target.value })}
              size="2"
              className="w-full font-mono font-semibold"
              placeholder="0.00"
            />
          </UiBox>

          <UiBox>
            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1.5 ml-0.5">
              Observaciones de Entrada
            </UiLabel>
            <UiTextarea
              value={openingForm.notes}
              onChange={(e) => setOpeningForm({ ...openingForm, notes: e.target.value })}
              size="2"
              className="w-full resize-none"
              rows={2}
              placeholder="Sin novedades..."
            />
          </UiBox>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <UiButton
              type="button"
              variant="surface"
              color="gray"
              onClick={onExit}
              disabled={isOpening}
              className="sm:w-auto w-full cursor-pointer"
            >
              Cancelar
            </UiButton>
            <UiButton
              type="submit"
              variant="solid"
              color="green"
              disabled={isOpening}
              className="flex-1 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isOpening ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Abriendo Caja...
                </>
              ) : (
                'Abrir Caja y Activar POS'
              )}
            </UiButton>
          </div>
        </form>
      </UiCard>
    </UiBox>,
    document.body
  );
}

/**
 * Modal de Entradas y Salidas de Efectivo en Caja (Caja Chica / Retiros / Aportes de Cambio).
 */
export function PosCashMovementsModal({
  isOpen,
  onClose,
  activeSession,
  arqueo,
  movements = [],
  onAddMovement,
  onVoidMovement,
}) {
  const [type, setType] = useState('ingreso');
  const [category, setCategory] = useState(CASH_MOVEMENT_CATEGORIES.ingreso[0]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen || !activeSession) return null;

  const activeMovements = (movements || [])
    .map(normalizeCashMovement)
    .filter((m) => m.status !== 'anulado')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const numericAmount = Number(amount) || 0;
  const exceedsCash = type === 'egreso' && numericAmount > (arqueo?.expectedTotals?.efectivo ?? 0) + 0.005;

  const handleSwitchType = (nextType) => {
    setType(nextType);
    setCategory(CASH_MOVEMENT_CATEGORIES[nextType][0]);
    setErrorMsg('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setErrorMsg('Ingresa un monto mayor a $0.00.');
      return;
    }
    if (!reason.trim()) {
      setErrorMsg('Describe el motivo del movimiento de efectivo.');
      return;
    }
    setSubmitting(true);
    try {
      await onAddMovement({
        type,
        category,
        amount: numericAmount,
        reason: reason.trim(),
        reference: reference.trim(),
      });
      setAmount('');
      setReason('');
      setReference('');
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo registrar el movimiento.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <UiBox
      style={{ backgroundColor: 'var(--black-a7)' }}
      className="fixed inset-0 z-[245] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
    >
      <UiCard
        style={{ backgroundColor: 'var(--color-panel-solid)', color: 'var(--gray-12)' }}
        className="w-full max-w-2xl max-h-[90dvh] overflow-hidden flex flex-col border border-[#E3E3E3] rounded-2xl p-0"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E3E3E3] flex items-center justify-between bg-[#F9FAFB]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#E8FEDF] text-[#004227] border border-[#B3F4CB] flex items-center justify-center">
              <Wallet size={18} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#111827]">Entradas y Salidas de Efectivo</h3>
              <p className="text-[11px] text-[#6B7280]">
                {activeSession.branch} • Cajero: {activeSession.responsible}
              </p>
            </div>
          </div>
          <UiButton iconOnly type="button" color="gray" onClick={onClose} className="cursor-pointer">
            <X size={16} />
          </UiButton>
        </div>

        {/* Resumen en vivo */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 px-5 py-3 border-b border-[#E3E3E3] bg-white text-xs">
          <div className="p-2 rounded-lg border border-[#E3E3E3]">
            <div className="text-[10px] text-[#6B7280] font-medium">Fondo Inicial</div>
            <div className="font-bold font-mono text-[#111827]">{fmtMoney(arqueo.initialAmount)}</div>
          </div>
          <div className="p-2 rounded-lg border border-[#E3E3E3]">
            <div className="text-[10px] text-[#6B7280] font-medium">+ Ventas Ef.</div>
            <div className="font-bold font-mono text-[#111827]">{fmtMoney(arqueo.salesByMethod.efectivo)}</div>
          </div>
          <div className="p-2 rounded-lg border border-[#B3F4CB] bg-[#F0FDF4]">
            <div className="text-[10px] text-[#004227] font-medium">+ Entradas</div>
            <div className="font-bold font-mono text-[#004227]">{fmtMoney(arqueo.cashMovements.entries)}</div>
          </div>
          <div className="p-2 rounded-lg border border-red-200 bg-red-50/70">
            <div className="text-[10px] text-red-700 font-medium">− Salidas</div>
            <div className="font-bold font-mono text-red-700">{fmtMoney(arqueo.cashMovements.withdrawals)}</div>
          </div>
          <div className="col-span-2 sm:col-span-1 p-2 rounded-lg border border-[#0B996F] bg-[#E8FEDF]">
            <div className="text-[10px] text-[#004227] font-bold">Efectivo Caja</div>
            <div className="font-bold font-mono text-[#004227] text-sm">
              {fmtMoney(arqueo.expectedTotals.efectivo)}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-5 custom-scrollbar">
          {/* Formulario de nuevo movimiento */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSwitchType('ingreso')}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                  type === 'ingreso'
                    ? 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]'
                    : 'bg-white border-[#E3E3E3] text-[#4B5563] hover:bg-[#F9FAFB]'
                }`}
              >
                <ArrowDownLeft size={15} />
                Entrada de Efectivo
              </button>
              <button
                type="button"
                onClick={() => handleSwitchType('egreso')}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                  type === 'egreso'
                    ? 'bg-red-50 border-red-500 text-red-700'
                    : 'bg-white border-[#E3E3E3] text-[#4B5563] hover:bg-[#F9FAFB]'
                }`}
              >
                <ArrowUpRight size={15} />
                Salida / Retiro
              </button>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs">
                {errorMsg}
              </div>
            )}

            <div>
              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                Concepto / Categoría
              </UiLabel>
              <UiSelect
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                size="2"
                className="w-full"
              >
                {CASH_MOVEMENT_CATEGORIES[type].map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </UiSelect>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                  Monto ($ USD) *
                </UiLabel>
                <UiInput
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  size="2"
                  className="w-full font-mono font-bold"
                />
              </div>
              <div>
                <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                  Referencia / Comprobante
                </UiLabel>
                <UiInput
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Ej: Recibo #012"
                  size="2"
                  className="w-full"
                />
              </div>
            </div>

            {exceedsCash && (
              <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-[11px] flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>
                  El retiro ({fmtMoney(numericAmount)}) supera el efectivo esperado actual en caja ({fmtMoney(arqueo.expectedTotals.efectivo)}).
                </span>
              </div>
            )}

            <div>
              <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
                Motivo / Detalle *
              </UiLabel>
              <UiTextarea
                required
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  type === 'ingreso'
                    ? 'Ej: Sueltos entregados por administración para vuelto'
                    : 'Ej: Pago de flete / retiro parcial entregado a gerencia'
                }
                size="2"
                className="w-full resize-none"
              />
            </div>

            <UiButton
              type="submit"
              variant="solid"
              color={type === 'ingreso' ? 'green' : 'red'}
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  Guardando...
                </>
              ) : type === 'ingreso' ? (
                <>
                  <ArrowDownLeft size={15} />
                  Registrar Entrada de Efectivo
                </>
              ) : (
                <>
                  <ArrowUpRight size={15} />
                  Registrar Salida de Efectivo
                </>
              )}
            </UiButton>
          </form>

          {/* Historial de movimientos de la sesión */}
          <div className="flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-[#111827]">
                Movimientos de esta sesión ({activeMovements.length})
              </span>
            </div>

            {activeMovements.length === 0 ? (
              <div className="flex-1 rounded-xl border border-dashed border-[#D1D5DB] flex flex-col items-center justify-center p-6 text-center text-xs text-[#6B7280]">
                <Wallet size={28} className="opacity-30 mb-2" />
                <p className="font-medium text-[#374151]">Sin movimientos registrados</p>
                <p className="text-[11px] mt-0.5">
                  Las entradas y salidas manuales se reflejan automáticamente en el arqueo y cierre.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1 custom-scrollbar">
                {activeMovements.map((mov) => {
                  const isIn = mov.type === 'ingreso';
                  return (
                    <div
                      key={mov.id}
                      className="p-2.5 rounded-xl border border-[#E3E3E3] bg-white flex items-start justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                              isIn ? 'bg-[#E8FEDF] text-[#004227]' : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {isIn ? 'ENTRADA' : 'SALIDA'}
                          </span>
                          <span className="text-[11px] font-semibold text-[#111827] truncate">
                            {mov.category}
                          </span>
                        </div>
                        <p className="text-xs text-[#374151] mt-1 break-words">{mov.reason}</p>
                        <div className="text-[10px] text-[#6B7280] mt-1 flex items-center gap-2 flex-wrap">
                          <span>{fmtTime(mov.createdAt)}</span>
                          <span>• {mov.createdBy}</span>
                          {mov.reference && <span>• Ref: {mov.reference}</span>}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span
                          className={`text-xs font-bold font-mono ${
                            isIn ? 'text-[#004227]' : 'text-red-700'
                          }`}
                        >
                          {isIn ? '+' : '-'}
                          {fmtMoney(mov.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onVoidMovement(mov)}
                          title="Anular movimiento"
                          className="text-[10px] text-[#6B7280] hover:text-red-600 inline-flex items-center gap-0.5 cursor-pointer bg-transparent border-none p-0"
                        >
                          <Trash2 size={12} />
                          Anular
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </UiCard>
    </UiBox>
  );
}

/**
 * Modal unificado de Arqueo Parcial y Cierre Definitivo de Caja.
 */
export function PosCashCloseModal({
  isOpen,
  onClose,
  activeSession,
  sessionTxs = [],
  cashMovements = [],
  closingForm,
  setClosingForm,
  denominations,
  setDenominations,
  isClosing = false,
  isSavingPartial = false,
  onSavePartialArqueo,
  onConfirmClose,
  onOpenMovements,
  onPrintReport,
}) {
  const [showDenomCalc, setShowDenomCalc] = useState(false);

  const arqueo = useMemo(
    () =>
      computeCashRegisterArqueo({
        session: activeSession,
        transactions: sessionTxs,
        movements: cashMovements,
        counted: closingForm,
      }),
    [activeSession, sessionTxs, cashMovements, closingForm]
  );

  if (!isOpen || !activeSession) return null;

  const denomTotal = computeDenominationTotal(denominations);

  const handleDenomChange = (key, val) => {
    const qty = Math.max(0, Math.floor(Number(val) || 0));
    const next = { ...denominations, [key]: qty };
    setDenominations(next);
    const total = computeDenominationTotal(next);
    setClosingForm((prev) => ({ ...prev, efectivoReal: total.toFixed(2) }));
  };

  const statusConfig =
    arqueo.status === 'cuadrado'
      ? {
          bg: 'bg-[#E8FEDF] border-[#0B996F] text-[#004227]',
          label: 'CAJA CUADRADA',
          icon: CheckCircle2,
        }
      : arqueo.status === 'sobrante'
        ? {
            bg: 'bg-amber-50 border-amber-400 text-amber-800',
            label: `SOBRANTE DE ${fmtMoney(Math.abs(arqueo.differences.total))}`,
            icon: AlertTriangle,
          }
        : {
            bg: 'bg-red-50 border-red-400 text-red-700',
            label: `FALTANTE DE ${fmtMoney(Math.abs(arqueo.differences.total))}`,
            icon: ShieldAlert,
          };

  const StatusIcon = statusConfig.icon;

  const rows = [
    {
      key: 'efectivo',
      field: 'efectivoReal',
      label: 'Efectivo en Caja',
      sub: `Fondo ${fmtMoney(arqueo.initialAmount)} + Ventas ${fmtMoney(arqueo.salesByMethod.efectivo)} + Entradas ${fmtMoney(arqueo.cashMovements.entries)} − Salidas ${fmtMoney(arqueo.cashMovements.withdrawals)}`,
      expected: arqueo.expectedTotals.efectivo,
      diff: arqueo.differences.efectivo,
    },
    {
      key: 'tarjeta',
      field: 'tarjetaReal',
      label: 'Tarjeta Débito / Crédito',
      sub: 'Vouchers físicos / datafast',
      expected: arqueo.expectedTotals.tarjeta,
      diff: arqueo.differences.tarjeta,
    },
    {
      key: 'transferencia',
      field: 'transferenciaReal',
      label: 'Transferencias Bancarias',
      sub: 'Comprobantes confirmados',
      expected: arqueo.expectedTotals.transferencia,
      diff: arqueo.differences.transferencia,
    },
    {
      key: 'cruce_cuentas',
      field: 'cruceReal',
      label: 'Crédito / Cruce de Cuentas',
      sub: 'Ventas a crédito o cruce autorizado',
      expected: arqueo.expectedTotals.cruce_cuentas,
      diff: arqueo.differences.cruce_cuentas,
    },
  ];

  return (
    <UiBox
      style={{ backgroundColor: 'var(--black-a7)' }}
      className="fixed inset-0 z-[240] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
    >
      <UiCard
        style={{ backgroundColor: 'var(--color-panel-solid)', color: 'var(--gray-12)' }}
        className="w-full max-w-2xl max-h-[92dvh] overflow-hidden flex flex-col border border-[#E3E3E3] rounded-2xl p-0"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E3E3E3] bg-[#F9FAFB] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-50 text-red-700 border border-red-200 flex items-center justify-center">
              <Calculator size={18} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#111827]">Arqueo y Cierre de Caja</h3>
              <p className="text-[11px] text-[#6B7280]">
                {activeSession.branch} • Turno {activeSession.shift || 'General'} • {activeSession.responsible} • {arqueo.validSalesCount} ventas válidas
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenMovements}
              className="px-2.5 py-1.5 rounded-lg border border-[#E3E3E3] bg-white hover:bg-[#F3F4F6] text-[11px] font-semibold text-[#111827] inline-flex items-center gap-1 cursor-pointer"
              title="Registrar entrada o salida de efectivo"
            >
              <Wallet size={13} />
              Movimientos
            </button>
            <button
              type="button"
              onClick={() => onPrintReport(arqueo)}
              className="px-2.5 py-1.5 rounded-lg border border-[#E3E3E3] bg-white hover:bg-[#F3F4F6] text-[11px] font-semibold text-[#111827] inline-flex items-center gap-1 cursor-pointer"
              title="Imprimir reporte de arqueo / cierre"
            >
              <Printer size={13} />
              Imprimir
            </button>
            <UiButton iconOnly type="button" onClick={onClose} color="gray" className="cursor-pointer">
              <X size={15} />
            </UiButton>
          </div>
        </div>

        <form onSubmit={onConfirmClose} className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
          {/* Resumen de flujo de efectivo */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl border border-[#E3E3E3] bg-white">
              <div className="text-[10px] text-[#6B7280] font-semibold uppercase">Fondo Inicial</div>
              <div className="text-sm font-bold font-mono text-[#111827] mt-0.5">
                {fmtMoney(arqueo.initialAmount)}
              </div>
            </div>
            <div className="p-2.5 rounded-xl border border-[#E3E3E3] bg-white">
              <div className="text-[10px] text-[#6B7280] font-semibold uppercase">Total Ventas</div>
              <div className="text-sm font-bold font-mono text-[#111827] mt-0.5">
                {fmtMoney(arqueo.salesTotal)}
              </div>
            </div>
            <div className="p-2.5 rounded-xl border border-[#B3F4CB] bg-[#F0FDF4]">
              <div className="text-[10px] text-[#004227] font-semibold uppercase">Entradas Efectivo</div>
              <div className="text-sm font-bold font-mono text-[#004227] mt-0.5">
                +{fmtMoney(arqueo.cashMovements.entries)}
              </div>
            </div>
            <div className="p-2.5 rounded-xl border border-red-200 bg-red-50/70">
              <div className="text-[10px] text-red-700 font-semibold uppercase">Salidas / Retiros</div>
              <div className="text-sm font-bold font-mono text-red-700 mt-0.5">
                -{fmtMoney(arqueo.cashMovements.withdrawals)}
              </div>
            </div>
          </div>

          {/* Contador opcional de billetes y monedas USD */}
          <div className="rounded-xl border border-[#E3E3E3] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowDenomCalc((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-[#F9FAFB] hover:bg-[#F3F4F6] flex items-center justify-between text-xs font-semibold text-[#111827] cursor-pointer border-none"
            >
              <span className="inline-flex items-center gap-2">
                <Coins size={15} className="text-[#0B996F]" />
                Conteo rápido de billetes y monedas (USD)
                {denomTotal > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#E8FEDF] text-[#004227] font-mono text-[11px]">
                    Contado: {fmtMoney(denomTotal)}
                  </span>
                )}
              </span>
              {showDenomCalc ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showDenomCalc && (
              <div className="p-3.5 bg-white border-t border-[#E3E3E3] space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {USD_DENOMINATIONS.map((d) => {
                    const qty = Number(denominations?.[d.key] || 0);
                    return (
                      <div
                        key={d.key}
                        className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E3E3E3] bg-[#FAFAFA]"
                      >
                        <span className="text-xs font-bold font-mono text-[#111827] min-w-[40px]">
                          {d.label}
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={qty || ''}
                          onChange={(e) => handleDenomChange(d.key, e.target.value)}
                          placeholder="0"
                          className="w-14 text-right text-xs font-mono font-semibold bg-white border border-[#D1D5DB] rounded-md px-1.5 py-1"
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-[#F3F4F6]">
                  <span className="text-[#6B7280]">
                    Al llenar cantidades, el total se aplica automáticamente a Efectivo Físico.
                  </span>
                  <button
                    type="button"
                    onClick={() => setDenominations({})}
                    className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer bg-transparent border-none"
                  >
                    Limpiar conteo
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Tabla Esperado vs Real vs Diferencia */}
          <div className="rounded-xl border border-[#E3E3E3] overflow-hidden bg-white">
            <div className="grid grid-cols-12 gap-2 px-3.5 py-2 bg-[#F9FAFB] border-b border-[#E3E3E3] text-[11px] font-bold text-[#4B5563]">
              <div className="col-span-5">Método de Pago</div>
              <div className="col-span-2 text-right">Esperado</div>
              <div className="col-span-3 text-right">Físico / Real</div>
              <div className="col-span-2 text-right">Diferencia</div>
            </div>

            <div className="divide-y divide-[#F3F4F6]">
              {rows.map((row) => (
                <div key={row.key} className="grid grid-cols-12 gap-2 px-3.5 py-2.5 items-center">
                  <div className="col-span-5 min-w-0">
                    <div className="text-xs font-bold text-[#111827]">{row.label}</div>
                    <div className="text-[10px] text-[#6B7280] leading-tight mt-0.5">{row.sub}</div>
                  </div>
                  <div className="col-span-2 text-right font-mono text-xs font-semibold text-[#374151]">
                    {fmtMoney(row.expected)}
                  </div>
                  <div className="col-span-3 flex justify-end">
                    <UiInput
                      type="number"
                      step="0.01"
                      value={closingForm[row.field]}
                      onChange={(e) =>
                        setClosingForm({ ...closingForm, [row.field]: e.target.value })
                      }
                      className="w-24 sm:w-28 text-right font-mono font-semibold"
                    />
                  </div>
                  <div
                    className={`col-span-2 text-right font-mono text-xs font-bold ${
                      Math.abs(row.diff) < 0.005
                        ? 'text-[#004227]'
                        : row.diff > 0
                          ? 'text-amber-700'
                          : 'text-red-600'
                    }`}
                  >
                    {row.diff > 0.004 ? '+' : ''}
                    {fmtMoney(row.diff)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Banner estado de cuadre */}
          <div className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-3 ${statusConfig.bg}`}>
            <div className="flex items-center gap-2 text-xs font-bold">
              <StatusIcon size={16} />
              <span>{statusConfig.label}</span>
            </div>
            <div className="text-xs font-mono font-bold">
              Esperado: {fmtMoney(arqueo.expectedGrandTotal)} • Contado:{' '}
              {fmtMoney(
                arqueo.realTotals.efectivo +
                  arqueo.realTotals.tarjeta +
                  arqueo.realTotals.transferencia +
                  arqueo.realTotals.cruce_cuentas
              )}
            </div>
          </div>

          {/* Observaciones */}
          <div>
            <UiLabel size="1" weight="bold" color="gray" highContrast className="block mb-1">
              Observaciones del Arqueo / Cierre
            </UiLabel>
            <UiTextarea
              rows={2}
              value={closingForm.notes}
              onChange={(e) => setClosingForm({ ...closingForm, notes: e.target.value })}
              className="w-full resize-none"
              placeholder="Anota novedades, justificación de sobrante/faltante o billetes retirados..."
            />
          </div>

          {/* Footer acciones */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E3E3E3]">
            <UiButton
              type="button"
              variant="surface"
              color="green"
              disabled={isSavingPartial || isClosing}
              onClick={() => onSavePartialArqueo(arqueo)}
              className="inline-flex items-center gap-1.5 cursor-pointer"
            >
              {isSavingPartial ? <Loader2 size={14} className="animate-spin" /> : <ClipboardCheck size={14} />}
              Guardar Arqueo Parcial
            </UiButton>

            <div className="flex items-center gap-2 ml-auto">
              <UiButton
                type="button"
                variant="surface"
                color="gray"
                disabled={isClosing}
                onClick={onClose}
                className="cursor-pointer"
              >
                Cancelar
              </UiButton>
              <UiButton
                type="submit"
                variant="solid"
                color="red"
                disabled={isClosing}
                className="inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isClosing ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Cerrando Caja...
                  </>
                ) : (
                  'Confirmar y Cerrar Caja'
                )}
              </UiButton>
            </div>
          </div>
        </form>
      </UiCard>
    </UiBox>
  );
}
