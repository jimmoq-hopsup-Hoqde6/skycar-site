// The "How Skycar works" film. It names the warranty and a text alert that aren't live yet, so only the test
// and demo sites show it. A missing or misspelt SKYCAR_ENV hides it too, unlike getPublicEnvironment().
export const FILM = { bucket: 'films', path: 'how-skycar-works-1.mp4', linkSeconds: 60 * 60 };

export function howItWorksShown(env) { return env.SKYCAR_ENV === 'staging' || env.SKYCAR_ENV === 'demo'; }

/** Sends the player to a private link that stops working after an hour. The storage service answers the ranges Safari needs. */
export async function filmResponse({ env, client }) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };
  if (!howItWorksShown(env)) return new Response(null, { status: 404, headers });
  try {
    const { data, error } = await client().storage.from(FILM.bucket).createSignedUrl(FILM.path, FILM.linkSeconds);
    if (error || !data?.signedUrl) throw new Error('film link unavailable');
    return new Response(null, { status: 302, headers: { ...headers, Location: data.signedUrl } });
  } catch {
    console.error(JSON.stringify({ event: 'how_it_works_film_unavailable' }));
    return new Response(null, { status: 503, headers });
  }
}
