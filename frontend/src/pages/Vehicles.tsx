import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { v7 } from 'uuid';
import { api, uploadVehiclePhoto } from '../api';
import { useSession } from '../session';
import {
  Confirm,
  date,
  Empty,
  ErrorNotice,
  formValues,
  Icon,
  Loading,
  Page,
  Row,
  Status,
  Submit,
  useAction,
  useApiQuery,
} from '../ui';
import type { Collection, DocumentRecord, Policy, Vehicle } from '../models';
export function Dashboard() {
  const { user } = useSession();
  const query = useInfiniteQuery({
    queryKey: ['api', user?.id ?? 'public', '/vehicles?limit=50'],
    queryFn: ({ pageParam, signal }) =>
      api<Collection<Vehicle>>(
        `/vehicles?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.has_more && lastPage.next_cursor ? lastPage.next_cursor : undefined,
  });
  const vehicles = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Page
      title="Tu vehículo, al día"
      description="Un lugar para todo lo que importa."
      back={false}
      action={
        <Link className="icon-button primary" aria-label="Agregar vehículo" to="/vehiculos/nuevo">
          <Icon name="plus" />
        </Link>
      }
    >
      <section className="hero-card">
        <div>
          <span className="eyebrow light">MI ESPACIO VEHICULAR</span>
          <h2>
            Más tranquilidad.
            <br />
            Menos pendientes.
          </h2>
          <p>Cuida lo que te mueve, {user?.display_name.split(' ')[0]}.</p>
        </div>
        <Icon name="car" size={90} />
      </section>
      <div className="quick-actions">
        <Link to="/vehiculos/nuevo">
          <Icon name="car" />
          <span>Agregar vehículo</span>
        </Link>
      </div>
      <div className="section-heading">
        <h2>Mis vehículos</h2>
        <span className="count">{vehicles.length}</span>
      </div>
      <ErrorNotice error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : vehicles.length ? (
        <div className="stack">
          {vehicles.map((v) => (
            <VehicleCard key={v.id} vehicle={v} />
          ))}
        </div>
      ) : (
        !query.error && (
          <Empty
            title="Aquí comienza tu garaje"
            to="/vehiculos/nuevo"
            label="Registrar mi primer vehículo"
          >
            Agrega tu vehículo y organiza sus documentos y fechas importantes.
          </Empty>
        )
      )}
      {query.hasNextPage && (
        <button
          className="button secondary full"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? 'Cargando vehículos…' : 'Cargar más vehículos'}
        </button>
      )}
      <Link to="/recordatorios" className="card reminder-cta">
        <span className="tile-icon">
          <Icon name="bell" />
        </span>
        <div>
          <strong>Que no se te pase una fecha</strong>
          <p>Configura tus recordatorios de vencimiento.</p>
        </div>
        <Icon name="chevron" />
      </Link>
    </Page>
  );
}
function VehicleCard({ vehicle: v }: { vehicle: Vehicle }) {
  return (
    <Link className="card vehicle-card" to={`/vehiculos/${v.id}`}>
      <div className="vehicle-art">
        {v.photo_url ? (
          <img src={v.photo_url} alt={`${v.brand} ${v.model}`} />
        ) : (
          <Icon name="car" size={64} />
        )}
        <span className="vehicle-year">{v.model_year}</span>
      </div>
      <div className="vehicle-info">
        <div>
          <h3>{v.alias || `${v.brand} ${v.model}`}</h3>
          <p>
            {v.brand} {v.model}
          </p>
          <span className="plate">{v.plate}</span>
        </div>
        <span className="round-arrow">
          <Icon name="arrow" size={20} />
        </span>
      </div>
    </Link>
  );
}
export function VehicleDetail() {
  const { id } = useParams();
  const vehicle = useApiQuery<Vehicle>(`/vehicles/${id}`);
  const docs = useApiQuery<Collection<DocumentRecord>>(`/vehicles/${id}/documents`);
  const policies = useApiQuery<Collection<Policy>>(`/vehicles/${id}/policies`);
  const action = useAction();
  const [confirm, setConfirm] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const navigate = useNavigate();
  const cache = useQueryClient();
  return (
    <Page
      title={vehicle.data?.alias || 'Mi vehículo'}
      action={
        <Link className="text-button" to={`/vehiculos/${id}/editar`}>
          Editar
        </Link>
      }
    >
      <ErrorNotice error={vehicle.error} />
      {vehicle.isPending ? (
        <Loading />
      ) : (
        vehicle.data && (
          <>
            <VehicleCard vehicle={vehicle.data} />
            <div className="facts">
              <div>
                <small>Color</small>
                <strong>{vehicle.data.color || 'Sin especificar'}</strong>
              </div>
              <div>
                <small>Kilometraje</small>
                <strong>{vehicle.data.mileage_km?.toLocaleString('es-NI') ?? '—'} km</strong>
              </div>
            </div>
            <form
              className="card stack"
              onSubmit={(event) => {
                event.preventDefault();
                void action.run(async () => {
                  if (!photoFile) throw new Error('Selecciona una fotografía.');
                  await uploadVehiclePhoto(id!, photoFile);
                  await cache.invalidateQueries({ queryKey: ['api'] });
                  setPhotoFile(null);
                });
              }}
            >
              <div>
                <strong>{vehicle.data.photo_url ? 'Cambiar fotografía' : 'Agregar fotografía'}</strong>
                <p className="fine">La fotografía aparecerá en la tarjeta de tu vehículo.</p>
              </div>
              <label>
                Seleccionar imagen
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  required
                  onChange={(event) => setPhotoFile(event.target.files?.[0] || null)}
                />
              </label>
              <small>JPG, PNG o WEBP. El límite predeterminado es 5 MB; el servidor aplica el límite configurado.</small>
              <Submit pending={action.pending}>
                {vehicle.data.photo_url ? 'Subir nueva fotografía' : 'Subir fotografía'}
              </Submit>
            </form>
          </>
        )
      )}
      <ErrorNotice error={action.error} />

      <div className="section-heading">
        <h2>Documentos</h2>
        <Link to={`/vehiculos/${id}/documentos/nuevo`} className="text-button">
          + Agregar
        </Link>
      </div>
      <ErrorNotice error={docs.error} />
      {docs.isPending ? (
        <Loading />
      ) : docs.data?.items.length ? (
        <div className="stack">
          {docs.data.items.map((d) => (
            <Row
              key={d.id}
              title={d.title}
              subtitle={`Vence: ${date(d.valid_until)}`}
              to={`/documentos/${d.id}`}
            >
              <Status value={d.status} />
            </Row>
          ))}
        </div>
      ) : (
        !docs.error && (
          <Empty title="Sin documentos todavía">
            Agrega circulación, revisión técnica o póliza.
          </Empty>
        )
      )}

      <div className="section-heading">
        <h2>Historial de pólizas</h2>
        <Link to={`/vehiculos/${id}/polizas/nueva`} className="text-button">
          + Registrar o renovar
        </Link>
      </div>
      <ErrorNotice error={policies.error} />
      {policies.isPending ? (
        <Loading />
      ) : policies.data?.items.length ? (
        <div className="stack">
          {policies.data.items.map((policy) => (
            <Row
              key={policy.id}
              icon="shield"
              title={`${policy.insurer?.name || policy.other_insurer_name || 'Aseguradora'} · ${policy.policy_number}`}
              subtitle={`Vigencia: ${date(policy.valid_from)} – ${date(policy.valid_until)} · ${policy.history_status === 'active' ? 'Activa' : 'Archivada'}`}
              to={`/vehiculos/${id}/polizas/${policy.id}`}
            >
              <Status value={policy.status} />
            </Row>
          ))}
        </div>
      ) : (
        !policies.error && (
          <Empty title="Sin pólizas registradas">
            Aquí aparecerá la póliza vigente y el historial de renovaciones.
          </Empty>
        )
      )}

      <button className="text-button danger-text full" onClick={() => setConfirm(true)}>
        Eliminar vehículo
      </button>
      {confirm && (
        <Confirm
          title="¿Eliminar este vehículo?"
          close={() => setConfirm(false)}
          pending={action.pending}
          confirm={() =>
            void action.run(async () => {
              await api(`/vehicles/${id}`, { method: 'DELETE' });
              await cache.invalidateQueries({ queryKey: ['api'] });
              navigate('/inicio', { replace: true });
            })
          }
        >
          Se eliminarán el vehículo y sus documentos asociados. Esta acción no se puede deshacer.
        </Confirm>
      )}
    </Page>
  );
}
export function VehicleForm() {
  const { id } = useParams();
  const query = useApiQuery<Vehicle>(`/vehicles/${id}`, Boolean(id));
  const brands = useApiQuery<Collection<{ id: string; name: string }>>('/catalogs/vehicle-brands');
  const [brandSelection, setBrandSelection] = useState<string>();
  const brandItems = brands.data?.items ?? [];
  const brandChoice = brandSelection ?? (id ? query.data?.brand_id || '__custom' : '');
  const selectedBrand = brandItems.find((item) => item.id === brandChoice);
  const modelsPath = brandChoice && brandChoice !== '__custom'
    ? `/catalogs/vehicle-models?brand_id=${encodeURIComponent(brandChoice)}`
    : '/catalogs/vehicle-models';
  const models = useApiQuery<Collection<{ id: string; name: string; brand_id: string; vehicle_category: string }>>(
    modelsPath,
    Boolean(brandChoice && brandChoice !== '__custom'),
  );
  const modelItems = models.data?.items ?? [];
  const [modelSelection, setModelSelection] = useState<string>();
  const modelChoice = modelSelection ?? (id ? query.data?.model_id || '__custom' : '');
  const selectedModel = modelItems.find((item) => item.id === modelChoice);
  const action = useAction();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [newId] = useState(() => v7());
  const customBrand = brandChoice === '__custom';
  const customModel = customBrand || modelChoice === '__custom';

  return (
    <Page
      title={id ? 'Editar vehículo' : 'Agregar vehículo'}
      description="Los datos que necesitas, siempre contigo."
    >
      <ErrorNotice error={query.error} />
      <ErrorNotice error={brands.error} />
      <ErrorNotice error={models.error} />
      <ErrorNotice error={action.error} />
      {id && query.isPending ? (
        <Loading />
      ) : (
        (!id || query.data) && (
          <form
            className="stack"
            key={query.data?.id || 'new'}
            onSubmit={(event) => {
              const f = formValues(event);
              void action.run(async () => {
                const body = {
                  plate: f.plate,
                  brand: f.brand,
                  model: f.model,
                  brand_id: f.brand_id && f.brand_id !== '__custom' ? f.brand_id : null,
                  model_id: f.model_id && f.model_id !== '__custom' ? f.model_id : null,
                  model_year: Number(f.model_year),
                  vehicle_type: f.vehicle_type,
                  vin: f.vin.trim() ? f.vin.trim().toUpperCase().replace(/\s+/g, '') : null,
                  ...(f.nickname ? { nickname: f.nickname } : {}),
                  ...(f.color ? { color: f.color } : {}),
                  ...(f.mileage_km ? { mileage_km: Number(f.mileage_km) } : {}),
                };
                await api(`/vehicles${id ? `/${id}` : ''}`, {
                  method: id ? 'PATCH' : 'POST',
                  body: id ? body : { id: newId, ...body },
                });
                await cache.invalidateQueries({ queryKey: ['api'] });
                navigate(id ? `/vehiculos/${id}` : '/inicio', { replace: true });
              });
            }}
          >
            <div className="form-intro">
              <Icon name="car" size={44} />
              <span>Tu próximo viaje empieza aquí.</span>
            </div>
            <label>
              Placa
              <input
                name="plate"
                required
                minLength={3}
                maxLength={16}
                defaultValue={query.data?.plate}
                placeholder="M123456"
                autoCapitalize="characters"
              />
            </label>
            <label>
              Marca
              <select
                name="brand_id"
                required
                value={brandChoice}
                onChange={(event) => {
                  setBrandSelection(event.target.value);
                  setModelSelection('');
                }}
              >
                <option value="">Selecciona una marca</option>
                {brandItems.map((brand) => (
                  <option key={brand.id} value={brand.id}>{brand.name}</option>
                ))}
                {id && query.data?.brand_id && !brandItems.some((item) => item.id === query.data?.brand_id) && (
                  <option value={query.data.brand_id}>{query.data.brand} (actual)</option>
                )}
                <option value="__custom">Otra marca o no aparece</option>
              </select>
              {customBrand ? (
                <input
                  name="brand"
                  required
                  maxLength={80}
                  defaultValue={query.data?.brand || ''}
                  placeholder="Escribe la marca"
                />
              ) : (
                <input type="hidden" name="brand" value={selectedBrand?.name || query.data?.brand || ''} />
              )}
            </label>
            <label>
              Modelo
              <select
                name="model_id"
                required
                value={modelChoice}
                disabled={!brandChoice || brandChoice === '__custom' || models.isPending}
                onChange={(event) => setModelSelection(event.target.value)}
              >
                <option value="">Selecciona un modelo</option>
                {modelItems.map((model) => (
                  <option key={model.id} value={model.id}>{model.name}</option>
                ))}
                {id && query.data?.model_id && !modelItems.some((item) => item.id === query.data?.model_id) && (
                  <option value={query.data.model_id}>{query.data.model} (actual)</option>
                )}
                <option value="__custom">Otro modelo o no aparece</option>
              </select>
              {customModel ? (
                <input
                  name="model"
                  required
                  maxLength={100}
                  defaultValue={query.data?.model || ''}
                  placeholder="Escribe el modelo"
                />
              ) : (
                <input type="hidden" name="model" value={selectedModel?.name || query.data?.model || ''} />
              )}
            </label>
            <div className="form-grid">
              <label>
                Año
                <input
                  name="model_year"
                  type="number"
                  required
                  min={1950}
                  max={new Date().getFullYear() + 1}
                  defaultValue={query.data?.model_year || new Date().getFullYear()}
                />
              </label>
              <label>
                Tipo
                <select name="vehicle_type" defaultValue={query.data?.vehicle_type || 'automobile'}>
                  <option value="automobile">Automóvil</option>
                  <option value="motorcycle">Motocicleta</option>
                  <option value="pickup">Camioneta</option>
                  <option value="truck">Camión</option>
                  <option value="bus">Bus</option>
                  <option value="other">Otro</option>
                </select>
              </label>
            </div>
            <label>
              VIN / Número de chasis <span className="fine">(opcional)</span>
              <input
                name="vin"
                maxLength={32}
                minLength={5}
                pattern="[A-HJ-NPR-Z0-9]{5,32}"
                autoCapitalize="characters"
                defaultValue={query.data?.vin || ''}
                placeholder="Ej. 3N1AB7AP8KY123456"
              />
              <small className="fine">Se guarda cifrado. Déjalo vacío si no tienes este dato.</small>
            </label>
            <label>
              Nombre de tu vehículo <span className="fine">(opcional)</span>
              <input
                name="nickname"
                maxLength={80}
                defaultValue={query.data?.alias || ''}
                placeholder="Mi camioneta"
              />
            </label>
            <div className="form-grid">
              <label>
                Color
                <input name="color" maxLength={40} defaultValue={query.data?.color || ''} />
              </label>
              <label>
                Kilometraje
                <input
                  name="mileage_km"
                  type="number"
                  min={0}
                  step={1}
                  defaultValue={query.data?.mileage_km ?? ''}
                />
              </label>
            </div>
            <Submit pending={action.pending}>
              {id ? 'Guardar cambios' : 'Registrar vehículo'}
            </Submit>
          </form>
        )
      )}
    </Page>
  );
}
