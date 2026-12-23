import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { CartView, ConversationState, Profile } from '../../../shared/types.ts';
import type { TextFacts } from '../commerce/lexicon.ts';
import type { Config } from '../config.ts';
import { rulesEngine } from './rules.ts';

export interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface ToolOutcome { call: ToolCall; ok: boolean; data: Record<string, unknown> }

/** Provider-neutral transcript for one turn. `raw` keeps native blocks (such as thinking) for replay to the same provider. */
export type TurnMessage =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; calls: ToolCall[]; raw?: { engine: string; content: unknown } }
  | { role: 'tool'; results: { id: string; content: string; isError: boolean }[] };

export interface TurnContext { message: string; facts: TextFacts; state: ConversationState; cart: CartView; profile: Profile; outcomes: ToolOutcome[] }
export interface EngineRequest { system: string; messages: TurnMessage[]; tools: ToolSpec[]; context: TurnContext; onText: (delta: string) => void; signal: AbortSignal }
export interface EngineReply { text: string; calls: ToolCall[]; usage: { inputTokens: number; outputTokens: number; llmCalls: number }; raw?: unknown }
export interface Engine { label: string; model: string; reply(req: EngineRequest): Promise<EngineReply> }

const MAX_OUTPUT_TOKENS = 4000;

function anthropicEngine(model: string, apiKey: string, baseURL: string, maxRetries: number): Engine {
  const client = new Anthropic({ ...(apiKey ? { apiKey } : {}), ...(baseURL ? { baseURL } : {}), timeout: 45_000, maxRetries });
  const label = `anthropic:${model}`;
  return {
    label, model,
    async reply({ system, messages, tools, onText, signal }) {
      const stream = client.messages.stream({
        model, max_tokens: MAX_OUTPUT_TOKENS, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        ...(/haiku-4/.test(model) ? {} : { output_config: { effort: 'low' as const } }),
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Tool.InputSchema })),
        messages: messages.map((m): Anthropic.MessageParam => {
          if (m.role === 'user') return { role: 'user', content: m.text };
          if (m.role === 'tool') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content, is_error: r.isError })) };
          if (m.raw?.engine === label) return { role: 'assistant', content: m.raw.content as Anthropic.ContentBlockParam[] };
          return { role: 'assistant', content: [...(m.text ? [{ type: 'text' as const, text: m.text }] : []), ...m.calls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.args }))] };
        }),
      }, { signal });
      stream.on('text', onText);
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new Error('model declined the request');
      // Tool calls are only complete when the model stopped to use them.
      const calls = msg.stop_reason === 'tool_use' ? msg.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> }] : [])) : [];
      const u = msg.usage;
      return { text: msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''), calls, raw: msg.content, usage: { inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens, llmCalls: 1 } };
    },
  };
}

type WireCall = OpenAI.ChatCompletionMessageFunctionToolCall & { extra_content?: unknown };
/** Gemini's documented placeholder for tool calls that another model made earlier in the turn. */
const FOREIGN_CALL = { google: { thought_signature: 'skip_thought_signature_validator' } };

/** Works with any OpenAI-compatible URL, such as Groq, Gemini or Ollama. */
function openaiEngine(model: string, apiKey: string, baseURL: string, maxRetries: number): Engine {
  const client = new OpenAI({ apiKey: apiKey || 'not-needed', ...(baseURL ? { baseURL } : {}), timeout: 45_000, maxRetries });
  const label = `openai:${model}`;
  const isGemini = baseURL.includes('generativelanguage.googleapis.com');
  return {
    label, model,
    async reply({ system, messages, tools, onText, signal }) {
      const stream = await client.chat.completions.create({
        model, stream: true, stream_options: { include_usage: true }, tools: tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
        messages: [{ role: 'system', content: system }, ...messages.flatMap((m): OpenAI.ChatCompletionMessageParam[] => {
          if (m.role === 'user') return [{ role: 'user', content: m.text }];
          if (m.role === 'tool') return m.results.map((r) => ({ role: 'tool' as const, tool_call_id: r.id, content: r.content }));
          // Gemini signs its tool calls and refuses them without the signature, so our own calls go back as received.
          const own = m.raw?.engine === label ? (m.raw.content as WireCall[]) : null;
          const calls = own ?? m.calls.map((c, i): WireCall => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) }, ...(isGemini && i === 0 ? { extra_content: FOREIGN_CALL } : {}) }));
          return [{ role: 'assistant', content: m.text || null, ...(calls.length ? { tool_calls: calls } : {}) }];
        })],
      }, { signal });
      let text = '';
      const parts: { id: string; name: string; args: string; extra?: unknown }[] = [];
      const usage = { inputTokens: 0, outputTokens: 0, llmCalls: 1 };
      for await (const chunk of stream) {
        if (chunk.usage) { usage.inputTokens = chunk.usage.prompt_tokens; usage.outputTokens = chunk.usage.completion_tokens; }
        const delta = chunk.choices[0]?.delta;
        if (delta?.content) { text += delta.content; onText(delta.content); }
        for (const c of delta?.tool_calls ?? []) {
          // Gemini leaves out the index: there, a new id means a new call.
          const at = (c.index as number | undefined) ?? (c.id ? parts.length : Math.max(0, parts.length - 1));
          const p = (parts[at] ??= { id: '', name: '', args: '' });
          if (c.id) p.id = c.id;
          if (c.function?.name) p.name += c.function.name;
          if (c.function?.arguments) p.args += c.function.arguments;
          if ('extra_content' in c) p.extra = c.extra_content;
        }
      }
      const raw = parts.filter(Boolean).map((p, i): WireCall => ({ id: p.id || `call_${i}`, type: 'function', function: { name: p.name, arguments: p.args || '{}' }, ...(p.extra ? { extra_content: p.extra } : {}) }));
      return { text, calls: raw.map((c) => ({ id: c.id, name: c.function.name, args: safeJson(c.function.arguments) })), usage, raw };
    },
  };
}

function safeJson(s: string): Record<string, unknown> {
  try { const v: unknown = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return { _invalid_json: true }; }
}

function make(kind: Config['LLM_PROVIDER'] | 'none', model: string, key: string, url: string, retries: number): Engine | null {
  if (kind === 'none') return null;
  if (kind === 'rules') return rulesEngine;
  if (kind === 'anthropic') return anthropicEngine(model || 'claude-haiku-5-5', key, url, retries);
  if (!model) throw new Error('A model name is required when the provider is "openai"');
  if (!key && !/\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) { console.warn(`No API key for ${model}, so it is not used.`); return null; }
  return openaiEngine(model, key, url, retries);
}

/**
 * In order of use: main, backup, then the offline engine, so Genie still answers when both providers are down.
 * With a backup there are no retries: when one provider is busy or rate limited, the next answers at once.
 */
export function enginesFromConfig(c: Config, retries = c.LLM_FALLBACK_PROVIDER === 'none' ? 1 : 0): Engine[] {
  const main = make(c.LLM_PROVIDER, c.LLM_MODEL, c.LLM_API_KEY, c.LLM_BASE_URL, retries);
  const backup = make(c.LLM_FALLBACK_PROVIDER, c.LLM_FALLBACK_MODEL, c.LLM_FALLBACK_API_KEY, c.LLM_FALLBACK_BASE_URL, retries);
  const last = c.LLM_FALLBACK_PROVIDER === 'none' && main ? null : rulesEngine;
  const all = [main, backup, last].filter((e) => e !== null);
  return all.filter((e, i) => all.findIndex((x) => x.label === e.label) === i);
}
