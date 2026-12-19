// The conversation the browser sends, checked and rebuilt for the model. The browser keeps the
// history (this function has no database); an assistant turn comes back with the course picks and
// chips it showed, and those are replayed as the same tool calls, with stable ids, so the request
// prefix stays identical from one turn to the next and the provider can serve it from cache.
import { createHash } from 'node:crypto';
import { MAX_PICKS, MAX_REASON_CHARS, cleanText, sanitizeSuggestions } from './presentation.js';

export const MAX_MESSAGES = 16; // the last eight exchanges carry enough context for a support chat
export const MAX_CHARS = 1200; // per message

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

// A call's id comes from what was said and shown, so it is the same on every request while the turn
// is in the window (the cache needs that), and a repeat of an identical turn gets a suffix (Claude
// rejects two tool calls with one id).
function uniqueIds(turns) {
  const seen = new Map();
  return turns.map((turn) => {
    if (turn.role !== 'assistant') return turn;
    const calls = turn.calls.map((call) => {
      const base = `call_${hash(`${call.name}\n${turn.content}\n${JSON.stringify(call.input)}`)}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      return { ...call, id: count === 1 ? base : `${base}_${count}` };
    });
    return { ...turn, calls };
  });
}

function assistantCalls(message, courseIds) {
  const calls = [];
  const picks = (Array.isArray(message.picks) ? message.picks : [])
    .filter((p) => courseIds.has(p?.course_id))
    .slice(0, MAX_PICKS)
    .map((p) => ({ course_id: p.course_id, reason: cleanText(p.reason, MAX_REASON_CHARS) }));
  const suggestions = sanitizeSuggestions({ suggestions: message.suggestions });
  if (picks.length) calls.push({ name: 'present_courses', input: { picks } });
  if (suggestions.length) calls.push({ name: 'present_suggestions', input: { suggestions } });
  return calls;
}

/**
 * @param {unknown} input the `messages` field of the request
 * @param {Set<string>} courseIds
 * @returns {import('./providers/openai.js').Turn[] | null} null when the request has no question to answer
 */
export function cleanTurns(input, courseIds) {
  if (!Array.isArray(input)) return null;
  const turns = input
    .slice(-MAX_MESSAGES)
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
    .map((m) => {
      const content = m.content.trim().slice(0, MAX_CHARS);
      return m.role === 'user' ? { role: 'user', content } : { role: 'assistant', content, calls: assistantCalls({ ...m, content }, courseIds) };
    })
    .filter((t) => t.content || t.calls?.length);
  // The window must open on a question: providers reject a conversation that starts with a reply.
  const start = turns.findIndex((t) => t.role === 'user');
  if (start < 0 || turns.at(-1)?.role !== 'user' || !turns.at(-1).content) return null;
  return uniqueIds(turns.slice(start));
}
