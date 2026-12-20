// Provider adapter for the OpenAI Chat Completions format, which DeepSeek, OpenAI and most other
// providers accept. It turns a conversation into their request and their server-sent events into
// neutral events: { type: 'text' }, { type: 'tool' } once a call's arguments are complete, and
// { type: 'usage' }. Models on this path write their text before their tool calls, in one round.

import { ProviderError, TOOL_RESULT } from './errors.js';

/**
 * @typedef {{ role: 'user', content: string }
 *   | { role: 'assistant', content: string, calls: { id: string, name: string, input: object }[] }} Turn
 */

/** @param {Turn[]} turns @param {string | null} context */
function toMessages(system, turns, context) {
  const lastUser = turns.findLastIndex((t) => t.role === 'user');
  const messages = [{ role: 'system', content: system }];
  turns.forEach((turn, i) => {
    if (turn.role === 'user') messages.push({ role: 'user', content: turn.content });
    else {
      messages.push({
        role: 'assistant',
        content: turn.content,
        ...(turn.calls.length && {
          tool_calls: turn.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })),
        }),
      });
      for (const c of turn.calls) messages.push({ role: 'tool', tool_call_id: c.id, content: TOOL_RESULT });
    }
    // The page state follows the visitor's latest message, so everything before it stays cacheable.
    if (i === lastUser && context) messages.push({ role: 'system', content: context });
  });
  return messages;
}

async function* serverSentData(body) {
  let buffer = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (data && data !== '[DONE]') yield data;
    }
  }
  const last = buffer.startsWith('data:') ? buffer.slice(5).trim() : '';
  if (last && last !== '[DONE]') yield last;
}

/**
 * @param {{ apiKey: string, baseUrl: string, model: string, reasoningEffort?: string, temperature?: string,
 *   maxOutputTokens: number }} config
 */
export function createOpenAIProvider(config) {
  return {
    name: `openai-format:${config.model}`,
    textFirst: true,

    /** Answers one turn in one model call. Yields neutral events; throws ProviderError when the provider refuses the request. */
    async *streamAnswer({ system, turns, context, tools, signal }) {
      const res = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model,
          messages: toMessages(system, turns, context),
          tools: tools.map((t) => ({ type: 'function', function: t })),
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: config.maxOutputTokens,
          ...(config.temperature && { temperature: Number(config.temperature) }),
          ...(config.reasoningEffort && { reasoning_effort: config.reasoningEffort }),
        }),
        signal,
      });
      if (!res.ok || !res.body) throw new ProviderError(res.status, (await res.text().catch(() => '')).slice(0, 500));

      // Tool-call pieces are grouped by their index. Gemini leaves the index out and sends each call
      // whole, so, as in the Vercel AI SDK's streaming tool-call tracker, a piece that carries a
      // function name starts a new call and one without continues the last call.
      const calls = new Map(); // key → { id, name, args }
      let lastKey;
      let usage; // some providers repeat the running usage on every chunk; the last one is the total
      for await (const data of serverSentData(res.body)) {
        let event;
        try {
          event = JSON.parse(data);
        } catch {
          console.error('assistant: unreadable stream line', data.slice(0, 200));
          continue;
        }
        if (event.usage) usage = event.usage;
        const delta = event.choices?.[0]?.delta;
        if (delta?.content) yield { type: 'text', text: delta.content };
        for (const part of delta?.tool_calls ?? []) {
          const key = part.index ?? (part.function?.name || lastKey === undefined ? `call-${calls.size}` : lastKey);
          const call = calls.get(key) ?? { id: '', name: '', args: '' };
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name += part.function.name;
          if (part.function?.arguments) call.args += part.function.arguments;
          calls.set(key, call);
          lastKey = key;
        }
      }
      if (usage) {
        yield { type: 'usage', input: usage.prompt_tokens ?? 0, cached: usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0, output: usage.completion_tokens ?? 0 };
      }
      for (const call of calls.values()) { // insertion order: the order the calls arrived
        yield { type: 'tool', id: call.id, name: call.name, args: call.args };
      }
    },
  };
}
