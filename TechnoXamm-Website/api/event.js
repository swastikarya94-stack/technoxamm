// POST /api/event: one anonymous usage event from the assistant widget (see api/_lib/events.js),
// written to the function log as a single JSON line: `assistant event {...}`. Nothing else is stored.
import { json, isAllowedOrigin, withCors, preflight } from './_lib/http.js';
import { cleanEvent } from './_lib/events.js';

async function handle(request) {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!isAllowedOrigin(request)) return json(403, { error: 'Not allowed.' });
  const event = cleanEvent(await request.json().catch(() => null));
  if (!event) return json(400, { error: 'Unknown event.' });
  console.log(`assistant event ${JSON.stringify({ ...event, at: new Date().toISOString() })}`);
  return new Response(null, { status: 204 });
}

export default {
  async fetch(request) {
    try {
      return withCors(request, await handle(request));
    } catch (err) {
      console.error('assistant: event failed', err);
      return json(500, { error: 'Could not record the event.' });
    }
  },
};
