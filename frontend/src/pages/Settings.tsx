import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate } from 'react-router-dom';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { v7 } from 'uuid';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { version as APP_VERSION } from '../../package.json';
import { api, deviceId } from '../api';
import { AppUpdatePrompt } from '../components/AppUpdatePrompt';
import { getInstalledAppInfo } from '../updater';
import { useSession } from '../session';
import type { AppNotification, Collection, Contact, Preferences, Profile, SessionDevice } from '../models';
import {
  Confirm,
  Empty,
  ErrorNotice,
  formValues,
  Icon,
  Loading,
  Page,
  Row,
  Submit,
  useAction,
  useApiQuery,
  useOnline,
} from '../ui';
export default function SettingsPages({
  view,
}: {
  view?: 'notifications' | 'contacts' | 'reminders';
}) {
  if (view === 'notifications') return <Notifications />;
  if (view === 'contacts') return <Contacts />;
  if (view === 'reminders') return <ReminderPreferences />;
  return (
    <Routes>
      <Route index element={<Settings />} />
      <Route path="cuenta" element={<EditAccount />} />
      <Route path="privacidad" element={<Privacy />} />
      <Route path="sincronizacion" element={<Sync />} />
      <Route path="permisos" element={<Permissions />} />
      <Route path="seguridad" element={<Security />} />
      <Route path="dispositivos" element={<Devices />} />
    </Routes>
  );
}
function Settings() {
  const { user, logout } = useSession();
  const action = useAction();
  const [appVersion, setAppVersion] = useState('…');
  const [manualCheck, setManualCheck] = useState(0);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  useEffect(() => {
    void getInstalledAppInfo().then((info) => {
      setAppVersion(
        info.versionCode > 0 ? `${info.versionName} (${info.versionCode})` : info.versionName,
      );
    });
  }, []);
  return (
    <Page title="Mi cuenta" back={false}>
      <section className="profile-card">
        <span className="avatar">{user?.display_name[0]?.toUpperCase()}</span>
        <h2>{user?.display_name}</h2>
        <p>{user?.email || user?.phone || 'Cuenta personal'}</p>
        <Link to="/ajustes/cuenta" className="text-button">
          Editar mi perfil
        </Link>
      </section>
      <div className="stack">
        <Row
          icon="bell"
          title="Recordatorios"
          subtitle="Fechas y preferencias de notificación"
          to="/recordatorios"
        />
        <Row
          icon="shield"
          title="Contactos de emergencia"
          subtitle="Tus personas de confianza"
          to="/contactos"
        />
        <Row
          icon="offline"
          title="Almacenamiento y conexión"
          subtitle="Estado de sincronización"
          to="/ajustes/sincronizacion"
        />
        <Row
          icon="settings"
          title="Permisos de la app"
          subtitle="Archivos y notificaciones"
          to="/ajustes/permisos"
        />
        <Row icon="shield" title="Seguridad de la sesión" to="/ajustes/seguridad" />
        <Row icon="offline" title="Dispositivos conectados" subtitle="Revisa y revoca sesiones activas" to="/ajustes/dispositivos" />
        <Row icon="document" title="Privacidad y mis datos" to="/ajustes/privacidad" />
      </div>
      <ErrorNotice error={action.error} />
      <button
        className="button secondary full"
        disabled={action.pending}
        onClick={() => void action.run(logout)}
      >
        Cerrar sesión y borrar datos de la sesión
      </button>
      {updateMessage && (
        <p role="status" className="notice">
          {updateMessage}
        </p>
      )}
      <button
        className="button secondary full"
        onClick={() => {
          setUpdateMessage(null);
          setManualCheck((count) => count + 1);
        }}
      >
        Buscar actualizaciones
      </button>
      <p className="fine center">Registro S.A. · Versión {appVersion}</p>
      <AppUpdatePrompt
        autoCheck={false}
        manualCheckTrigger={manualCheck}
        onManualResult={(msg) => setUpdateMessage(msg)}
      />
    </Page>
  );
}
function EditAccount() {
  const { user, update } = useSession();
  const query = useApiQuery<Profile>('/me');
  const action = useAction();
  const cache = useQueryClient();
  const [saved, setSaved] = useState(false);
  return (
    <Page title="Editar mi cuenta">
      <ErrorNotice error={query.error} />
      <ErrorNotice error={action.error} />
      {saved && (
        <p role="status" className="notice success">
          Tu perfil fue actualizado.
        </p>
      )}
      {query.isPending ? (
        <Loading />
      ) : (
        <form
          className="stack"
          key={query.data?.id}
          onSubmit={(e) => {
            const f = formValues(e);
            void action.run(async () => {
              const next = await api<Profile>('/me', {
                method: 'PATCH',
                body: { display_name: f.display_name },
              });
              update(next);
              await cache.invalidateQueries({ queryKey: ['api'] });
              setSaved(true);
            });
          }}
        >
          <label>
            Nombre
            <input
              name="display_name"
              required
              maxLength={120}
              defaultValue={query.data?.display_name || user?.display_name}
            />
          </label>
          <div className="stack">
            <span className="fine">Correo de acceso</span>
            <p>{query.data?.email || 'No has vinculado un correo electrónico.'}</p>
            <small className="fine">Para cambiar el correo será necesario verificar la nueva dirección. Esa función todavía no está habilitada.</small>
          </div>
          <div className="stack">
            <span className="fine">Teléfono (opcional)</span>
            <p>{query.data?.phone || 'No has agregado un teléfono. No lo necesitas para acceder con correo.'}</p>
          </div>
          <Submit pending={action.pending}>Guardar cambios</Submit>
        </form>
      )}
    </Page>
  );
}
function Notifications() {
  const { user } = useSession();
  const query = useInfiniteQuery({
    queryKey: ['api', user?.id ?? 'public', '/notifications?limit=50'],
    queryFn: ({ pageParam, signal }) =>
      api<Collection<AppNotification> & { unread_count?: number }>(
        `/notifications?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.has_more && lastPage.next_cursor ? lastPage.next_cursor : undefined,
  });
  const action = useAction();
  const cache = useQueryClient();
  const notifications = query.data?.pages.flatMap((page) => page.items) ?? [];
  const unreadCount = query.data?.pages[0]?.unread_count ??
    notifications.filter((notification) => !notification.read_at).length;
  return (
    <Page title="Notificaciones">
      <ErrorNotice error={query.error} />
      <ErrorNotice error={action.error} />
      {unreadCount > 0 && (
        <button
          className="button secondary full"
          disabled={action.pending}
          onClick={() => void action.run(async () => {
            await api('/notifications/read-all', { method: 'PATCH' });
            await cache.invalidateQueries({ queryKey: ['api'] });
          })}
        >
          Marcar todas como leídas ({unreadCount})
        </button>
      )}
      {query.isPending ? (
        <Loading />
      ) : notifications.length ? (
        <div className="stack">
          {notifications.map((n) => (
            <article className={`card notification ${n.read_at ? '' : 'unread'}`} key={n.id}>
              <div className="row">
                <span className="tile-icon">
                  <Icon name="bell" />
                </span>
                <h2>{n.title || 'Recordatorio'}</h2>
              </div>
              <p>{n.description || n.body || 'Consulta tus fechas y documentos.'}</p>
              <small>{new Date(n.created_at).toLocaleString('es-NI')}</small>
              <div className="row">
                {n.document_id && (
                  <Link className="text-button" to={`/documentos/${n.document_id}`}>
                    Ver documento
                  </Link>
                )}
                {!n.read_at && (
                  <button
                    className="text-button"
                    disabled={action.pending}
                    onClick={() =>
                      void action.run(async () => {
                        await api(`/notifications/${n.id}/read`, { method: 'PATCH' });
                        await cache.invalidateQueries({ queryKey: ['api'] });
                      })
                    }
                  >
                    Marcar como leída
                  </button>
                )}
              </div>
            </article>
          ))}
          {query.hasNextPage && (
            <button
              className="button secondary full"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {query.isFetchingNextPage ? 'Cargando avisos…' : 'Cargar más notificaciones'}
            </button>
          )}
        </div>
      ) : (
        !query.error && <Empty title="Estás al día">Tus avisos aparecerán aquí.</Empty>
      )}
    </Page>
  );
}
function Contacts() {
  const query = useApiQuery<Contact[]>('/me/emergency-contacts');
  const action = useAction();
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [remove, setRemove] = useState<string>();
  const [id, setId] = useState(() => v7());
  return (
    <Page
      title="Contactos SOS"
      description="Hasta cinco personas de confianza."
      action={
        <button
          className="icon-button"
          aria-label="Agregar contacto"
          onClick={() => {
            setEditing(null);
            setAdding(!adding);
          }}
        >
          <Icon name="plus" />
        </button>
      }
    >
      <ErrorNotice error={query.error} />
      <ErrorNotice error={action.error} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.length ? (
        <div className="stack">
          {query.data.map((c) => (
            <article key={c.id} className="card">
              <div className="row">
                <span className="avatar small">{c.name[0]}</span>
                <div className="row-text">
                  <h2>{c.name}</h2>
                  <small>
                    {c.relationship_label || 'Sin relación indicada'}
                    {c.is_primary ? ' · Principal' : ''}
                  </small>
                </div>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Editar a ${c.name}`}
                  onClick={() => {
                    setAdding(false);
                    setEditing(c);
                    setRemove(undefined);
                  }}
                >
                  Editar
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Eliminar a ${c.name}`}
                  onClick={() => setRemove(c.id)}
                >
                  <Icon name="close" size={18} />
                </button>
              </div>
              <a className="button secondary full" href={`tel:${c.phone_e164 || c.phone}`}>
                Llamar {c.phone_e164 || c.phone}
              </a>
            </article>
          ))}
        </div>
      ) : (
        !query.error && (
          <Empty title="Tu red de confianza">Agrega un contacto para tenerlo siempre a mano.</Empty>
        )
      )}
      {editing && (
        <form
          className="card stack"
          key={editing.id}
          onSubmit={(e) => {
            const f = formValues(e);
            void action.run(async () => {
              await api(`/me/emergency-contacts/${editing.id}`, {
                method: 'PATCH',
                body: {
                  name: f.name,
                  relationship_label: f.relationship.trim() ? f.relationship.trim() : null,
                  phone_e164: f.phone,
                  is_primary: f.primary === 'on',
                },
              });
              await cache.invalidateQueries({ queryKey: ['api'] });
              setEditing(null);
            });
          }}
        >
          <h2>Editar contacto</h2>
          <label>
            Nombre
            <input name="name" required maxLength={120} defaultValue={editing.name} />
          </label>
          <label>
            Relación
            <input
              name="relationship"
              maxLength={40}
              placeholder="Familiar, amistad…"
              defaultValue={editing.relationship_label || ''}
            />
          </label>
          <label>
            Teléfono
            <input
              name="phone"
              type="tel"
              required
              maxLength={16}
              pattern="\\+[1-9][0-9]{7,14}"
              placeholder="+50588881234"
              defaultValue={editing.phone_e164 || editing.phone || ''}
            />
          </label>
          <label className="checkbox">
            <input name="primary" type="checkbox" defaultChecked={editing.is_primary} />
            Contacto principal
          </label>
          <Submit pending={action.pending}>Guardar cambios</Submit>
          <button
            type="button"
            className="button secondary"
            disabled={action.pending}
            onClick={() => setEditing(null)}
          >
            Cancelar
          </button>
        </form>
      )}
      {adding && (
        <form
          className="card stack"
          onSubmit={(e) => {
            const f = formValues(e);
            void action.run(async () => {
              await api('/me/emergency-contacts', {
                method: 'POST',
                body: {
                  id,
                  name: f.name,
                  phone_e164: f.phone,
                  relationship_label: f.relationship,
                  is_primary: f.primary === 'on',
                },
              });
              await cache.invalidateQueries({ queryKey: ['api'] });
              setAdding(false);
              setId(v7());
            });
          }}
        >
          <h2>Nuevo contacto</h2>
          <label>
            Nombre
            <input name="name" required maxLength={120} />
          </label>
          <label>
            Relación
            <input name="relationship" maxLength={40} placeholder="Familiar, amistad…" />
          </label>
          <label>
            Teléfono
            <input
              name="phone"
              type="tel"
              required
              pattern="\\+[1-9][0-9]{7,14}"
              placeholder="+50588881234"
            />
          </label>
          <label className="checkbox">
            <input name="primary" type="checkbox" />
            Contacto principal
          </label>
          <Submit pending={action.pending}>Guardar contacto</Submit>
        </form>
      )}
      {remove && (
        <Confirm
          title="¿Eliminar contacto?"
          close={() => setRemove(undefined)}
          pending={action.pending}
          confirm={() =>
            void action.run(async () => {
              await api(`/me/emergency-contacts/${remove}`, { method: 'DELETE' });
              await cache.invalidateQueries({ queryKey: ['api'] });
              if (editing?.id === remove) setEditing(null);
              setRemove(undefined);
            })
          }
        >
          Este contacto dejará de aparecer en tu lista SOS.
        </Confirm>
      )}
    </Page>
  );
}
function ReminderPreferences() {
  const query = useApiQuery<Preferences>('/me/notification-preferences');
  const schedule =
    useApiQuery<Collection<{ id: string; title: string; scheduled_at: string }>>(
      '/reminders/schedule',
    );
  const action = useAction();
  const cache = useQueryClient();
  const [saved, setSaved] = useState(false);
  return (
    <Page title="Tus recordatorios" description="Un aviso a tiempo hace la diferencia.">
      <ErrorNotice error={query.error} />
      <ErrorNotice error={action.error} />
      {saved && (
        <p className="notice success" role="status">
          Preferencias guardadas.
        </p>
      )}
      {query.isPending ? (
        <Loading />
      ) : (
        query.data && (
          <form
            className="stack"
            key={JSON.stringify(query.data)}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void action.run(async () => {
                await api('/me/notification-preferences', {
                  method: 'PATCH',
                  body: {
                    enabled_offsets: f.getAll('offset').map(Number),
                    preferred_time: f.get('preferred_time'),
                    push_enabled: f.has('push'),
                    local_enabled: f.has('local'),
                    in_app_enabled: f.has('in_app'),
                  },
                });
                await cache.invalidateQueries({ queryKey: ['api'] });
                setSaved(true);
              });
            }}
          >
            <fieldset className="card">
              <legend>¿Cuándo quieres recibir avisos?</legend>
              {[30, 15, 7, 1, 0].map((n) => (
                <label className="checkbox" key={n}>
                  <input
                    name="offset"
                    type="checkbox"
                    value={n}
                    defaultChecked={query.data.enabled_offsets.includes(n)}
                  />
                  {n === 0 ? 'El día del vencimiento' : `${n} días antes`}
                </label>
              ))}
            </fieldset>
            <label>
              Hora de Nicaragua
              <input
                type="time"
                name="preferred_time"
                required
                defaultValue={query.data.preferred_time}
              />
            </label>
            <div className="card stack">
              <label className="checkbox">
                <input name="in_app" type="checkbox" defaultChecked={query.data.in_app_enabled} />
                Centro de notificaciones
              </label>
              <label className="checkbox">
                <input name="push" type="checkbox" defaultChecked={query.data.push_enabled} />
                Notificaciones push
              </label>
              <label className="checkbox">
                <input name="local" type="checkbox" defaultChecked={query.data.local_enabled} />
                Programación local
              </label>
              <small>
                Guardar una preferencia no concede permisos del dispositivo. Push y avisos del
                sistema requieren la integración nativa configurada.
              </small>
            </div>
            <Submit pending={action.pending} />
          </form>
        )
      )}
      <div className="section-heading">
        <h2>Próximos avisos</h2>
      </div>
      <ErrorNotice error={schedule.error} />
      {schedule.isPending ? (
        <Loading />
      ) : schedule.data?.items.length ? (
        schedule.data.items.map((r) => (
          <Row
            key={r.id}
            title={r.title}
            subtitle={new Date(r.scheduled_at).toLocaleString('es-NI')}
          />
        ))
      ) : (
        !schedule.error && (
          <Empty title="No hay avisos programados">
            Cuando tengas documentos con fechas de vencimiento y recordatorios activos, aparecerán aquí.
          </Empty>
        )
      )}
    </Page>
  );
}
function Privacy() {
  const { purge } = useSession();
  const action = useAction();
  const [confirm, setConfirm] = useState(false);
  const navigate = useNavigate();
  return (
    <Page title="Privacidad y tus datos">
      <section className="card">
        <Icon name="shield" size={36} />
        <h2>Tú tienes el control</h2>
        <p>
          Puedes exportar tus datos o solicitar la eliminación de tu cuenta. Al salir, los datos
          privados de esta sesión se borran del dispositivo.
        </p>
      </section>
      <ErrorNotice error={action.error} />
      <button
        className="button secondary full"
        disabled={action.pending}
        onClick={() =>
          void action.run(async () => {
            const data = await api('/me/export');
            const json = JSON.stringify(data, null, 2);
            const filename = `registro-mis-datos-${new Date().toISOString().slice(0, 10)}.json`;
            if (Capacitor.isNativePlatform()) {
              const file = await Filesystem.writeFile({
                path: filename,
                data: json,
                directory: Directory.Cache,
                encoding: Encoding.UTF8,
              });
              await Share.share({
                title: 'Exportación de mis datos',
                files: [file.uri],
                dialogTitle: 'Guardar o compartir exportación',
              });
              return;
            }
            const exportFile = new File([json], filename, { type: 'application/json' });
            if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [exportFile] })) {
              await navigator.share({ title: 'Exportación de mis datos', files: [exportFile] });
              return;
            }
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
          })
        }
      >
        Exportar mis datos
      </button>
      <button className="button danger full" onClick={() => setConfirm(true)}>
        Eliminar mi cuenta
      </button>
      {confirm && (
        <Confirm
          title="¿Eliminar tu cuenta permanentemente?"
          close={() => setConfirm(false)}
          pending={action.pending}
          confirm={() =>
            void action.run(async () => {
              await api('/me', { method: 'DELETE' });
              purge();
              navigate('/bienvenida', { replace: true });
            })
          }
        >
          Se revocarán tus sesiones y se anonimizará tu identidad. Esta acción no se puede deshacer.
        </Confirm>
      )}
    </Page>
  );
}
function Sync() {
  const online = useOnline();
  const action = useAction();
  const [status, setStatus] = useState<{ protocol_version: number; supported: boolean } | null>(
    null,
  );
  const cache = useQueryClient();
  return (
    <Page title="Almacenamiento y conexión">
      <section className="card row">
        <span className="tile-icon">
          <Icon name={online ? 'check' : 'offline'} />
        </span>
        <div>
          <h2>{online ? 'Red disponible' : 'Sin conexión'}</h2>
          <p>
            {online
              ? 'Comprueba también la conexión con el servidor.'
              : 'Los cambios necesitan conexión para enviarse.'}
          </p>
        </div>
      </section>
      <ErrorNotice error={action.error} />
      <button
        className="button full"
        disabled={action.pending || !online}
        onClick={() =>
          void action.run(async () => {
            setStatus(await api(`/sync/status?device_id=${deviceId()}&client_version=${encodeURIComponent(APP_VERSION)}`));
            await cache.invalidateQueries({ queryKey: ['api'] });
          })
        }
      >
        Verificar servidor y actualizar datos
      </button>
      {status && (
        <p role="status" className="notice success">
          Servidor disponible · Protocolo {status.protocol_version} · Dispositivo{' '}
          {status.supported ? 'compatible' : 'no compatible'}.
        </p>
      )}
      <section className="card">
        <h2>Datos de esta sesión</h2>
        <p>
          Puedes consultar los datos ya cargados mientras la app permanezca abierta. Las escrituras
          y documentos adjuntos requieren internet.
        </p>
        <p>
          Al cerrar la sesión se purgan los datos privados. El almacenamiento offline persistente
          cifrado y la cola de mutaciones todavía necesitan su integración nativa.
        </p>
      </section>
    </Page>
  );
}
function Devices() {
  const query = useApiQuery<Collection<SessionDevice>>('/me/devices');
  const action = useAction();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const { purge } = useSession();
  const [revoking, setRevoking] = useState<string>();
  return (
    <Page title="Dispositivos conectados" description="Sesiones que tienen acceso a tu cuenta.">
      <ErrorNotice error={query.error} />
      <ErrorNotice error={action.error} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.items.length ? (
        <div className="stack">
          {query.data.items.map((device) => (
            <article className="card stack" key={device.id}>
              <div className="row">
                <span className="tile-icon"><Icon name="shield" /></span>
                <div className="row-text">
                  <h2>{device.device_label || (device.platform === 'web' ? 'Navegador web' : 'Dispositivo móvil')}</h2>
                  <small>
                    {device.platform === 'web' ? 'Web' : device.platform === 'ios' ? 'iPhone / iPad' : 'Android'}
                    {device.client_version ? ` · Versión ${device.client_version}` : ''}
                    {device.is_current ? ' · Este dispositivo' : ''}
                  </small>
                </div>
              </div>
              <small className="fine">
                Última actividad: {device.last_seen_at ? new Date(device.last_seen_at).toLocaleString('es-NI') : 'Sin registro'}
              </small>
              <button className="button secondary full" disabled={action.pending} onClick={() => setRevoking(device.id)}>
                {device.is_current ? 'Cerrar esta sesión' : 'Revocar acceso'}
              </button>
            </article>
          ))}
        </div>
      ) : (
        !query.error && <Empty title="No hay sesiones activas">Los dispositivos que inicien sesión aparecerán aquí.</Empty>
      )}
      {revoking && (
        <Confirm
          title={query.data?.items.find((device) => device.id === revoking)?.is_current ? '¿Cerrar esta sesión?' : '¿Revocar este dispositivo?'}
          close={() => setRevoking(undefined)}
          pending={action.pending}
          confirm={() => void action.run(async () => {
            const result = await api<{ is_current: boolean }>(`/me/devices/${revoking}`, { method: 'DELETE' });
            if (result.is_current) {
              purge();
              navigate('/bienvenida', { replace: true });
              return;
            }
            await cache.invalidateQueries({ queryKey: ['api'] });
            setRevoking(undefined);
          })}
        >
          El dispositivo perderá el acceso a la cuenta y sus tokens de sesión dejarán de ser válidos.
        </Confirm>
      )}
    </Page>
  );
}
function Permissions() {
  return (
    <Page title="Permisos de la aplicación">
      <section className="card">
        <h2>Documentos</h2>
        <p>
          La selección de archivos se solicita al adjuntar un documento. La app no accede a toda tu
          galería.
        </p>
        <h2>Notificaciones</h2>
        <p>
          La entrega push necesita configurar Firebase y el proyecto nativo. Por ahora puedes
          consultar los avisos dentro de la app.
        </p>
      </section>
    </Page>
  );
}
function Security() {
  const action = useAction();
  const { logout } = useSession();
  const [changed, setChanged] = useState(false);

  return (
    <Page title="Seguridad de tu sesión">
      <section className="card stack">
        <Icon name="shield" size={42} />
        <h2>Cambiar contraseña</h2>
        <p>Para cambiarla debes confirmar tu contraseña actual. Al guardar, se cerrarán las demás sesiones y tendrás que iniciar sesión nuevamente.</p>
        <ErrorNotice error={action.error} />
        {changed ? (
          <>
            <p role="status" className="notice success">La contraseña fue cambiada. Cierra esta sesión e ingresa con la contraseña nueva.</p>
            <button className="button full" onClick={() => void logout()}>Cerrar sesión</button>
          </>
        ) : (
          <form className="stack" onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            const currentPassword = String(data.get('current_password') || '');
            const newPassword = String(data.get('new_password') || '');
            const confirmation = String(data.get('confirm_password') || '');
            if (newPassword !== confirmation) return;
            void action.run(async () => {
              await api('/auth/email/password/change', {
                method: 'POST',
                body: { current_password: currentPassword, new_password: newPassword },
              });
              setChanged(true);
            });
          }}>
            <label>Contraseña actual
              <input name="current_password" type="password" required maxLength={128} autoComplete="current-password" />
            </label>
            <label>Nueva contraseña
              <input name="new_password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" />
            </label>
            <label>Confirmar nueva contraseña
              <input name="confirm_password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" />
            </label>
            <Submit pending={action.pending}>Actualizar contraseña</Submit>
          </form>
        )}
        <p className="fine">Las cuentas que acceden únicamente mediante OTP todavía no tienen una contraseña de correo que cambiar.</p>
        <Link to="/ajustes/privacidad" className="button secondary">Gestionar mis datos</Link>
      </section>
    </Page>
  );
}
