import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { enginesFromConfig, type EngineRequest } from '../../server/src/agent/llm.ts';
import { loadConfig } from '../../server/src/config.ts';

/** Mocked providers: these check our wire format and stream parsing, not model quality. */
let server: Server | undefined;
afterEach(() => { server?.close(); });
async function stub(sse: string): Promise<{ url: string; body: () => Record<string, unknown> }> {
  let seen = '';
  server = createServer((req, res) => { req.on('data', (d) => { seen += String(d); }); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(sse); }); });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, body: () => JSON.parse(seen) as Record<string, unknown> };
}
const request = (onText: (s: string) => void): EngineRequest => ({
  system: 'sys', onText, signal: new AbortController().signal, context: {} as never, tools: [{ name: 'search_dishes', description: 'd', inputSchema: { type: 'object', properties: {} } }],
  messages: [{ role: 'user', text: 'dosa' }, { role: 'assistant', text: '', calls: [{ id: 'a1', name: 'search_dishes', args: { query: 'dosa' } }] }, { role: 'tool', results: [{ id: 'a1', content: '{}', isError: false }] }],
});
const engine = (provider: string, url: string) => enginesFromConfig(loadConfig({ LLM_PROVIDER: provider, LLM_MODEL: provider === 'openai' ? 'some-model' : '', LLM_API_KEY: 'test', LLM_BASE_URL: url, LLM_FALLBACK_PROVIDER: 'rules' }));

describe('LLM adapters', () => {
  it('Anthropic: streams text, reads tool calls and usage', async () => {
    const ev = (e: { type: string } & Record<string, unknown>) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
    const s = await stub([
      ev({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 } } }),
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }), ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Looking' } }), ev({ type: 'content_block_stop', index: 0 }),
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'search_dishes', input: {} } }), ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":"dosa"}' } }), ev({ type: 'content_block_stop', index: 1 }),
      ev({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 7 } }), ev({ type: 'message_stop' }),
    ].join(''));
    const [main, backup] = engine('anthropic', s.url); let text = '';
    const r = await main!.reply(request((d) => { text += d; }));
    expect(text).toBe('Looking'); expect(r.calls).toEqual([{ id: 't1', name: 'search_dishes', args: { query: 'dosa' } }]); expect(r.usage).toEqual({ inputTokens: 15, outputTokens: 7, llmCalls: 1 });
    expect(s.body()).toMatchObject({ model: 'claude-haiku-5-5', stream: true, output_config: { effort: 'low' } }); expect(s.body()).not.toHaveProperty('temperature');
    expect((s.body().messages as { role: string }[]).map((m) => m.role)).toEqual(['user', 'assistant', 'user']); expect(backup!.label).toBe('rules');
  });
  it('OpenAI-compatible: joins split tool-call chunks', async () => {
    const ev = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`; const delta = (d: unknown) => ev({ id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta: d, finish_reason: null }] });
    const s = await stub(delta({ content: 'Hi' }) + delta({ tool_calls: [{ index: 0, id: 't1', function: { name: 'search_dishes', arguments: '{"qu' } }] }) + delta({ tool_calls: [{ index: 0, function: { arguments: 'ery":"dosa"}' } }] }) + ev({ id: 'c', choices: [], usage: { prompt_tokens: 11, completion_tokens: 4 } }) + 'data: [DONE]\n\n');
    const r = await engine('openai', s.url)[0]!.reply(request(() => {}));
    expect(r).toMatchObject({ text: 'Hi', calls: [{ id: 't1', name: 'search_dishes', args: { query: 'dosa' } }], usage: { inputTokens: 11, outputTokens: 4 } });
    expect((s.body().messages as { role: string }[]).map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
  });
  it('OpenAI-compatible: returns signed tool calls exactly as received', async () => {
    const signed = { id: 't1', type: 'function', function: { name: 'search_dishes', arguments: '{"query":"dosa"}' }, extra_content: { google: { thought_signature: 'sig' } } };
    const s = await stub(`data: ${JSON.stringify({ id: 'c', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, ...signed }] }, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
    const e = engine('openai', s.url)[0]!; const first = await e.reply(request(() => {}));
    expect(first.raw).toEqual([signed]);
    const s2 = await stub('data: [DONE]\n\n'); const next = engine('openai', s2.url)[0]!; const r = request(() => {});
    r.messages[1] = { role: 'assistant', text: '', calls: first.calls, raw: { engine: next.label, content: first.raw } };
    await next.reply(r);
    expect((s2.body().messages as { tool_calls?: unknown }[])[2]!.tool_calls).toEqual([signed]);
  });
  it('Gemini: keeps tool calls that arrive without an index', async () => {
    const call = (id: string, q: string) => `data: ${JSON.stringify({ id: 'c', choices: [{ index: 0, delta: { tool_calls: [{ id, type: 'function', function: { name: 'search_dishes', arguments: JSON.stringify({ query: q }) } }] } }] })}\n\n`;
    const s = await stub(`${call('a', 'dosa')}${call('b', 'idli')}data: [DONE]\n\n`);
    expect((await engine('openai', s.url)[0]!.reply(request(() => {}))).calls.map((c) => c.args.query)).toEqual(['dosa', 'idli']);
  });
  it('Gemini: marks tool calls made by another model, which it would otherwise refuse', async () => {
    const s = await stub('data: [DONE]\n\n');
    await engine('openai', `${s.url}/generativelanguage.googleapis.com`)[0]!.reply(request(() => {}));
    expect((s.body().messages as { tool_calls?: unknown[] }[])[2]!.tool_calls![0]).toMatchObject({ extra_content: { google: { thought_signature: 'skip_thought_signature_validator' } } });
  });
  it('treats blank prices as unknown, not free', () => { expect(loadConfig({ LLM_INPUT_USD_PER_MTOK: '' }).LLM_INPUT_USD_PER_MTOK).toBeUndefined(); });
  it('uses main, backup, then offline, and skips a provider without a key', () => {
    const env = { LLM_PROVIDER: 'openai', LLM_MODEL: 'grok', LLM_API_KEY: 'k', LLM_BASE_URL: 'https://a.example/v1', LLM_FALLBACK_PROVIDER: 'openai', LLM_FALLBACK_MODEL: 'gemini', LLM_FALLBACK_API_KEY: 'k', LLM_FALLBACK_BASE_URL: 'https://b.example/v1' };
    const labels = (o: Record<string, string>) => enginesFromConfig(loadConfig({ ...env, ...o })).map((e) => e.label);
    expect(labels({})).toEqual(['openai:grok', 'openai:gemini', 'rules']);
    expect(labels({ LLM_API_KEY: '' })).toEqual(['openai:gemini', 'rules']);
    expect(labels({ LLM_FALLBACK_PROVIDER: 'none' })).toEqual(['openai:grok']);
  });
});
