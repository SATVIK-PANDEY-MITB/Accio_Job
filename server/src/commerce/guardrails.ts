import { ALLERGENS, type CartConstraints, type Diet, type Profile, type VegType } from '../../../shared/types.ts';
import { AppError } from '../errors.ts';
import { matchesTerms, singular, stricterDiet } from './lexicon.ts';

export const DIET_WORDS: Record<Diet, string> = { nonveg: 'a non-vegetarian diet', veg: 'a vegetarian diet', eggetarian: 'an eggetarian diet', jain: 'a Jain diet' };

/** Paise as people write rupees: 109000 becomes ₹1,090. */
export const rs = (paise: number): string => `₹${(paise / 100).toLocaleString('en-IN')}`;

/** The food rules that apply to one eater: their profile plus anything stated for this order. */
export interface FoodRules { diet: Diet; allergens: string[]; untracked: string[] }
export interface CheckableDish { id: string; name: string; vegType: VegType; jainFriendly: boolean; allergens: string[] }
export interface Violation { code: 'DIET_VIOLATION' | 'ALLERGEN_VIOLATION'; dishId: string; message: string; allergens?: string[] }

/** Limits stated for an order can tighten a profile but never loosen it. */
export function foodRules(p: Pick<Profile, 'diet' | 'allergens' | 'untrackedAllergens'>, extra: CartConstraints = {}): FoodRules {
  const all = [...p.allergens, ...(extra.allergens ?? [])];
  const tracked = all.filter((a) => (ALLERGENS as readonly string[]).includes(a));
  const untracked = all.filter((a) => !(ALLERGENS as readonly string[]).includes(a));
  return { diet: stricterDiet(p.diet, extra.diet), allergens: [...new Set(tracked)].sort(), untracked: [...new Set([...p.untrackedAllergens, ...untracked])].sort() };
}

export const dietAllows = (diet: Diet, d: { vegType: VegType; jainFriendly: boolean }): boolean =>
  diet === 'nonveg' || (diet === 'eggetarian' && d.vegType !== 'nonveg') || (diet === 'veg' && d.vegType === 'veg') || (diet === 'jain' && d.vegType === 'veg' && d.jainFriendly);

const DIET_LABEL: Record<Diet, string> = { veg: 'vegetarian', jain: 'Jain', eggetarian: 'eggetarian', nonveg: 'non-vegetarian' };
export const allergenLabel = (a: string): string => a.replace('_', ' ');

/** Single source of truth for "may this person eat this dish". Used by search, cart, preview and checkout. */
export function violationsFor(dish: CheckableDish, rules: FoodRules): Violation[] {
  const out: Violation[] = [];
  if (!dietAllows(rules.diet, dish)) out.push({ code: 'DIET_VIOLATION', dishId: dish.id, message: `${dish.name} is not suitable for a ${DIET_LABEL[rules.diet]} diet.` });
  const hits = dish.allergens.filter((a) => rules.allergens.includes(a));
  if (hits.length) out.push({ code: 'ALLERGEN_VIOLATION', dishId: dish.id, allergens: hits, message: `${dish.name} contains ${hits.map(allergenLabel).join(' and ')}, which is on the allergy list.` });
  const named = rules.untracked.filter((a) => matchesTerms(a.split(' ').map(singular), dish.name));
  if (named.length) out.push({ code: 'ALLERGEN_VIOLATION', dishId: dish.id, allergens: named, message: `${dish.name} appears to contain ${named.join(' and ')}, which is on the allergy list.` });
  return out;
}

export function assertAllowed(dish: CheckableDish, rules: FoodRules): void {
  const [first] = violationsFor(dish, rules);
  if (first) throw new AppError(first.code, first.message, { dish_id: dish.id, ...(first.allergens ? { allergens: first.allergens } : {}) });
}

export const untrackedWarning = (rules: FoodRules): string[] =>
  rules.untracked.length ? [`The catalogue has no data for: ${rules.untracked.join(', ')}. Please check with the restaurant before eating.`] : [];

export const MAX_ITEM_QUANTITY = 50;
export function assertQuantity(q: number): void {
  if (!Number.isInteger(q) || q < 1 || q > MAX_ITEM_QUANTITY) throw new AppError('QUANTITY_LIMIT', `Quantity must be a whole number from 1 to ${MAX_ITEM_QUANTITY}.`, { max: MAX_ITEM_QUANTITY });
}
