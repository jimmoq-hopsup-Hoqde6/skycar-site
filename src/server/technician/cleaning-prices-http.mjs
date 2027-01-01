import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readCleaningPrices, readCleaningPricesCommand } from '../../domain/care/cleaning.mjs';

const MAX_BODY = 4096;

export function cleaningPricesFault(code) {
  const errors = {
    UNAUTHENTICATED: [401, 'Sign in with your linked technician account.'],
    FORBIDDEN: [403, 'An active linked technician account is required.'],
    VALIDATION_FAILED: [400, 'Check your prices. Each one must be between $20 and $5,000.'],
    CSRF_FAILED: [403, 'Save your prices from Skycar.'],
  };
  const [status, message] = errors[code] || [503, 'Your prices could not be loaded or saved. Please try again.'];
  return new ApiFault(Object.hasOwn(errors, code) ? code : 'TECHNICIAN_UNAVAILABLE', status, message);
}

/** `read()` and `save(prices, account)` return `{ account, data }` for the signed-in technician only. */
export function createCleaningPricesHandlers(dependencies, options = {}) {
  const boundary = async (request, action) => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianCleaningPrices, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const reply = result => {
    let data;
    try { data = readCleaningPrices(result.data); } catch { throw cleaningPricesFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': result.account } });
  };
  return {
    read: request => boundary(request, async () => reply(await dependencies.read())),
    save: request => boundary(request, async () => {
      if (!isTrustedWriteOrigin(request, options.origin)) throw cleaningPricesFault('CSRF_FAILED');
      const account = request.headers.get('x-skycar-account');
      if (!account || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
        Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw cleaningPricesFault('VALIDATION_FAILED');
      let prices;
      try {
        const body = await request.text();
        if (body.length > MAX_BODY) throw new Error();
        prices = readCleaningPricesCommand(JSON.parse(body));
      } catch { throw cleaningPricesFault('VALIDATION_FAILED'); }
      return reply(await dependencies.save(prices, account));
    }),
  };
}
