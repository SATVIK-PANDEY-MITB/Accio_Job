import type { CartConstraints, CartView, DishView, MealCheck, MealGoals, MealLine, MealLineView, MealMode, MealOption, MealSummary, Profile, Substitute, WhatIfView } from '../../../shared/types.ts';
import type { Db } from '../db/client.ts';
import { AppError } from '../errors.ts';
import { foodRules, MAX_ITEM_QUANTITY, rs, untrackedWarning, violationsFor } from './guardrails.ts';
import { courseOf, type Course } from './meals.ts';
import { baseName, cityDishes, dishView, type Candidate } from './search.ts';

/**
 * The meal planner behind the What-if Explorer, swaps and "complete my meal".
 * It is plain arithmetic over the catalogue: no LLM, no randomness, and it never writes anything.
 * Diet and allergies are applied before anything else, so no option can relax them.
 */

const course = (c: Candidate): Course => courseOf(c.d.name, c.r.cuisine);
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
/** Cheap options below this rating are not worth suggesting unless the user sets their own minimum. */
const DEFAULT_MIN_RATING = 3.5;

/** How alike two dishes are. The same dish by name counts most, then its part of the meal, its cuisine and its heat. */
export function similarity(a: Candidate, b: Candidate): number {
  return (baseName(a.d.name) === baseName(b.d.name) ? 6 : 0) + (course(a) === course(b) ? 3 : 0) + (a.r.cuisine === b.r.cuisine ? 2 : 0) + (a.d.vegType === b.d.vegType ? 1 : 0) - Math.abs(a.d.spiceLevel - b.d.spiceLevel) * 0.4;
}
/** A fair replacement plays the same part in the meal, or is the same dish. */
const comparable = (a: Candidate, b: Candidate) => course(a) === course(b) || baseName(a.d.name) === baseName(b.d.name);

interface Line { c: Candidate; quantity: number; from?: Candidate; added?: boolean }
const total = (lines: Line[]) => lines.reduce((s, l) => s + l.c.d.pricePaise * l.quantity, 0);
/** Dishes cook in parallel, so the slowest one decides. Same rule as the cart. */
const eta = (lines: Line[]) => Math.max(...lines.map((l) => l.c.eta ?? 999));
const rating = (lines: Line[]) => { const n = lines.reduce((s, l) => s + l.quantity, 0); return Math.round((lines.reduce((s, l) => s + l.c.d.rating * l.quantity, 0) / n) * 10) / 10; };

type Pick = 'value' | 'fastest' | 'rated' | 'closest';
/** Lower is better. The second term only breaks ties. */
const COST: Record<Pick, (c: Candidate, like?: Candidate) => number> = {
  value: (c, like) => c.d.pricePaise - (like ? similarity(like, c) : 0),
  fastest: (c) => (c.eta ?? 999) * 1e6 + c.d.pricePaise,
  rated: (c) => -c.d.rating * 1e7 + c.d.pricePaise,
  closest: (c, like) => (like ? -similarity(like, c) * 1e7 : -c.d.rating * 1e7) + c.d.pricePaise,
};
const best = (list: Candidate[], cost: (c: Candidate) => number) => list.reduce<Candidate | undefined>((a, b) => (!a || cost(b) < cost(a) || (cost(b) === cost(a) && b.d.id < a.d.id) ? b : a), undefined);

/** Rebuilds a plate from one kitchen, dish by dish. Null when some part of the meal has no fair replacement there. */
function rebuild(plate: Line[], menu: Candidate[], pick: Pick): Line[] | null {
  const used = new Set<string>();
  const out: Line[] = [];
  for (const line of plate) {
    const next = best(menu.filter((c) => !used.has(c.d.id) && comparable(line.c, c)), (c) => COST[pick](c, line.c));
    if (!next) return null;
    used.add(next.d.id);
    out.push({ c: next, quantity: line.quantity, ...(next.d.id === line.c.d.id ? {} : { from: line.c }) });
  }
  return out;
}

/** For an empty cart: up to three different dishes from one kitchen, shared out over the people eating. */
function compose(menu: Candidate[], count: number, pick: Pick): Line[] | null {
  const mains = menu.filter((c) => !['side', 'sweet', 'grain'].includes(course(c)));
  const pool = mains.length ? mains : menu;
  const chosen: Candidate[] = [];
  while (chosen.length < Math.min(count, 3)) {
    const next = best(pool.filter((c) => !chosen.some((x) => baseName(x.d.name) === baseName(c.d.name))), COST[pick]);
    if (!next) break;
    chosen.push(next);
  }
  return chosen.length ? chosen.map((c, i) => ({ c, quantity: Math.floor(count / chosen.length) + (i < count % chosen.length ? 1 : 0) })) : null;
}

/** Swaps the dish that saves the most, again and again, until the plate fits the budget. Null when it cannot. */
function fitBudget(lines: Line[], menu: Candidate[], budget: number): Line[] | null {
  let plate = lines;
  while (total(plate) > budget) {
    const swaps = plate.flatMap((l, i) => {
      const cheaper = best(menu.filter((c) => c.d.pricePaise < l.c.d.pricePaise && comparable(l.c, c) && !plate.some((x) => x.c.d.id === c.d.id)), (c) => c.d.pricePaise);
      return cheaper ? [{ i, cheaper, saving: (l.c.d.pricePaise - cheaper.d.pricePaise) * l.quantity }] : [];
    });
    const biggest = swaps.sort((a, b) => b.saving - a.saving)[0];
    if (!biggest) return null;
    plate = plate.map((l, i) => (i === biggest.i ? { c: biggest.cheaper, quantity: l.quantity, from: l.from ?? l.c } : l));
  }
  return plate;
}

const summary = (lines: Line[]): MealSummary => {
  const r = lines[0]!.c.r;
  return {
    restaurantId: r.id, restaurantName: r.name, cuisine: r.cuisine, totalPaise: total(lines), etaMinutes: eta(lines), averageRating: rating(lines),
    lines: lines.map((l): MealLineView => ({ dish: dishView(l.c), quantity: l.quantity, lineTotalPaise: l.c.d.pricePaise * l.quantity, ...(l.from && l.from.d.id !== l.c.d.id ? { replaces: l.from.d.name } : {}), ...(l.added ? { added: true } : {}) })),
  };
};
const signature = (lines: Line[]) => lines.map((l) => `${l.c.d.id}x${l.quantity}`).sort().join(',');

/** One portion of each dish feeds one person, so the largest quantity on the plate says how many are eating. */
export const peopleFor = (lines: { quantity: number }[]): number => Math.max(1, ...lines.map((l) => l.quantity));

function describe(g: MealGoals, count: number, hasCart: boolean): string {
  const bits = [
    g.budgetPaise !== undefined && `within ${rs(g.budgetPaise)}`, g.people !== undefined && `for ${people(count)}`, g.maxEtaMinutes !== undefined && `in ${g.maxEtaMinutes} minutes or less`,
    g.maxSpice !== undefined && `spice ${g.maxSpice} or milder`, g.minSpice !== undefined && `spice ${g.minSpice} or hotter`, g.minRating !== undefined && `rated ${g.minRating} or better`, g.cuisine && `from ${g.cuisine} kitchens`,
    g.scope === 'same' && hasCart && 'from the same kitchen', g.scope === 'other' && hasCart && 'from a different kitchen',
  ].filter(Boolean);
  const start = g.add ? `Your plate with ${g.add === 'sweet' ? 'something sweet' : g.add === 'side' ? 'a side' : 'one more dish'}` : hasCart ? 'Your plate' : 'A meal';
  return `${start}${bits.length ? ` ${bits.join(', ')}` : g.add ? '' : ', done differently'}`;
}

export async function whatIf(db: Db, profile: Profile, cart: CartView, constraints: CartConstraints, goals: MealGoals, pool?: Candidate[]): Promise<WhatIfView> {
  const all = pool ?? await cityDishes(db, profile);
  const rules = foodRules(profile, constraints);
  const open = all.filter((c) => c.r.isOpen);
  const safe = open.filter((c) => violationsFor(c.d, rules).length === 0);
  const byId = new Map(all.map((c) => [c.d.id, c]));
  const plate: Line[] = cart.items.flatMap((i) => { const c = byId.get(i.dishId); return c ? [{ c, quantity: i.quantity }] : []; });
  const hasCart = plate.length > 0;
  const before = peopleFor(plate);
  const count = goals.people ?? (hasCart ? before : 1);
  // An order limit the user stated keeps holding here unless they type a new budget into the explorer.
  const budget = goals.budgetPaise ?? constraints.maxTotalPaise;
  const wanted: Line[] = plate.map((l) => ({ ...l, quantity: Math.min(MAX_ITEM_QUANTITY, Math.max(1, Math.round((l.quantity * count) / before))) }));
  const minRating = goals.minRating ?? DEFAULT_MIN_RATING;
  const allowed = safe.filter((c) => (goals.maxEtaMinutes === undefined || (c.eta ?? 999) <= goals.maxEtaMinutes) && (goals.minSpice === undefined || c.d.spiceLevel >= goals.minSpice) && (goals.maxSpice === undefined || c.d.spiceLevel <= goals.maxSpice)
    && (!goals.cuisine || c.r.cuisine === goals.cuisine) && (!hasCart || goals.scope === undefined || goals.scope === 'any' || (c.r.id === plate[0]!.c.r.id) === (goals.scope === 'same')));
  const notes: string[] = [];
  const kitchens = Map.groupBy(allowed, (c) => c.r.id);
  const current = hasCart ? summary(plate) : null;
  const options = new Map<string, MealOption>();

  const offer = (mode: MealMode, lines: Line[], why: string[]) => {
    const key = signature(lines);
    if (hasCart && key === signature(plate)) return;
    const known = options.get(key);
    if (known) { known.modes.push(mode); known.why.push(...why.filter((w) => !known.why.includes(w))); return; }
    const s = summary(lines);
    options.set(key, {
      ...s, id: key, modes: [mode], why, sameRestaurant: hasCart && s.restaurantId === plate[0]!.c.r.id,
      change: current ? { pricePaise: s.totalPaise - current.totalPaise, etaMinutes: s.etaMinutes - current.etaMinutes, rating: Math.round((s.averageRating - current.averageRating) * 10) / 10 } : null,
    });
  };

  if (goals.add) addOne(goals, plate, allowed, budget, notes, offer);
  else {
    const build = (pick: Pick): Line[][] => [...kitchens.values()].flatMap((menu) => {
      // A minimum the user typed is hard. The default one only keeps poor dishes out of the suggestions.
      const rated = menu.filter((c) => c.d.rating >= minRating);
      const made = hasCart ? rebuild(wanted, rated, pick) : compose(rated, count, pick);
      const fitted = made && budget !== undefined ? fitBudget(made, rated, budget) : made;
      return fitted ? [fitted] : [];
    });
    const lowest = (list: Line[][], cost: (l: Line[]) => number) => list.sort((a, b) => cost(a) - cost(b) || total(a) - total(b) || signature(a).localeCompare(signature(b)))[0];
    const sim = (l: Line[]) => (hasCart ? l.reduce((s, x, i) => s + similarity(wanted[i]!.c, x.c), 0) : rating(l) * 2);
    const sameSize = count === before;

    if (hasCart && !sameSize && wanted.every((l) => allowed.includes(l.c)) && (budget === undefined || total(wanted) <= budget)) offer('closest', wanted, [`The same dishes, scaled from ${people(before)} to ${people(count)}`]);
    const cheapest = lowest(build('value'), total);
    if (cheapest) {
      if (!hasCart || !sameSize || total(cheapest) < total(plate)) offer('value', cheapest, [`Lowest total of ${kitchens.size} ${kitchens.size === 1 ? 'kitchen' : 'kitchens'} for ${hasCart ? 'the same kind of meal' : people(count)}, with every dish rated ${minRating} or better`]);
      else notes.push('Nothing similar costs less than what is on your plate.');
    }
    const quickest = lowest(build('fastest'), eta);
    if (quickest) {
      if (!hasCart || eta(quickest) < eta(plate)) offer('fastest', quickest, [`Shortest wait: ${eta(quickest)} minutes, counting the slowest dish and the ride`]);
      else notes.push('Your plate is already the quickest of its kind.');
    }
    const top = lowest(build('rated'), (l) => -rating(l));
    if (top) {
      if (!hasCart || rating(top) > rating(plate)) offer('rated', top, [`Best average dish rating: ${rating(top)}`]);
      else notes.push('Nothing similar is rated higher than your plate.');
    }
    if (hasCart) {
      const near = lowest(build('closest').filter((l) => signature(l) !== signature(plate)), (l) => -sim(l));
      if (near && options.size < 4) offer('closest', near, ['Closest match by dish, course, cuisine and spice']);
      if (budget !== undefined && budget > total(wanted) && sameSize && goals.scope !== 'other') addOne({ ...goals, add: 'any' }, plate, allowed, budget, [], offer, 1);
    }
    if (!options.size && !notes.length) notes.push(...explain(goals, hasCart, safe, allowed, budget));
  }
  const list = [...options.values()];
  if (hasCart && list.some((o) => !o.sameRestaurant)) notes.push('One order comes from one kitchen, so choosing another kitchen replaces the whole plate.');
  return {
    question: describe(goals, count, hasCart), goals, people: count, current, cartVersion: cart.version, options: list,
    considered: { restaurants: new Set(open.map((c) => c.r.id)).size, dishes: open.length, safeDishes: safe.length }, notes: [...notes, ...untrackedWarning(rules)], foodRules: { diet: rules.diet, allergens: [...rules.allergens, ...rules.untracked] },
  };
}

function explain(g: MealGoals, hasCart: boolean, safe: Candidate[], allowed: Candidate[], budget: number | undefined): string[] {
  if (!allowed.length) {
    const quickest = Math.min(...safe.map((c) => c.eta ?? 999));
    if (g.maxEtaMinutes !== undefined && quickest > g.maxEtaMinutes) return [`The quickest dish that fits your food rules takes ${quickest} minutes.`];
    return ['No open kitchen has a dish inside all of these limits. Your diet and allergies stay on, so try loosening another one.'];
  }
  if (budget !== undefined) return [`No kitchen can make ${hasCart ? 'a similar meal' : 'this meal'} within ${rs(budget)}.`];
  return [hasCart ? 'No other kitchen can replace every dish on this plate within these limits.' : 'No kitchen can make this meal within these limits.'];
}

const COMPANION: Record<Course, Course[]> = { curry: ['grain', 'full', 'side', 'sweet'], grain: ['curry', 'side', 'sweet'], full: ['side', 'curry', 'grain', 'sweet'], side: ['full', 'curry', 'grain', 'sweet'], sweet: ['sweet', 'full'] };
/** Keeps the plate and adds one dish from the same kitchen: first the course that is missing, then the best rated. */
function addOne(g: MealGoals, plate: Line[], allowed: Candidate[], budget: number | undefined, notes: string[], offer: (m: MealMode, l: Line[], why: string[]) => void, max = 3): void {
  const first = plate[0];
  if (!first) { notes.push('Your plate is empty. Add a dish first.'); return; }
  const kitchen = first.c.r;
  const left = Math.min(budget === undefined ? Infinity : budget - total(plate), g.addMaxPaise ?? Infinity);
  const fresh = allowed.filter((c) => c.r.id === kitchen.id && !plate.some((l) => baseName(l.c.d.name) === baseName(c.d.name)));
  const ofKind = fresh.filter((c) => (g.add === 'any' ? true : g.add === 'sweet' ? course(c) === 'sweet' : ['side', 'grain'].includes(course(c))));
  if (!ofKind.length) { notes.push(g.add === 'sweet' ? `${kitchen.name} has nothing sweet that fits your food rules. A dessert would be a separate order, because one order comes from one kitchen.` : `${kitchen.name} has nothing else that fits.`); return; }
  const fits = ofKind.filter((c) => c.d.pricePaise <= left);
  if (!fits.length) { notes.push(`${left > 0 ? `${rs(left)} is left` : 'Nothing is left in the budget'}, and the cheapest dish that would fit costs ${rs(Math.min(...ofKind.map((c) => c.d.pricePaise)))}.`); return; }
  const have = new Set(plate.map((l) => course(l.c)));
  const order = COMPANION[course(first.c)];
  const rank = (c: Candidate) => (have.has(course(c)) ? 10 : 0) + order.indexOf(course(c));
  const seen = new Set<string>();
  for (const c of fits.sort((a, b) => rank(a) - rank(b) || b.d.rating - a.d.rating || a.d.pricePaise - b.d.pricePaise)) {
    if (seen.has(baseName(c.d.name))) continue;
    seen.add(baseName(c.d.name));
    const kind = { curry: 'a curry', grain: 'rice or bread', side: 'a side', sweet: 'something sweet', full: 'another dish' }[course(c)];
    offer('extra', [...plate, { c, quantity: 1, added: true }], [`Adds ${kind} for ${rs(c.d.pricePaise)}${Number.isFinite(left) ? `, leaving ${rs(left - c.d.pricePaise)}` : ''}`]);
    if (seen.size === max) return;
  }
}

/** Like-for-like replacements for one dish, nearest first. Dishes from the same kitchen can be swapped without starting a new cart. */
export async function substitutes(db: Db, profile: Profile, dishId: string, constraints: CartConstraints = {}, limit = 6): Promise<{ dish: DishView; substitutes: Substitute[] }> {
  const all = await cityDishes(db, profile);
  const original = all.find((c) => c.d.id === dishId);
  if (!original) throw new AppError('NOT_FOUND', `Dish ${dishId} is not on a menu in ${profile.city}.`, { dish_id: dishId });
  const rules = foodRules(profile, constraints);
  const list = all.filter((c) => c.r.isOpen && c.d.id !== dishId && comparable(original, c) && violationsFor(c.d, rules).length === 0)
    .map((c) => ({ c, same: c.r.id === original.r.id, score: similarity(original, c) + (c.r.id === original.r.id ? 3 : 0) + c.d.rating * 0.5 - Math.abs(c.d.pricePaise - original.d.pricePaise) / 10_000 }))
    .sort((a, b) => b.score - a.score || a.c.d.id.localeCompare(b.c.d.id));
  // Half from the same kitchen when it has them, so there is always a swap that keeps the rest of the plate.
  // At most two versions of one dish in each half: six identical parathas would not be a choice.
  const varied = (from: typeof list, n: number) => { const count = new Map<string, number>(); return from.filter((x) => { const k = baseName(x.c.d.name); count.set(k, (count.get(k) ?? 0) + 1); return count.get(k)! <= 2; }).slice(0, n); };
  const same = varied(list.filter((x) => x.same), Math.ceil(limit / 2));
  const others = varied(list.filter((x) => !x.same), limit - same.length);
  return {
    dish: dishView(original),
    substitutes: [...same, ...others].map(({ c, same: s }) => ({
      dish: dishView(c), sameRestaurant: s, why: [baseName(c.d.name) === baseName(original.d.name) ? 'the same dish' : `also ${{ full: 'a full dish', curry: 'a curry', grain: 'rice or bread', side: 'a side', sweet: 'a dessert' }[course(c)]}`, s ? 'from the same kitchen' : `from ${c.r.name}`].join(', '),
      change: { pricePaise: c.d.pricePaise - original.d.pricePaise, etaMinutes: (c.eta ?? 0) - (original.eta ?? 0), rating: Math.round((c.d.rating - original.d.rating) * 10) / 10, spice: c.d.spiceLevel - original.d.spiceLevel },
    })),
  };
}

/** Checks an old plate (saved, or from an earlier order) against today's menu, prices and food rules. Changes nothing. */
export async function checkMeal(db: Db, profile: Profile, lines: (MealLine & { name: string; pricePaise: number })[], restaurantName: string, pool?: Candidate[]): Promise<MealCheck> {
  const byId = new Map((pool ?? await cityDishes(db, profile)).map((c) => [c.d.id, c]));
  const rules = foodRules(profile);
  const checked = lines.map((l) => {
    const c = byId.get(l.dishId);
    const problem = !c ? `${l.name} is not on a menu in ${profile.city}.` : !c.r.isOpen ? `${c.r.name} is closed right now.` : violationsFor(c.d, rules)[0]?.message ?? null;
    return { dishId: l.dishId, name: l.name, quantity: l.quantity, pricePaise: c?.d.pricePaise ?? null, pricePaiseThen: l.pricePaise, dish: c ? dishView(c) : null, problem };
  });
  const ok = checked.filter((l) => !l.problem);
  return {
    lines: checked, ready: ok.map((l) => ({ dishId: l.dishId, quantity: l.quantity })), totalPaise: ok.reduce((s, l) => s + (l.pricePaise ?? 0) * l.quantity, 0), totalPaiseThen: lines.reduce((s, l) => s + l.pricePaise * l.quantity, 0),
    restaurantName, problems: [...new Set(checked.flatMap((l) => (l.problem ? [l.problem] : [])))], warnings: untrackedWarning(rules),
  };
}
