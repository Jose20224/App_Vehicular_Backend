export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}
export interface Profile {
  id: string;
  display_name: string;
  phone: string | null;
  email: string | null;
  email_verified_at?: string | null;
  role: string;
}
export interface Vehicle {
  id: string;
  plate: string;
  brand_id?: string | null;
  brand: string;
  model_id?: string | null;
  model: string;
  vin?: string | null;
  model_year: number;
  vehicle_type: string;
  alias: string | null;
  color: string | null;
  mileage_km: number | null;
  photo_status?: string | null;
  photo_url?: string | null;
}
export interface DocumentRecord {
  id: string;
  vehicle_id: string;
  title: string;
  document_type: string;
  issuer_name: string | null;
  valid_from: string | null;
  valid_until: string | null;
  original_file_name?: string | null;
  status: string | null;
  file_status: string;
  insurance_policy_id?: string | null;
}
export interface Policy {
  id: string;
  policy_number: string;
  insurer: { name: string } | null;
  other_insurer_name: string | null;
  valid_from: string;
  valid_until: string;
  status: 'vigente' | 'por_vencer' | 'vencido';
  history_status: 'active' | 'archived';
  previous_policy_id: string | null;
  archived_at: string | null;
  currency: string;
  premium: string | null;
  deductible: string | null;
  claims_phone: string | null;
  document: DocumentRecord | null;
}
export interface Collection<T> {
  items: T[];
  count?: number;
  has_more?: boolean;
  next_cursor?: string | null;
}
export interface CatalogItem {
  id: string;
  name: string;
  brand_id?: string;
  vehicle_category?: string;
  phone?: string;
  phone_e164?: string;
}
export interface Workshop {
  id: string;
  slug: string;
  name: string;
  description?: string;
  address_reference_text?: string;
  address?: string;
  distance_meters?: number | null;
  is_open_now?: boolean;
  sponsored?: boolean;
  patrocinado?: boolean;
  rating_average?: number | string | null;
  rating_count?: number;
  latitude?: number | null;
  longitude?: number | null;
  photos?: { url: string }[];
  services?: { id: string; name: string; estimated_price?: string }[];
  service_offerings?: {
    id: string;
    name: string;
    price_min: number;
    price_max: number;
    currency: string;
    price_status: string;
  }[];
  weekly_schedule?: Record<string, unknown>;
}
export interface Review {
  id: string;
  rating: number;
  comment: string | null;
  author?: { display_name: string };
  created_at: string;
  owner_reply?: { body: string } | string | null;
}
export interface Contact {
  id: string;
  name: string;
  phone_e164?: string;
  phone?: string;
  relationship_label?: string;
  is_primary: boolean;
}
export interface Assistance {
  id: string;
  status: string;
  issue_description: string;
  address_reference_text: string;
  created_at: string;
  provider?: { name: string } | null;
}
export interface SessionDevice {
  id: string;
  platform: 'android' | 'ios' | 'web';
  device_label: string | null;
  client_version: string | null;
  last_seen_at: string | null;
  created_at: string;
  is_current: boolean;
}
export interface AppNotification {
  id: string;
  reminder_id?: string | null;
  document_id?: string | null;
  lead_time_days?: number;
  title?: string | null;
  description?: string | null;
  body?: string | null;
  read_at?: string | null;
  created_at: string;
}
export interface Preferences {
  enabled_offsets: number[];
  preferred_time: string;
  push_enabled: boolean;
  local_enabled: boolean;
  in_app_enabled: boolean;
}
export interface Ad {
  id?: string;
  campaign_id?: string;
  title?: string;
  headline?: string;
  description?: string;
  expires_at: string;
  patrocinado: boolean;
  target_url?: string;
  workshop_id?: string;
}
