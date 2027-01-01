import { API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readTechnicianPay } from '../../domain/technician/pay.mjs';
import { technicianFault } from './http.mjs';

/** `read()` returns `{ account, data }` for the signed-in technician only. */
export const createPayHandler = (read, options = {}) => async request => {
  const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianPay, async () => {
    const result = await read();
    let data;
    try { data = readTechnicianPay(result.data); } catch { throw technicianFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': result.account } });
  }, options);
  response.headers.set('Vary', 'Cookie');
  return response;
};
