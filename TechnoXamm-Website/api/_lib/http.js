// Small HTTP helpers shared by the assistant's endpoints.

export const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// Sites allowed to use the API from another origin, e.g. a demo of the page hosted elsewhere:
// ALLOWED_ORIGINS is a comma-separated list such as "https://example.github.io". Empty by default,
// so only the site's own pages can call it.
function allowedOrigins() {
  return new Set((process.env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean));
}

const isListed = (origin) => Boolean(origin) && allowedOrigins().has(origin);

// Other websites must not be able to use these endpoints from a visitor's browser.
export function isAllowedOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin || isListed(origin)) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false; // "null" and other unreadable origins
  }
}

/** Adds the CORS header a listed origin needs to read the response. */
export function withCors(request, response) {
  const origin = request.headers.get('origin');
  if (!isListed(origin)) return response;
  response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.append('Vary', 'Origin');
  return response;
}

/** Answers the browser's CORS preflight for a listed origin; refuses everyone else. */
export function preflight(request) {
  if (!isListed(request.headers.get('origin'))) return new Response(null, { status: 403 });
  return withCors(request, new Response(null, {
    status: 204,
    headers: { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' },
  }));
}
