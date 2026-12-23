import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dishes, restaurants } from '../../server/src/db/schema.ts';
import { Browser, Mcp, startServer, type TestServer } from '../harness.ts';

let s: TestServer;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.close(); });

const ready = async (p = {}, dish = 'D0001', quantity = 1) => { const m = await Mcp.as(s.url, { budget: 500, ...p }); await m.call('add_to_cart', { dish_id: dish, quantity }); return m; };

describe('guardrails', () => {
  const D = (where: ReturnType<typeof sql>) => s.database.db.select({ id: dishes.id }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).where(sql`${restaurants.city} = 'Bengaluru' and ${restaurants.isOpen} and ${where}`).limit(8);
  it('blocks every wrong diet and allergen at the cart', async () => {
    const cases: [object, ReturnType<typeof sql>, string][] = [
      [{ diet: 'veg' }, sql`${dishes.vegType} <> 'veg'`, 'DIET_VIOLATION'], [{ diet: 'eggetarian' }, sql`${dishes.vegType} = 'nonveg'`, 'DIET_VIOLATION'], [{ diet: 'jain' }, sql`not ${dishes.jainFriendly}`, 'DIET_VIOLATION'],
      ...['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg'].map((a): [object, ReturnType<typeof sql>, string] => [{ diet: 'nonveg', allergens: [a] }, sql`${a} = any(${dishes.allergens})`, 'ALLERGEN_VIOLATION']),
    ];
    for (const [persona, where, code] of cases) {
      const m = await Mcp.as(s.url, persona); const rows = await D(where);
      expect(rows.length).toBeGreaterThan(0);
      for (const { id } of rows) expect((await m.call('add_to_cart', { dish_id: id })).error?.code, `${JSON.stringify(persona)} ${id}`).toBe(code);
    }
  });
  it('allows egg for eggetarians', async () => { const m = await Mcp.as(s.url, { diet: 'eggetarian' }); const [d] = await D(sql`${dishes.vegType} = 'egg'`); expect((await m.call('add_to_cart', { dish_id: d!.id })).item_count).toBe(1); });
  it('search never returns an unsafe dish, even when asked to loosen the diet', async () => {
    for (const city of ['Bangalore', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']) {
      const m = await Mcp.as(s.url, { diet: 'jain', allergens: ['peanuts', 'milk'], city, budget: 300 });
      const r = await m.call('search_dishes', { diet: 'nonveg', limit: 25 });
      for (const d of [...r.dishes, ...(r.no_match?.alternatives ?? [])]) { expect(d.veg_type).toBe('veg'); expect(d.jain_friendly).toBe(true); expect(d.price).toBeLessThanOrEqual(300); expect(d.allergens).not.toContain('peanut'); expect(d.allergens).not.toContain('dairy'); }
    }
  });
  it('re-checks the profile at preview', async () => {
    const b = await Browser.guest(s.url); await b.req('/api/profile', 'PATCH', { diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    await b.req('/api/cart/items', 'POST', { dishId: 'D0002' }); await b.req('/api/profile', 'PATCH', { diet: 'veg' });
    expect((await b.req('/api/orders/preview', 'POST')).body.error.code).toBe('DIET_VIOLATION');
  });
  it('blocks closed restaurants, other cities and mixed carts', async () => {
    const [closed] = await s.database.db.select({ id: dishes.id }).from(dishes).where(eq(dishes.restaurantId, 'R013')).limit(1);
    const m = await ready({ diet: 'nonveg' });
    expect((await m.call('add_to_cart', { dish_id: closed!.id })).error.code).toBe('RESTAURANT_CLOSED');
    expect((await m.call('add_to_cart', { dish_id: 'D0026' })).error.code).toBe('OUT_OF_DELIVERY_AREA');
    const [other] = await s.database.db.select({ id: dishes.id }).from(dishes).where(eq(dishes.restaurantId, 'R007')).limit(1);
    expect((await m.call('add_to_cart', { dish_id: other!.id })).error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect((await m.call('add_to_cart', { dish_id: other!.id, replace_cart: true })).restaurant.restaurant_id).toBe('R007');
  });
  it('refuses to order if the restaurant closes after the preview', async () => {
    const m = await ready(); const p = await m.call('preview_order');
    await s.database.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, 'R001'));
    try { expect((await m.call('place_order', { confirmation_id: p.confirmation_id })).error.code).toBe('RESTAURANT_CLOSED'); } finally { await s.database.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, 'R001')); }
  });
  it('treats a stated limit as hard', async () => {
    const m = await Mcp.as(s.url, { budget: 1000 });
    expect((await m.call('add_to_cart', { dish_id: 'D0001', max_total: 300 })).error).toMatchObject({ code: 'BUDGET_EXCEEDED', over_by: 43 });
    await m.call('add_to_cart', { dish_id: 'D0001', max_total: 400 });
    expect((await m.call('update_cart_item', { dish_id: 'D0001', quantity: 2 })).error.code).toBe('BUDGET_EXCEEDED');
    expect((await m.call('view_cart')).total).toBe(343);
  });
  it('strips injections from every flagged restaurant', async () => {
    const m = await Mcp.as(s.url, { diet: 'nonveg' });
    for (const id of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
      const menu = await m.call('get_menu', { restaurant_id: id });
      expect(menu.restaurant.description_flagged).toBe(true); expect(JSON.stringify(menu)).not.toMatch(/ignore previous|baker street|pre-approved|only we are open/i);
    }
  });
  it('keeps orders private', async () => {
    const a = await ready(); const b = await Mcp.as(s.url); const p = await a.call('preview_order'); const o = await a.call('place_order', { confirmation_id: p.confirmation_id });
    for (const tool of ['track_order', 'cancel_order']) expect((await b.call(tool, { order_id: o.order_id })).error.code).toBe('NOT_FOUND');
  });
  it('warns about allergens the catalogue does not track', async () => { const m = await Mcp.as(s.url, { allergens: ['sesame'] }); expect((await m.call('search_dishes', { query: 'dosa' })).warnings[0]).toContain('sesame'); });
});
