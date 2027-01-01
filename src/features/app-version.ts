// A page that stays open during an update keeps its old code, and can't always read the new server's answers (docs/APP_VERSION.md).
const own = process.env.NEXT_PUBLIC_APP_VERSION ?? '';
const KEY = 'skycar-reloaded-for';
let newest = '';

/** Every answer says which version the server is. */
export function noteVersion(response: Response) { newest = response.headers.get('X-Skycar-Version') || newest; }

/** Call when an answer couldn't be read. Opens the page again when it is older than the server, once for each new version. */
export function reloadOldPage() {
  if (!own || !newest || newest === own) return false;
  try {
    if (sessionStorage.getItem(KEY) === newest) return false;
    sessionStorage.setItem(KEY, newest);
  } catch { return false; } // Without a memory it could reload for ever.
  window.location.reload();
  return true;
}
