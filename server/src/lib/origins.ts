/**
 * Turns CLIENT_ORIGIN into the list of browser origins allowed to call this
 * API (REST and Socket.io). It takes one origin or several separated by
 * commas, so the app keeps working on every address it is served from - for
 * example its custom domain and its original vercel.app address.
 *
 * An origin never ends in a slash, so a trailing one (an easy slip when
 * pasting a URL into a dashboard) is dropped rather than silently failing
 * every CORS check.
 */
export function parseOrigins(value: string): string[] {
  const origins = value
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return [...new Set(origins)];
}
