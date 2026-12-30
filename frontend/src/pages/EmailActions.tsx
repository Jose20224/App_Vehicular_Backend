import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ErrorNotice, Icon, Submit, useAction } from '../ui';

export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Estamos verificando tu correo…');
  const verificationRequest = useRef<{ token: string; promise: Promise<{ message: string }> } | null>(null);

  useEffect(() => {
    let active = true;
    if (!token) {
      setStatus('error');
      setMessage('El enlace no contiene un token de verificación.');
      return () => { active = false; };
    }

    // React StrictMode monta el efecto dos veces en desarrollo. Compartir la
    // misma promesa evita consumir el token una vez y mostrar un falso error
    // en la segunda ejecución.
    if (!verificationRequest.current || verificationRequest.current.token !== token) {
      verificationRequest.current = {
        token,
        promise: api<{ message: string }>('/auth/email/verification/confirm', {
          method: 'POST',
          public: true,
          body: { token },
        }),
      };
    }

    void verificationRequest.current.promise.then((result) => {
      if (!active) return;
      setStatus('success');
      setMessage(result.message);
    }).catch((error: unknown) => {
      if (!active) return;
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'No se pudo verificar el correo.');
    });
    return () => { active = false; };
  }, [token]);

  return (
    <main className="auth-screen">
      <Link to="/ingresar" className="icon-button" aria-label="Volver"><Icon name="back" /></Link>
      <span className="auth-symbol"><Icon name={status === 'success' ? 'check' : 'shield'} size={36} /></span>
      <h1>{status === 'loading' ? 'Verificando correo' : status === 'success' ? 'Correo verificado' : 'No se pudo verificar'}</h1>
      <p role="status" className={status === 'error' ? 'notice error' : 'notice'}>{message}</p>
      <Link className="button full" to="/ingresar">Ir a iniciar sesión</Link>
    </main>
  );
}

export function RequestPasswordReset() {
  const action = useAction();
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string>();
  const [debugLink, setDebugLink] = useState<string>();

  return (
    <main className="auth-screen">
      <Link to="/ingresar" className="icon-button" aria-label="Volver"><Icon name="back" /></Link>
      <span className="auth-symbol"><Icon name="shield" size={36} /></span>
      <h1>Recuperar contraseña</h1>
      <p className="muted">Escribe el correo asociado a tu cuenta. Si está verificado, recibirás un enlace para crear una contraseña nueva.</p>
      <ErrorNotice error={action.error} />
      {message && <p role="status" className="notice success">{message}</p>}
      {debugLink && <p className="notice">Desarrollo: <a href={debugLink} target="_blank" rel="noreferrer">abrir enlace de prueba</a>.</p>}
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          const result = await api<{ message: string; debug_link?: string }>('/auth/email/password-reset/request', {
            method: 'POST',
            public: true,
            body: { email },
          });
          setMessage(result.message);
          setDebugLink(result.debug_link);
        });
      }}>
        <label>Correo electrónico
          <input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <Submit pending={action.pending}>Enviar instrucciones <Icon name="arrow" size={18} /></Submit>
      </form>
    </main>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const action = useAction();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [completed, setCompleted] = useState(false);

  return (
    <main className="auth-screen">
      <Link to="/ingresar" className="icon-button" aria-label="Volver"><Icon name="back" /></Link>
      <span className="auth-symbol"><Icon name="shield" size={36} /></span>
      <h1>Crear nueva contraseña</h1>
      <p className="muted">La contraseña debe tener entre 12 y 128 caracteres. El enlace solo puede utilizarse una vez.</p>
      <ErrorNotice error={action.error} />
      {completed ? (
        <>
          <p role="status" className="notice success">Tu contraseña fue restablecida. Inicia sesión nuevamente.</p>
          <Link className="button full" to="/ingresar">Iniciar sesión</Link>
        </>
      ) : (
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          if (!token) return;
          if (password !== confirmation) {
            return;
          }
          void action.run(async () => {
            await api('/auth/email/password-reset/confirm', {
              method: 'POST',
              public: true,
              body: { token, new_password: password },
            });
            setCompleted(true);
          });
        }}>
          {!token && <p role="alert" className="notice error">Falta el token del enlace de recuperación.</p>}
          <label>Nueva contraseña
            <input type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <label>Confirmar contraseña
            <input type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
          </label>
          {confirmation && password !== confirmation && <p role="alert" className="notice error">Las contraseñas no coinciden.</p>}
          <Submit pending={action.pending} disabled={!token || password.length < 12 || password !== confirmation}>Guardar nueva contraseña <Icon name="arrow" size={18} /></Submit>
        </form>
      )}
    </main>
  );
}
