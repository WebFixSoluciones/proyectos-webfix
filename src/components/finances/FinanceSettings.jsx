import { mergeThemeProps } from '../ui/themeProps';
import { UiBox, UiCard, UiHeading, UiLabel, UiText } from '../ui/layout';
import { UiButton, UiInput, UiSelect } from '../ui/controls';
import { useState, useEffect, useMemo } from 'react';
import { Settings, Sparkles, Save, ExternalLink, ShieldCheck, Plus, Trash2, Lock, Building2, Star } from 'lucide-react';
import { doc, getDoc, setDoc } from '../../services/financeStore.js';
import confirmAction from '../../services/confirmDialog';
import {
  SRI_SEQUENCE_DOCS,
  buildSequenceScope,
  normalizeEstablishments,
  normalizeEmissionPoints,
  validateEmissionPointInput,
  validateSequentialChange
} from '../../modules/sri/domain/emissionPoints.js';

export default function FinanceSettings({ showToast, db, appId }) {
  const [loading, setLoading] = useState(true);
  const [newPoint, setNewPoint] = useState({ estab: '001', ptoEmi: '002', label: '', branchName: '' });
  const [selectedSeriesKey, setSelectedSeriesKey] = useState(''); // "001-001", "002-001", etc.
  const [seriesSequences, setSeriesSequences] = useState({});
  const [loadingSeriesSeq, setLoadingSeriesSeq] = useState(false);
  const [savingSeqKey, setSavingSeqKey] = useState('');
  const [sriConfig, setSriConfig] = useState({
    razonSocial: '',
    nombreComercial: '',
    ruc: '',
    direccionMatriz: '',
    ambiente: '1', // 1 = Pruebas, 2 = Producción
    establecimiento: '001',
    puntoEmision: '001',
    obligadoContabilidad: false,
    contribuyenteTipo: 'rimpe_popular',
    certificadoCargado: false,
    certificadoNombre: '',
    certificadoClave: '',
    certificadoVence: '',
    logoUrl: '',
    correoContacto: '',
    telefonoContacto: '',
    cotizacionFormatoActivo: 'basico',
    rucActivo: true,
    rucEstado: 'ACTIVO',
    rucRegimen: 'RIMPE Emprendedor',
    sucursales: [
      { codigo: '001', nombre: 'Casa Matriz', direccion: 'Av. Amazonas y Patria, Quito', activa: true, bodegas: ['Bodega Central'] }
    ],
    bodegas: ['Bodega Central'],
    agenteRetencion: false,
    agenteResolucion: '',
    contribuyenteEspecial: false,
    especialResolucion: '',
    secuencialFactura: 1,
    secuencialRetencion: 1,
    secuencialNotaCredito: 1,
    secuencialNotaDebito: 1,
    secuencialLiquidacion: 1,
    secuencialGuiaRemision: 1,
    secuencialNotaVenta: 1
  });

  const [geminiKey, setGeminiKey] = useState('');

  // Cargar configuraciones de Firestore
  useEffect(() => {
    async function loadSettings() {
      if (!appId) return;
      try {
        const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config');
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          const loadedConfig = docSnap.data();
          setSriConfig(prev => ({ ...prev, ...loadedConfig }));
        }

        let savedKey = localStorage.getItem('finances_gemini_api_key') || '';
        const infoRef = doc(db, 'artifacts', appId, 'public', 'data', 'meta', 'info');
        const infoSnap = await getDoc(infoRef);
        if (infoSnap.exists()) {
          const infoData = infoSnap.data();
          if (infoData.geminiApiKey && !savedKey) {
            savedKey = infoData.geminiApiKey;
            localStorage.setItem('finances_gemini_api_key', savedKey);
          }
        }
        setGeminiKey(savedKey);
      } catch (err) {
        console.error('Error al cargar configuraciones', err);
        showToast('Error al cargar configuraciones', 'error');
      } finally {
        setLoading(false);
      }
    }
    loadSettings();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, db]);

  const establishments = useMemo(() => normalizeEstablishments(sriConfig), [sriConfig]);
  const emissionPoints = useMemo(() => normalizeEmissionPoints(sriConfig), [sriConfig]);

  // Asegurar que siempre haya una serie seleccionada para editar sus secuenciales
  useEffect(() => {
    if (!emissionPoints.length) return;
    const exists = emissionPoints.some(ep => `${ep.estab}-${ep.ptoEmi}` === selectedSeriesKey);
    if (!exists) {
      const def = emissionPoints.find(ep => ep.isDefault) || emissionPoints[0];
      setSelectedSeriesKey(`${def.estab}-${def.ptoEmi}`);
    }
  }, [emissionPoints, selectedSeriesKey]);

  const activeSeriesPoint = useMemo(() => {
    return emissionPoints.find(ep => `${ep.estab}-${ep.ptoEmi}` === selectedSeriesKey)
      || emissionPoints.find(ep => ep.isDefault)
      || emissionPoints[0]
      || { estab: '001', ptoEmi: '001', label: 'Principal 001-001', branchName: 'Matriz', nombreComercial: sriConfig.nombreComercial || '', direccion: sriConfig.direccionMatriz || '' };
  }, [emissionPoints, selectedSeriesKey, sriConfig.nombreComercial, sriConfig.direccionMatriz]);

  // Cargar secuenciales reales desde Firestore `sri_sequences` para la serie seleccionada (estab-ptoEmi + ambiente)
  useEffect(() => {
    let cancelled = false;
    async function loadSeriesSequences() {
      if (!appId || !db || !activeSeriesPoint) return;
      const estab = activeSeriesPoint.estab || '001';
      const pto = activeSeriesPoint.ptoEmi || '001';
      const defaultEstab = String(sriConfig.establecimiento || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
      const defaultPto = String(sriConfig.puntoEmision || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
      const isDefaultSeries = estab === defaultEstab && pto === defaultPto;

      setLoadingSeriesSeq(true);
      try {
        const nextValues = {};
        await Promise.all(
          SRI_SEQUENCE_DOCS.map(async ({ key }) => {
            const legacyFloor = isDefaultSeries ? Math.max(1, Number(sriConfig[key] || 1)) : 1;
            if (!sriConfig.ruc) {
              nextValues[key] = legacyFloor;
              return;
            }
            const scope = buildSequenceScope({
              ruc: sriConfig.ruc,
              ambiente: sriConfig.ambiente,
              secKey: key,
              estab,
              ptoEmi: pto
            });
            const snap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'sri_sequences', scope));
            const remoteNext = snap.exists() ? Number(snap.data()?.next || 1) : 1;
            nextValues[key] = Math.max(legacyFloor, remoteNext);
          })
        );
        if (!cancelled) setSeriesSequences(nextValues);
      } catch (err) {
        console.error('Error cargando secuenciales por serie:', err);
      } finally {
        if (!cancelled) setLoadingSeriesSeq(false);
      }
    }
    loadSeriesSequences();
  }, [appId, db, activeSeriesPoint, sriConfig.ruc, sriConfig.ambiente, sriConfig.establecimiento, sriConfig.puntoEmision]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const pad3 = (v) => {
        const d = String(v || '').replace(/\D/g, '').padStart(3, '0').slice(-3);
        return d === '000' ? '' : d;
      };
      const cleanEstab = pad3(sriConfig.establecimiento);
      const cleanPto = pad3(sriConfig.puntoEmision);
      if (!cleanEstab || !cleanPto) {
        showToast('Establecimiento y Punto de Emisión deben ser 3 dígitos distintos de 000 (ej. 001-001).', 'error');
        return;
      }

      const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config');
      // Extraer solo campos de configuración general: NUNCA sobreescribir certificados .p12 ni secuenciales activos en vivo
      /* eslint-disable no-unused-vars */
      const {
        certificadoCargado,
        certificadoNombre,
        certificadoClave,
        certificadoVence,
        certificadoBase64,
        certificadoRuc,
        certificadoSujeto,
        secuencialFactura,
        secuencialNotaCredito,
        secuencialNotaDebito,
        secuencialRetencion,
        secuencialGuiaRemision,
        secuencialLiquidacion,
        secuencialNotaVenta,
        ...sriConfigRest
      } = sriConfig;
      /* eslint-enable no-unused-vars */

      const normalizedPoints = normalizeEmissionPoints({
        ...sriConfigRest,
        establecimiento: cleanEstab,
        puntoEmision: cleanPto
      }).map(ep => ({
        ...ep,
        isDefault: ep.estab === cleanEstab && ep.ptoEmi === cleanPto
      }));

      const sanitizedPayload = {
        ...sriConfigRest,
        establecimiento: cleanEstab,
        puntoEmision: cleanPto,
        puntosEmision: normalizedPoints
      };

      await setDoc(docRef, sanitizedPayload, { merge: true });
      setSriConfig(prev => ({ ...prev, establecimiento: cleanEstab, puntoEmision: cleanPto, puntosEmision: normalizedPoints }));

      const trimmedKey = geminiKey.trim();
      localStorage.setItem('finances_gemini_api_key', trimmedKey);
      if (trimmedKey) {
        const infoRef = doc(db, 'artifacts', appId, 'public', 'data', 'meta', 'info');
        await setDoc(infoRef, { geminiApiKey: trimmedKey }, { merge: true });
      }

      showToast('Configuraciones fiscales y de establecimientos guardadas (secuenciales protegidos)', 'success');
    } catch (err) {
      console.error(err);
      showToast('Error al guardar en la base de datos', 'error');
    }
  };

  const handleEnvironmentSwitch = async (targetEnv) => {
    if (sriConfig.ambiente === targetEnv) return;
    const msg = targetEnv === '2'
      ? '¿Cambiar al ambiente de PRODUCCIÓN SRI? Los comprobantes emitidos tendrán validez tributaria oficial ante el SRI.'
      : '¿Cambiar al ambiente de PRUEBAS SRI? Los comprobantes emitidos serán únicamente de prueba sin validez fiscal.';
    if (await confirmAction(msg)) {
      setSriConfig(prev => ({ ...prev, ambiente: targetEnv }));
    }
  };

  const handleSetDefaultEmissionPoint = async (ep) => {
    const nextList = emissionPoints.map(item => ({
      ...item,
      isDefault: item.estab === ep.estab && item.ptoEmi === ep.ptoEmi
    }));
    setSriConfig(prev => ({
      ...prev,
      establecimiento: ep.estab,
      puntoEmision: ep.ptoEmi,
      puntosEmision: nextList
    }));
    setSelectedSeriesKey(`${ep.estab}-${ep.ptoEmi}`);
    try {
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'),
        { establecimiento: ep.estab, puntoEmision: ep.ptoEmi, puntosEmision: nextList },
        { merge: true }
      );
      showToast(`Serie ${ep.estab}-${ep.ptoEmi} (${ep.nombreComercial || ep.branchName}) establecida como principal.`, 'success');
    } catch {
      showToast('No se pudo actualizar el punto de emisión principal.', 'error');
    }
  };

  const handleAddEmissionPoint = async () => {
    const estab = String(newPoint.estab || '').replace(/\D/g, '').padStart(3, '0').slice(-3);
    const ptoEmi = String(newPoint.ptoEmi || '').replace(/\D/g, '').padStart(3, '0').slice(-3);
    const check = validateEmissionPointInput({ estab, ptoEmi, existingPoints: emissionPoints });
    if (!check.valid) {
      showToast?.(check.message, 'error');
      return;
    }
    const matchedBranch = establishments.find(b => b.codigo === estab);
    const branchDisplay = newPoint.branchName.trim() || matchedBranch?.nombreComercial || matchedBranch?.nombre || (estab === '001' ? 'Matriz' : `Establecimiento ${estab}`);
    const created = {
      id: `ep_${estab}_${ptoEmi}_${Date.now()}`,
      estab,
      ptoEmi,
      label: newPoint.label.trim() || `Punto ${estab}-${ptoEmi}`,
      branchName: branchDisplay,
      nombreComercial: matchedBranch?.nombreComercial || matchedBranch?.nombre || branchDisplay,
      direccion: matchedBranch?.direccion || sriConfig.direccionMatriz || '',
      active: true,
      locked: false,
      isDefault: false
    };
    const nextList = [...emissionPoints, created];
    setSriConfig(prev => ({ ...prev, puntosEmision: nextList }));
    setSelectedSeriesKey(`${estab}-${ptoEmi}`);
    try {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'), { puntosEmision: nextList }, { merge: true });
      setNewPoint({ estab, ptoEmi: String(Number(ptoEmi) + 1).padStart(3, '0'), label: '', branchName: '' });
      showToast?.(`Punto de emisión ${estab}-${ptoEmi} (${branchDisplay}) registrado.`, 'success');
    } catch {
      showToast?.('No se pudo guardar el punto de emisión.', 'error');
    }
  };

  const handleRemoveEmissionPoint = async (epId) => {
    const target = emissionPoints.find(p => p.id === epId);
    if (!target || target.isDefault) return;
    const nextList = emissionPoints.filter(p => p.id !== epId);
    setSriConfig(prev => ({ ...prev, puntosEmision: nextList }));
    try {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'), { puntosEmision: nextList }, { merge: true });
      showToast?.(`Punto de emisión ${target.estab}-${target.ptoEmi} eliminado.`, 'success');
    } catch {
      showToast?.('Error al eliminar punto de emisión.', 'error');
    }
  };

  const handleUpdateSequentialSafe = async (secKey, label) => {
    setSavingSeqKey(secKey);
    try {
      const estab = activeSeriesPoint.estab || '001';
      const pto = activeSeriesPoint.ptoEmi || '001';
      const proposedNext = Number.parseInt(seriesSequences[secKey], 10);
      const defaultEstab = String(sriConfig.establecimiento || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
      const defaultPto = String(sriConfig.puntoEmision || '001').replace(/\D/g, '').padStart(3, '0').slice(-3);
      const isDefaultSeries = estab === defaultEstab && pto === defaultPto;

      const scope = buildSequenceScope({
        ruc: sriConfig.ruc,
        ambiente: sriConfig.ambiente,
        secKey,
        estab,
        ptoEmi: pto
      });
      const counterRef = doc(db, 'artifacts', appId, 'public', 'data', 'sri_sequences', scope);
      const counterSnap = await getDoc(counterRef);
      const currentFloor = Math.max(
        isDefaultSeries ? (Number(sriConfig[secKey] || 1) || 1) : 1,
        Number(counterSnap.exists() ? counterSnap.data()?.next : 1) || 1
      );

      const check = validateSequentialChange({ currentFloor, proposedNext });
      if (!check.valid) {
        showToast?.(check.message, 'error');
        return;
      }
      if (check.warning && !(await confirmAction(check.warning))) {
        return;
      }

      if (sriConfig.ruc) {
        await setDoc(counterRef, {
          next: proposedNext,
          estab,
          ptoEmi: pto,
          establishmentName: activeSeriesPoint.nombreComercial || activeSeriesPoint.branchName || '',
          ambiente: String(sriConfig.ambiente),
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
      if (isDefaultSeries) {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'finances_settings', 'config'), { [secKey]: proposedNext }, { merge: true });
        setSriConfig(prev => ({ ...prev, [secKey]: proposedNext }));
      }
      setSeriesSequences(prev => ({ ...prev, [secKey]: proposedNext }));
      showToast?.(`Secuencial de ${label} para serie ${estab}-${pto} actualizado a ${String(proposedNext).padStart(9, '0')}.`, 'success');
    } catch (err) {
      showToast?.(`No se pudo actualizar el secuencial: ${err.message}`, 'error');
    } finally {
      setSavingSeqKey('');
    }
  };

  if (loading) {
    return (
      <UiBox {...{ className: 'flex justify-center items-center h-64' }}>
        <UiBox {...{ style: { borderRadius: 'var(--radius-3)' }, className: 'animate-spin h-8 w-8' }}></UiBox>
      </UiBox>
    );
  }

  return (
    <form onSubmit={handleSave} {...{ className: 'space-y-6 animate-in slide-in-from-bottom-4 duration-500' }}>
      <UiBox {...{ className: 'grid grid-cols-1 md:grid-cols-3 gap-6' }}>

        {/* COLUMNA IZQUIERDA Y CENTRAL: AMBIENTES Y PUNTOS DE EMISIÓN POR ESTABLECIMIENTO */}
        <UiBox {...{ className: 'md:col-span-2 space-y-6' }}>

          {/* CONFIGURACIÓN AMBIENTE Y ESTABLECIMIENTOS */}
          <UiCard {...mergeThemeProps({ style: { backgroundColor: 'var(--color-panel-solid)' }, className: 'p-6 space-y-4' })}>
            <UiBox {...{ style: { borderBottom: '1px solid var(--gray-a6)' }, className: 'flex items-center gap-2 mb-2 pb-3' }}>
              <Sparkles size={18} {...{ style: { color: 'var(--blue-12)' } }} />
              <UiHeading as="h3" {...{ size: '3', weight: 'bold' }}>Entorno SRI y Emisión Multi-Establecimiento</UiHeading>
            </UiBox>

            <UiBox {...{ className: 'grid grid-cols-1 sm:grid-cols-2 gap-4' }}>
              <UiBox>
                <UiLabel>Ambiente de Trabajo SRI</UiLabel>
                <UiBox {...{ className: 'grid grid-cols-2 gap-2 mt-1' }}>
                  <UiButton
                    type="button"
                    onClick={() => handleEnvironmentSwitch('1')}
                    {...mergeThemeProps({ size: '2', variant: 'outline' }, {}, (sriConfig.ambiente === '1' ? { variant: 'solid', color: 'blue' } : { variant: 'soft', color: 'gray' }))}
                  >
                    PRUEBAS
                  </UiButton>
                  <UiButton
                    type="button"
                    onClick={() => handleEnvironmentSwitch('2')}
                    {...mergeThemeProps({ size: '2', variant: 'outline' }, {}, (sriConfig.ambiente === '2' ? { variant: 'solid', color: 'green' } : { variant: 'soft', color: 'gray' }))}
                  >
                    PRODUCCIÓN
                  </UiButton>
                </UiBox>
              </UiBox>

              <UiBox>
                <UiLabel>Asistente IA (Gemini OCR & Chat)</UiLabel>
                <UiBox {...{ style: { borderRadius: 'var(--radius-3)', border: '1px solid var(--gray-a6)', backgroundColor: 'var(--green-3)', color: 'var(--green-12)' }, className: 'flex items-center gap-2 px-3.5 py-2.5 mt-1' }}>
                  <Sparkles size={15} {...{ style: { color: 'var(--green-11)' }, className: 'shrink-0' }} />
                  <UiText {...{ size: '1', weight: 'bold', className: 'flex-1' }}>Activado por Administración Central</UiText>
                  <UiText {...{ className: 'w-2 h-2 animate-pulse' }}></UiText>
                </UiBox>
              </UiBox>
            </UiBox>
            <UiText as="p" {...{ size: '1', color: 'gray', className: 'leading-relaxed' }}>
              Cada establecimiento configurado en <strong>Perfil de Empresa</strong> emite comprobantes con su propio <strong>Nombre Comercial</strong>, <strong>Dirección de Establecimiento</strong> y numeración secuencial independiente por punto de emisión.
            </UiText>

            {/* ESTABLECIMIENTO Y PUNTO PREDETERMINADO */}
            <UiBox {...{ style: { borderTop: '1px solid var(--gray-a6)' }, className: 'grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3' }}>
              <UiBox>
                <UiLabel>Establecimiento Predeterminado</UiLabel>
                <UiSelect
                  value={String(sriConfig.establecimiento || '001').padStart(3, '0')}
                  onChange={e => {
                    const nextEstab = e.target.value;
                    const firstForEstab = emissionPoints.find(ep => ep.estab === nextEstab);
                    setSriConfig(prev => ({
                      ...prev,
                      establecimiento: nextEstab,
                      puntoEmision: firstForEstab?.ptoEmi || prev.puntoEmision || '001'
                    }));
                  }}
                  {...mergeThemeProps({ size: '2', className: 'w-full mt-1' }, {}, { color: 'gray' })}
                >
                  {establishments.map(est => (
                    <option key={est.codigo} value={est.codigo}>
                      {est.codigo} — {est.nombreComercial || est.nombre}{!est.activa ? ' (Inactivo)' : ''}
                    </option>
                  ))}
                </UiSelect>
              </UiBox>
              <UiBox>
                <UiLabel>Punto de Emisión Predeterminado</UiLabel>
                <UiInput
                  type="text"
                  maxLength={3}
                  value={sriConfig.puntoEmision || ''}
                  onChange={e => setSriConfig({ ...sriConfig, puntoEmision: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                  onBlur={e => setSriConfig({ ...sriConfig, puntoEmision: (e.target.value || '001').padStart(3, '0') })}
                  {...mergeThemeProps({ size: '2', className: 'w-full mt-1 font-mono' }, {}, { color: 'gray' })}
                  placeholder="001"
                />
              </UiBox>
            </UiBox>

            {/* PUNTOS DE EMISIÓN MÚLTIPLES POR ESTABLECIMIENTO */}
            <div className="pt-4 mt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <ShieldCheck size={15} className="text-emerald-700" />
                  <span>Puntos de Emisión por Establecimiento ({emissionPoints.length})</span>
                </div>
                <span className="text-[11px] text-slate-500">Haz clic en un punto para configurar sus secuenciales</span>
              </div>

              <div className="space-y-2">
                {emissionPoints.map((ep) => {
                  const seriesKey = `${ep.estab}-${ep.ptoEmi}`;
                  const isSelected = seriesKey === `${activeSeriesPoint.estab}-${activeSeriesPoint.ptoEmi}`;
                  return (
                    <div
                      key={ep.id}
                      onClick={() => setSelectedSeriesKey(seriesKey)}
                      className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-[#0B996F] bg-[#E8FEDF]/45'
                          : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-extrabold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-900">
                            {ep.estab}-{ep.ptoEmi}
                          </span>
                          <span className="font-bold text-slate-900 truncate">{ep.nombreComercial || ep.branchName}</span>
                          <span className="text-[11px] text-slate-500">• {ep.label}</span>
                          {ep.isDefault && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">Principal</span>
                          )}
                          {ep.locked && <Lock size={12} className="text-amber-700" />}
                        </div>
                        {ep.direccion && (
                          <p className="text-[11px] text-slate-500 truncate pl-0.5">
                            <Building2 size={11} className="inline mr-1 -mt-0.5 text-slate-400" />
                            {ep.direccion}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {!ep.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleSetDefaultEmissionPoint(ep)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-[#0B996F] hover:text-[#004227] text-[11px] font-semibold text-slate-700 cursor-pointer"
                            title="Establecer como serie predeterminada para facturación"
                          >
                            <Star size={11} />
                            <span>Hacer principal</span>
                          </button>
                        )}
                        {!ep.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleRemoveEmissionPoint(ep.id)}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Eliminar punto de emisión"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end pt-2 border-t border-slate-100">
                <div className="col-span-2 sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Establecimiento</label>
                  <select
                    value={newPoint.estab}
                    onChange={(e) => {
                      const code = e.target.value;
                      const sameEstab = emissionPoints.filter(ep => ep.estab === code);
                      const maxPto = sameEstab.reduce((m, ep) => Math.max(m, Number(ep.ptoEmi) || 0), 0);
                      setNewPoint(p => ({
                        ...p,
                        estab: code,
                        ptoEmi: String(maxPto + 1).padStart(3, '0')
                      }));
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {establishments.map(est => (
                      <option key={est.codigo} value={est.codigo}>
                        {est.codigo} — {est.nombreComercial || est.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pto. Emi.</label>
                  <input
                    type="text"
                    maxLength={3}
                    value={newPoint.ptoEmi}
                    onChange={(e) => setNewPoint(p => ({ ...p, ptoEmi: e.target.value.replace(/\D/g, '').slice(0, 3) }))}
                    placeholder="002"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                  />
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Nombre / Caja</label>
                  <input
                    type="text"
                    value={newPoint.label}
                    onChange={(e) => setNewPoint(p => ({ ...p, label: e.target.value }))}
                    placeholder="Ej. Caja POS 1"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  />
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <button
                    type="button"
                    onClick={handleAddEmissionPoint}
                    className="w-full h-9 px-3 rounded-lg bg-[#1b1b1b] hover:bg-black text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Añadir Punto</span>
                  </button>
                </div>
              </div>
            </div>
          </UiCard>

          {/* VINCULACIÓN SRI ECUADOR */}
          <UiCard {...mergeThemeProps({ style: { backgroundColor: 'var(--color-panel-solid)' }, className: 'p-6' })}>
            <UiBox {...{ style: { borderBottom: '1px solid var(--gray-a6)' }, className: 'flex items-center gap-2 mb-4 pb-2' }}>
              <ExternalLink size={18} {...{ style: { color: 'var(--blue-12)' } }} />
              <UiHeading as="h3" {...{ size: '3', weight: 'bold' }}>Guía de Vinculación con el SRI (Ecuador)</UiHeading>
            </UiBox>

            <UiBox {...{ className: 'space-y-4 leading-normal' }}>
              <UiText as="p" {...{ color: 'gray', size: '1' }}>
                Siga estos pasos para enlazar su ERP con el Servicio de Rentas Internas:
              </UiText>
              <ol {...{ style: { color: 'var(--gray-11)' }, className: 'list-decimal pl-4 space-y-1.5' }}>
                <li>
                  Ingrese a <a href="https://srienlinea.sri.gob.ec" target="_blank" rel="noreferrer" {...{ style: { color: 'var(--blue-12)' }, className: 'hover:underline inline-flex items-center gap-0.5' }}>SRI en Línea <ExternalLink size={8} /></a> con su RUC y clave.
                </li>
                <li>
                  Vaya a <strong>Facturación Electrónica</strong> &gt; <strong>Pruebas</strong> o <strong>Producción</strong> &gt; <strong>Autorización</strong> para habilitar su emisión.
                </li>
                <li>
                  Asegúrese de cargar su firma electrónica vigente <code>.p12</code> y escribir la contraseña en Ajustes del ERP &gt; Perfil de Empresa.
                </li>
              </ol>

              <UiBox {...mergeThemeProps({ style: { borderRadius: 'var(--radius-3)', border: '1px solid var(--gray-a6)' }, className: 'p-3.5' }, {}, (sriConfig.ambiente === '2' ? { style: { backgroundColor: 'var(--green-3)', color: 'var(--green-12)' } } : { style: { backgroundColor: 'var(--amber-3)', color: 'var(--amber-12)' } }))}>
                <UiText as="p" {...{ weight: 'bold', className: 'mb-1' }}>Endpoints SRI Configurados ({sriConfig.ambiente === '2' ? 'Producción' : 'Pruebas'}):</UiText>
                <UiBox {...{ style: { fontFamily: 'var(--code-font-family)' }, className: 'space-y-0.5 opacity-90' }}>
                  <UiText as="p" {...{ className: 'truncate' }}>Recepción: {sriConfig.ambiente === '2' ? 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline?wsdl' : 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline?wsdl'}</UiText>
                  <UiText as="p" {...{ className: 'truncate' }}>Autorización: {sriConfig.ambiente === '2' ? 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline?wsdl' : 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline?wsdl'}</UiText>
                </UiBox>
              </UiBox>
            </UiBox>
          </UiCard>

        </UiBox>

        {/* COLUMNA DERECHA: FORMATOS Y SECUENCIALES POR PUNTO DE EMISIÓN */}
        <UiBox {...{ className: 'space-y-6' }}>

          <UiCard {...mergeThemeProps({ style: { backgroundColor: 'var(--color-panel-solid)' }, className: 'p-6' })}>
            <UiBox {...{ style: { borderBottom: '1px solid var(--gray-a6)' }, className: 'flex items-center gap-2 mb-4 pb-2' }}>
              <Settings size={18} {...{ style: { color: 'var(--blue-12)' } }} />
              <UiHeading as="h3" {...{ size: '3', weight: 'bold' }}>Formatos de Impresión</UiHeading>
            </UiBox>

            <UiBox {...{ className: 'space-y-4' }}>
              <UiText as="p" {...{ size: '1', color: 'gray', className: 'leading-relaxed' }}>
                Los datos del logo, establecimientos y nombres comerciales que se imprimen en los documentos se configuran en <UiText {...{ weight: 'bold' }}>Perfil de Empresa</UiText>.
              </UiText>

              <UiBox>
                <UiLabel {...{ size: '1', weight: 'bold', color: 'gray', className: 'block mb-1.5' }}>Plantilla de Cotización</UiLabel>
                <UiSelect
                  value={sriConfig.cotizacionFormActivo || sriConfig.cotizacionFormatoActivo || 'basico'}
                  onChange={e => setSriConfig({ ...sriConfig, cotizacionFormatoActivo: e.target.value, cotizacionFormActivo: e.target.value })}
                  {...mergeThemeProps({ size: '2', className: 'w-full' }, {}, { color: 'gray' })}
                >
                  <option value="basico" {...{ style: { color: 'var(--gray-12)' } }}>Plantilla Clásica (PDF)</option>
                  <option value="premium" {...{ style: { color: 'var(--gray-12)' } }}>Plantilla Moderna (Flat/Premium)</option>
                </UiSelect>
              </UiBox>
            </UiBox>
          </UiCard>

          {/* SECUENCIALES INDEPENDIENTES POR ESTABLECIMIENTO Y PUNTO DE EMISIÓN */}
          <UiCard {...mergeThemeProps({ style: { backgroundColor: 'var(--color-panel-solid)' }, className: 'p-6' })}>
            <UiBox {...{ style: { borderBottom: '1px solid var(--gray-a6)' }, className: 'flex items-center gap-2 mb-3 pb-2' }}>
              <Settings size={18} {...{ style: { color: 'var(--purple-11)' } }} />
              <UiHeading as="h3" {...{ size: '3', weight: 'bold' }}>Secuenciales por Establecimiento</UiHeading>
            </UiBox>

            <div className="mb-4 p-3 rounded-xl bg-[#E8FEDF]/55 border border-[#B3F4CB] space-y-2">
              <label className="block text-[11px] font-bold text-[#004227]">Serie / Establecimiento a configurar:</label>
              <select
                value={`${activeSeriesPoint.estab}-${activeSeriesPoint.ptoEmi}`}
                onChange={(e) => setSelectedSeriesKey(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#B3F4CB] bg-white text-xs font-semibold text-slate-900"
              >
                {emissionPoints.map(ep => (
                  <option key={ep.id} value={`${ep.estab}-${ep.ptoEmi}`}>
                    {ep.estab}-{ep.ptoEmi} • {ep.nombreComercial || ep.branchName} ({ep.label})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[#004227]/85">
                Ambiente: <strong>{sriConfig.ambiente === '2' ? 'Producción' : 'Pruebas'}</strong> • Cada serie mantiene numeración independiente por documento.
              </p>
            </div>

            {loadingSeriesSeq ? (
              <div className="py-6 text-center text-xs text-slate-500">Cargando secuenciales de {activeSeriesPoint.estab}-{activeSeriesPoint.ptoEmi}...</div>
            ) : (
              <UiBox {...{ className: 'space-y-3' }}>
                {SRI_SEQUENCE_DOCS.map((seq) => (
                  <UiBox key={seq.key}>
                    <UiLabel {...{ size: '1', weight: 'bold', color: 'gray', className: 'block mb-1' }}>
                      {activeSeriesPoint.estab}-{activeSeriesPoint.ptoEmi} — {seq.label}
                    </UiLabel>
                    <div className="flex items-center gap-2">
                      <UiInput
                        type="number"
                        min="1"
                        value={seriesSequences[seq.key] ?? 1}
                        onChange={e => setSeriesSequences(prev => ({ ...prev, [seq.key]: parseInt(e.target.value, 10) || 1 }))}
                        {...mergeThemeProps({ size: '2', className: 'flex-1 font-mono' }, {}, { color: 'gray' })}
                        placeholder="1"
                      />
                      <button
                        type="button"
                        disabled={savingSeqKey === seq.key}
                        onClick={() => handleUpdateSequentialSafe(seq.key, seq.label)}
                        className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {savingSeqKey === seq.key ? '...' : 'Aplicar'}
                      </button>
                    </div>
                  </UiBox>
                ))}
              </UiBox>
            )}
          </UiCard>

        </UiBox>

      </UiBox>

      <UiBox {...{ style: { borderTop: '1px solid var(--gray-a6)' }, className: 'flex justify-end gap-3 pt-4' }}>
        <UiButton type="submit" {...{ variant: 'solid', color: 'blue' }}>
          <Save size={16} /> Guardar Configuración
        </UiButton>
      </UiBox>
    </form>
  );
}
