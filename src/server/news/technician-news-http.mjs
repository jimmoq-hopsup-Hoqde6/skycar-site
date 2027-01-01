import { checkPost, readPosts, readTechnicianNews } from '../../domain/news/technician-news.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = 'Check your news, then try again.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t open the technician news.'],
  NOT_FOUND: [404, 'This news has been taken down.'],
  VALIDATION_FAILED: [400, INVALID],
};

export function newsFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('NEWS_UNAVAILABLE', 503, 'The news could not be loaded or saved. Please try again.');
}

/** `read()` returns `{ account, data }` for a technician. `list`, `save` and `remove` are for Skycar staff. */
export function createTechnicianNewsHandlers(dependencies, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const checked = (read, data) => { try { return read(data); } catch { throw newsFault('UNAVAILABLE'); } };
  return {
    read: request => boundary(request, API_ROUTE_TEMPLATES.technicianNews, async () => {
      const { account, data } = await dependencies.read();
      return apiResult(checked(readTechnicianNews, data), { headers: { 'X-Skycar-Account': account } });
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianNews, async () => apiResult({ posts: checked(readPosts, await dependencies.list()) })),
    change: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianNews, async () => {
      const { action, id, ...input } = strictObject(await readJson(request, INVALID), ['action', 'id', 'kind', 'audience', 'areas', 'title', 'body', 'link', 'ends_on'], INVALID);
      if (typeof id !== 'string' || !UUID.test(id)) throw newsFault('VALIDATION_FAILED');
      if (action === 'remove' && !Object.keys(input).length) { await dependencies.remove(id); return apiResult({ removed: true }); }
      if (action !== 'save') throw newsFault('VALIDATION_FAILED');
      const { errors: fieldErrors, post } = checkPost(input);
      if (!post) throw new ApiFault('VALIDATION_FAILED', 400, INVALID, { fieldErrors });
      await dependencies.save(id, post);
      return apiResult({ saved: true });
    }),
  };
}
