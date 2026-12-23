import { applicationApi } from '@/features/technician/application-api';

export { ApplicationApiError as BusinessApiError } from '@/features/technician/application-api';
export const businessApi = applicationApi;
export type Business = {
  status: 'pending' | 'approved' | 'declined'; kind: string; business_name: string; abn: string;
  contact_name: string; phone: string; revision: number; submitted_at: string; decision_note: string | null;
};
export type ReviewBusiness = Business & { id: string; email: string | null; cars: number };

export function isBusiness(value: unknown): value is Business {
  const item = value as Business | null;
  return !!item && typeof item === 'object' && ['pending', 'approved', 'declined'].includes(item.status)
    && [item.kind, item.business_name, item.abn, item.contact_name, item.phone, item.submitted_at].every(text => typeof text === 'string')
    && Number.isInteger(item.revision) && (item.decision_note === null || typeof item.decision_note === 'string');
}
