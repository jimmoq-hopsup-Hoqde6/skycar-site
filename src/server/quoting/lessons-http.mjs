// GET /api/v1/quoting/lessons: what the separate AI quoting service learns from (#204).
// The database function decides every field, so no customer details can be added here by accident.
import { createHash, timingSafeEqual } from 'node:crypto';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const PAGE = 200;
const digest = value => createHash('sha256').update(value).digest();

export function lessonsHandler({ key, connect }, options) {
  return request => withApiBoundary(request, API_ROUTE_TEMPLATES.quotingLessons, async () => {
    // Same secret as the app's calls to the service. Closed until it is set to something long.
    if (!key || key.length < 24 || !timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${key}`))) {
      throw new ApiFault('UNAUTHENTICATED', 401, 'A valid service key is required.');
    }
    const query = new URL(request.url).searchParams, after = query.get('after');
    if ([...query.keys()].some(name => name !== 'after') || query.getAll('after').length > 1 || (after !== null && !/^[0-9a-f]{32}$/.test(after))) {
      throw new ApiFault('VALIDATION_FAILED', 400, 'Use only the "next" value from the previous page.');
    }
    const { data, error } = await connect().rpc('care_quoting_lessons', { p_after: after, p_limit: PAGE });
    if (error || !Array.isArray(data)) throw new ApiFault('LESSONS_UNAVAILABLE', 503, 'Learning data is unavailable.');
    return apiResult({ lessons: data, next: data.length === PAGE ? data.at(-1).lesson_id : null });
  }, options);
}
