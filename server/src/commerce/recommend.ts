import type { DishView, Profile } from '../../../shared/types.ts';
import type { Db } from '../db/client.ts';
import { foodRules, violationsFor } from './guardrails.ts';
import { mealNow } from './meals.ts';
import { listMemories } from './orders.ts';
import { dishesByIds, searchDishes } from './search.ts';

/** "My usual" plus ideas for the current Indian time of day. Past favourites are re-checked against today's profile. */
export async function recommend(db: Db, profile: Profile) {
  const now = mealNow();
  const [memories, found] = await Promise.all([listMemories(db, profile.id), searchDishes(db, profile, { meal: now.meal, limit: 6 })]);
  const known = memories.filter((m) => m.kind === 'dish').slice(0, 10);
  const rules = foodRules(profile);
  const usual: (DishView & { timesOrdered: number })[] = [];
  const unavailable: string[] = [];
  for (const d of await dishesByIds(db, profile, known.map((m) => m.key))) {
    const [violation] = violationsFor({ ...d }, rules);
    if (violation) unavailable.push(violation.message);
    else if (!d.isOpen) unavailable.push(`${d.name}: ${d.restaurantName} is closed right now.`);
    else if (d.etaMinutes === null) unavailable.push(`${d.name}: ${d.restaurantName} does not deliver to ${profile.city}.`);
    else usual.push({ ...d, timesOrdered: known.find((m) => m.key === d.id)?.count ?? 1 });
  }
  return { time: now, usual: usual.slice(0, 5), unavailable, favourites: memories.slice(0, 8), suggestions: found.dishes };
}
