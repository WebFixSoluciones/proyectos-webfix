import { UiInput } from '../components/ui/controls';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Mail, Lock, User, Building, ArrowRight, RefreshCw, ShieldCheck, AlertCircle } from 'lucide-react';
import { createUserWithEmailAndPassword, sendEmailVerification, deleteUser, signInWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { registrationOptions } from '../services/tenantAdminModel';
import { auth, db, setTenantId } from '../firebase';

export default function RegisterPage({ showToast }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { planId: planParam, billingPeriod: periodParam } = registrationOptions(searchParams.get('plan'), searchParams.get('period'));

  const [registerForm, setRegisterForm] = useState({
    name: '',
    email: '',
    password: '',
    companyName: ''
  });

  const [registerError, setRegisterError] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);

  const getPlanName = (id) => {
    switch (id) {
      case 'starter': return 'Plan Starter';
      case 'professional': return 'Plan Profesional';
      case 'enterprise': return 'Plan Enterprise';
      default: return 'Plan Starter';
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (isRegistering) return;
    setIsRegistering(true);
    setRegisterError('');
    let createdUser = null;
    let workspaceCreated = false;
    let shouldDeleteUser = false;
    try {
      const email = registerForm.email.trim().toLowerCase();
      const password = registerForm.password;
      const name = registerForm.name.trim();
      const companyName = registerForm.companyName.trim();

      if (!name || !companyName) throw new Error('Completa tu nombre y el nombre de la empresa.');

      // 1. Crear el usuario en Firebase Auth
      let userCredential;
      try {
        userCredential = await createUserWithEmailAndPassword(auth, email, password);
        shouldDeleteUser = true;
      } catch (error) {
        if (error.code !== 'auth/email-already-in-use') throw error;
        // Resume only after proving ownership with the password, never delete an existing account.
        userCredential = await signInWithEmailAndPassword(auth, email, password);
        const profile = await getDoc(doc(db, 'users', userCredential.user.uid));
        if (profile.exists()) throw Object.assign(new Error('Tu cuenta ya está registrada. Inicia sesión para continuar.'), { code: 'registration/already-complete' });
      }
      const user = userCredential.user;
      const ownerEmail = user.email || email;
      createdUser = user;

      // 2. Generar un tenantId aleatorio y único
      const generatedTenantId = `org_${user.uid.substring(0, 10)}_${new Date().getTime().toString().substring(8)}`;

      // 3. Crear el documento del inquilino (Tenant) en Firestore
      const batch = writeBatch(db);
      const tenantData = {
        ownerUid: user.uid,
        ownerEmail,
        registrationSource: 'public',
        id: generatedTenantId,
        companyName: companyName,
        planId: planParam,
        planStatus: 'pending_approval',
        requireEmailVerification: true,
        billingPeriod: periodParam,
        createdAt: serverTimestamp()
      };

      batch.set(doc(db, 'tenants', generatedTenantId), tenantData);

      // 4. Crear el documento del usuario en Firestore
      const userData = {
        uid: user.uid,
        name: name,
        email: user.email,
        tenantId: generatedTenantId,
        role: 'admin',
        status: 'active',
        createdAt: new Date().toISOString()
      };

      batch.set(doc(db, 'users', user.uid), userData);

      // 5. Inicializar la base del Workspace de la empresa para evitar errores de ruteo
      const configRef = doc(db, 'artifacts', generatedTenantId, 'public', 'data', 'finances_settings', 'config');
      batch.set(configRef, {
        razonSocial: companyName,
        nombreComercial: companyName,
        ruc: '',
        direccionMatriz: '',
        telefono: '',
        email: email,
        web: '',
        obligadoContabilidad: false,
        agenteRetencion: false,
        contribuyenteEspecial: '',
        contribuyenteTipo: 'general',
        rucRegimen: 'Régimen General',
        contribuyenteRimpe: '',
        smtpHost: '',
        smtpPort: '465',
        smtpUser: '',
        smtpPass: '',
        smtpSecure: true,
        firmaUrl: '',
        firmaPass: '',
        geminiApiKey: ''
      });

      // Meta Info
      const metaRef = doc(db, 'artifacts', generatedTenantId, 'public', 'data', 'meta', 'info');
      batch.set(metaRef, {
        users: [{ email: email, role: 'admin' }],
        trash: [],
        googleClientId: ''
      });

      await batch.commit();
      workspaceCreated = true;

      // 6. Establecer el tenantId de forma dinámica
      setTenantId(generatedTenantId);
      if (user.emailVerified) {
        showToast?.('Registro recibido. Tu empresa está pendiente de aprobación.', 'success');
        navigate('/app');
        return;
      }
      try {
        await sendEmailVerification(user);
        showToast?.('Registro recibido. Verifica tu correo; el administrador revisará la habilitación de tu empresa.', 'success');
      } catch {
        showToast?.('Solicitud recibida. Reenvía el enlace de verificación desde la siguiente pantalla.', 'warning');
      }
      navigate('/verify-email');
    } catch (error) {
      if (createdUser && shouldDeleteUser && !workspaceCreated) {
        try { await deleteUser(createdUser); }
        catch { showToast?.('El alta quedó incompleta. Contacta a soporte antes de volver a registrarte.', 'warning'); }
      }
      console.error('Registration error:', error);
      const errorMessages = {
        'auth/email-already-in-use': 'Este correo ya está registrado.',
        'registration/already-complete': 'Tu cuenta ya está registrada. Inicia sesión para continuar.',
        'auth/invalid-credential': 'El correo ya existe. Ingresa la contraseña correcta para continuar su registro.',
        'permission-denied': 'No se pudo completar el alta de la empresa. Contacta al administrador e indica tu correo de registro.',
        'auth/invalid-email': 'El correo electrónico no es válido.',
        'auth/operation-not-allowed': 'El registro de usuarios no está habilitado.',
        'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
        'auth/network-request-failed': 'Error de red. Verifica tu conexión a internet.',
      };
      setRegisterError(errorMessages[error.code] || 'No se pudo completar el registro. Intenta de nuevo.');
      showToast?.("Error en el registro", "error");
    } finally {
      setIsRegistering(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col justify-between items-center bg-[#f9fff6] dark:bg-[#071d12] text-slate-900 dark:text-slate-100 relative overflow-hidden p-4 sm:p-6 select-none font-sans">
      {/* Background Subtle Mint Pattern */}
      <div 
        className="absolute inset-0 pointer-events-none opacity-40 -z-10" 
        style={{
          backgroundImage: 'radial-gradient(#b3f4cb 1.2px, transparent 1.2px)',
          backgroundSize: '24px 24px'
        }}
      />

      {/* Top Bar Branding */}
      <div className="w-full max-w-[460px] flex justify-between items-center pt-2 sm:pt-4">
        <div 
          onClick={() => navigate('/')}
          className="flex items-center gap-2.5 cursor-pointer group"
          title="Ir a inicio"
        >
          <div className="w-8 h-8 rounded-xl bg-[#0b996e] text-white flex items-center justify-center font-semibold text-sm tracking-tight transition-transform group-hover:scale-105 shadow-none">
            W
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-slate-900 dark:text-white tracking-tight text-lg">
              WebFix
            </span>
            <span className="text-[11px] font-semibold text-[#0b996e] bg-[#e8fedf] px-1.5 py-0.5 rounded-md">
              ERP
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white dark:bg-slate-900 border border-[#b3f4cb] dark:border-emerald-900/50 text-[11px] font-semibold text-[#006a43] dark:text-emerald-400">
          <ShieldCheck size={13} className="text-[#006a43] dark:text-emerald-400" />
          <span>Alta sujeta a aprobación</span>
        </div>
      </div>

      {/* Main Card */}
      <div className="w-full max-w-[460px] p-7 sm:p-9 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl duration-200">
        <div className="text-left mb-6 select-none">
          <h1 className="font-extrabold text-2xl sm:text-3xl text-slate-950 dark:text-white tracking-tight">
            Crear cuenta de empresa
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            Plan seleccionado: <span className="font-bold text-[#006a43] dark:text-emerald-400">{getPlanName(planParam)}</span>
          </p>
        </div>

        <p className="text-sm text-slate-600 mb-4">Verifica tu correo al terminar. El administrador revisará y habilitará tu empresa.</p>
        <form onSubmit={handleRegister} className="space-y-4 text-left">
          <div>
            <label className="block mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              Nombre del Administrador
            </label>
            <UiInput
              type="text"
              value={registerForm.name}
              onChange={(e) => setRegisterForm({ ...registerForm, name: e.target.value })}
              placeholder="Tu Nombre y Apellido"
              iconPrefix={<User size={16} className="text-slate-400" />}
              size="2"
              required
              className="w-full"
            />
          </div>

          <div>
            <label className="block mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              Razón Social / Nombre Comercial
            </label>
            <UiInput
              type="text"
              value={registerForm.companyName}
              onChange={(e) => setRegisterForm({ ...registerForm, companyName: e.target.value })}
              placeholder="Ej. Mi Negocio S.A.S"
              iconPrefix={<Building size={16} className="text-slate-400" />}
              size="2"
              required
              className="w-full"
            />
          </div>

          <div>
            <label className="block mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              Correo Corporativo
            </label>
            <UiInput
              type="email"
              value={registerForm.email}
              onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
              placeholder="correo@empresa.com"
              iconPrefix={<Mail size={16} className="text-slate-400" />}
              size="2"
              required
              className="w-full"
            />
          </div>

          <div>
            <label className="block mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              Contraseña
            </label>
            <UiInput
              type="password"
              value={registerForm.password}
              onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
              placeholder="Mínimo 6 caracteres"
              iconPrefix={<Lock size={16} className="text-slate-400" />}
              minLength={6}
              size="2"
              required
              className="w-full"
            />
          </div>

          {registerError && (
            <div className="p-3.5 rounded-xl bg-[#fff0f5] border border-[#fbc6d9] text-[#b22456] text-xs font-medium flex items-start gap-2.5 animate-in fade-in duration-200">
              <AlertCircle size={16} className="shrink-0 mt-0.5 text-[#d9306b]" />
              <span className="leading-relaxed">{registerError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isRegistering}
            className="w-full bg-[#1b1b1b] hover:bg-black text-white font-semibold py-3 px-4 rounded-xl text-sm transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-70 disabled:cursor-not-allowed mt-2 shadow-none"
          >
            {isRegistering ? (
              <>
                <RefreshCw size={15} className="animate-spin text-white" />
                <span>Creando cuenta...</span>
              </>
            ) : (
              <>
                <span>Enviar registro</span>
                <ArrowRight size={15} />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 text-center">
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            ¿Ya tienes una cuenta?{' '}
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="font-bold text-[#006a43] hover:text-[#004227] hover:underline cursor-pointer focus:outline-none ml-1 transition-colors"
            >
              Inicia sesión
            </button>
          </p>
        </div>
      </div>

      {/* Footer */}
      <div className="w-full max-w-[460px] text-center pb-2 pt-4 space-y-1">
        <p className="text-xs text-slate-500 font-medium">
          Facturación SRI • Multiempresa • Inventario • Bancos
        </p>
        <p className="text-[11px] text-slate-400">
          © {new Date().getFullYear()} WebFix. Todos los derechos reservados.
        </p>
      </div>
    </div>
  );
}
