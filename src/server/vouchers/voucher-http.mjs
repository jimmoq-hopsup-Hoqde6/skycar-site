import { isVoucherToken, readVoucherOrder } from '../../domain/vouchers/voucher.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { isCheckoutSessionId } from './voucher-core.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INVALID = 'Check the voucher details.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  VOUCHERS_CLOSED: [403, 'Gift vouchers aren’t on sale right now.'],
  NOT_FOUND: [404, 'We couldn’t find that voucher.'],
  VALIDATION_FAILED: [400, INVALID],
  VOUCHER_USED: [409, 'This voucher is on a booking or has been used, so it can’t be refunded here.'],
  RATE_LIMITED: [429, 'Too many tries. Please wait an hour and try again.'],
};

export function voucherFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('VOUCHERS_UNAVAILABLE', 503, 'Gift vouchers aren’t available just now. Please try again soon.');
}

/** `dependencies` hold the Stripe and database calls; see vouchers.ts. */
export function createVoucherHandlers(dependencies, options = {}) {
  const boundary = (request, route, action) => withApiBoundary(request, route, async () => {
    try { return await action(); } catch (error) { throw error instanceof ApiFault ? error : voucherFault('UNAVAILABLE'); }
  }, options);
  return {
    /** Order a voucher: returns Stripe's checkout secret. */
    start: request => boundary(request, API_ROUTE_TEMPLATES.vouchers, async () => {
      const body = strictObject(await readJson(request, INVALID), ['amount_cents', 'recipient_name', 'buyer_name', 'buyer_email', 'recipient_email', 'message'], INVALID);
      if (!dependencies.onSale()) throw voucherFault('VOUCHERS_CLOSED');
      const { order, fieldErrors } = readVoucherOrder(body, { emailOn: dependencies.emailOn() });
      if (!order) throw new ApiFault('VALIDATION_FAILED', 400, INVALID, { fieldErrors });
      return apiResult({ client_secret: await dependencies.start(order, request) });
    }),
    // Works with sales switched off too: someone may have just paid.
    /** Back from Stripe: returns the private link token once the order is paid. */
    confirm: request => boundary(request, API_ROUTE_TEMPLATES.vouchers, async () => {
      const session = new URL(request.url).searchParams.get('session');
      if (!isCheckoutSessionId(session)) throw voucherFault('VALIDATION_FAILED');
      return apiResult(await dependencies.confirmReturn(session));
    }),
    view: request => boundary(request, API_ROUTE_TEMPLATES.voucherView, async () => {
      const { token } = strictObject(await readJson(request, INVALID), ['token'], INVALID);
      const voucher = isVoucherToken(token) ? await dependencies.view(token) : null;
      if (!voucher) throw voucherFault('NOT_FOUND');
      return apiResult(voucher);
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsVouchers, async () => {
      const search = new URL(request.url).searchParams.get('search');
      return apiResult({ vouchers: await dependencies.list(search ? search.slice(0, 254) : null) }, { headers: { Vary: 'Cookie' } });
    }),
    refund: request => boundary(request, API_ROUTE_TEMPLATES.operationsVouchers, async () => {
      const { id, reason } = strictObject(await readJson(request, INVALID), ['id', 'reason'], INVALID);
      if (typeof id !== 'string' || !UUID.test(id) || (reason !== undefined && typeof reason !== 'string')) throw voucherFault('VALIDATION_FAILED');
      return apiResult({ status: await dependencies.refund(id, reason ?? null) }, { headers: { Vary: 'Cookie' } });
    }),
  };
}
