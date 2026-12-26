import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, chat, evalToken, Mcp, startServer, type TestServer } from '../harness.ts';

let s: TestServer;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.close(); });

describe('accounts', () => {
  const account = { name: 'Asha', email: 'Asha@example.com', password: 'correct horse' };
  it('signs up, logs out and logs back in', async () => {
    const b = new Browser(s.url); const up = await b.req('/api/auth/signup', 'POST', account);
    expect(up.status).toBe(201); expect(JSON.stringify(up.body)).not.toMatch(/hash|password/i);
    expect(up.headers.getSetCookie()[0]).toMatch(/HttpOnly.*SameSite=Lax/i);
    const old = b.cookie(); await b.req('/api/auth/logout', 'POST');
    expect(await (await fetch(`${s.url}/api/me`, { headers: { cookie: old } })).json()).toBeNull();
    expect((await b.req('/api/auth/signup', 'POST', account)).status).toBe(409);
    expect((await b.req('/api/auth/login', 'POST', { ...account, password: 'wrong' })).status).toBe(401);
    expect((await b.req('/api/auth/login', 'POST', { ...account, email: 'asha@example.com' })).body.name).toBe('Asha');
  });
  it('validates and stores the profile', async () => {
    const b = await Browser.guest(s.url);
    const { body } = await b.req('/api/profile', 'PATCH', { name: 'Ravi', diet: 'jain', allergens: ['Milk', 'sesame'], city: 'Bombay', address: '12 Hill Road, Bandra', budget: 400 });
    expect(body).toMatchObject({ diet: 'jain', allergens: ['dairy'], untrackedAllergens: ['sesame'], city: 'Mumbai', address: '12 Hill Road, Bandra', defaultBudgetPaise: 40000, onboarded: true });
    expect((await b.req('/api/profile', 'PATCH', { lat: 28.6, lng: 77.2 })).status).toBe(400);
    expect((await b.req('/api/profile', 'PATCH', { diet: 'carnivore' })).body.error.code).toBe('VALIDATION_ERROR');
  });
  it('exports your own data, and deletes the account only with the password', async () => {
    const b = new Browser(s.url); const me = { name: 'Leela', email: 'leela@example.com', password: 'mango pickle 9' };
    await b.req('/api/auth/signup', 'POST', me); await b.req('/api/cart/items', 'POST', { dishId: 'D0001' });
    const { body: t } = await b.req('/api/tokens', 'POST', { label: 'Laptop' });
    const bearer = { headers: { Authorization: `Bearer ${t.token}` } };
    const file = await b.req('/api/me/export');
    expect(file.headers.get('content-disposition')).toContain('attachment'); expect(file.body).toMatchObject({ profile: { name: 'Leela' }, orders: [], chat: [] });
    expect(JSON.stringify(file.body)).not.toMatch(/hash|mango pickle/i);
    expect((await fetch(`${s.url}/api/me`, { ...bearer, method: 'DELETE' })).status).toBe(403);
    expect((await b.req('/api/me', 'DELETE', { password: 'wrong' })).status).toBe(403);
    expect((await b.req('/api/me')).body.name).toBe('Leela');
    expect((await b.req('/api/me', 'DELETE', { password: me.password })).status).toBe(204);
    expect((await fetch(`${s.url}/api/cart`, bearer)).status).toBe(401);
    expect((await b.req('/api/auth/login', 'POST', me)).status).toBe(401);
  });
  it('requires login and blocks cross-site writes', async () => {
    expect((await new Browser(s.url).req('/api/cart')).status).toBe(401);
    const b = await Browser.guest(s.url);
    expect((await b.req('/api/cart/items', 'POST', { dishId: 'D0001' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await b.req('/api/cart/items', 'POST', { dishId: 'D0001' }, { origin: s.url })).status).toBe(200);
  });
  it('issues and revokes MCP tokens, and tokens cannot mint tokens', async () => {
    const b = await Browser.guest(s.url); const { body: t } = await b.req('/api/tokens', 'POST', { label: 'Laptop' });
    const m = await Mcp.connect(s.url, t.token); expect((await m.call('view_cart')).item_count).toBe(0);
    expect((await fetch(`${s.url}/api/tokens`, { headers: { Authorization: `Bearer ${t.token}` } })).status).toBe(403);
    const list = (await b.req('/api/tokens')).body; expect(list).toHaveLength(1); expect(JSON.stringify(list)).not.toContain(t.token);
    const other = await Browser.guest(s.url); expect((await other.req(`/api/tokens/${t.id}`, 'DELETE')).status).toBe(404);
    await b.req(`/api/tokens/${t.id}`, 'DELETE'); await expect(m.call('view_cart')).rejects.toThrow();
  });
});

describe('commerce API', () => {
  it('filters and paginates restaurants and dishes', async () => {
    const b = await Browser.guest(s.url); await b.req('/api/profile', 'PATCH', { diet: 'nonveg', city: 'Pune' });
    const page1 = (await b.req('/api/restaurants?limit=5')).body; const page2 = (await b.req('/api/restaurants?limit=5&offset=5')).body;
    expect(page1.total).toBe(20); expect(page1.restaurants).toHaveLength(5); expect(page2.restaurants[0].id).not.toBe(page1.restaurants[0].id);
    expect((await b.req('/api/restaurants?cuisine=Chinese&open_only=true')).body.restaurants.every((r: { cuisine: string; isOpen: boolean }) => r.cuisine === 'Chinese' && r.isOpen)).toBe(true);
    const d = (await b.req('/api/dishes?min_spice=4&max_price=300&min_rating=4&max_eta=40&exclude_allergens=soy,milk&sort=price&limit=50')).body.dishes;
    expect(d.length).toBeGreaterThan(3);
    for (const x of d) { expect(x.spiceLevel).toBeGreaterThanOrEqual(4); expect(x.pricePaise).toBeLessThanOrEqual(30000); expect(x.rating).toBeGreaterThanOrEqual(4); expect(x.etaMinutes).toBeLessThanOrEqual(40); expect(x.allergens).not.toContain('soy'); expect(x.allergens).not.toContain('dairy'); }
    expect(d.map((x: { pricePaise: number }) => x.pricePaise)).toEqual(d.map((x: { pricePaise: number }) => x.pricePaise).sort((a: number, c: number) => a - c));
    expect((await b.req('/api/dishes?jain_friendly=true')).body.dishes.every((x: { jainFriendly: boolean }) => x.jainFriendly)).toBe(true);
    expect((await b.req('/api/dishes?max_spice=99')).status).toBe(400);
  });
  it('is not misled by restaurant names, but still finds a restaurant by name', async () => {
    const b = await Browser.guest(s.url);
    const names = async (q: string) => (await b.req(`/api/dishes?q=${encodeURIComponent(q)}&limit=100`)).body.dishes as { name: string; restaurantName: string }[];
    const dosa = await names('dosa');
    expect(dosa.length).toBeGreaterThan(0); expect(dosa.every((d) => /dosa/i.test(d.name))).toBe(true);
    expect((await names('dosa junction')).every((d) => /dosa junction/i.test(d.restaurantName))).toBe(true);
    expect((await names('tadka')).every((d) => /tadka/i.test(d.restaurantName))).toBe(true);
  });
  it('pushes cart and order changes over SSE', async () => {
    const b = await Browser.guest(s.url); const ac = new AbortController();
    const res = await fetch(`${s.url}/api/events`, { headers: { cookie: b.cookie() }, signal: ac.signal });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader(); let seen = '';
    const until = async (re: RegExp) => { while (!re.test(seen)) seen += (await reader.read()).value ?? ''; };
    await until(/"type":"cart"/); seen = '';
    await b.req('/api/cart/items', 'POST', { dishId: 'D0001' }); await until(/"itemCount":1/);
    const p = (await b.req('/api/orders/preview', 'POST')).body; await b.req('/api/orders', 'POST', { confirmationId: p.confirmationId }); await until(/"status":"PLACED"/);
    ac.abort();
  });
});

describe('group ordering', () => {
  async function party() {
    const host = await Browser.guest(s.url); await host.req('/api/profile', 'PATCH', { name: 'Host', diet: 'nonveg', budget: null });
    const { groupId, invite } = (await host.req('/api/groups', 'POST', { name: 'Friday lunch' })).body as { groupId: string; invite: string };
    const friend = new Browser(s.url); expect((await friend.req(`/api/invites/${invite}`)).body).toMatchObject({ name: 'Friday lunch', hostName: 'Host' });
    expect((await friend.req(`/api/invites/${invite}/join`, 'POST', { name: 'Meera', diet: 'veg', allergens: ['peanuts'] })).status).toBe(201);
    return { host, friend, g: `/api/groups/${groupId}`, invite };
  }
  it('keeps members\' own rules, subtotals and host-only checkout', async () => {
    const { host, friend, g } = await party();
    expect((await friend.req(`${g}/items`, 'POST', { dishId: 'D0002' })).body.error.code).toBe('DIET_VIOLATION');
    await friend.req(`${g}/items`, 'POST', { dishId: 'D0001', quantity: 2 }); await host.req(`${g}/items`, 'POST', { dishId: 'D0002' });
    const v = (await friend.req(g)).body;
    expect(v.members.map((m: { name: string; subtotalPaise: number }) => [m.name, m.subtotalPaise])).toEqual([['Host', 28600], ['Meera', 68600]]);
    expect((await friend.req(`${g}/items/D0002`, 'PATCH', { quantity: 0 })).status).toBe(404);
    expect((await friend.req(`${g}/preview`, 'POST')).body.error.code).toBe('FORBIDDEN');
    const p = (await host.req(`${g}/preview`, 'POST')).body;
    expect((await friend.req(`${g}/order`, 'POST', { confirmationId: p.confirmationId })).status).not.toBe(200);
    await friend.req(`${g}/items/D0001`, 'PATCH', { quantity: 1 });
    expect((await host.req(`${g}/order`, 'POST', { confirmationId: p.confirmationId })).body.error.code).toBe('CONFIRMATION_STALE');
    const p2 = (await host.req(`${g}/preview`, 'POST')).body; const o = (await host.req(`${g}/order`, 'POST', { confirmationId: p2.confirmationId })).body;
    expect(o.order.items.map((i: { memberName: string }) => i.memberName).sort()).toEqual(['Host', 'Meera']);
    expect((await friend.req(`${g}/items`, 'POST', { dishId: 'D0001' })).status).toBe(409);
  });
  it('turns off old and revoked links and hides groups from strangers', async () => {
    const { host, g, invite } = await party();
    const fresh = (await host.req(`${g}/invite`, 'POST')).body.invite;
    expect((await new Browser(s.url).req(`/api/invites/${invite}`)).status).toBe(404); expect((await new Browser(s.url).req(`/api/invites/${fresh}`)).status).toBe(200);
    expect((await (await Browser.guest(s.url)).req(g)).status).toBe(404);
    await host.req(g, 'DELETE'); expect((await new Browser(s.url).req(`/api/invites/${fresh}`)).status).toBe(404);
  });
});

describe('conversations', () => {
  it('are private and can be reloaded', async () => {
    const [a, b] = [await evalToken(s.url), await evalToken(s.url)]; const t = await chat(s.url, a, 'masala dosa under 350');
    const get = (token: string) => fetch(`${s.url}/api/conversations/${t.conversationId}`, { headers: { Authorization: `Bearer ${token}` } });
    expect((await get(b)).status).toBe(404);
    const saved = await (await get(a)).json() as { messages: { role: string; cards: unknown[] }[] };
    expect(saved.messages.map((m) => m.role)).toEqual(['user', 'assistant']); expect(saved.messages[1]!.cards).toHaveLength(1);
  });
});
