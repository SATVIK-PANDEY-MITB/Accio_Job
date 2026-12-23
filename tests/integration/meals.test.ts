import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CartView, MealOption, WhatIfView } from '../../shared/types.ts';
import { Browser, chat, evalToken, Mcp, startServer, type TestServer } from '../harness.ts';

let s: TestServer;
beforeAll(async () => { s = await startServer({ env: { ORDER_STAGE_SECONDS: '1,2,3,4' } }); });
afterAll(() => s.close());

const person = async (p: Record<string, unknown> = {}) => { const b = await Browser.guest(s.url); await b.req('/api/profile', 'PATCH', { diet: 'veg', allergens: [], city: 'Bengaluru', ...p }); return b; };
/** Puts the first two suitable dishes of an open North Indian kitchen on the plate. */
async function plate(b: Browser, cuisine = 'North Indian', n = 2): Promise<CartView> {
  const list = (await b.req(`/api/restaurants?cuisine=${encodeURIComponent(cuisine)}&open_only=true&limit=1`)).body.restaurants;
  const menu = (await b.req(`/api/restaurants/${list[0].id}`)).body.dishes.filter((d: { blockedBy: string[] }) => !d.blockedBy.length);
  const seen = new Set<string>();
  const pick = menu.filter((d: { name: string }) => { const k = d.name.replace(/ \(.*/, ''); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, n);
  return (await b.req('/api/cart', 'PUT', { lines: pick.map((d: { id: string }) => ({ dishId: d.id, quantity: 1 })) })).body;
}
const whatIf = async (b: Browser, goals: Record<string, unknown> = {}): Promise<WhatIfView> => (await b.req('/api/what-if', 'POST', goals)).body;
const sum = (o: MealOption) => o.lines.reduce((t, l) => t + l.dish.pricePaise * l.quantity, 0);

describe('what-if', () => {
  it('works out cheaper, faster and better rated versions without touching the cart', async () => {
    const b = await person();
    const cart = await plate(b);
    const w = await whatIf(b);
    expect(w.options.length).toBeGreaterThan(0);
    for (const o of w.options) {
      expect(o.totalPaise).toBe(sum(o));
      expect(o.change).toEqual({ pricePaise: o.totalPaise - cart.totalPaise, etaMinutes: o.etaMinutes - cart.etaMinutes!, rating: expect.any(Number) });
      expect(new Set(o.lines.map((l) => l.dish.restaurantId)).size).toBe(1);
      expect(o.lines.every((l) => l.dish.isOpen && l.dish.vegType === 'veg')).toBe(true);
      if (o.modes.includes('value')) expect(o.totalPaise).toBeLessThan(cart.totalPaise);
      if (o.modes.includes('fastest')) expect(o.etaMinutes).toBeLessThan(cart.etaMinutes!);
    }
    expect((await b.req('/api/cart')).body.version).toBe(cart.version);
  });
  it('keeps every limit it is given', async () => {
    const b = await person();
    await plate(b);
    const w = await whatIf(b, { budgetPaise: 45_000, maxSpice: 2, minRating: 3.8, maxEtaMinutes: 60 });
    for (const o of w.options) {
      expect(o.totalPaise).toBeLessThanOrEqual(45_000);
      expect(o.etaMinutes).toBeLessThanOrEqual(60);
      expect(o.lines.every((l) => l.dish.spiceLevel <= 2 && l.dish.rating >= 3.8)).toBe(true);
    }
    const none = await whatIf(b, { maxEtaMinutes: 1 });
    expect(none.options).toEqual([]);
    expect(none.notes.join(' ')).toMatch(/quickest dish/);
  });
  it('scales the same dishes for more people', async () => {
    const b = await person();
    const cart = await plate(b);
    const same = (await whatIf(b, { people: 3 })).options.find((o) => o.why.some((x) => x.startsWith('The same dishes')))!;
    expect(same.totalPaise).toBe(cart.totalPaise * 3);
  });
  it('stays in the kitchen, or leaves it, when asked', async () => {
    const b = await person();
    const cart = await plate(b);
    expect((await whatIf(b, { scope: 'other' })).options.every((o) => o.restaurantId !== cart.restaurant!.id)).toBe(true);
    expect((await whatIf(b, { scope: 'same' })).options.every((o) => o.restaurantId === cart.restaurant!.id)).toBe(true);
  });
  it('never offers a dish that breaks the diet or an allergy', async () => {
    const b = await person({ diet: 'jain', allergens: ['dairy'] });
    await plate(b, 'South Indian', 1);
    for (const goals of [{}, { people: 4 }, { scope: 'other' }, { add: 'any' }]) for (const o of (await whatIf(b, goals)).options) expect(o.lines.every((l) => l.dish.jainFriendly && !l.dish.allergens.includes('dairy'))).toBe(true);
  });
  it('completes a plate within the money left, and says so when a kitchen has no sweets', async () => {
    const b = await person();
    const cart = await plate(b, 'North Indian', 1);
    const w = await whatIf(b, { add: 'any', budgetPaise: cart.totalPaise + 30_000 });
    expect(w.options.length).toBeGreaterThan(0);
    for (const o of w.options) { expect(o.totalPaise).toBeLessThanOrEqual(cart.totalPaise + 30_000); expect(o.lines.filter((l) => l.added)).toHaveLength(1); }
    const sweet = await whatIf(b, { add: 'sweet' });
    expect(sweet.options).toEqual([]);
    expect(sweet.notes[0]).toMatch(/separate order/);
  });
  it('plans a meal from nothing', async () => {
    const b = await person();
    await b.req('/api/cart', 'DELETE');
    const w = await whatIf(b, { people: 2, budgetPaise: 60_000 });
    expect(w.current).toBeNull();
    expect(w.options.length).toBeGreaterThan(0);
    expect(w.options.every((o) => o.totalPaise <= 60_000 && o.lines.reduce((n, l) => n + l.quantity, 0) === 2)).toBe(true);
  });
});

describe('applying a plate', () => {
  it('applies an option only to the cart it was worked out for, and voids an earlier preview', async () => {
    const b = await person();
    await plate(b);
    const preview = (await b.req('/api/orders/preview', 'POST')).body;
    expect(preview.checks.map((c: { key: string }) => c.key)).toEqual(['open', 'area', 'diet', 'allergens', 'budget']);
    const w = await whatIf(b);
    const o = w.options[0]!;
    const lines = o.lines.map((l) => ({ dishId: l.dish.id, quantity: l.quantity }));
    expect((await b.req('/api/cart', 'PUT', { lines, expectedVersion: w.cartVersion - 1 })).status).toBe(409);
    const after = (await b.req('/api/cart', 'PUT', { lines, expectedVersion: w.cartVersion })).body as CartView;
    expect(after.totalPaise).toBe(o.totalPaise);
    expect((await b.req('/api/orders', 'POST', { confirmationId: preview.confirmationId })).body.error.code).toBe('CONFIRMATION_STALE');
  });
  it('refuses the whole plate when one dish breaks a rule', async () => {
    const b = await person();
    const before = await plate(b);
    const other = (await b.req('/api/dishes?cuisine=Chinese&limit=1')).body.dishes[0];
    expect((await b.req('/api/cart', 'PUT', { lines: [{ dishId: before.items[0]!.dishId, quantity: 1 }, { dishId: other.id, quantity: 1 }] })).body.error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect((await b.req('/api/cart', 'PUT', { lines: [{ dishId: before.items[0]!.dishId, quantity: 51 }] })).body.error.code).toBe('QUANTITY_LIMIT');
    await b.req('/api/profile', 'PATCH', { diet: 'nonveg' });
    const meat = (await b.req('/api/dishes?q=chicken&limit=1')).body.dishes[0];
    await b.req('/api/profile', 'PATCH', { diet: 'veg' });
    expect((await b.req('/api/cart', 'PUT', { lines: [{ dishId: meat.id, quantity: 1 }] })).body.error.code).toBe('DIET_VIOLATION');
    expect((await b.req('/api/cart')).body.items).toEqual(before.items);
  });
  it('undoes one change, once', async () => {
    const b = await person();
    const before = await plate(b);
    await b.req(`/api/cart/items/${before.items[0]!.dishId}`, 'PATCH', { quantity: 0 });
    const back = (await b.req('/api/cart/undo', 'POST')).body as CartView;
    expect(back.items.map((i) => [i.dishId, i.quantity])).toEqual(before.items.map((i) => [i.dishId, i.quantity]));
    expect(back.canUndo).toBe(false);
    expect((await b.req('/api/cart/undo', 'POST')).status).toBe(409);
  });
});

describe('saved plates, swaps, reorder and taste', () => {
  it('saves a plate and checks it again when it is shown', async () => {
    const b = await person();
    const cart = await plate(b);
    const { id } = (await b.req('/api/saved-meals', 'POST', { name: 'Exam night', collection: 'Study' })).body;
    const [saved] = (await b.req('/api/saved-meals')).body;
    expect(saved).toMatchObject({ id, name: 'Exam night', check: { totalPaise: cart.totalPaise, problems: [] } });
    // A new allergy must block the saved plate, not slip through with it.
    const allergen = cart.items.flatMap((i) => i.allergens)[0];
    if (allergen) { await b.req('/api/profile', 'PATCH', { allergens: [allergen] }); const [again] = (await b.req('/api/saved-meals')).body; expect(again.check.problems.length).toBeGreaterThan(0); expect(again.check.ready.length).toBeLessThan(cart.items.length); }
    expect((await (await person()).req(`/api/saved-meals/${id}`, 'DELETE')).status).toBe(404);
    expect((await b.req(`/api/saved-meals/${id}`, 'DELETE')).status).toBe(204);
  });
  it('offers like-for-like swaps with real differences', async () => {
    const b = await person();
    const line = (await plate(b)).items[0]!;
    const { dish, substitutes } = (await b.req(`/api/dishes/${line.dishId}/substitutes`)).body;
    expect(substitutes.length).toBeGreaterThan(2);
    for (const x of substitutes) { expect(x.change.pricePaise).toBe(x.dish.pricePaise - dish.pricePaise); expect(x.dish.vegType).toBe('veg'); }
  });
  it('learns taste from delivered orders, checks a reorder, stores a rating, and forgets on request', async () => {
    const b = await person();
    const cart = await plate(b, 'North Indian', 1);
    const p = (await b.req('/api/orders/preview', 'POST')).body;
    const { order } = (await b.req('/api/orders', 'POST', { confirmationId: p.confirmationId })).body;
    expect((await b.req(`/api/orders/${order.id}/feedback`, 'POST', { rating: 5 })).status).toBe(409);
    const { advanceOrders } = await import('../../server/src/commerce/orders.ts');
    await advanceOrders(s.database.db, [1, 2, 3, 4], new Date(Date.now() + 60_000));
    const taste = (await b.req('/api/taste')).body;
    expect(taste).toMatchObject({ orders: 1, averageSpendPaise: cart.totalPaise, cuisines: [{ label: 'North Indian', count: 1 }] });
    expect(taste.tryNext.every((t: { cuisine: string }) => t.cuisine !== 'North Indian')).toBe(true);
    expect((await b.req(`/api/orders/${order.id}/reorder`)).body).toMatchObject({ problems: [], totalPaise: cart.totalPaise });
    expect((await b.req(`/api/orders/${order.id}/feedback`, 'POST', { rating: 4, comment: 'Good' })).body.feedback).toEqual({ rating: 4, comment: 'Good' });
    expect((await (await person()).req(`/api/orders/${order.id}/feedback`, 'POST', { rating: 1 })).status).toBe(404);
    await b.req('/api/taste', 'DELETE');
    expect((await b.req('/api/taste')).body.orders).toBe(0);
    await b.req('/api/profile', 'PATCH', { learning: false });
    expect((await b.req('/api/taste')).body.learning).toBe(false);
  });
  it('picks a surprise that fits, without ordering it', async () => {
    const b = await person({ diet: 'jain' });
    const x = (await b.req('/api/surprise')).body;
    expect(x.dish.jainFriendly).toBe(true);
    expect((await b.req('/api/cart')).body.items).toEqual([]);
  });
  it('turns every craving into a filter that finds something', async () => {
    const b = await person({ diet: 'nonveg', city: 'Hyderabad' });
    for (const c of (await b.req('/api/cravings')).body) expect((await b.req(`/api/dishes?craving=${c.key}`)).body.total, c.key).toBeGreaterThan(0);
    const sections = (await b.req('/api/discover')).body;
    expect(sections.length).toBeGreaterThan(2);
  });
});

describe('how Genie found this', () => {
  it('counts add up, from every dish to the matches', async () => {
    const b = await person({ allergens: ['dairy'], budget: 300 });
    const r = (await b.req('/api/dishes?q=dosa&max_spice=4&max_eta=60')).body;
    let left = r.journey.dishes;
    for (const step of r.journey.steps) { left -= step.removed; expect(step.left).toBe(left); }
    expect(left).toBe(r.total);
    expect(r.journey.steps[0].label).toMatch(/^Fits an? \S+ diet$/);
    expect(r.journey.steps.map((x: { key: string }) => x.key)).toEqual(['diet', 'allergens', 'topic', 'maxPricePaise', 'maxEtaMinutes', 'maxSpice']);
  });
  it('travels through MCP into the chat trace', async () => {
    const t = await chat(s.url, await evalToken(s.url), 'something spicy under 300');
    const entry = t.events.flatMap((e) => (e.type === 'tool' && e.entry.journey ? [e.entry] : []))[0]!;
    expect(entry.journey!.steps.at(-1)!.left).toBe(entry.journey!.matches);
  });
});

describe('meal talk in chat', () => {
  const start = async () => { const token = await evalToken(s.url, { city: 'Delhi' }); const t = await chat(s.url, token, 'order dal makhani'); return { token, id: t.conversationId, cart: () => Mcp.connect(s.url, token).then((m) => m.call('view_cart')) }; };
  it('explores first and changes the cart only after the user picks', async () => {
    const { token, id, cart } = await start();
    const before = await cart();
    const t = await chat(s.url, token, 'make this meal cheaper', id);
    expect(t.tools).toEqual(['explore_meal']);
    const card = t.cards.find((c) => c.type === 'whatif')!;
    expect(await cart()).toEqual(before);
    const u = await chat(s.url, token, 'use the first option', id);
    expect(u.tools).toEqual(['set_cart', 'preview_order']);
    expect((await cart()).total * 100).toBe(card.type === 'whatif' ? card.whatIf.options[0]!.totalPaise : -1);
  });
  it('reads "by ₹50" and "10 minutes earlier" from the cart, not as limits', async () => {
    const { token, id, cart } = await start();
    const { total, eta_minutes: eta } = await cart();
    const t = await chat(s.url, token, 'What if I increase my budget by ₹50?', id);
    const goals = (x: typeof t) => { const c = x.cards.find((y) => y.type === 'whatif'); return c?.type === 'whatif' ? c.whatIf.goals : {}; };
    expect(goals(t).budgetPaise).toBe((total + 50) * 100);
    expect(t.done.constraints.maxPaise).toBeUndefined();
    expect(goals(await chat(s.url, token, 'what if it came 10 minutes earlier?', id)).maxEtaMinutes).toBe(eta - 10);
    expect(goals(await chat(s.url, token, 'add something sweet under ₹80', id))).toMatchObject({ add: 'sweet', addMaxPaise: 8000 });
  });
  it('edits an earlier message, and old consent does not survive it', async () => {
    const { token, id } = await start();
    const yes = await chat(s.url, token, 'what is in my cart?', id);
    const req = (body: unknown) => fetch(`${s.url}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((r) => r.text());
    // The state before this message was "waiting for approval". Sending "yes" in its place must not order anything.
    const text = await req({ message: 'yes', conversationId: id, replaceFrom: yes.done.userMessageId });
    expect(text).not.toContain('place_order');
    const convo = await (await fetch(`${s.url}/api/conversations/${id}`, { headers: { Authorization: `Bearer ${token}` } })).json() as { messages: { content: string }[] };
    expect(convo.messages.map((m) => m.content)).not.toContain('what is in my cart?');
    expect(convo.messages).toHaveLength(4);
  });
  it('takes limits from the bar above the message box, and finds old chats by their words', async () => {
    const token = await evalToken(s.url);
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const text = await (await fetch(`${s.url}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ message: 'masala dosa please', limits: { maxPaise: 25_000, spice: 'mild' } }) })).text();
    expect(text).toContain('"max_price":250');
    expect(text).toContain('"max_spice":2');
    const find = async (q: string) => (await (await fetch(`${s.url}/api/conversations?q=${encodeURIComponent(q)}`, { headers })).json() as unknown[]).length;
    expect([await find('masala'), await find('%'), await find('zebra')]).toEqual([1, 0, 0]);
  });
});

describe('groups', () => {
  it('finds a kitchen for everyone, counts votes, holds the shared budget, and keeps allergies private', async () => {
    const host = await person({ diet: 'nonveg' });
    const { groupId, invite } = (await host.req('/api/groups', 'POST', { name: 'Friday lunch' })).body;
    const friend = new Browser(s.url);
    await friend.req(`/api/invites/${invite}/join`, 'POST', { name: 'Ravi', diet: 'jain', allergens: ['dairy', 'kiwi'] });
    const seen = (await host.req(`/api/groups/${groupId}`)).body;
    expect(JSON.stringify(seen)).not.toMatch(/dairy|kiwi|jain/);
    expect(seen.members[1]).toMatchObject({ name: 'Ravi', hasFoodRules: true, foodRules: null });
    const fit = (await friend.req(`/api/groups/${groupId}/fit`)).body;
    expect(fit.restaurants.length).toBeGreaterThan(0);
    expect(fit.restaurants[0].everyone).toBe(true);
    expect(fit.restaurants[0].mine.every((d: { jainFriendly: boolean; allergens: string[] }) => d.jainFriendly && !d.allergens.includes('dairy'))).toBe(true);
    const key = fit.restaurants[0].id;
    for (const b of [host, friend]) await b.req(`/api/groups/${groupId}/votes`, 'POST', { kind: 'restaurant', key });
    expect((await host.req(`/api/groups/${groupId}`)).body.votes).toMatchObject([{ key, count: 2, mine: true }]);
    await host.req(`/api/groups/${groupId}/votes`, 'POST', { kind: 'restaurant', key });
    expect((await host.req(`/api/groups/${groupId}`)).body.votes).toMatchObject([{ key, count: 1, mine: false }]);
    expect((await friend.req(`/api/groups/${groupId}/budget`, 'PATCH', { budget: 100 })).status).toBe(403);
    await host.req(`/api/groups/${groupId}/budget`, 'PATCH', { budget: 50 });
    expect((await friend.req(`/api/groups/${groupId}/items`, 'POST', { dishId: fit.restaurants[0].mine[0].id })).body.error.code).toBe('BUDGET_EXCEEDED');
  });
});
