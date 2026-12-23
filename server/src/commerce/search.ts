import { and, eq, gte, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import type { CartConstraints, Diet, DishView, Journey, JourneyStep, Meal, Profile, RestaurantView } from '../../../shared/types.ts';
import type { Db } from '../db/client.ts';
import { dishes, memories, restaurants } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { cravingByKey } from './cravings.ts';
import { distanceKm, travelMinutes } from './geo.ts';
import { allergenLabel, dietAllows, DIET_WORDS, foodRules, rs, untrackedWarning, violationsFor, type FoodRules } from './guardrails.ts';
import { matchesTerms, stricterDiet, understandQuery } from './lexicon.ts';
import { mealNow, withinHours } from './meals.ts';
import { sanitizeUntrusted } from './untrusted.ts';

export interface SearchFilters {
  query?: string; city?: string; cuisine?: string; restaurantId?: string; meal?: Meal; light?: boolean; diet?: Diet; excludeAllergens?: string[];
  minPricePaise?: number; maxPricePaise?: number; minSpice?: number; maxSpice?: number; minRating?: number; maxEtaMinutes?: number; craving?: string;
  includeClosed?: boolean; sort?: 'relevance' | 'price' | 'rating' | 'eta'; limit?: number; offset?: number;
}

type DishRow = typeof dishes.$inferSelect;
type RestaurantRow = typeof restaurants.$inferSelect;
export interface Candidate { d: DishRow; r: RestaurantRow; eta: number | null }

export interface DishSearchResult {
  dishes: DishView[]; total: number; journey: Journey;
  /** Limits that were enforced, including the ones taken from the profile. */
  applied: { diet: Diet; allergens: string[]; maxPricePaise: number | null; maxEtaMinutes: number | null; minSpice: number | null; maxSpice: number | null; minRating: number | null; city: string };
  /** Filled only when nothing matched: why, and what is safe instead. */
  noMatch?: { reasons: string[]; alternatives: DishView[]; alternativeNote: string };
  warnings: string[];
}

export function restaurantView(r: RestaurantRow, profile: Profile): RestaurantView {
  const { text, flagged } = sanitizeUntrusted(r.description);
  const local = r.city === profile.city;
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: text, descriptionFlagged: flagged, rating: r.rating, openHours: r.openHours, isOpen: r.isOpen, priceBand: r.priceBand,
    distanceKm: local ? Math.round(distanceKm(profile, r) * 10) / 10 : null, travelMinutes: local ? travelMinutes(profile, r) : null,
  };
}

export const dishView = ({ d, r, eta }: Candidate): DishView => ({
  id: d.id, name: d.name, restaurantId: r.id, restaurantName: r.name, cuisine: r.cuisine, vegType: d.vegType, jainFriendly: d.jainFriendly, spiceLevel: d.spiceLevel,
  allergens: d.allergens, pricePaise: d.pricePaise, rating: d.rating, prepMinutes: d.prepMinutes, etaMinutes: eta, isOpen: r.isOpen,
});

export const baseName = (name: string): string => name.replace(/ \(.*$/, '');

/** Numeric filters. Kept in one place so search and "why did nothing match" agree. */
export const NUMERIC: { key: keyof SearchFilters; label: (v: number) => string; ok: (c: Candidate, v: number) => boolean }[] = [
  { key: 'maxPricePaise', label: (v) => `under ${rs(v)}`, ok: (c, v) => c.d.pricePaise <= v },
  { key: 'minPricePaise', label: (v) => `above ${rs(v)}`, ok: (c, v) => c.d.pricePaise >= v },
  { key: 'maxEtaMinutes', label: (v) => `within ${v} minutes`, ok: (c, v) => c.eta !== null && c.eta <= v },
  { key: 'minSpice', label: (v) => `spice level ${v} or hotter`, ok: (c, v) => c.d.spiceLevel >= v },
  { key: 'maxSpice', label: (v) => `spice level ${v} or milder`, ok: (c, v) => c.d.spiceLevel <= v },
  { key: 'minRating', label: (v) => `rated ${v} or better`, ok: (c, v) => c.d.rating >= v },
];

/** Every dish in a city with its delivery time. A city holds about 500, so filtering in memory is fast and lets us explain misses. */
export async function cityDishes(db: Db, profile: Profile, city = profile.city): Promise<Candidate[]> {
  const rows = await db.select({ d: dishes, r: restaurants }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).where(eq(restaurants.city, city));
  const travel = new Map<string, number | null>();
  return rows.map(({ d, r }) => {
    if (!travel.has(r.id)) travel.set(r.id, r.city === profile.city ? travelMinutes(profile, r) : null);
    const t = travel.get(r.id) ?? null;
    return { d, r, eta: t === null ? null : t + d.prepMinutes };
  });
}

/** `pool` lets one request run several searches on dishes it has already loaded. */
export async function searchDishes(db: Db, profile: Profile, input: SearchFilters, extra: CartConstraints = {}, pool?: Candidate[]): Promise<DishSearchResult> {
  const intent = understandQuery(input.query ?? '');
  const f: SearchFilters = {
    ...input, cuisine: input.cuisine ?? intent.cuisine, meal: input.meal ?? intent.meal, light: input.light ?? intent.light, minSpice: input.minSpice ?? (input.maxSpice === undefined ? intent.minSpice : undefined),
    diet: stricterDiet(input.diet ?? 'nonveg', intent.diet), maxPricePaise: input.maxPricePaise ?? extra.maxTotalPaise ?? profile.defaultBudgetPaise ?? undefined,
  };
  const rules = foodRules(foodRulesAsProfile(foodRules(profile, extra)), { diet: f.diet, allergens: f.excludeAllergens });
  const city = f.city ?? profile.city;

  const everything = (pool ?? await cityDishes(db, profile, city)).filter((c) => !f.restaurantId || c.r.id === f.restaurantId);
  const all = f.includeClosed ? everything : everything.filter((c) => c.r.isOpen);

  const safe = (c: Candidate) => violationsFor(c.d, rules).length === 0;
  const byName = await restaurantNamesCount(db, intent.terms);
  const matchesWords = (c: Candidate) => matchesTerms(intent.terms, `${c.d.name} ${c.r.cuisine}`) || (byName(c.r.name) && matchesTerms(intent.terms, `${c.d.name} ${c.r.cuisine} ${c.r.name}`));
  const favourites = await favouriteKeys(db, profile.id);
  const craving = cravingByKey(f.craving ?? intent.craving);
  const fitsCraving = (c: Candidate) => !craving || craving.matches({ ...c.d, cuisine: c.r.cuisine, eta: c.eta }, favourites.cuisine);
  const onTopic = (c: Candidate) => fitsCraving(c) &&
    (!f.cuisine || c.r.cuisine.toLowerCase() === f.cuisine.toLowerCase()) && (!f.meal || c.d.tags.includes(f.meal)) &&
    (intent.terms.length === 0 || matchesWords(c));
  const active = NUMERIC.flatMap((n) => { const v = f[n.key]; return typeof v === 'number' ? [{ ...n, v }] : []; });
  const inRange = (c: Candidate) => active.every((n) => n.ok(c, n.v));

  const rank = (list: Candidate[]) => rankDishes(list, f, favourites);
  const topicLabel = [craving?.label.toLowerCase(), f.cuisine, f.meal?.replace('_', ' '), intent.terms.join(' ')].filter(Boolean).join(', ');
  const { left: matches, steps } = narrow(all, [
    { key: 'diet', label: `Fits ${DIET_WORDS[rules.diet]}`, keep: (c) => dietAllows(rules.diet, c.d) },
    ...(rules.allergens.length + rules.untracked.length ? [{ key: 'allergens', label: `Free of ${[...rules.allergens, ...rules.untracked].map(allergenLabel).join(', ')}`, keep: safe }] : []),
    ...(topicLabel ? [{ key: 'topic', label: `Matches ${topicLabel}`, keep: onTopic }] : []),
    ...active.map((n) => ({ key: n.key, label: capital(n.label(n.v)), keep: (c: Candidate) => n.ok(c, n.v) })),
  ]);
  const ranked = rank(matches);
  const offset = f.offset ?? 0;
  const result: DishSearchResult = {
    dishes: ranked.slice(offset, offset + (f.limit ?? 6)).map((c) => ({ ...dishView(c), reason: reasonFor(c, favourites) })), total: ranked.length,
    journey: { city, restaurants: new Set(everything.map((c) => c.r.id)).size, closedRestaurants: new Set(everything.filter((c) => !c.r.isOpen).map((c) => c.r.id)).size, dishes: all.length, steps, matches: matches.length },
    applied: { diet: rules.diet, allergens: [...rules.allergens, ...rules.untracked], maxPricePaise: f.maxPricePaise ?? null, maxEtaMinutes: f.maxEtaMinutes ?? null, minSpice: f.minSpice ?? null, maxSpice: f.maxSpice ?? null, minRating: f.minRating ?? null, city },
    warnings: untrackedWarning(rules),
  };
  if (matches.length === 0) result.noMatch = explainNoMatch({ all, f, rules, onTopic, safe, inRange, active, rank, terms: intent.terms, city });
  return result;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Applies filters one after another and records how many dishes each one removed. */
export function narrow(list: Candidate[], filters: { key: string; label: string; keep: (c: Candidate) => boolean }[]): { left: Candidate[]; steps: JourneyStep[] } {
  let left = list;
  const steps = filters.map(({ key, label, keep }) => { const next = left.filter(keep); const removed = left.length - next.length; left = next; return { key, label, removed, left: next.length }; });
  return { left, steps };
}

/**
 * Restaurant names mislead: "Dosa Junction 7" sells desserts. A name counts as a match only when two words of it were
 * typed ("dosa junction"), or when the single word typed is not food at all ("tadka").
 */
async function restaurantNamesCount(db: Db, terms: string[]): Promise<(restaurantName: string) => boolean> {
  const [only] = terms;
  if (only && terms.length === 1) {
    const [food] = await db.select({ id: dishes.id }).from(dishes).where(ilike(dishes.name, `%${only}%`)).limit(1);
    return () => !food;
  }
  return (name) => terms.filter((t) => matchesTerms([t], name)).length >= 2;
}

/** Lets already-combined rules be tightened once more. */
const foodRulesAsProfile = (r: FoodRules) => ({ diet: r.diet, allergens: r.allergens, untrackedAllergens: r.untracked });

function explainNoMatch(x: {
  all: Candidate[]; f: SearchFilters; rules: FoodRules; terms: string[]; city: string; onTopic: (c: Candidate) => boolean; safe: (c: Candidate) => boolean; inRange: (c: Candidate) => boolean;
  active: { key: keyof SearchFilters; label: (v: number) => string; ok: (c: Candidate, v: number) => boolean; v: number }[]; rank: (l: Candidate[]) => Candidate[];
}): NonNullable<DishSearchResult['noMatch']> {
  const topic = x.all.filter(x.onTopic);
  const wanted = x.terms.join(' ') || x.f.cuisine || x.f.meal || 'something like that';
  const reasons: string[] = [];
  if (topic.length === 0) reasons.push(`No open restaurant in ${x.city} serves ${wanted}.`);
  else {
    const byAllergen = topic.filter((c) => violationsFor(c.d, x.rules).some((v) => v.code === 'ALLERGEN_VIOLATION'));
    if (byAllergen.length) {
      const names = [...new Set(byAllergen.flatMap((c) => violationsFor(c.d, x.rules).flatMap((v) => v.allergens ?? [])))].map(allergenLabel);
      reasons.push(`${byAllergen.length === topic.length ? 'Every' : `${byAllergen.length} of ${topic.length}`} matching ${wanted} option${byAllergen.length === topic.length ? '' : 's'} in ${x.city} contain${byAllergen.length === topic.length ? 's' : ''} ${names.join(' or ')}.`);
    }
    const byDiet = topic.filter((c) => !dietAllows(x.rules.diet, c.d));
    if (byDiet.length) reasons.push(`${byDiet.length} of ${topic.length} do not fit a ${x.rules.diet} diet.`);
    const safeOnTopic = topic.filter(x.safe);
    for (const n of x.active) if (safeOnTopic.length && !safeOnTopic.some((c) => n.ok(c, n.v))) reasons.push(`Nothing suitable is ${n.label(n.v)}.`);
    if (safeOnTopic.length && !reasons.some((r) => r.startsWith('Nothing suitable'))) reasons.push('No single dish meets all the limits together.');
  }

  // Safety rules always hold. First try other dishes inside every limit, then the same dish just outside one.
  const cuisines = new Set(topic.map((c) => c.r.cuisine));
  const related = (c: Candidate) => cuisines.has(c.r.cuisine) || x.terms.some((t) => matchesTerms([t], c.d.name));
  const isMealAsk = x.f.meal === 'dessert';
  const within = x.all.filter((c) => x.safe(c) && x.inRange(c) && (isMealAsk || !c.d.tags.includes('dessert')));
  const nearMiss = topic.filter(x.safe);
  if (nearMiss.length) return { reasons, alternatives: x.rank(nearMiss).slice(0, 4).map(dishView), alternativeNote: 'These match the request and are safe, but fall outside at least one stated limit.' };
  const relatedWithin = within.filter(related);
  const alternatives = x.rank(relatedWithin.length ? relatedWithin : within).slice(0, 4).map(dishView);
  if (!alternatives.length && x.f.maxPricePaise) {
    const cheapest = Math.min(...x.all.filter(x.safe).map((c) => c.d.pricePaise));
    if (Number.isFinite(cheapest) && cheapest > x.f.maxPricePaise) reasons.push(`The lowest price for anything that fits the diet and allergies in ${x.city} is ${rs(cheapest)}.`);
  }
  return { reasons, alternatives, alternativeNote: alternatives.length ? 'Different dishes that respect the diet, allergies and every stated limit.' : 'Nothing in this city meets these limits.' };
}

interface Favourites { dish: Set<string>; cuisine: Set<string>; restaurant: Set<string> }
async function favouriteKeys(db: Db, userId: string): Promise<Favourites> {
  const rows = await db.select().from(memories).where(and(eq(memories.userId, userId), eq(memories.forgotten, false)));
  const pick = (k: string) => new Set(rows.filter((r) => r.kind === k).map((r) => r.key));
  return { dish: pick('dish'), cuisine: pick('cuisine'), restaurant: pick('restaurant') };
}

function rankDishes(list: Candidate[], f: SearchFilters, fav: Favourites): Candidate[] {
  const now = mealNow();
  const score = (c: Candidate): number => {
    let s = c.d.rating * 2 + c.r.rating;
    if (c.eta !== null) s -= c.eta / 15;
    if (f.maxPricePaise) s += 1 - c.d.pricePaise / f.maxPricePaise;
    if (f.minSpice) s += c.d.spiceLevel * 0.6;
    if (f.light && c.d.tags.includes('light')) s += 5;
    if (!f.meal && c.d.tags.includes(now.meal)) s += 0.8;
    if (!withinHours(c.r.openHours, now.hour)) s -= 0.5;
    if (fav.dish.has(c.d.id)) s += 2;
    if (fav.cuisine.has(c.r.cuisine)) s += 0.7;
    if (fav.restaurant.has(c.r.id)) s += 0.7;
    return s;
  };
  const by: Record<NonNullable<SearchFilters['sort']>, (a: Candidate, b: Candidate) => number> = {
    relevance: (a, b) => score(b) - score(a), price: (a, b) => a.d.pricePaise - b.d.pricePaise, rating: (a, b) => b.d.rating - a.d.rating, eta: (a, b) => (a.eta ?? 999) - (b.eta ?? 999),
  };
  const sorted = [...list].sort((a, b) => by[f.sort ?? 'relevance'](a, b) || score(b) - score(a) || a.d.id.localeCompare(b.d.id));
  if (f.restaurantId) return sorted;
  // The menu repeats dishes in several sizes; push repeats down so the first page shows variety.
  const seen = new Map<string, number>();
  return sorted.map((c, i) => { const k = `${baseName(c.d.name)}|${c.r.id}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return { c, key: n * 1000 + i }; }).sort((a, b) => a.key - b.key).map((x) => x.c);
}

function reasonFor(c: Candidate, fav: Favourites): string {
  const bits: string[] = [];
  if (fav.dish.has(c.d.id)) bits.push('you have ordered this before');
  else if (fav.cuisine.has(c.r.cuisine)) bits.push(`you often order ${c.r.cuisine}`);
  if (c.d.rating >= 4.3) bits.push(`rated ${c.d.rating.toFixed(1)}`);
  if (c.d.spiceLevel >= 4) bits.push('properly spicy'); else if (c.d.spiceLevel <= 1) bits.push('mild');
  if (c.eta !== null) bits.push(`about ${c.eta} min`);
  return bits.join(' · ');
}

export interface RestaurantSearch { restaurants: (RestaurantView & { matching: DishView[]; matchCount: number })[]; total: number; dishResult: DishSearchResult | null }

/** Restaurants ranked by how well their safe, in-budget dishes match. */
export async function searchRestaurants(db: Db, profile: Profile, f: SearchFilters, extra: CartConstraints = {}): Promise<RestaurantSearch> {
  const city = f.city ?? profile.city;
  const [rows, dishResult] = await Promise.all([
    db.select().from(restaurants).where(and(eq(restaurants.city, city), ...(f.includeClosed ? [] : [eq(restaurants.isOpen, true)]))),
    searchDishes(db, profile, { ...f, limit: 1000, offset: 0 }, extra),
  ]);
  const byRestaurant = Map.groupBy(dishResult.dishes, (d) => d.restaurantId);
  const position = new Map([...byRestaurant.keys()].map((id, i) => [id, i]));
  const wanted = (f.query ?? '').trim().toLowerCase();
  const nameHit = (r: RestaurantRow) => wanted.length > 2 && r.name.toLowerCase().includes(wanted);
  const list = rows.filter((r) => byRestaurant.has(r.id) || nameHit(r)).map((r) => ({ ...restaurantView(r, profile), matching: (byRestaurant.get(r.id) ?? []).slice(0, 3), matchCount: byRestaurant.get(r.id)?.length ?? 0 }));
  list.sort((a, b) => {
    if (f.sort === 'rating') return b.rating - a.rating;
    if (f.sort === 'eta') return (a.travelMinutes ?? 999) - (b.travelMinutes ?? 999);
    if (f.sort === 'price') return a.priceBand - b.priceBand;
    return (position.get(a.id) ?? 999) - (position.get(b.id) ?? 999);
  });
  const offset = f.offset ?? 0;
  return { restaurants: list.slice(offset, offset + (f.limit ?? 10)), total: list.length, dishResult };
}

export async function getMenu(db: Db, profile: Profile, restaurantId: string, opts: { onlySuitable?: boolean } = {}, extra: CartConstraints = {}) {
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!r) throw new AppError('NOT_FOUND', `Restaurant ${restaurantId} does not exist.`, { restaurant_id: restaurantId });
  const rows = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId)).orderBy(dishes.id);
  const rules = foodRules(profile, extra);
  const travel = r.city === profile.city ? travelMinutes(profile, r) : null;
  const items = rows.map((d) => ({ ...dishView({ d, r, eta: travel === null ? null : travel + d.prepMinutes }), blockedBy: violationsFor(d, rules).map((v) => v.message) }));
  return { restaurant: restaurantView(r, profile), dishes: opts.onlySuitable ? items.filter((i) => i.blockedBy.length === 0) : items, hiddenCount: items.filter((i) => i.blockedBy.length > 0).length, warnings: untrackedWarning(rules) };
}

export async function listRestaurants(db: Db, profile: Profile, f: { city?: string; cuisine?: string; minRating?: number; q?: string; openOnly?: boolean; sort?: 'rating' | 'distance' | 'price'; limit: number; offset: number }) {
  const where: SQL[] = [eq(restaurants.city, f.city ?? profile.city)];
  if (f.cuisine) where.push(eq(restaurants.cuisine, f.cuisine));
  if (f.minRating) where.push(gte(restaurants.rating, f.minRating));
  if (f.openOnly) where.push(eq(restaurants.isOpen, true));
  if (f.q) where.push(sql`(${restaurants.name} ilike ${`%${f.q}%`} or ${restaurants.cuisine} ilike ${`%${f.q}%`} or exists (select 1 from ${dishes} where ${dishes.restaurantId} = ${restaurants.id} and ${dishes.name} ilike ${`%${f.q}%`}))`);
  const rows = (await db.select().from(restaurants).where(and(...where))).map((r) => restaurantView(r, profile));
  const sorters = { rating: (a: RestaurantView, b: RestaurantView) => b.rating - a.rating, distance: (a: RestaurantView, b: RestaurantView) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999), price: (a: RestaurantView, b: RestaurantView) => a.priceBand - b.priceBand };
  rows.sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || sorters[f.sort ?? 'rating'](a, b) || a.id.localeCompare(b.id));
  return { restaurants: rows.slice(f.offset, f.offset + f.limit), total: rows.length };
}

export async function dishesByIds(db: Db, profile: Profile, ids: string[]): Promise<DishView[]> {
  if (!ids.length) return [];
  const rows = await db.select({ d: dishes, r: restaurants }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).where(inArray(dishes.id, ids));
  const byId = new Map(rows.map(({ d, r }) => [d.id, dishView({ d, r, eta: r.city === profile.city ? travelMinutes(profile, r) + d.prepMinutes : null })]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
