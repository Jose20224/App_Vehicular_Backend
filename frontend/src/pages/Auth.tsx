import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { api, deviceId } from '../api';
import { useSession } from '../session';
import { ErrorNotice, Icon, Submit, useAction } from '../ui';
import type { Profile, Tokens } from '../models';
import { version as APP_VERSION } from '../../package.json';

export function Welcome() {
  const { user } = useSession();
  if (user) return <Navigate to="/inicio" replace />;
  return (
    <main className="welcome">
      <div className="welcome-brand">
        <span className="brand-mark">
          <Icon name="shield" size={36} />
        </span>
        <strong>Registro S.A.</strong>
      </div>
      <span className="eyebrow">HECHO PARA NICARAGUA</span>
      <h1>
        Tu auto,
        <br />
        siempre al día<span>.</span>
      </h1>
      <p className="lead">
        Tus vehículos, documentos, pólizas y recordatorios. Todo en un solo lugar.
      </p>
      <div className="welcome-illustration" aria-hidden="true">
        <div className="orbit orbit-one" />
        <div className="orbit orbit-two" />
        <Icon name="car" size={130} />
        <span className="float-label">
          <Icon name="check" size={16} />
          Todo bajo control
        </span>
      </div>
      <div className="feature-list">
        {[
          ['car', 'Tus vehículos', 'Mantén los datos de tus vehículos organizados.'],
          ['document', 'Documentos y pólizas', 'Guarda circulación, revisión, seguros y otros documentos de tus vehículos.'],
          ['bell', 'Vencimientos y recordatorios', 'Recibe avisos para mantener tus documentos al día.'],
        ].map(([icon, title, subtitle]) => (
          <div className="row" key={title}>
            <span className="tile-icon">
              <Icon name={icon as 'shield'} />
            </span>
            <div>
              <strong>{title}</strong>
              <small>{subtitle}</small>
            </div>
          </div>
        ))}
      </div>
      <Link className="button full" to="/ingresar">
        Comenzar
        <Icon name="arrow" size={20} />
      </Link>
      <p className="fine center">Sin pagos dentro de la app para conductores.</p>
    </main>
  );
}

export function Login() {
  const session = useSession();
  const navigate = useNavigate();
  const action = useAction();
  const [authMode, setAuthMode] = useState<'email' | 'phone'>('email');
  const [isRegistering, setIsRegistering] = useState(false);

  // Email state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Phone state
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [channel, setChannel] = useState('whatsapp');
  const [code, setCode] = useState('');

  // Common state
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [debug, setDebug] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [debugLink, setDebugLink] = useState<string>();

  if (session.user) return <Navigate to="/inicio" replace />;

  const getPlatform = (): 'android' | 'ios' | 'web' => {
    const platform = Capacitor.getPlatform();
    return platform === 'android' || platform === 'ios' ? platform : 'web';
  };

  const getConsentPayload = () => ({
    accepted: consent,
    policy_version: import.meta.env.VITE_CONSENT_POLICY_VERSION || 'privacy-local-v1',
  });

  return (
    <main className="auth-screen">
      <Link to="/bienvenida" className="icon-button" aria-label="Volver">
        <Icon name="back" />
      </Link>
      <span className="auth-symbol">
        <Icon name={authMode === 'phone' && step === 'code' ? 'check' : 'shield'} size={36} />
      </span>
      <p className="eyebrow">TU ESPACIO, TU TRANQUILIDAD</p>
      <h1>
        {authMode === 'email'
          ? isRegistering
            ? 'Crea tu cuenta con correo'
            : 'Iniciar sesión con correo'
          : step === 'phone'
            ? 'Comencemos con tu número'
            : 'Confirma que eres tú'}
      </h1>
      <p className="muted">
        {authMode === 'email'
          ? isRegistering
            ? 'Ingresa tus datos para registrarte fácilmente.'
            : 'Accede a tu cuenta utilizando tu correo y contraseña.'
          : step === 'phone'
            ? 'Te enviaremos un código para acceder de forma segura.'
            : `Ingresa el código enviado a +505 ${phone}.`}
      </p>

      {/* Selector de Método de Autenticación */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          margin: '12px 0 20px',
          background: 'var(--surface-variant, #f0f4f9)',
          padding: '4px',
          borderRadius: '12px',
        }}
      >
        <button
          type="button"
          onClick={() => {
            setAuthMode('email');
          }}
          style={{
            flex: 1,
            padding: '8px 4px',
            border: 'none',
            borderRadius: '8px',
            background: authMode === 'email' ? 'var(--surface, #fff)' : 'transparent',
            fontWeight: authMode === 'email' ? 600 : 400,
            cursor: 'pointer',
            boxShadow: authMode === 'email' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
          }}
        >
          ✉️ Correo
        </button>
        <button
          type="button"
          onClick={() => {
            setAuthMode('phone');
          }}
          style={{
            flex: 1,
            padding: '8px 4px',
            border: 'none',
            borderRadius: '8px',
            background: authMode === 'phone' ? 'var(--surface, #fff)' : 'transparent',
            fontWeight: authMode === 'phone' ? 600 : 400,
            cursor: 'pointer',
            boxShadow: authMode === 'phone' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
          }}
        >
          📱 Celular
        </button>
      </div>

      <ErrorNotice error={action.error} />
      {notice && <p role="status" className="notice success">{notice}</p>}
      {debugLink && (
        <p className="notice">
          Entorno de desarrollo: <a href={debugLink} target="_blank" rel="noreferrer">abrir enlace de verificación</a>.
        </p>
      )}

      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            if (authMode === 'email') {
              const endpoint = isRegistering ? '/auth/email/register' : '/auth/email/login';
              const body = isRegistering
                ? {
                    email,
                    password,
                    display_name: name || email.split('@')[0],
                    device_id: deviceId(),
                    platform: getPlatform(),
                    app_version: APP_VERSION,
                    consent: getConsentPayload(),
                  }
                : {
                    email,
                    password,
                    device_id: deviceId(),
                    platform: getPlatform(),
                    app_version: APP_VERSION,
                  };

              if (isRegistering) {
                const result = await api<{ message: string; debug_link?: string }>(endpoint, {
                  method: 'POST',
                  public: true,
                  body,
                });
                setNotice(result.message);
                setDebugLink(result.debug_link);
                setIsRegistering(false);
                setPassword('');
                setConsent(false);
                return;
              }
              const result = await api<{ tokens: Tokens; user: Profile }>(endpoint, {
                method: 'POST',
                public: true,
                body: {
                  ...body,
                  ...(consent ? { consent: getConsentPayload() } : {}),
                },
              });
              session.login(result.tokens, result.user);
              navigate('/inicio', { replace: true });
            } else {
              if (step === 'phone') {
                const result = await api<{ debug_code?: string }>('/auth/otp/request', {
                  method: 'POST',
                  public: true,
                  body: { phone: `+505${phone}`, channel },
                });
                setDebug(result.debug_code);
                setStep('code');
              } else {
                const result = await api<{ tokens: Tokens; user: Profile }>('/auth/otp/verify', {
                  method: 'POST',
                  public: true,
                  body: {
                    phone: `+505${phone}`,
                    code,
                    device_id: deviceId(),
                    platform: getPlatform(),
                    app_version: APP_VERSION,
                    ...(name ? { display_name: name } : {}),
                    consent: getConsentPayload(),
                  },
                });
                session.login(result.tokens, result.user);
                navigate('/inicio', { replace: true });
              }
            }
          });
        }}
      >
        {authMode === 'email' && (
          <>
            <label>
              Correo electrónico
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@correo.com"
              />
            </label>
            <label>
              Contraseña
              <input
                type="password"
                autoComplete={isRegistering ? 'new-password' : 'current-password'}
                required
                minLength={isRegistering ? 12 : 1}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isRegistering ? 'Mínimo 12 caracteres' : 'Tu contraseña'}
              />
            </label>

            {isRegistering && (
              <>
                <label>
                  ¿Cómo te llamas?
                  <input
                    value={name}
                    maxLength={120}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                    placeholder="Tu nombre completo"
                    required
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    required
                  />
                  <span>
                    Acepto los términos y el tratamiento de mis datos personales.
                  </span>
                </label>
              </>
            )}
            {!isRegistering && (
              <>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  <span>Acepto la versión vigente de la política de privacidad, si todavía no consta en mi cuenta.</span>
                </label>
                <button
                  type="button"
                  className="text-button"
                  disabled={!email || action.pending}
                  onClick={() => void action.run(async () => {
                    const result = await api<{ message: string; debug_link?: string }>('/auth/email/verification/request', {
                      method: 'POST',
                      public: true,
                      body: { email },
                    });
                    setNotice(result.message);
                    setDebugLink(result.debug_link);
                  })}
                >
                  Reenviar verificación de correo
                </button>
                <Link className="text-button" to="/recuperar-contrasena">
                  ¿Olvidaste tu contraseña?
                </Link>
              </>
            )}
          </>
        )}

        {authMode === 'phone' && (
          <>
            {step === 'phone' ? (
              <>
                <label>
                  Número de teléfono
                  <div className="phone-input">
                    <span>🇳🇮 +505</span>
                    <input
                      autoComplete="tel-national"
                      inputMode="numeric"
                      pattern="[0-9]{8}"
                      minLength={8}
                      maxLength={8}
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      placeholder="8888 1234"
                      aria-label="Ocho dígitos de tu teléfono"
                    />
                  </div>
                </label>
                <label>
                  Enviar código por
                  <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="sms">SMS</option>
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  Código de verificación
                  <input
                    className="otp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{4,10}"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="000000"
                  />
                </label>
                {debug && (
                  <p className="notice">
                    Entorno de desarrollo: código {debug}. No se envió un mensaje real.
                  </p>
                )}
                <label>
                  ¿Cómo te llamas? <span className="fine">(opcional)</span>
                  <input
                    value={name}
                    maxLength={120}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                    placeholder="Tu nombre"
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    required
                  />
                  <span>Acepto los términos y la política de privacidad.</span>
                </label>
              </>
            )}
          </>
        )}

        <Submit pending={action.pending}>
          {authMode === 'email'
            ? isRegistering
              ? 'Crear cuenta'
              : 'Iniciar sesión'
            : step === 'phone'
              ? 'Enviar código'
              : 'Verificar y continuar'}
          <Icon name="arrow" size={18} />
        </Submit>

        {action.pending && (
          <p className="notice" style={{ marginTop: '8px', textAlign: 'center', fontSize: '13px' }}>
            ⏳ Conectando con el servidor... Si el servidor estaba en reposo (Render), puede tardar hasta 45 segundos en iniciar.
          </p>
        )}

        {authMode === 'email' && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setNotice(undefined);
              setDebugLink(undefined);
              setIsRegistering(!isRegistering);
            }}
          >
            {isRegistering
              ? '¿Ya tienes una cuenta? Inicia sesión'
              : '¿No tienes cuenta? Regístrate gratis'}
          </button>
        )}

        {authMode === 'phone' && step === 'code' && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setStep('phone');
              setCode('');
            }}
          >
            Cambiar número o reenviar código
          </button>
        )}
      </form>

      <div className="secure-note">
        <Icon name="shield" size={18} />
        <p>Tu conexión está protegida y los campos sensibles se cifran en el servidor.</p>
      </div>
    </main>
  );
}
