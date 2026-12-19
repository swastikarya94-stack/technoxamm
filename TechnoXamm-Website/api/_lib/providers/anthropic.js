// Provider adapter for Claude, through Anthropic's official SDK. Same neutral events as the
// OpenAI-format adapter: { type: 'text' }, { type: 'tool' }, { type: 'usage' }.
//
// The Claude 5.5 models return text written beside a tool call as a hidden thinking block, so a reply
// that shows cards or chips takes two rounds: the presentation calls first, then the reply's text in a
// round that calls no tool (anthropics/commerce-agents, docs/deployment.md, "Earlier models"). Thinking
// is always on for these models; effort is the control, and a chat reply runs at low.
import Anthropic from '@anthropic-ai/sdk';
import { ProviderError, TOOL_RESULT } from './errors.js';

const MAX_ROUNDS = 3; // cards and chips, then text; a third round is forced to text only
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * Rebuilds the conversation in the 5.5 shape: each earlier reply's cards and chips as tool calls with
 * their results, then its text. Messages of the same role are folded together, and the page state
 * follows the visitor's latest message as a mid-conversation system message.
 * @param {import('./openai.js').Turn[]} turns @param {string | null} context
 */
export function toAnthropicMessages(turns, context) {
  const messages = [];
  const push = (role, blocks) => {
    const last = messages.at(-1);
    if (last?.role === role) messages[messages.length - 1] = { role, content: [...last.content, ...blocks] };
    else messages.push({ role, content: blocks });
  };
  const lastUser = turns.findLastIndex((t) => t.role === 'user');
  turns.forEach((turn, i) => {
    if (turn.role === 'user') push('user', [{ type: 'text', text: turn.content }]);
    else {
      if (turn.calls.length) {
        push('assistant', turn.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })));
        push('user', turn.calls.map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: TOOL_RESULT })));
      }
      if (turn.content) push('assistant', [{ type: 'text', text: turn.content }]);
    }
    if (i === lastUser && context) messages.push({ role: 'system', content: context });
  });
  return messages;
}

const usageEvent = (u) => {
  const read = u.cache_read_input_tokens ?? 0;
  const written = u.cache_creation_input_tokens ?? 0;
  return { type: 'usage', input: (u.input_tokens ?? 0) + read + written, cached: read, written, output: u.output_tokens ?? 0 };
};

/**
 * @param {{ apiKey: string, model: string, effort: string, thinking?: string, fallbacks: boolean,
 *   maxOutputTokens: number }} config
 */
export function createAnthropicProvider(config) {
  const client = new Anthropic({ apiKey: config.apiKey });
  const api = config.fallbacks ? client.beta.messages : client.messages;

  return {
    name: `anthropic:${config.model}`,
    textFirst: false,

    /** Answers one turn in up to three model calls. Yields neutral events; throws ProviderError. */
    async *streamAnswer({ system, turns, context, tools, signal }) {
      const messages = toAnthropicMessages(turns, context);
      const toolDefs = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters, eager_input_streaming: true }));

      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const stream = api.stream(
          {
            model: config.model,
            max_tokens: config.maxOutputTokens,
            system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
            tools: toolDefs,
            messages,
            output_config: { effort: config.effort },
            ...(config.thinking && { thinking: { type: config.thinking } }),
            ...(round === MAX_ROUNDS && { tool_choice: { type: 'none' } }),
            ...(config.fallbacks && { betas: [FALLBACK_BETA], fallbacks: 'default' }),
          },
          { signal },
        );
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield { type: 'text', text: event.delta.text };
        }
        const message = await stream.finalMessage();
        yield usageEvent(message.usage);

        // A refusal can cut a tool call off mid-input, and so can max_tokens: show neither.
        if (message.stop_reason === 'refusal') throw new ProviderError('refusal', JSON.stringify(message.stop_details ?? null));
        const calls = message.content.filter((block) => block.type === 'tool_use');
        if (message.stop_reason === 'max_tokens' && calls.length) throw new ProviderError('max_tokens', 'a tool input was cut off');
        for (const call of calls) yield { type: 'tool', id: call.id, name: call.name, args: call.input };
        if (message.stop_reason !== 'tool_use' || !calls.length) return;

        // The round's content goes back unchanged (its thinking is signed), with a result per call.
        messages.push({ role: 'assistant', content: message.content });
        messages.push({ role: 'user', content: calls.map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: TOOL_RESULT })) });
      }
    },
  };
}
