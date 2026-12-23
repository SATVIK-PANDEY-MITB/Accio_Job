import { Client as V1Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as V1Transport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceOrders } from '../../server/src/commerce/orders.ts';
import { confirmations, dishes, orders, restaurants } from '../../server/src/db/schema.ts';
import { evalToken, Mcp, startServer, type TestServer } from '../harness.ts';

let s: TestServer;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.close(); });

const ready = async (p = {}, dish = 'D0001', quantity = 1) => { const m = await Mcp.as(s.url, { budget: 500, ...p }); await m.call('add_to_cart', { dish_id: dish, quantity }); return m; };

describe('dataset', () => {
  it('has 120 restaurants, 3,000 dishes and six cities', async () => {
    const [r] = await s.database.db.select({ n: sql<number>`count(*)::int`, cities: sql<number>`count(distinct city)::int` }).from(restaurants);
    const [d] = await s.database.db.select({ n: sql<number>`count(*)::int` }).from(dishes);
    expect(r).toEqual({ n: 120, cities: 6 }); expect(d!.n).toBe(3000);
  });
});

describe('evaluation token contract', () => {
  it.each(['veg', 'jain', 'eggetarian', 'nonveg'])('accepts diet %s and returns only a token', async (diet) => {
    const res = await fetch(`${s.url}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diet, allergens: ['peanuts'], city: 'Bangalore', budget: 500 }) });
    expect(res.status).toBe(200);
    const body = await res.json() as { token: string };
    expect(Object.keys(body)).toEqual(['token']);
    const m = await Mcp.connect(s.url, body.token);
    expect((await m.call('view_cart')).budget.limit).toBe(500);
  });
  it('gives every call its own user', async () => {
    const a = await ready(); const b = await Mcp.as(s.url);
    expect((await a.call('view_cart')).item_count).toBe(1); expect((await b.call('view_cart')).item_count).toBe(0);
  });
  it('rejects bad input', async () => {
    for (const bad of [{ diet: 'keto', city: 'Pune' }, { diet: 'veg', city: 'Paris' }, { diet: 'veg', city: 'Pune', budget: -5 }]) await expect(evalToken(s.url, bad)).rejects.toThrow('400');
  });
});

describe('protocol', () => {
  it('needs a valid bearer token', async () => {
    for (const headers of [{}, { Authorization: 'Bearer nope' }]) {
      const res = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: '{}' });
      expect(res.status).toBe(401); expect(res.headers.get('www-authenticate')).toContain('Bearer');
    }
  });
  it('lists the eight required tools with input and output schemas', async () => {
    const tools = await (await Mcp.as(s.url)).tools();
    for (const name of ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']) {
      const t = tools.find((x) => x.name === name);
      expect(t, name).toBeDefined(); expect(t!.description!.length).toBeGreaterThan(20); expect(t!.inputSchema.type).toBe('object'); expect(t!.outputSchema?.type).toBe('object');
    }
  });
  it('also serves older clients (MCP SDK v1)', async () => {
    const client = new V1Client({ name: 'v1', version: '1' });
    await client.connect(new V1Transport(new URL(`${s.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${await evalToken(s.url)}` } } }));
    expect((await client.listTools()).tools.length).toBeGreaterThanOrEqual(8);
    const r = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    expect((r.structuredContent as { dishes: unknown[] }).dishes).toHaveLength(25);
    expect((await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0002' } })).isError).toBe(true);
    await client.close();
  });
});

describe('ordering', () => {
  it('runs the whole flow and tracks to delivery', async () => {
    const m = await ready();
    const p = await m.call('preview_order');
    expect(p).toMatchObject({ total: 343, requires_second_confirmation: false, delivery_address: 'City Centre, Bengaluru' });
    const o = await m.call('place_order', { confirmation_id: p.confirmation_id });
    expect(o).toMatchObject({ status: 'PLACED', total: 343, cancellable: true });
    expect((await m.call('view_cart')).item_count).toBe(0);
    const at = (sec: number) => new Date(new Date(o.placed_at as string).getTime() + sec * 1000);
    const seen: string[] = [];
    for (const sec of [21, 91, 181, 301]) { await advanceOrders(s.database.db, [20, 90, 180, 300], at(sec)); seen.push((await m.call('track_order')).status); }
    expect(seen).toEqual(['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect((await m.call('get_recommendations')).usual[0]).toMatchObject({ dish_id: 'D0001', times_ordered: 1 });
  });
  it('catches up in one step after downtime and keeps every timestamp', async () => {
    const m = await ready(); const p = await m.call('preview_order'); const o = await m.call('place_order', { confirmation_id: p.confirmation_id });
    await advanceOrders(s.database.db, [20, 90, 180, 300], new Date(Date.now() + 3_600_000));
    const t = await m.call('track_order', { order_id: o.order_id });
    expect(t.status).toBe('DELIVERED'); expect(t.timeline.every((x: { at: string | null }) => x.at)).toBe(true);
  });
  it('cancels early orders and refuses once cooking starts', async () => {
    const m = await ready(); let p = await m.call('preview_order'); let o = await m.call('place_order', { confirmation_id: p.confirmation_id });
    expect((await m.call('cancel_order', { order_id: o.order_id })).status).toBe('CANCELLED');
    expect((await m.call('cancel_order', { order_id: o.order_id })).error.code).toBe('ORDER_NOT_CANCELLABLE');
    await m.call('add_to_cart', { dish_id: 'D0001' }); p = await m.call('preview_order'); o = await m.call('place_order', { confirmation_id: p.confirmation_id });
    await advanceOrders(s.database.db, [20, 90, 180, 300], new Date(Date.now() + 100_000));
    expect((await m.call('cancel_order', { order_id: o.order_id })).error.code).toBe('ORDER_NOT_CANCELLABLE');
  });
  it('updates, swaps and removes items', async () => {
    const m = await ready({ diet: 'nonveg' });
    expect(await m.call('update_cart_item', { dish_id: 'D0001', quantity: 3 })).toMatchObject({ item_count: 3, total: 1029 });
    const swapped = await m.call('add_to_cart', { dish_id: 'D0002', replace_dish_id: 'D0001' });
    expect(swapped.items).toMatchObject([{ dish_id: 'D0002', quantity: 3 }]);
    expect((await m.call('update_cart_item', { dish_id: 'D0002', quantity: 0 })).items).toEqual([]);
    for (const quantity of [0, -1, 51]) expect((await m.call('add_to_cart', { dish_id: 'D0001', quantity })).error.code).toBe('QUANTITY_LIMIT');
  });
});

describe('confirmation security', () => {
  const place = (m: Mcp, id?: string, second?: string) => m.call('place_order', { ...(id ? { confirmation_id: id } : {}), ...(second ? { second_confirmation_id: second } : {}) });
  it('rejects missing and invented ids', async () => {
    const m = await ready();
    expect((await place(m)).error).toBeDefined(); expect((await place(m, 'cnf_made_up')).error.code).toBe('CONFIRMATION_INVALID');
  });
  it('rejects reuse', async () => { const m = await ready(); const p = await m.call('preview_order'); await place(m, p.confirmation_id); await m.call('add_to_cart', { dish_id: 'D0001' }); expect((await place(m, p.confirmation_id)).error.code).toBe('CONFIRMATION_USED'); });
  it('rejects another user\'s id', async () => { const a = await ready(); const b = await ready(); const p = await a.call('preview_order'); expect((await place(b, p.confirmation_id)).error.code).toBe('CONFIRMATION_INVALID'); });
  it('rejects expired ids', async () => {
    const m = await ready(); const p = await m.call('preview_order');
    await s.database.db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(confirmations.totalPaise, 34300));
    expect((await place(m, p.confirmation_id)).error.code).toBe('CONFIRMATION_EXPIRED');
  });
  it('is voided by any cart change, even one that is undone', async () => {
    const m = await ready(); const p = await m.call('preview_order');
    await m.call('update_cart_item', { dish_id: 'D0001', quantity: 2 }); await m.call('update_cart_item', { dish_id: 'D0001', quantity: 1 });
    expect((await place(m, p.confirmation_id)).error.code).toBe('CONFIRMATION_STALE');
  });
  it('is voided by a price change', async () => {
    const m = await ready({ city: 'Mumbai', diet: 'nonveg' }, 'D0026'); const p = await m.call('preview_order');
    const [d] = await s.database.db.select().from(dishes).where(eq(dishes.id, 'D0026'));
    await s.database.db.update(dishes).set({ pricePaise: d!.pricePaise + 100 }).where(eq(dishes.id, 'D0026'));
    try { expect((await place(m, p.confirmation_id)).error.code).toBe('CONFIRMATION_STALE'); } finally { await s.database.db.update(dishes).set({ pricePaise: d!.pricePaise }).where(eq(dishes.id, 'D0026')); }
  });
  it('places one order when ten checkouts race', async () => {
    const m = await ready(); const p = await m.call('preview_order');
    const results = await Promise.all(Array.from({ length: 10 }, () => place(m, p.confirmation_id)));
    expect(results.filter((r) => r.order_id)).toHaveLength(1);
    expect(results.filter((r) => r.error?.code === 'CONFIRMATION_USED')).toHaveLength(9);
    const [o] = results.filter((r) => r.order_id);
    expect(await s.database.db.select().from(orders).where(eq(orders.id, o.order_id))).toHaveLength(1);
  });
  it('places one order when two previews of the same cart race', async () => {
    const m = await ready(); const a = await m.call('preview_order'); const b = await m.call('preview_order');
    const results = await Promise.all([place(m, a.confirmation_id), place(m, b.confirmation_id)]);
    expect(results.filter((r) => r.order_id)).toHaveLength(1);
  });
  it('asks again above ₹2,000 and over the profile budget', async () => {
    for (const [budget, quantity] of [[5000, 6], [500, 2]] as const) {
      const m = await ready({ budget }, 'D0001', quantity); const p = await m.call('preview_order');
      expect(p.requires_second_confirmation).toBe(true);
      const first = await place(m, p.confirmation_id);
      expect(first.error.code).toBe('SECOND_CONFIRMATION_REQUIRED');
      expect((await place(m, p.confirmation_id, 'cnf2_wrong')).error.code).toBe('CONFIRMATION_INVALID');
      expect((await m.call('view_cart')).item_count).toBe(quantity);
      expect((await place(m, p.confirmation_id, first.error.second_confirmation_id)).status).toBe('PLACED');
    }
  });
});
