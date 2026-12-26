export type Application = {
  status: 'pending' | 'approved' | 'declined'; contact_name: string; phone: string; abn: string; business_name: string;
  description: string; services: string[]; postcodes: string[]; insurer: string; insurance_policy_number: string;
  insurance_valid_until: string; applicant_kind?: 'business' | 'contractor'; revision: number; submitted_at: string; decision_note: string | null;
};
export type TechnicianApplicationInput = Pick<Application, 'applicant_kind'> & Record<string, unknown>;
export type ReviewApplication = Application & { id: string; email: string | null; photo_id?: string | null };

export class ApplicationApiError extends Error {
  constructor(message: string, public status: number, public fieldErrors: Record<string, string> = {}) { super(message); }
}

/** Sends JSON, or a photo as it is. */
export async function applicationApi(path: string, body?: object) {
  let response: Response;
  let envelope: { data?: unknown; error?: { message?: unknown; fieldErrors?: Record<string, string> } };
  try {
    response = await fetch(path, {
      cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(20000),
      ...(body ? { method: 'POST', ...(body instanceof File ? { headers: { 'Content-Type': 'image/jpeg' }, body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } : {}),
    });
    envelope = await response.json();
  } catch { throw new ApplicationApiError('We couldn’t reach Skycar. Check your connection and try again.', 0); }
  if (!response.ok) throw new ApplicationApiError(typeof envelope.error?.message === 'string' ? envelope.error.message : 'Please try again.', response.status, envelope.error?.fieldErrors);
  return envelope.data;
}

export function isApplication(value: unknown): value is Application {
  const item = value as Application | null;
  return !!item && typeof item === 'object' && ['pending', 'approved', 'declined'].includes(item.status)
    && [item.contact_name, item.phone, item.abn, item.business_name, item.description, item.insurer, item.insurance_policy_number, item.insurance_valid_until, item.submitted_at].every(text => typeof text === 'string')
    && [item.services, item.postcodes].every(list => Array.isArray(list) && list.every(text => typeof text === 'string'))
    && [undefined, 'business', 'contractor'].includes(item.applicant_kind)
    && Number.isInteger(item.revision) && (item.decision_note === null || typeof item.decision_note === 'string');
}
export const serviceNames = (services: string[]) => services.map(service => service === 'repair' ? 'Repair' : 'Cleaning').join(' and ');
