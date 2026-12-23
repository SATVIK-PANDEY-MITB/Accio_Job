import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AgentEvent } from '../shared/types.ts';
import { createGenie } from '../server/src/agent/genie.ts';
import type { Engine } from '../server/src/agent/llm.ts';
import { rulesEngine } from '../server/src/agent/rules.ts';
import { createApp } from '../server/src/app.ts';
import { loadConfig } from '../server/src/config.ts';
import { openDatabase, type Database } from '../server/src/db/client.ts';
import { seedIfEmpty } from '../server/src/db/seed.ts';

export interface TestServer { url: string; database: Database; close(): Promise<void> }

/** Real HTTP server on a random port. Uses TEST_DATABASE_URL when set, otherwise an in-memory Postgres (PGlite). */
export async function startServer(opts: { engines?: Engine[]; env?: Record<string, string> } = {}): Promise<TestServer> {
  const database = await openDatabase({ url: process.env.TEST_DATABASE_URL || undefined });
  await seedIfEmpty(database.db);
  let port = 0;
  const genie = createGenie({ db: database.db, engines: opts.engines ?? [rulesEngine], mcpUrl: () => `http://127.0.0.1:${port}/mcp` });
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: '', RATE_LIMIT_ENABLED: 'false', ...opts.env });
  const server: Server = createServer(createApp({ db: database.db, config, genie }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, database, close: async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await database.close(); } };
}

export interface Persona { diet?: string; allergens?: string[]; city?: string; budget?: number }
export async function evalToken(url: string, p: Persona = {}): Promise<string> {
  const res = await fetch(`${url}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bangalore', ...p }) });
  if (!res.ok) throw new Error(`eval token: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { token: string }).token;
}

export class Mcp {
  private readonly client: Client;
  private constructor(client: Client) { this.client = client; }
  static async connect(url: string, token: string): Promise<Mcp> {
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return new Mcp(client);
  }
  static as = async (url: string, p: Persona = {}): Promise<Mcp> => Mcp.connect(url, await evalToken(url, p));
  tools = async () => (await this.client.listTools()).tools;
  /** Returns the structured result, or `{ error }` when the tool refused. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const r = await this.client.callTool({ name, arguments: args });
    const text = (r.content as { text?: string }[])[0]?.text ?? '';
    if (!r.isError) return r.structuredContent;
    try { return JSON.parse(text) as unknown; } catch { return { error: { code: 'INPUT', message: text } }; }
  }
  close = () => this.client.close();
}

export interface ChatTurn { text: string; events: AgentEvent[]; conversationId: string; tools: string[]; awaiting: 'first' | 'second' | null; cards: Extract<AgentEvent, { type: 'card' }>['card'][]; done: Extract<AgentEvent, { type: 'done' }> }
/** Sends one message through the streaming chat endpoint and collects the events. */
export async function chat(url: string, token: string, message: string, conversationId?: string): Promise<ChatTurn> {
  const res = await fetch(`${url}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ message, conversationId }) });
  const events = (await res.text()).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as AgentEvent);
  const done = events.find((e) => e.type === 'done');
  if (!done) throw new Error(`chat did not finish: ${JSON.stringify(events.at(-1))}`);
  return {
    events, done, conversationId: done.conversationId, awaiting: done.awaiting, text: events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join(''),
    tools: events.flatMap((e) => (e.type === 'tool' && e.entry.status !== 'running' ? [e.entry.tool] : [])), cards: events.flatMap((e) => (e.type === 'card' ? [e.card] : [])),
  };
}

/** Cookie-keeping REST client. */
export class Browser {
  private jar = new Map<string, string>();
  private readonly url: string;
  constructor(url: string) { this.url = url; }
  static async guest(url: string): Promise<Browser> { const b = new Browser(url); await b.req('/api/auth/guest', 'POST'); return b; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async req(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
    const res = await fetch(this.url + path, { method, headers: { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair!.indexOf('='); this.jar.set(pair!.slice(0, i), pair!.slice(i + 1)); }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) as unknown : null, headers: res.headers };
  }
  cookie = () => [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
}
