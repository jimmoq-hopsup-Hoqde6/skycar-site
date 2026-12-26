export type Vehicle = {
  id: string; make: string; model: string; variant: string | null; year: number | null;
  registration: string | null; registration_state: string | null;
  year_to?: number | null; body_style?: string | null; colour?: string | null; revision: number;
  archived_at: string | null; created_at: string; updated_at: string;
};
export type Page<T> = { items: T[]; nextCursor: string | null };
export type HistoryEvent = { id: string; event_type: string; occurred_at: string; source: string; payload: Record<string, unknown> };
export type CarDetails = { fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric' | 'lpg' | null; transmission: 'automatic' | 'manual' | null; vin: string | null; rego_expires_on: string | null; service_due_on: string | null; service_due_km: number | null;
  insurance_cover: 'comprehensive' | 'third_party_fire_theft' | 'third_party' | null; insurer: string | null; insurance_renews_on: string | null };
export type CarEntry = { id: string; kind: 'odometer' | 'service' | 'reminder' | 'note'; on_date: string | null; km: number | null; body: string | null; done_at: string | null; created_at: string };
export type CarFile = { id: string; purpose: 'vehicle_original' | 'vehicle_document'; mime_type: string; size_bytes: number; label: string | null; created_at: string };
export type CarPageData = { vehicle: Vehicle; details: CarDetails | null; entries: CarEntry[]; files: CarFile[]; history: Page<HistoryEvent> };
export class ApiError extends Error {
  constructor(public code: string, message: string, public fieldErrors: Record<string, string> = {}, public retryable = false) { super(message); }
}
async function garageResponse<T>(path: string, init: RequestInit = {}): Promise<{ data: T; meta?: { accountId?: string } }> {
  let response: Response;
  try { response = await fetch(`/api/v1/garage/vehicles${path}`, { ...init, cache: 'no-store', credentials: 'same-origin' }); }
  catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('NETWORK_ERROR', 'Unable to connect. Check your connection and try again.', {}, true);
  }
  let body;
  try { body = await response.json(); }
  catch { throw new ApiError('NETWORK_ERROR', 'Unable to read the response. Please try again.', {}, true); }
  if (!response.ok) throw new ApiError(body.error?.code ?? 'INTERNAL_ERROR', body.error?.message ?? 'Please try again.', body.error?.fieldErrors, body.error?.retryable ?? response.status >= 500);
  return body;
}
export async function garageApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await garageResponse<T>(path, init)).data;
}
export async function garageAccountPage(path: string, init: RequestInit = {}) {
  const result = await garageResponse<Page<Vehicle>>(path, init);
  return { page: result.data, accountId: verifiedAccount(result.meta) };
}
export async function garageCarRead(vehicleId: string, signal: AbortSignal) {
  const result = await garageResponse<CarPageData>(`/${encodeURIComponent(vehicleId)}/car`, { signal });
  return { data: result.data, account: verifiedAccount(result.meta) };
}
function verifiedAccount(meta?: { accountId?: string }) {
  const accountId = meta?.accountId;
  if (typeof accountId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)) {
    throw new ApiError('ACCOUNT_UNVERIFIED', 'We could not verify your account. Try loading your Garage again.', {}, true);
  }
  return accountId;
}
