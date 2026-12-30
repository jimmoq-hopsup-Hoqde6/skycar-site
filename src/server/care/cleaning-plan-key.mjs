import { createHmac } from 'node:crypto';

/** The same visit with the same details always gets the same key, so asking twice never sends two requests. */
export function nextVisitKey(secret, planId, visits, payload) {
  const hex = createHmac('sha256', secret).update(`skycar:cleaning-visit:v1:${planId}:${visits}:${JSON.stringify(payload)}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The next request: what was sent last time, with the contact details as the customer last saved them. */
export function nextVisitPayload(source) {
  const base = source.payload ?? {}, details = source.details ?? {};
  const pick = name => (typeof details[name] === 'string' && details[name].trim()) || base[name];
  return {
    name: pick('name'), ...(source.payload ? { email: base.email, vehicle: base.vehicle } : {}), phone: pick('phone'), suburb: pick('suburb'), postcode: pick('postcode'),
    service: 'cleaning', description: source.description, preferred_window: 'flexible', consent: true,
  };
}
