// POST /api/chat: { messages, context } → a stream of JSON lines for the widget:
//   {"t":"text","v":"…"}     part of the answer's text
//   {"t":"courses","items":[…]} course cards, facts joined from the page (api/_lib/presentation.js)
//   {"t":"chips","items":[…]}   follow-up suggestions
//   {"t":"done"} or {"t":"error","message":"…"}
// The provider is a setting: any OpenAI-format API (DeepSeek by default), or Claude through
// Anthropic's SDK with AI_PROVIDER=anthropic. Switching provider means changing environment
// variables, not this code.
import { readFile } from 'node:fs/promises';
import { pageToKnowledge, linkTargets } from './_lib/knowledge.js';
import { extractCourses } from './_lib/courses.js';
import { buildSystemPrompt } from './_lib/prompt.js';
import { buildContextMessage } from './_lib/context.js';
import { presentationTools, enrichCourses, sanitizeSuggestions } from './_lib/presentation.js';
import { cleanTurns } from './_lib/turns.js';
import { ipAddress } from '@vercel/functions';
import { json, isAllowedOrigin, withCors, preflight } from './_lib/http.js';
import { createChatLimiter, waitBeforeMessage, describeWait } from './_lib/limiter.js';
import { createOpenAIProvider } from './_lib/providers/openai.js';
import { createAnthropicProvider } from './_lib/providers/anthropic.js';
import { ProviderError } from './_lib/providers/errors.js';

const UPSTREAM_TIMEOUT_MS = 30_000; // time allowed for the whole answer
const UNAVAILABLE = 'The assistant is not available right now.';

function createProvider(env) {
  if (env.AI_PROVIDER === 'anthropic') {
    if (!env.ANTHROPIC_API_KEY) return null;
    const model = env.ANTHROPIC_MODEL ?? 'claude-opus-5-5';
    return createAnthropicProvider({
      apiKey: env.ANTHROPIC_API_KEY,
      model,
      effort: env.ANTHROPIC_EFFORT ?? 'low',
      thinking: env.ANTHROPIC_THINKING || undefined, // e.g. 'disabled' on Haiku 5.5; Opus 5.5 always thinks
      // Server-side fallback re-runs a declined request on another model; Haiku 5.5 has none.
      fallbacks: (env.ANTHROPIC_FALLBACKS ?? (model.includes('haiku') ? 'off' : 'default')) === 'default',
      maxOutputTokens: 4000, // thinking counts towards it
    });
  }
  if (!env.AI_API_KEY) return null;
  return createOpenAIProvider({
    apiKey: env.AI_API_KEY,
    baseUrl: (env.AI_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: env.AI_MODEL ?? 'deepseek-flash',
    // DeepSeek defaults to thinking mode; 'none' turns it off for fast replies. Set it empty for
    // providers that reject the parameter.
    reasoningEffort: env.AI_REASONING_EFFORT ?? 'none',
    temperature: env.AI_TEMPERATURE ?? '0.3',
    maxOutputTokens: 700, // a short answer plus the cards and chips
  });
}

const provider = createProvider(process.env);
const limiter = createChatLimiter(process.env.REDIS_URL);

let site; // built once per instance: the page only changes with a new deployment

async function loadPage(request) {
  try {
    return await readFile(new URL('../index.html', import.meta.url), 'utf8');
  } catch {
    const res = await fetch(new URL('/', request.url));
    if (!res.ok) throw new Error(`could not load the page for the assistant: ${res.status}`);
    return res.text();
  }
}

async function getSite(request) {
  if (site) return site;
  const html = await loadPage(request);
  const knowledge = pageToKnowledge(html);
  const targets = linkTargets(knowledge);
  const courses = extractCourses(html);
  site = {
    system: buildSystemPrompt(knowledge, targets, { textFirst: provider.textFirst }),
    tools: presentationTools(courses.map((c) => c.id)),
    courses: new Map(courses.map((c) => [c.id, c])),
    sections: new Map(targets.filter((t) => !t.href.startsWith('#course:')).map((t) => [t.href.slice(1), t.label])),
  };
  return site;
}

function logUsage(u) {
  const share = u.input ? Math.round((u.cached / u.input) * 100) : 0;
  const written = u.written ? ` written=${u.written}` : '';
  console.log(`assistant usage: ${provider.name} input=${u.input} cached=${u.cached} (${share}%)${written} output=${u.output}`);
}

// Runs the model and turns its events into lines for the widget. One set of cards and one set of chips
// per reply; a later duplicate call is ignored, and course ids the page does not have are dropped.
async function answer({ turns, context, site, signal, send }) {
  let shownCourses = false;
  let shownChips = false;
  let wroteText = false;
  for await (const event of provider.streamAnswer({ system: site.system, turns, context, tools: site.tools, signal })) {
    if (event.type === 'text') {
      wroteText = true;
      send({ t: 'text', v: event.text });
    } else if (event.type === 'usage') logUsage(event);
    else if (event.type === 'tool' && event.name === 'present_courses' && !shownCourses) {
      const { items, dropped } = enrichCourses(event.args, site.courses);
      if (dropped.length) console.warn('assistant: dropped unknown course ids', dropped);
      if (items.length) send({ t: 'courses', items });
      shownCourses = items.length > 0;
    } else if (event.type === 'tool' && event.name === 'present_suggestions' && !shownChips) {
      const items = sanitizeSuggestions(event.args);
      if (items.length) send({ t: 'chips', items });
      shownChips = items.length > 0;
    }
  }
  if (!wroteText && !shownCourses) throw new Error('the model returned no answer');
}

async function handle(request) {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!isAllowedOrigin(request)) return json(403, { error: 'Not allowed.' });

  const wait = await waitBeforeMessage(limiter, ipAddress(request) ?? 'unknown');
  if (wait) {
    return new Response(JSON.stringify({ error: `Too many messages at once. Please try again in ${describeWait(wait)}.` }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': String(Math.ceil(wait / 1000)) },
    });
  }

  if (!provider) {
    console.error('assistant: no provider key set (AI_API_KEY, or ANTHROPIC_API_KEY with AI_PROVIDER=anthropic)');
    return json(503, { error: UNAVAILABLE });
  }
  const body = await request.json().catch(() => null);
  const s = await getSite(request);
  const turns = cleanTurns(body?.messages, new Set(s.courses.keys()));
  if (!turns) return json(400, { error: 'Please type a question.' });
  const context = buildContextMessage(body?.context, { sections: s.sections, courses: s.courses });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // After the visitor leaves, the stream is cancelled and further lines have nowhere to go.
      const send = (line) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // stream already closed by the client
        }
      };
      try {
        await answer({ turns, context, site: s, signal, send });
        send({ t: 'done' });
      } catch (err) {
        if (err instanceof ProviderError) console.error('assistant: provider error', err.status, err.detail);
        else console.error('assistant: answer failed', err);
        send({ t: 'error', message: UNAVAILABLE });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export default {
  async fetch(request) {
    try {
      return withCors(request, await handle(request));
    } catch (err) {
      console.error('assistant: request failed', err);
      return json(500, { error: UNAVAILABLE });
    }
  },
};
