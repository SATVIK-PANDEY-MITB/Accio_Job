import { and, desc, eq } from 'drizzle-orm';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { CartView, City, DishView, MealCheck, Profile, SavedMealView, TasteView } from '../../../shared/types.ts';
import type { Db } from '../db/client.ts';
import { savedMeals, users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { foodRules, violationsFor } from './guardrails.ts';
import { CITY_CENTRES } from './geo.ts';
import { courseOf, mealNow } from './meals.ts';
import { forgetMemory, getOrder, listMemories, listOrders } from './orders.ts';
import { checkMeal } from './plan.ts';
import { baseName, cityDishes, dishView, searchDishes } from './search.ts';

export const SaveMealInput = z.object({ name: z.string().trim().min(1).max(60), collection: z.string().trim().min(1).max(40).default('My plates') });
const MAX_SAVED = 50;

export async function saveMeal(db: Db, profile: Profile, cart: CartView, input: z.infer<typeof SaveMealInput>): Promise<{ id: string }> {
  if (!cart.restaurant || !cart.items.length) throw new AppError('CART_EMPTY', 'There is nothing on your plate to save.');
  const have = await db.select({ id: savedMeals.id }).from(savedMeals).where(eq(savedMeals.userId, profile.id));
  if (have.length >= MAX_SAVED) throw new AppError('CONFLICT', `You can keep ${MAX_SAVED} plates. Delete one first.`);
  const [row] = await db.insert(savedMeals).values({ userId: profile.id, ...input, restaurantName: cart.restaurant.name, items: cart.items.map((i) => ({ dishId: i.dishId, quantity: i.quantity, name: i.name, pricePaise: i.unitPricePaise })) }).returning({ id: savedMeals.id });
  return row!;
}

/** Every saved plate comes back already checked, so the screen can show price changes and closed kitchens before anyone taps. */
export async function listSavedMeals(db: Db, profile: Profile): Promise<SavedMealView[]> {
  const rows = await db.select().from(savedMeals).where(eq(savedMeals.userId, profile.id)).orderBy(desc(savedMeals.createdAt));
  if (!rows.length) return [];
  const pool = await cityDishes(db, profile);
  return Promise.all(rows.map(async (m) => ({ id: m.id, name: m.name, collection: m.collection, createdAt: m.createdAt.toISOString(), check: await checkMeal(db, profile, m.items, m.restaurantName, pool) })));
}
export async function deleteSavedMeal(db: Db, userId: string, id: string): Promise<void> {
  const gone = await db.delete(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, userId))).returning({ id: savedMeals.id });
  if (!gone.length) throw new AppError('NOT_FOUND', 'That saved plate was not found.');
}

/** What would happen if this order were placed again today. */
export async function reorderCheck(db: Db, profile: Profile, orderId: string): Promise<MealCheck> {
  const o = await getOrder(db, profile.id, orderId);
  const merged = new Map<string, { dishId: string; quantity: number; name: string; pricePaise: number }>();
  for (const i of o.items) { const seen = merged.get(i.dishId); if (seen) seen.quantity += i.quantity; else merged.set(i.dishId, { dishId: i.dishId, quantity: i.quantity, name: i.name, pricePaise: i.unitPricePaise }); }
  return checkMeal(db, profile, [...merged.values()], o.restaurantName);
}

const count = <T>(list: T[], key: (x: T) => string) => [...Map.groupBy(list, key)].map(([k, v]) => ({ key: k, n: v.length })).sort((a, b) => b.n - a.n);

/** Built from the user's own delivered orders on every request. Group orders are left out, because other people chose them. */
export async function tasteProfile(db: Db, profile: Profile): Promise<TasteView> {
  const [me] = await db.select({ since: users.tasteSince }).from(users).where(eq(users.id, profile.id));
  const empty: TasteView = { learning: profile.learning, orders: 0, averageSpendPaise: null, averageSpice: null, cuisines: [], dishes: [], restaurants: [], hours: [], tryNext: [] };
  if (!profile.learning) return empty;
  const [placed, memory, pool] = await Promise.all([listOrders(db, profile.id, 100), listMemories(db, profile.id), cityDishes(db, profile)]);
  const mine = placed.filter((o) => o.status === 'DELIVERED' && !o.groupId && (!me?.since || Date.parse(o.placedAt) > me.since.getTime()));
  const kept = (kind: string, key: string) => memory.some((m) => m.kind === kind && m.key === key);
  const items = mine.flatMap((o) => o.items);
  const spice = new Map(pool.map((c) => [c.d.id, c.d.spiceLevel]));
  const heats = items.flatMap((i) => { const s = spice.get(i.dishId); return s === undefined ? [] : Array.from({ length: i.quantity }, () => s); });
  const named = new Map([...items.map((i) => [i.dishId, i.name] as const), ...mine.map((o) => [o.restaurantId, o.restaurantName] as const)]);
  const list = (kind: 'dish' | 'restaurant', keys: string[]) => count(keys, (k) => k).filter((x) => kept(kind, x.key)).slice(0, 5).map((x) => ({ id: x.key, label: named.get(x.key) ?? x.key, count: x.n }));

  const tried = new Set(mine.map((o) => o.cuisine));
  const rules = foodRules(profile);
  const fresh = Map.groupBy(pool.filter((c) => c.r.isOpen && !tried.has(c.r.cuisine) && violationsFor(c.d, rules).length === 0), (c) => c.r.cuisine);
  const tryNext = [...fresh].map(([cuisine, d]) => { const top = d.reduce((a, b) => (b.d.rating > a.d.rating ? b : a)); return { cuisine, top, n: d.length }; }).sort((a, b) => b.top.d.rating - a.top.d.rating).slice(0, 3)
    .map(({ cuisine, top, n }) => ({ cuisine, reason: `You have not tried it here. ${n} dishes fit your food rules; ${top.d.name} is rated ${top.d.rating}.` }));
  return {
    learning: true, orders: mine.length, averageSpendPaise: mine.length ? Math.round(mine.reduce((s, o) => s + o.totalPaise, 0) / mine.length) : null, averageSpice: heats.length ? Math.round((heats.reduce((a, b) => a + b, 0) / heats.length) * 10) / 10 : null,
    cuisines: count(mine, (o) => o.cuisine).filter((x) => kept('cuisine', x.key)).map((x) => ({ label: x.key, count: x.n })), dishes: list('dish', items.map((i) => i.dishId)), restaurants: list('restaurant', mine.map((o) => o.restaurantId)),
    hours: count(mine, (o) => mealNow(new Date(o.placedAt)).label).map((x) => ({ label: x.key, count: x.n })), tryNext,
  };
}
export async function resetTaste(db: Db, userId: string): Promise<void> {
  await forgetMemory(db, userId);
  await db.update(users).set({ tasteSince: new Date() }).where(eq(users.id, userId));
}

/** Surprise me: a random pick from the 15 best matches right now, leaving out recent dishes. It never touches the cart. */
export async function surprise(db: Db, profile: Profile, not: string[] = []): Promise<{ dish: DishView; from: number; why: string } | null> {
  const [found, recent] = await Promise.all([searchDishes(db, profile, { meal: mealNow().meal, minRating: 4, limit: 40 }), listOrders(db, profile.id, 5)]);
  const skip = new Set([...not, ...recent.flatMap((o) => o.items.map((i) => i.dishId))]);
  const pool = found.dishes.filter((d) => !skip.has(d.id)).slice(0, 15);
  if (!pool.length) return null;
  const dish = pool[randomInt(pool.length)]!;
  return { dish, from: pool.length, why: `Picked at random from ${pool.length} dishes rated 4 or better that suit ${mealNow().label.toLowerCase()}, your food rules and your budget.` };
}

/**
 * What a visitor sees before signing in: real dishes from the catalogue for one city, with no personal data involved.
 * The funnel is a live search, so its numbers always match the menu.
 */
export async function showcase(db: Db, city: City) {
  const visitor: Profile = { id: '00000000-0000-0000-0000-000000000000', kind: 'guest', email: null, name: '', diet: 'veg', allergens: [], untrackedAllergens: [], address: '', city, lat: CITY_CENTRES[city].lat, lng: CITY_CENTRES[city].lng, defaultBudgetPaise: null, onboarded: false, learning: false };
  const now = mealNow();
  const pool = await cityDishes(db, visitor);
  const open = pool.filter((c) => c.r.isOpen);
  const [picks, sample] = await Promise.all([searchDishes(db, visitor, { meal: now.meal, limit: 8 }, {}, pool), searchDishes(db, visitor, { minSpice: 3, maxPricePaise: 30_000, maxEtaMinutes: 45, limit: 3 }, {}, pool)]);
  // One kitchen with enough different courses to fill a plate.
  const kitchens = [...Map.groupBy(open.filter((c) => c.d.vegType === 'veg'), (c) => c.r.id).values()].map((menu) => {
    const seen = new Set<string>();
    const variety = [...menu].sort((a, b) => b.d.rating - a.d.rating).filter((c) => { const k = baseName(c.d.name); if (seen.has(k)) return false; seen.add(k); return true; });
    return { variety, courses: new Set(variety.map((c) => courseOf(c.d.name, c.r.cuisine))).size };
  }).sort((a, b) => b.courses - a.courses || b.variety.length - a.variety.length || a.variety[0]!.r.id.localeCompare(b.variety[0]!.r.id));
  return {
    city, time: now, picks: picks.dishes, sample: { ask: 'Something spicy and vegetarian under ₹300, within 45 minutes', journey: sample.journey, dishes: sample.dishes }, plate: kitchens[0]?.variety.slice(0, 7).map(dishView) ?? [],
    cuisines: [...Map.groupBy(open, (c) => c.r.cuisine)].map(([cuisine, l]) => ({ cuisine, kitchens: new Set(l.map((c) => c.r.id)).size, dishes: l.length })).sort((a, b) => b.dishes - a.dishes),
  };
}

/** Rows for the Discover screen. One catalogue read, no LLM. Rows that would be empty are left out. */
export async function discoverSections(db: Db, profile: Profile) {
  const now = mealNow();
  const pool = await cityDishes(db, profile);
  const find = (f: Parameters<typeof searchDishes>[2]) => searchDishes(db, profile, { limit: 10, ...f }, {}, pool);
  const rows = await Promise.all([
    ['now', `Right for ${now.label.toLowerCase()}`, 'Suits the time in India right now', find({ meal: now.meal })] as const,
    ['quick', 'At your door soonest', 'Sorted by cooking time plus the ride', find({ sort: 'eta', minRating: 3.8 })] as const,
    ['value', 'Good food under ₹200', 'Rated 3.8 or better', find({ maxPricePaise: Math.min(20_000, profile.defaultBudgetPaise ?? 20_000), minRating: 3.8 })] as const,
    ['top', 'Best rated near you', 'Sorted by dish rating', find({ sort: 'rating' })] as const,
    ['new', 'Cuisines you have not tried', 'Left out of your past orders', find({ craving: 'new', minRating: 4 })] as const,
  ].map(async ([key, title, note, r]) => ({ key, title, note, dishes: (await r).dishes })));
  const learned = (await listMemories(db, profile.id)).length > 0;
  return rows.filter((r) => r.dishes.length > 0 && (r.key !== 'new' || learned));
}
